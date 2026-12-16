/**
 * 取景与落地的单元测试（L2 · `runtime/scene/framing.ts`）
 *
 * **这个文件为什么存在**：`Viewport` 的构造函数要一个 DOM 容器与一个 WebGL 上下文，
 * 在 vitest 的默认 `node` 环境里根本 new 不出来——整个「取景」逻辑于是处在测试
 * 盲区里，而它恰恰出过一次真实的、用户直接看得见的错：
 *
 *   > 「再导入新glb模型后，新模型只能看见上一半，下一半在水平线下」
 *
 * 成因是一处**纯数学错误**：把「居中」写成 `root.position.sub(center)`，连 y 分量
 * 一起减掉了，模型于是下沉自己的一半身高。这类错误本该被一条单测拦住，而不是等
 * 作者用肉眼发现。把数学拆到 `framing.ts` 之后，可以在 Node 下直接断言。
 *
 * 断言的重点不是「函数被调用了」，而是**几个具体的、曾经会出错的地方**：
 *  - 已落地的模型再走一次落地，位置**不许变**（幂等，不是「差不多」）；
 *  - 绝对不能把模型垂直居中（这是那个 bug 本身）；
 *  - 退化（没有几何）的模型不许产生 NaN；
 *  - `keepOrigin` 的模型一个坐标都不许动（规范 §2.2 的可断言性质）；
 *  - 换模型时相机的 near/far 必须跟着换（否则近处被裁掉一块）；
 *  - 阴影相机的范围必须跟着模型走（否则影子只剩原点附近一小块）。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';

import { FRAMING_RATIO, seatForFraming, solveFraming } from '../runtime/scene/framing.ts';
import { normalizeExternalModel } from '../runtime/model/normalize.ts';

const GROUND_Y = -0.46;

/**
 * 造一棵「33 米高、底面在 y=0、平面中心在原点」的树，与 `import.test.ts` 的
 * `tallTree()` 同一个尺度——导入路径上真实出现过的那个量级。
 */
function tallTree(): THREE.Object3D {
  const root = new THREE.Object3D();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(32.2, 33.45, 29.5));
  mesh.position.y = 33.45 / 2; // 底面贴 y=0
  root.add(mesh);
  root.updateMatrixWorld(true);
  return root;
}

/** 走一遍真实顺序：归一化 → 落地取景。返回盒子与根节点位置，供逐项断言。 */
function importThenSeat(): { box: THREE.Box3; root: THREE.Object3D } {
  const root = tallTree();
  normalizeExternalModel(root, { targetMaxDimension: 12, groundY: GROUND_Y });
  seatForFraming(root, false, GROUND_Y);
  root.updateMatrixWorld(true);
  return { box: new THREE.Box3().setFromObject(root), root };
}

describe('取景：模型落地（导入路径的那次下沉）', () => {
  it('★ 已落地的模型再走一次落地，位置一个像素都不许动（幂等）', () => {
    // 这是那个 bug 的直接回归测试。`normalizeExternalModel` 已经落过一次地，
    // `frame()` 会再落一次——若这一步不是幂等的（例如写成了垂直居中），
    // 模型就会在第二次被推下去半个身高。
    const root = tallTree();
    normalizeExternalModel(root, { targetMaxDimension: 12, groundY: GROUND_Y });
    const before = new THREE.Box3().setFromObject(root);
    const positionBefore = root.position.clone();

    seatForFraming(root, false, GROUND_Y);

    const after = new THREE.Box3().setFromObject(root);
    // 用 toBeCloseTo 到 6 位：位移是浮点减法，强求逐位相等会把「差了 1e-16」
    // 当成失败；而「差半个身高」是 6 米量级，任何一位都看得出。
    expect(after.min.y).toBeCloseTo(before.min.y, 6);
    expect(after.max.y).toBeCloseTo(before.max.y, 6);
    expect(root.position.y).toBeCloseTo(positionBefore.y, 6);
  });

  it('★ 模型底面落在地面高度上（不是「大致在地面附近」）', () => {
    const { box } = importThenSeat();
    expect(box.min.y).toBeCloseTo(GROUND_Y, 3);
  });

  it('★ 绝不做垂直居中：模型中心必须在地面之上，而不是压在地面上', () => {
    // 「中心 ≈ 地面」正是那个 bug 的指纹——意味着模型有一半在地面以下。
    // 这一条与上一条角度不同：上一条钉「底面对齐」，这一条钉「整体在地面之上」。
    const { box } = importThenSeat();
    const centerY = (box.min.y + box.max.y) / 2;
    const height = box.max.y - box.min.y;
    expect(centerY).toBeGreaterThan(GROUND_Y + height * 0.3);
  });

  it('平面中心回到原点（x / z），否则相机会对着一个空处', () => {
    const root = new THREE.Object3D();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
    mesh.position.set(100, 5, -80);
    root.add(mesh);
    root.updateMatrixWorld(true);

    seatForFraming(root, false, GROUND_Y);
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 3);
    expect(center.z).toBeCloseTo(0, 3);
  });

  it('★ 从别的模型切过来也一样：落地不依赖上一次留下的 position', () => {
    // 切模型时根节点是**新建**的，但归一化改的是根节点自身的 position；
    // 若落地写成「累加」而不是「算绝对值」，第二次就会落错。
    const first = importThenSeat();
    const second = importThenSeat();
    expect(second.root.position.y).toBeCloseTo(first.root.position.y, 6);
    expect(second.box.min.y).toBeCloseTo(first.box.min.y, 6);
  });

  it('★ keepOrigin 的模型（程序生成厅堂）一个坐标都不许动', () => {
    // 规范 §2.2：生成器的原点在「平面中心 + 台基顶面」，再平移会破坏
    // 「柱子中心在原点正上方」这条可断言的性质。
    const root = new THREE.Object3D();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(12.76, 8.2, 7.95));
    mesh.position.set(0, 4.1, 0);
    root.add(mesh);
    root.updateMatrixWorld(true);
    const positionBefore = root.position.clone();

    seatForFraming(root, true, GROUND_Y);

    expect(root.position.x).toBe(positionBefore.x);
    expect(root.position.y).toBe(positionBefore.y);
    expect(root.position.z).toBe(positionBefore.z);
  });

  it('退化模型（没有几何）不报错、不产生 NaN，且明确告知是空的', () => {
    const result = seatForFraming(new THREE.Object3D(), false, GROUND_Y);
    expect(result.isEmpty).toBe(true);
    expect(Number.isNaN(result.size.x)).toBe(false);
    expect(Number.isNaN(result.center.y)).toBe(false);
  });

  it('★ 传入 groundOffset 时保留模型底面离地微距且重复调用幂等（防止底座与地面共面闪烁）', () => {
    const root = tallTree();
    const offset = 0.03;
    normalizeExternalModel(root, { targetMaxDimension: 18, groundY: GROUND_Y + offset });
    seatForFraming(root, false, GROUND_Y, offset);
    const first = new THREE.Box3().setFromObject(root);
    expect(first.min.y).toBeCloseTo(GROUND_Y + offset, 4);

    seatForFraming(root, false, GROUND_Y, offset);
    const second = new THREE.Box3().setFromObject(root);
    expect(second.min.y).toBeCloseTo(first.min.y, 6);
  });
});

