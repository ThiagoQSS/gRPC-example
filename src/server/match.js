import { randomUUID } from 'node:crypto';
import { RULES, SHOT, TANK, WORLD } from './config.js';
import { restTank, simulateShot, tanksInBlast } from './physics.js';
import { createMap } from './terrain.js';

/** Erro de regra; `code` é o nome de um status gRPC. */
export class GameError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Máquina de estados da partida: a única fonte da verdade. Não conhece gRPC;
 * recebe comandos por métodos e publica o que aconteceu por `onEvent`.
 *
 *   WAITING → AIMING ⇄ RESOLVING → FINISHED → (revanche) AIMING
 */
export class Match {
  constructor({ onEvent, random = Math.random }) {
    this.onEvent = onEvent;
    this.random = random;
    this.players = Array(RULES.maxPlayers).fill(null);
    this.phase = 'PHASE_WAITING';
    this.matchNumber = 0;
    this.startingPlayer = Math.floor(random() * RULES.maxPlayers);
    this.turnPlayer = this.startingPlayer;
    this.turnNumber = 0;
    this.shotId = 0;
    this.wind = 0;
    this.result = null;
    this.turnEndsAt = 0;
    this.phaseTimer = null;
    this.loadMap(0);
  }

  // ------------------------------------------------------------- Sessões

  join(rawName) {
    const index = this.players.indexOf(null);
    if (index < 0) throw new GameError('RESOURCE_EXHAUSTED', 'A partida já tem dois jogadores.');
    this.players[index] = {
      token: randomUUID(),
      playerIndex: index,
      name: cleanName(rawName) || `Jogador ${index + 1}`,
      connected: false,
      wins: 0,
      graceTimer: null,
      // Quem entra na tela final de uma partida abandonada não precisa votar.
      newcomer: this.phase === 'PHASE_FINISHED',
      ...this.freshTank(index),
    };
    const player = this.players[index];
    this.startGrace(player);
    return { sessionToken: player.token, playerIndex: index };
  }

  connect(token) {
    const player = this.authenticate(token);
    clearTimeout(player.graceTimer);
    const wasConnected = player.connected;
    player.connected = true;
    if (!wasConnected) {
      this.emit({ presence: { playerIndex: player.playerIndex, connected: true, graceMs: 0 } });
    }
    const idle = this.phase === 'PHASE_WAITING' || (this.phase === 'PHASE_FINISHED' && player.newcomer);
    if (idle && this.players.every((p) => p?.connected)) this.startMatch();
    return player;
  }

  disconnect(token) {
    const player = this.find(token);
    if (!player?.connected) return;
    player.connected = false;
    this.startGrace(player);
    this.emit({ presence: { playerIndex: player.playerIndex, connected: false, graceMs: RULES.graceMs } });
  }

  leave(token) {
    this.removePlayer(this.authenticate(token));
  }

  authenticate(token) {
    const player = this.find(token);
    if (!player) throw new GameError('UNAUTHENTICATED', 'Sessão inválida ou expirada.');
    return player;
  }

  find(token) {
    return token ? this.players.find((p) => p?.token === token) : undefined;
  }

  startGrace(player) {
    clearTimeout(player.graceTimer);
    player.graceTimer = setTimeout(() => this.removePlayer(player), RULES.graceMs);
  }

  removePlayer(player) {
    clearTimeout(player.graceTimer);
    const index = player.playerIndex;
    const playing = this.phase === 'PHASE_AIMING' || this.phase === 'PHASE_RESOLVING';
    this.players[index] = null;
    if (playing) {
      this.finish({ draw: false, winnerIndex: 1 - index, forfeit: true });
    } else if (this.players.every((p) => !p)) {
      this.phase = 'PHASE_WAITING';
      this.result = null;
    }
    this.emitState();
  }

  // ------------------------------------------------------------- Comandos

