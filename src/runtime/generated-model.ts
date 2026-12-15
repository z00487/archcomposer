/**
 * 运行时：把生成器的纯几何描述翻译成 THREE 对象
 *
 * 规范 §8.4 约束 2 要求生成器「不依赖渲染」——所以领域层只产出数据，
 * 由本文件（L2 运行时层）负责建 mesh。这一分工也顺便满足了任务二 §8.3
 * 给测试同学的需求：几何可以在 Node 下被断言，不需要 WebGL。
 *
 * ── 三条纪律 ──────────────────────────────────────────────────────────
 *
 * 1. **形状的朝向算在领域层**（`rotX`、`plate` 的顶点），这里只做「原样施加」。
 *    若这里替某个形状推一次朝向，就会出现「测试断言的是平的、画面却是斜的」。
 * 2. **材质键 → 材质**的映射只有这一处（`createMaterials()`），便于统一调色。
 * 3. **每种形状只在这里实现一次**。两个形制（厅堂 / 楼阁）共用它；领域层新增
 *    形状时必须同步在这里补一个分支——`ShapeSpec` 的 switch 是穷尽的，
 *    漏了会直接编译报错，不会拖到运行时。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PrimitiveShapeSpec } from '../domain/model/component-spec.ts';
import type { GeneratedComponent, MaterialKey } from '../domain/model/generate-hall.ts';

/** 生成器几何文件的顶层结构 */
export interface GeometryFile {
  schemaVersion: number;
  prefix: string;
  unit: string;
  /** 产出它的生成器参数（不同形制的字段不同，故为开放记录） */
  params?: Record<string, unknown>;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  components: GeneratedComponent[];
}

/**
 * 材质键 → 实际材质的映射（集中在一处，便于调色）。
 *
 * **`metalness` 一律为 0**：程序生成的建筑靠几盏灯与半球光就够看，金属度一上去
 * 颜色就只来自环境反射（场景装了 IBL，见 `viewport.ts`），反而失去木石瓦的质感。
 * 「金」的宝顶用高亮暖色 + 低粗糙度表示，不做真金属——它与建筑其余部分在同一套
 * 光照下才协调。
 */
function makeProceduralTexture(
  size: number,
  repeatX: number,
  repeatY: number,
  isColor: boolean,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  return tex;
}

function makeMaterial(
  options: Omit<THREE.MeshStandardMaterialParameters, 'map' | 'bumpMap' | 'roughnessMap'> & {
    map?: THREE.Texture | null;
    bumpMap?: THREE.Texture | null;
    roughnessMap?: THREE.Texture | null;
  },
): THREE.MeshStandardMaterial {
  const { map, bumpMap, roughnessMap, ...rest } = options;
  const params: THREE.MeshStandardMaterialParameters = { ...rest };
  if (map) params.map = map;
  if (bumpMap) params.bumpMap = bumpMap;
  if (roughnessMap) params.roughnessMap = roughnessMap;
  return new THREE.MeshStandardMaterial(params);
}

function woodTextures(baseHex: string, grainHex: string, repeatX = 1, repeatY = 2): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(256, repeatX, repeatY, true, (ctx, s) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 4) {
      const n = Math.sin(x * 0.14) * 0.5 + 0.5;
      ctx.fillStyle = grainHex;
      ctx.globalAlpha = 0.06 + n * 0.11;
      ctx.fillRect(x, 0, 2 + (x % 3), s);
    }
    ctx.strokeStyle = grainHex;
    for (let i = 0; i < 18; i += 1) {
      const bx = (i + 0.5) * (s / 18);
      ctx.globalAlpha = 0.12 + (i % 3) * 0.05;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let y = 0; y <= s; y += 16) {
        const wave = Math.sin(y * 0.04 + i * 1.3) * 3;
        if (y === 0) ctx.moveTo(bx + wave, y);
        else ctx.lineTo(bx + wave, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

  const bumpMap = makeProceduralTexture(256, repeatX, repeatY, false, (ctx, s) => {
    ctx.fillStyle = '#888888';
    ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 5) {
      ctx.fillStyle = x % 10 === 0 ? '#747474' : '#969696';
      ctx.fillRect(x, 0, 2, s);
    }
  });

  return { map, bumpMap };
}

