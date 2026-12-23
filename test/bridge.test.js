import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import WebSocket from 'ws';
import { startBridge } from '../src/client/bridge.js';

let bridge, sockets;
beforeEach(async () => { bridge = await startBridge({ port: 0, gamePort: 0, guestPort: 0 }); sockets = []; });
afterEach(async () => { sockets.forEach((s) => s.terminate()); await bridge.close(); });

async function tab(headers, port = bridge.port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
  sockets.push(ws);
  ws.log = [];
  ws.on('message', (m) => { ws.log.push(JSON.parse(m)); ws.emit('json'); });
  ws.next = async (pred) => {
    for (;;) {
      const i = ws.log.findIndex(pred);
      if (i >= 0) return ws.log.splice(0, i + 1).at(-1);
      await once(ws, 'json', { signal: AbortSignal.timeout(8000) });
    }
  };
  await once(ws, 'open');
  ws.say = (m) => ws.send(JSON.stringify(m));
  return ws;
}
const get = (path, headers = {}, port = bridge.port) => new Promise((ok, no) => {
  http.get({ host: '127.0.0.1', port, path, headers }, (r) => {
    let body = ''; r.on('data', (d) => (body += d)); r.on('end', () => ok({ status: r.statusCode, body, type: r.headers['content-type'] }));
  }).on('error', no);
});

test('serve a interface e não deixa sair da pasta pública', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.match(page.type, /text\/html/);
  for (const p of ['/../package.json', '/..%2fpackage.json', '/js/..%5c..%5cpackage.json', '/nada.js']) {
    assert.equal((await get(p)).status, 404, p);
  }
});

test('página de outro site não controla o cliente local', async () => {
  await assert.rejects(tab({ origin: 'https://exemplo.com' }));
  assert.equal((await get('/', { host: 'exemplo.com' })).status, 403);
});

test('hospedar, entrar, mirar e atirar por duas abas', async () => {
  const a = await tab(), b = await tab();
  a.say({ type: 'host', name: 'Ana' });
  const session = await a.next((m) => m.type === 'session');
  assert.ok(session.hosting.port > 0);
  b.say({ type: 'join', name: 'Beto', address: `127.0.0.1:${session.hosting.port}` });
  const { event } = await a.next((m) => m.event?.state?.phase === 'PHASE_AIMING');
  const [me, foe] = event.state.turnPlayer === 0 ? [a, b] : [b, a];
  me.say({ type: 'fire', angleDeg: 90, power: 0.1 });
  await foe.next((m) => m.event?.shot);
  foe.say({ type: 'fire', angleDeg: 90, power: 0.1 });
  assert.match((await foe.next((m) => m.type === 'error')).message, /./);
});

test('mensagem malformada não derruba o cliente', async () => {
  const a = await tab();
  a.send('{{{'); a.say({ type: '???' }); a.say(null); a.say({ type: 'fire' });
  a.say({ type: 'join', name: 'x', address: '' });
  assert.equal((await a.next((m) => m.type === 'error')).type, 'error');
  assert.equal((await get('/')).status, 200);
});

test('recarregar a aba retoma a sessão', async () => {
  const a = await tab();
  a.say({ type: 'host', name: 'Ana' });
  const s = await a.next((m) => m.type === 'session');
  a.terminate();
  const again = await tab();
  again.say({ type: 'resume', address: s.address, token: s.token, playerIndex: s.playerIndex });
  assert.equal((await again.next((m) => m.event?.state)).event.state.yourIndex, 0);
});

test('treino coloca um robô como adversário', async () => {
  const a = await tab();
  a.say({ type: 'host', name: 'Ana', bot: true });
  const { event } = await a.next((m) => m.event?.state?.phase === 'PHASE_AIMING');
  assert.equal(event.state.tanks.length, 2);
});

/** Cria uma partida e devolve a aba de quem criou e a porta do link. */
async function hostWithLink() {
  const host = await tab();
  host.say({ type: 'host', name: 'Ana' });
  const { hosting } = await host.next((m) => m.type === 'session');
  return { host, hosting };
}

test('convidado abre o link, entra só com o nome e joga', async () => {
  const { host, hosting } = await hostWithLink();
  assert.equal((await get('/', {}, hosting.guestPort)).status, 200);
  const guest = await tab(undefined, hosting.guestPort);
  assert.equal((await guest.next((m) => m.type === 'hello')).role, 'guest');
  guest.say({ type: 'join', name: 'Beto' });
  const { event } = await guest.next((m) => m.event?.state?.phase === 'PHASE_AIMING');
  assert.equal(event.state.yourIndex, 1);
  const shooter = event.state.turnPlayer === 1 ? guest : host;
  await host.next((m) => m.event?.state?.phase === 'PHASE_AIMING');
  shooter.say({ type: 'fire', angleDeg: 90, power: 0.1 });
  await Promise.all([host, guest].map((t) => t.next((m) => m.event?.shot)));
});

test('convidado recarrega a página e retoma a partida', async () => {
  const { hosting } = await hostWithLink();
  const guest = await tab(undefined, hosting.guestPort);
  guest.say({ type: 'join', name: 'Beto' });
  const s = await guest.next((m) => m.type === 'session');
  guest.terminate();
  const again = await tab(undefined, hosting.guestPort);
  again.say({ type: 'resume', token: s.token, playerIndex: s.playerIndex });
  assert.equal((await again.next((m) => m.event?.state)).event.state.yourIndex, 1);
});

test('convidado não cria partidas nem escolhe a que endereço o programa se conecta', async () => {
  const { host, hosting } = await hostWithLink();
  const guest = await tab(undefined, hosting.guestPort);
  guest.say({ type: 'host', name: 'Intruso' });
  // O endereço enviado é ignorado: cai na partida do link, não em 127.0.0.1:1.
  guest.say({ type: 'join', name: 'Beto', address: '127.0.0.1:1' });
  const s = await guest.next((m) => m.type === 'session' || m.type === 'error');
  assert.equal(s.type, 'session');
  assert.equal(s.hosting, undefined);
  assert.equal(s.playerIndex, 1);
  const { event } = await host.next((m) => m.event?.state?.tanks.length === 2);
  assert.equal(event.state.tanks[1].name, 'Beto');
});

test('link do convidado recusa nomes de site desconhecidos e outras origens', async () => {
  const { hosting } = await hostWithLink();
  assert.equal((await get('/', { host: 'exemplo.com' }, hosting.guestPort)).status, 403);
  assert.equal((await get('/', { host: `192.168.0.7:${hosting.guestPort}` }, hosting.guestPort)).status, 200);
  await assert.rejects(tab({ origin: 'https://exemplo.com' }, hosting.guestPort));
});

test('treino não abre link para a rede e a interface local se apresenta como dona', async () => {
  const a = await tab();
  assert.equal((await a.next((m) => m.type === 'hello')).role, 'owner');
  a.say({ type: 'host', name: 'Ana', bot: true });
  assert.equal((await a.next((m) => m.type === 'session')).hosting.guestPort, undefined);
});

test('URL malformada não derruba o programa', async () => {
  assert.equal((await get('//')).status, 404);
  assert.equal((await get('/')).status, 200);
});
