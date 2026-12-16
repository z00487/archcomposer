/**
 * L2 运行时 · 大气环境、天光同步 PMREM、单层防闪烁石材广场与柔和远景山脉
 *
 * 将场景环境构建与光照主题从 `viewport.ts` 拆出，保证：
 *  1. 单层不透明石材地面（`transparent: false, depthWrite: true`）通过着色器径向过渡
 *     自然融入地平线雾色，彻底消除多层薄片叠加与透明排序导致的高视角底座闪烁；
 *  2. 晴日 / 黄昏预设直接由当前天穹实时烘焙 PMREM 环境反射贴图，让实景 GLB 的琉璃、
 *     金属、石材反射与真实天光一致；
 *  3. 接触阴影位于 `groundY + 0.003` 并启用负 `polygonOffset`，严格隔离在 GLB 底座下方。
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type LightingPreset = 'day' | 'sunset' | 'studio';

export interface LightingTheme {
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  fillColor: string;
  fillIntensity: number;
  exposure: number;
  environmentIntensity: number;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  sunColor: string;
  cloudColor: string;
  background: string;
  groundTint: string;
  groundOuterColor: string;
  ridgeNearColor: string;
  ridgeFarColor: string;
  ridgeNearOpacity: number;
  ridgeFarOpacity: number;
  keyDir: [number, number, number];
  fillDir: [number, number, number];
  showRidges: boolean;
}

export const LIGHTING_THEMES: Record<LightingPreset, LightingTheme> = {
  day: {
    hemiSky: '#dfeeff',
    hemiGround: '#a8967e',
    hemiIntensity: 1.48,
    keyColor: '#fff3e0',
    keyIntensity: 3.05,
    fillColor: '#bcd8fb',
    fillIntensity: 0.95,
    exposure: 1.06,
    environmentIntensity: 0.92,
    skyTop: '#5287c4',
    skyMid: '#b5d4ee',
    skyHorizon: '#eee9df',
    sunColor: '#fff6de',
    cloudColor: '#ffffff',
    background: '#eee9df',
    groundTint: '#dfd8cc',
    groundOuterColor: '#d9d3c6',
    ridgeNearColor: '#9fb0ba',
    ridgeFarColor: '#c7d0d4',
    ridgeNearOpacity: 0.44,
    ridgeFarOpacity: 0.3,
    keyDir: [0.85, 1.35, 0.72],
    fillDir: [-0.82, 0.72, -0.62],
    showRidges: true,
  },
  sunset: {
    hemiSky: '#ffdfb8',
    hemiGround: '#7d6452',
    hemiIntensity: 1.28,
    keyColor: '#ffbe73',
    keyIntensity: 3.45,
    fillColor: '#7f9cd4',
    fillIntensity: 1.0,
    exposure: 1.04,
    environmentIntensity: 0.88,
    skyTop: '#2e497a',
    skyMid: '#d9855c',
    skyHorizon: '#efd0b4',
    sunColor: '#ffe4a8',
    cloudColor: '#f9cca0',
    background: '#efd0b4',
    groundTint: '#d8c3ae',
    groundOuterColor: '#ccb6a0',
    ridgeNearColor: '#917673',
    ridgeFarColor: '#bb9b90',
    ridgeNearOpacity: 0.48,
    ridgeFarOpacity: 0.34,
    keyDir: [1.18, 0.56, 0.94],
    fillDir: [-0.88, 0.82, -0.72],
    showRidges: true,
  },
  studio: {
    hemiSky: '#eef3fa',
    hemiGround: '#a9a49c',
    hemiIntensity: 1.2,
    keyColor: '#fffdf9',
    keyIntensity: 2.05,
    fillColor: '#d4e0f0',
    fillIntensity: 0.95,
    exposure: 0.98,
    environmentIntensity: 0.45,
    skyTop: '#cdd5df',
    skyMid: '#e1e5eb',
    skyHorizon: '#eaedf1',
    sunColor: '#ffffff',
    cloudColor: '#f4f6f9',
    background: '#eaedf1',
    groundTint: '#d8d7d3',
    groundOuterColor: '#e2e3e6',
    ridgeNearColor: '#cfd4dc',
    ridgeFarColor: '#e0e3e8',
    ridgeNearOpacity: 0,
    ridgeFarOpacity: 0,
    keyDir: [0.68, 1.55, 0.86],
    fillDir: [-0.92, 0.9, -0.52],
    showRidges: false,
  },
};

export interface SingleLayerGroundUniforms {
  uPlazaCenter: { value: THREE.Vector2 };
  uPlazaRadius: { value: number };
  uOuterColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFadeStart: { value: number };
  uFadeEnd: { value: number };
}

export interface SingleLayerGroundHandle {
  mesh: THREE.Mesh;
  uniforms: SingleLayerGroundUniforms;
  dispose: () => void;
}

export interface HorizonRidgesHandle {
  group: THREE.Group;
  setTheme: (theme: LightingTheme) => void;
  setScale: (scale: number) => void;
  dispose: () => void;
}

export interface ContactShadowHandle {
  mesh: THREE.Mesh;
  dispose: () => void;
}

/** 物理散射感天穹渐变球（瑞利/米氏太阳柔晕 + 多层高空柔云 + 温暖地平线雾带）。 */
export function createSkyDome(
  sunDir: THREE.Vector3,
  theme: LightingTheme = LIGHTING_THEMES.day,
): THREE.Mesh {
  const geo = new THREE.SphereGeometry(140, 36, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(theme.skyTop) },
      uMidColor: { value: new THREE.Color(theme.skyMid) },
      uHorizonColor: { value: new THREE.Color(theme.skyHorizon) },
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(theme.sunColor) },
      uCloudColor: { value: new THREE.Color(theme.cloudColor) },
      uCloudOpacity: { value: theme.showRidges ? 0.24 : 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uCloudColor;
      uniform float uCloudOpacity;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise2(p);
          p *= 2.03;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);

        // 温暖地平线雾带 -> 中空晴蓝 -> 天顶深蓝
        vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.24, h));
        sky = mix(sky, uTopColor, smoothstep(0.20, 0.86, h));

        // 柔和双层卷云/积云，仅在高空层隐约铺展，绝不抢建筑重心
        if (h > 0.04 && uCloudOpacity > 0.001) {
          vec2 uv1 = d.xz / (d.y + 0.26) * 1.3 + vec2(2.1, 0.9);
          vec2 uv2 = d.xz / (d.y + 0.34) * 2.4 + vec2(-1.4, 3.2);
          float c1 = smoothstep(0.50, 0.80, fbm(uv1));
          float c2 = smoothstep(0.56, 0.86, fbm(uv2));
          float cMask = clamp(c1 * 0.75 + c2 * 0.35, 0.0, 1.0);
          cMask *= smoothstep(0.04, 0.22, h) * (1.0 - smoothstep(0.68, 0.96, h));
          sky = mix(sky, uCloudColor, cMask * uCloudOpacity);
        }

        // 米氏太阳柔晕 + 轻太阳盘（克制亮度，配合 Bloom 自然泛暖）
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        sky += uSunColor * (pow(sunAmt, 10.0) * 0.16 + pow(sunAmt, 96.0) * 0.34);

        // 地平线以下平缓压暗，避免底部穿帮反亮
        if (d.y < 0.0) {
          sky = mix(uHorizonColor, uHorizonColor * 0.86, clamp(-d.y * 3.0, 0.0, 1.0));
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.name = '天空穹顶';
  return dome;
}

