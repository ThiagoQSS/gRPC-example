export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const rand = (a, b) => a + Math.random() * (b - a);
export const pick = (list) => list[Math.floor(Math.random() * list.length)];
/** Aproximação exponencial independente da taxa de quadros. */
export const approach = (v, target, rate, dt) => lerp(target, v, Math.exp(-rate * dt));

/** Gerador determinístico, para o cenário ser igual a cada redesenho. */
export function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

export function mix(a, b, t) {
  const ca = channels(a), cb = channels(b);
  return `#${ca.map((v, i) => Math.round(lerp(v, cb[i], clamp(t, 0, 1))).toString(16).padStart(2, '0')).join('')}`;
}

export function rgba(hex, alpha) {
  return `rgba(${channels(hex).join(',')},${alpha})`;
}

export function poly(ctx, points) {
  ctx.beginPath();
  for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
  ctx.closePath();
}

const glows = new Map();
/** Mancha de luz radial pré-desenhada; muito mais barata que shadowBlur. */
export function glow(ctx, color, x, y, radius, alpha = 1) {
  if (radius <= 0 || alpha <= 0) return;
  let sprite = glows.get(color);
  if (!sprite) {
    sprite = document.createElement('canvas');
    sprite.width = sprite.height = 128;
    const c = sprite.getContext('2d');
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, rgba(color, 1));
    g.addColorStop(0.25, rgba(color, 0.55));
    g.addColorStop(0.6, rgba(color, 0.14));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
    glows.set(color, sprite);
  }
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}
