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
import type { GeneratedComponent, MaterialKey, ShapeSpec } from '../domain/model/generate-hall.ts';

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
export function createMaterials(): Record<MaterialKey, THREE.MeshStandardMaterial> {
  return {
    stone: new THREE.MeshStandardMaterial({ color: '#b9b3a7', roughness: 0.92 }),
    wood: new THREE.MeshStandardMaterial({ color: '#a9693c', roughness: 0.72 }),
    woodDark: new THREE.MeshStandardMaterial({ color: '#7a462a', roughness: 0.68 }),
    roofTile: new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.85 }),
    wall: new THREE.MeshStandardMaterial({ color: '#d8d2c6', roughness: 0.9 }),
    ridge: new THREE.MeshStandardMaterial({ color: '#3a424d', roughness: 0.8 }),
    tileDark: new THREE.MeshStandardMaterial({ color: '#323a45', roughness: 0.88 }),
    lacquer: new THREE.MeshStandardMaterial({ color: '#8e3b32', roughness: 0.62 }),
    gold: new THREE.MeshStandardMaterial({ color: '#c9a227', roughness: 0.38 }),
  };
}

/**
 * 依 ShapeSpec 建 geometry。
 *
 * 圆柱用 `axis` 指定轴向；`plate` 用顶点扇形三角化成一个有厚度的板。
 */
function buildGeometry(shape: ShapeSpec): THREE.BufferGeometry {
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
      // CylinderGeometry 默认沿 +Y；按 axis 转到目标方向
      if (shape.axis === 'x') g.rotateZ(-Math.PI / 2);
      else if (shape.axis === 'z') g.rotateX(Math.PI / 2);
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
      g.computeVertexNormals();
      return g;
    }
    case 'sphere':
      return new THREE.SphereGeometry(shape.radius, shape.widthSegments, shape.heightSegments);
    case 'plate':
      return buildPlateGeometry(shape.polygon, shape.thickness, shape.thicknessAxis ?? 'y');
  }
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
function buildPlateGeometry(
  polygon: Array<[number, number, number]>,
  thickness: number,
  axis: 'x' | 'y' | 'z',
): THREE.BufferGeometry {
  const n = polygon.length;
  const half = thickness / 2;
  // 厚度方向的单位向量：上表面沿 +axis，下表面沿 -axis
  const up: [number, number, number] =
    axis === 'x' ? [half, 0, 0] : axis === 'z' ? [0, 0, half] : [0, half, 0];

  const positions: number[] = [];
  const indices: number[] = [];

  // 上下面各一套顶点：i 与 i+n
  for (const [x, y, z] of polygon) positions.push(x + up[0], y + up[1], z + up[2]);
  for (const [x, y, z] of polygon) positions.push(x - up[0], y - up[1], z - up[2]);

  // 质心（上下各一个），索引分别为 2n 与 2n+1
  let cx = 0, cy = 0, cz = 0;
  for (const [x, y, z] of polygon) { cx += x; cy += y; cz += z; }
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
  g.computeVertexNormals();
  return g;
}

/** 把一个构件转成 THREE.Mesh（名字严格沿用节点名，规范 §3） */
export function buildComponentMesh(
  c: GeneratedComponent,
  materials: Record<MaterialKey, THREE.MeshStandardMaterial>,
): THREE.Mesh {
  const mesh = new THREE.Mesh(buildGeometry(c.shape), materials[c.materialKey]);
  mesh.name = c.nodeName; // ← 语义的唯一来源：名字
  mesh.position.set(c.position[0], c.position[1], c.position[2]);
  // rotX 由领域层算好（generate-hall.ts / generate-pavilion.ts），这里原样施加，不重新推导
  mesh.rotation.x = c.rotX;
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