function glazedTileTextures(
  bodyHex: string,
  highlightHex: string,
  grooveHex: string,
  glazed = true,
): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
  roughnessMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(512, 4, 3, true, (ctx, s) => {
    ctx.fillStyle = bodyHex;
    ctx.fillRect(0, 0, s, s);
    const cols = 12;
    const cw = s / cols;
    for (let i = 0; i < cols; i += 1) {
      const x = i * cw;
      const grad = ctx.createLinearGradient(x, 0, x + cw, 0);
      grad.addColorStop(0, grooveHex);
      grad.addColorStop(0.14, bodyHex);
      grad.addColorStop(0.46, highlightHex);
      grad.addColorStop(0.56, highlightHex);
      grad.addColorStop(0.86, bodyHex);
      grad.addColorStop(1, grooveHex);
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, cw, s);
    }
    // 叠瓦横向阴影节律（瓦垄重叠台阶）
    const rows = 10;
    const rh = s / rows;
    for (let r = 0; r < rows; r += 1) {
      const y = r * rh;
      const rGrad = ctx.createLinearGradient(0, y, 0, y + rh);
      rGrad.addColorStop(0, 'rgba(0,0,0,0.28)');
      rGrad.addColorStop(0.16, 'rgba(0,0,0,0)');
      rGrad.addColorStop(0.84, glazed ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.03)');
      rGrad.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = rGrad;
      ctx.fillRect(0, y, s, rh);
    }
    // 底缘檐口瓦当与滴水饰带
    const dripY = s - rh * 0.55;
    for (let i = 0; i < cols; i += 1) {
      const cx = (i + 0.5) * cw;
      ctx.fillStyle = highlightHex;
      ctx.beginPath();
      ctx.arc(cx, dripY + rh * 0.16, cw * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = grooveHex;
      ctx.lineWidth = 2;
      ctx.stroke();
      // 滴水三角牙
      ctx.fillStyle = bodyHex;
      ctx.beginPath();
      ctx.moveTo(cx - cw * 0.24, dripY + rh * 0.28);
      ctx.lineTo(cx, s - 2);
      ctx.lineTo(cx + cw * 0.24, dripY + rh * 0.28);
      ctx.closePath();
      ctx.fill();
    }
  });

  const bumpMap = makeProceduralTexture(512, 4, 3, false, (ctx, s) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, s, s);
    const cols = 12;
    const cw = s / cols;
    for (let i = 0; i < cols; i += 1) {
      const x = i * cw;
      const grad = ctx.createLinearGradient(x, 0, x + cw, 0);
      grad.addColorStop(0, '#1e1e1e');
      grad.addColorStop(0.5, '#f2f2f2');
      grad.addColorStop(1, '#1e1e1e');
      ctx.fillStyle = grad;
      ctx.fillRect(x, 0, cw, s);
    }
    const rows = 10;
    const rh = s / rows;
    ctx.strokeStyle = '#282828';
    ctx.lineWidth = 3;
    for (let r = 0; r < rows; r += 1) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(s, r * rh);
      ctx.stroke();
    }
  });

  const roughnessMap = glazed
    ? makeProceduralTexture(512, 4, 3, false, (ctx, s) => {
        ctx.fillStyle = '#6c6c6c';
        ctx.fillRect(0, 0, s, s);
        const cols = 12;
        const cw = s / cols;
        for (let i = 0; i < cols; i += 1) {
          const x = i * cw;
          const grad = ctx.createLinearGradient(x, 0, x + cw, 0);
          grad.addColorStop(0, '#bdbdbd');
          grad.addColorStop(0.5, '#343434');
          grad.addColorStop(1, '#bdbdbd');
          ctx.fillStyle = grad;
          ctx.fillRect(x, 0, cw, s);
        }
      })
    : null;

  return { map, bumpMap, roughnessMap };
}

function speckledStoneTextures(baseHex: string, repeat = 3): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(256, repeat, repeat, true, (ctx, s) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        const h = (x * 41 + y * 97 + (x ^ y) * 13) % 23;
        ctx.fillStyle = h < 8 ? 'rgba(255,252,245,0.09)' : h > 16 ? 'rgba(42,36,30,0.09)' : 'rgba(90,82,72,0.03)';
        ctx.fillRect(x, y, 3, 3);
      }
    }
    ctx.strokeStyle = 'rgba(85,78,68,0.16)';
    ctx.lineWidth = 1;
    for (let y = 0; y < s; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
  });

  const bumpMap = makeProceduralTexture(256, repeat, repeat, false, (ctx, s) => {
    ctx.fillStyle = '#828282';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) {
      for (let x = 0; x < s; x += 4) {
        const h = (x * 41 + y * 97) % 19;
        ctx.fillStyle = h < 7 ? '#969696' : '#6c6c6c';
        ctx.fillRect(x, y, 3, 3);
      }
    }
  });

  return { map, bumpMap };
}

