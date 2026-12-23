import test from 'node:test';
import assert from 'node:assert/strict';
import { Terrain, createMap, MAP_COUNT } from '../src/server/terrain.js';
import { WORLD } from '../src/server/config.js';

const flat = (h = 200) => new Terrain(new Float32Array(WORLD.width / WORLD.columnStep + 1).fill(h));

test('heightAt interpola entre colunas e se estende além das bordas', () => {
  const t = flat(100);
  t.heights[10] = 120;
  const x = 10 * WORLD.columnStep;
  assert.equal(t.heightAt(x), 120);
  assert.equal(t.heightAt(x - WORLD.columnStep / 2), 110);
  assert.equal(t.heightAt(-500), 100);
  assert.equal(t.heightAt(WORLD.width + 500), 100);
});

test('explosão na superfície abre cratera com a profundidade do raio', () => {
  const t = flat(200);
  t.carve(800, 200, 40);
  assert.ok(Math.abs(t.heightAt(800) - 160) < 0.01);
  assert.equal(t.heightAt(800 + 42), 200);
  assert.ok(t.heightAt(820) > 160 && t.heightAt(820) < 200);
});

test('carve devolve só o trecho alterado', () => {
  const t = flat(200);
  const before = Float32Array.from(t.heights);
  const patch = t.carve(800, 200, 40);
  assert.ok(patch.heights.length <= 2 * 40 / WORLD.columnStep + 1);
  before.set(patch.heights, patch.startColumn);
  assert.deepEqual(before, t.heights);
});

test('explosão enterrada faz a terra de cima desabar', () => {
  const t = flat(300);
  t.carve(800, 200, 40);
  assert.ok(Math.abs(t.heightAt(800) - 220) < 0.01);
});

test('explosão no ar não muda o terreno e o leito de rocha é indestrutível', () => {
  const t = flat(200);
  assert.equal(t.carve(800, 400, 40), null);
  for (let i = 0; i < 20; i++) t.carve(800, t.heightAt(800), 40);
  assert.equal(t.heightAt(800), WORLD.bedrock);
});

test('explosão na borda do mundo não estoura o vetor', () => {
  const t = flat(200);
  const patch = t.carve(0, 200, 40);
  assert.equal(patch.startColumn, 0);
  assert.equal(t.heights.length, WORLD.width / WORLD.columnStep + 1);
});

test('todos os mapas são irregulares, cabem no mundo e têm bases niveladas', () => {
  for (let i = 0; i < MAP_COUNT; i++) {
    const map = createMap(i);
    const h = map.terrain.heights;
    const min = Math.min(...h), max = Math.max(...h);
    assert.ok(min > WORLD.bedrock + 60, `${map.name}: baixo demais (${min})`);
    assert.ok(max < WORLD.height * 0.72, `${map.name}: alto demais (${max})`);
    assert.ok(max - min > 120, `${map.name}: plano demais`);
    for (const x of map.spawns) {
      assert.ok(Math.abs(map.terrain.heightAt(x - 28) - map.terrain.heightAt(x + 28)) < 4, map.name);
    }
  }
});

test('mapas dão a volta no índice e cada partida recebe terreno novo', () => {
  assert.equal(createMap(MAP_COUNT).name, createMap(0).name);
  const a = createMap(0);
  a.terrain.carve(800, a.terrain.heightAt(800), 40);
  assert.notDeepEqual(a.terrain.heights, createMap(0).terrain.heights);
});
