import * as THREE from 'three';
import {
  heightFieldToNormalRgba,
  roughnessFieldToRgba,
  tileableFbm2D,
} from './m5PbrMath';

export interface M5TextureSet {
  carbonColor: THREE.CanvasTexture;
  carbonBump: THREE.CanvasTexture;
  carbonNormal: THREE.DataTexture;
  carbonRoughness: THREE.DataTexture;
  leatherQuiltColor: THREE.CanvasTexture;
  leatherQuiltBump: THREE.CanvasTexture;
  leatherQuiltNormal: THREE.DataTexture;
  leatherQuiltRoughness: THREE.DataTexture;
  leatherDarkColor: THREE.CanvasTexture;
  leatherGrainNormal: THREE.DataTexture;
  leatherGrainRoughness: THREE.DataTexture;
  leatherPerfColor: THREE.CanvasTexture;
  leatherPerfNormal: THREE.DataTexture;
  alcantaraNormal: THREE.DataTexture;
  alcantaraRoughness: THREE.DataTexture;
  brushedMetalNormal: THREE.DataTexture;
  brushedMetalRoughness: THREE.DataTexture;
  licensePlate: THREE.CanvasTexture;
  bmwRoundel: THREE.CanvasTexture;
  m5GrilleBadge: THREE.CanvasTexture;
  m5TrunkBadge: THREE.CanvasTexture;
  brakeRotorColor: THREE.CanvasTexture;
  brakeRotorBump: THREE.CanvasTexture;
  brakeRotorNormal: THREE.DataTexture;
  tireTreadBump: THREE.CanvasTexture;
  tireTreadNormal: THREE.DataTexture;
  tireSidewallBump: THREE.CanvasTexture;
  honeycombBump: THREE.CanvasTexture;
  paintFlakeBump: THREE.CanvasTexture;
  paintFlakeNormal: THREE.DataTexture;
  coastalGroundColor: THREE.CanvasTexture;
  coastalGroundBump: THREE.CanvasTexture;
  coastalGroundNormal: THREE.DataTexture;
  coastalGroundRoughness: THREE.DataTexture;
  studioFloorColor: THREE.CanvasTexture;
  studioFloorNormal: THREE.DataTexture;
  studioFloorRoughness: THREE.DataTexture;
  contactShadow: THREE.CanvasTexture;
  glassCrackLight: THREE.CanvasTexture;
  glassCrackHeavy: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  options: {
    srgb?: boolean;
    repeat?: [number, number];
  } = {},
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (options.srgb) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  if (options.repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(options.repeat[0], options.repeat[1]);
  }
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

function configureDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  anisotropy: number,
  repeat?: [number, number],
): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  tex.anisotropy = Math.min(8, Math.max(1, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

function canvasToHeightField(canvas: HTMLCanvasElement): Float32Array {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const out = new Float32Array(canvas.width * canvas.height);
  for (let i = 0; i < out.length; i++) {
    out[i] = img[i * 4] / 255;
  }
  return out;
}

/** 2x2 twill carbon fiber weave (albedo + tangent normal + roughness) */
function createCarbonFiberTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const roughField = new Float32Array(size * size);

  cCtx.fillStyle = '#111317';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#262626';
  bCtx.fillRect(0, 0, size, size);

  const cell = 16;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const ix = Math.floor(x / cell);
      const iy = Math.floor(y / cell);
      const phase = (ix + iy) % 4;
      const isWarp = phase < 2;

      if (isWarp) {
        const g = cCtx.createLinearGradient(x, y, x + cell, y);
        g.addColorStop(0, '#0e1014');
        g.addColorStop(0.5, '#333842');
        g.addColorStop(1, '#0e1014');
        cCtx.fillStyle = g;
        cCtx.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);

        const bg = bCtx.createLinearGradient(x, y, x + cell, y);
        bg.addColorStop(0, '#2c2c2c');
        bg.addColorStop(0.5, '#efefef');
        bg.addColorStop(1, '#2c2c2c');
        bCtx.fillStyle = bg;
        bCtx.fillRect(x, y, cell, cell);
      } else {
        const g = cCtx.createLinearGradient(x, y, x, y + cell);
        g.addColorStop(0, '#0b0d10');
        g.addColorStop(0.5, '#252931');
        g.addColorStop(1, '#0b0d10');
        cCtx.fillStyle = g;
        cCtx.fillRect(x + 0.5, y + 0.5, cell - 1, cell - 1);

        const bg = bCtx.createLinearGradient(x, y, x, y + cell);
        bg.addColorStop(0, '#222222');
        bg.addColorStop(0.5, '#bdbdbd');
        bg.addColorStop(1, '#222222');
        bCtx.fillStyle = bg;
        bCtx.fillRect(x, y, cell, cell);
      }
    }
  }

  // Subtle fiber bundle striations & resin valley roughness variation
  const heights = canvasToHeightField(bCanvas);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      const micro = tileableFbm2D(x / size, y / size, 16, 2, 311);
      // Higher tow peaks = slightly smoother satin fiber, deeper resin valleys = rougher
      roughField[idx] = 1 - heights[idx] * 0.65 + (micro - 0.5) * 0.16;
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.2);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.28, 0.52);

  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [18, 26] }),
    bump: configureTexture(bCanvas, anisotropy, { srgb: false, repeat: [18, 26] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [18, 26]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [18, 26]),
  };
}

