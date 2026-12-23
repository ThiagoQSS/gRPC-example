import { TAU, clamp, glow, lerp, pick, poly, rand } from './util.js';

const GRAVITY = 300;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Partículas, ondas de choque, textos flutuantes e tremor de câmera. */
export class Effects {
  constructor() {
    this.items = [];
    this.trauma = 0;
    this.whiteout = 0;
  }

  get shake() {
    if (calm.matches) return { x: 0, y: 0 };
    const k = this.trauma ** 2 * 17;
    return { x: rand(-k, k), y: rand(-k, k) };
  }

  add(kind, props) {
    if (this.items.length < 900) this.items.push({ kind, age: 0, life: 1, vx: 0, vy: 0, ...props });
  }

  update(dt, wind, ground) {
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.whiteout = Math.max(0, this.whiteout - dt * 4);
    let alive = 0;
    for (const p of this.items) {
      p.age += dt;
      if (p.age >= p.life) continue;
      this.items[alive++] = p;
      if (p.age < 0) continue; // ainda esperando a vez
      if (p.gravity) p.vy -= GRAVITY * p.gravity * dt;
      if (p.drag) {
        const k = Math.exp(-p.drag * dt);
        p.vx *= k;
        p.vy *= k;
      }
      if (p.drift) p.x += wind * p.drift * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.spin) p.rot += p.spin * dt;
      if (p.bounce) {
        const floor = ground.heightAt(p.x);
        if (p.y < floor && p.vy < 0) {
          p.y = floor;
          p.vy *= -p.bounce;
          p.vx *= 0.55;
          p.spin *= 0.4;
        }
      }
    }
    this.items.length = alive;
  }

  // ---------------------------------------------------------------- Receitas

  muzzle(x, y, angle, power, color) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    this.add('flash', { x: x + dx * 10, y: y + dy * 10, r: 60 + power * 60, life: 0.16, color: '#ffd98a' });
    for (let i = 0; i < 5; i++) {
      const a = angle + (i - 2) * 0.34;
      this.add('spike', { x, y, angle: a, length: (i === 2 ? 46 : 26) * (0.7 + power * 0.6), life: 0.13, color: i % 2 ? '#ffb347' : '#fff3cf' });
    }
    for (let i = 0; i < 12; i++) {
      const v = rand(20, 130) * (0.5 + power);
      const a = angle + rand(-0.4, 0.4);
      this.add('puff', { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 3, r0: 3, r1: rand(9, 18), life: rand(0.4, 0.9), color: pick(['#ffffff', '#d8d2e6', color]), alpha: 0.5, drift: 0.8 });
    }
    this.trauma = Math.max(this.trauma, 0.22 + power * 0.18);
  }

  trail(x, y, color) {
    this.add('puff', { x, y, vx: rand(-6, 6), vy: rand(-6, 6), r0: 4.5, r1: 1, life: 0.55, color, alpha: 0.55, drift: 0.5 });
    if (Math.random() < 0.4) this.add('spark', { x, y, vx: rand(-30, 30), vy: rand(-30, 30), gravity: 0.4, life: 0.4, color: '#ffe2a0', size: 1.5 });
  }

  explosion(x, y, radius, { dirt, smoke }, big = false) {
    const k = big ? 1.55 : 1;
    this.trauma = Math.min(1, this.trauma + (big ? 0.95 : 0.6));
    if (!calm.matches) this.whiteout = Math.max(this.whiteout, big ? 0.5 : 0.16);
    this.add('flash', { x, y, r: radius * 7 * k, life: 0.4, color: '#ffb45e' });
    this.add('flash', { x, y, r: radius * 3 * k, life: 0.22, color: '#ffffff' });
    this.add('ring', { x, y, r0: radius * 0.4, r1: radius * 3.4 * k, width: 9, life: 0.5, color: '#fff1cc', sides: 0 });
    this.add('ring', { x, y, r0: radius * 0.2, r1: radius * 2.3 * k, width: 5, life: 0.62, color: '#ff9b4a', sides: 6, rot: rand(0, 1), spin: 1.4 });
    this.add('ember', { x, y: y - radius * 0.5, r: radius * 1.7, life: 3.6, color: '#ff6a2b' });

    for (let i = 0; i < 16 * k; i++) {
      const a = rand(0, TAU), v = rand(20, 170) * k;
      this.add('fire', { x: x + Math.cos(a) * 6, y: y + Math.sin(a) * 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v + 40, drag: 4, r0: rand(10, 20) * k, r1: rand(18, 30) * k, life: rand(0.3, 0.62), sides: pick([0, 0, 5, 6]), rot: rand(0, 6), spin: rand(-3, 3) });
    }
    for (let i = 0; i < 16 * k; i++) {
      this.add('puff', { age: -rand(0.05, 0.3), x: x + rand(-18, 18), y: y + rand(-6, 16), vx: rand(-34, 34), vy: rand(24, 84) * k, drag: 0.9, r0: rand(8, 14), r1: rand(24, 44) * k, life: rand(1.1, 2.5), color: smoke, alpha: 0.5, drift: 1.1, sides: pick([0, 6]), rot: rand(0, 6), spin: rand(-0.6, 0.6) });
    }
    for (let i = 0; i < 34 * k; i++) {
      const a = rand(0.12, Math.PI - 0.12), v = rand(90, 330) * k;
      this.add('shard', { x: x + rand(-14, 14), y: y + 4, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 1.25, size: rand(3, 9), rot: rand(0, 6), spin: rand(-12, 12), life: rand(1, 2.1), color: pick(dirt), bounce: 0.32 });
    }
    for (let i = 0; i < 38 * k; i++) {
      const a = rand(0, TAU), v = rand(140, 540) * k;
      this.add('spark', { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 2.2, gravity: 0.8, life: rand(0.35, 0.95), color: pick(['#fff4cf', '#ffd070', '#ff8d3c']), size: rand(1.5, 3) });
    }
  }

  /** Pedaços geométricos na cor do time. */
  scrap(x, y, team, count) {
    for (let i = 0; i < count; i++) {
      const a = rand(0.2, Math.PI - 0.2), v = rand(120, 380);
      this.add('shard', { x, y: y + 14, vx: Math.cos(a) * v, vy: Math.sin(a) * v, gravity: 1.1, size: rand(4, 11), sides: pick([3, 4, 4, 5]), rot: rand(0, 6), spin: rand(-14, 14), life: rand(1.4, 2.8), color: pick([team.main, team.light, team.dark, '#1a1730']), bounce: 0.4 });
    }
  }

  text(x, y, text, color) {
    this.add('text', { x, y, text, color, vy: 55, drag: 1.6, life: 1.7 });
  }

  /** Faíscas sugadas para a boca do canhão enquanto carrega. */
  gather(x, y, charge, color) {
    const a = rand(0, TAU), r = rand(26, 52);
    const life = 0.34;
    this.add('spark', { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: -Math.cos(a) * r / life, vy: -Math.sin(a) * r / life, life, color, size: 1 + charge * 2 });
  }

  damageSmoke(x, y, fire, color) {
    this.add('puff', { x: x + rand(-6, 6), y, vx: rand(-5, 5), vy: rand(22, 44), r0: 3, r1: rand(10, 18), life: rand(0.9, 1.7), color, alpha: 0.45, drift: 1, sides: pick([0, 6]), rot: rand(0, 6), spin: 0.4 });
    if (fire) this.add('fire', { x: x + rand(-8, 8), y, vx: 0, vy: rand(18, 40), r0: rand(4, 7), r1: 1, life: rand(0.25, 0.5), sides: 3, rot: rand(0, 6), spin: rand(-4, 4) });
  }

  // ---------------------------------------------------------------- Desenho

  draw(ctx) {
    // Fumaça e terra embaixo, luz por cima.
    for (const p of this.items) if (p.age >= 0 && (p.kind === 'puff' || p.kind === 'shard')) DRAW[p.kind](ctx, p, p.age / p.life);
    ctx.globalCompositeOperation = 'lighter';
    for (const p of this.items) if (p.age >= 0 && LIGHT.has(p.kind)) DRAW[p.kind](ctx, p, p.age / p.life);
    ctx.globalCompositeOperation = 'source-over';
    for (const p of this.items) if (p.age >= 0 && (p.kind === 'fire' || p.kind === 'ring' || p.kind === 'text')) DRAW[p.kind](ctx, p, p.age / p.life);
    ctx.globalAlpha = 1;
  }
}

