/**
 * 程序化模型生成器 —— 重檐歇山楼阁（第二个形制）
 *
 * 依据：《命名与语义标注规范》§8，特别是新增的 §8.6「重檐歇山楼阁」
 * 与 §5.2.5「檐层定位」。
 *
 * ── 为什么要有第二个形制 ──────────────────────────────────────────────
 *
 * 单层悬山厅堂的构件拓扑是对的，但它**看不出中国古建最要紧的那几样东西**：
 * 重檐的层次、飞檐翘角、平座栏杆、歇山的山花。厅堂方案在 §8.2 里选悬山，理由是
 * 「用最简形制承载完整的构件类型谱」——那是为了功能验证。当需要**演示**时，
 * 最简形制就成了一张贴在地上的剪影。
 *
 * 本形制补上的正是这几样，且**没有新增任何渲染侧的机制**：
 * 屋面由 `plate`（多边形薄板）直接给出顶点，举折曲线的形状算在领域层、
 * 运行时只负责拉伸。做法与厅堂的 `rotX` 一脉相承（见 §8.4 约束 2）。
 *
 * ── 四条硬约束（规范 §8.4）────────────────────────────────────────────
 *
 *  1. **确定性**：同参数必得同结果（含节点顺序与 ID），不使用随机数；
 *  2. **不依赖渲染**：只产出纯几何描述，可在 Node 下运行（本文件不 import three）；
 *  3. **节点顺序稳定**：自下而上、按 类型 → 侧向 → 檐面 → 序号 遍历；
 *  4. **几何中心与原点**：+X 东、+Y 上、+Z 南；原点是平面几何中心 + 台基顶面。
 *
 * 产出规模（默认参数）：**228 个构件**。
 *
 * ── 与厅堂的差别（一处刻意的不对称）────────────────────────────────────
 *
 * 厅堂的翼角是「两头翘的直檐口」，因为悬山只有前后两坡、两端是山墙，
 * 檐口本来就没有转角。楼阁是四坡出檐，四个角都要起翘——这正是「飞檐」的来源。
 * 翘起的量由 `upturnRise` 控制，作用在**檐口带**的角部（`wingLift()`）。
 */
import type { Vec3 } from '../types/geometry.ts';
import {
  boundsOf,
  finalizeComponents,
  plateFromWorld,
  pushComponent,
  type GeneratedComponent,
  type GeneratedModelBase,
  type MaterialKey,
  type ShapeSpec,
} from './component-spec.ts';

// ─────────────────────────────────────────────────────────────────
// 参数
// ─────────────────────────────────────────────────────────────────

export interface PavilionParams {
  // ── 平面 ──────────────────────────────────────────────────────
  /** 开间数（下层，默认 3） */
  bayCount: number;
  /** 明间宽度（米） */
  centerBayWidth: number;
  /** 次间宽度（米） */
  sideBayWidth: number;
  /** 下层进深（米） */
  lowerDepth: number;
  /** 上层平面相对下层的缩放（面阔 / 进深）。楼阁的上一层必然收进。 */
  upperScaleX: number;
  upperScaleZ: number;

  // ── 台基与踏道 ────────────────────────────────────────────────
  plinthHeight: number;
  plinthMargin: number;
  stepsRun: number;
  stepsWidth: number;

  // ── 柱与柱础 ──────────────────────────────────────────────────
  lowerColumnHeight: number;
  upperColumnHeight: number;
  columnRadius: number;
  columnBaseRadius: number;
  columnBaseHeight: number;
  /** 上层柱的平面高度（相对下层柱顶的抬高量，即腰檐与平座的净高） */
  mezzanineHeight: number;

  // ── 铺作（斗拱）──────────────────────────────────────────────
  dougongHeight: number;
  dougongWidth: number;
  dougongDepth: number;

  // ── 梁架 ─────────────────────────────────────────────────────
  beamWidth: number;
  beamHeight: number;
  purlinRadius: number;
  /** 每个（侧向 × 檐面）组合的椽数，规范 §4.6 建议 6~10 */
  rafterCountPerSide: number;
  rafterWidth: number;
  rafterHeight: number;

  // ── 屋面 ─────────────────────────────────────────────────────
  lowerEaveOverhang: number;
  upperEaveOverhang: number;
  roofThickness: number;
  /** 檐口到脊的高度差（举高） */
  lowerRise: number;
  upperRise: number;
  /** 举折指数：剖面高度 = 举高 × t^q。q < 1 表示靠近屋脊越陡。 */
  riseProfile: number;
  /** 翼角起翘高度（米）。**0 会退化成直檐口**，别调成 0。 */
  upturnRise: number;
  /** 正脊截面（高 × 宽） */
  ridgeHeight: number;
  ridgeWidth: number;
  /** 宝顶（球体）的半径与总高 */
  finialRadius: number;
  finialHeight: number;

  // ── 平座与栏杆 ────────────────────────────────────────────────
  platformThickness: number;
  platformMargin: number;
  railingHeight: number;
  railingThickness: number;
}

export const DEFAULT_PAVILION_PARAMS: PavilionParams = {
  bayCount: 3,
  // 明间 4.2 / 次间 3.2：与厅堂同一量级（面阔 10.6 m，落在规范 §2.3 的 9~14 m 内）。
  // 最初取 3.6/2.6（面阔 8.8 m），虽然「看起来还行」，但它低于 §2.3 的下限——
  // 自检里那一条尺寸断言就是为此写的：**量级检查能抓住「凭感觉调参」**。
  centerBayWidth: 4.2,
  sideBayWidth: 3.2,
  lowerDepth: 6.4,
  upperScaleX: 0.72,
  upperScaleZ: 0.70,

  plinthHeight: 0.85,
  plinthMargin: 0.95,
  stepsRun: 1.5,
  stepsWidth: 3.4,

  lowerColumnHeight: 3.6,
  upperColumnHeight: 2.9,
  columnRadius: 0.22,
  columnBaseRadius: 0.32,
  columnBaseHeight: 0.16,
  mezzanineHeight: 1.15,

  dougongHeight: 0.62,
  dougongWidth: 0.62,
  dougongDepth: 0.62,

  beamWidth: 0.24,
  beamHeight: 0.36,
  purlinRadius: 0.12,
  rafterCountPerSide: 6,
  rafterWidth: 0.11,
  rafterHeight: 0.14,

  lowerEaveOverhang: 1.4,
  upperEaveOverhang: 1.5,
  roofThickness: 0.24,
  lowerRise: 1.35,
  upperRise: 2.25,
  riseProfile: 0.7,
  upturnRise: 0.42,
  ridgeHeight: 0.34,
  ridgeWidth: 0.4,
  finialRadius: 0.34,
  finialHeight: 0.92,

  platformThickness: 0.28,
  platformMargin: 0.75,
  railingHeight: 0.56,
  railingThickness: 0.12,
};

/** 檐口带沿横向的分段数。**3 段是「看得出曲线」与「构件数不失控」的折中**：
 *  1 段只能得到一条两端翘起的直线檐口，飞檐的弧线一定看不出来。 */