/** Diamond-quilted perforated Nappa leather & contrast stitching PBR set */
function createLeatherQuiltTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#cac5bc';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#c8c8c8';
  bCtx.fillRect(0, 0, size, size);

  // Organic pebble leather grain + subtle natural hide tonal depth using seamless multi-octave noise
  const cImg = cCtx.getImageData(0, 0, size, size);
  const bImg = bCtx.getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const pebble = tileableFbm2D(u, v, 26, 3, 519);
      const hideTone = tileableFbm2D(u, v, 5, 2, 541);
      const delta = (pebble - 0.5) * 16 + (hideTone - 0.5) * 14;
      const i = (y * size + x) * 4;
      cImg.data[i] = Math.max(0, Math.min(255, cImg.data[i] + delta));
      cImg.data[i + 1] = Math.max(0, Math.min(255, cImg.data[i + 1] + delta * 0.98));
      cImg.data[i + 2] = Math.max(0, Math.min(255, cImg.data[i + 2] + delta * 0.94));

      const bv = Math.max(0, Math.min(255, 198 + (pebble - 0.5) * 62));
      bImg.data[i] = bv;
      bImg.data[i + 1] = bv;
      bImg.data[i + 2] = bv;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Micro-perforations inside quilted diamond centers
  cCtx.fillStyle = 'rgba(28, 26, 24, 0.40)';
  bCtx.fillStyle = '#242424';
  for (let y = 8; y < size; y += 16) {
    for (let x = 8; x < size; x += 16) {
      cCtx.beginPath();
      cCtx.arc(x, y, 1.35, 0, Math.PI * 2);
      cCtx.fill();
      bCtx.beginPath();
      bCtx.arc(x, y, 1.75, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Deep soft-pillowed diamond quilting trenches with ambient occlusion shading
  const step = 64;
  bCtx.strokeStyle = '#181818';
  bCtx.lineWidth = 6.5;
  cCtx.strokeStyle = 'rgba(34, 32, 30, 0.36)';
  cCtx.lineWidth = 4.2;

  for (let offset = -size; offset <= size * 2; offset += step) {
    cCtx.beginPath();
    cCtx.moveTo(offset, 0);
    cCtx.lineTo(offset + size, size);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(offset, 0);
    bCtx.lineTo(offset + size, size);
    bCtx.stroke();

    cCtx.beginPath();
    cCtx.moveTo(offset, size);
    cCtx.lineTo(offset + size, 0);
    cCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(offset, size);
    bCtx.lineTo(offset + size, 0);
    bCtx.stroke();
  }

  // Crisp double-track contrast French stitch thread
  cCtx.strokeStyle = '#f4f0e8';
  cCtx.lineWidth = 1.65;
  cCtx.setLineDash([5, 3.5]);
  for (let offset = -size; offset <= size * 2; offset += step) {
    cCtx.beginPath();
    cCtx.moveTo(offset + 2.2, 0);
    cCtx.lineTo(offset + size + 2.2, size);
    cCtx.stroke();

    cCtx.beginPath();
    cCtx.moveTo(offset + 2.2, size);
    cCtx.lineTo(offset + size + 2.2, 0);
    cCtx.stroke();
  }
  cCtx.setLineDash([]);

  const heights = canvasToHeightField(bCanvas);
  const roughField = new Float32Array(size * size);
  for (let i = 0; i < heights.length; i++) {
    // Perforations & stitch seams are matte, raised leather pillows stay supple matte-satin
    roughField[i] = 1 - heights[i] * 0.52;
  }

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.7);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.58, 0.86);

  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [5, 7] }),
    bump: configureTexture(bCanvas, anisotropy, { srgb: false, repeat: [5, 7] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [5, 7]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [5, 7]),
  };
}