  /** Repassa a mira. Devolve false (sem erro) quando ela não se aplica. */
  aim(token, { angleDeg, charge, charging }) {
    const player = this.authenticate(token);
    if (this.phase !== 'PHASE_AIMING' || player.playerIndex !== this.turnPlayer) return false;
    if (!isAngle(angleDeg) || !isFraction(charge)) return false;
    player.angleDeg = angleDeg;
    this.emit({ aim: { playerIndex: player.playerIndex, angleDeg, charge, charging: Boolean(charging) } });
    return true;
  }

  fire(token, { angleDeg, power }) {
    const player = this.authenticate(token);
    if (this.phase !== 'PHASE_AIMING') {
      throw new GameError('FAILED_PRECONDITION', 'Não é possível atirar agora.');
    }
    if (player.playerIndex !== this.turnPlayer) {
      throw new GameError('FAILED_PRECONDITION', 'Não é a sua vez.');
    }
    if (!isAngle(angleDeg)) throw new GameError('INVALID_ARGUMENT', 'Ângulo inválido.');
    if (!isFraction(power)) throw new GameError('INVALID_ARGUMENT', 'Força inválida.');

    this.phase = 'PHASE_RESOLVING';
    player.angleDeg = angleDeg;
    const shot = simulateShot({
      terrain: this.terrain, tanks: this.players, shooter: player, angleDeg, power, wind: this.wind,
    });

    let damaged = [];
    let terrainPatch = null;
    if (shot.impact !== 'IMPACT_OUT_OF_BOUNDS') {
      damaged = tanksInBlast(this.players, shot.impactX, shot.impactY);
      for (const index of damaged) this.players[index].hp--;
      terrainPatch = this.terrain.carve(shot.impactX, shot.impactY, SHOT.craterRadius);
      for (const tank of this.players) Object.assign(tank, restTank(this.terrain, tank.x));
    }

    const shotId = ++this.shotId;
    this.emit({
      shot: {
        shotId,
        playerIndex: player.playerIndex,
        angleDeg,
        power,
        sampleMs: SHOT.sampleMs,
        blastRadius: SHOT.craterRadius,
        terrainPatch: terrainPatch && { ...terrainPatch, heights: Array.from(terrainPatch.heights) },
        damaged,
        tanks: this.tankStates(),
        ...shot,
      },
    });
    this.schedule(shot.flightMs + RULES.settleMs, () => this.afterShot());
    return { shotId };
  }

  requestRematch(token) {
    const player = this.authenticate(token);
    if (this.phase !== 'PHASE_FINISHED') {
      throw new GameError('FAILED_PRECONDITION', 'A partida ainda não terminou.');
    }
    if (!player.wantsRematch) {
      player.wantsRematch = true;
      this.emit({ rematch: { playerIndex: player.playerIndex } });
    }
    if (this.players.every((p) => p?.wantsRematch)) {
      this.startMatch();
    } else if (this.players.includes(null)) {
      // O adversário foi embora: volta à sala de espera.
      this.phase = 'PHASE_WAITING';
      this.result = null;
      this.emitState();
    }
  }

  // ------------------------------------------------------------- Fluxo

  startMatch() {
    if (this.matchNumber > 0) this.startingPlayer = 1 - this.startingPlayer;
    this.loadMap(this.matchNumber);
    this.matchNumber++;
    this.result = null;
    for (const player of this.players) Object.assign(player, this.freshTank(player.playerIndex), { newcomer: false });
    this.turnNumber = 0;
    this.beginTurn(this.startingPlayer);
    this.emitState();
  }

  loadMap(index) {
    this.map = createMap(index);
    this.terrain = this.map.terrain;
  }

  freshTank(index) {
    const x = this.map.spawns[index];
    return {
      x,
      ...restTank(this.terrain, x),
      hp: RULES.maxHp,
      angleDeg: index === 0 ? 45 : 135,
      wantsRematch: false,
    };
  }