const EAVE_SEGMENTS = 3;

export interface PavilionLevels {
  /** 台基顶面（= 世界原点高度，规范 §2.2） */
  base: number;
  /** 下层柱顶（= 下层檐口基准） */
  lowerColumnTop: number;
  /** 下层铺作顶 */
  lowerDougongTop: number;
  /** 下檐檐口高 */
  lowerEaveY: number;
  /** 腰檐最高点（也是平座楼板的底面） */
  lowerRidgeY: number;
  /** 平座顶面（= 上层柱脚） */
  platformTop: number;
  /** 上层柱顶 */
  upperColumnTop: number;
  /** 上层铺作顶 */
  upperDougongTop: number;
  /** 上檐檐口高 */
  upperEaveY: number;
  /** 上檐正脊高 */
  upperRidgeY: number;
}

export interface GeneratedPavilion extends GeneratedModelBase<PavilionParams> {
  levels: PavilionLevels;
  /** 各柱列的 X 坐标（自西向东，下层） */
  lowerColumnXs: number[];
  upperColumnXs: number[];
}

// ─────────────────────────────────────────────────────────────────
// 屋面剖面数学
// ─────────────────────────────────────────────────────────────────

/**
 * 举折剖面：t = 0 在屋脊、t = 1 在檐口，返回该处的高度。
 *
 * **为什么是指数而不是直线**：中国传统屋顶的剖面不是一条直线，而是**上陡下缓的
 * 折线（举折）**——越靠近屋脊每步架举得越高。「清式五举、七举、九举」说的就是
 * 每一段的举高递增。用 `t^q`（q < 1）可以连续地表达这个性质：t 小时导数大，
 * 即脊部陡；t 大时导数小，即檐部缓。q = 1 退化成直线（不出错，只是不好看）。
 *
 * 折线还是直线**必须在这里定死**：运行时不重算坡度（规范 §8.4 约束 2），
 * 所以曲线的形状只能由领域层给。这也让「曲线对不对」可以在 Node 下断言
 * （见 `src/domain/model/smoke-pavilion.ts`）。
 */
function profileY(t: number, yRidge: number, yEave: number, q: number): number {
  return yRidge + (yEave - yRidge) * Math.pow(t, q);
}

/**
 * 翼角起翘量。只作用在**檐口附近**（`t³`）与**角部**（`|s|^2.5`）。
 *
 * 两个指数的分工是不同的：`t³` 让起翘沿坡面向上迅速衰减——翘的是檐口那一段，
 * 不是整个坡面；`|s|^2.5` 让檐口线在中间保持平直、只在靠近转角处才急拐上去。
 * 指数再大一点会变成「只在角尖上翘一个点」（难看），再小一点会变成「整条檐口
 * 一起弯」（成了圆弧，不像飞檐）。2.5 是照着这两条边界试出来的。
 */
function wingLift(t: number, s: number, rise: number): number {
  return rise * Math.pow(t, 3) * Math.pow(Math.abs(s), 2.5);
}

/** 由带（t0 → t1、s0 → s1）生成一块板的四个角（顺序由 plateFromWorld 归一化） */
function bandPolygon(
  pt: (t: number, s: number) => Vec3,
  t0: number,
  t1: number,
  s0: number,
  s1: number,
): Vec3[] {
  return [pt(t0, s0), pt(t1, s0), pt(t1, s1), pt(t0, s1)];
}

/**
 * ★ **坡面参数 `t` 的方向约定**：本形制的 `t` 是 **0 在正脊、1 在檐口**。
 *
 * ── 为什么必须把这句话写成一个常量而不是注释 ──────────────────────────
 *
 * 厅堂的 `onSlope(s, t, …)` 用的是**相反**的约定（t = 0 在檐口、1 在正脊，
 * 见 `generate-hall.ts`）。两处一正一反，是这个文件里最容易写错的地方——
 * 而写成注释是管不住的：第一版就是照着厅堂的 `PURLIN_T = {1:0, 2:0.5, 3:1}`
 * 抄了一遍，结果**檐檩摆到了正脊下、脊檩挂到了檐口上**。
 *
 * 那次错误之所以危险，是因为它**不触发任何检查**：名字、类型、数量、包围盒
 * 对称性全部照常通过，构件名 `purlin_e_front_lower_1` 也仍然合法——只是它指的
 * 位置与 §5.2.4 说的「檐檩 = 最下一层」正好相反。语义错而语法对，是命名规范
 * 这一层**抓不到**的一类错误，只能靠几何断言（见 `smoke-pavilion.ts` 的
 * 「檩的三层高度必须与层号同序」）。
 *
 * 因此把方向做成一张表，让「层号 → t」只有这一个来源：`profileY()` 与各
 * `section*` 都从它取，改方向时只能改这里。
 */
const T_AT_RIDGE = 0;
const T_AT_EAVE = 1;

/** 檩的层号 → 坡面参数 t（§5.2.4：1 檐檩在檐口，2 金檩居中，3 脊檩在正脊下） */
const PURLIN_LAYER_T: Record<number, number> = {
  1: T_AT_EAVE,
  2: (T_AT_RIDGE + T_AT_EAVE) / 2,
  3: T_AT_RIDGE,
};

// ─────────────────────────────────────────────────────────────────
// 生成入口
// ─────────────────────────────────────────────────────────────────

/**
 * 生成一座重檐歇山楼阁。同参数必得同结果（无随机数、遍历顺序固定）。
 */
