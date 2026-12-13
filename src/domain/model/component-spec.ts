/**
 * 构件几何规格 —— 形状、材质键、以及「形状 → 包围盒」的算法
 *
 * **这个文件存在的理由是「单一真源」**：形状与材质键原先定义在 `generate-hall.ts`
 * 里。当第二个形制（重檐歇山楼阁，`generate-pavilion.ts`）出现时，如果它也自己写
 * 一份 ShapeSpec 与 aabbOf，那么「同一个形状在两处的包围盒算法」就成了两个地方
 * 各写一遍的不变量——正是本项目最警惕的失败模式（见 `framing.ts` 的注释）。
 *
 * 因此把这三样东西**唯一地**放在这里：
 *  1. `ShapeSpec`：形状的纯数据描述（不碰 three，符合规范 §8.4 约束 2）；
 *  2. `MaterialKey`：材质键（运行时映射到具体材质）；
 *  3. `halfExtents()` / `aabbOf()`：形状 → 半尺寸 / 包围盒。**唯一的一份实现**。
 *
 * 本文件属 L3 领域层，**不得 import three**（约束 C-1）。
 */
import type { Aabb, Vec3 } from '../types/geometry.ts';
import type { ComponentId, ComponentSemantics } from '../types/component.ts';
import { deriveComponentId, deriveSemantics } from '../naming/naming.ts';

/** 圆柱/棱柱的轴向（运行时据此设旋转；领域层不碰 three） */
export type Axis = 'x' | 'y' | 'z';

/** 几何形状描述（纯数据，由运行时层翻译成 THREE 几何体） */
export type ShapeSpec =
  | { form: 'box'; size: Vec3 }
  | { form: 'cylinder'; radius: number; height: number; radialSegments: number; axis: Axis }
  /** 三棱柱：底面沿 Z 展开、高沿 Y、厚度沿 X。用于悬山山墙 */
  | { form: 'prism'; base: number; height: number; thickness: number }
  | { form: 'sphere'; radius: number; widthSegments: number; heightSegments: number }
  /**
   * 平面多边形薄板（**屋面、山花、翼角**用它）。
   *
   * ── 为什么需要它，以及为什么它的坐标写在世界系 ────────────────────────
   *
   * 悬山厅堂的屋面是一块斜放的 `box`，能用「位置 + 绕 X 倾角」描述。歇山/攒尖的
   * 屋面不是矩形：正脊方向与檐口方向长度不同、四条戗脊是斜线、举折让坡面呈折线，
   * 用旋转的盒子拼会在**转角处留下三角缺口或重叠**——而转角正是飞檐翘角最显眼的
   * 地方，缺口一眼就能看出。
   *
   * 所以这里直接给多边形顶点。`polygon` 是**相对 `position`（质心）** 的坐标，
   * 与其它形状保持同一套约定（`position` 恒为构件中心），因此 `aabbOf()` 仍然只需要
   * 「质心 + 局部范围」两件事。顶点的 `y` / `z` 由生成器按举折曲线算出，
   * 运行时只负责拉伸成有厚度的板——**曲线的形状算在领域层**，与规范 §8.4 约束 2 一致
   * （「坡度算在领域层，运行层原样施加」这条纪律在 `generate-hall.ts` 的注释里已有先例）。
   *
   * 顶点数 3（三角形，如山花）或 4（四边形，如屋面）均可；运行时按扇形三角化。
   *
   * **顶点可以不在同一平面内**。屋面要做出「檐口在四角翘起」的曲面，而四角翘起
   * 的低带板就是一块扭曲的四边形。运行时以质心为扇心三角化，扭曲的四边形会被
   * 折成几片小三角面——视觉上正是「坡面在角部柔和地翻起来」，且**确定**。
   * 若强行要求共面，翘角就只能靠额外的小构件去凑，反而更假。
   */
  | { form: 'plate'; polygon: Vec3[]; thickness: number; thicknessAxis?: Axis };

/** 材质键。运行时 `createMaterials()` 是它唯一的映射处。 */
export type MaterialKey =
  | 'stone'
  | 'wood'
  | 'woodDark'
  | 'roofTile'
  | 'wall'
  | 'ridge'
  /** 压暗的瓦色：博脊、垂脊、瓦垄，与屋面区分开 */
  | 'tileDark'
  /** 门窗木作（朱红），古建的彩画主色 */
  | 'lacquer'
  /** 宝顶、脊饰的金 */
  | 'gold';

