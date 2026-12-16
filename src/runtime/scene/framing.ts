/**
 * L2 运行时 · 取景与落地的纯函数内核
 *
 * **为什么从 `viewport.ts` 里拆出来**：`Viewport` 的构造函数要一个 DOM 容器和一个
 * WebGL 上下文，因此在 Node 下（vitest 的默认环境）根本 new 不出来——整个「取景」
 * 逻辑于是处在测试盲区里。而它恰恰是最容易错的一层：**第一版把「居中」写成
 * `root.position.sub(center)`，连 y 一起减掉，模型下沉半个身高、下半截埋进地面**，
 * 作者的反馈是「导入后只能看见上一半」。这个 bug 表面上是渲染问题，实际上是
 * 一处纯数学错误，本该被一条单测拦住。
 *
 * 拆出来之后分工是干净的：
 *  - `seatForFraming()` 管**模型自己**（该不该落地、在平面方向居中），要碰 Object3D；
 *  - `solveFraming()` 管**相机与阴影相机**（注视点、机位、近远裁面、距离夹取），
 *    只吃三个数字，连 three 都不引。
 *
 * 两者都**不引用任何渲染器**，因此 `framing.test.ts` 可以在 Node 下直接跑。
 */
import * as THREE from 'three';

/** 一个 AABB 的三边长度。用元组而不是 `THREE.Vector3`，好让 `solveFraming` 保持零依赖。 */
export type FramingSize = [number, number, number];

/** `solveFraming()` 的解：相机该摆在哪、看哪，以及阴影相机该覆盖多大范围。 */
export interface Framing {
  /** OrbitControls 的注视点 */
  target: [number, number, number];
  /** 相机位置 */
  position: [number, number, number];
  near: number;
  far: number;
  minDistance: number;
  maxDistance: number;
  /** 平行光阴影相机（正交）的半宽 */
  shadowExtent: number;
}

/**
 * 取景系数。**集中定义**而不是散在计算式里：这些数字与 `normalize.ts` 的 12 米、
 * 雾的 22/65、网格的 40×40 是同一把尺子上的刻度，改动其中一个必须回头核对其余的。
 */
export const FRAMING_RATIO = {
  /** 注视点占模型高度的比例。取 42% 而不是 50%——建筑的眼睛高度在偏下位置 */
  focusY: 0.42,
  /** 注视点的高度下限（米）。太扁的模型（一块场地平面）会让相机贴着地面 */
  focusMinY: 0.8,
  /** `maxDim` 的下限（米）。退化模型（没有几何）不会让相机贴进原点 */
  maxDimMin: 2,
  /** 机位：x / y / z 三个方向相对 `maxDim` 的倍数 */
  cameraX: 1.35,
  cameraY: 0.95,
  cameraZ: 1.55,
  /** 最近裁面占 `maxDim` 的比例。收紧至 1/100 保障高视角深度缓冲精度，避免 Z-fighting */
  near: 1 / 100,
  /** 最远裁面相对 `maxDim` 的倍数，与 near 形成 3500:1 的高精深度范围 */
  far: 35,
  minDistance: 0.12,
  maxDistance: 8,
  /**
   * 阴影相机半宽相对 `maxDim` 的倍数。
   *
   * 留到 0.9 而不是 0.5 是因为阴影相机做的是**近似正交投影**：刚好贴合模型时，
   * 斜向投下的影子的角落会落到覆盖范围之外，表现为「锯齿状的缺角」。留余量比
   * 提高分辨率便宜得多（分辨率是平方级的开销，范围是线性的）。
   */
  shadowExtent: 0.9,
  /** 阴影相机的 near / far 相对 `maxDim` 的倍数 */
  shadowNear: 0.1,
  shadowFar: 12,
} as const;