export function generatePavilion(
  params: PavilionParams = DEFAULT_PAVILION_PARAMS,
  prefix = 'pavilion',
): GeneratedPavilion {
  const P = params;
  const out: GeneratedComponent[] = [];

  // ── 平面尺寸 ──────────────────────────────────────────────────
  const lowerColumnXs = buildColumnXs(P.bayCount, P.centerBayWidth, P.sideBayWidth);
  const lowerTotalWidth = lowerColumnXs[lowerColumnXs.length - 1] - lowerColumnXs[0];
  const lowerHalfW = lowerTotalWidth / 2;
  const lowerHalfD = P.lowerDepth / 2;

  const upperColumnXs = lowerColumnXs.map((x) => x * P.upperScaleX);
  const upperTotalWidth = upperColumnXs[upperColumnXs.length - 1] - upperColumnXs[0];
  const upperHalfW = upperTotalWidth / 2;
  const upperHalfD = lowerHalfD * P.upperScaleZ;

  // ── 竖向标高（自下而上一次算清）───────────────────────────────
  const lowerColumnTop = P.lowerColumnHeight;
  const lowerDougongTop = lowerColumnTop + P.dougongHeight;
  const lowerEaveY = lowerColumnTop + P.dougongHeight * 0.72;
  const lowerRidgeY = lowerEaveY + P.lowerRise;
  const platformTop = lowerRidgeY + P.mezzanineHeight;
  const upperColumnTop = platformTop + P.upperColumnHeight;
  const upperDougongTop = upperColumnTop + P.dougongHeight;
  const upperEaveY = upperColumnTop + P.dougongHeight * 0.78;
  const upperRidgeY = upperEaveY + P.upperRise;

  const levels: PavilionLevels = {
    base: 0,
    lowerColumnTop,
    lowerDougongTop,
    lowerEaveY,
    lowerRidgeY,
    platformTop,
    upperColumnTop,
    upperDougongTop,
    upperEaveY,
    upperRidgeY,
  };

  // 檐口平面尺寸（柱心 + 柱径 + 出檐）
  const outerInset = P.columnRadius;
  const lowerEaveHalfW = lowerHalfW + outerInset + P.lowerEaveOverhang;
  const lowerEaveHalfD = lowerHalfD + outerInset + P.lowerEaveOverhang;
  const upperEaveHalfW = upperHalfW + outerInset + P.upperEaveOverhang;
  const upperEaveHalfD = upperHalfD + outerInset + P.upperEaveOverhang;

  const ctx: Ctx = {
    P,
    prefix,
    levels,
    sink: out,
    lowerColumnXs,
    upperColumnXs,
    lowerHalfW,
    lowerHalfD,
    upperHalfW,
    upperHalfD,
    lowerEaveHalfW,
    lowerEaveHalfD,
    upperEaveHalfW,
    upperEaveHalfD,
  };

  // ══════════════════════════════════════════════════════════════
  // 一、台基与踏道
  // ══════════════════════════════════════════════════════════════
  sectionPlinth(ctx);
  sectionSteps(ctx, 'front', 1);
  sectionSteps(ctx, 'back', -1);

  // ══════════════════════════════════════════════════════════════
  // 二、下层：柱 → 柱础 → 围护 → 斗拱 → 梁 → 檩 → 椽
  // ══════════════════════════════════════════════════════════════
  sectionColumns(ctx, 'lower', lowerColumnXs, lowerHalfD, 0, P.lowerColumnHeight);
  sectionEnclosure(ctx, 'lower', lowerColumnXs, lowerHalfD, P.columnBaseHeight);
  sectionDougong(ctx, 'lower', lowerColumnXs, lowerHalfD, lowerColumnTop);
  sectionBeams(ctx, 'lower', lowerColumnXs, P.lowerDepth, lowerDougongTop);
  sectionPurlins(ctx, 'lower', lowerColumnXs, lowerEaveHalfD, lowerEaveY, lowerRidgeY);
  sectionRafters(ctx, 'lower', lowerColumnXs, lowerEaveHalfD, lowerEaveY, lowerRidgeY);

  // ══════════════════════════════════════════════════════════════
  // 三、下檐（四面坡腰檐，含戗脊与翼角）
  // ══════════════════════════════════════════════════════════════
  sectionHipRoof(ctx, 'lower', lowerHalfW, lowerEaveHalfW, lowerEaveHalfD, lowerEaveY, lowerRidgeY);

  // ══════════════════════════════════════════════════════════════
  // 四、平座与栏杆
  // ══════════════════════════════════════════════════════════════
  sectionPlatform(ctx);
  sectionRailing(ctx);

  // ══════════════════════════════════════════════════════════════
  // 五、上层
  // ══════════════════════════════════════════════════════════════
  sectionColumns(ctx, 'upper', upperColumnXs, upperHalfD, platformTop, P.upperColumnHeight);
  sectionEnclosure(ctx, 'upper', upperColumnXs, upperHalfD, platformTop + P.columnBaseHeight);
  sectionDougong(ctx, 'upper', upperColumnXs, upperHalfD, upperColumnTop);
  sectionBeams(ctx, 'upper', upperColumnXs, upperHalfD * 2, upperDougongTop);

  // ══════════════════════════════════════════════════════════════
  // 六、上檐（歇山，含正脊、垂脊、山花、宝顶）
  // ══════════════════════════════════════════════════════════════
  sectionXieshanRoof(ctx);

  const components = finalizeComponents(out);
  return {
    prefix,
    fileName: `${prefix}.geometry.json`,
    params: P,
    components,
    bounds: boundsOf(components),
    levels,
    lowerColumnXs,
    upperColumnXs,
  };
}

// ─────────────────────────────────────────────────────────────────
// 各段共用的上下文
// ─────────────────────────────────────────────────────────────────

/** 各 `section*` 共用的、只读的上下文。**不放进闭包**是为了让每段都能单独读懂。 */
interface Ctx {
  P: PavilionParams;
  prefix: string;
  levels: PavilionLevels;
  sink: GeneratedComponent[];
  lowerColumnXs: number[];
  upperColumnXs: number[];
  lowerHalfW: number;
  lowerHalfD: number;
  upperHalfW: number;
  upperHalfD: number;
  lowerEaveHalfW: number;
  lowerEaveHalfD: number;
  upperEaveHalfW: number;
  upperEaveHalfD: number;
}

const pad = (n: number): string => String(n).padStart(2, '0');

function put(
  ctx: Ctx,
  nodeName: string,
  input: { shape: ShapeSpec; position: Vec3; materialKey: MaterialKey; rotX?: number },
): void {
  pushComponent(ctx.sink, ctx.prefix, nodeName, input);
}

/**
 * 各柱列的 X 坐标，自西向东（与厅堂 `buildColumnXs` 同一套算法，**刻意共用同一份
 * 逻辑而不是再写一遍**——两个形制的柱位排布必须一致，否则「换同类构件」的推荐
 * 顺序会在两个模型上给出不同的结果）。
 */
function buildColumnXs(bayCount: number, centerBayWidth: number, sideBayWidth: number): number[] {
  const hc = centerBayWidth / 2;
  if (bayCount % 2 === 1) {
    const k = (bayCount - 1) / 2;
    const east: number[] = [];
    for (let i = 0; i <= k; i++) east.push(hc + i * sideBayWidth);
    const west = east.map((x) => -x).reverse();
    return [...west, ...east];
  }
  const n = bayCount + 1;
  const half = hc + (bayCount / 2) * sideBayWidth;
  const step = (half * 2) / (n - 1);
  return Array.from({ length: n }, (_, i) => -half + i * step);
}

/** 侧向词（按 X 分组：两端 + 中间）。**与厅堂的 `columnSlots` 同序**。 */
type SideWord = 'e' | 'w' | 'c';

/**
 * 柱位槽表：与厅堂 §4.1 的序号规则**逐字相同**（先按 X 自西向东分组、再按 Z 自前檐向后檐）。
 *
 * 两个形制共用这一份表是刻意的：规范 §4.1 写的是「序号在每个侧向词各自的组内连续
 * 编号」，它是**规范级的约定**而不是某个形制的实现细节。若楼阁自己再排一遍，
 * 就会出现「同一根角柱在两个模型里叫不同的名字」——而重定向的推进正是靠名字。
 */