/** Natural charcoal Nappa leather hide (albedo + pebble normal + matte-satin roughness) */
function createLeatherGrainTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const fine = tileableFbm2D(u, v, 32, 3, 811);
      const pore = tileableFbm2D(u, v, 14, 2, 839);
      const broad = tileableFbm2D(u, v, 5, 2, 823);
      // Organic pebble dome with crisp dark leather micro-creases
      const crease = Math.min(1, Math.pow(fine * 0.65 + pore * 0.35, 0.78));
      const h = crease * 0.76 + broad * 0.24;
      heights[y * size + x] = h;
      roughField[y * size + x] = 0.22 + (1 - h) * 0.78;

      // Rich charcoal-espresso automotive Nappa hide shading (pore valleys darker, pebble crowns softly lit)
      const shade = 0.78 + h * 0.44;
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.max(0, Math.min(255, Math.round(31 * shade)));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(33 * shade)));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(38 * shade)));
      cImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.35);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.58, 0.80);
  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [9, 9] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [9, 9]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [9, 9]),
  };
}

/** Perforated dark Nappa motorsport grip leather (steering wheel 3/9 grips & bolster accents) */
function createPerforatedLeatherTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  normal: THREE.DataTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = tileableFbm2D(x / size, y / size, 28, 3, 613);
      const idx = (y * size + x) * 4;
      const base = Math.round(28 + n * 16);
      cImg.data[idx] = base;
      cImg.data[idx + 1] = base + 2;
      cImg.data[idx + 2] = base + 6;
      cImg.data[idx + 3] = 255;

      const bv = Math.round(170 + (n - 0.5) * 60);
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Staggered motorsport grip perforations
  cCtx.fillStyle = '#090a0d';
  bCtx.fillStyle = '#121212';
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 16; col++) {
      const px = col * 16 + (row % 2 === 0 ? 4 : 12);
      const py = row * 16 + 8;
      cCtx.beginPath();
      cCtx.arc(px, py, 2.1, 0, Math.PI * 2);
      cCtx.fill();
      bCtx.beginPath();
      bCtx.arc(px, py, 2.5, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  const heights = canvasToHeightField(bCanvas);
  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.8);
  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [6, 6] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [6, 6]),
  };
}

/** Fine directional Alcantara micro-suede nap (normal + ultra-matte roughness) */
function createAlcantaraTextures(anisotropy: number): {
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 256;
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const nap = tileableFbm2D(u, v, 44, 3, 719);
      const brush = tileableFbm2D(u, v, 8, 2, 733);
      const h = nap * 0.65 + brush * 0.35;
      heights[y * size + x] = h;
      roughField[y * size + x] = 0.25 + (1 - h) * 0.75;
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 1.4);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.86, 0.96);
  return {
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [12, 12]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [12, 12]),
  };
}

/** Fine directional brushed aluminum / machined alloy grain (normal + satin roughness) */
function createBrushedMetalTextures(anisotropy: number): {
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 256;
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const streak = tileableFbm2D(0.1, y / size, 64, 3, 941);
    for (let x = 0; x < size; x++) {
      const along = tileableFbm2D(x / size, y / size, 6, 2, 953);
      const h = streak * 0.78 + along * 0.22;
      heights[y * size + x] = h;
      roughField[y * size + x] = 0.2 + (1 - h) * 0.8;
    }
  }

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 1.1);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.25, 0.38);
  return {
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [4, 4]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [4, 4]),
  };
}

/** Fictional original European performance registration plate: "AU GT 908" */
function createLicensePlateTexture(anisotropy: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 224);

  ctx.fillStyle = '#e8ebee';
  ctx.fillRect(0, 0, 1024, 224);

  const sheen = ctx.createLinearGradient(0, 0, 0, 224);
  sheen.addColorStop(0, 'rgba(255,255,255,0.28)');
  sheen.addColorStop(0.5, 'rgba(255,255,255,0.0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.08)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 1024, 224);

  ctx.strokeStyle = '#111317';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, 1004, 204);

  ctx.fillStyle = '#0c3b87';
  ctx.fillRect(15, 15, 92, 194);

  ctx.fillStyle = '#38bdf8';
  const cx = 61;
  const cy = 66;
  const r = 24;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 3.6, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 46px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('AU', 61, 156);

  ctx.fillStyle = '#111317';
  ctx.font = '700 132px "Outfit", "Arial Narrow", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('AU', 124, 118);

  ctx.beginPath();
  ctx.arc(330, 82, 16, 0, Math.PI * 2);
  ctx.fillStyle = '#0ea5e9';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#1e293b';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(330, 138, 22, 0, Math.PI * 2);
  ctx.fillStyle = '#1e293b';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#38bdf8';
  ctx.stroke();

  ctx.fillStyle = '#111317';
  ctx.font = '700 138px "Outfit", "Arial Narrow", sans-serif';
  ctx.fillText('GT 908', 378, 118);

  return configureTexture(canvas, anisotropy, { srgb: true });
}

