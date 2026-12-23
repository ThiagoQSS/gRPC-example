import test, { beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/server/match.js';
import { RULES, SHOT, WORLD } from '../src/server/config.js';

let match, events;
const of = (kind) => events.filter((e) => e[kind]).map((e) => e[kind]);
const last = (kind) => of(kind).at(-1);

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  events = [];
  match = new Match({ onEvent: (e) => events.push(e), random: () => 0.75 });
});
afterEach(() => { match.dispose(); mock.timers.reset(); });

const seat = (name) => { const s = match.join(name); match.connect(s.sessionToken); return s.sessionToken; };
const start = () => [seat('Ana'), seat('Beto')];
const code = (c) => (e) => e.code === c;
const WILD = { angleDeg: 90, power: 0.0 };
/** Derruba o tank adversário para perto e atira nele à queima-roupa. */
function hitEnemy(tokens) {
  const p = match.turnPlayer;
  const me = match.players[p], foe = match.players[1 - p];
  match.terrain.heights.fill(300);
  me.x = p ? 900 : 700; foe.x = p ? 700 : 900;
  me.y = foe.y = 300; me.tilt = foe.tilt = 0;
  match.fire(tokens[p], { angleDeg: p ? 180 : 0, power: 1 });
}
const settle = () => mock.timers.tick(last('shot').flightMs + RULES.settleMs);

test('partida só começa com os dois conectados', () => {
  const a = seat('Ana');
  assert.equal(match.phase, 'PHASE_WAITING');
  const b = match.join('Beto');
  assert.equal(match.phase, 'PHASE_WAITING');
  match.connect(b.sessionToken);
  assert.equal(match.phase, 'PHASE_AIMING');
  assert.ok(a);
});

test('terceiro jogador é recusado', () => {
  start();
  assert.throws(() => match.join('Caio'), code('RESOURCE_EXHAUSTED'));
});

test('nome é limpo, limitado e tem valor padrão', () => {
  match.join('   ');
  match.join('  Um nome\n absurdamente comprido demais ');
  assert.equal(match.players[0].name, 'Jogador 1');
  assert.ok(match.players[1].name.length <= RULES.maxNameLength);
  assert.ok(!match.players[1].name.includes('\n'));
});

test('token inválido é rejeitado', () => {
  start();
  assert.throws(() => match.fire('falso', WILD), code('UNAUTHENTICATED'));
  assert.throws(() => match.connect(undefined), code('UNAUTHENTICATED'));
});

test('fora da vez não atira', () => {
  const t = start();
  assert.throws(() => match.fire(t[1 - match.turnPlayer], WILD), code('FAILED_PRECONDITION'));
});

test('não dá para atirar duas vezes no mesmo turno', () => {
  const t = start();
  const p = match.turnPlayer;
  match.fire(t[p], WILD);
  assert.throws(() => match.fire(t[p], WILD), code('FAILED_PRECONDITION'));
});

test('valores absurdos são recusados sem gastar o turno', () => {
  const t = start();
  const p = match.turnPlayer;
  for (const bad of [{ angleDeg: NaN, power: 0.5 }, { angleDeg: 45, power: 1.5 }, { angleDeg: 45, power: -0.1 },
    { angleDeg: 270, power: 0.5 }, { angleDeg: 45, power: Infinity }]) {
    assert.throws(() => match.fire(t[p], bad), code('INVALID_ARGUMENT'));
  }
  assert.equal(match.phase, 'PHASE_AIMING');
});

test('vez passa ao adversário depois que o tiro termina', () => {
  const t = start();
  const p = match.turnPlayer;
  match.fire(t[p], { angleDeg: p ? 120 : 60, power: 0.2 });
  assert.equal(match.phase, 'PHASE_RESOLVING');
  mock.timers.tick(last('shot').flightMs + RULES.settleMs - 5);
  assert.equal(match.phase, 'PHASE_RESOLVING');
  mock.timers.tick(10);
  assert.equal(match.phase, 'PHASE_AIMING');
  assert.equal(match.turnPlayer, 1 - p);
  assert.equal(last('turn').previousTimedOut, false);
});

test('tempo esgotado passa a vez', () => {
  start();
  const p = match.turnPlayer;
  mock.timers.tick(RULES.turnMs + RULES.latencySlackMs);
  assert.equal(match.turnPlayer, 1 - p);
  assert.equal(last('turn').previousTimedOut, true);
});

test('tiro altera o terreno do servidor e informa o trecho', () => {
  const t = start();
  const before = Float32Array.from(match.terrain.heights);
  match.fire(t[match.turnPlayer], { angleDeg: match.turnPlayer ? 120 : 60, power: 0.3 });
  const shot = last('shot');
  assert.equal(shot.impact, 'IMPACT_TERRAIN');
  before.set(shot.terrainPatch.heights, shot.terrainPatch.startColumn);
  assert.deepEqual(before, match.terrain.heights);
});

test('quatro acertos destroem o tank, três não', () => {
  const t = start();
  const victim = 1 - match.turnPlayer;
  for (let hit = 1; hit <= 4; hit++) {
    hitEnemy(t);
    assert.deepEqual(last('shot').damaged, [victim]);
    assert.equal(match.players[victim].hp, 4 - hit);
    settle();
    if (hit < 4) {
      assert.equal(match.phase, 'PHASE_AIMING');
      mock.timers.tick(RULES.turnMs + RULES.latencySlackMs); // vítima perde a vez
    }
  }
  assert.equal(match.phase, 'PHASE_FINISHED');
  assert.deepEqual(last('over'), { draw: false, winnerIndex: 1 - victim, forfeit: false });
  assert.equal(match.players[1 - victim].wins, 1);
});