function columnSlots(
  xs: number[],
  halfD: number,
): Array<{ side: SideWord; seq: number; x: number; z: number }> {
  const last = xs.length - 1;
  const xEast = xs[last];
  const xWest = xs[0];
  const xEastInner = xs[last - 1];
  const xWestInner = xs[1];
  const slots: Array<{ side: SideWord; seq: number; x: number; z: number }> = [
    { side: 'e', seq: 1, x: xEast, z: halfD },
    { side: 'e', seq: 2, x: xEast, z: -halfD },
    { side: 'c', seq: 1, x: xEastInner, z: halfD },
    { side: 'c', seq: 2, x: xEastInner, z: -halfD },
    { side: 'c', seq: 3, x: xWestInner, z: halfD },
    { side: 'c', seq: 4, x: xWestInner, z: -halfD },
    { side: 'w', seq: 1, x: xWest, z: halfD },
    { side: 'w', seq: 2, x: xWest, z: -halfD },
  ];
  return slots;
}

/** 开间对应的侧向词（用于梁的命名） */
function baySideWord(bayIndex: number, totalBays: number): SideWord {
  const center = (totalBays - 1) / 2;
  if (bayIndex < center) return 'w';
  if (bayIndex > center) return 'e';
  return 'c';
}

/** 某侧向词在面阔方向覆盖的 X 区间（用于檩的分段） */
function sideSegmentX(side: SideWord, xs: number[]): [number, number] | null {
  const last = xs.length - 1;
  if (side === 'w') return [xs[0], xs[1]];
  if (side === 'e') return [xs[last - 1], xs[last]];
  if (xs.length < 4) return null;
  return [xs[1], xs[last - 1]];
}

const CORNERS = ['se', 'sw', 'ne', 'nw'] as const;
type CornerWord = (typeof CORNERS)[number];
/** 转角词 → 平面方向符号：(+X/-X, +Z/-Z) */
const CORNER_SIGNS: Record<CornerWord, [number, number]> = {
  se: [1, 1],
  sw: [-1, 1],
  ne: [1, -1],
  nw: [-1, -1],
};

// ═════════════════════════════════════════════════════════════════
// 一、台基与踏道
// ═════════════════════════════════════════════════════════════════

/**
 * 台基：单一整体（规范 §4.10），顶面在 y = 0（§2.2）。
 *
 * 楼阁的台基比厅堂厚，因为要**容得下一道踏道**——台基太薄，三级踏步就没有落处。
 *
 * 做成**一块**而不是「台体 + 压边线脚」两块，是因为 `plinth` 在规范里没有定位词
 * （§4.10 / §4.11.2），再加一块就得给它编名字——为了一个看不出来的线脚去扩词表，
 * 代价与收益不成比例。**这条取舍写在这里**，免得后来者以为是漏了。
 */
function sectionPlinth(ctx: Ctx): void {
  const { P } = ctx;
  const width = ctx.lowerHalfW * 2 + 2 * (P.columnRadius + P.plinthMargin);
  const depthZ = ctx.lowerHalfD * 2 + 2 * (P.columnRadius + P.plinthMargin);

  put(ctx, 'plinth', {
    shape: { form: 'box', size: [width, P.plinthHeight, depthZ] },
    position: [0, -P.plinthHeight / 2, 0],
    materialKey: 'stone',
  });
}

/**
 * 踏道（台阶）：前 / 后檐各一道，三级。
 *
 * 级数固定 3 而不是按台基高算：**3 级是「一眼看出是台阶」的最少级数**，
 * 再少就成了一块斜板。踏步宽度按台基高的比例给出，保证比例协调。
 *
 * ── 一处曾经写错的地方（★ 回归见 `smoke-pavilion.ts`）─────────────────
 *
 * 最初写成 `edgeZ + runD * (...)`：**只有台基边沿乘了方位符号，踏步长度没有**。
 * 前檐是对的（正号恰好朝外），后檐就整段**缩进了台基内部**——`steps_back__01`
 * 落在 z = -3.12，而台基背面在 z = -4.37，三级踏步全埋在里面。画面上看是
 * 「后檐没有台阶」，而构件数、命名、包围盒对称性检查**全都照常通过**，
 * 因为包围盒是被翼角撑开的，恰好盖住了这个洞。
 *
 * 现在写成 `sign * (半深 + 踏步长)`：方位符号作用于**整个偏移量**，
 * 前后檐必然镜像。这也是为什么自检里专门有一条「后檐踏步必须在台基之外」。
 */
function sectionSteps(ctx: Ctx, eave: 'front' | 'back', sign: number): void {
  const { P } = ctx;
  const depthZ = ctx.lowerHalfD * 2 + 2 * (P.columnRadius + P.plinthMargin);
  const stepCount = 3;
  const riseH = P.plinthHeight / stepCount;
  const runD = P.stepsRun / stepCount;

  for (let i = 1; i <= stepCount; i++) {
    // i = 1 是最下面一级（最宽、最靠外）
    const h = riseH * i;
    const z = sign * (depthZ / 2 + runD * (stepCount - i + 0.5));
    put(ctx, `steps_${eave}__${pad(i)}`, {
      shape: { form: 'box', size: [P.stepsWidth, h, runD] },
      position: [0, -P.plinthHeight + h / 2, z],
      materialKey: 'stone',
    });
  }
}



// ═════════════════════════════════════════════════════════════════
// 二、柱 / 柱础 / 围护 / 斗拱 / 梁 / 檩 / 椽（两层共用同一套实现）
// ═════════════════════════════════════════════════════════════════

/**
 * 一层或二层的柱 + 柱础。
 *
 * **序号规则与厅堂逐字一致**（规范 §4.1）：先按 X 自西向东分组（`e`/`c`/`w`），
 * 再按 Z 自前檐向后檐编号。差别只在多了一段**檐层定位词**——重檐建筑里
 * `column_e__01` 会同时指一层柱与二层柱，那是规范 §7.4 的重复名阻断项。
 *
 * `baseY` 是「柱脚所在的高度」而不是「台基顶面」：二层柱站在平座楼板上，
 * 这个概念差在这一个参数上体现，而不是在函数里再写一次 if。
 */
function sectionColumns(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  halfD: number,
  baseY: number,
  columnHeight: number,
): void {
  const { P } = ctx;
  for (const slot of columnSlots(xs, halfD)) {
    put(ctx, `column_${slot.side}_${tier}__${pad(slot.seq)}`, {
      shape: {
        form: 'cylinder',
        radius: P.columnRadius,
        height: columnHeight,
        radialSegments: 16,
        axis: 'y',
      },
      position: [slot.x, baseY + columnHeight / 2, slot.z],
      materialKey: 'wood',
    });
    put(ctx, `columnbase_${slot.side}_${tier}__${pad(slot.seq)}`, {
      shape: {
        form: 'cylinder',
        radius: P.columnBaseRadius,
        height: P.columnBaseHeight,
        radialSegments: 16,
        axis: 'y',
      },
      position: [slot.x, baseY + P.columnBaseHeight / 2, slot.z],
      materialKey: 'stone',
    });
  }
}

/**
 * 围护：门与窗。
 *
 * 只做**前后檐**，不做东西两端——两端在两层的四个角上都立着柱与斗拱，硬塞门窗
 * 会穿模。这是「如实简化」，不是漏做；写在注释里而不是留给读代码的人去发现。
 *
 * 尺寸按「开间净宽」算：门取明间的 0.62，窗取次间的 0.5。**不写死成米**——
 * 开间宽度一变，门窗就穿帮。
 */