/** Original Fictional Marque Crest: Aurelia Motors Winged-A Medallion */
function createAureliaCrestTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  const ringGrad = ctx.createLinearGradient(0, 0, size, size);
  ringGrad.addColorStop(0, '#f1f5f9');
  ringGrad.addColorStop(0.5, '#94a3b8');
  ringGrad.addColorStop(1, '#dce3ec');
  ctx.beginPath();
  ctx.arc(c, c, 250, 0, Math.PI * 2);
  ctx.fillStyle = ringGrad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(c, c, 232, 0, Math.PI * 2);
  ctx.fillStyle = '#090d14';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(c, c, 158, 0, Math.PI * 2);
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 7;
  ctx.stroke();

  const shieldGrad = ctx.createRadialGradient(c, c - 30, 10, c, c, 155);
  shieldGrad.addColorStop(0, '#1e293b');
  shieldGrad.addColorStop(1, '#0b111e');
  ctx.beginPath();
  ctx.arc(c, c, 154, 0, Math.PI * 2);
  ctx.fillStyle = shieldGrad;
  ctx.fill();

  const wingGrad = ctx.createLinearGradient(c - 110, c - 110, c + 110, c + 110);
  wingGrad.addColorStop(0, '#f8fafc');
  wingGrad.addColorStop(0.5, '#38bdf8');
  wingGrad.addColorStop(1, '#e2e8f0');

  ctx.fillStyle = wingGrad;
  ctx.beginPath();
  ctx.moveTo(c, c - 118);
  ctx.lineTo(c + 86, c + 88);
  ctx.lineTo(c + 44, c + 88);
  ctx.lineTo(c, c - 26);
  ctx.lineTo(c - 44, c + 88);
  ctx.lineTo(c - 86, c + 88);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#ef4444';
  ctx.beginPath();
  ctx.moveTo(c - 112, c + 16);
  ctx.lineTo(c + 112, c + 16);
  ctx.lineTo(c + 78, c + 42);
  ctx.lineTo(c - 78, c + 42);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#f1f5f9';
  ctx.font = '700 42px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const letters: Array<[string, number]> = [
    ['A', -0.96],
    ['U', -0.64],
    ['R', -0.32],
    ['E', 0.0],
    ['L', 0.32],
    ['I', 0.62],
    ['A', 0.92],
  ];
  for (const [ch, angle] of letters) {
    ctx.save();
    ctx.translate(c + Math.sin(angle) * 195, c - Math.cos(angle) * 195);
    ctx.rotate(angle);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  }

  return configureTexture(canvas, anisotropy, { srgb: true });
}

/** Original Aurelia "GT-R" / "GT-R APEX" performance badge texture */
function createGtrBadgeTexture(
  anisotropy: number,
  includeApex: boolean,
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, includeApex ? 224 : 160);
  ctx.fillStyle = '#0d0f13';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const drawChevron = (x: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x + 28, 26);
    ctx.lineTo(x + 68, 26);
    ctx.lineTo(x + 32, 128);
    ctx.lineTo(x - 8, 128);
    ctx.closePath();
    ctx.fill();
  };
  drawChevron(36, '#38bdf8');
  drawChevron(86, '#ef4444');

  ctx.fillStyle = '#f1f5f9';
  ctx.font = 'italic 700 96px "Outfit", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('GT-R', 162, 80);

  if (includeApex) {
    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 42px "Outfit", sans-serif';
    ctx.fillText('APEX V8', 168, 178);
  }

  return configureTexture(canvas, anisotropy, { srgb: true });
}

