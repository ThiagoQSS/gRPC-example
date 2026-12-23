import http from 'node:http';
import { hostname } from 'node:os';
import { WebSocketServer } from 'ws';
import { DEFAULT_PORT } from '../server/config.js';
import { startServer } from '../server/server.js';
import { readAsset } from '../shared/assets.js';
import { startBot } from './bot.js';
import { firstFreePort, lanAddresses } from './network.js';
import { TankSession } from './session.js';

const TYPES = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  svg: 'image/svg+xml',
  woff2: 'font/woff2',
};

/** Porta do link de convite, servida na rede local. */
const GUEST_PORT = 4180;

const MACHINE = hostname().toLowerCase();
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?$/;

const isLocal = (host = '') => LOCAL_HOST.test(host);
/** Quem recebe um link chega por IP ou pelo nome desta máquina, nunca por um site. */
const isOnLan = (host = '') => isLocal(host) || IPV4_HOST.test(host)
  || [MACHINE, `${MACHINE}.local`].includes(host.replace(/:\d+$/, '').toLowerCase());

/**
 * Lado local do cliente. O navegador é só a tela: ele conversa por WebSocket
 * com este processo, e é este processo que fala gRPC com o servidor do jogo.
 * Cada aba é uma sessão independente.
 *
 * Há dois tipos de porta:
 *  - a do dono, só em 127.0.0.1, que pode tudo;
 *  - a do link de convite, uma por partida, aberta na rede local. Por ela só se
 *    entra naquela partida.
 */
export async function startBridge({ port, gamePort = DEFAULT_PORT, guestPort = GUEST_PORT, log = () => {} }) {
  const hosted = new Set();

  /** Reaproveita um servidor nosso que esteja vazio ou sobe outro. */
  async function hostGame() {
    for (const game of hosted) {
      if (game.server.match.players.every((p) => !p)) return game;
    }
    const server = await firstFreePort(gamePort, (p) => startServer({ port: p, log }));
    const game = { server, address: `127.0.0.1:${server.port}`, guests: null };
    hosted.add(game);
    log(`Servidor gRPC no ar na porta ${server.port}`);
    return game;
  }

  async function openToGuests(game) {
    game.guests ??= firstFreePort(guestPort, (p) => serveInterface({
      port: p,
      host: '0.0.0.0',
      accepts: isOnLan,
      attach: (socket) => attachTab(socket, { game: game.address }),
    }));
    return (await game.guests).port;
  }

  const local = await firstFreePort(port, (p) => serveInterface({
    port: p,
    host: '127.0.0.1',
    accepts: isLocal,
    attach: (socket) => attachTab(socket, { hostGame, openToGuests }),
  }));

  return {
    port: local.port,
    url: `http://127.0.0.1:${local.port}`,
    async close() {
      await local.close();
      await Promise.all([...hosted].map(async ({ server, guests }) => {
        await (await guests)?.close();
        await server.close();
      }));
    },
  };
}

/** Serve os arquivos da interface e o WebSocket numa porta. */
async function serveInterface({ port, host, accepts, attach }) {
  const web = http.createServer((request, response) => {
    // Barra DNS rebinding: um site não pode se passar por este endereço.
    if (!accepts(request.headers.host)) return response.writeHead(403).end();
    try {
      const path = new URL(request.url, 'http://local').pathname;
      const file = path === '/' ? 'index.html' : path.slice(1);
      const type = TYPES[file.split('.').pop()];
      if (!type || !/^[\w-]+(\/[\w-]+)*\.\w+$/.test(file)) throw new Error('caminho inválido');
      const body = readAsset(`public/${file}`);
      response.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' }).end(body);
    } catch {
      response.writeHead(404).end('Não encontrado');
    }
  });

  const sockets = new WebSocketServer({
    server: web,
    path: '/ws',
    maxPayload: 16 * 1024,
    verifyClient: ({ origin, req }) =>
      accepts(req.headers.host) && (!origin || origin === `http://${req.headers.host}`),
  });
  sockets.on('connection', attach);
  sockets.on('error', () => {}); // tratado por web.listen

  await new Promise((resolve, reject) => {
    web.once('error', reject);
    web.listen(port, host, () => {
      web.off('error', reject);
      resolve();
    });
  });

  return {
    port: web.address().port,
    async close() {
      for (const socket of sockets.clients) socket.terminate();
      sockets.close();
      web.closeAllConnections();
      await new Promise((resolve) => web.close(resolve));
    },
  };
}

/**
 * Liga uma aba a uma sessão. Com `game` definido, a aba é de um convidado: só
 * joga naquele servidor, e o endereço que ela enviar é ignorado.
 */
function attachTab(socket, { game, hostGame, openToGuests }) {
  let session = null;
  const tell = (message) => {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  };

  function adopt(next, extra = {}) {
    session?.close();
    // A aba pode ter sido fechada enquanto a conexão era feita.
    if (socket.readyState !== socket.OPEN) return void next.leave();
    session = next;
    next.on('event', (event) => tell({ type: 'event', event }));
    next.on('ping', (ms) => tell({ type: 'ping', ms }));
    next.on('status', (status) => tell({ type: 'status', status }));
    next.on('closed', (message) => {
      if (session !== next) return;
      session = null;
      tell({ type: 'closed', message });
    });
    tell({ type: 'session', address: next.address, token: next.token, playerIndex: next.playerIndex, ...extra });
    next.subscribe();
  }

  const actions = {
    async host({ name, bot: withBot }) {
      const hostedGame = await hostGame();
      const { address, server } = hostedGame;
      const link = withBot ? {} : { guestPort: await openToGuests(hostedGame) };
      adopt(await TankSession.join({ address, name }), {
        hosting: { port: server.port, addresses: lanAddresses(), ...link },
      });
      if (withBot) await startBot({ address, skill: 0.3, leaveWhenAlone: true });
    },
    async join({ name, address }) {
      adopt(await TankSession.join({ address: game ?? address, name }));
    },
    async resume({ address, token, playerIndex }) {
      adopt(new TankSession({ address: game ?? address, token: String(token), playerIndex: Number(playerIndex) }));
    },
    async aim({ angleDeg, charge, charging }) {
      session?.aim({ angleDeg: Number(angleDeg), charge: Number(charge), charging: Boolean(charging) });
    },
    async fire({ angleDeg, power }) {
      await session?.fire({ angleDeg: Number(angleDeg), power: Number(power) });
    },
    async rematch() {
      await session?.requestRematch();
    },
    async leave() {
      const leaving = session;
      session = null;
      await leaving?.leave();
      tell({ type: 'left' });
    },
  };

  if (game) delete actions.host;

  socket.on('message', async (data) => {
    let message;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (!message || !Object.hasOwn(actions, message.type)) return;
    try {
      await actions[message.type](message);
    } catch (error) {
      tell({ type: 'error', action: message.type, message: error.message });
    }
  });
  tell({ type: 'hello', role: game ? 'guest' : 'owner' });
  socket.on('error', () => {});
  socket.on('close', () => {
    // Fechar ou recarregar a aba é uma queda, não uma saída: o servidor
    // guarda a vaga pelo período de graça.
    session?.close();
    session = null;
  });
}
