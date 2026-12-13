/**
 * L3 领域层 · 轻量场景空间索引与 BVH 加速（零渲染依赖）
 *
 * **为什么建在 L3 而不是使用 Three.js BVH**：约束 C-1 要求领域层不 import three，
 * 以便求解器与批量评估（E1）脱离浏览器运行。在 300–1000+ 构件的外部建筑模型
 * （如 BuildingNet）中，960 候选 × 9 条射线的线性扫描是 $O(C \cdot N)$ 瓶颈；
 * 通过对场景中的可见构件构建轴对齐包围盒 BVH，将单条射线遮挡判定降至 $O(\log N)$。
 *
 * 索引通过 `WeakMap<SceneSummary, SceneIndex>` 按场景摘要对象惰性缓存，
 * 不改变 `SceneSummary` 的纯数据形状，且构建过程完全确定（无随机数）。
 */
import type { ComponentId } from '../types/component.ts';
import type { Aabb, Vec3 } from '../types/geometry.ts';
import type { SceneComponent, SceneSummary } from '../types/solver.ts';
import { aabbContainsPoint, rayAabbIntersect, v3length, v3sub } from '../../core/math.ts';

interface BvhNode {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  left: number;
  right: number;
  start: number;
  count: number;
}

export interface SceneIndex {
  readonly byId: ReadonlyMap<ComponentId, SceneComponent>;
  readonly visibleItems: ReadonlyArray<SceneComponent>;
  readonly nodes: ReadonlyArray<BvhNode>;
}

const LEAF_THRESHOLD = 4;
const indexCache = new WeakMap<SceneSummary, SceneIndex>();

/** 获取（或惰性构建）场景摘要的索引与 BVH。 */
export function getSceneIndex(scene: SceneSummary): SceneIndex {
  const cached = indexCache.get(scene);
  if (cached && cached.byId.size === scene.components.length) {
    return cached;
  }

  const byId = new Map<ComponentId, SceneComponent>();
  const visibleItems: SceneComponent[] = [];
  for (const comp of scene.components) {
    byId.set(comp.id, comp);
    if (comp.visible) visibleItems.push(comp);
  }

  const nodes: BvhNode[] = [];
  if (visibleItems.length > 0) {
    buildNode(visibleItems, 0, visibleItems.length, nodes);
  }

  const index: SceneIndex = { byId, visibleItems, nodes };
  indexCache.set(scene, index);
  return index;
}

function buildNode(items: SceneComponent[], start: number, end: number, nodes: BvhNode[]): number {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
  let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

  for (let i = start; i < end; i += 1) {
    const c = items[i];
    if (c.aabbMin[0] < minX) minX = c.aabbMin[0];
    if (c.aabbMin[1] < minY) minY = c.aabbMin[1];
    if (c.aabbMin[2] < minZ) minZ = c.aabbMin[2];
    if (c.aabbMax[0] > maxX) maxX = c.aabbMax[0];
    if (c.aabbMax[1] > maxY) maxY = c.aabbMax[1];
    if (c.aabbMax[2] > maxZ) maxZ = c.aabbMax[2];

    const cx = (c.aabbMin[0] + c.aabbMax[0]) * 0.5;
    const cy = (c.aabbMin[1] + c.aabbMax[1]) * 0.5;
    const cz = (c.aabbMin[2] + c.aabbMax[2]) * 0.5;
    if (cx < cMinX) cMinX = cx;
    if (cy < cMinY) cMinY = cy;
    if (cz < cMinZ) cMinZ = cz;
    if (cx > cMaxX) cMaxX = cx;
    if (cy > cMaxY) cMaxY = cy;
    if (cz > cMaxZ) cMaxZ = cz;
  }

  const count = end - start;
  const nodeIdx = nodes.length;
  nodes.push({
    minX, minY, minZ,
    maxX, maxY, maxZ,
    left: -1,
    right: -1,
    start,
    count,
  });

  if (count <= LEAF_THRESHOLD) return nodeIdx;

  const dx = cMaxX - cMinX;
  const dy = cMaxY - cMinY;
  const dz = cMaxZ - cMinZ;
  const axis = dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2;
  const extent = axis === 0 ? dx : axis === 1 ? dy : dz;
  // 所有质心重合时不再划分，直接作为叶节点
  if (extent < 1e-9) return nodeIdx;

  // 按选中轴上的质心确定性排序后取中点切分
  const slice = items.slice(start, end).sort((a, b) => {
    const ca = a.aabbMin[axis] + a.aabbMax[axis];
    const cb = b.aabbMin[axis] + b.aabbMax[axis];
    return ca - cb;
  });
  for (let i = 0; i < slice.length; i += 1) {
    items[start + i] = slice[i];
  }

  const mid = start + (count >> 1);
  const left = buildNode(items, start, mid, nodes);
  const right = buildNode(items, mid, end, nodes);

  nodes[nodeIdx].left = left;
  nodes[nodeIdx].right = right;
  nodes[nodeIdx].count = 0;
  return nodeIdx;
}