/** Cross-drilled Carbon-Ceramic brake rotor (color + tangent normal) */
function createBrakeRotorTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const c = size / 2;

  const radGrad = cCtx.createRadialGradient(c, c, 70, c, c, 250);
  radGrad.addColorStop(0, '#2c3036');
  radGrad.addColorStop(0.32, '#535961');
  radGrad.addColorStop(0.36, '#848b94');
  radGrad.addColorStop(0.68, '#a7aeb8');
  radGrad.addColorStop(0.95, '#7e858f');
  radGrad.addColorStop(1, '#41464d');
  cCtx.fillStyle = radGrad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#b4b4b4';
  bCtx.fillRect(0, 0, size, size);

  for (let r = 95; r < 245; r += 3) {
    cCtx.strokeStyle = r % 6 === 0 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.09)';
    cCtx.lineWidth = 1;
    cCtx.beginPath();
    cCtx.arc(c, c, r, 0, Math.PI * 2);
    cCtx.stroke();

    bCtx.strokeStyle = r % 6 === 0 ? '#dadada' : '#7c7c7c';
    bCtx.lineWidth = 1;
    bCtx.beginPath();
    bCtx.arc(c, c, r, 0, Math.PI * 2);
    bCtx.stroke();
  }

  const spokeCount = 18;
  for (let i = 0; i < spokeCount; i++) {
    const baseAngle = (i / spokeCount) * Math.PI * 2;
    for (let j = 0; j < 4; j++) {
      const dist = 118 + j * 34;
      const angle = baseAngle + j * 0.085;
      const hx = c + Math.cos(angle) * dist;
      const hy = c + Math.sin(angle) * dist;

      cCtx.beginPath();
      cCtx.arc(hx, hy, 5.2, 0, Math.PI * 2);
      cCtx.fillStyle = '#14161a';
      cCtx.fill();

      bCtx.beginPath();
      bCtx.arc(hx, hy, 5.6, 0, Math.PI * 2);
      bCtx.fillStyle = '#080808';
      bCtx.fill();
    }
  }

  const heights = canvasToHeightField(bCanvas);
  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.5);

  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true }),
    bump: configureTexture(bCanvas, anisotropy, { srgb: false }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy),
  };
}

/** High-grip performance tire tread (bump + tangent normal) */
function createTireTreadTextures(anisotropy: number): {
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
} {
  const w = 512;
  const h = 256;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.fillStyle = '#d4d4d4';
  ctx.fillRect(0, 0, w, h);

  const channels = [52, 108, 148, 204];
  ctx.fillStyle = '#161616';
  for (const y of channels) {
    ctx.fillRect(0, y - 6, w, 12);
  }

  ctx.strokeStyle = '#222222';
  ctx.lineWidth = 5;
  for (let x = -32; x < 544; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 4);
    ctx.lineTo(x + 14, 46);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(x + 14, 210);
    ctx.lineTo(x, 252);
    ctx.stroke();

    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(x + 4, 62);
    ctx.lineTo(x + 16, 100);
    ctx.moveTo(x + 16, 156);
    ctx.lineTo(x + 4, 194);
    ctx.stroke();
    ctx.lineWidth = 5;
  }

  const heights = canvasToHeightField(canvas);
  const normalRgba = heightFieldToNormalRgba(heights, w, h, 3.2);

  return {
    bump: configureTexture(canvas, anisotropy, { srgb: false, repeat: [6, 1] }),
    normal: configureDataTexture(normalRgba, w, h, anisotropy, [6, 1]),
  };
}

/** Subtle radial tire sidewall rib bump */
function createTireSidewallBump(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const c = size / 2;

  ctx.fillStyle = '#7c7c7c';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#9a9a9a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(c, c, 232, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#5c5c5c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(c, c, 192, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#949494';
  ctx.lineWidth = 2;
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * 198, c + Math.sin(a) * 198);
    ctx.lineTo(c + Math.cos(a) * 224, c + Math.sin(a) * 224);
    ctx.stroke();
  }

  return configureTexture(canvas, anisotropy, { srgb: false });
}

/** Hexagonal honeycomb front air intake bump map */
function createHoneycombBump(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#0e0e0e';
  ctx.fillRect(0, 0, size, size);

  const r = 14;
  const dx = r * 1.5;
  const dy = r * Math.sqrt(3);

  ctx.strokeStyle = '#e0e0e0';
  ctx.lineWidth = 3.2;

  for (let row = -1; row < size / dy + 2; row++) {
    for (let col = -1; col < size / dx + 2; col++) {
      const cx = col * dx;
      const cy = row * dy + (col % 2 === 0 ? 0 : dy * 0.5);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    }
  }

  return configureTexture(canvas, anisotropy, { srgb: false, repeat: [10, 4] });
}

