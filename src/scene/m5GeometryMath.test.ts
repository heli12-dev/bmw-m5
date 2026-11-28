import test from 'node:test';
import assert from 'node:assert/strict';
import { M5_DIMS, PAINT_FINISHES, CAMERA_PRESETS, getPaintFinish, getCameraPreset } from './m5Specs';
import {
  bodyFrontSurfaceZ,
  bodySurfaceX,
  evaluateBodyStation,
  evaluateCabinStation,
  evaluateFrontSurfaceNormal,
  evaluateHoodCenterSurface,
  getWheelArchCutoutY,
  isInsideWheelArch,
  computeWheelArchClearance,
  sampleCurve,
} from './m5GeometryMath';

test('M5 real-world proportions match F90 Competition specifications', () => {
  assert.ok(Math.abs(M5_DIMS.length - 4.966) < 0.01, 'Total length should match 4.966m');
  assert.ok(Math.abs(M5_DIMS.width - 1.903) < 0.01, 'Total width should match 1.903m');
  assert.ok(Math.abs(M5_DIMS.height - 1.473) < 0.01, 'Total height should match 1.473m');
  const wheelbase = M5_DIMS.frontAxleZ - M5_DIMS.rearAxleZ;
  assert.ok(Math.abs(wheelbase - M5_DIMS.wheelbase) < 0.005, 'Axle distance must match 2.982m wheelbase');
});

test('Body cross-sections maintain positive vertical ordering across entire vehicle length', () => {
  for (let i = 0; i <= 50; i++) {
    const z = -M5_DIMS.halfLength + (i / 50) * M5_DIMS.length;
    const st = evaluateBodyStation(z);
    assert.ok(st.rockerY > 0.1, `Rocker height above ground at z=${z.toFixed(2)}`);
    assert.ok(st.lowerBulgeY > st.rockerY, `lowerBulgeY > rockerY at z=${z.toFixed(2)}`);
    assert.ok(st.midFlankY > st.lowerBulgeY, `midFlankY > lowerBulgeY at z=${z.toFixed(2)}`);
    assert.ok(st.creaseY > st.midFlankY, `creaseY > midFlankY at z=${z.toFixed(2)}`);
    assert.ok(st.shoulderY > st.creaseY, `shoulderY > creaseY at z=${z.toFixed(2)}`);
    assert.ok(st.centerTopY >= st.shoulderY, `centerTopY >= shoulderY at z=${z.toFixed(2)}`);
    assert.ok(st.creaseX >= 0.45 && st.creaseX < 1.05, `Reasonable half-width at z=${z.toFixed(2)}`);
  }
});

test('Cabin roofline peaks accurately at F90 height and has double-bubble dip on carbon roof', () => {
  const apex = evaluateCabinStation(-0.25);
  assert.ok(Math.abs(apex.roofCenterY - M5_DIMS.height) < 0.015, 'Roof apex near 1.473m');
  assert.ok(apex.doubleBubbleDip > 0.005, 'Carbon roof has measurable double-bubble dip');
  assert.ok(apex.roofEdgeX < apex.baseX, 'Cabin exhibits realistic inward tumblehome');
});

test('Front and rear wheel arches clear 20-inch tires without clipping', () => {
  const clearance = computeWheelArchClearance();
  assert.ok(clearance.frontRadialClearance > 0.035, 'Front arch radial clearance >= 35mm');
  assert.ok(clearance.rearRadialClearance > 0.035, 'Rear arch radial clearance >= 35mm');
  assert.ok(clearance.frontTopGap > 0.04, 'Front tire top clears fender arch');
  assert.ok(clearance.rearTopGap > 0.04, 'Rear tire top clears fender arch');

  // Verify arch cutout detection
  assert.equal(isInsideWheelArch(M5_DIMS.frontAxleZ, 0.35), true);
  assert.equal(isInsideWheelArch(M5_DIMS.rearAxleZ, 0.35), true);
  assert.equal(isInsideWheelArch(0.0, 0.35), false);
  assert.equal(getWheelArchCutoutY(0.0), null);
});

test('Curve sampling clamps cleanly at boundaries and interpolates midpoints', () => {
  const pts = [
    { z: -1, v: 0 },
    { z: 0, v: 1 },
    { z: 1, v: 2 },
  ];
  assert.equal(sampleCurve(pts, -5), 0);
  assert.equal(sampleCurve(pts, 5), 2);
  assert.ok(Math.abs(sampleCurve(pts, 0.5) - 1.5) < 0.05);
});

test('Paint finishes and camera presets include exterior close-ups and safe fallbacks', () => {
  const defaultPaint = getPaintFinish('frozen-silver');
  assert.equal(defaultPaint.isFrozen, true);
  assert.equal(getPaintFinish('non-existent').id, PAINT_FINISHES[0].id);

  assert.equal(getCameraPreset('hero').id, 'hero');
  assert.equal(getCameraPreset('grille').id, 'grille');
  assert.equal(getCameraPreset('headlight').id, 'headlight');
  assert.equal(getCameraPreset('hood').id, 'hood');
  assert.equal(getCameraPreset('rearStraight').id, 'rearStraight');
  assert.equal(getCameraPreset('interior').id, 'interior');
  assert.equal(CAMERA_PRESETS.length, 11);
});

test('Front nose surface, normals, and hood emblem slope are mathematically flush and monotonic', () => {
  const frontCornerX = bodySurfaceX(2.25, 0.62);
  assert.ok(frontCornerX > 0.65 && frontCornerX < 0.90, 'Front headlight corner X is realistic');
  const rearCornerX = bodySurfaceX(-2.30, 0.86);
  assert.ok(rearCornerX > 0.72 && rearCornerX < 0.95, 'Rear taillight corner X is realistic');

  // Front nose Z decreases monotonically moving outward from centerline to fender corner
  const zInner = bodyFrontSurfaceZ(0.18, 0.56);
  const zMid = bodyFrontSurfaceZ(0.55, 0.60);
  const zOuter = bodyFrontSurfaceZ(0.80, 0.63);
  assert.ok(zInner > zMid && zMid > zOuter, 'Front fascia wraps smoothly backward toward fenders');
  assert.ok(zInner <= 2.442 && zInner >= 2.430, 'Grille surface Z matches exact front nose roll-off');

  // Front headlight surface normal points outward (+X) and forward (+Z)
  const [nx, , nz] = evaluateFrontSurfaceNormal(0.60, 0.60);
  assert.ok(nx > 0.25 && nz > 0.35, 'Headlight normal tilts outward and forward');

  // Hood centerline emblem tangent points mostly upward (+Y) and slightly forward (+Z)
  const hoodSurf = evaluateHoodCenterSurface(2.342);
  assert.ok(hoodSurf.ny > 0.85 && hoodSurf.nz > 0.15 && hoodSurf.nz < 0.55, 'Hood emblem normal lies flush on sloping nose');
  assert.ok(hoodSurf.slopeAngle > 0.15 && hoodSurf.slopeAngle < 0.55, 'Hood emblem pitch matches gentle downward hood slope');
});