  beginTurn(playerIndex) {
    this.phase = 'PHASE_AIMING';
    this.turnPlayer = playerIndex;
    // O vento só muda a cada rodada, para ser justo com os dois.
    if (this.turnNumber % RULES.maxPlayers === 0) {
      this.wind = Math.round((this.random() * 2 - 1) * WORLD.maxWind);
    }
    this.turnNumber++;
    this.turnEndsAt = Date.now() + RULES.turnMs;
    this.schedule(RULES.turnMs + RULES.latencySlackMs, () => this.nextTurn(true));
  }

  nextTurn(previousTimedOut) {
    this.beginTurn(1 - this.turnPlayer);
    this.emit({
      turn: {
        playerIndex: this.turnPlayer,
        turnNumber: this.turnNumber,
        wind: this.wind,
        timeLeftMs: this.timeLeft(),
        previousTimedOut,
      },
    });
  }

  afterShot() {
    const alive = this.players.filter((p) => p.hp > 0);
    if (alive.length === this.players.length) {
      this.nextTurn(false);
    } else {
      this.finish({ draw: alive.length === 0, winnerIndex: alive[0]?.playerIndex ?? 0, forfeit: false });
    }
  }

  finish(result) {
    clearTimeout(this.phaseTimer);
    this.phase = 'PHASE_FINISHED';
    this.result = result;
    if (!result.draw && this.players[result.winnerIndex]) this.players[result.winnerIndex].wins++;
    this.emit({ over: result });
  }

  schedule(ms, action) {
    clearTimeout(this.phaseTimer);
    this.phaseTimer = setTimeout(action, ms);
  }

  dispose() {
    clearTimeout(this.phaseTimer);
    for (const player of this.players) clearTimeout(player?.graceTimer);
  }

  // ------------------------------------------------------------- Projeções

  timeLeft() {
    return this.phase === 'PHASE_AIMING' ? Math.max(0, this.turnEndsAt - Date.now()) : 0;
  }

  /** Cópia pública dos tanks; o token nunca sai daqui. */
  tankStates() {
    return this.players.filter(Boolean).map((p) => ({
      playerIndex: p.playerIndex, name: p.name, x: p.x, y: p.y, tilt: p.tilt, hp: p.hp,
      angleDeg: p.angleDeg, connected: p.connected, wins: p.wins, wantsRematch: p.wantsRematch,
    }));
  }

  snapshot(yourIndex) {
    return {
      phase: this.phase,
      matchNumber: this.matchNumber,
      mapName: this.map.name,
      theme: this.map.theme,
      world: {
        width: WORLD.width,
        height: WORLD.height,
        columnStep: WORLD.columnStep,
        gravity: WORLD.gravity,
        maxWind: WORLD.maxWind,
        minAngleDeg: SHOT.minAngleDeg,
        maxAngleDeg: SHOT.maxAngleDeg,
        maxHp: RULES.maxHp,
        turnMs: RULES.turnMs,
        chargeMs: SHOT.chargeMs,
        turretHeight: TANK.turretHeight,
        barrelLength: TANK.barrelLength,
      },
      terrain: Array.from(this.terrain.heights),
      scorched: Array.from(this.terrain.scorched, Boolean),
      tanks: this.tankStates(),
      yourIndex,
      turnPlayer: this.turnPlayer,
      turnNumber: this.turnNumber,
      wind: this.wind,
      timeLeftMs: this.timeLeft(),
      result: this.result,
    };
  }

  emit(event) {
    this.onEvent(event);
  }

  /** Pede ao transporte que mande a cada jogador o seu próprio snapshot. */
  emitState() {
    this.onEvent({ state: true });
  }
}

const isAngle = (a) => Number.isFinite(a) && a >= SHOT.minAngleDeg && a <= SHOT.maxAngleDeg;
const isFraction = (v) => Number.isFinite(v) && v >= 0 && v <= 1;

function cleanName(name) {
  const clean = String(name ?? '').replace(/[\p{C}\s]+/gu, ' ').trim();
  return [...clean].slice(0, RULES.maxNameLength).join('').trim();
}