describe('取景：相机与阴影相机的解算', () => {
  it('★ 换模型时 near / far 跟着换（base 0.1 / 200 不够用）', () => {
    // 原先 `resetView()` 漏了这一步：切换过的模型会带着上一套裁面，
    // 相机一近，模型就近处被切掉一块。
    const small = solveFraming([2, 2, 2], true);
    const large = solveFraming([60, 60, 60], true);
    expect(large.near).toBeGreaterThan(small.near);
    expect(large.far).toBeGreaterThan(small.far);
    // near 必须是正数且远小于模型尺寸，否则近处的东西被裁掉
    expect(small.near).toBeGreaterThan(0);
    expect(small.near).toBeLessThan(2 * 0.05);
  });

  it('★ 注视点落在模型偏下位置，而不是几何中心', () => {
    // 对着正中会让屋顶压住画面上半、地面留一大片空。
    const f = solveFraming([12, 12, 12], true);
    expect(f.target[1]).toBeCloseTo(12 * FRAMING_RATIO.focusY, 6);
    expect(f.target[1]).toBeLessThan(6);
  });

  it('很扁的模型有 0.8 m 的注视点下限（相机不会贴到地面上）', () => {
    const flat = solveFraming([20, 0.05, 20], false);
    expect(flat.target[1]).toBeGreaterThanOrEqual(FRAMING_RATIO.focusMinY);
  });

  it('★ 阴影相机覆盖到整个模型（否则只剩原点附近一块有影子）', () => {
    const f = solveFraming([12, 12, 12], true);
    // 半宽要比模型半宽大：阴影相机是近似正交投影，刚好贴合会在边缘缺角
    expect(f.shadowExtent).toBeGreaterThan(12 / 2);
  });

  it('★ 退化的尺寸不会让相机贴进原点（maxDim 有下限）', () => {
    const f = solveFraming([0, 0, 0], true);
    const distance = Math.hypot(f.position[0], f.position[1], f.position[2]);
    expect(distance).toBeGreaterThan(FRAMING_RATIO.maxDimMin);
    expect(Number.isNaN(distance)).toBe(false);
  });

  it('同一组尺寸必然得到同一组参数（决定性是取景能被断言的前提）', () => {
    const a = solveFraming([12.3, 9.4, 7.1], false);
    const b = solveFraming([12.3, 9.4, 7.1], false);
    expect(a).toEqual(b);
  });

  it('外部模型与生成厅堂在归一化后拿到同一套取景手感', () => {
    // 两边的最长边都落在 12 m 附近（见 `normalize.ts` 的 12 与生成厅堂的 12.76），
    // 因此雾、网格、相机距离的量级一致——「作者换模型不该换一套手感」。
    // **这里不写成「比值 ≈ 1」**：12 与 12.76 本来就差 6%，写成逐位相等是把
    // 「同量级」这个真实要求偷偷加强成了「同尺寸」，那种断言只会在日后改动
    // `normalize.ts` 的目标尺度时无谓地失败。要求是「拉到同一档」，所以断言区间。
    const external = solveFraming([12, 10, 8], false);
    const generated = solveFraming([12.76, 8.2, 7.95], true);
    const ratio = external.position[2] / generated.position[2];
    expect(ratio).toBeGreaterThan(0.85);
    expect(ratio).toBeLessThan(1.15);
    expect(external.maxDistance).toBeGreaterThan(0);
  });

  it('★ 相机远近裁面比收紧至 <= 4000（保障高视角深度缓冲精度，避免 Z-fighting）', () => {
    for (const dim of [2, 12, 18, 60]) {
      const f = solveFraming([dim, dim, dim], false);
      expect(f.far / f.near).toBeLessThanOrEqual(4000);
      expect(f.near).toBeGreaterThan(0);
    }
  });
});
