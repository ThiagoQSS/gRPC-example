import { clamp, lerp, mix, poly, seeded } from './util.js';

const PAD = 40;
const CELL = 44;
const SETTLE_S = 0.32;

/**
 * Terreno low-poly. Uma malha fixa de triângulos é recortada pela linha das
 * alturas; quando chega um trecho novo do servidor, só aquele pedaço é
 * redesenhado enquanto a terra desaba.
 */
export class Ground {
  constructor(theme, world, heights, view, scorched = []) {
    this.theme = theme;
    this.step = world.columnStep;
    this.width = world.width;
    this.heights = Float32Array.from(heights);
    this.burnt = new Uint8Array(heights.length);
    scorched.forEach((s, i) => { this.burnt[i] = s ? 1 : 0; });
    this.falling = null;
    this.buildMesh();
    this.buildTufts();
    this.tufts = this.tufts.filter((t) => !this.burnt[Math.round(t.x / this.step)]);
    this.resize(view);
  }

  heightAt(x) {
    const last = this.heights.length - 1;
    const pos = clamp(x / this.step, 0, last);
    const i = Math.min(last - 1, Math.floor(pos));
    return lerp(this.heights[i], this.heights[i + 1], pos - i);
  }

  buildMesh() {
    const { theme } = this;
    const random = seeded(77);
    const x0 = -1400, cols = Math.ceil((this.width + 2800) / CELL), rows = 16;
    const point = [];
    for (let r = 0; r <= rows; r++) {
      point.push(Array.from({ length: cols + 1 }, (_, c) => [
        x0 + (c + (r % 2) * 0.5 + (random() - 0.5) * 0.6) * CELL,
        (r - 0.6 + (random() - 0.5) * 0.5) * CELL,
      ]));
    }
    this.triangles = [];
    const add = (a, b, c) => {
      const y = (a[1] + b[1] + c[1]) / 3;
      const depth = clamp(1 - y / 430, 0, 1);
      let color = depth < 0.5
        ? mix(theme.ground[0], theme.ground[1], depth * 2)
        : mix(theme.ground[1], theme.ground[2], depth * 2 - 1);
      if (theme.strata && Math.floor((y + 14) / 38) % 3 === 0) color = mix(color, theme.strata, 0.42);
      const tone = random() - 0.5;
      color = tone > 0 ? mix(color, '#ffffff', tone * 0.16) : mix(color, '#000000', -tone * 0.26);
      this.triangles.push({
        points: [...a, ...b, ...c].map((v, i) => (i % 2 ? -v : v)),
        left: Math.min(a[0], b[0], c[0]), right: Math.max(a[0], b[0], c[0]), color,
      });
    };
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const [a, b, d, e] = [point[r][c], point[r][c + 1], point[r + 1][c], point[r + 1][c + 1]];
        if (r % 2) { add(a, b, e); add(a, e, d); } else { add(a, b, d); add(b, e, d); }
      }
    }
  }

  buildTufts() {
    const random = seeded(9);
    this.tufts = [];
    for (let x = -1300; x < this.width + 1300; x += 9 + random() * 26) {
      this.tufts.push({ x, h: 5 + random() * 9, w: 3 + random() * 3, phase: random() * 7, light: random() });
    }
  }

  resize(view) {
    this.view = view;
    this.canvas = document.createElement('canvas');
    this.canvas.width = view.w + PAD * 2;
    this.canvas.height = view.h + PAD * 2;
    this.paint(view.left - 100, view.right + 100);
  }

  /** Recebe o trecho já decidido pelo servidor e anima até ele. */
  applyPatch(patch) {
    this.finishFalling();
    const from = this.heights.slice(patch.startColumn, patch.startColumn + patch.heights.length);
    patch.heights.forEach((h, i) => {
      if (from[i] - h > 0.5) this.burnt[patch.startColumn + i] = 1;
    });
    const left = patch.startColumn * this.step, right = left + from.length * this.step;
    this.tufts = this.tufts.filter((t) => t.x < left || t.x > right || !this.burnt[Math.round(t.x / this.step)]);
    this.falling = { from, to: patch.heights, start: patch.startColumn, t: 0, left, right };
  }

  finishFalling() {
    if (this.falling) this.update(SETTLE_S);
  }

  update(dt) {
    const f = this.falling;
    if (!f) return;
    f.t = Math.min(1, f.t + dt / SETTLE_S);
    const ease = 1 - (1 - f.t) ** 3;
    for (let i = 0; i < f.to.length; i++) this.heights[f.start + i] = lerp(f.from[i], f.to[i], ease);
    this.paint(f.left - 8, f.right + 8);
    if (f.t >= 1) this.falling = null;
  }

  surface(c, left, right, offset = 0) {
    c.lineTo(left, -this.heightAt(left) + offset);
    const from = Math.max(0, Math.ceil(left / this.step));
    const to = Math.min(this.heights.length - 1, Math.floor(right / this.step));
    for (let i = from; i <= to; i++) c.lineTo(i * this.step, -this.heights[i] + offset);
    c.lineTo(right, -this.heightAt(right) + offset);
  }

  paint(left, right) {
    const { view, theme } = this;
    // Alinha o corte aos pixels, senão o antialiasing deixa emendas.
    left = (Math.floor(left * view.s + view.ox) - view.ox) / view.s;
    right = (Math.ceil(right * view.s + view.ox) - view.ox) / view.s;
    const c = this.canvas.getContext('2d');
    c.setTransform(view.s, 0, 0, view.s, view.ox + PAD, view.oy + PAD);
    const floor = 200 + view.below;
    c.save();
    c.beginPath();
    c.rect(left, -1000, right - left, 1000 + floor);
    c.clip();
    c.clearRect(left, -1000, right - left, 1000 + floor);
    // Folga lateral para o corte não deixar emendas.
    const l = left - 10, r = right + 10;
    c.beginPath();
    this.surface(c, l, r);
    c.lineTo(r, floor);
    c.lineTo(l, floor);
    c.closePath();
    c.fillStyle = theme.ground[2];
    c.fill();
    c.save();
    c.clip();
    for (const t of this.triangles) {
      if (t.right < l || t.left > r) continue;
      c.fillStyle = c.strokeStyle = t.color;
      c.lineWidth = 0.8;
      poly(c, t.points);
      c.fill();
      c.stroke();
    }
    // Capa: relva, neve ou areia; queimada onde houve cratera.
    c.lineJoin = 'round';
    this.band(c, l, r, 26, theme.capDark, theme.scorch, 0.5);
    this.band(c, l, r, 13, theme.cap, mix(theme.scorch, theme.ground[1], 0.35), 1);
    c.restore();
    c.restore();
  }

  /** Traça a superfície em trechos contínuos de solo intacto ou queimado. */
  band(c, left, right, width, fresh, burnt, alpha) {
    const isBurnt = (x) => this.burnt[Math.round(x / this.step)] === 1;
    c.lineWidth = width;
    c.globalAlpha = alpha;
    let x = left;
    while (x < right) {
      const state = isBurnt(x);
      let end = x;
      while (end < right && isBurnt(end) === state) end += this.step;
      c.strokeStyle = state ? burnt : fresh;
      c.beginPath();
      this.surface(c, x, Math.min(end, right));
      c.stroke();
      x = end;
    }
    c.globalAlpha = 1;
  }

  draw(ctx, time, wind) {
    const { view, theme } = this;
    for (const t of this.tufts) {
      if (t.x < view.left - 20 || t.x > view.right + 20) continue;
      const y = -this.heightAt(t.x) + 3;
      const lean = wind * 0.12 + Math.sin(time * 2.4 + t.phase + t.x * 0.01) * (1.5 + Math.abs(wind) * 0.05);
      ctx.fillStyle = t.light > 0.5 ? theme.cap : theme.capDark;
      poly(ctx, [t.x - t.w / 2, y, t.x + t.w / 2, y, t.x + lean, y - t.h]);
      ctx.fill();
    }
    const s = 1 / view.s;
    ctx.drawImage(this.canvas, (-view.ox - PAD) * s, (-view.oy - PAD) * s, this.canvas.width * s, this.canvas.height * s);
  }
}
