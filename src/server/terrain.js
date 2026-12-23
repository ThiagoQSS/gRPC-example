import { WORLD } from './config.js';

/** Terreno como mapa de alturas: uma amostra a cada WORLD.columnStep unidades. */
export class Terrain {
  constructor(heights) {
    this.heights = heights;
    this.scorched = new Uint8Array(heights.length);
  }

  heightAt(x) {
    const last = this.heights.length - 1;
    const pos = Math.min(last, Math.max(0, x / WORLD.columnStep));
    const i = Math.min(last - 1, Math.floor(pos));
    return this.heights[i] + (this.heights[i + 1] - this.heights[i]) * (pos - i);
  }

  /**
   * Remove um círculo de terra. Cada coluna perde exatamente a corda do círculo
   * que a atravessa; se havia terra por cima, ela desaba. Devolve o trecho
   * alterado, ou null se nada mudou.
   */
  carve(cx, cy, radius) {
    const step = WORLD.columnStep;
    const from = Math.max(0, Math.ceil((cx - radius) / step));
    const to = Math.min(this.heights.length - 1, Math.floor((cx + radius) / step));
    let changed = false;
    for (let i = from; i <= to; i++) {
      const half = Math.sqrt(Math.max(0, radius ** 2 - (i * step - cx) ** 2));
      const removed = Math.min(this.heights[i], cy + half) - (cy - half);
      if (removed <= 0) continue;
      const next = Math.max(WORLD.bedrock, this.heights[i] - removed);
      if (next !== this.heights[i]) {
        this.heights[i] = next;
        this.scorched[i] = 1;
        changed = true;
      }
    }
    return changed ? { startColumn: from, heights: this.heights.slice(from, to + 1) } : null;
  }
}

const bump = (x, center, width, height) => height * Math.exp(-(((x - center) / width) ** 2));
const smooth = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

const MAPS = [
  {
    name: 'Serra do Crepúsculo',
    theme: 'dusk',
    spawns: [190, 1410],
    shape: (x) => 215
      + bump(x, 790, 190, 235) + bump(x, 660, 60, 45) + bump(x, 905, 45, 55)
      + bump(x, 420, 80, 60) + bump(x, 1180, 95, 80)
      + 16 * Math.sin(x / 61) + 9 * Math.sin(x / 23 + 1) + 4 * Math.sin(x / 9),
  },
  {
    name: 'Vale da Aurora',
    theme: 'aurora',
    spawns: [230, 1330],
    shape: (x) => 205
      + bump(x, 480, 130, 190) + bump(x, 1040, 110, 225) + bump(x, 1600, 160, 150)
      + bump(x, 0, 130, 130) - bump(x, 760, 120, 60)
      + 12 * Math.sin(x / 47 + 2) + 8 * Math.sin(x / 19) + 4 * Math.sin(x / 8 + 1),
  },
  {
    name: 'Cânion Rubro',
    theme: 'canyon',
    spawns: [170, 1440],
    // Degraus de tanh formam mesas de topo chato com um abismo no meio.
    shape: (x) => 265
      + 85 * (Math.tanh((x - 390) / 22) - Math.tanh((x - 610) / 20))
      + 105 * (Math.tanh((x - 960) / 22) - Math.tanh((x - 1200) / 26))
      - 60 * (Math.tanh((x - 640) / 30) - Math.tanh((x - 930) / 30))
      + 9 * Math.sin(x / 41) + 6 * Math.sin(x / 15 + 2),
  },
];

export const MAP_COUNT = MAPS.length;

/** Cria uma cópia nova (sem crateras) do mapa predefinido. */
export function createMap(index) {
  const { name, theme, spawns, shape } = MAPS[index % MAPS.length];
  const heights = new Float32Array(WORLD.width / WORLD.columnStep + 1);
  for (let i = 0; i < heights.length; i++) {
    const x = i * WORLD.columnStep;
    let h = shape(x);
    // Nivela uma plataforma sob cada tank, com transição suave.
    for (const spawn of spawns) {
      const blend = smooth(clamp01((110 - Math.abs(x - spawn)) / 65));
      h += (shape(spawn) - h) * blend;
    }
    heights[i] = h;
  }
  return { name, theme, spawns: [...spawns], terrain: new Terrain(heights) };
}