function marbleTextures(baseHex: string, veinHex: string): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(256, 2, 2, true, (ctx, s) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = veinHex;
    for (let i = 0; i < 10; i += 1) {
      ctx.globalAlpha = 0.16 + (i % 3) * 0.05;
      ctx.lineWidth = 1 + (i % 2) * 0.8;
      ctx.beginPath();
      const y0 = 16 + i * 24;
      ctx.moveTo(0, y0);
      ctx.bezierCurveTo(s * 0.3, y0 - 14, s * 0.72, y0 + 16, s, y0 + 4);
      ctx.stroke();
    }
    ctx.globalAlpha = 0.18;
    ctx.strokeStyle = '#9a9082';
    ctx.lineWidth = 1;
    for (let y = 0; y < s; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  });

  const bumpMap = makeProceduralTexture(256, 2, 2, false, (ctx, s) => {
    ctx.fillStyle = '#888888';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#525252';
    ctx.lineWidth = 2;
    for (let y = 0; y < s; y += 64) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y);
      ctx.stroke();
    }
  });

  return { map, bumpMap };
}

function ashlarTextures(baseHex: string, mortarHex: string, cols = 4, rows = 6): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(256, 3, 2, true, (ctx, s) => {
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, s, s);
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r += 1) {
      const shift = (r % 2) * (cw * 0.5);
      for (let c = -1; c <= cols; c += 1) {
        const hash = ((r * 17 + c * 31 + 100) % 11) / 11;
        ctx.fillStyle = hash > 0.5
          ? `rgba(255,250,240,${(hash - 0.5) * 0.16})`
          : `rgba(72,62,48,${(0.5 - hash) * 0.16})`;
        ctx.fillRect(c * cw + shift + 1, r * rh + 1, cw - 2, rh - 2);
      }
    }
    ctx.strokeStyle = mortarHex;
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = 1.5;
    for (let r = 0; r <= rows; r += 1) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(s, r * rh);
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
    ctx.globalAlpha = 1;
  });

  const bumpMap = makeProceduralTexture(256, 3, 2, false, (ctx, s) => {
    ctx.fillStyle = '#929292';
    ctx.fillRect(0, 0, s, s);
    const rh = s / rows;
    const cw = s / cols;
    ctx.strokeStyle = '#383838';
    ctx.lineWidth = 2;
    for (let r = 0; r <= rows; r += 1) {
      ctx.beginPath();
      ctx.moveTo(0, r * rh);
      ctx.lineTo(s, r * rh);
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
  });

  return { map, bumpMap };
}

function bronzePatinaTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(256, 4, 2, true, (ctx, s) => {
    ctx.fillStyle = '#476359';
    ctx.fillRect(0, 0, s, s);
    const seams = 12;
    const sw = s / seams;
    for (let i = 0; i < seams; i += 1) {
      const x = i * sw;
      const g = ctx.createLinearGradient(x, 0, x + sw, 0);
      g.addColorStop(0, '#2e443c');
      g.addColorStop(0.15, '#597a6e');
      g.addColorStop(0.55, '#476359');
      g.addColorStop(0.9, '#395249');
      g.addColorStop(1, '#263932');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, sw, s);
    }
  });
  const bumpMap = makeProceduralTexture(256, 4, 2, false, (ctx, s) => {
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, s, s);
    const seams = 12;
    const sw = s / seams;
    ctx.fillStyle = '#dedede';
    for (let i = 0; i < seams; i += 1) {
      ctx.fillRect(i * sw, 0, 3, s);
    }
  });
  return { map, bumpMap };
}

function stainedGlassTexture(): THREE.CanvasTexture | null {
  return makeProceduralTexture(512, 1, 1, true, (ctx, s) => {
    const cx = s / 2;
    const cy = s / 2;
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, cx);
    bg.addColorStop(0, '#ffe082');
    bg.addColorStop(0.26, '#c83447');
    bg.addColorStop(0.58, '#2659ab');
    bg.addColorStop(1, '#163554');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, s, s);

    const colors = ['#f5bd42', '#bd2f43', '#2a68bd', '#2a8f6f', '#7a3eb1'];
    for (let i = 0; i < 16; i += 1) {
      const a0 = (i / 16) * Math.PI * 2;
      const a1 = ((i + 1) / 16) * Math.PI * 2;
      ctx.fillStyle = colors[i % colors.length];
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, cx * 0.94, a0, a1);
      ctx.closePath();
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#1d1b24';
    ctx.lineWidth = 4;
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * cx, cy + Math.sin(a) * cy);
      ctx.stroke();
    }
    for (const r of [0.2, 0.42, 0.66, 0.88]) {
      ctx.beginPath();
      ctx.arc(cx, cy, cx * r, 0, Math.PI * 2);
      ctx.stroke();
    }
  });
}

