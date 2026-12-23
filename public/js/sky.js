import { TAU, clamp, glow, lerp, mix, poly, rand, rgba, seeded } from './util.js';

const PAD = 40; // px extras em volta de cada camada, para tremor e paralaxe

/** Céu, horizonte, nuvens e clima. As partes estáticas ficam em cache. */
export class Sky {
  constructor(theme, view) {
    this.theme = theme;
    this.time = rand(0, 100);
    const random = seeded(11);
    this.clouds = Array.from({ length: 8 }, (_, i) => ({
      x: lerp(-300, 1900, i / 8) + rand(-60, 60),
      y: 560 + random() * 300,
      size: 0.6 + random() * 1.1,
      puffs: Array.from({ length: 4 }, (_, k) => ({ x: (k - 1.5) * 38 + random() * 16, r: 20 + random() * 24 })),
      depth: 0.4 + random() * 0.6,
    }));
    this.motes = Array.from({ length: theme.weather.count }, () => ({
      x: rand(-400, 2000), y: rand(0, 900), size: rand(0.5, 1), phase: rand(0, TAU),
    }));
    this.resize(view);
  }

  resize(view) {
    this.view = view;
    this.layers = [
      this.layer((c) => this.paintSky(c), 0),
      this.layer((c) => this.paintRidge(c, 0), 5),
      this.layer((c) => this.paintRidge(c, 1), 11),
    ];
  }

  layer(paint, parallax) {
    const { view } = this;
    const canvas = document.createElement('canvas');
    canvas.width = view.w + PAD * 2;
    canvas.height = view.h + PAD * 2;
    const c = canvas.getContext('2d');
    c.setTransform(view.s, 0, 0, view.s, view.ox + PAD, view.oy + PAD);
    paint(c);
    return { canvas, parallax };
  }

  get span() {
    const pad = PAD / this.view.s;
    return { left: this.view.left - pad, right: this.view.right + pad, top: this.view.top + pad };
  }

  paintSky(c) {
    const { theme } = this;
    const { left, right, top } = this.span;
    const g = c.createLinearGradient(0, -top, 0, -180);
    for (const [stop, color] of theme.sky) g.addColorStop(stop, color);
    c.fillStyle = g;
    c.fillRect(left, -top, right - left, top + 100);

    const random = seeded(5);
    for (let i = 0; i < theme.stars; i++) {
      const y = lerp(top, 480, random());
      const size = 1 + random() * 2.4;
      c.save();
      c.translate(lerp(left, right, random()), -y);
      c.rotate(Math.PI / 4);
      c.globalAlpha = (0.25 + random() * 0.75) * clamp((y - 420) / 300, 0, 1);
      c.fillStyle = '#ffffff';
      c.fillRect(-size / 2, -size / 2, size, size);
      c.restore();
    }

    // O astro é um disco com anéis concêntricos: pura geometria.
    const { orb } = theme;
    glow(c, orb.halo, orb.x, -orb.y, orb.r * 5, 0.75);
    c.fillStyle = orb.halo;
    for (const [scale, alpha] of [[2.6, 0.1], [1.95, 0.14], [1.42, 0.22]]) {
      c.globalAlpha = alpha;
      c.beginPath();
      c.arc(orb.x, -orb.y, orb.r * scale, 0, TAU);
      c.fill();
    }
    c.globalAlpha = 1;
    c.fillStyle = orb.color;
    c.beginPath();
    c.arc(orb.x, -orb.y, orb.r, 0, TAU);
    c.fill();
  }

  paintRidge(c, depth) {
    const { theme } = this;
    const { left, right } = this.span;
    const random = seeded(depth ? 23 : 41);
    const [lit, shade] = depth ? theme.mid : theme.far;
    const base = depth ? 330 : 400;
    const start = Math.floor(left / 100) * 100 - 300;
    for (let x = start; x < right + 300;) {
      const width = (depth ? 230 : 300) + random() * 200;
      const height = base + random() * (depth ? 110 : 190);
      if (theme.horizon === 'mesas') this.paintMesa(c, x, width * 0.75, height, lit, shade, random);
      else this.paintPeak(c, x, width, height, lit, shade, random);
      x += width * (theme.horizon === 'mesas' ? 0.95 : 0.52);
    }
    // Névoa que separa os planos.
    const g = c.createLinearGradient(0, -base - 40, 0, -120);
    g.addColorStop(0, rgba(theme.haze, 0));
    g.addColorStop(1, rgba(theme.haze, depth ? 0.42 : 0.6));
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = g;
    c.fillRect(left, -1000, right - left, 1100);
    c.globalCompositeOperation = 'source-over';
  }

  paintPeak(c, x, width, height, lit, shade, random) {
    const peak = x + width * (0.4 + random() * 0.2);
    const fold = peak + (random() - 0.3) * 40;
    const lightLeft = this.theme.orb.x < peak;
    c.fillStyle = lightLeft ? lit : shade;
    poly(c, [x, 0, peak, -height, fold, 0]);
    c.fill();
    c.fillStyle = lightLeft ? shade : lit;
    poly(c, [fold - 1, 0, peak, -height, x + width, 0]);
    c.fill();
    if (this.theme.snowcaps && height > 400) {
      const t = 0.16;
      const [lx, rx, y] = [lerp(peak, x, t), lerp(peak, x + width, t), -height * (1 - t)];
      c.fillStyle = mix(lit, this.theme.snowcaps, 0.6);
      poly(c, [peak, -height, rx, y, lerp(lx, rx, 0.66), y - 14, lerp(lx, rx, 0.4), y + 12, lx, y]);
      c.fill();
    }
  }

