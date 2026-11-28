import * as THREE from 'three';
import { EnvironmentPresetId } from './m5Specs';
import { tileableFbm2D } from './m5PbrMath';

export interface M5EnvironmentRig {
  getEnvironmentTexture: (envId: EnvironmentPresetId) => THREE.Texture;
  dispose: () => void;
}

function clamp01(x: number): number {
  return Math.max(0, Math.min(1, x));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Synthesize a controlled-HDR equirectangular radiance map tailored for automotive PBR IBL.
 * Radiance peaks are intentionally shaped into broad photographic softboxes / realistic sun scatter
 * (peak ~2.6-3.2 instead of extreme pinpoint spikes) so paint, glass, and alloys show crisp,
 * creamy horizon-wrap reflections without harsh white-out hotspots or excessive gloss.
 */
function buildEquirectangularHdrTexture(
  envId: EnvironmentPresetId,
  width = 256,
  height = 128,
): THREE.DataTexture {
  const data = new Float32Array(width * height * 4);

  const sunDir =
    envId === 'dusk'
      ? new THREE.Vector3(-0.76, 0.18, 0.62).normalize()
      : new THREE.Vector3(-0.54, 0.44, 0.72).normalize();

  for (let y = 0; y < height; y++) {
    // v = 0 at top (+Y zenith), v = 1 at bottom (-Y nadir)
    const v = (y + 0.5) / height;
    const phi = v * Math.PI;
    const sinPhi = Math.sin(phi);
    const dy = Math.cos(phi);

    for (let x = 0; x < width; x++) {
      const u = (x + 0.5) / width;
      const theta = (u - 0.5) * Math.PI * 2;
      const dx = Math.sin(theta) * sinPhi;
      const dz = Math.cos(theta) * sinPhi;

      let r = 0;
      let g = 0;
      let b = 0;

      if (envId === 'studio') {
        // Luxury dark architectural automotive studio cyclorama with soft feathered light panels
        const up = clamp01(dy);
        const down = clamp01(-dy);

        // Subtle dark studio gradient backdrop (no harsh boxes, smooth luminance ramp)
        r = 0.08 + 0.14 * (1 - Math.abs(dy));
        g = 0.095 + 0.155 * (1 - Math.abs(dy));
        b = 0.125 + 0.18 * (1 - Math.abs(dy));

        // Ground bounce attenuation
        const groundAtten = 1 - down * 0.68;
        r *= groundAtten;
        g *= groundAtten;
        b *= groundAtten;

        // Primary wide overhead silk diffuser softbox along vehicle length (Z axis)
        const mainStripX = Math.exp(-Math.pow(dx / 0.28, 2));
        const mainStripZ = smoothstep(0.45, 0.92, dy) * (1 - smoothstep(0.75, 0.98, Math.abs(dz)));
        const mainBox = mainStripX * mainStripZ * 2.1;
        r += mainBox * 0.96;
        g += mainBox * 0.98;
        b += mainBox * 1.03;

        // Dual side shoulder contour light ribbons (produces signature sleek horizontal paint highlight)
        const sideBandY = Math.exp(-Math.pow((dy - 0.26) / 0.11, 2));
        const sideAzimuth = Math.exp(-Math.pow((Math.abs(dx) - 0.88) / 0.34, 2));
        const sideRibbon = sideBandY * sideAzimuth * 1.35;
        r += sideRibbon * 0.86;
        g += sideRibbon * 0.93;
        b += sideRibbon * 1.04;

        // Soft warm-neutral front key fill reflector panel
        const frontDot = Math.max(0, dx * -0.45 + dy * 0.52 + dz * 0.72);
        const frontFill = Math.pow(frontDot, 6) * 0.85;
        r += frontFill * 1.02;
        g += frontFill * 0.98;
        b += frontFill * 0.94;

        // Subtle cool overhead zenith bounce
        r += up * 0.06;
        g += up * 0.08;
        b += up * 0.11;
      } else if (envId === 'dusk') {
        // Golden hour twilight sky with rich indigo zenith, warm apricot horizon, and soft low sun
        if (dy >= 0) {
          const h = Math.pow(clamp01(dy), 0.52);
          // Warm sunset horizon -> slate violet mid-sky -> deep twilight zenith
          const horizonR = 1.18;
          const horizonG = 0.62;
          const horizonB = 0.38;
          const zenithR = 0.11;
          const zenithG = 0.18;
          const zenithB = 0.36;

          r = horizonR + (zenithR - horizonR) * h;
          g = horizonG + (zenithG - horizonG) * h;
          b = horizonB + (zenithB - horizonB) * h;

          // Subtle wispy backlit twilight cloud bands
          const cloud = tileableFbm2D(u * 2, v * 4, 6, 3, 73);
          const cloudMask = smoothstep(0.05, 0.28, dy) * (1 - smoothstep(0.32, 0.72, dy));
          const cAmt = smoothstep(0.46, 0.74, cloud) * cloudMask * 0.38;
          r += cAmt * 1.05;
          g += cAmt * 0.58;
          b += cAmt * 0.38;
        } else {
          // Muted dusk asphalt / terrain ground bounce (non-glare)
          const gT = Math.pow(clamp01(-dy * 2.6), 0.65);
          r = 0.32 * (1 - gT) + 0.09 * gT;
          g = 0.24 * (1 - gT) + 0.08 * gT;
          b = 0.22 * (1 - gT) + 0.10 * gT;
        }

        // Controlled soft low sunset disc + atmospheric Mie halo (capped so reflections stay velvety, never nuclear white)
        const sunDot = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
        const halo = Math.pow(sunDot, 10) * 0.62;
        const core = Math.pow(sunDot, 140) * 1.85;
        r += halo * 1.15 + core * 1.35;
        g += halo * 0.68 + core * 0.92;
        b += halo * 0.34 + core * 0.48;
      } else {
        // Coastal Day: Mediterranean clear sky, soft sunlit cloud deck, sea horizon band & travertine ground bounce
        if (dy >= 0) {
          const h = Math.pow(clamp01(dy), 0.55);
          const horizonR = 0.88;
          const horizonG = 0.94;
          const horizonB = 1.02;
          const zenithR = 0.24;
          const zenithG = 0.48;
          const zenithB = 0.82;

          r = horizonR + (zenithR - horizonR) * h;
          g = horizonG + (zenithG - horizonG) * h;
          b = horizonB + (zenithB - horizonB) * h;

          // Soft sunlit Mediterranean cumulus scatter for rich natural paint reflections
          const cloud = tileableFbm2D(u * 2, v * 3, 6, 3, 19);
          const cloudBand = smoothstep(0.08, 0.25, dy) * (1 - smoothstep(0.45, 0.88, dy));
          const cAmt = smoothstep(0.48, 0.78, cloud) * cloudBand * 0.42;
          r += cAmt * 1.02;
          g += cAmt * 1.0;
          b += cAmt * 0.96;
        } else {
          // Subtle Mediterranean sea strip near horizon fading into warm matte travertine stone bounce
          const seaMask = smoothstep(-0.14, -0.005, dy);
          const groundT = Math.pow(clamp01(-dy * 2.4), 0.65);
          const stoneR = 0.42 * (1 - groundT) + 0.24 * groundT;
          const stoneG = 0.39 * (1 - groundT) + 0.22 * groundT;
          const stoneB = 0.35 * (1 - groundT) + 0.19 * groundT;

          const seaR = 0.16;
          const seaG = 0.32;
          const seaB = 0.46;

          r = stoneR * (1 - seaMask * 0.45) + seaR * (seaMask * 0.45);
          g = stoneG * (1 - seaMask * 0.45) + seaG * (seaMask * 0.45);
          b = stoneB * (1 - seaMask * 0.45) + seaB * (seaMask * 0.45);
        }

        // Soft warm daylight sun scatter (controlled peak so metallic paint catches a clean highlight, never blowout)
        const sunDot = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
        const halo = Math.pow(sunDot, 14) * 0.48;
        const core = Math.pow(sunDot, 160) * 1.95;
        r += halo * 1.05 + core * 1.15;
        g += halo * 0.98 + core * 1.06;
        b += halo * 0.86 + core * 0.92;
      }

      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build prefiltered PMREM HDR environment maps for all 3 environment presets
 * (Coastal Day, Apex Studio, Golden Dusk) using a single PMREMGenerator pass.
 */
export function createM5EnvironmentRig(renderer: THREE.WebGLRenderer): M5EnvironmentRig {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const targets = new Map<EnvironmentPresetId, THREE.WebGLRenderTarget>();
  for (const envId of ['coastal', 'studio', 'dusk'] as const) {
    const equirect = buildEquirectangularHdrTexture(envId, 256, 128);
    const rt = pmrem.fromEquirectangular(equirect);
    equirect.dispose();
    targets.set(envId, rt);
  }

  pmrem.dispose();

  return {
    getEnvironmentTexture(envId: EnvironmentPresetId): THREE.Texture {
      return (targets.get(envId) ?? targets.get('coastal')!).texture;
    },
    dispose(): void {
      for (const rt of targets.values()) {
        rt.dispose();
      }
      targets.clear();
    },
  };
}
