/**
 * 景点级建筑共享复合构件子部件库（纯领域数据，不依赖 three）
 *
 * 将高精度建筑细节（多层斗拱出跳、汉白玉望柱栏板、雕花槅扇门窗、
 * 科林斯柱头柱础、哥特彩窗与玫瑰花窗、正脊吻兽）封装为 `CompositePart[]`，
 * 供各座东西方地标生成器复用，避免重复造轮子并保证尺度比例统一。
 */
import type { CompositePart, MaterialKey } from './component-spec.ts';

/** 多层出跳立体斗拱（坐斗 + 华拱 + 昂 + 耍头 + 挑檐枋），默认沿 +Z/-Z 出跳 */
export function makeDougongParts(
  width: number,
  height: number,
  depth: number,
  facingAngle = 0,
): CompositePart[] {
  const parts: CompositePart[] = [
    // 1. 底部大斗（坐斗）
    {
      shape: { form: 'frustum', radiusTop: width * 0.34, radiusBottom: width * 0.24, height: height * 0.26, radialSegments: 4, axis: 'y' },
      offset: [0, -height * 0.37, 0],
      rotation: [0, Math.PI / 4, 0],
      materialKey: 'woodDark',
    },
    // 2. 一跳华拱（前后出挑）
    {
      shape: { form: 'box', size: [width * 0.24, height * 0.18, depth * 0.72] },
      offset: [0, -height * 0.15, 0],
      materialKey: 'lacquer',
    },
    // 3. 左右横拱（泥道拱）
    {
      shape: { form: 'box', size: [width * 0.86, height * 0.18, depth * 0.24] },
      offset: [0, -height * 0.15, 0],
      materialKey: 'woodDark',
    },
    // 4. 二跳承重昂（加长挑檐）
    {
      shape: { form: 'box', size: [width * 0.22, height * 0.16, depth * 1.04] },
      offset: [0, height * 0.04, 0],
      materialKey: 'lacquer',
    },
    // 5. 散斗列（左右与前后承托小斗）
    {
      shape: { form: 'box', size: [width * 0.18, height * 0.14, depth * 0.18] },
      offset: [-width * 0.36, height * 0.04, 0],
      materialKey: 'gold',
    },
    {
      shape: { form: 'box', size: [width * 0.18, height * 0.14, depth * 0.18] },
      offset: [width * 0.36, height * 0.04, 0],
      materialKey: 'gold',
    },
    {
      shape: { form: 'box', size: [width * 0.18, height * 0.14, depth * 0.18] },
      offset: [0, height * 0.2, depth * 0.42],
      materialKey: 'gold',
    },
    {
      shape: { form: 'box', size: [width * 0.18, height * 0.14, depth * 0.18] },
      offset: [0, height * 0.2, -depth * 0.42],
      materialKey: 'gold',
    },
    // 6. 顶层耍头 + 撩檐枋
    {
      shape: { form: 'box', size: [width, height * 0.22, depth * 0.96] },
      offset: [0, height * 0.35, 0],
      materialKey: 'woodDark',
    },
  ];

  if (facingAngle === 0) return parts;
  return parts.map((p) => {
    const [ox, oy, oz] = p.offset ?? [0, 0, 0];
    const [rx, ry, rz] = p.rotation ?? [0, 0, 0];
    const c = Math.cos(facingAngle);
    const s = Math.sin(facingAngle);
    return {
      ...p,
      offset: [ox * c + oz * s, oy, -ox * s + oz * c],
      rotation: [rx, ry + facingAngle, rz],
    };
  });
}

/** 带收分、鎏金柱箍的中式朱红漆柱 */
export function makeChineseColumnParts(
  radius: number,
  height: number,
  shaftMat: MaterialKey = 'lacquer',
): CompositePart[] {
  return [
    // 轻微上收分的柱身（梭柱/收分质感）
    {
      shape: { form: 'frustum', radiusTop: radius * 0.91, radiusBottom: radius, height, radialSegments: 16, axis: 'y' },
      offset: [0, 0, 0],
      materialKey: shaftMat,
    },
    // 柱头鎏金箍饰
    {
      shape: { form: 'cylinder', radius: radius * 0.98, height: Math.min(0.14, height * 0.04), radialSegments: 16, axis: 'y' },
      offset: [0, height * 0.45, 0],
      materialKey: 'gold',
    },
    // 柱脚铜套箍
    {
      shape: { form: 'cylinder', radius: radius * 1.04, height: Math.min(0.12, height * 0.035), radialSegments: 16, axis: 'y' },
      offset: [0, -height * 0.47, 0],
      materialKey: 'woodDark',
    },
  ];
}

