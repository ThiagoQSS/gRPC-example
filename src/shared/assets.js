import { readFileSync } from 'node:fs';
import sea from 'node:sea';

const packaged = sea.isSea();

/**
 * Lê um arquivo do projeto pelo caminho relativo à raiz. No executável único
 * os arquivos ficam embutidos; no código-fonte são lidos do disco.
 */
export function readAsset(path) {
  if (packaged) return Buffer.from(sea.getAsset(path));
  return readFileSync(new URL(`../../${path}`, import.meta.url));
}