/** 宫廷和玺彩画纹理（青绿/石青底 + 沥粉贴金箍头枋心框与龙草卷纹） */
function paintedArchitraveTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(512, 3, 1, true, (ctx, s) => {
    // 顶部与底部金线朱红边
    ctx.fillStyle = '#8b1f18';
    ctx.fillRect(0, 0, s, s);
    // 枋心石青带
    ctx.fillStyle = '#183d78';
    ctx.fillRect(0, s * 0.1, s, s * 0.8);
    // 左右藻头青绿锦地
    ctx.fillStyle = '#1b5f52';
    ctx.fillRect(0, s * 0.16, s * 0.24, s * 0.68);
    ctx.fillRect(s * 0.76, s * 0.16, s * 0.24, s * 0.68);
    // 沥粉贴金框线
    ctx.strokeStyle = '#ebc04c';
    ctx.lineWidth = 6;
    ctx.strokeRect(s * 0.02, s * 0.12, s * 0.96, s * 0.76);
    ctx.lineWidth = 4;
    ctx.strokeRect(s * 0.24, s * 0.18, s * 0.52, s * 0.64);
    // 枋心金色菱格与祥云折纹
    ctx.strokeStyle = '#f4d36a';
    ctx.lineWidth = 5;
    for (let k = 0; k < 4; k += 1) {
      const cx = s * (0.31 + k * 0.125);
      const cy = s * 0.5;
      ctx.beginPath();
      ctx.moveTo(cx - 26, cy);
      ctx.lineTo(cx, cy - 52);
      ctx.lineTo(cx + 26, cy);
      ctx.lineTo(cx, cy + 52);
      ctx.closePath();
      ctx.stroke();
      ctx.fillStyle = '#e5b53c';
      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    // 藻头青绿底上的金色连珠箍头
    for (const bx of [s * 0.08, s * 0.16, s * 0.84, s * 0.92]) {
      ctx.fillStyle = '#ebb93f';
      ctx.fillRect(bx - 6, s * 0.16, 12, s * 0.68);
    }
  });
  const bumpMap = makeProceduralTexture(512, 3, 1, false, (ctx, s) => {
    ctx.fillStyle = '#787878';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#e6e6e6';
    ctx.lineWidth = 6;
    ctx.strokeRect(s * 0.02, s * 0.12, s * 0.96, s * 0.76);
    ctx.strokeRect(s * 0.24, s * 0.18, s * 0.52, s * 0.64);
    for (let k = 0; k < 4; k += 1) {
      const cx = s * (0.31 + k * 0.125);
      ctx.beginPath();
      ctx.moveTo(cx - 26, s * 0.5);
      ctx.lineTo(cx, s * 0.5 - 52);
      ctx.lineTo(cx + 26, s * 0.5);
      ctx.lineTo(cx, s * 0.5 + 52);
      ctx.closePath();
      ctx.stroke();
    }
  });
  return { map, bumpMap };
}

/** 汉白玉浮雕云纹与螭龙须弥座束腰石雕纹理 */
function carvedMarbleTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  const map = makeProceduralTexture(512, 3, 1, true, (ctx, s) => {
    ctx.fillStyle = '#ebe5d8';
    ctx.fillRect(0, 0, s, s);
    // 细腻石纹底色
    ctx.strokeStyle = 'rgba(176,166,148,0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i += 1) {
      const y = (i + 0.5) * (s / 8);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(s * 0.3, y - 12, s * 0.7, y + 12, s, y);
      ctx.stroke();
    }
    // 三分格浮雕框 + 云水卷纹
    const panels = 3;
    const pw = s / panels;
    for (let p = 0; p < panels; p += 1) {
      const x0 = p * pw;
      ctx.strokeStyle = '#b9ad99';
      ctx.lineWidth = 6;
      ctx.strokeRect(x0 + 14, 24, pw - 28, s - 48);
      ctx.strokeStyle = '#cfc4b1';
      ctx.lineWidth = 4;
      const cx = x0 + pw / 2;
      const cy = s / 2;
      for (const r of [24, 48, 72]) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(cx - pw * 0.24, cy, 26, 0, Math.PI * 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + pw * 0.24, cy, 26, Math.PI * 0.5, Math.PI * 2);
      ctx.stroke();
    }
  });
  const bumpMap = makeProceduralTexture(512, 3, 1, false, (ctx, s) => {
    ctx.fillStyle = '#707070';
    ctx.fillRect(0, 0, s, s);
    const panels = 3;
    const pw = s / panels;
    for (let p = 0; p < panels; p += 1) {
      const x0 = p * pw;
      ctx.fillStyle = '#909090';
      ctx.fillRect(x0 + 20, 30, pw - 40, s - 60);
      ctx.strokeStyle = '#ebebeb';
      ctx.lineWidth = 8;
      ctx.strokeRect(x0 + 14, 24, pw - 28, s - 48);
      const cx = x0 + pw / 2;
      const cy = s / 2;
      ctx.lineWidth = 6;
      for (const r of [24, 48, 72]) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  });
  return { map, bumpMap };
}

/** 宫廷朱红大漆高光柱身纹理 */
function vermilionLacquerTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  return woodTextures('#a5241c', '#6e130e', 1, 2);
}

