import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PHYSICAL_ROUGHNESS_FLOORS,
  clampPhysicalRoughness,
  getPbrEnvironmentRigConfig,
  heightFieldToNormalRgba,
  roughnessFieldToRgba,
  tileableFbm2D,
  tileableValueNoise2D,
} from './m5PbrMath';

test('tileableValueNoise2D wraps seamlessly across period boundaries', () => {
  const a = tileableValueNoise2D(1.35, 2.7, 8, 8, 42);
  const b = tileableValueNoise2D(9.35, 10.7, 8, 8, 42);
  assert.ok(Math.abs(a - b) < 1e-6, `Expected seamless tiling: ${a} vs ${b}`);
});

test('tileableFbm2D stays bounded in [0, 1] and tiles identically', () => {
  for (let i = 0; i < 16; i++) {
    const u = i / 16;
    const v = ((i * 7) % 16) / 16;
    const val = tileableFbm2D(u, v, 8, 4, 101);
    assert.ok(val >= 0 && val <= 1, `fBm out of bounds: ${val}`);
    const wrapped = tileableFbm2D(u + 1, v + 1, 8, 4, 101);
    assert.ok(Math.abs(val - wrapped) < 1e-5, `fBm did not wrap cleanly: ${val} vs ${wrapped}`);
  }
});

test('heightFieldToNormalRgba produces valid unit-length +Z tangent normals', () => {
  const w = 16;
  const h = 16;
  const heights = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      heights[y * w + x] = 0.5 + 0.4 * Math.sin((x / w) * Math.PI * 2) * Math.cos((y / h) * Math.PI * 2);
    }
  }
  const rgba = heightFieldToNormalRgba(heights, w, h, 2.0);
  assert.equal(rgba.length, w * h * 4);

  for (let i = 0; i < w * h; i++) {
    const nx = (rgba[i * 4] / 255) * 2 - 1;
    const ny = (rgba[i * 4 + 1] / 255) * 2 - 1;
    const nz = (rgba[i * 4 + 2] / 255) * 2 - 1;
    const len = Math.hypot(nx, ny, nz);
    assert.ok(Math.abs(len - 1.0) < 0.03, `Normal not unit length: ${len}`);
    assert.ok(nz > 0, `Normal Z must face outward (+Z), got ${nz}`);
    assert.equal(rgba[i * 4 + 3], 255);
  }
});

test('roughnessFieldToRgba respects non-glossy roughness bounds', () => {
  const field = new Float32Array([0, 0.5, 1.0, -0.5]);
  const rgba = roughnessFieldToRgba(field, 2, 2, 0.78, 0.94);
  const r0 = rgba[0] / 255;
  const r1 = rgba[4] / 255;
  const r2 = rgba[8] / 255;
  assert.ok(r0 >= 0.77 && r0 <= 0.79);
  assert.ok(r1 >= 0.85 && r1 <= 0.87);
  assert.ok(r2 >= 0.93 && r2 <= 0.95);
});

test('clampPhysicalRoughness prevents overly glossy surfaces', () => {
  assert.equal(clampPhysicalRoughness(0.12, PHYSICAL_ROUGHNESS_FLOORS.asphalt), 0.82);
  assert.equal(clampPhysicalRoughness(0.88, PHYSICAL_ROUGHNESS_FLOORS.asphalt), 0.88);
  assert.equal(clampPhysicalRoughness(Number.NaN, PHYSICAL_ROUGHNESS_FLOORS.coastalConcrete), 0.84);
});

test('all environment rig presets keep bloom restrained and ground non-mirror', () => {
  for (const env of ['coastal', 'studio', 'dusk'] as const) {
    const cfg = getPbrEnvironmentRigConfig(env);
    assert.ok(cfg.bloom.threshold >= 1.35, `${env} bloom threshold too low: ${cfg.bloom.threshold}`);
    assert.ok(cfg.bloom.strength <= 0.2, `${env} bloom strength too high: ${cfg.bloom.strength}`);
    assert.ok(cfg.groundRoughness >= 0.55, `${env} ground too glossy: ${cfg.groundRoughness}`);
    assert.ok(cfg.groundMetalness <= 0.08, `${env} ground too metallic: ${cfg.groundMetalness}`);
    assert.ok(cfg.trackRoughness >= 0.7, `${env} asphalt track too glossy: ${cfg.trackRoughness}`);
    assert.ok(cfg.environmentIntensity <= 0.88, `${env} env intensity too high: ${cfg.environmentIntensity}`);
  }
});