function sectionEnclosure(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  halfD: number,
  baseY: number,
): void {
  const { P } = ctx;
  const bayCount = xs.length - 1;
  for (let b = 0; b < bayCount; b++) {
    const side = baySideWord(b, bayCount);
    const bayWidth = xs[b + 1] - xs[b];
    const xMid = (xs[b] + xs[b + 1]) / 2;
    // 明间开门（宽），次间开窗（窄）；二层一律开窗，没有门
    const isCenterBay = side === 'c';
    const kind = tier === 'lower' && isCenterBay ? 'door' : 'window';
    const ratio = kind === 'door' ? 0.62 : 0.5;
    const height = kind === 'door' ? P.lowerColumnHeight * 0.66 : P.upperColumnHeight * 0.46;
    const width = bayWidth * ratio;
    const y = baseY + height / 2;

    for (const eave of ['front', 'back'] as const) {
      const sign = eave === 'front' ? 1 : -1;
      put(ctx, `${kind}_${side}_${eave}_${tier}__01`, {
        shape: { form: 'box', size: [width, height, 0.14] },
        position: [xMid, y, sign * (halfD - 0.05)],
        materialKey: kind === 'door' ? 'lacquer' : 'wood',
      });
    }
  }
}

/**
 * 斗拱：四角各一攒转角斗拱 + 中间两列柱头各前后一攒。
 *
 * **排他规则（规范 §4.3）**：转角柱上只放转角斗拱，不放柱头斗拱。因此四角的斗拱
 * 只有 `dougong_se_*` / `dougong_ne_*` 这类转角形式。
 *
 * **一攒就是一个构件**（规范 §5.1：「本项目把整攒斗拱建成一个构件，而不是把斗、拱、
 * 昂拆成独立节点」）。因此这里不做「下斗 / 中拱 / 上斗」的三块叠合——那样会让
 * 一攒变成三个节点，与规范直接冲突。斗拱的层叠感由**上下两层檐下的两圈斗拱**
 * （下檐 / 上檐）与深浅两色材质给出。
 */
function sectionDougong(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  halfD: number,
  baseY: number,
): void {
  const { P } = ctx;
  const shape: ShapeSpec = {
    form: 'box',
    size: [P.dougongWidth, P.dougongHeight, P.dougongDepth],
  };
  const y = baseY + P.dougongHeight / 2;

  for (const corner of CORNERS) {
    const [sx, sz] = CORNER_SIGNS[corner];
    put(ctx, `dougong_${corner}_${tier}__01`, {
      shape,
      position: [sx * xs[xs.length - 1], y, sz * halfD],
      materialKey: 'woodDark',
    });
  }

  for (const eave of ['front', 'back'] as const) {
    const z = eave === 'front' ? halfD : -halfD;
    let seq = 0;
    for (const x of [xs[xs.length - 2], xs[1]]) {
      seq += 1;
      put(ctx, `dougong_c_${eave}_${tier}__${pad(seq)}`, {
        shape,
        position: [x, y, z],
        materialKey: 'woodDark',
      });
    }
  }
}

/**
 * 梁：每开间两根，沿进深方向架设（前檐侧 / 后檐侧）。
 *
 * 命名沿用厅堂的 `beam_<侧>_<檐层>__<序>`。速查表在扩充时补上了檐层段，
 * 因此 `beam_c_lower__01` 与 `beam_c_upper__01` 是两个不同的构件。
 */
function sectionBeams(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  depth: number,
  baseY: number,
): void {
  const { P } = ctx;
  const bayCount = xs.length - 1;
  for (let b = 0; b < bayCount; b++) {
    const side = baySideWord(b, bayCount);
    const xMid = (xs[b] + xs[b + 1]) / 2;
    for (const eave of ['front', 'back'] as const) {
      const sign = eave === 'front' ? 1 : -1;
      put(ctx, `beam_${side}_${tier}__${eave === 'front' ? '01' : '02'}`, {
        shape: { form: 'box', size: [P.beamWidth, P.beamHeight, depth / 2] },
        position: [xMid, baseY + P.beamHeight / 2 - 0.05, (sign * depth) / 4],
        materialKey: 'wood',
      });
    }
  }
}

/**
 * 檩：侧向 × 檐面 × 檐层 × 层号（规范 §4.5 + §5.2.5），三层。
 *
 * 位置按**举折剖面**算出：`t` 是坡面参数（**0 在正脊、1 在檐口**，见 `PURLIN_LAYER_T`
 * 的注释），由 `profileY()` 给出高度。与厅堂同法，只是坡度来自本形制的举高与檐口半深，
 * 且 `t` 的方向与厅堂相反——**层号 → t 只从 `PURLIN_LAYER_T` 取**，不在这里手写。
 */
function sectionPurlins(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  eaveHalfD: number,
  eaveY: number,
  ridgeY: number,
): void {
  const { P } = ctx;
  const purlinInset = P.roofThickness / 2 + P.rafterHeight + P.purlinRadius;
  const layers = [1, 2, 3];
  for (const side of ['e', 'c', 'w'] as const) {
    const seg = sideSegmentX(side, xs);
    if (seg === null) continue;
    const [xa, xb] = seg;
    for (const eave of ['front', 'back'] as const) {
      const sign = eave === 'front' ? 1 : -1;
      for (const layer of layers) {
        const t = PURLIN_LAYER_T[layer];
        put(ctx, `purlin_${side}_${eave}_${tier}_${layer}`, {
          shape: {
            form: 'cylinder',
            radius: P.purlinRadius,
            height: xb - xa,
            radialSegments: 12,
            axis: 'x',
          },
          position: [
            (xa + xb) / 2,
            profileY(t, ridgeY, eaveY, P.riseProfile) + purlinInset,
            sign * eaveHalfD * t,
          ],
          materialKey: 'wood',
        });
      }
    }
  }
}

/**
 * 椽：四个「侧向 × 檐面」组合 × 每侧若干根（规范 §4.6）。
 *
 * 与厅堂的唯一差别：**坡度取举折剖面在该处的切线**，而不是整坡一个角。
 * 「举折」能在画面上被看出来，靠的就是这一步。
 *
 * ── 倾角的符号（规范 §8.4 约束 2 的一个具体落点）─────────────────────
 *
 * `rotX` 用厅堂已经定死的那一套：**正值表示「+Z 一端向下」**（见
 * `generate-hall.ts` 的 `slopeRotX()`）。厅堂前后坡共用一条公式，符号由 `s` 带出来。
 *
 * 这里不能直接照抄那条公式，因为 `profileY()` 的 `t` 方向与厅堂相反（§`PURLIN_LAYER_T`），
 * 求出的切线斜率天然**差一个负号**。第一版就是漏了这一步，结果四坡的椽**全部朝反方向
 * 倾斜**——画面上屋面成了 V 形，而构件名、数量、包围盒全都正常。
 * 因此这里求的是「斜率的绝对值」，方向显式由檐面决定，不再依赖 `t` 的取向。
 */