/** 带鼓形覆盆莲瓣感的汉白玉柱础 */
export function makeMarbleColumnBaseParts(radius: number, height: number): CompositePart[] {
  return [
    {
      shape: { form: 'box', size: [radius * 2.5, height * 0.45, radius * 2.5] },
      offset: [0, -height * 0.275, 0],
      materialKey: 'marble',
    },
    {
      shape: { form: 'frustum', radiusTop: radius * 0.92, radiusBottom: radius * 1.18, height: height * 0.55, radialSegments: 16, axis: 'y' },
      offset: [0, height * 0.225, 0],
      materialKey: 'marble',
    },
  ];
}

/** 一段汉白玉望柱栏板（含地栿、寻杖扶手、镂空栏板与莲花望柱头） */
export function makeMarbleRailingParts(
  length: number,
  height: number,
  along: 'x' | 'z',
  posts = 3,
): CompositePart[] {
  const parts: CompositePart[] = [];
  const barThickness = 0.1;
  const panelHeight = height * 0.52;
  const makeBar = (sizeAlong: number, thickY: number, thickCross: number): [number, number, number] =>
    along === 'x' ? [sizeAlong, thickY, thickCross] : [thickCross, thickY, sizeAlong];

  // 地栿底座
  parts.push({
    shape: { form: 'box', size: makeBar(length, height * 0.16, 0.18) },
    offset: [0, -height * 0.42, 0],
    materialKey: 'marble',
  });
  // 寻杖顶部扶手
  parts.push({
    shape: { form: 'box', size: makeBar(length, barThickness, 0.14) },
    offset: [0, height * 0.26, 0],
    materialKey: 'marble',
  });
  // 中部雕花栏板（分格留虚空）
  const spans = Math.max(1, posts - 1);
  const spanLen = length / spans;
  for (let i = 0; i < spans; i += 1) {
    const pos = -length / 2 + spanLen * (i + 0.5);
    const offset: [number, number, number] = along === 'x' ? [pos, -height * 0.06, 0] : [0, -height * 0.06, pos];
    parts.push({
      shape: { form: 'box', size: makeBar(spanLen * 0.78, panelHeight * 0.72, 0.07) },
      offset,
      materialKey: 'travertine',
    });
  }
  // 莲花望柱
  for (let i = 0; i < posts; i += 1) {
    const pos = posts === 1 ? 0 : -length / 2 + (length * i) / (posts - 1);
    const postX = along === 'x' ? pos : 0;
    const postZ = along === 'z' ? pos : 0;
    parts.push({
      shape: { form: 'box', size: [0.16, height * 0.88, 0.16] },
      offset: [postX, -height * 0.04, postZ],
      materialKey: 'marble',
    });
    parts.push({
      shape: { form: 'sphere', radius: 0.095, widthSegments: 10, heightSegments: 8 },
      offset: [postX, height * 0.46, postZ],
      materialKey: 'marble',
    });
  }
  return parts;
}

/** 菱花槅扇门（朱红门框 + 金色窗棂格 + 深木裙板） */
export function makeLatticeDoorParts(w: number, h: number, d: number): CompositePart[] {
  return [
    // 外框
    { shape: { form: 'box', size: [w, h * 0.08, d * 1.25] }, offset: [0, h * 0.46, 0], materialKey: 'woodDark' },
    { shape: { form: 'box', size: [w, h * 0.06, d * 1.25] }, offset: [0, -h * 0.47, 0], materialKey: 'stone' },
    { shape: { form: 'box', size: [w * 0.08, h, d * 1.15] }, offset: [-w * 0.46, 0, 0], materialKey: 'lacquer' },
    { shape: { form: 'box', size: [w * 0.08, h, d * 1.15] }, offset: [w * 0.46, 0, 0], materialKey: 'lacquer' },
    // 中缝立框（双扇门）
    { shape: { form: 'box', size: [w * 0.07, h, d * 1.18] }, offset: [0, 0, 0], materialKey: 'lacquer' },
    // 下部朱漆裙板
    { shape: { form: 'box', size: [w * 0.84, h * 0.34, d * 0.7] }, offset: [0, -h * 0.27, 0], materialKey: 'lacquer' },
    // 上部金色棂格底衬
    { shape: { form: 'box', size: [w * 0.84, h * 0.52, d * 0.45] }, offset: [0, h * 0.16, 0], materialKey: 'woodDark' },
    // 棂格横/竖金色花纹条
    { shape: { form: 'box', size: [w * 0.82, h * 0.04, d * 0.9] }, offset: [0, h * 0.28, 0], materialKey: 'gold' },
    { shape: { form: 'box', size: [w * 0.82, h * 0.04, d * 0.9] }, offset: [0, h * 0.12, 0], materialKey: 'gold' },
    { shape: { form: 'box', size: [w * 0.04, h * 0.48, d * 0.9] }, offset: [-w * 0.23, h * 0.16, 0], materialKey: 'gold' },
    { shape: { form: 'box', size: [w * 0.04, h * 0.48, d * 0.9] }, offset: [w * 0.23, h * 0.16, 0], materialKey: 'gold' },
  ];
}