export function createMaterials(): Record<MaterialKey, THREE.MeshStandardMaterial> {
  const tileMain = glazedTileTextures('#364659', '#4c5f75', '#1d2632', false);
  const tileDark = glazedTileTextures('#232d3b', '#334052', '#121821', false);
  const tileGlazedGold = glazedTileTextures('#c68416', '#f2c456', '#744708', true);
  const tileGlazedBlue = glazedTileTextures('#153d82', '#356fcb', '#091d42', true);

  const stoneTex = speckledStoneTextures('#c4bcad', 3);
  const wallTex = speckledStoneTextures('#e6dfd0', 3);
  const woodTex = woodTextures('#b56f36', '#693616', 1, 2);
  const woodDarkTex = woodTextures('#522c16', '#2b1307', 1, 2);
  const lacquerTex = woodTextures('#8f221b', '#54100b', 1, 2);
  const vermilionTex = vermilionLacquerTextures();
  const paintedTex = paintedArchitraveTextures();
  const carvedMarbleTex = carvedMarbleTextures();
  const marbleTex = marbleTextures('#e3ddd0', '#bab09e');
  const travertineTex = ashlarTextures('#cbb89b', '#9d896c', 4, 6);
  const graniteTex = speckledStoneTextures('#857c74', 2);
  const limestoneTex = ashlarTextures('#c8bca7', '#998e7b', 6, 8);
  const stainedTex = stainedGlassTexture();
  const bronzeTex = bronzePatinaTextures();

  return {
    stone: makeMaterial({
      color: stoneTex.map ? '#ffffff' : '#c4bcad',
      map: stoneTex.map,
      bumpMap: stoneTex.bumpMap,
      bumpScale: 0.022,
      roughness: 0.88,
    }),
    wood: makeMaterial({
      color: woodTex.map ? '#ffffff' : '#b56f36',
      map: woodTex.map,
      bumpMap: woodTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.64,
    }),
    woodDark: makeMaterial({
      color: woodDarkTex.map ? '#ffffff' : '#522c16',
      map: woodDarkTex.map,
      bumpMap: woodDarkTex.bumpMap,
      bumpScale: 0.016,
      roughness: 0.6,
    }),
    roofTile: makeMaterial({
      color: tileMain.map ? '#ffffff' : '#364659',
      map: tileMain.map,
      bumpMap: tileMain.bumpMap,
      bumpScale: 0.04,
      roughness: 0.72,
    }),
    wall: makeMaterial({
      color: wallTex.map ? '#ffffff' : '#e6dfd0',
      map: wallTex.map,
      bumpMap: wallTex.bumpMap,
      bumpScale: 0.014,
      roughness: 0.86,
    }),
    ridge: makeMaterial({ color: '#2b3544', roughness: 0.66 }),
    tileDark: makeMaterial({
      color: tileDark.map ? '#ffffff' : '#232d3b',
      map: tileDark.map,
      bumpMap: tileDark.bumpMap,
      bumpScale: 0.032,
      roughness: 0.74,
    }),
    lacquer: makeMaterial({
      color: lacquerTex.map ? '#ffffff' : '#8f221b',
      map: lacquerTex.map,
      bumpMap: lacquerTex.bumpMap,
      bumpScale: 0.012,
      roughness: 0.42,
    }),
    gold: makeMaterial({ color: '#dda92c', metalness: 0.68, roughness: 0.24 }),
    glazedGold: makeMaterial({
      color: tileGlazedGold.map ? '#ffffff' : '#c68416',
      map: tileGlazedGold.map,
      bumpMap: tileGlazedGold.bumpMap,
      roughnessMap: tileGlazedGold.roughnessMap,
      bumpScale: 0.055,
      roughness: 0.42,
      metalness: 0.16,
    }),
    glazedBlue: makeMaterial({
      color: tileGlazedBlue.map ? '#ffffff' : '#153d82',
      map: tileGlazedBlue.map,
      bumpMap: tileGlazedBlue.bumpMap,
      roughnessMap: tileGlazedBlue.roughnessMap,
      bumpScale: 0.055,
      roughness: 0.4,
      metalness: 0.16,
    }),
    marble: makeMaterial({
      color: marbleTex.map ? '#ffffff' : '#e3ddd0',
      map: marbleTex.map,
      bumpMap: marbleTex.bumpMap,
      bumpScale: 0.018,
      roughness: 0.54,
    }),
    travertine: makeMaterial({
      color: travertineTex.map ? '#ffffff' : '#cbb89b',
      map: travertineTex.map,
      bumpMap: travertineTex.bumpMap,
      bumpScale: 0.032,
      roughness: 0.84,
    }),
    granite: makeMaterial({
      color: graniteTex.map ? '#ffffff' : '#857c74',
      map: graniteTex.map,
      bumpMap: graniteTex.bumpMap,
      bumpScale: 0.02,
      roughness: 0.58,
      metalness: 0.06,
    }),
    limestone: makeMaterial({
      color: limestoneTex.map ? '#ffffff' : '#c8bca7',
      map: limestoneTex.map,
      bumpMap: limestoneTex.bumpMap,
      bumpScale: 0.028,
      roughness: 0.84,
    }),
    stainedGlass: makeMaterial({
      color: stainedTex ? '#ffffff' : '#3a5c9e',
      map: stainedTex,
      roughness: 0.2,
      metalness: 0.1,
      emissive: new THREE.Color('#4b3563'),
      emissiveIntensity: 0.45,
    }),
    bronze: makeMaterial({
      color: bronzeTex.map ? '#ffffff' : '#476359',
      map: bronzeTex.map,
      bumpMap: bronzeTex.bumpMap,
      bumpScale: 0.04,
      roughness: 0.38,
      metalness: 0.58,
    }),
    paintedArchitrave: makeMaterial({
      color: paintedTex.map ? '#ffffff' : '#1b506b',
      map: paintedTex.map,
      bumpMap: paintedTex.bumpMap,
      bumpScale: 0.024,
      roughness: 0.48,
      metalness: 0.14,
    }),
    carvedMarble: makeMaterial({
      color: carvedMarbleTex.map ? '#ffffff' : '#ebe5d8',
      map: carvedMarbleTex.map,
      bumpMap: carvedMarbleTex.bumpMap,
      bumpScale: 0.036,
      roughness: 0.52,
    }),
    vermilionLacquer: makeMaterial({
      color: vermilionTex.map ? '#ffffff' : '#a5241c',
      map: vermilionTex.map,
      bumpMap: vermilionTex.bumpMap,
      bumpScale: 0.01,
      roughness: 0.28,
      metalness: 0.06,
    }),
  };
}

