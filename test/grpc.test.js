import test, { before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import grpc from '@grpc/grpc-js';
import { TankDuel } from '../src/shared/proto.js';
import { startServer } from '../src/server/server.js';
import { TankSession, normalizeAddress } from '../src/client/session.js';

let server, address, sessions;
beforeEach(async () => {
  server = await startServer({ port: 0, host: '127.0.0.1', random: () => 0.1 });
  address = `127.0.0.1:${server.port}`;
  sessions = [];
});
afterEach(async () => {
  sessions.forEach((s) => s.close());
  await server.close();
});

/** Cliente de teste que guarda tudo que chega e permite esperar por um evento. */
async function player(name) {
  const s = await TankSession.join({ address, name });
  sessions.push(s);
  s.log = [];
  s.on('event', (e) => s.log.push(e));
  s.next = async (pred) => {
    for (;;) {
      const i = s.log.findIndex(pred);
      if (i >= 0) return s.log.splice(0, i + 1).at(-1);
      await once(s, 'event', { signal: AbortSignal.timeout(8000) });
    }
  };
  s.subscribe();
  return s;
}
const playing = (e) => e.state?.phase === 'PHASE_AIMING';

test('endereço aceita host puro, porta e IPv6', () => {
  assert.equal(normalizeAddress(' 192.168.0.5 '), '192.168.0.5:50051');
  assert.equal(normalizeAddress('pc-da-sala:6000'), 'pc-da-sala:6000');
  assert.equal(normalizeAddress('::1'), '[::1]:50051');
  assert.equal(normalizeAddress('[::1]:7000'), '[::1]:7000');
  assert.equal(normalizeAddress('http://10.0.0.2:50051/'), '10.0.0.2:50051');
  assert.throws(() => normalizeAddress(''));
  assert.throws(() => normalizeAddress('host:99999'));
});

test('primeiro evento é o estado completo e cada jogador recebe o seu índice', async () => {
  const a = await player('Ana');
  const first = await a.next(() => true);
  assert.equal(first.state.phase, 'PHASE_WAITING');
  const b = await player('Beto');
  const [sa, sb] = await Promise.all([a.next(playing), b.next(playing)]);
  assert.equal(sa.state.yourIndex, 0);
  assert.equal(sb.state.yourIndex, 1);
  assert.deepEqual(sa.state.terrain, sb.state.terrain);
  assert.equal(sa.state.tanks[1].name, 'Beto');
});

test('GetServerInfo é público e conta jogadores', async () => {
  await player('Ana');
  const client = new TankDuel(address, grpc.credentials.createInsecure());
  const info = await new Promise((ok, no) => client.getServerInfo({}, (e, r) => (e ? no(e) : ok(r))));
  client.close();
  assert.equal(info.players, 1);
  assert.equal(info.maxPlayers, 2);
});

test('chamada sem token recebe UNAUTHENTICATED', async () => {
  const client = new TankDuel(address, grpc.credentials.createInsecure());
  await assert.rejects(new Promise((ok, no) => client.fire({}, (e, r) => (e ? no(e) : ok(r)))),
    { code: grpc.status.UNAUTHENTICATED });
  const sub = client.subscribe({});
  const [err] = await once(sub, 'error');
  assert.equal(err.code, grpc.status.UNAUTHENTICATED);
  client.close();
});

test('mira e tiro chegam aos dois jogadores; fora da vez volta erro', async () => {
  const a = await player('Ana'), b = await player('Beto');
  const { state } = await a.next(playing);
  await b.next(playing);
  const [me, foe] = state.turnPlayer === 0 ? [a, b] : [b, a];
  me.aim({ angleDeg: 61.5, charge: 0.25, charging: true });
  const seen = await foe.next((e) => e.aim);
  assert.deepEqual(seen.aim, { playerIndex: state.turnPlayer, angleDeg: 61.5, charge: 0.25, charging: true });
  await assert.rejects(foe.fire({ angleDeg: 90, power: 0.5 }), { code: grpc.status.FAILED_PRECONDITION });
  await me.fire({ angleDeg: state.turnPlayer ? 120 : 60, power: 0 });
  const [sa, sb] = await Promise.all([a.next((e) => e.shot), b.next((e) => e.shot)]);
  assert.deepEqual(sa.shot, sb.shot);
  assert.ok(sa.shot.xs.length > 5 && sa.shot.terrainPatch.heights.length > 5);
  const turn = await foe.next((e) => e.turn);
  assert.equal(turn.turn.playerIndex, 1 - state.turnPlayer);
});

test('partida cheia recusa o terceiro com mensagem legível', async () => {
  await player('Ana'); await player('Beto');
  await assert.rejects(TankSession.join({ address, name: 'Caio' }), /dois jogadores/);
});

test('servidor inexistente falha rápido com mensagem legível', async () => {
  const t0 = Date.now();
  await assert.rejects(TankSession.join({ address: '127.0.0.1:1', name: 'x' }), /servidor/i);
  assert.ok(Date.now() - t0 < 7000);
});

test('cair e voltar com o mesmo token retoma a partida', async () => {
  const a = await player('Ana'), b = await player('Beto');
  await Promise.all([a.next(playing), b.next(playing)]);
  b.close();
  const gone = await a.next((e) => e.presence && !e.presence.connected);
  assert.equal(gone.presence.playerIndex, 1);
  const again = new TankSession({ address, token: b.token, playerIndex: 1 });
  sessions.push(again);
  const back = once(again, 'event');
  again.subscribe();
  const [e] = await back;
  assert.equal(e.state.phase, 'PHASE_AIMING');
  assert.equal(e.state.yourIndex, 1);
  assert.ok((await a.next((x) => x.presence)).presence.connected);
});

test('assinar em outro lugar encerra a assinatura antiga sem derrubar o jogador', async () => {
  const a = await player('Ana');
  await a.next(() => true);
  const closed = once(a, 'closed');
  const twin = new TankSession({ address, token: a.token, playerIndex: 0 });
  sessions.push(twin);
  twin.subscribe();
  assert.match((await closed)[0], /outr/i);
  assert.equal(server.match.players[0].connected, true);
});

test('sair avisa o adversário na hora', async () => {
  const a = await player('Ana'), b = await player('Beto');
  await Promise.all([a.next(playing), b.next(playing)]);
  await b.leave();
  const over = await a.next((e) => e.over);
  assert.deepEqual(over.over, { draw: false, winnerIndex: 0, forfeit: true });
});

test('pulso mede a latência', async () => {
  const a = await player('Ana');
  const [ms] = await once(a, 'ping', { signal: AbortSignal.timeout(5000) });
  assert.ok(ms >= 0 && ms < 500);
});
