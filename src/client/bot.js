import { simulateShot } from '../server/physics.js';
import { Terrain } from '../server/terrain.js';
import { TankSession } from './session.js';

const CHARGE_FRAME_MS = 50;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const between = (a, b) => a + Math.random() * (b - a);

/**
 * Adversário automático. É um cliente gRPC como outro qualquer: só conhece o
 * que o servidor transmite e só age pelas mesmas chamadas de um humano.
 * `skill` vai de 0 (péssimo) a 1 (não erra).
 */
export async function startBot({ address, name = 'Robô', skill = 0.6, rematch = true, leaveWhenAlone = false }) {
  const session = await TankSession.join({ address, name });
  let world = null;
  let missed = false; // o último tiro errou?
  let hadOpponent = false;

  const myTurn = () => world?.phase === 'PHASE_AIMING' && world.turnPlayer === session.playerIndex;

  async function play() {
    const turn = world.turnNumber;
    const stillMine = () => !session.closed && myTurn() && world.turnNumber === turn;
    const shot = chooseShot(world, session.playerIndex, skill, missed);
    await sleep(between(700, 1500));
    const from = world.tanks.find((t) => t.playerIndex === session.playerIndex)?.angleDeg ?? 90;
    for (let i = 1; i <= 12 && stillMine(); i++) {
      session.aim({ angleDeg: from + (shot.angleDeg - from) * (i / 12), charge: 0, charging: false });
      await sleep(CHARGE_FRAME_MS);
    }
    const frames = Math.ceil((shot.power * world.world.chargeMs) / CHARGE_FRAME_MS);
    for (let i = 0; i < frames && stillMine(); i++) {
      session.aim({ angleDeg: shot.angleDeg, charge: (shot.power * i) / frames, charging: true });
      await sleep(CHARGE_FRAME_MS);
    }
    if (stillMine()) await session.fire(shot).catch(() => {});
  }

  session.on('event', (event) => {
    if (event.state) {
      world = event.state;
      world.terrain = new Terrain(Float32Array.from(world.terrain));
      const alone = world.tanks.length < 2;
      if (alone && hadOpponent && leaveWhenAlone) return void session.leave();
      hadOpponent = !alone;
      if (world.turnNumber === 1) missed = false;
      if (myTurn()) play();
      if (rematch && world.phase === 'PHASE_FINISHED' && world.tanks.length === 2) vote();
    } else if (event.turn) {
      Object.assign(world, event.turn, { phase: 'PHASE_AIMING', turnPlayer: event.turn.playerIndex });
      if (myTurn()) play();
    } else if (event.shot) {
      world.phase = 'PHASE_RESOLVING';
      world.tanks = event.shot.tanks;
      const patch = event.shot.terrainPatch;
      if (patch) world.terrain.heights.set(patch.heights, patch.startColumn);
      if (event.shot.playerIndex === session.playerIndex) missed = !event.shot.damaged.length;
    } else if (event.over) {
      world.phase = 'PHASE_FINISHED';
      if (rematch && !event.over.forfeit) vote();
    }
  });

  const vote = () => setTimeout(() => {
    if (!session.closed) session.requestRematch().catch(() => {});
  }, 1500);

  session.subscribe();
  return session;
}

/** Busca o tiro que cai mais perto do alvo e acrescenta um erro humano. */
export function chooseShot(world, playerIndex, skill, missed = false) {
  const me = world.tanks.find((t) => t.playerIndex === playerIndex);
  const foe = world.tanks.find((t) => t.playerIndex !== playerIndex);
  if (!me || !foe) return { angleDeg: 90, power: 0.3 };
  const toRight = foe.x > me.x;
  let best = { score: Infinity };
  for (let elevation = 35; elevation <= 80; elevation += 3) {
    for (let power = 0.2; power <= 1; power += 0.02) {
      const angleDeg = toRight ? elevation : 180 - elevation;
      const shot = simulateShot({
        terrain: world.terrain, tanks: world.tanks, shooter: me, angleDeg, power, wind: world.wind,
      });
      const score = Math.hypot(shot.impactX - foe.x, shot.impactY - foe.y) + Math.random() * 12;
      if (score < best.score) best = { score, angleDeg, power };
    }
  }
  // Errou da última vez? Corrige a mira e erra menos agora.
  const sloppiness = (1 - skill) * (missed ? 0.6 : 1);
  return {
    angleDeg: best.angleDeg + between(-7, 7) * sloppiness,
    power: Math.min(1, Math.max(0, best.power + between(-0.09, 0.09) * sloppiness)),
  };
}