const LIGHT = new Set(['flash', 'spark', 'ember', 'spike']);
const FIRE_RAMP = ['#fffbe8', '#ffe27a', '#ffab3d', '#f2602c', '#8c2f3a'];

function shape(ctx, x, y, r, sides, rot = 0) {
  ctx.beginPath();
  if (!sides) return ctx.arc(x, y, Math.max(0, r), 0, TAU);
  for (let i = 0; i < sides; i++) ctx.lineTo(x + Math.cos(rot + (i / sides) * TAU) * r, y + Math.sin(rot + (i / sides) * TAU) * r);
  ctx.closePath();
}

const DRAW = {
  puff(ctx, p, t) {
    ctx.globalAlpha = p.alpha * (1 - t) * clamp(t * 12, 0, 1);
    ctx.fillStyle = p.color;
    shape(ctx, p.x, -p.y, lerp(p.r0, p.r1, 1 - (1 - t) ** 2), p.sides, p.rot);
    ctx.fill();
  },
  shard(ctx, p, t) {
    ctx.globalAlpha = clamp((1 - t) * 3, 0, 1);
    ctx.fillStyle = p.color;
    shape(ctx, p.x, -p.y, p.size, p.sides ?? 3, p.rot);
    ctx.fill();
  },
  fire(ctx, p, t) {
    ctx.globalAlpha = clamp((1 - t) * 2.2, 0, 1);
    ctx.fillStyle = FIRE_RAMP[Math.min(4, Math.floor(t * 5))];
    shape(ctx, p.x, -p.y, lerp(p.r0, p.r1, t) * (1 - t * 0.45), p.sides, p.rot);
    ctx.fill();
  },
  ring(ctx, p, t) {
    const ease = 1 - (1 - t) ** 3;
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.width * (1 - t);
    shape(ctx, p.x, -p.y, lerp(p.r0, p.r1, ease), p.sides, p.rot);
    ctx.stroke();
  },
  flash: (ctx, p, t) => glow(ctx, p.color, p.x, -p.y, p.r * (0.6 + 0.4 * t), (1 - t) ** 1.5),
  ember: (ctx, p, t) => glow(ctx, p.color, p.x, -p.y, p.r, (1 - t) * (0.42 + 0.1 * Math.sin(p.age * 17))),
  spike(ctx, p, t) {
    const length = p.length * (1 - t * 0.5), half = length * 0.13;
    const c = Math.cos(p.angle), s = Math.sin(p.angle);
    ctx.globalAlpha = 1 - t;
    ctx.fillStyle = p.color;
    poly(ctx, [p.x - s * half, -(p.y + c * half), p.x + c * length, -(p.y + s * length), p.x + s * half, -(p.y - c * half)]);
    ctx.fill();
  },
  spark(ctx, p, t) {
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = p.color;
    ctx.lineWidth = p.size;
    ctx.beginPath();
    ctx.moveTo(p.x, -p.y);
    ctx.lineTo(p.x - p.vx * 0.035, -(p.y - p.vy * 0.035));
    ctx.stroke();
  },
  text(ctx, p, t) {
    const pop = t < 0.12 ? 0.5 + t / 0.12 * 0.65 : 1.15 - Math.min(0.15, (t - 0.12) * 2);
    ctx.save();
    ctx.translate(p.x, -p.y);
    ctx.scale(pop, pop);
    ctx.globalAlpha = clamp((1 - t) * 3, 0, 1);
    ctx.font = '700 32px Jost, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#1a1730';
    ctx.strokeText(p.text, 0, 0);
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, 0, 0);
    ctx.restore();
  },
};