function sectionRafters(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  xs: number[],
  eaveHalfD: number,
  eaveY: number,
  ridgeY: number,
): void {
  const { P } = ctx;
  const tMid = (T_AT_RIDGE + T_AT_EAVE) / 2;
  const dt = 1e-4;
  const y0 = profileY(tMid - dt, ridgeY, eaveY, P.riseProfile);
  const y1 = profileY(tMid + dt, ridgeY, eaveY, P.riseProfile);
  // 斜率的**大小**：剖面在 tMid 处每前进 1 m 水平距离下降多少
  const slope = Math.abs(Math.atan2(y1 - y0, 2 * dt * eaveHalfD));
  const midY = profileY(tMid, ridgeY, eaveY, P.riseProfile) + P.rafterHeight;

  for (const eave of ['front', 'back'] as const) {
    const sign = eave === 'front' ? 1 : -1;
    for (const side of ['e', 'w'] as const) {
      const x0 = side === 'e' ? xs[xs.length - 2] : xs[0];
      const x1 = side === 'e' ? xs[xs.length - 1] : xs[1];
      for (let i = 1; i <= P.rafterCountPerSide; i++) {
        const f = (i - 0.5) / P.rafterCountPerSide;
        put(ctx, `rafter_${side}_${eave}_${tier}__${pad(i)}`, {
          shape: { form: 'box', size: [P.rafterWidth, P.rafterHeight, eaveHalfD] },
          position: [x0 + f * (x1 - x0), midY, sign * eaveHalfD * tMid],
          // 前檐：+Z 端向下（rotX > 0）；后檐镜像
          rotX: sign > 0 ? slope : -slope,
          materialKey: 'wood',
        });
      }
    }
  }
}

// ═════════════════════════════════════════════════════════════════
// 三、屋面（四面坡腰檐 / 歇山）
// ═════════════════════════════════════════════════════════════════

/**
 * 四面坡屋面（「庑殿」式）—— 下层的腰檐用它。
 *
 * ── 构造方式：把每个坡面沿坡向切成若干「带」──────────────────────────
 *
 * 每个坡面不是一块平板，而是 `EAVE_SEGMENTS` 块小板的拼接。理由有两个，缺一不可：
 *
 *  1. **举折是一条曲线**。一块平板只能表达直线坡；切成带之后，每块的四个角各自
 *     落在曲线上，拼起来就是折线——这正是「举折」在画面上被看出来的方式。
 *  2. **翼角在檐口带里**。起翘量 `wingLift()` 随 `t³` 衰减，切带之后最下面那一带
 *     翘得最明显，上面几带几乎水平。**一块整板做不到这个衰减**：它的四个角只能
 *     共用一个起翘量，结果是整坡一起抬起（像把屋顶掀起来），而不是檐口翻翘。
 *
 * ── 顶点的绕向与法线 ──────────────────────────────────────────────────
 *
 * 每个带的多边形按「从屋脊到檐口、自西向东」给出。东西两侧的坡面顶点顺序会与
 * 前后坡相反，`plateFromWorld()` 里的 Newell 法向归一化会把它们统一——**这一步
 * 不能省**，否则东侧坡面的法线朝内，渲染出来是黑的。
 */
function sectionHipRoof(
  ctx: Ctx,
  tier: 'lower' | 'upper',
  ridgeHalfW: number,
  eaveHalfW: number,
  eaveHalfD: number,
  eaveY: number,
  ridgeY: number,
): void {
  const { P } = ctx;
  const q = P.riseProfile;
  const rise = P.upturnRise;
  const seg = EAVE_SEGMENTS;
  const cols = 2;

  /**
   * 坡面上的一点。
   *
   * `dir` 是坡面朝向：'front' / 'back' 是前后坡（沿 ±Z 展开），
   * 'e' / 'w' 是两端坡（沿 ±X 展开）。
   * `t` 从屋脊 (0) 到檐口 (1)；`s` 沿檐口方向从 -1 到 +1。
   */
  const pt = (dir: 'front' | 'back' | 'e' | 'w', t: number, s: number): Vec3 => {
    const y = profileY(t, ridgeY, eaveY, q) + wingLift(t, s, rise);
    if (dir === 'front' || dir === 'back') {
      const sign = dir === 'front' ? 1 : -1;
      // 前后坡在 x 方向的半宽随 t 变化：脊处是 ridgeHalfW，檐口处是 eaveHalfW
      const halfX = ridgeHalfW + (eaveHalfW - ridgeHalfW) * t;
      return [s * halfX, y, sign * eaveHalfD * t];
    }
    const sign = dir === 'e' ? 1 : -1;
    const halfZ = ridgeHalfW + (eaveHalfD - ridgeHalfW) * t;
    return [sign * eaveHalfW * t, y, s * halfZ];
  };

  for (const dir of ['front', 'back', 'e', 'w'] as const) {
    for (let i = 0; i < seg; i++) {
      const t0 = i / seg;
      const t1 = (i + 1) / seg;
      for (let c = 0; c < cols; c++) {
        const s0 = -1 + (2 * c) / cols;
        const s1 = -1 + (2 * (c + 1)) / cols;
        const { shape, position } = plateFromWorld(bandPolygon(pt.bind(null, dir), t0, t1, s0, s1), P.roofThickness);
        put(ctx, `roof_${dir}_${tier}__${pad(i * cols + c + 1)}`, {
          shape,
          position,
          materialKey: 'roofTile',
        });
      }
    }
  }

  // ── 戗脊：从屋脊端点（端坡的顶点）斜下到四个檐角 ──────────────────
  //
  // 「戗脊」在庑殿顶上是四条斜脊，把四个坡面分隔开。它是**斜的**，
  // 因此不能用 box + rotX 拼——这里用一块窄长的 `plate` 直接给出两端点，
  // 让它自己贴在对角线上。这也是 `plate` 存在的第二个理由（第一个是屋面）。
  for (const corner of CORNERS) {
    const [sx, sz] = CORNER_SIGNS[corner];
    const ridgePt: Vec3 = [0, ridgeY, 0];
    const eavePt = pt(sz > 0 ? 'front' : 'back', 1, sx);
    put(ctx, `hipridge_${corner}_${tier}__01`, {
      ...ridgePlate(ridgePt, eavePt, 0.16, P.roofThickness * 0.9, 0.18),
      materialKey: 'tileDark',
    });
    // 翼角：檐角上翻的那一块。**只放在檐口处**（不沿脊走），
    // 顶点由 pt() 在 t≈1 处取，因此它天然跟着 wingLift 抬起来。
    put(ctx, `upturn_${corner}_${tier}__01`, {
      ...wingPlate(pt, sz > 0 ? 'front' : 'back', sx, sz, eaveHalfW, eaveHalfD, rise),
      materialKey: 'tileDark',
    });
  }
}

/**
 * 斜向构件：给两个端点，造一块沿着它们的窄板。
 *
 * `rotX` 只能表达「绕 X 轴倾斜」，而戗脊是**在水平面里也有斜度**的（走向是对角线）。
 * 用一个 `plate` 直接给四角，两个轴上的斜度一次到位，且不需要给运行时的旋转加维度。
 */