/** 支摘窗（朱红窗框 + 横直棂格） */
export function makeLatticeWindowParts(w: number, h: number, d: number): CompositePart[] {
  return [
    { shape: { form: 'box', size: [w, h * 0.1, d * 1.2] }, offset: [0, h * 0.45, 0], materialKey: 'lacquer' },
    { shape: { form: 'box', size: [w, h * 0.1, d * 1.2] }, offset: [0, -h * 0.45, 0], materialKey: 'lacquer' },
    { shape: { form: 'box', size: [w * 0.1, h, d * 1.2] }, offset: [-w * 0.45, 0, 0], materialKey: 'lacquer' },
    { shape: { form: 'box', size: [w * 0.1, h, d * 1.2] }, offset: [w * 0.45, 0, 0], materialKey: 'lacquer' },
    { shape: { form: 'box', size: [w * 0.82, h * 0.8, d * 0.42] }, offset: [0, 0, 0], materialKey: 'wall' },
    { shape: { form: 'box', size: [w * 0.8, h * 0.05, d * 0.85] }, offset: [0, 0, 0], materialKey: 'woodDark' },
    { shape: { form: 'box', size: [w * 0.05, h * 0.8, d * 0.85] }, offset: [-w * 0.18, 0, 0], materialKey: 'woodDark' },
    { shape: { form: 'box', size: [w * 0.05, h * 0.8, d * 0.85] }, offset: [w * 0.18, 0, 0], materialKey: 'woodDark' },
  ];
}

/** 正脊两端大吻兽 + 琉璃瓦脊身 */
export function makeRidgeOrnamentParts(
  length: number,
  thickness: number,
  roofMat: MaterialKey = 'glazedGold',
): CompositePart[] {
  const parts: CompositePart[] = [
    {
      shape: { form: 'box', size: [length, thickness * 1.15, thickness] },
      offset: [0, 0, 0],
      materialKey: roofMat,
    },
  ];
  for (const side of [-1, 1] as const) {
    const endX = side * (length * 0.485);
    // 龙头吻兽主躯
    parts.push({
      shape: { form: 'box', size: [thickness * 1.4, thickness * 2.2, thickness * 1.35] },
      offset: [endX, thickness * 0.65, 0],
      materialKey: 'gold',
    });
    // 上翘龙尾角
    parts.push({
      shape: { form: 'frustum', radiusTop: thickness * 0.2, radiusBottom: thickness * 0.55, height: thickness * 1.4, radialSegments: 4, axis: 'y' },
      offset: [endX + side * thickness * 0.18, thickness * 1.85, 0],
      rotation: [0, 0, -side * 0.28],
      materialKey: 'gold',
    });
  }
  return parts;
}

/** 西方古典科林斯柱式（石础圆环 + 花岗岩收分柱身 + 卷涡叶饰柱头与顶板） */
export function makeCorinthianColumnParts(radius: number, height: number): CompositePart[] {
  const shaftH = height * 0.8;
  return [
    // Attic 双环柱础
    {
      shape: { form: 'box', size: [radius * 2.7, height * 0.04, radius * 2.7] },
      offset: [0, -height * 0.48, 0],
      materialKey: 'marble',
    },
    {
      shape: { form: 'torus', radius: radius * 1.1, tube: radius * 0.14, radialSegments: 8, tubularSegments: 18, axis: 'y' },
      offset: [0, -height * 0.44, 0],
      materialKey: 'marble',
    },
    // 花岗岩收分柱身（20 面体模拟凹槽石柱）
    {
      shape: { form: 'frustum', radiusTop: radius * 0.85, radiusBottom: radius, height: shaftH, radialSegments: 20, axis: 'y' },
      offset: [0, -height * 0.02, 0],
      materialKey: 'granite',
    },
    // 科林斯毛茛叶钟形柱头
    {
      shape: { form: 'frustum', radiusTop: radius * 1.24, radiusBottom: radius * 0.86, height: height * 0.12, radialSegments: 16, axis: 'y' },
      offset: [0, height * 0.42, 0],
      materialKey: 'marble',
    },
    // 柱头冠板（Abacus）
    {
      shape: { form: 'box', size: [radius * 2.65, height * 0.04, radius * 2.65] },
      offset: [0, height * 0.48, 0],
      materialKey: 'travertine',
    },
  ];
}

