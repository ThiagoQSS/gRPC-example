// Gera um executável único (Node embutido) para o sistema em que roda.
// Quem recebe o arquivo não precisa instalar nada.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { inject } from 'postject';

const suffix = process.platform === 'win32' ? '.exe' : '';
const target = `dist/duelo-de-tanks${suffix}`;
mkdirSync('dist', { recursive: true });

await build({
  entryPoints: ['src/main.js'],
  outfile: 'dist/bundle.cjs',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  // Só é usado fora do executável; o esbuild avisaria à toa.
  define: { 'import.meta.url': '"file:///"' },
  legalComments: 'none',
});

const publicFiles = readdirSync('public', { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => `${entry.parentPath}/${entry.name}`.replaceAll('\\', '/'));
const assets = Object.fromEntries(['proto/tank_duel.proto', ...publicFiles].map((file) => [file, file]));

writeFileSync('dist/sea.json', JSON.stringify({
  main: 'dist/bundle.cjs', output: 'dist/sea.blob', disableExperimentalSEAWarning: true, assets,
}));
execFileSync(process.execPath, ['--experimental-sea-config', 'dist/sea.json'], { stdio: 'inherit' });

copyFileSync(process.execPath, target);
chmodSync(target, 0o755);
if (process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', target]);
await inject(target, 'NODE_SEA_BLOB', readFileSync('dist/sea.blob'), {
  sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ...(process.platform === 'darwin' && { machoSegmentName: 'NODE_SEA' }),
});
if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', target]);
for (const file of ['bundle.cjs', 'sea.json', 'sea.blob']) rmSync(`dist/${file}`);
console.log(`Pronto: ${target}`);