function ridgePlate(
  a: Vec3,
  b: Vec3,
  halfWidth: number,
  thickness: number,
  halfLen: number,
): { shape: ShapeSpec; position: Vec3 } {
  void halfLen;
  // 走向的单位向量（水平投影）
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  const len = Math.max(Math.hypot(dx, dz), 1e-6);
  // 水平面内的法向（垂直于走向），用它把窄板加宽
  const nx = (-dz / len) * halfWidth;
  const nz = (dx / len) * halfWidth;
  const polygon: Vec3[] = [
    [a[0] + nx, a[1], a[2] + nz],
    [b[0] + nx, b[1], b[2] + nz],
    [b[0] - nx, b[1], b[2] - nz],
    [a[0] - nx, a[1], a[2] - nz],
  ];
  const { shape, position } = plateFromWorld(polygon, thickness, 'y');
  return { shape, position };
}

/**
 * 翼角：檐角上翻处的一块小板。
 *
 * 取檐口带上**角部那一格**的四个角（t 从 0.82 到 1，s 从 0.72 到 1），
 * 略抬高一点，作为「角梁 + 翘起的檐口」的示意。**它不是屋面的一部分**
 * （屋面已经含了相同的顶点），而是叠在屋面上的一层装饰件——这样它能被单独选中、
 * 单独高亮，用于讲解「飞檐翘角」这一讲。
 */
function wingPlate(
  pt: (dir: 'front' | 'back' | 'e' | 'w', t: number, s: number) => Vec3,
  dir: 'front' | 'back',
  sx: number,
  sz: number,
  eaveHalfW: number,
  eaveHalfD: number,
  rise: number,
): { shape: ShapeSpec; position: Vec3 } {
  void eaveHalfW;
  void eaveHalfD;
  const s0 = sx > 0 ? 0.7 : -1;
  const s1 = sx > 0 ? 1 : -0.7;
  const lift = rise * 0.28;
  const polygon = bandPolygon(pt.bind(null, dir), 0.8, 1, s0, s1).map(
    (p): Vec3 => [p[0], p[1] + lift, p[2] + (sz > 0 ? 0.05 : -0.05)],
  );
  const { shape, position } = plateFromWorld(polygon, 0.12, 'y');
  return { shape, position };
}

// ═════════════════════════════════════════════════════════════════
// 四、平座与栏杆
// ═════════════════════════════════════════════════════════════════

/**
 * 平座：腰檐之上的一圈楼板，上层柱站在它上面。
 *
 * 平座比台基薄（`platformThickness`），且**略微挑出上层柱列**——这是它的形制特征：
 * 平座要挑到与腰檐檐口相称的位置，人站在上面能凭栏远眺。挑出的量由
 * `platformMargin` 控制。
 *
 * 它是**单一整体**（与台基同理），不加定位词。
 */
function sectionPlatform(ctx: Ctx): void {
  const { P } = ctx;
  const width = ctx.upperHalfW * 2 + 2 * P.platformMargin;
  const depthZ = ctx.upperHalfD * 2 + 2 * P.platformMargin;
  const y = levelOfPlatform(ctx);
  put(ctx, 'platform', {
    shape: { form: 'box', size: [width, P.platformThickness, depthZ] },
    position: [0, y - P.platformThickness / 2, 0],
    materialKey: 'wood',
  });
}

/**
 * 平座顶面高度。
 *
 * **只在这里算一次**：平座楼板的顶面、上层柱的柱脚、栏杆的基准高度都是同一个面。
 * 三处各算一遍迟早会漂——而「栏杆浮在楼板上方 2 厘米」这种偏差在画面上看得出来，
 * 却极难定位。`levels.platformTop` 是那个唯一的值。
 */
function levelOfPlatform(ctx: Ctx): number {
  return ctx.levels.platformTop;
}

/**
 * 栏杆：平座四周的勾栏，四段（前 / 后 / 东 / 西）各自分成若干间。
 *
 * **分间的方式与柱列对齐**：前后檐按下层柱列的中点分间，东西两端按进深等分。
 * 不硬编码数量——开间数一改，栏杆跟着改。
 *
 * 每间由「扶手 + 若干望柱」组成：扶手是一根横木，望柱是两根短立柱（两端各一）。
 * 望柱只做**每间的两端**而不是密排，是为了让构件数可控；密排会让构件数翻倍，
 * 而画面上看不出差别（望柱在栏杆高度上本来就很细）。
 */
function sectionRailing(ctx: Ctx): void {
  const { P } = ctx;
  const railY = levelOfPlatform(ctx);
  const halfW = (ctx.upperHalfW * 2 + 2 * P.platformMargin) / 2;
  const halfZ = (ctx.upperHalfD * 2 + 2 * P.platformMargin) / 2;
  const t = P.railingThickness;
  const h = P.railingHeight;

  /**
   * 一段栏杆 = 一根扶手 + 两根望柱，三者都挂在这一段的**间号**之下。
   *
   * 望柱用 `railing_<定位>__01` 与 `__02`（段内第几根），扶手用 `railing_<定位>_top`。
   * `_top` 是一个定位词（不是序号），因此「扶手」与「望柱」在名字上就分得开——
   * 这正是给 `railing` 开一组数字定位词的理由（见 vocabulary.ts 的注释）。
   */
  const run = (locator: string, from: Vec3, to: Vec3, seq: number): void => {
    const base = `railing_${locator}_${seq}`;
    const midX = (from[0] + to[0]) / 2;
    const midZ = (from[2] + to[2]) / 2;
    const len = Math.hypot(to[0] - from[0], to[2] - from[2]);
    const alongX = Math.abs(to[0] - from[0]) >= Math.abs(to[2] - from[2]);
    // 扶手：横木一根，架在两望柱之上
    put(ctx, `${base}_top`, {
      shape: alongX
        ? { form: 'box', size: [len, t * 0.7, t] }
        : { form: 'box', size: [t, t * 0.7, len] },
      position: [midX, railY + h, midZ],
      materialKey: 'lacquer',
    });
    // 望柱：两端各一根，序列在段内
    for (const [i, p] of [from, to].entries()) {
      put(ctx, `${base}__${pad(i + 1)}`, {
        shape: { form: 'box', size: [t, h, t] },
        position: [p[0], railY + h / 2, p[2]],
        materialKey: 'lacquer',
      });
    }
  };

  // 前后檐：按上层柱列分间（与柱位对齐，天然跟随开间数）
  for (const eave of ['front', 'back'] as const) {
    const sign = eave === 'front' ? 1 : -1;
    const xs = ctx.upperColumnXs;
    for (let b = 0; b < xs.length - 1; b++) {
      run(`c_${eave}`, [xs[b], railY, sign * halfZ], [xs[b + 1], railY, sign * halfZ], b + 1);
    }
  }

  // 东西两端：各分两间（上层平面收进之后只剩两列柱位，等分即可）
  for (const side of ['e', 'w'] as const) {
    const sign = side === 'e' ? 1 : -1;
    const ends: Array<{ eave: 'front' | 'back'; sign2: number }> = [
      { eave: 'front', sign2: 1 },
      { eave: 'back', sign2: -1 },
    ];
    for (const [i, { eave, sign2 }] of ends.entries()) {
      run(
        `${side}_${eave}`,
        [sign * halfW, railY, 0],
        [sign * halfW, railY, sign2 * halfZ],
        i + 1,
      );
    }
  }
}