/**
 * 依基本 ShapeSpec 建 geometry（不含 composite）。
 */
function buildPrimitiveGeometry(shape: PrimitiveShapeSpec): THREE.BufferGeometry {
  switch (shape.form) {
    case 'box':
      return new THREE.BoxGeometry(shape.size[0], shape.size[1], shape.size[2]);
    case 'cylinder': {
      const g = new THREE.CylinderGeometry(
        shape.radius,
        shape.radius,
        shape.height,
        shape.radialSegments,
      );
      if (shape.axis === 'x') g.rotateZ(-Math.PI / 2);
      else if (shape.axis === 'z') g.rotateX(Math.PI / 2);
      return g;
    }
    case 'frustum': {
      const g = new THREE.CylinderGeometry(
        shape.radiusTop,
        shape.radiusBottom,
        shape.height,
        shape.radialSegments,
      );
      if (shape.axis === 'x') g.rotateZ(-Math.PI / 2);
      else if (shape.axis === 'z') g.rotateX(Math.PI / 2);
      return g;
    }
    case 'dome':
      return buildDomeGeometry(
        shape.radius,
        shape.height,
        shape.radialSegments,
        shape.heightSegments,
        shape.openTopRatio ?? 0,
        shape.curvePower ?? 1,
      );
    case 'torus': {
      const g = new THREE.TorusGeometry(
        shape.radius,
        shape.tube,
        shape.radialSegments,
        shape.tubularSegments,
      );
      // TorusGeometry 默认绕 Z 轴环形展开
      if (shape.axis === 'y') g.rotateX(Math.PI / 2);
      else if (shape.axis === 'x') g.rotateY(Math.PI / 2);
      return g;
    }
    case 'prism': {
      // 悬山山墙：底面沿 Z 展开、高沿 Y、厚度沿 X 的三角柱
      const hb = shape.base / 2;
      const hh = shape.height / 2;
      const ht = shape.thickness / 2;
      const v = [
        -ht, -hh, -hb,  -ht, -hh, hb,  -ht, hh, 0, // 西面
         ht, -hh, -hb,   ht, -hh, hb,   ht, hh, 0, // 东面
      ];
      const idx = [
        0, 1, 2,      // 西面
        3, 5, 4,      // 东面
        0, 2, 5, 0, 5, 3, // 斜面（山面斜边）
        1, 4, 5, 1, 5, 2, // 下沿
        0, 3, 4, 0, 4, 1, // 底面
      ];
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      g.setIndex(idx);
      const sharp = g.toNonIndexed();
      sharp.computeVertexNormals();
      assignPlanarUv(sharp, 'x');
      g.dispose();
      return sharp;
    }
    case 'sphere':
      return new THREE.SphereGeometry(shape.radius, shape.widthSegments, shape.heightSegments);
    case 'plate':
      return buildPlateGeometry(shape.polygon, shape.thickness, shape.thicknessAxis ?? 'y');
  }
}

