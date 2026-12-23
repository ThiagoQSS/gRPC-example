import { spawn } from 'node:child_process';
import { networkInterfaces } from 'node:os';

const VIRTUAL = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|bridge|loopback/i;

/**
 * Endereços IPv4 desta máquina na rede, os mais prováveis primeiro. Os de
 * adaptadores virtuais só aparecem se não houver nenhum outro.
 */
export function lanAddresses(interfaces = networkInterfaces()) {
  const found = [];
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const { family, internal, address } of entries) {
      if (family !== 'IPv4' || internal || address.startsWith('169.254.')) continue;
      found.push({ address, virtual: VIRTUAL.test(name) });
    }
  }
  const real = found.filter((f) => !f.virtual);
  const home = (f) => (f.address.startsWith('192.168.') ? 0 : 1);
  return (real.length ? real : found).sort((x, y) => home(x) - home(y)).map((f) => f.address);
}

/** Abre o navegador padrão; se não der, o endereço já está no terminal. */
export function openBrowser(url) {
  const [command, args] = {
    win32: ['cmd', ['/c', 'start', '""', url]],
    darwin: ['open', [url]],
  }[process.platform] ?? ['xdg-open', [url]];
  const child = spawn(command, args, {
    stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: true,
  });
  child.on('error', () => {});
  child.unref();
}

/** Tenta `start(port)` em portas consecutivas até achar uma livre. */
export async function firstFreePort(port, start, attempts = 20) {
  for (let i = 0; ; i++) {
    try {
      return await start(port === 0 ? 0 : port + i);
    } catch (error) {
      if (port === 0 || i + 1 >= attempts || !/EADDRINUSE|EACCES|No address added/i.test(`${error.code} ${error.message}`)) throw error;
    }
  }
}
