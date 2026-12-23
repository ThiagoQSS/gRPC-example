import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { startServer } from '../src/server/server.js';
import { TankSession } from '../src/client/session.js';
import { startBot, chooseShot } from '../src/client/bot.js';
import { createMap, MAP_COUNT } from '../src/server/terrain.js';
import { restTank, simulateShot, tanksInBlast } from '../src/server/physics.js';

test('robô sem erro acerta o alvo em todos os mapas', () => {
  for (let i = 0; i < MAP_COUNT; i++) for (const p of [0, 1]) {
    const map = createMap(i);
    const tanks = map.spawns.map((x, playerIndex) => ({ playerIndex, x, ...restTank(map.terrain, x) }));
    const world = { terrain: map.terrain, tanks, wind: -35 };
    const shot = chooseShot(world, p, 1);
    const r = simulateShot({ ...world, shooter: tanks[p], ...shot });
    assert.deepEqual(tanksInBlast(tanks, r.impactX, r.impactY), [1 - p], `${map.name} ${p}`);
  }
});

test('robô de treino fica durante a queda do humano e sai quando ele sai', async () => {
  const server = await startServer({ port: 0, host: '127.0.0.1' });
  const address = `127.0.0.1:${server.port}`;
  try {
    const human = await TankSession.join({ address, name: 'Ana' });
    human.subscribe();
    const bot = await startBot({ address, leaveWhenAlone: true });
    while (server.match.phase !== 'PHASE_AIMING') await once(human, 'event');
    human.close();
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(bot.closed, false);
    const back = new TankSession({ address, token: human.token, playerIndex: 0 });
    back.subscribe();
    await once(back, 'event');
    await back.leave();
    for (let i = 0; i < 50 && !bot.closed; i++) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(server.match.players, [null, null]);
    assert.equal(bot.closed, true);
  } finally {
    await server.close();
  }
});