// ═════════════════════════════════════════════════════════════════
// 六、上檐：歇山（含正脊、垂脊、山花、宝顶）
// ═════════════════════════════════════════════════════════════════

/**
 * 上檐的歇山屋面。
 *
 * ── 歇山与庑殿的差别，以及本实现怎么处理它 ────────────────────────────
 *
 * **形制上的差别**是明确的：庑殿的四条坡面都直通正脊；歇山的两端坡面只升到
 * 「博脊」就要停住，其上立着一面**垂直的三角形山花**，山花的顶尖就是正脊的两端。
 * 正是这面垂直的山花让歇山有了「半个悬山套在庑殿上」的轮廓。
 *
 * **本实现的处理**：屋面四坡仍按「四坡直通顶部」生成（与 `sectionHipRoof` 同一套
 * 带式构造，举折与翼角一并生效），另在两端各加一面**垂直的三角山花**贴在坡面上方，
 * 山花的斜边即垂脊。这是一个**刻意的简化**——严格的歇山要把前后坡裁出缺口、
 * 另铺两块端坡，构件拓扑与命名都要再扩一层，而画面上得到的差别主要是檐下那几
 * 厘米的交接方式。
 *
 * 这条取舍与规范 §8.3 的「可替换性声明」是同一个立场：**产出的是简化示意形制，
 * 服务于功能验证与教学演示**。写在这里，是为了让答辩时被问到「你的歇山做得准吗」
 * 有一个如实、具体的答案，而不是含糊过去。
 *
 * 值得说明的是：**山花与垂脊都是独立构件、有独立的语义**，因此「把东山花换成西山花」
 * 「把东南垂脊换成西南垂脊」这类重定向演示在本形制上照样成立——形制简化的程度
 * 不影响本项目的核心机制。
 */
function sectionXieshanRoof(ctx: Ctx): void {
  const { P, levels } = ctx;
  const q = P.riseProfile;
  const rise = P.upturnRise * 0.85;
  const seg = EAVE_SEGMENTS;
  const cols = 2;

  const ridgeHalfX = ctx.upperHalfW * 0.42;
  const ridgeHalfZ = ctx.upperHalfD * 0.22;
  const eaveHalfW = ctx.upperEaveHalfW;
  const eaveHalfD = ctx.upperEaveHalfD;
  const ridgeY = levels.upperRidgeY;
  const eaveY = levels.upperEaveY;

  const pt = (dir: 'front' | 'back' | 'e' | 'w', t: number, s: number): Vec3 => {
    const y = profileY(t, ridgeY, eaveY, q) + wingLift(t, s, rise);
    if (dir === 'front' || dir === 'back') {
      const sign = dir === 'front' ? 1 : -1;
      const halfX = ridgeHalfX + (eaveHalfW - ridgeHalfX) * t;
      return [s * halfX, y, sign * eaveHalfD * t];
    }
    const sign = dir === 'e' ? 1 : -1;
    const halfZ = ridgeHalfZ + (eaveHalfD - ridgeHalfZ) * t;
    return [sign * eaveHalfW * t, y, s * halfZ];
  };

  // ── 四坡屋面（带式，举折 + 翼角）──────────────────────────────
  for (const dir of ['front', 'back', 'e', 'w'] as const) {
    for (let i = 0; i < seg; i++) {
      const t0 = i / seg;
      const t1 = (i + 1) / seg;
      for (let c = 0; c < cols; c++) {
        const s0 = -1 + (2 * c) / cols;
        const s1 = -1 + (2 * (c + 1)) / cols;
        const { shape, position } = plateFromWorld(
          bandPolygon(pt.bind(null, dir), t0, t1, s0, s1),
          P.roofThickness,
        );
        put(ctx, `roof_${dir}_upper__${pad(i * cols + c + 1)}`, { shape, position, materialKey: 'roofTile' });
      }
    }
  }

  // ── 正脊（上檐）：单一整体，不参与同类替换 ─────────────────────
  put(ctx, 'ridge_upper', {
    shape: { form: 'box', size: [ridgeHalfX * 2 + 0.5, P.ridgeHeight, P.ridgeWidth] },
    position: [0, ridgeY + P.ridgeHeight / 2, 0],
    materialKey: 'ridge',
  });

  // ── 垂脊 / 戗脊：四条，自正脊端斜下到檐角 ────────────────────
  for (const corner of CORNERS) {
    const [sx, sz] = CORNER_SIGNS[corner];
    const top: Vec3 = [sx * ridgeHalfX, ridgeY, sz * ridgeHalfZ];
    const bottom = pt(sz > 0 ? 'front' : 'back', 1, sx);
    put(ctx, `hipridge_${corner}_upper__01`, {
      ...ridgePlate(top, bottom, 0.15, P.roofThickness * 0.85, 0.2),
      materialKey: 'tileDark',
    });
    put(ctx, `upturn_${corner}_upper__01`, {
      ...wingPlate(pt, sz > 0 ? 'front' : 'back', sx, sz, eaveHalfW, eaveHalfD, rise),
      materialKey: 'tileDark',
    });
  }

  // ── 山花：两端各一面垂直三角面（歇山的形制标志）────────────────
  //
  // 底边取「坡面在 x = ±gableX 处的高度」与正脊之间的那一段：
  //   gableX 略在正脊端之内，山花因此稍微内收（收山），正脊两端露在它之外。
  const gableX = ridgeHalfX + 0.18;
  const gableHalfZ = ridgeHalfZ + (eaveHalfD - ridgeHalfZ) * 0.12;
  const baseY = ridgeY - P.upperRise * 0.34;
  for (const side of ['e', 'w'] as const) {
    const sign = side === 'e' ? 1 : -1;
    const polygon: Vec3[] = [
      [sign * gableX, baseY, -gableHalfZ],
      [sign * gableX, baseY, gableHalfZ],
      [sign * gableX, ridgeY + 0.04, 0],
    ];
    const { shape, position } = plateFromWorld(polygon, P.ridgeWidth * 0.55, 'x');
    put(ctx, `gable_${side}_upper`, { shape, position, materialKey: 'wall' });
  }

  // ── 宝顶：正脊中央的脊饰，收顶 ────────────────────────────────
  //
  // **只做一件**（规范 §5.1 的 `finial` 是单件构件，不进可替换表）。现实中的宝顶
  // 是「座 + 珠」一叠，但本形制的构件粒度到「一攒/一件」为止（与斗拱同理），
  // 再拆一层就要给它开定位词，而词表里 `finial` 没有定位词可用。
  put(ctx, 'finial', {
    shape: { form: 'sphere', radius: P.finialRadius, widthSegments: 16, heightSegments: 12 },
    position: [0, ridgeY + P.ridgeHeight + P.finialHeight * 0.62, 0],
    materialKey: 'gold',
  });
}