/** 构造闭壳车削穹顶 / 中式攒尖凹曲线屋面（y ∈ [-height/2, +height/2]）。 */
function buildDomeGeometry(
  radius: number,
  height: number,
  radialSegments: number,
  heightSegments: number,
  openTopRatio: number,
  curvePower: number,
): THREE.BufferGeometry {
  const segs = Math.max(heightSegments, 4);
  const clampedOpen = Math.max(0, Math.min(openTopRatio, 0.45));
  const halfH = height / 2;
  const pts: THREE.Vector2[] = [];

  if (Math.abs(curvePower - 1) < 1e-3) {
    // 罗马半球/椭球穹顶：θ ∈ [0, θ_max]
    const thetaMax = Math.acos(clampedOpen);
    const sinMax = Math.max(Math.sin(thetaMax), 1e-3);
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      const theta = t * thetaMax;
      const r = radius * Math.cos(theta);
      const y = -halfH + height * (Math.sin(theta) / sinMax);
      pts.push(new THREE.Vector2(Math.max(0, r), y));
    }
    if (clampedOpen > 0.01) {
      // 给顶部 Oculus 留一圈厚实内壁檐口，避免从下方看穿孔
      const rimR = radius * clampedOpen * 0.92;
      pts.push(new THREE.Vector2(rimR, halfH));
      pts.push(new THREE.Vector2(rimR, halfH - Math.min(height * 0.14, 0.35)));
    }
  } else {
    // 中式攒尖 / 凹曲线飞檐屋面
    const minTopR = radius * Math.max(clampedOpen, 0.02);
    for (let i = 0; i <= segs; i += 1) {
      const t = i / segs;
      const r = radius * (1 - t) + minTopR * t;
      const y = -halfH + height * Math.pow(t, curvePower);
      pts.push(new THREE.Vector2(r, y));
    }
    // 闭合下沿封底，从任意仰角观察都实心
    const shell = Math.min(height * 0.08, 0.16);
    for (let i = segs; i >= 0; i -= 1) {
      const t = i / segs;
      const r = (radius * (1 - t) + minTopR * t) * 0.96;
      const y = Math.max(-halfH, -halfH + height * Math.pow(t, curvePower) - shell);
      pts.push(new THREE.Vector2(r, y));
    }
    pts.push(new THREE.Vector2(radius, -halfH));
  }

  return new THREE.LatheGeometry(pts, Math.max(radialSegments, 6));
}

function normalizeForMerge(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position')?.count ?? 0;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') {
      g.deleteAttribute(name);
    }
  }
  return g;
}

/**
 * 多边形薄板：把 `polygon` 沿 `axis` 拉伸成有厚度的板。
 *
 * ── 三角化的方式与它的适用前提 ────────────────────────────────────────
 *
 * 用**质心扇形三角化**（每个顶点与质心连成三角形），而不是通用的耳切法。
 * 前提是**多边形是凸的、且顶点按顺序环绕**——生成器产的屋面（四边形，箭头形、
 * 梯形）与山花（三角形）都满足。
 *
 * 选它的理由是「够用且确定」：耳切法要处理凹多边形与自交，几十行代码 + 一堆
 * 边界判据，而这里没有凹多边形。**若将来出现凹形屋面（如十字脊），必须换算法**，
 * 否则扇形三角化会把凹处翻出体外——这是本实现的一个已知前提，写在这里而不是
 * 留给读代码的人去猜。
 *
 * ── 顶点不共面时也成立 ────────────────────────────────────────────────
 *
 * 翼角让屋面四角翘起，低带的那块四边形是**扭曲**的。以质心为扇心三角化会把它
 * 折成四片小三角面，接缝落在质心处——**这正是想要的效果**（坡面在角部柔和翻起），
 * 且结果确定、不依赖三角化的实现细节。这也是当初不选「按平面投影后三角化」的原因：
 * 那样必须先决定往哪个平面投影，而扭曲板上没有自然的投影面。
 */
function polygonSignedArea2D(
  polygon: Array<[number, number, number]>,
  axis: 'x' | 'y' | 'z',
): number {
  let area2 = 0;
  const n = polygon.length;
  for (let i = 0; i < n; i += 1) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    if (axis === 'y') {
      // +X × -Z = +Y：投影到 (x, -z) 平面判逆时针
      area2 += a[0] * -b[2] - b[0] * -a[2];
    } else if (axis === 'x') {
      // +Y × +Z = +X：投影到 (y, z) 平面
      area2 += a[1] * b[2] - b[1] * a[2];
    } else {
      // +X × +Y = +Z：投影到 (x, y) 平面
      area2 += a[0] * b[1] - b[0] * a[1];
    }
  }
  return area2 * 0.5;
}