/** Ultra-fine metallic flake micro-grain (bump + tangent normal) for satin & metallic automotive paint */
function createPaintFlakeTextures(anisotropy: number): {
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const heights = new Float32Array(size * size);

  let seed = 133791;
  for (let i = 0; i < size * size; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const h = 0.42 + ((seed >>> 24) / 255) * 0.16;
    heights[i] = h;
    const v = Math.round(h * 255);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 0.9);
  return {
    bump: configureTexture(canvas, anisotropy, { srgb: false, repeat: [26, 26] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [26, 26]),
  };
}

/**
 * Dry sunlit coastal travertine/concrete promenade PBR set (albedo + normal + matte roughness).
 * Roughness strictly in [0.84, 0.96] so outdoor stone NEVER looks wet or overly glossy!
 */
function createCoastalGroundTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = tileableFbm2D(u, v, 4, 3, 201);
      const mid = tileableFbm2D(u, v, 16, 3, 211);
      const grain = tileableFbm2D(u, v, 48, 2, 223);

      // Subtle architectural promenade slab expansion seam along edges
      const edgeDist = Math.min(x, y, size - 1 - x, size - 1 - y);
      const seam = edgeDist < 3 ? 0.55 + (edgeDist / 3) * 0.45 : 1.0;

      const h = (macro * 0.3 + mid * 0.42 + grain * 0.28) * seam;
      heights[y * size + x] = h;
      roughField[y * size + x] = 0.2 + (1 - h) * 0.8;

      const shade = (0.86 + (macro - 0.5) * 0.16 + (mid - 0.5) * 0.12 + (grain - 0.5) * 0.1) * seam;
      const idx = (y * size + x) * 4;
      // Warm sandy-grey coastal stone
      cImg.data[idx] = Math.max(0, Math.min(255, Math.round(140 * shade)));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(133 * shade)));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(123 * shade)));
      cImg.data[idx + 3] = 255;

      const bv = Math.max(0, Math.min(255, Math.round(h * 255)));
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 2.2);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.84, 0.96);

  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [72, 72] }),
    bump: configureTexture(bCanvas, anisotropy, { srgb: false, repeat: [72, 72] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [72, 72]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [72, 72]),
  };
}

/**
 * Architectural dark matte-satin troweled micro-concrete studio floor PBR set.
 * Roughness strictly in [0.58, 0.78] so the floor has rich tactile depth, NEVER mirror glare.
 */
function createStudioFloorTextures(anisotropy: number): {
  color: THREE.CanvasTexture;
  normal: THREE.DataTexture;
  roughness: THREE.DataTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const cImg = cCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);
  const roughField = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const trowel = tileableFbm2D(u, v, 5, 3, 401);
      const aggregate = tileableFbm2D(u, v, 32, 2, 419);

      const edgeDist = Math.min(x, y, size - 1 - x, size - 1 - y);
      const seam = edgeDist < 2 ? 0.72 : 1.0;

      const h = (trowel * 0.6 + aggregate * 0.4) * seam;
      heights[y * size + x] = h;
      roughField[y * size + x] = 0.22 + (1 - h) * 0.78;

      const shade = (0.9 + (trowel - 0.5) * 0.18 + (aggregate - 0.5) * 0.1) * seam;
      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.max(0, Math.min(255, Math.round(31 * shade)));
      cImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(35 * shade)));
      cImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(42 * shade)));
      cImg.data[idx + 3] = 255;
    }
  }
  cCtx.putImageData(cImg, 0, 0);

  const normalRgba = heightFieldToNormalRgba(heights, size, size, 1.45);
  const roughRgba = roughnessFieldToRgba(roughField, size, size, 0.58, 0.78);

  return {
    color: configureTexture(cCanvas, anisotropy, { srgb: true, repeat: [64, 64] }),
    normal: configureDataTexture(normalRgba, size, size, anisotropy, [64, 64]),
    roughness: configureDataTexture(roughRgba, size, size, anisotropy, [64, 64]),
  };
}