/** 同步当前光照预设烘焙 PMREM 环境反射贴图（晴日/黄昏走真实天穹，棚拍走柔光室）。 */
export function bakePresetEnvironment(
  renderer: THREE.WebGLRenderer,
  preset: LightingPreset,
  sunDir: THREE.Vector3,
): THREE.WebGLRenderTarget | null {
  const pmrem = new THREE.PMREMGenerator(renderer);
  if (preset === 'studio') {
    const room = new RoomEnvironment();
    try {
      return pmrem.fromScene(room, 0.04);
    } finally {
      room.dispose();
      pmrem.dispose();
    }
  }

  const theme = LIGHTING_THEMES[preset];
  const envScene = new THREE.Scene();
  const dome = createSkyDome(sunDir, theme);
  envScene.add(dome);

  // 温暖地面反弹半球，避免金属与琉璃底面反射过暗
  const bounceGeo = new THREE.CircleGeometry(120, 32);
  const bounceMat = new THREE.MeshBasicMaterial({ color: theme.hemiGround });
  const bounce = new THREE.Mesh(bounceGeo, bounceMat);
  bounce.rotation.x = -Math.PI / 2;
  bounce.position.y = -2;
  envScene.add(bounce);

  try {
    return pmrem.fromScene(envScene, 0.035);
  } finally {
    dome.geometry.dispose();
    (dome.material as THREE.Material).dispose();
    bounceGeo.dispose();
    bounceMat.dispose();
    pmrem.dispose();
  }
}

