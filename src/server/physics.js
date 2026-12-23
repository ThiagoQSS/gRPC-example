import { SHOT, TANK, WORLD } from './config.js';

const DEG = Math.PI / 180;

/** Altura e inclinação de um tank apoiado no terreno em x. */
export function restTank(terrain, x) {
  const reach = TANK.halfWidth * 0.8;
  const left = terrain.heightAt(x - reach);
  const right = terrain.heightAt(x + reach);
  return { y: (left + right) / 2, tilt: Math.atan2(right - left, 2 * reach) };
}

/** Eixo da torre em coordenadas do mundo. */
export function turretPivot(tank) {
  return {
    x: tank.x - Math.sin(tank.tilt) * TANK.turretHeight,
    y: tank.y + Math.cos(tank.tilt) * TANK.turretHeight,
  };
}

export function muzzle(tank, angleDeg) {
  const pivot = turretPivot(tank);
  return {
    x: pivot.x + Math.cos(angleDeg * DEG) * TANK.barrelLength,
    y: pivot.y + Math.sin(angleDeg * DEG) * TANK.barrelLength,
  };
}

/** Distância de um ponto ao casco (caixa inclinada); 0 se estiver dentro. */
function distanceToHull(tank, x, y) {
  const dx = x - tank.x, dy = y - tank.y;
  const cos = Math.cos(tank.tilt), sin = Math.sin(tank.tilt);
  const along = dx * cos + dy * sin;
  const up = -dx * sin + dy * cos;
  const outX = Math.max(0, Math.abs(along) - TANK.halfWidth);
  const outY = Math.max(0, -up, up - TANK.bodyHeight);
  return Math.hypot(outX, outY);
}

/** Índices dos jogadores feridos por uma explosão. */
export function tanksInBlast(tanks, x, y) {
  return tanks
    .filter((tank) => distanceToHull(tank, x, y) <= SHOT.damageRadius)
    .map((tank) => tank.playerIndex);
}

/** Simula o voo completo com passo fixo. Não altera nada: só calcula. */
export function simulateShot({ terrain, tanks, shooter, angleDeg, power, wind }) {
  const start = muzzle(shooter, angleDeg);
  const speed = SHOT.minSpeed + (SHOT.maxSpeed - SHOT.minSpeed) * power;
  let { x, y } = start;
  let vx = Math.cos(angleDeg * DEG) * speed;
  let vy = Math.sin(angleDeg * DEG) * speed;
  const dt = SHOT.stepS;
  const stepsPerSample = Math.round(SHOT.sampleMs / 1000 / dt);
  const xs = [x], ys = [y];
  let steps = 0;
  let impact = impactAt(x, y, terrain, tanks);

  while (!impact) {
    // Aceleração constante: esta atualização é exata, não uma aproximação.
    x += vx * dt + 0.5 * wind * dt * dt;
    y += vy * dt - 0.5 * WORLD.gravity * dt * dt;
    vx += wind * dt;
    vy -= WORLD.gravity * dt;
    steps++;
    impact = impactAt(x, y, terrain, tanks);
    if (!impact && steps * dt >= SHOT.maxFlightS) impact = 'IMPACT_OUT_OF_BOUNDS';
    if (!impact && steps % stepsPerSample === 0) {
      xs.push(x);
      ys.push(y);
    }
  }
  if (steps > 0) {
    xs.push(x);
    ys.push(y);
  }
  return { xs, ys, flightMs: steps * dt * 1000, impact, impactX: x, impactY: y };
}

function impactAt(x, y, terrain, tanks) {
  if (x < -WORLD.outMargin || x > WORLD.width + WORLD.outMargin) return 'IMPACT_OUT_OF_BOUNDS';
  if (tanks.some((tank) => distanceToHull(tank, x, y) <= SHOT.radius)) return 'IMPACT_TANK';
  if (y <= terrain.heightAt(x)) return 'IMPACT_TERRAIN';
  return null;
}