/** Soft elongated under-chassis + 4-tire ambient occlusion contact shadow texture */
function createContactShadowTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 1024);
  ctx.clearRect(0, 0, 512, 1024);

  const bodyGrad = ctx.createRadialGradient(256, 512, 36, 256, 512, 445);
  bodyGrad.addColorStop(0, 'rgba(5, 7, 11, 0.94)');
  bodyGrad.addColorStop(0.55, 'rgba(5, 7, 11, 0.70)');
  bodyGrad.addColorStop(0.82, 'rgba(5, 7, 11, 0.24)');
  bodyGrad.addColorStop(1, 'rgba(5, 7, 11, 0.0)');

  ctx.save();
  ctx.translate(256, 512);
  ctx.scale(0.56, 1.0);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 445, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tirePatches: Array<[number, number]> = [
    [130, 240],
    [382, 240],
    [130, 785],
    [382, 785],
  ];
  for (const [tx, ty] of tirePatches) {
    const tg = ctx.createRadialGradient(tx, ty, 6, tx, ty, 70);
    tg.addColorStop(0, 'rgba(2, 4, 8, 0.96)');
    tg.addColorStop(0.5, 'rgba(2, 4, 8, 0.54)');
    tg.addColorStop(1, 'rgba(2, 4, 8, 0.0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.arc(tx, ty, 70, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural laminated automotive safety-glass spiderweb crack texture (sRGB color + alpha mask).
 * Renders crisp radial fracture lines, concentric impact stress rings, and micro-splinters.
 */
function createGlassCrackTexture(
  anisotropy: number,
  heavy: boolean,
): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  // Deterministic pseudo-random helper for consistent realistic fracture patterns
  let seed = heavy ? 88421 : 41927;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed >>> 8) / 16777216;
  };

  const drawImpactWeb = (cx: number, cy: number, maxR: number, rayCount: number, rings: number) => {
    // Crushed white pulverized glass core right at the impact epicenter
    const coreGrad = ctx.createRadialGradient(cx, cy, 1, cx, cy, heavy ? 28 : 14);
    coreGrad.addColorStop(0, 'rgba(245, 250, 255, 0.96)');
    coreGrad.addColorStop(0.45, 'rgba(220, 236, 250, 0.65)');
    coreGrad.addColorStop(1, 'rgba(210, 230, 245, 0.0)');
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, heavy ? 28 : 14, 0, Math.PI * 2);
    ctx.fill();

    // Generate radial stress fracture rays with jagged crystalline kinks
    const rayAngles: number[] = [];
    for (let i = 0; i < rayCount; i++) {
      const a = (i / rayCount) * Math.PI * 2 + (rand() - 0.5) * (Math.PI / rayCount) * 0.9;
      rayAngles.push(a);

      const rayLen = maxR * (0.48 + rand() * 0.55);
      const segments = heavy ? 9 : 6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      let px = cx;
      let py = cy;
      let curA = a;
      for (let s = 1; s <= segments; s++) {
        const segLen = rayLen / segments;
        curA += (rand() - 0.5) * 0.24;
        px += Math.cos(curA) * segLen;
        py += Math.sin(curA) * segLen;
        ctx.lineTo(px, py);

        // Secondary fork branches on longer fractures
        if ((heavy || s >= 2) && rand() > (heavy ? 0.42 : 0.65)) {
          const forkA = curA + (rand() > 0.5 ? 1 : -1) * (0.32 + rand() * 0.45);
          const forkLen = segLen * (0.8 + rand() * 1.4);
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(forkA) * forkLen, py + Math.sin(forkA) * forkLen);
          ctx.moveTo(px, py);
        }
      }
      ctx.strokeStyle = heavy ? 'rgba(244, 250, 255, 0.92)' : 'rgba(235, 246, 255, 0.80)';
      ctx.lineWidth = heavy ? 1.5 + rand() * 1.4 : 1.0 + rand() * 0.9;
      ctx.stroke();
    }

    // Concentric spiderweb cross-fracture rings connecting adjacent radial lines
    rayAngles.sort((a, b) => a - b);
    for (let r = 1; r <= rings; r++) {
      const baseRadius = (r / (rings + 0.4)) * maxR * (heavy ? 0.88 : 0.62);
      ctx.beginPath();
      for (let i = 0; i <= rayAngles.length; i++) {
        const a = rayAngles[i % rayAngles.length];
        const jitterR = baseRadius * (0.82 + rand() * 0.36);
        const rx = cx + Math.cos(a) * jitterR;
        const ry = cy + Math.sin(a) * jitterR;
        if (i === 0) ctx.moveTo(rx, ry);
        else ctx.lineTo(rx, ry);
      }
      ctx.strokeStyle = heavy
        ? `rgba(235, 245, 255, ${0.85 - r * 0.08})`
        : `rgba(225, 240, 252, ${0.68 - r * 0.12})`;
      ctx.lineWidth = heavy ? 1.35 : 0.95;
      ctx.stroke();
    }
  };

  if (heavy) {
    // Primary central spiderweb + secondary offset stress bursts covering the glass pane
    drawImpactWeb(size * 0.48, size * 0.52, size * 0.52, 26, 7);
    drawImpactWeb(size * 0.28, size * 0.36, size * 0.34, 16, 4);
    drawImpactWeb(size * 0.72, size * 0.64, size * 0.32, 14, 4);
  } else {
    // Single localized starburst impact web
    drawImpactWeb(size * 0.52, size * 0.48, size * 0.38, 14, 4);
  }

  return configureTexture(canvas, anisotropy, { srgb: true });
}