/** 建筑广场花岗岩石板铺装（512px 错缝板岩纹理 + 柔和凹凸）。 */
function createArchitecturalStoneTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') return { map: null, bumpMap: null };
  const size = 512;
  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');
  if (!ctx) return { map: null, bumpMap: null };

  ctx.fillStyle = '#e2dbd0';
  ctx.fillRect(0, 0, size, size);

  for (let r = 0; r < rows; r += 1) {
    const shift = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c += 1) {
      const h = ((r * 31 + c * 17 + 120) % 13) / 13;
      const shade = Math.round(214 + h * 18);
      ctx.fillStyle = `rgb(${shade}, ${shade - 4}, ${shade - 10})`;
      ctx.fillRect(c * cw + shift + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const n = ((x * 73 + y * 151) % 17) - 8;
      ctx.fillStyle = n > 0 ? 'rgba(255,255,255,0.035)' : 'rgba(95,88,78,0.04)';
      ctx.fillRect(x, y, 4, 4);
    }
  }
  ctx.strokeStyle = 'rgba(130, 122, 110, 0.24)';
  ctx.lineWidth = 1.5;
  for (let r = 0; r <= rows; r += 1) {
    ctx.beginPath();
    ctx.moveTo(0, r * rh);
    ctx.lineTo(size, r * rh);
    ctx.stroke();
    const shift = (r % 2) * (cw * 0.5);
    for (let c = 0; c <= cols + 1; c += 1) {
      const x = c * cw + shift;
      ctx.beginPath();
      ctx.moveTo(x, r * rh);
      ctx.lineTo(x, (r + 1) * rh);
      ctx.stroke();
    }
  }

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');
  let bumpMap: THREE.CanvasTexture | null = null;
  if (bCtx) {
    bCtx.fillStyle = '#929292';
    bCtx.fillRect(0, 0, size, size);
    bCtx.strokeStyle = '#4a4a4a';
    bCtx.lineWidth = 2.5;
    for (let r = 0; r <= rows; r += 1) {
      bCtx.beginPath();
      bCtx.moveTo(0, r * rh);
      bCtx.lineTo(size, r * rh);
      bCtx.stroke();
      const shift = (r % 2) * (cw * 0.5);
      for (let c = 0; c <= cols + 1; c += 1) {
        const x = c * cw + shift;
        bCtx.beginPath();
        bCtx.moveTo(x, r * rh);
        bCtx.lineTo(x, (r + 1) * rh);
        bCtx.stroke();
      }
    }
    bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.colorSpace = THREE.NoColorSpace;
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(36, 36);
    bumpMap.anisotropy = 8;
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(36, 36);
  map.anisotropy = 8;
  return { map, bumpMap };
}

/**
 * 单层实心建筑石材展示台（`transparent: false, depthWrite: true`）。
 *
 * 通过 `onBeforeCompile` 注入世界坐标径向过渡：内圈为清晰建筑石板铺装，
 * 外圈平缓过渡为暖调大地砂岩色并自然溶入地平线雾色，彻底告别多层薄片共面闪烁。
 */
