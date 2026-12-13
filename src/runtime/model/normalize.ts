/**
 * L2 运行时 · 外部模型的归一化
 *
 * **为什么需要这一步**：场景里另有两套东西是**按程序生成厅堂的尺度**调好的——
 * 雾（`Fog(22, 65)`）、网格（40 × 40 米、每格 1 米）、阴影相机的范围，
 * 以及 `Viewport.frame()` 里 `maxDim * 1.35` 这类取景系数。外部模型不按这个尺度来：
 * Blender 的默认单位可能是厘米，导出时常带 100 倍或 0.01 倍。
 *
 * 结果是两种都很糟的观感：
 *  - **太大**（如 100 单位）→ 整个模型被雾吃掉，只剩一片灰，作者以为「加载失败」；
 *  - **太小**（如 0.1 单位）→ 模型比网格的一格还小，缩在光标下面看不见。
 *
 * 归一化就是把「任意尺度的模型」搬到「与厅堂同一尺度、同一原点约定」上：
 * 最长边缩放到 12 米左右、底面落到地面、平面中心回到原点。这样外部模型与内置
 * 模型在相机距离、雾浓度、网格比例上完全一致——**作者换模型不该换一套手感**。
 *
 * **一个刻意的例外**：`keepOrigin` 的模型（程序生成的厅堂）不走这里。规范 §2.2
 * 要求它的原点在「平面中心 + 台基顶面」，再缩放平移会破坏「柱子中心在原点正上方」
 * 这条可断言的性质。
 */
import * as THREE from 'three';

export interface NormalizeOptions {
  /** 归一化后最长边的目标长度（米）。默认 12 —— 与生成厅堂的 12.76 m 同量级。 */
  targetMaxDimension?: number;
  /** 底面要落到的高度（场景地面的 y）。默认 -0.46，与 `Viewport` 的 `groundY` 一致。 */
  groundY?: number;
}

export interface NormalizeResult {
  /** 施加到根节点上的均匀缩放系数（1 表示尺寸本来就是合适的） */
  scale: number;
  /** 归一化前的包围盒尺寸，用于在导入报告里告诉作者「原模型有多大」 */
  originalSize: [number, number, number];
  /** 归一化前的最长边 */
  originalMaxDimension: number;
}

/**
 * 就地归一化一棵模型树。
 *
 * `root` 会被直接改动（scale / position），因此调用方必须在 `registerModel()`
 * **之前**调用它——注册时会用世界坐标烘焙每个构件的 AABB，先归一化再注册，
 * 下游（求解器、保真度评估）拿到的才是与相机同一套坐标系里的数字。
 */
export function normalizeExternalModel(
  root: THREE.Object3D,
  options: NormalizeOptions = {},
): NormalizeResult {
  const targetMaxDimension = options.targetMaxDimension ?? 12;
  const groundY = options.groundY ?? -0.46;

  // 先量尺寸。注意读的是**世界坐标**下的盒（`setFromObject` 会带上父级变换），
  // 但因为下面要改的是根节点自身的 scale，所以量之前必须把根节点归零，
  // 否则「重复导入同一个模型」会因为上一次的 scale 还在而算出不同的系数。
  root.position.set(0, 0, 0);
  root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) {
    return { scale: 1, originalSize: [0, 0, 0], originalMaxDimension: 0 };
  }

  const size = box.getSize(new THREE.Vector3());
  const originalMaxDimension = Math.max(size.x, size.y, size.z);

  // 最长边为 0 的退化模型（单个平面且某一维为 0）不缩放，避免除零
  const scale = originalMaxDimension > 1e-6 ? targetMaxDimension / originalMaxDimension : 1;
  root.scale.setScalar(scale);

  // 缩放后重新量一次：直接用原盒乘以 scale 更快，但带旋转的模型各轴并不独立缩放，
  // 量一次是几毫秒的事，换来确定性。
  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  const center = scaledBox.getCenter(new THREE.Vector3());

  // 平面中心到原点、底面落到地面。**只改 x/z 的居中与 y 的落地**，
  // 不做「垂直居中」——垂直居中会让模型一半埋进地面里。
  root.position.set(-center.x, groundY - scaledBox.min.y, -center.z);
  root.updateMatrixWorld(true);

  return {
    scale,
    originalSize: [size.x, size.y, size.z],
    originalMaxDimension,
  };
}

/**
 * 释放一棵模型树占用的 GPU 资源。
 *
 * **为什么必须显式做**：three 的几何与贴图活在 GPU 上，能力全在
 * 显存里的，**不归 JS 垃圾回收管**。`scene.remove()` 只是把它从遍历里摘出去，
 * 显存一点没还。换几次模型之后，作者的浏览器就会因为显存耗尽而整个页面崩掉，
 * 而崩的时刻跟「刚刚做的那个操作」看不出关系——这是最难查的一类问题。
 *
 * `effects` 在首次触碰某个构件时会 clone 材质，那些 clone 也挂在这些 mesh 上，
 * 因此按 mesh 遍历释放即可全部覆盖。
 */
export function disposeModelTree(root: THREE.Object3D): number {
  let disposed = 0;
  const seenGeometry = new Set<THREE.BufferGeometry>();
  const seenMaterial = new Set<THREE.Material>();

  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    // 只数 mesh：`traverse` 也会走到根节点与 Group 之类的容器，它们没有几何，
    // 把它们算进返回值会让「释放了 N 个 mesh」这个数字虚高，排查显存问题时误导判断。
    if (!mesh.isMesh) return;
    disposed += 1;
    if (mesh.geometry && !seenGeometry.has(mesh.geometry)) {
      seenGeometry.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const materials = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const material of materials) {
      if (seenMaterial.has(material)) continue;
      seenMaterial.add(material);
      // 材质上挂的贴图也要放，否则「贴图泄漏」比几何泄漏更致命（一张 4K 贴图 = 数十 MB）
      for (const value of Object.values(material as unknown as Record<string, unknown>)) {
        if (value && typeof value === 'object' && (value as THREE.Texture).isTexture) {
          (value as THREE.Texture).dispose();
        }
      }
      material.dispose();
    }
  });

  return disposed;
}