/** 一个生成出来的构件 */
export interface GeneratedComponent {
  id: ComponentId;
  /** 节点名，与规范 §3 一致 */
  nodeName: string;
  semantics: ComponentSemantics;
  shape: ShapeSpec;
  /** 中心位置（世界坐标）。`plate` 的 `polygon` 是相对本点的坐标。 */
  position: Vec3;
  /**
   * 绕 X 轴的旋转（弧度）。坡屋面与椽靠它倾斜。
   *
   * **在领域层算好、由运行时原样施加**，而不是让运行时自己推——否则预览脚本、
   * 测试脚本、渲染器各自算一遍，三处一旦不一致就会出现「测试通过但画面是错的」
   * 这类最难查的问题。这正是 §8.4 约束 2「不依赖渲染」的应有之义。
   *
   * `plate` 不用本字段（它的朝向写在顶点里），恒为 0。
   */
  rotX: number;
  /** 构件的世界包围盒（已计入 rotX / polygon），供求解器做遮挡判断 */
  aabb: Aabb;
  /** 材质键，运行时映射到具体材质 */
  materialKey: MaterialKey;
}

/** 构件的构造输入（id / 语义 / aabb 由 `pushComponent` 补上） */
export interface MakeComponentInput {
  shape: ShapeSpec;
  position: Vec3;
  materialKey: MaterialKey;
  rotX?: number;
}

/**
 * 生成器的产出（两个形制共用）。
 *
 * **`params` 是泛型**：厅堂与楼阁的参数表字段完全不同（楼阁有檐层、平座、宝顶，
 * 厅堂没有）。若这里写死成 `HallParams`，楼阁就得强转或另立一个几乎相同的接口，
 * 而「几乎相同」正是本项目最警惕的东西——两份定义迟早会漂。
 *
 * 形制各自在此之上补自己的派生量（厅堂补 `columnXs`/`eaveZs`，楼阁补各层层高），
 * 但**这四个字段的语义对所有形制一致**：产物名、参数、构件表、总包围盒。
 */
export interface GeneratedModelBase<P = unknown> {
  prefix: string;
  /**
   * 模型文件名。
   *
   * 注意：产物是**几何 JSON** 而不是 .glb —— 规范 §8.4 约束 2 要求生成器不依赖渲染，
   * 而 GLB 导出需要 GLTFExporter（要 DOM/WebGL）。JSON 让整条链在 Node 下可跑、
   * 可被测试脚本直接读取。语义文件的 `model` 字段与本字段一致（规范 §6.3）。
   */
  fileName: string;
  params: P;
  components: GeneratedComponent[];
  bounds: Aabb;
}

/**
 * 造一个构件并压入 `sink`。
 *
 * **`aabb` 先填占位、由 `finalizeComponents()` 统一覆盖**：形状算完之后才能算包围盒，
 * 而在这里算会让「先 push 再改 aabb」的中间状态暴露给调用方。占位值恒为零盒，
 * 任何「用了没 finalize 的构件」都表现为「包围盒缩在原点」，一眼可辨。
 */
export function pushComponent(
  sink: GeneratedComponent[],
  prefix: string,
  nodeName: string,
  input: MakeComponentInput,
): void {
  sink.push({
    id: deriveComponentId(prefix, nodeName),
    nodeName,
    semantics: deriveSemantics(nodeName),
    shape: input.shape,
    position: input.position,
    rotX: input.rotX ?? 0,
    aabb: { min: [0, 0, 0], max: [0, 0, 0] }, // 稍后由 finalizeComponents 覆盖
    materialKey: input.materialKey,
  });
}

/** 算完所有包围盒，返回新数组。**生成器必须以它收尾**，否则 aabb 是占位值。 */
export function finalizeComponents(components: GeneratedComponent[]): GeneratedComponent[] {
  return components.map((c) => ({ ...c, aabb: aabbOf(c) }));
}

/** 全部构件的总包围盒 */
export function boundsOf(components: GeneratedComponent[]): Aabb {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const c of components) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], c.aabb.min[i]);
      max[i] = Math.max(max[i], c.aabb.max[i]);
    }
  }
  return { min, max };
}

/**
 * 由形状、位置与倾角推出包围盒（含 rotX，供求解器做遮挡判断）。
 *
 * `plate` 是唯一不看 `rotX` 的形状：它的朝向已经在顶点里，且 `position` 是质心，
 * 因此直接「质心 + 顶点范围」即可，再按板厚向外扩一点（**保守扩大**——求解器的
 * 遮挡判断宁可多算一层遮挡，也不要漏掉一层）。
 */
export function aabbOf(c: GeneratedComponent): Aabb {
  const [cx, cy, cz] = c.position;
  if (c.shape.form === 'plate') {
    const half = plateExtent(c.shape.polygon, c.shape.thickness / 2, c.shape.thicknessAxis ?? 'y');
    return { min: [cx - half[0], cy - half[1], cz - half[2]], max: [cx + half[0], cy + half[1], cz + half[2]] };
  }

  const h = halfExtents(c.shape);
  if (c.rotX === 0) {
    return { min: [cx - h[0], cy - h[1], cz - h[2]], max: [cx + h[0], cy + h[1], cz + h[2]] };
  }
  // 绕 X 旋转：只需在 (y, z) 平面里取旋转后矩形的最小/最大
  const cos = Math.cos(c.rotX);
  const sin = Math.sin(c.rotX);
  const yz: Array<[number, number]> = [
    [-h[1], -h[2]],
    [-h[1], h[2]],
    [h[1], -h[2]],
    [h[1], h[2]],
  ].map(([y, z]) => [y * cos - z * sin, y * sin + z * cos]);
  const ys = yz.map((p) => p[0]);
  const zs = yz.map((p) => p[1]);
  return {
    min: [cx - h[0], cy + Math.min(...ys), cz + Math.min(...zs)],
    max: [cx + h[0], cy + Math.max(...ys), cz + Math.max(...zs)],
  };
}

