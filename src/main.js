import { parseArgs } from 'node:util';
import { startBot } from './client/bot.js';
import { startBridge } from './client/bridge.js';
import { lanAddresses, openBrowser } from './client/network.js';
import { DEFAULT_PORT } from './server/config.js';
import { startServer } from './server/server.js';

const HELP = `
Duelo de Tanks (gRPC)

  (sem argumentos)       abre o jogo; dá para criar ou entrar numa partida
  server                 só o servidor autoritativo, sem interface
  bot [endereço]         um robô que entra na partida (padrão: 127.0.0.1)

Opções
  --game-port <n>        porta gRPC (padrão ${DEFAULT_PORT})
  --port <n>             porta local da interface (padrão 4170)
  --no-open              não abre o navegador
  --help                 mostra esta ajuda
`;

const log = (message) => console.log(`[${new Date().toLocaleTimeString('pt-BR')}] ${message}`);

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'game-port': { type: 'string', default: String(DEFAULT_PORT) },
      port: { type: 'string', default: '4170' },
      'no-open': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) return console.log(HELP);
  const gamePort = toPort(values['game-port']);
  const [command = 'play', address = '127.0.0.1'] = positionals;

  if (command === 'server') {
    const server = await startServer({ port: gamePort, log });
    log(`Servidor gRPC na porta ${server.port}. Endereços para os jogadores:`);
    for (const ip of [...lanAddresses(), '127.0.0.1 (nesta máquina)']) console.log(`    ${ip}`);
  } else if (command === 'bot') {
    const bot = await startBot({ address });
    log(`Robô conectado em ${bot.address}`);
    bot.on('closed', (reason) => {
      log(reason);
      process.exit(0);
    });
  } else if (command === 'play') {
    const bridge = await startBridge({ port: toPort(values.port), gamePort, log });
    console.log(`\n  Duelo de Tanks\n\n  Jogue em  ${bridge.url}\n  Deixe esta janela aberta. Ctrl+C encerra.\n`);
    if (!values['no-open']) openBrowser(bridge.url);
  } else {
    console.error(`Comando desconhecido: ${command}\n${HELP}`);
    process.exitCode = 1;
  }
}

function toPort(text) {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Porta inválida: ${text}`);
  return port;
}

main().catch((error) => {
  console.error(/EADDRINUSE|No address added/.test(error.message)
    ? 'Essa porta já está em uso. Escolha outra com --game-port.'
    : error.message);
  process.exit(1);
});
