import { TEAMS } from './themes.js';
import { DEG, TAU, approach, mix, poly } from './util.js';

/** Aparência de um tank: suaviza o estado vindo do servidor e o desenha. */
export class Tank {
  constructor(state, world) {
    this.world = world;
    this.team = TEAMS[state.playerIndex];
    this.recoil = 0;
    this.flash = 0;
    this.drop = 0;
    this.y = state.y;
    this.tilt = state.tilt;
    this.angleDeg = state.angleDeg;
    this.apply(state);
    this.dead = state.hp <= 0;
  }

  apply(state) {
    this.state = state;
    this.targetAngle = state.angleDeg;
  }

  get x() { return this.state.x; }

  get pivot() {
    const h = this.world.turretHeight;
    return { x: this.x - Math.sin(this.tilt) * h, y: this.y + Math.cos(this.tilt) * h };
  }

  muzzle(angleDeg = this.angleDeg) {
    const { x, y } = this.pivot;
    return {
      x: x + Math.cos(angleDeg * DEG) * this.world.barrelLength,
      y: y + Math.sin(angleDeg * DEG) * this.world.barrelLength,
    };
  }

  update(dt) {
    if (this.y > this.state.y) {
      this.drop += 700 * dt;
      this.y = Math.max(this.state.y, this.y - this.drop * dt);
    } else {
      this.drop = 0;
      this.y = this.state.y;
    }
    this.tilt = approach(this.tilt, this.state.tilt, 9, dt);
    this.angleDeg = approach(this.angleDeg, this.targetAngle, 22, dt);
    this.recoil = approach(this.recoil, 0, 7, dt);
    this.flash = approach(this.flash, 0, 6, dt);
  }

  draw(ctx, time, wind, active) {
    const wreck = this.dead;
    const ink = '#1a1730';
    const tone = (c) => (wreck ? mix(c, '#17131f', 0.82) : mix(c, '#ffffff', this.flash));
    const { main, light, dark } = this.team;

    ctx.save();
    ctx.translate(this.x, -this.y);
    ctx.rotate(-this.tilt);

    // Antena com flâmula triangular: também serve de biruta.
    if (!wreck) {
      const lean = wind / this.world.maxWind;
      const flap = Math.sin(time * (5 + Math.abs(lean) * 9)) * 2.5;
      ctx.strokeStyle = tone(ink);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-14, -18);
      ctx.lineTo(-14, -52);
      ctx.stroke();
      ctx.fillStyle = tone(light);
      poly(ctx, [-14, -52, -14, -43, -14 + (Math.abs(lean) < 0.08 ? 4 : lean * 17), -46 + (1 - Math.abs(lean)) * 6 + flap]);
      ctx.fill();
    }

    // Esteira.
    ctx.fillStyle = tone(ink);
    ctx.beginPath();
    ctx.roundRect(-28, -13, 56, 14, 7);
    ctx.fill();
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = tone(i % 2 ? '#5d587c' : '#79749a');
      ctx.beginPath();
      ctx.arc(-19.5 + i * 13, -6, 4.3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = tone(ink);
      ctx.beginPath();
      ctx.arc(-19.5 + i * 13, -6, 1.5, 0, TAU);
      ctx.fill();
    }

    // Casco: trapézio facetado.
    ctx.fillStyle = tone(main);
    poly(ctx, [-27, -12, -20, -23, 19, -23, 27, -12]);
    ctx.fill();
    ctx.fillStyle = tone(dark);
    poly(ctx, [4, -12, 9, -23, 19, -23, 27, -12]);
    ctx.fill();
    ctx.fillStyle = tone(light);
    poly(ctx, [-21.4, -21, -20, -23, 19, -23, 20.4, -21]);
    ctx.fill();
    ctx.restore();

    if (!wreck) this.drawBarrel(ctx, tone, ink);

    // Torre: meio círculo com uma fatia de sombra.
    ctx.save();
    ctx.translate(this.x, -this.y);
    ctx.rotate(-this.tilt + (wreck ? 0.16 : 0));
    ctx.translate(0, -22);
    ctx.fillStyle = tone(main);
    ctx.beginPath();
    ctx.arc(0, 0, 13, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = tone(dark);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 13, -Math.PI * 0.42, 0);
    ctx.fill();
    ctx.fillStyle = tone(active ? '#ffffff' : light);
    ctx.beginPath();
    ctx.arc(-4, -5, 2.6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawBarrel(ctx, tone, ink) {
    const { x, y } = this.pivot;
    const length = this.world.barrelLength;
    ctx.save();
    ctx.translate(x, -y);
    ctx.rotate(-this.angleDeg * DEG);
    ctx.translate(-this.recoil * 11, 0);
    ctx.fillStyle = tone(this.team.dark);
    ctx.fillRect(0, -3.6, length - 5, 7.2);
    ctx.fillStyle = tone(this.team.light);
    ctx.fillRect(0, -3.6, length - 5, 2.2);
    ctx.fillStyle = tone(ink);
    ctx.fillRect(length - 10, -5.2, 10, 10.4);
    ctx.restore();
  }
}