/**
 * 判断内部 BVH 节点是否与射线 `[grazingTol, maxT)` 相交（用于剪枝）。
 *
 * 与叶节点的 `rayAabbIntersect` 语义严格保守一致：只要节点内**可能**存在
 * `t ∈ (grazingTol, maxT)` 的交点即返回 true。
 */
function rayHitsNode(
  origin: Vec3,
  dir: Vec3,
  node: BvhNode,
  grazingTol: number,
  maxT: number,
): boolean {
  let tmin = -Infinity;
  let tmax = Infinity;

  // X
  if (Math.abs(dir[0]) < 1e-12) {
    if (origin[0] < node.minX || origin[0] > node.maxX) return false;
  } else {
    const inv = 1 / dir[0];
    let t1 = (node.minX - origin[0]) * inv;
    let t2 = (node.maxX - origin[0]) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return false;
  }

  // Y
  if (Math.abs(dir[1]) < 1e-12) {
    if (origin[1] < node.minY || origin[1] > node.maxY) return false;
  } else {
    const inv = 1 / dir[1];
    let t1 = (node.minY - origin[1]) * inv;
    let t2 = (node.maxY - origin[1]) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return false;
  }

  // Z
  if (Math.abs(dir[2]) < 1e-12) {
    if (origin[2] < node.minZ || origin[2] > node.maxZ) return false;
  } else {
    const inv = 1 / dir[2];
    let t1 = (node.minZ - origin[2]) * inv;
    let t2 = (node.maxZ - origin[2]) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return false;
  }

  return tmax > grazingTol && tmin < maxT;
}

/**
 * 使用 BVH 判定从 `from` 到 `to` 的视线是否无遮挡。
 * 保持与逐件扫描完全一致的邻接容差与掠射容差语义。
 */
export function isRayUnoccludedIndexed(
  index: SceneIndex,
  from: Vec3,
  to: Vec3,
  selfId: ComponentId,
  ignoredSet: ReadonlySet<ComponentId>,
  adjacencyTol: number,
  grazingTol: number,
  grazingRel: number,
  targetCenter?: Vec3,
): boolean {
  if (index.nodes.length === 0) return true;

  const dir = v3sub(to, from);
  const distance = v3length(dir);
  if (distance < 1e-6) return true;

  const unit: Vec3 = [dir[0] / distance, dir[1] / distance, dir[2] / distance];
  const maxT = distance * (1 - grazingRel);
  if (maxT <= grazingTol) return true;

  const stack: number[] = [0];
  while (stack.length > 0) {
    const nodeIdx = stack.pop()!;
    const node = index.nodes[nodeIdx];
    if (!rayHitsNode(from, unit, node, grazingTol, maxT)) continue;

    if (node.count > 0) {
      const end = node.start + node.count;
      for (let i = node.start; i < end; i += 1) {
        const other = index.visibleItems[i];
        if (other.id === selfId) continue;
        if (ignoredSet.has(other.id)) continue;

        const box: Aabb = { min: other.aabbMin, max: other.aabbMax };
        if (aabbContainsPoint(box, to, adjacencyTol)) continue;
        // 外部多构件壳体（如外墙/建筑总框）的 AABB 常把内部构件中心包在其中，不应判作自身遮挡
        if (targetCenter && aabbContainsPoint(box, targetCenter, adjacencyTol)) continue;

        const t = rayAabbIntersect(from, unit, box);
        if (t !== null && t > grazingTol && t < maxT) return false;
      }
    } else {
      if (node.left >= 0) stack.push(node.left);
      if (node.right >= 0) stack.push(node.right);
    }
  }

  return true;
}