/**
 * 把模型「摆正」到取景的基准上，并返回它的尺寸与中心。
 *
 * ── `keepOrigin` 的两种取值，对应两种**原点约定** ─────────────────────
 *
 * `true`：原点已在正确位置（平面中心 + 台基顶面，规范 §2.2），**一个坐标都不许改**。
 * 程序生成的厅堂走这条；再平移会破坏「柱子中心在原点正上方」这一可断言的性质。
 *
 * `false`：外部 GLB 走这条。它的尺寸与原点是任意的（Blender 默认单位可能是厘米，
 * 导出常带 100 倍或 0.01 倍），因此要在这里补上「落地 + 平面居中」。
 *
 * ── 为什么 y 只在「还没落地」时才动 ──────────────────────────────────
 *
 * `normalizeExternalModel()` 已经落过一次地（底面压到 `groundY`）。若这里无条件地
 * 再落一次，测出来的盒底面恰好就在地面上，运算退化成恒等变换——无害。
 * 但**垂直居中**是有害的：`root.position.sub(center)` 减掉整盒中心、连 y 一起减，
 * 模型会下沉半个身高，下半截埋进地面。那正是「导入后只能看见上一半」的成因。
 *
 * 所以这里的纪律是：**平面中心归零（x/z），垂直方向只保证落在地面上**。
 * 一个模型是「站在地面上的」而不是「悬在地面中间的」——建筑尤其如此。
 */
export function seatForFraming(
  root: THREE.Object3D,
  keepOrigin: boolean,
  groundY = -0.46,
  groundOffset = 0,
): { size: THREE.Vector3; center: THREE.Vector3; isEmpty: boolean } {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  if (box.isEmpty()) return { size, center, isEmpty: true };

  if (keepOrigin) return { size, center, isEmpty: false };

  // x/z 居中 + y 落地（保留 groundOffset 离地微距，防止实景 GLB 底座与地面共面闪烁）。
  // **顺序上先算完位移再一次写**，避免「改一半再量一次」那种需要小心推理中间状态的写法。
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y += groundY + groundOffset - box.min.y;
  root.updateMatrixWorld(true);

  // 位移之后重新量一次：只做 x/z 时可以直接用原盒推，但带上落地之后，
  // 再量一次是几毫秒的事，换来确定性（也是 `normalize.ts` 用过的同一套理由）。
  const seated = new THREE.Box3().setFromObject(root);
  return {
    size: seated.getSize(new THREE.Vector3()),
    center: seated.getCenter(new THREE.Vector3()),
    isEmpty: false,
  };
}

/**
 * 由模型尺寸解出相机与阴影相机的参数。**纯函数**：同样输入必然同样输出。
 *
 * `maxDim` 与 `normalize.ts` 里归一化的目标 12 米是同一把尺子：外部模型归一化后
 * 也是 12，因此换模型不会换一套取景手感（雾、网格、阴影范围都是照这个尺度调的）。
 */
export function solveFraming(size: FramingSize, keepOrigin: boolean): Framing {
  const [sizeX, sizeY, sizeZ] = size;
  const maxDim = Math.max(sizeX, sizeY, sizeZ, FRAMING_RATIO.maxDimMin);

  // 注视点：`keepOrigin` 的模型（生成厅堂）高度可信，直接按比例取；
  // 其余留一个 0.8 m 的下限，免得扁模型把相机拉到贴地的高度。
  const focusY = keepOrigin
    ? sizeY * FRAMING_RATIO.focusY
    : Math.max(FRAMING_RATIO.focusMinY, sizeY * FRAMING_RATIO.focusY);

  return {
    target: [0, focusY, 0],
    position: [
      maxDim * FRAMING_RATIO.cameraX,
      maxDim * FRAMING_RATIO.cameraY,
      maxDim * FRAMING_RATIO.cameraZ,
    ],
    near: Math.max(0.01, maxDim * FRAMING_RATIO.near),
    far: maxDim * FRAMING_RATIO.far,
    minDistance: maxDim * FRAMING_RATIO.minDistance,
    maxDistance: maxDim * FRAMING_RATIO.maxDistance,
    shadowExtent: maxDim * FRAMING_RATIO.shadowExtent,
  };
}
