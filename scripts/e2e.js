// Teste de ponta a ponta com processos de verdade: um servidor dedicado e dois
// clientes separados, conectados pelo IP da rede local, como em duas máquinas.
//   node scripts/e2e.js [comando do jogo]     (padrão: node src/main.js)
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

const GAME = process.argv.length > 2 ? process.argv.slice(2) : [process.execPath, 'src/main.js'];
const PORT = 50099;
const children = [];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function finish(code) {
  for (const child of children) child.kill('SIGKILL');
  process.exit(code);
}
setTimeout(() => { console.error('FALHOU: passou de 45 s'); finish(1); }, 45000);

function run(...args) {
  const child = spawn(GAME[0], [...GAME.slice(1), ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => { child.output += d; });
  children.push(child);
  return child;
}

async function until(what, probe) {
  for (let i = 0; i < 250; i++) {
    const value = probe();
    if (value) return value;
    await wait(40);
  }
  throw new Error(`não aconteceu: ${what}`);
}

/** Faz o papel de uma aba do navegador. */
async function openTab(port) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const seen = [];
  socket.on('message', (m) => seen.push(JSON.parse(m)));
  await new Promise((resolve, reject) => { socket.on('open', resolve); socket.on('error', reject); });
  return {
    say: (message) => socket.send(JSON.stringify(message)),
    find: (what, test) => until(what, () => seen.find(test)),
  };
}

function check(what, ok) {
  console.log(`${ok ? 'ok    ' : 'FALHOU'} ${what}`);
  if (!ok) finish(1);
}

try {
  const server = run('server', '--game-port', String(PORT));
  run('--no-open', '--port', '4301');
  const second = run('--no-open', '--port', '4302');
  await until('processos no ar', () => /porta 50099/.test(server.output) && children.slice(1, 3).every((c) => /Jogue em/.test(c.output)));
  const lan = server.output.match(/^\s+(\d+\.\d+\.\d+\.\d+)\s*$/m)?.[1];
  const address = `${lan ?? '127.0.0.1'}:${PORT}`;
  console.log(`conectando por ${lan ? 'IP da rede local' : 'loopback'}`);

  const tabs = [await openTab(4301), await openTab(4302)];
  tabs[0].say({ type: 'join', name: 'Ana', address });
  await tabs[0].find('sessão da Ana', (m) => m.type === 'session');
  tabs[1].say({ type: 'join', name: 'Beto', address });
  const { state } = (await tabs[0].find('início', (m) => m.event?.state?.phase === 'PHASE_AIMING')).event;

  for (let shot = 1; shot <= 3; shot++) {
    const player = (state.turnPlayer + shot - 1) % 2;
    if (shot > 1) await tabs[player].find('vez', (m) => m.event?.turn?.turnNumber === shot);
    tabs[player].say({ type: 'fire', angleDeg: player ? 120 : 60, power: 0.2 + shot * 0.1 });
    const results = await Promise.all(tabs.map((t) => t.find('tiro', (m) => m.event?.shot?.shotId === shot)));
    const [a, b] = results.map((r) => JSON.stringify(r.event.shot));
    check(`tiro ${shot} idêntico nos dois clientes`, a === b);
  }

  second.kill('SIGKILL');
  await tabs[0].find('queda', (m) => m.event?.presence?.connected === false);
  check('matar um cliente avisa o adversário', true);

  const clash = run('server', '--game-port', String(PORT));
  await until('mensagem de porta', () => /porta já está em uso/.test(clash.output));
  check('porta ocupada dá mensagem clara', true);

  server.kill('SIGKILL');
  await tabs[0].find('reconexão', (m) => m.status === 'reconnecting');
  check('matar o servidor faz o cliente tentar reconectar', true);
  await wait(300);
  run('server', '--game-port', String(PORT));
  await tabs[0].find('fim da sessão', (m) => m.type === 'closed');
  check('servidor reiniciado encerra a sessão antiga', true);
  finish(0);
} catch (error) {
  console.error(`FALHOU: ${error.message}`);
  finish(1);
}