/** 哥特双叶尖拱彩绘长窗（带外部石框 + 中分石柱 + 彩色玻璃） */
export function makeGothicLancetWindowParts(
  width: number,
  height: number,
  depth: number,
  facingAxis: 'x' | 'z' = 'z',
): CompositePart[] {
  const makeSize = (w: number, h: number, d: number): [number, number, number] =>
    facingAxis === 'z' ? [w, h, d] : [d, h, w];
  const makeOff = (u: number, v: number, n: number): [number, number, number] =>
    facingAxis === 'z' ? [u, v, n] : [n, v, u];

  return [
    // 石质侧柱框
    { shape: { form: 'box', size: makeSize(width * 0.16, height * 0.78, depth) }, offset: makeOff(-width * 0.42, -height * 0.1, 0), materialKey: 'limestone' },
    { shape: { form: 'box', size: makeSize(width * 0.16, height * 0.78, depth) }, offset: makeOff(width * 0.42, -height * 0.1, 0), materialKey: 'limestone' },
    // 中间细棂石柱（Mullion）
    { shape: { form: 'box', size: makeSize(width * 0.08, height * 0.85, depth * 0.82) }, offset: makeOff(0, -height * 0.06, 0), materialKey: 'limestone' },
    // 下窗台
    { shape: { form: 'box', size: makeSize(width * 1.08, height * 0.07, depth * 1.15) }, offset: makeOff(0, -height * 0.47, 0), materialKey: 'travertine' },
    // 彩绘玻璃主面
    { shape: { form: 'box', size: makeSize(width * 0.74, height * 0.76, depth * 0.42) }, offset: makeOff(0, -height * 0.08, 0), materialKey: 'stainedGlass' },
    // 尖拱顶框（左右两根斜框相交）
    {
      shape: { form: 'box', size: makeSize(width * 0.65, height * 0.12, depth * 1.05) },
      offset: makeOff(-width * 0.21, height * 0.34, 0),
      rotation: facingAxis === 'z' ? [0, 0, 0.72] : [-0.72, 0, 0],
      materialKey: 'limestone',
    },
    {
      shape: { form: 'box', size: makeSize(width * 0.65, height * 0.12, depth * 1.05) },
      offset: makeOff(width * 0.21, height * 0.34, 0),
      rotation: facingAxis === 'z' ? [0, 0, -0.72] : [0.72, 0, 0],
      materialKey: 'limestone',
    },
    // 上部四叶花格小圆窗
    {
      shape: { form: 'cylinder', radius: width * 0.22, height: depth * 0.55, radialSegments: 12, axis: facingAxis },
      offset: makeOff(0, height * 0.28, 0),
      materialKey: 'stainedGlass',
    },
  ];
}

/** 哥特玫瑰花窗（外石环 + 内轮毂 + 12 辐石棂 + 彩绘玻璃轮心） */
export function makeRoseWindowParts(radius: number, depth: number, axis: 'x' | 'z' = 'z'): CompositePart[] {
  const parts: CompositePart[] = [
    // 彩绘玻璃圆盘
    {
      shape: { form: 'cylinder', radius: radius * 0.94, height: depth * 0.42, radialSegments: 24, axis },
      offset: [0, 0, 0],
      materialKey: 'stainedGlass',
    },
    // 外石环与内环
    {
      shape: { form: 'torus', radius, tube: radius * 0.1, radialSegments: 10, tubularSegments: 32, axis },
      offset: [0, 0, 0],
      materialKey: 'limestone',
    },
    {
      shape: { form: 'torus', radius: radius * 0.46, tube: radius * 0.055, radialSegments: 8, tubularSegments: 24, axis },
      offset: [0, 0, 0],
      materialKey: 'limestone',
    },
  ];
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI;
    parts.push({
      shape: {
        form: 'box',
        size: axis === 'z' ? [radius * 1.9, radius * 0.055, depth * 0.72] : [depth * 0.72, radius * 0.055, radius * 1.9],
      },
      offset: [0, 0, 0],
      rotation: axis === 'z' ? [0, 0, angle] : [angle, 0, 0],
      materialKey: 'limestone',
    });
  }
  return parts;
}