export function createSingleLayerGround(groundY: number): SingleLayerGroundHandle {
  const theme = LIGHTING_THEMES.day;
  const tex = createArchitecturalStoneTextures();
  const uniforms: SingleLayerGroundUniforms = {
    uPlazaCenter: { value: new THREE.Vector2(0, 0) },
    uPlazaRadius: { value: 16 },
    uOuterColor: { value: new THREE.Color(theme.groundOuterColor) },
    uFogColor: { value: new THREE.Color(theme.background) },
    uFadeStart: { value: 70 },
    uFadeEnd: { value: 210 },
  };

  const matParams: THREE.MeshStandardMaterialParameters = {
    color: theme.groundTint,
    roughness: 0.9,
    metalness: 0.02,
    transparent: false,
    depthWrite: true,
  };
  if (tex.map) matParams.map = tex.map;
  if (tex.bumpMap) {
    matParams.bumpMap = tex.bumpMap;
    matParams.bumpScale = 0.025;
  }

  const mat = new THREE.MeshStandardMaterial(matParams);
  mat.customProgramCacheKey = () => 'archcomposer-single-ground-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPlazaCenter = uniforms.uPlazaCenter;
    shader.uniforms.uPlazaRadius = uniforms.uPlazaRadius;
    shader.uniforms.uOuterColor = uniforms.uOuterColor;
    shader.uniforms.uFogColor = uniforms.uFogColor;
    shader.uniforms.uFadeStart = uniforms.uFadeStart;
    shader.uniforms.uFadeEnd = uniforms.uFadeEnd;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGroundWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vGroundWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec2 uPlazaCenter;
        uniform float uPlazaRadius;
        uniform vec3 uOuterColor;
        uniform vec3 uFogColor;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        varying vec3 vGroundWorldPos;`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float gDist = length(vGroundWorldPos.xz - uPlazaCenter);
        float outerMix = smoothstep(uPlazaRadius * 0.78, uPlazaRadius * 1.38, gDist);
        // 精致石材外缘隐约细环，增强建筑展台边界层次
        float curbRing = exp(-pow((gDist - uPlazaRadius) / max(uPlazaRadius * 0.035, 0.35), 2.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.92, curbRing * 0.45);
        diffuseColor.rgb = mix(diffuseColor.rgb, uOuterColor, outerMix * 0.82);`,
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
        float horizonFade = smoothstep(uFadeStart, uFadeEnd, length(vGroundWorldPos.xz - uPlazaCenter));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, horizonFade);`,
      );
  };

  const geo = new THREE.CircleGeometry(280, 72);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = groundY;
  mesh.receiveShadow = true;
  mesh.name = '场景地面';

  return {
    mesh,
    uniforms,
    dispose: () => {
      geo.dispose();
      tex.map?.dispose();
      tex.bumpMap?.dispose();
      mat.dispose();
    },
  };
}

/** 构造一层 360° 柔和远景山脉轮廓几何（带高度归一化 UV，用于底部大气溶入）。 */
function createRidgeRingGeometry(
  radius: number,
  baseY: number,
  minH: number,
  maxH: number,
  seed: number,
): THREE.BufferGeometry {
  const segs = 120;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const wave =
      0.5 +
      0.26 * Math.sin(a * 3 + seed) +
      0.14 * Math.sin(a * 7 + seed * 1.9) +
      0.07 * Math.cos(a * 11 + seed * 0.6) +
      0.03 * Math.sin(a * 19 + seed * 2.3);
    const h = minH + Math.max(0, Math.min(1, wave)) * (maxH - minH);
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    positions.push(x, baseY, z, x, baseY + h, z);
    uvs.push(i / segs, 0, i / segs, 1);
  }

  for (let i = 0; i < segs; i += 1) {
    const b0 = i * 2;
    const t0 = i * 2 + 1;
    const b1 = (i + 1) * 2;
    const t1 = (i + 1) * 2 + 1;
    indices.push(b0, t0, b1, t0, t1, b1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  return g;
}

function createRidgeMaterial(color: string, fogColor: string, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uRidgeColor: { value: new THREE.Color(color) },
      uFogColor: { value: new THREE.Color(fogColor) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying float vHeight;
      void main() {
        vHeight = uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uRidgeColor;
      uniform vec3 uFogColor;
      uniform float uOpacity;
      varying float vHeight;
      void main() {
        // 山脚自然溶入地平线雾色，消除生硬切割线
        vec3 col = mix(uFogColor, uRidgeColor, smoothstep(0.0, 0.72, vHeight));
        float alpha = uOpacity * smoothstep(0.0, 0.28, vHeight);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
}

/** 两层大气透视柔和远山轮廓（无玩具感几何树，棚拍模式自动隐藏）。 */
export function createHorizonRidges(groundY: number): HorizonRidgesHandle {
  const theme = LIGHTING_THEMES.day;
  const group = new THREE.Group();
  group.name = '远景山脉轮廓';

  const nearGeo = createRidgeRingGeometry(128, groundY - 0.5, 3.2, 10.5, 1.3);
  const farGeo = createRidgeRingGeometry(182, groundY - 0.8, 6.5, 18.5, 3.9);
  const nearMat = createRidgeMaterial(theme.ridgeNearColor, theme.background, theme.ridgeNearOpacity);
  const farMat = createRidgeMaterial(theme.ridgeFarColor, theme.background, theme.ridgeFarOpacity);

  const nearMesh = new THREE.Mesh(nearGeo, nearMat);
  const farMesh = new THREE.Mesh(farGeo, farMat);
  nearMesh.renderOrder = -2;
  farMesh.renderOrder = -3;
  group.add(nearMesh, farMesh);

  return {
    group,
    setTheme(next: LightingTheme): void {
      group.visible = next.showRidges;
      nearMat.uniforms.uRidgeColor.value.set(next.ridgeNearColor);
      nearMat.uniforms.uFogColor.value.set(next.background);
      nearMat.uniforms.uOpacity.value = next.ridgeNearOpacity;
      farMat.uniforms.uRidgeColor.value.set(next.ridgeFarColor);
      farMat.uniforms.uFogColor.value.set(next.background);
      farMat.uniforms.uOpacity.value = next.ridgeFarOpacity;
    },
    setScale(scale: number): void {
      const clamped = Math.max(1, scale);
      group.scale.set(clamped, Math.min(1.6, clamped), clamped);
    },
    dispose(): void {
      nearGeo.dispose();
      farGeo.dispose();
      nearMat.dispose();
      farMat.dispose();
    },
  };
}

/** 建筑底缘柔和接触阴影（位于 `groundY + 0.003` 且开启负 `polygonOffset`，绝不穿透 GLB 底座）。 */
export function createContactShadow(groundY: number): ContactShadowHandle {
  let tex: THREE.CanvasTexture | null = null;
  if (typeof document !== 'undefined') {
    const size = 128;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const r = size / 2;
      const grad = ctx.createRadialGradient(r, r, r * 0.08, r, r, r);
      grad.addColorStop(0, 'rgba(255,255,255,0.88)');
      grad.addColorStop(0.52, 'rgba(255,255,255,0.48)');
      grad.addColorStop(0.84, 'rgba(255,255,255,0.12)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, size, size);
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
    }
  }

  const matParams: THREE.MeshBasicMaterialParameters = {
    color: '#1b1712',
    transparent: true,
    opacity: tex ? 0.34 : 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  };
  if (tex) matParams.map = tex;

  const geo = new THREE.PlaneGeometry(1, 1);
  const mat = new THREE.MeshBasicMaterial(matParams);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = groundY + 0.003;
  mesh.renderOrder = 1;
  mesh.visible = Boolean(tex);
  mesh.name = '接触阴影';

  return {
    mesh,
    dispose(): void {
      geo.dispose();
      tex?.dispose();
      mat.dispose();
    },
  };
}