/** 形状的半尺寸（不含位置与倾角） */
export function halfExtents(shape: ShapeSpec): Vec3 {
  switch (shape.form) {
    case 'box':
      return [shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2];
    case 'cylinder':
      // 圆柱按轴向上展开求包围盒
      if (shape.axis === 'y') return [shape.radius, shape.height / 2, shape.radius];
      if (shape.axis === 'x') return [shape.height / 2, shape.radius, shape.radius];
      return [shape.radius, shape.radius, shape.height / 2];
    case 'prism':
      return [shape.thickness / 2, shape.height / 2, shape.base / 2];
    case 'sphere':
      return [shape.radius, shape.radius, shape.radius];
    case 'plate':
      return plateExtent(shape.polygon, shape.thickness / 2, shape.thicknessAxis ?? 'y');
  }
}

/**
 * 多边形顶点相对质心的分量最大值，再按板厚沿 `axis` 向外扩 `pad`。
 *
 * **厚度只加到它自己的那一个轴上**：板厚 0.1 m 的屋面若把三个轴都扩 0.05，
 * 水平方向也会虚胖 0.05——求解器据此判遮挡时会以为屋面比实际宽，
 * 「从檐下看构件」这类镜头会被误判成「被挡住」。
 */
function plateExtent(polygon: Vec3[], pad: number, axis: Axis): Vec3 {
  const out: Vec3 = [0, 0, 0];
  for (const p of polygon) {
    for (let i = 0; i < 3; i++) out[i] = Math.max(out[i], Math.abs(p[i]));
  }
  const idx = axis === 'x' ? 0 : axis === 'z' ? 2 : 1;
  out[idx] += pad;
  return out;
}

// ── 供生成器使用的多边形工具 ─────────────────────────────────────

/**
 * 多边形质心（顶点数加权，与面积无关——作为 `position` 足够，且不会因凹多边形出错）
 */
export function polygonCentroid(polygon: Vec3[]): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (const p of polygon) {
    c[0] += p[0];
    c[1] += p[1];
    c[2] += p[2];
  }
  const n = Math.max(polygon.length, 1);
  return [c[0] / n, c[1] / n, c[2] / n];
}

/**
 * 多边形的 Newell 法向（对非平面多边形也成立，且不要求凸）。
 *
 * 用它而不是「取前三个顶点的叉积」：本项目的屋面**可以是不共面的**
 * （翼角让四角翘起），前三点的叉积在这种板上会给出一个明显偏掉的方向。
 */
export function polygonNormal(polygon: Vec3[]): Vec3 {
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [nx, ny, nz];
}

const AXIS_VEC: Record<Axis, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/**
 * 把世界坐标的多边形转成 `plate` 形状 + 质心位置。
 *
 * 生成器算屋面时手上是**世界坐标**的几个角（举折曲线上的点），而构件约定要求
 * `position` 是中心、`polygon` 是相对坐标。这个转换只做减法，放在这里是为了
 * 让生成器不重复写「减质心」这一步——写四次就会有一处忘了减。
 *
 * ── 这里还顺手做了两件必须做对的事 ────────────────────────────────────
 *
 * 1. **绕向归一化**：把多边形调成「Newell 法向朝向 `thicknessAxis` 的正方向」。
 *    翼角与四条脊的多边形是用符号翻转生成的（东/西 × 前/后），翻转之后顶点环
 *    方向会反——不归一化的话，`computeVertexNormals()` 会让上表面的法线朝下，
 *    表现为「这块板从上面看是黑的」。让它在这里定死，生成器就不必逐个检查绕向。
 *
 * 2. **`thicknessAxis` 由调用方指定**：屋面与山花的板厚方向不同（屋面沿 ±Y、
 *    山花沿 ±X），而**领域层比运行时更清楚哪一个是「厚度方向」**，所以在这里写明，
 *    而不是让运行时去猜。
 */
export function plateFromWorld(
  polygon: Vec3[],
  thickness: number,
  thicknessAxis: Axis = 'y',
): { shape: ShapeSpec; position: Vec3 } {
  const c = polygonCentroid(polygon);
  const local = polygon.map((p): Vec3 => [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);

  const n = polygonNormal(local);
  const axis = AXIS_VEC[thicknessAxis];
  const dot = n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2];
  const ordered = dot < 0 ? [...local].reverse() : local;

  return {
    shape: { form: 'plate', polygon: ordered, thickness, thicknessAxis },
    position: c,
  };
}
