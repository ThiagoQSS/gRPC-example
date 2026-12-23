import { Effects } from './effects.js';
import { Ground } from './ground.js';
import { Sky } from './sky.js';
import { Tank } from './tank.js';
import { TEAMS, THEMES } from './themes.js';
import { DEG, TAU, approach, clamp, glow, lerp, poly } from './util.js';

const AIM_SEND_MS = 45;
const STALE_MS = 2500;

/**
 * Tela do jogo. Não decide nada: reproduz em ordem os eventos do servidor e
 * transforma o mouse em intenções (`send`). `ui` recebe avisos para o HUD.
 */
export class Game {
  constructor({ canvas, audio, send, ui }) {
    Object.assign(this, { canvas, audio, send, ui });
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.effects = new Effects();
    this.pointer = { x: 800, y: 600, sx: 0, sy: 0, inside: false };
    this.parallax = { x: 0, y: 0 };
    this.time = 0;
    this.speed = 1;
    this.windShown = 0;
    this.reset();
    this.bindInput();
    addEventListener('resize', () => this.resize());
    this.resize();
    let last = performance.now();
    const frame = (now) => {
      const real = (now - last) / 1000;
      last = now;
      this.update(Math.max(0, real));
      this.draw();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  reset() {
    this.state = null;
    this.tanks = [];
    this.queue = [];
    this.shot = null;
    this.charge = null;
    this.ghosts = new Map();
    this.pendingFire = false;
    this.effects.items.length = 0;
  }

  // ------------------------------------------------------------- Estado

  get me() { return this.state?.yourIndex; }
  get myTank() { return this.tanks.find((t) => t.state.playerIndex === this.me); }
  get myTurn() {
    return this.state?.phase === 'PHASE_AIMING' && this.state.turnPlayer === this.me && !this.shot && !this.pendingFire;
  }
  get timeLeft() {
    return this.state?.phase === 'PHASE_AIMING' ? Math.max(0, this.deadline - performance.now()) : 0;
  }

  receive(event) {
    // Presença é informativa; o resto precisa respeitar a ordem das animações.
    if (event.presence) return this.onPresence(event.presence);
    this.queue.push({ event, at: performance.now() });
    this.drain();
  }

  drain() {
    const now = performance.now();
    // Aba que ficou em segundo plano: pula animações velhas e alcança o presente.
    if (this.shot && this.queue.some((q) => !q.event.aim && now - q.at > STALE_MS)) this.finishShot();
    while (this.queue.length && !this.shot) {
      const { event, at } = this.queue.shift();
      const kind = Object.keys(HANDLERS).find((k) => event[k]);
      if (kind) HANDLERS[kind].call(this, event[kind], at);
    }
  }

  loadState(state, at) {
    const newMatch = !this.state || this.state.matchNumber !== state.matchNumber || this.state.theme !== state.theme;
    const started = state.phase === 'PHASE_AIMING' && (newMatch || this.state.phase !== 'PHASE_AIMING');
    this.state = state;
    this.deadline = at + state.timeLeftMs;
    this.shot = null;
    this.pendingFire = false;
    this.cancelCharge();
    if (newMatch) {
      this.ghosts.clear();
      this.effects.items.length = 0;
      this.setScene(state.theme, state.world, state.terrain, state.scorched);
    } else {
      // Mesmo mapa: conserva as marcas de queimado e só corrige as alturas.
      this.ground.finishFalling();
      this.ground.heights.set(state.terrain);
      this.ground.resize(this.view);
    }
    this.tanks = state.tanks.map((t) => new Tank(t, state.world));
    this.audio.setWind(Math.abs(state.wind) / state.world.maxWind);
    this.ui.state(state);
    if (started) this.announceTurn(true);
  }

  onTurn(turn, at) {
    Object.assign(this.state, { phase: 'PHASE_AIMING', turnPlayer: turn.playerIndex, turnNumber: turn.turnNumber, wind: turn.wind });
    this.deadline = at + turn.timeLeftMs;
    this.pendingFire = false;
    this.cancelCharge();
    this.audio.setWind(Math.abs(turn.wind) / this.state.world.maxWind);
    this.ui.state(this.state);
    this.announceTurn(false, turn.previousTimedOut);
  }

  announceTurn(first, timedOut = false) {
    const mine = this.state.turnPlayer === this.me;
    if (mine) {
      this.audio.yourTurn();
      this.sendAim(true);
    }
    this.ui.turn({ mine, first, timedOut, player: this.playerState(this.state.turnPlayer) });
  }

  playerState(index) {
    return this.state?.tanks.find((t) => t.playerIndex === index);
  }

  onPresence({ playerIndex, connected, graceMs }) {
    const player = this.playerState(playerIndex);
    if (player) player.connected = connected;
    this.ui.presence({ playerIndex, connected, graceMs, mine: playerIndex === this.me });
  }

  onAim(aim) {
    if (aim.playerIndex === this.me) return; // a própria mira já está na tela
    const tank = this.tankOf(aim.playerIndex);
    if (!tank) return;
    tank.targetAngle = aim.angleDeg;
    tank.charge = aim.charging ? aim.charge : 0;
  }

  tankOf(index) {
    return this.tanks.find((t) => t.state.playerIndex === index);
  }

  onOver(result) {
    this.state.phase = 'PHASE_FINISHED';
    this.state.result = result;
    this.cancelCharge();
    if (!result.draw) {
      const winner = this.playerState(result.winnerIndex);
      if (winner) winner.wins++;
      if (result.winnerIndex === this.me) this.audio.win();
      else this.audio.lose();
    }
    this.ui.state(this.state);
  }

  // ------------------------------------------------------------- Tiro

  onShot(shot) {
    this.state.phase = 'PHASE_RESOLVING';
    this.pendingFire = false;
    this.cancelCharge();
    this.ui.state(this.state);
    const tank = this.tankOf(shot.playerIndex);
    if (tank) {
      tank.charge = 0;
      tank.targetAngle = tank.angleDeg = shot.angleDeg;
      tank.recoil = 1;
    }
    this.shot = { data: shot, t: 0, trail: 0 };
    this.effects.muzzle(shot.xs[0], shot.ys[0], shot.angleDeg * DEG, shot.power, TEAMS[shot.playerIndex].light);
    this.audio.fire(shot.power);
  }

  shotPosition(t = this.shot.t) {
    const { data } = this.shot;
    const pos = (t * 1000) / data.sampleMs;
    const last = data.xs.length - 1;
    const i = Math.min(last, Math.floor(pos));
    const j = Math.min(last, i + 1);
    const k = pos - i;
    return { x: lerp(data.xs[i], data.xs[j], k), y: lerp(data.ys[i], data.ys[j], k) };
  }

  advanceShot(dt) {
    const { shot } = this;
    shot.t += dt;
    if (shot.t * 1000 >= shot.data.flightMs) return this.finishShot();
    shot.trail += dt;
    while (shot.trail > 0.012) {
      shot.trail -= 0.012;
      const { x, y } = this.shotPosition(Math.max(0, shot.t - shot.trail));
      this.effects.trail(x, y, TEAMS[shot.data.playerIndex].light);
    }
  }

  finishShot() {
    const { data } = this.shot;
    this.shot = null;
    this.ghosts.set(data.playerIndex, data);
    if (data.impact !== 'IMPACT_OUT_OF_BOUNDS') this.impact(data);
    else if (data.playerIndex === this.me) this.ui.toast('Passou longe: o tiro saiu do mapa');
    this.state.tanks = data.tanks.map((t) => ({ ...t, connected: this.playerState(t.playerIndex)?.connected ?? t.connected }));
    for (const state of this.state.tanks) this.tankOf(state.playerIndex)?.apply(state);
    this.ui.state(this.state);
  }

  impact(data) {
    const theme = THEMES[this.state.theme];
    const deaths = data.tanks.filter((t) => t.hp <= 0 && data.damaged.includes(t.playerIndex));
    this.effects.explosion(data.impactX, data.impactY, data.blastRadius,
      { dirt: [...theme.ground.slice(0, 2), theme.cap, theme.capDark], smoke: theme.smoke }, deaths.length > 0);
    this.audio.explosion(deaths.length > 0);
    if (data.terrainPatch) this.ground.applyPatch(data.terrainPatch);
    for (const index of data.damaged) {
      const tank = this.tankOf(index);
      const dead = deaths.some((t) => t.playerIndex === index);
      tank.flash = 1;
      tank.dead = dead;
      this.effects.scrap(tank.x, tank.y, tank.team, dead ? 46 : 14);
      const own = index === data.playerIndex;
      this.effects.text(tank.x, tank.y + 84, dead ? 'Destruído!' : own ? 'Fogo amigo!' : index === this.me ? 'Atingido!' : 'Acertou!', '#fff3c9');
      this.audio.hit();
    }
    // Câmera lenta: um respiro no acerto, longa na destruição.
    if (deaths.length) this.slowmo = 1.1;
    else if (data.damaged.length) this.slowmo = 0.25;
  }

  // ------------------------------------------------------------- Entrada

  bindInput() {
    const { canvas } = this;
    const track = (e) => {
      const { view } = this;
      const sx = e.clientX * view.dpr, sy = e.clientY * view.dpr;
      Object.assign(this.pointer, { sx, sy, x: (sx - view.ox) / view.s, y: (view.oy - sy) / view.s, inside: true });
    };
    canvas.addEventListener('pointermove', (e) => {
      track(e);
      this.keyboardAngle = null;
    });
    canvas.addEventListener('pointerleave', () => { this.pointer.inside = false; });
    canvas.addEventListener('pointerdown', (e) => {
      track(e);
      this.keyboardAngle = null;
      this.audio.unlock();
      if (e.button === 2) return this.cancelCharge(true);
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      this.startCharge();
    });
    canvas.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      track(e);
      this.release();
    });
    canvas.addEventListener('pointercancel', () => this.cancelCharge(true));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('blur', () => this.cancelCharge(true));

    // Alternativa sem mouse: setas miram, espaço carrega.
    const usable = (e) => this.state && !e.target.closest?.('input, button, dialog');
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape') return this.cancelCharge(true);
      if (!usable(e)) return;
      const turn = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
      if (turn && this.myTank) {
        e.preventDefault();
        this.keyboardAngle = this.limitAngle((this.keyboardAngle ?? this.myTank.targetAngle) + turn * (e.shiftKey ? 0.2 : 1));
      } else if (e.code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        if (!e.repeat) this.startCharge();
      }
    });
    addEventListener('keyup', (e) => {
      if (e.code === 'Space' && usable(e)) this.release();
    });
  }

  limitAngle(deg) {
    return clamp(deg, this.state.world.minAngleDeg, this.state.world.maxAngleDeg);
  }

  aimAngle() {
    if (this.keyboardAngle != null) return this.keyboardAngle;
    const { x, y } = this.myTank.pivot;
    let deg = Math.atan2(this.pointer.y - y, this.pointer.x - x) / DEG;
    if (deg < -90) deg += 360; // corte embaixo, onde o canhão não alcança
    return this.limitAngle(deg);
  }

  startCharge() {
    if (!this.myTurn || this.charge) return;
    this.charge = { level: 0, since: performance.now() };
  }

  /** Pelo relógio, não por quadros: a mesma pressão dá a mesma força em qualquer PC. */
  measureCharge() {
    this.charge.level = Math.min(1, (performance.now() - this.charge.since) / this.state.world.chargeMs);
  }

  release() {
    if (!this.charge) return;
    this.measureCharge();
    const power = this.charge.level;
    this.cancelCharge();
    if (!this.myTurn) return;
    const angleDeg = this.aimAngle();
    this.pendingFire = true; // trava até o servidor responder
    this.send({ type: 'fire', angleDeg, power });
  }

  /** O servidor recusou o disparo: devolve o controle. */
  fireRejected() {
    this.pendingFire = false;
  }

  cancelCharge(notify = false) {
    if (!this.charge) return;
    this.charge = null;
    this.audio.stopCharge();
    if (notify) this.sendAim(true);
  }

  sendAim(force = false) {
    if (!this.myTurn || !this.myTank) return;
    const now = performance.now();
    if (!force && now - (this.lastAimAt ?? 0) < AIM_SEND_MS) return;
    const aim = { angleDeg: this.myTank.targetAngle, charge: this.charge?.level ?? 0, charging: Boolean(this.charge) };
    const key = JSON.stringify(aim);
    if (key === this.lastAim && !force) return;
    this.lastAim = key;
    this.lastAimAt = now;
    this.send({ type: 'aim', ...aim });
  }

  // ------------------------------------------------------------- Quadro

  setScene(themeName, world, heights, scorched) {
    this.sky = new Sky(THEMES[themeName], this.view);
    this.ground = new Ground(THEMES[themeName], world, heights, this.view, scorched);
  }

  /** Cenário decorativo atrás do menu, sem servidor. */
  showcase() {
    this.reset();
    const world = { width: 1600, columnStep: 2, turretHeight: 24, barrelLength: 42, maxWind: 60 };
    const heights = Array.from({ length: 801 }, (_, i) => {
      const x = i * 2;
      return 200 + 95 * Math.exp(-(((x - 1010) / 150) ** 2)) + 14 * Math.sin(x / 70) + 6 * Math.sin(x / 21);
    });
    this.setScene('dusk', world, heights);
    this.tanks = [[0, 760, 52], [1, 1330, 128]].map(([playerIndex, x, angleDeg]) => {
      const slope = this.ground.heightAt(x + 22) - this.ground.heightAt(x - 22);
      return new Tank({ playerIndex, x, y: this.ground.heightAt(x), tilt: Math.atan2(slope, 44), hp: 4, angleDeg }, world);
    });
  }

  resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(innerWidth * dpr)), h = Math.max(1, Math.round(innerHeight * dpr));
    this.canvas.width = w;
    this.canvas.height = h;
    // O mundo inteiro sempre cabe; o que sobra vira céu ou terreno nas laterais.
    const s = Math.min(w / 1600, h / 900);
    const ox = Math.round((w - 1600 * s) / 2);
    // Em janelas altas o campo sobe um pouco, com mais terra embaixo.
    const oy = Math.round(h - (h - 900 * s) * 0.36);
    this.view = {
      w, h, s, ox, oy, dpr,
      left: -ox / s, right: (w - ox) / s, top: oy / s, below: (h - oy) / s,
      apply: (ctx, dx = 0, dy = 0) => ctx.setTransform(s, 0, 0, s, ox + dx, oy + dy),
    };
    this.sky?.resize(this.view);
    this.ground?.resize(this.view);
  }

  /**
   * O voo da bala segue o relógio real, para não descolar do
   * servidor numa máquina lenta; só os enfeites têm o passo limitado.
   */
  update(elapsed) {
    if (!this.ground) return;
    const real = Math.min(0.1, elapsed);
    this.slowmo = Math.max(0, (this.slowmo ?? 0) - real);
    this.speed = approach(this.speed, this.slowmo > 0 ? 0.25 : 1, this.slowmo > 0 ? 40 : 7, real);
    const dt = real * this.speed;
    this.time += dt;
    this.windShown = approach(this.windShown, this.state?.wind ?? 14, 1.5, real);

    this.drain();
    if (this.shot) this.advanceShot(elapsed);
    this.drain();

    if (this.myTurn && this.myTank) {
      if (this.pointer.inside || this.keyboardAngle != null) this.myTank.targetAngle = this.aimAngle();
      if (this.charge) {
        this.measureCharge();
        this.audio.charge(this.charge.level);
        if (this.timeLeft < 120) this.release(); // melhor atirar do que perder a vez
      }
      this.sendAim();
    }

    for (const tank of this.tanks) {
      tank.update(dt);
      const charge = this.chargeOf(tank);
      if (charge > 0 && Math.random() < 0.5 + charge * 0.5) {
        const m = tank.muzzle();
        this.effects.gather(m.x, m.y, charge, '#ffe2a0');
      }
      const { hp } = tank.state;
      if (this.state && hp <= 2 && Math.random() < dt * (hp ? 14 - hp * 5 : 16)) {
        this.effects.damageSmoke(tank.x, tank.y + 26, hp <= 1, THEMES[this.state.theme].smoke);
      }
    }
    this.ground.update(dt);
    this.effects.update(dt, this.windShown, this.ground);
    this.sky.update(dt, this.windShown);

    const tx = (this.pointer.sx / this.view.w) * 2 - 1, ty = (this.pointer.sy / this.view.h) * 2 - 1;
    this.parallax.x = approach(this.parallax.x, clamp(tx, -1, 1) || 0, 3, real);
    this.parallax.y = approach(this.parallax.y, clamp(ty, -1, 1) || 0, 3, real);
    this.ui.frame?.();
  }

  chargeOf(tank) {
    return tank === this.myTank ? this.charge?.level ?? 0 : tank.charge ?? 0;
  }

  draw() {
    if (!this.ground) return;
    const { ctx, view, effects } = this;
    const wind = this.windShown;
    this.sky.drawBack(ctx, this.parallax.x, this.parallax.y);

    const shake = effects.shake;
    view.apply(ctx, Math.round(shake.x * view.s), Math.round(shake.y * view.s));
    this.drawGhost(ctx);
    for (const tank of this.tanks) {
      const active = this.state?.phase === 'PHASE_AIMING' && this.state.turnPlayer === tank.state.playerIndex;
      if (active) this.drawMarker(ctx, tank);
      tank.draw(ctx, this.time, wind, active);
    }
    this.ground.draw(ctx, this.time, wind);
    if (this.shot) this.drawBullet(ctx);
    effects.draw(ctx);
    for (const tank of this.tanks) {
      const charge = this.chargeOf(tank);
      if (charge > 0) this.drawGauge(ctx, tank, charge);
    }
    if (this.myTurn && this.myTank) this.drawAim(ctx);
    view.apply(ctx);
    this.sky.drawFront(ctx, wind);
    if (effects.whiteout > 0) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = effects.whiteout;
      ctx.fillStyle = '#fff4dc';
      ctx.fillRect(0, 0, view.w, view.h);
      ctx.globalAlpha = 1;
    }
  }

  drawMarker(ctx, tank) {
    const y = -(tank.y + 92 + Math.sin(this.time * 4) * 4);
    ctx.fillStyle = tank.team.main;
    poly(ctx, [tank.x - 9, y, tank.x + 9, y, tank.x, y + 12]);
    ctx.fill();
  }

  /** Rastro do último tiro do jogador, para ajudar a corrigir a mira. */
  drawGhost(ctx) {
    const shot = this.ghosts.get(this.me);
    if (!shot || !this.myTurn) return;
    ctx.fillStyle = '#ffffff';
    for (let i = 4; i < shot.xs.length; i += 5) {
      ctx.globalAlpha = 0.34;
      ctx.beginPath();
      ctx.arc(shot.xs[i], -shot.ys[i], 2, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawBullet(ctx) {
    const { x, y } = this.shotPosition();
    const team = TEAMS[this.shot.data.playerIndex];
    if (y > this.view.top - 12) return this.drawOffscreen(ctx, x, y, team);
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, team.main, x, -y, 40, 0.8);
    glow(ctx, '#fff1c4', x, -y, 18, 1);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, -y, 5, 0, TAU);
    ctx.fill();
  }

  drawOffscreen(ctx, x, y, team) {
    const top = -this.view.top + 104;
    ctx.fillStyle = team.main;
    poly(ctx, [x - 10, top + 14, x + 10, top + 14, x, top]);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 17px Jost, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(y - this.view.top)} m`, x, top + 32);
  }

  drawGauge(ctx, tank, charge) {
    const { x, y } = tank.pivot;
    const from = Math.PI * 0.75, sweep = Math.PI * 1.5;
    const color = charge < 0.5 ? '#ffe27a' : charge < 0.85 ? '#ffab3d' : '#ff5a3c';
    ctx.lineCap = 'round';
    ctx.lineWidth = 9;
    ctx.strokeStyle = 'rgba(20,16,38,.55)';
    ctx.beginPath();
    ctx.arc(x, -y, 58, from, from + sweep);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(x, -y, 58, from, from + sweep * charge);
    ctx.stroke();
    ctx.lineCap = 'butt';
    // Marca da força do último tiro.
    const last = tank === this.myTank && this.ghosts.get(this.me);
    if (last) {
      const a = from + sweep * last.power;
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 51, -y + Math.sin(a) * 51);
      ctx.lineTo(x + Math.cos(a) * 66, -y + Math.sin(a) * 66);
      ctx.stroke();
    }
    if (charge >= 1) {
      ctx.globalCompositeOperation = 'lighter';
      glow(ctx, '#ff5a3c', x, -y, 92, 0.3 + 0.15 * Math.sin(this.time * 24));
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  drawAim(ctx) {
    const tank = this.myTank;
    const angle = tank.angleDeg * DEG;
    const m = tank.muzzle();
    const charge = this.charge?.level ?? 0;
    ctx.fillStyle = '#ffffff';
    for (let i = 1; i <= 7; i++) {
      const d = i * (15 + charge * 13);
      ctx.globalAlpha = 0.95 - i * 0.11;
      ctx.beginPath();
      ctx.arc(m.x + Math.cos(angle) * d, -(m.y + Math.sin(angle) * d), 3.4 - i * 0.28, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Elevação em relação ao horizonte: o mesmo número vale para os dois lados.
    const elevation = Math.round(tank.angleDeg > 90 ? 180 - tank.angleDeg : tank.angleDeg);
    const label = this.charge ? `${elevation}°  ${Math.round(charge * 100)}%` : `${elevation}°`;
    ctx.font = '600 20px Jost, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(20,16,38,.75)';
    ctx.strokeText(label, tank.x, -tank.y + 34);
    ctx.fillText(label, tank.x, -tank.y + 34);

    if (!this.pointer.inside || this.keyboardAngle != null) return;
    const { x, y } = this.pointer;
    ctx.strokeStyle = 'rgba(20,16,38,.6)';
    for (const [width, color] of [[5, 'rgba(20,16,38,.55)'], [2.2, '#ffffff']]) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.arc(x, -y, 13 - charge * 5, 0, TAU);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        ctx.moveTo(x + dx * 18, -y + dy * 18);
        ctx.lineTo(x + dx * 25, -y + dy * 25);
      }
      ctx.stroke();
    }
  }
}

const HANDLERS = {
  state(value, at) { this.loadState(value, at); },
  turn(value, at) { this.onTurn(value, at); },
  aim(value) { this.onAim(value); },
  shot(value) { this.onShot(value); },
  over(value) { this.onOver(value); },
  rematch({ playerIndex }) {
    const player = this.playerState(playerIndex);
    if (player) player.wantsRematch = true;
    this.ui.state(this.state);
  },
};