export function createM5Textures(maxAnisotropy: number): M5TextureSet {
  const carbon = createCarbonFiberTextures(maxAnisotropy);
  const leatherQuilt = createLeatherQuiltTextures(maxAnisotropy);
  const leatherGrain = createLeatherGrainTextures(maxAnisotropy);
  const leatherPerf = createPerforatedLeatherTextures(maxAnisotropy);
  const alcantara = createAlcantaraTextures(maxAnisotropy);
  const brushedMetal = createBrushedMetalTextures(maxAnisotropy);
  const licensePlate = createLicensePlateTexture(maxAnisotropy);
  const bmwRoundel = createAureliaCrestTexture(maxAnisotropy);
  const m5GrilleBadge = createGtrBadgeTexture(maxAnisotropy, false);
  const m5TrunkBadge = createGtrBadgeTexture(maxAnisotropy, true);
  const brakeRotor = createBrakeRotorTextures(maxAnisotropy);
  const tireTread = createTireTreadTextures(maxAnisotropy);
  const tireSidewallBump = createTireSidewallBump(maxAnisotropy);
  const honeycombBump = createHoneycombBump(maxAnisotropy);
  const paintFlake = createPaintFlakeTextures(maxAnisotropy);
  const coastalGround = createCoastalGroundTextures(maxAnisotropy);
  const studioFloor = createStudioFloorTextures(maxAnisotropy);
  const contactShadow = createContactShadowTexture();
  const glassCrackLight = createGlassCrackTexture(maxAnisotropy, false);
  const glassCrackHeavy = createGlassCrackTexture(maxAnisotropy, true);

  const all: THREE.Texture[] = [
    carbon.color,
    carbon.bump,
    carbon.normal,
    carbon.roughness,
    leatherQuilt.color,
    leatherQuilt.bump,
    leatherQuilt.normal,
    leatherQuilt.roughness,
    leatherGrain.color,
    leatherGrain.normal,
    leatherGrain.roughness,
    leatherPerf.color,
    leatherPerf.normal,
    alcantara.normal,
    alcantara.roughness,
    brushedMetal.normal,
    brushedMetal.roughness,
    licensePlate,
    bmwRoundel,
    m5GrilleBadge,
    m5TrunkBadge,
    brakeRotor.color,
    brakeRotor.bump,
    brakeRotor.normal,
    tireTread.bump,
    tireTread.normal,
    tireSidewallBump,
    honeycombBump,
    paintFlake.bump,
    paintFlake.normal,
    coastalGround.color,
    coastalGround.bump,
    coastalGround.normal,
    coastalGround.roughness,
    studioFloor.color,
    studioFloor.normal,
    studioFloor.roughness,
    contactShadow,
    glassCrackLight,
    glassCrackHeavy,
  ];

  return {
    carbonColor: carbon.color,
    carbonBump: carbon.bump,
    carbonNormal: carbon.normal,
    carbonRoughness: carbon.roughness,
    leatherQuiltColor: leatherQuilt.color,
    leatherQuiltBump: leatherQuilt.bump,
    leatherQuiltNormal: leatherQuilt.normal,
    leatherQuiltRoughness: leatherQuilt.roughness,
    leatherDarkColor: leatherGrain.color,
    leatherGrainNormal: leatherGrain.normal,
    leatherGrainRoughness: leatherGrain.roughness,
    leatherPerfColor: leatherPerf.color,
    leatherPerfNormal: leatherPerf.normal,
    alcantaraNormal: alcantara.normal,
    alcantaraRoughness: alcantara.roughness,
    brushedMetalNormal: brushedMetal.normal,
    brushedMetalRoughness: brushedMetal.roughness,
    licensePlate,
    bmwRoundel,
    m5GrilleBadge,
    m5TrunkBadge,
    brakeRotorColor: brakeRotor.color,
    brakeRotorBump: brakeRotor.bump,
    brakeRotorNormal: brakeRotor.normal,
    tireTreadBump: tireTread.bump,
    tireTreadNormal: tireTread.normal,
    tireSidewallBump,
    honeycombBump,
    paintFlakeBump: paintFlake.bump,
    paintFlakeNormal: paintFlake.normal,
    coastalGroundColor: coastalGround.color,
    coastalGroundBump: coastalGround.bump,
    coastalGroundNormal: coastalGround.normal,
    coastalGroundRoughness: coastalGround.roughness,
    studioFloorColor: studioFloor.color,
    studioFloorNormal: studioFloor.normal,
    studioFloorRoughness: studioFloor.roughness,
    contactShadow,
    glassCrackLight,
    glassCrackHeavy,
    dispose: () => {
      for (const tex of all) {
        tex.dispose();
      }
    },
  };
}
