import test from 'node:test';
import assert from 'node:assert/strict';
import { Terrain, createMap, MAP_COUNT } from '../src/server/terrain.js';
import { SHOT, TANK, WORLD } from '../src/server/config.js';
import { restTank, muzzle, simulateShot, tanksInBlast } from '../src/server/physics.js';

const flat = (h = 200) => new Terrain(new Float32Array(WORLD.width / WORLD.columnStep + 1).fill(h));
const place = (terrain, playerIndex, x) => ({ playerIndex, x, ...restTank(terrain, x) });
const shoot = (o) => {
  const terrain = o.terrain ?? flat();
  const tanks = o.tanks ?? [place(terrain, 0, 300), place(terrain, 1, 1500)];
  return simulateShot({ terrain, tanks, shooter: tanks[0], wind: 0, angleDeg: 45, power: 0.5, ...o });
};

test('tank apoia no chão e inclina com o terreno', () => {
  const t = flat(200);
  assert.deepEqual(restTank(t, 300), { y: 200, tilt: 0 });
  t.heights.forEach((_, i) => { t.heights[i] = 100 + i * WORLD.columnStep * 0.5; });
  const r = restTank(t, 300);
  assert.ok(Math.abs(r.tilt - Math.atan(0.5)) < 1e-3);
});

test('sem vento, o alcance bate com a fórmula balística', () => {
  const r = shoot({ power: 0.4 });
  const v = SHOT.minSpeed + (SHOT.maxSpeed - SHOT.minSpeed) * 0.4;
  const t = flat();
  const m = muzzle(place(t, 0, 300), 45);
  const vy = v * Math.SQRT1_2, dy = m.y - 200;
  const time = (vy + Math.sqrt(vy * vy + 2 * WORLD.gravity * dy)) / WORLD.gravity;
  assert.equal(r.impact, 'IMPACT_TERRAIN');
  assert.ok(Math.abs(r.impactX - (m.x + vy * time)) < 6, `${r.impactX}`);
  assert.ok(Math.abs(r.flightMs - time * 1000) < 25);
});

test('mais carga vai mais longe', () => {
  assert.ok(shoot({ power: 0.6 }).impactX > shoot({ power: 0.3 }).impactX + 100);
});

test('vento desloca o tiro na direção em que sopra', () => {
  const calm = shoot({ power: 0.5 }).impactX;
  assert.ok(shoot({ power: 0.5, wind: 40 }).impactX > calm + 20);
  assert.ok(shoot({ power: 0.5, wind: -40 }).impactX < calm - 20);
});

test('acertar o adversário em cheio é impacto no tank', () => {
  const terrain = flat();
  const tanks = [place(terrain, 0, 300), place(terrain, 1, 500)];
  const r = shoot({ terrain, tanks, angleDeg: 0, power: 1 });
  assert.equal(r.impact, 'IMPACT_TANK');
  assert.deepEqual(tanksInBlast(tanks, r.impactX, r.impactY), [1]);
});

test('tiro que sai do mapa não explode', () => {
  const r = shoot({ angleDeg: 135, power: 1 });
  assert.equal(r.impact, 'IMPACT_OUT_OF_BOUNDS');
});

test('explosão perto fere, longe não, e o próprio atirador não é imune', () => {
  const terrain = flat();
  const tanks = [place(terrain, 0, 300), place(terrain, 1, 900)];
  const edge = 900 + TANK.halfWidth;
  assert.deepEqual(tanksInBlast(tanks, edge + SHOT.damageRadius - 2, 200), [1]);
  assert.deepEqual(tanksInBlast(tanks, edge + SHOT.damageRadius + 2, 200), []);
  assert.deepEqual(tanksInBlast(tanks, 300, 200), [0]);
});

test('trajetória começa na boca do canhão e termina no impacto', () => {
  const t = flat();
  const m = muzzle(place(t, 0, 300), 45);
  const r = shoot({});
  assert.ok(Math.hypot(r.xs[0] - m.x, r.ys[0] - m.y) < 0.01);
  assert.equal(r.xs.at(-1), r.impactX);
  assert.equal(r.ys.at(-1), r.impactY);
  assert.equal(r.xs.length, r.ys.length);
  assert.ok(Math.ceil(r.flightMs / SHOT.sampleMs) + 1 >= r.xs.length);
});

test('boca do canhão enterrada explode na hora', () => {
  const t = flat();
  const tanks = [place(t, 0, 300), place(t, 1, 1400)];
  for (let i = 0; i < t.heights.length; i++) if (i * WORLD.columnStep > 330) t.heights[i] = 320;
  const r = shoot({ terrain: t, tanks, angleDeg: 0 });
  assert.equal(r.flightMs, 0);
  assert.equal(r.impact, 'IMPACT_TERRAIN');
});

test('todo ângulo permitido sai do próprio tank sem se acertar, em terreno plano', () => {
  for (let a = 0; a <= 180; a += 5) {
    if (a >= 85 && a <= 95) continue; // tiro na vertical volta de propósito
    const r = shoot({ angleDeg: a, power: 0.6, tanks: [place(flat(), 0, 800)] });
    assert.ok(r.flightMs > 80, `ângulo ${a}`);
  }
});

test('em todos os mapas é possível acertar dos dois lados, mesmo com vento máximo', () => {
  for (let i = 0; i < MAP_COUNT; i++) {
    const map = createMap(i);
    const tanks = map.spawns.map((x, p) => place(map.terrain, p, x));
    for (const p of [0, 1]) for (const wind of [-WORLD.maxWind, 0, WORLD.maxWind]) {
      let hits = 0;
      for (let a = 20; a <= 80; a += 4) for (let pw = 0.3; pw <= 1; pw += 0.02) {
        const r = simulateShot({ terrain: map.terrain, tanks, shooter: tanks[p], angleDeg: p ? 180 - a : a, power: pw, wind });
        if (r.impact !== 'IMPACT_OUT_OF_BOUNDS' && tanksInBlast(tanks, r.impactX, r.impactY).includes(1 - p)) hits++;
      }
      assert.ok(hits >= 3, `${map.name} jogador ${p} vento ${wind}: ${hits}`);
    }
  }
});