  paintMesa(c, x, width, height, lit, shade, random) {
    const top = width * (0.5 + random() * 0.2);
    const inset = (width - top) / 2;
    c.fillStyle = lit;
    poly(c, [x, 0, x + inset, -height, x + inset + top, -height, x + width, 0]);
    c.fill();
    c.fillStyle = shade;
    poly(c, [x + width * 0.62, 0, x + inset + top * 0.62, -height, x + inset + top, -height, x + width, 0]);
    c.fill();
    c.fillStyle = rgba('#ffffff', 0.13);
    for (const [at, thick] of [[0, 12], [46, 7], [88, 16]]) {
      const l = inset * (1 - at / height), r = l;
      poly(c, [x + l, -height + at, x + width - r, -height + at, x + width - r + 3, -height + at + thick, x + l - 3, -height + at + thick]);
      c.fill();
    }
  }

  update(dt, wind) {
    this.time += dt;
    const { left, right } = this.span;
    const width = right - left + 500;
    const wrap = (x) => (((x - left + 250) % width) + width) % width + left - 250;
    for (const cloud of this.clouds) cloud.x = wrap(cloud.x + (wind * 0.5 + 3) * cloud.depth * dt);

    const { kind } = this.theme.weather;
    const top = this.view.top;
    for (const m of this.motes) {
      const sway = Math.sin(this.time * 1.4 + m.phase);
      if (kind === 'snow') {
        m.x += (wind * 2.4 + sway * 14) * m.size * dt;
        m.y -= (34 + 46 * m.size) * dt;
      } else if (kind === 'dust') {
        m.x += (wind * 5 + 8) * m.size * dt;
        m.y += sway * 9 * dt;
      } else {
        m.x += (wind * 1.1 + sway * 16) * m.size * dt;
        m.y += Math.cos(this.time * 0.9 + m.phase * 2) * 13 * dt;
      }
      m.x = wrap(m.x);
      if (m.y < 0) m.y += top;
      if (m.y > top) m.y -= top;
    }
  }

  /** Camadas atrás do terreno. (px, py) é a paralaxe em -1..1. */
  drawBack(ctx, px, py) {
    const { theme, view } = this;
    this.layers.forEach(({ canvas, parallax }, i) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const k = parallax * view.dpr;
      ctx.drawImage(canvas, -PAD - px * k, -PAD + py * k * 0.5);
      view.apply(ctx);
      if (i === 0) {
        if (theme.aurora) this.drawAurora(ctx);
        this.drawClouds(ctx);
      }
    });
  }

  drawAurora(ctx) {
    ctx.globalCompositeOperation = 'lighter';
    const { left, right } = this.view;
    const strip = 26;
    this.theme.aurora.forEach((color, band) => {
      for (let x = Math.floor(left / strip) * strip; x < right; x += strip) {
        const t = this.time * 0.16 + band * 2.1;
        const wave = Math.sin(x * 0.0042 + t) + 0.5 * Math.sin(x * 0.011 - t * 1.7);
        const alpha = 0.19 * clamp(0.55 + 0.6 * Math.sin(x * 0.0061 - t * 1.3 + band), 0, 1);
        if (alpha < 0.01) continue;
        const y = 600 + band * 62 + wave * 46;
        const height = 150 + 60 * Math.sin(x * 0.02 + t * 2);
        const g = ctx.createLinearGradient(0, -y, 0, -y - height);
        g.addColorStop(0, rgba(color, 0));
        g.addColorStop(0.2, rgba(color, alpha));
        g.addColorStop(1, rgba(color, 0));
        ctx.fillStyle = g;
        ctx.fillRect(x, -y - height, strip, height);
      }
    });
    ctx.globalCompositeOperation = 'source-over';
  }

  drawClouds(ctx) {
    ctx.fillStyle = this.theme.cloud;
    for (const cloud of this.clouds) {
      ctx.globalAlpha = this.theme.cloudAlpha * cloud.depth;
      ctx.beginPath();
      for (const puff of cloud.puffs) {
        const x = cloud.x + puff.x * cloud.size;
        ctx.moveTo(x + puff.r * cloud.size, -cloud.y);
        ctx.arc(x, -cloud.y, puff.r * cloud.size, 0, Math.PI, true);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** Clima, na frente de tudo. */
  drawFront(ctx, wind) {
    const { kind, color } = this.theme.weather;
    ctx.fillStyle = color;
    for (const m of this.motes) {
      if (kind === 'snow') {
        ctx.globalAlpha = 0.35 + 0.5 * m.size;
        ctx.beginPath();
        ctx.arc(m.x, -m.y, 1 + 2 * m.size, 0, TAU);
        ctx.fill();
      } else if (kind === 'dust') {
        ctx.globalAlpha = 0.4 * m.size;
        ctx.fillRect(m.x, -m.y, 4 + Math.abs(wind) * 0.5 * m.size, 1.6);
      } else {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 2.2 + m.phase * 3);
        ctx.globalCompositeOperation = 'lighter';
        glow(ctx, color, m.x, -m.y, 11 * m.size, pulse * 0.6);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = pulse;
        ctx.save();
        ctx.translate(m.x, -m.y);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-1.3, -1.3, 2.6, 2.6);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
  }
}