function buildPlateGeometry(
  polygon: Array<[number, number, number]>,
  thickness: number,
  axis: 'x' | 'y' | 'z',
): THREE.BufferGeometry {
  const ordered = polygonSignedArea2D(polygon, axis) < 0 ? [...polygon].reverse() : polygon;
  const n = ordered.length;
  const half = thickness / 2;
  // 厚度方向的单位向量：上表面沿 +axis，下表面沿 -axis
  const up: [number, number, number] =
    axis === 'x' ? [half, 0, 0] : axis === 'z' ? [0, 0, half] : [0, half, 0];

  const positions: number[] = [];
  const indices: number[] = [];

  // 上下面各一套顶点：i 与 i+n
  for (const [x, y, z] of ordered) positions.push(x + up[0], y + up[1], z + up[2]);
  for (const [x, y, z] of ordered) positions.push(x - up[0], y - up[1], z - up[2]);

  // 质心（上下各一个），索引分别为 2n 与 2n+1
  let cx = 0, cy = 0, cz = 0;
  for (const [x, y, z] of ordered) { cx += x; cy += y; cz += z; }
  cx /= n; cy /= n; cz /= n;
  positions.push(cx + up[0], cy + up[1], cz + up[2], cx - up[0], cy - up[1], cz - up[2]);

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    // 上表面（逆时针）：质心 → i → j
    indices.push(2 * n, i, j);
    // 下表面（顺时针，法线朝外）：质心 → j+n → i+n
    indices.push(2 * n + 1, j + n, i + n);
    // 侧壁：i, j, j+n / i, j+n, i+n —— 两个三角面凑一个四边形
    indices.push(i, j + n, j, i, i + n, j + n);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  // 非索引化后计算硬边法线，避免 90° 侧壁与屋面顶面共享顶点导致棱角发暗
  const sharp = g.toNonIndexed();
  sharp.computeVertexNormals();
  assignPlanarUv(sharp, axis);
  g.dispose();
  return sharp;
}

function assignPlanarUv(geometry: THREE.BufferGeometry, axis: 'x' | 'y' | 'z'): void {
  const pos = geometry.getAttribute('position');
  if (!pos) return;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    if (axis === 'y') {
      uvs[i * 2] = x * 0.45;
      uvs[i * 2 + 1] = z * 0.45;
    } else if (axis === 'x') {
      uvs[i * 2] = z * 0.4;
      uvs[i * 2 + 1] = y * 0.4;
    } else {
      uvs[i * 2] = x * 0.4;
      uvs[i * 2 + 1] = y * 0.4;
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

/** 把一个构件转成 THREE.Mesh（名字严格沿用节点名，规范 §3） */
export function buildComponentMesh(
  c: GeneratedComponent,
  materials: Record<MaterialKey, THREE.MeshStandardMaterial>,
): THREE.Mesh {
  let mesh: THREE.Mesh;
  if (c.shape.form === 'composite') {
    const parts = c.shape.parts;
    if (parts.length === 0) {
      mesh = new THREE.Mesh(new THREE.BufferGeometry(), materials[c.materialKey]);
    } else {
      const subGeos: THREE.BufferGeometry[] = [];
      const subMats: THREE.Material[] = [];
      const euler = new THREE.Euler(0, 0, 0, 'ZYX');
      const mat4 = new THREE.Matrix4();
      for (const part of parts) {
        const g = normalizeForMerge(buildPrimitiveGeometry(part.shape));
        const [rx, ry, rz] = part.rotation ?? [0, 0, 0];
        const [ox, oy, oz] = part.offset ?? [0, 0, 0];
        if (rx !== 0 || ry !== 0 || rz !== 0) {
          euler.set(rx, ry, rz, 'ZYX');
          mat4.makeRotationFromEuler(euler);
          g.applyMatrix4(mat4);
        }
        if (ox !== 0 || oy !== 0 || oz !== 0) {
          g.translate(ox, oy, oz);
        }
        subGeos.push(g);
        subMats.push(materials[part.materialKey ?? c.materialKey]);
      }
      const merged = mergeGeometries(subGeos, true);
      for (const g of subGeos) g.dispose();
      mesh = new THREE.Mesh(merged ?? new THREE.BufferGeometry(), subMats);
    }
  } else {
    mesh = new THREE.Mesh(buildPrimitiveGeometry(c.shape), materials[c.materialKey]);
  }

  mesh.name = c.nodeName; // ← 语义的唯一来源：名字
  mesh.position.set(c.position[0], c.position[1], c.position[2]);
  mesh.rotation.set(c.rotX, c.rotY ?? 0, c.rotZ ?? 0, 'ZYX');
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 整个模型 → 一个 THREE.Group，子节点名即构件名 */
export function buildModelGroup(file: GeometryFile): THREE.Group {
  const materials = createMaterials();
  const group = new THREE.Group();
  group.name = file.prefix;
  for (const c of file.components) group.add(buildComponentMesh(c, materials));
  return group;
}
