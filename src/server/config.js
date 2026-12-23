// Todas as constantes de jogo vivem no servidor. O cliente recebe o que precisa
// para desenhar dentro de MatchState.world.

export const VERSION = '1.0.0';
export const DEFAULT_PORT = 50051;

export const WORLD = {
  width: 1600,
  height: 900,
  columnStep: 2,
  gravity: 300,
  maxWind: 60,
  bedrock: 30,      // nada cava abaixo disto
  outMargin: 300,   // quanto a bala pode passar da borda antes de sumir
};

export const TANK = {
  halfWidth: 27,
  bodyHeight: 30,
  turretHeight: 24,
  barrelLength: 42,
};

export const SHOT = {
  minSpeed: 140,
  maxSpeed: 800,
  radius: 5,
  craterRadius: 38,
  damageRadius: 24,  // distância máxima entre a explosão e o casco
  minAngleDeg: -15,
  maxAngleDeg: 195,
  chargeMs: 1800,
  stepS: 1 / 240,
  sampleMs: 1000 / 60,
  maxFlightS: 15,
};

export const RULES = {
  maxPlayers: 2,
  maxHp: 4,
  turnMs: 30000,
  latencySlackMs: 600,  // tolerância para um disparo feito no último instante
  settleMs: 1900,       // tempo para a explosão ser apreciada
  graceMs: 30000,
  maxNameLength: 16,
};