test('vento é igual para os dois na rodada e respeita o limite', () => {
  match.dispose();
  let seed = 1;
  match = new Match({ onEvent: (e) => events.push(e), random: () => (seed = (seed * 16807) % 2147483647) / 2147483647 });
  start();
  const winds = [match.wind];
  for (let i = 0; i < 9; i++) { mock.timers.tick(RULES.turnMs + RULES.latencySlackMs); winds.push(match.wind); }
  for (let i = 0; i < 10; i += 2) assert.equal(winds[i], winds[i + 1]);
  assert.ok(new Set(winds).size >= 4);
  assert.ok(winds.every((w) => Math.abs(w) <= WORLD.maxWind));
});

test('mira só é repassada quando é a vez e ignora lixo', () => {
  const t = start();
  const p = match.turnPlayer;
  assert.equal(match.aim(t[p], { angleDeg: 50, charge: 0.5, charging: true }), true);
  assert.equal(match.aim(t[1 - p], { angleDeg: 50, charge: 0, charging: false }), false);
  assert.equal(match.aim(t[p], { angleDeg: NaN, charge: 0, charging: false }), false);
  assert.equal(of('aim').length, 1);
  assert.deepEqual(last('aim'), { playerIndex: p, angleDeg: 50, charge: 0.5, charging: true });
});

test('queda abre período de graça e a reconexão retoma a partida', () => {
  const t = start();
  match.disconnect(t[0]);
  assert.deepEqual(last('presence'), { playerIndex: 0, connected: false, graceMs: RULES.graceMs });
  mock.timers.tick(RULES.graceMs - 100);
  match.connect(t[0]);
  mock.timers.tick(500);
  assert.notEqual(match.phase, 'PHASE_FINISHED');
  assert.equal(last('presence').connected, true);
});

test('quem não volta perde por abandono e libera a vaga', () => {
  const t = start();
  match.disconnect(t[0]);
  mock.timers.tick(RULES.graceMs);
  assert.deepEqual(last('over'), { draw: false, winnerIndex: 1, forfeit: true });
  assert.equal(match.players[0], null);
  seat('Caio');
  assert.equal(match.phase, 'PHASE_AIMING');
  assert.equal(match.players[0].name, 'Caio');
});

test('sair de propósito encerra na hora, mesmo com tiro no ar', () => {
  const t = start();
  match.fire(t[match.turnPlayer], WILD);
  match.leave(t[1]);
  assert.equal(match.phase, 'PHASE_FINISHED');
  mock.timers.tick(20000);
  assert.equal(match.phase, 'PHASE_FINISHED');
  assert.equal(of('over').length, 1);
});

test('entrar e nunca assinar não prende a vaga', () => {
  match.join('Fantasma');
  mock.timers.tick(RULES.graceMs);
  assert.equal(match.players[0], null);
});

test('revanche precisa dos dois votos, troca o mapa e quem começa', () => {
  const t = start();
  const first = match.turnPlayer, map = match.map.name;
  assert.throws(() => match.requestRematch(t[0]), code('FAILED_PRECONDITION'));
  for (let i = 0; i < 4; i++) { hitEnemy(t); settle(); if (i < 3) mock.timers.tick(RULES.turnMs + RULES.latencySlackMs); }
  match.requestRematch(t[0]);
  assert.equal(match.phase, 'PHASE_FINISHED');
  match.requestRematch(t[0]);
  assert.equal(match.phase, 'PHASE_FINISHED');
  match.requestRematch(t[1]);
  assert.equal(match.phase, 'PHASE_AIMING');
  assert.notEqual(match.map.name, map);
  assert.equal(match.turnPlayer, 1 - first);
  assert.ok(match.players.every((p) => p.hp === RULES.maxHp && !p.wantsRematch));
});

test('snapshot tem tudo para redesenhar do zero, com tempo restante correto', () => {
  start();
  mock.timers.tick(5000);
  const s = match.snapshot(1);
  assert.equal(s.yourIndex, 1);
  assert.equal(s.terrain.length, WORLD.width / WORLD.columnStep + 1);
  assert.equal(s.tanks.length, 2);
  assert.equal(s.timeLeftMs, RULES.turnMs - 5000);
  assert.equal(s.world.maxHp, 4);
  assert.ok(!JSON.stringify(s).includes(match.players[0].token));
  assert.ok(SHOT.craterRadius > 0);
});

test('reconectar na tela final depois de uma revanche não reinicia sozinho', () => {
  const t = start();
  const playOut = () => {
    for (let i = 0; i < 4; i++) { hitEnemy(t); settle(); if (i < 3) mock.timers.tick(RULES.turnMs + RULES.latencySlackMs); }
  };
  playOut();
  t.forEach((k) => match.requestRematch(k));
  playOut();
  match.disconnect(t[0]);
  match.connect(t[0]);
  assert.equal(match.phase, 'PHASE_FINISHED');
});

test('cortar o nome não parte um emoji ao meio', () => {
  match.join('123456789012345🚀🚀');
  assert.equal(match.players[0].name, '123456789012345🚀');
});

test('snapshot informa onde o solo foi queimado, para quem reconecta', () => {
  const t = start();
  assert.ok(match.snapshot(0).scorched.every((s) => !s));
  match.fire(t[match.turnPlayer], { angleDeg: match.turnPlayer ? 120 : 60, power: 0.3 });
  const column = Math.round(last('shot').impactX / WORLD.columnStep);
  const { scorched, terrain } = match.snapshot(0);
  assert.equal(scorched.length, terrain.length);
  assert.equal(scorched[column], true);
  assert.equal(scorched[column + 40], false);
});
