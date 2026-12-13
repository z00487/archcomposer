/**
 * L2 运行时 · Wavefront `.obj` + `.mtl` 模型解析（支持 BuildingNet 贴图与语义标签）
 *
 * ── 解决的两处 BuildingNet 真实坑点 ───────────────────────────────────
 *  1. **全黑模型（NaN 法线）**：BuildingNet 导出的 `.obj` 在每个 `o <id>` 块内把
 *     `vn`（法线）行放在 `f`（面）行**之后**。`OBJLoader` 是单遍流式解析，读到
 *     `f 1/1/1` 时法线池还是空的，写入缓冲区的法线全是 `NaN`；之前只检查属性
 *     是否存在，于是 `NaN` 法线一路送进 PBR 着色器导致整栋建筑全黑。
 *     修法：`hoistObjNormals()` 在解析前把所有 `vn` 提到首次 `f` 之前，且
 *     `ensureValidGeometry()` 兜底校验非有限值 / 零长度法线并重新计算。
 *  2. **贴图加载与多材质保留**：解析 `.mtl` 中的 `Kd` / `d` / `map_Kd`，转换成
 *     `MeshStandardMaterial`（`DoubleSide` + `SRGBColorSpace` + `RepeatWrapping`），
 *     并在 Mesh 原先是多材质槽数组时逐槽保留贴图，而不是整体替换成纯色块。
 */
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { deriveSemantics } from '../../domain/naming/naming.ts';
import { mapBuildingNetComponentName } from './buildingnet.ts';

export interface ObjParseOptions {
  labelMap?: Record<string, number> | null;
  mtlText?: string | null;
  resolveTextureUrl?: (texturePath: string) => string | null;
  textureLoader?: THREE.TextureLoader;
}

function objMaterials(): Record<string, THREE.MeshStandardMaterial> {
  return {
    roof: new THREE.MeshStandardMaterial({ color: '#4b5563', roughness: 0.82, side: THREE.DoubleSide }),
    window: new THREE.MeshStandardMaterial({ color: '#6b93b8', roughness: 0.35, side: THREE.DoubleSide }),
    door: new THREE.MeshStandardMaterial({ color: '#7a462a', roughness: 0.7, side: THREE.DoubleSide }),
    column: new THREE.MeshStandardMaterial({ color: '#c29e75', roughness: 0.78, side: THREE.DoubleSide }),
    beam: new THREE.MeshStandardMaterial({ color: '#9c6e49', roughness: 0.74, side: THREE.DoubleSide }),
    steps: new THREE.MeshStandardMaterial({ color: '#b9b3a7', roughness: 0.88, side: THREE.DoubleSide }),
    railing: new THREE.MeshStandardMaterial({ color: '#8d99a6', roughness: 0.65, side: THREE.DoubleSide }),
    wall: new THREE.MeshStandardMaterial({ color: '#ded8cc', roughness: 0.88, side: THREE.DoubleSide }),
    dome: new THREE.MeshStandardMaterial({ color: '#5f6c7b', roughness: 0.75, side: THREE.DoubleSide }),
    arch: new THREE.MeshStandardMaterial({ color: '#c9bfb0', roughness: 0.84, side: THREE.DoubleSide }),
    default: new THREE.MeshStandardMaterial({ color: '#d5cfc4', roughness: 0.84, side: THREE.DoubleSide }),
  };
}

function materialForNodeName(
  nodeName: string,
  palette: Record<string, THREE.MeshStandardMaterial>,
): THREE.MeshStandardMaterial {
  const sem = deriveSemantics(nodeName);
  if (sem.kind !== 'unknown' && sem.kind in palette) {
    return palette[sem.kind];
  }
  if (nodeName.startsWith('bn_wall')) return palette.wall;
  if (nodeName.startsWith('bn_dome')) return palette.dome;
  if (nodeName.startsWith('bn_arch')) return palette.arch;
  return palette.default;
}

/**
 * 把 `.obj` 中落在 `f` 之后的 `vn` 法线行提前到第一个 `f` 之前。
 *
 * Wavefront OBJ 的 `v/vt/vn` 索引是全文件 1-based 的，因此只要不含负数相对索引，
 * 把所有 `vn` 按原顺序集中到首个面片之前即可让单遍 `OBJLoader` 正确绑定全部法线。
 */
export function hoistObjNormals(objText: string): string {
  const lines = objText.split(/\r?\n/);
  let firstFaceIdx = -1;
  let hasLateNormal = false;
  let hasRelativeIndex = false;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trimStart();
    if (trimmed.startsWith('f ')) {
      if (firstFaceIdx < 0) firstFaceIdx = i;
      if (/\s-\d+/.test(trimmed)) hasRelativeIndex = true;
    } else if (trimmed.startsWith('vn ') && firstFaceIdx >= 0) {
      hasLateNormal = true;
    }
  }

  if (!hasLateNormal || hasRelativeIndex || firstFaceIdx < 0) {
    return objText;
  }

  const vnLines: string[] = [];
  const otherLines: string[] = [];
  for (const line of lines) {
    if (line.trimStart().startsWith('vn ')) vnLines.push(line);
    else otherLines.push(line);
  }

  const insertAt = otherLines.findIndex((l) => l.trimStart().startsWith('f '));
  if (insertAt < 0) return objText;

  return [
    ...otherLines.slice(0, insertAt),
    ...vnLines,
    ...otherLines.slice(insertAt),
  ].join('\n');
}

/**
 * 校验几何法线与 UV：若缺失法线、存在 NaN/Inf 或零向量，删除损坏法线并重新计算。
 */
export function ensureValidGeometry(geometry: THREE.BufferGeometry): void {
  const pos = geometry.getAttribute('position');
  if (!pos || pos.count === 0) return;

  const uv = geometry.getAttribute('uv');
  if (uv) {
    let uvFixed = false;
    for (let i = 0; i < uv.count; i += 1) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        uv.setXY(i, Number.isFinite(u) ? u : 0, Number.isFinite(v) ? v : 0);
        uvFixed = true;
      }
    }
    if (uvFixed) uv.needsUpdate = true;
  }

  const norm = geometry.getAttribute('normal');
  let valid = Boolean(norm && norm.count === pos.count);
  if (valid && norm) {
    const sampleStep = Math.max(1, Math.floor(norm.count / 64));
    for (let i = 0; i < norm.count; i += sampleStep) {
      const nx = norm.getX(i);
      const ny = norm.getY(i);
      const nz = norm.getZ(i);
      if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx === 0 && ny === 0 && nz === 0)) {
        valid = false;
        break;
      }
    }
  }

  if (!valid) {
    if (norm) geometry.deleteAttribute('normal');
    geometry.computeVertexNormals();
  }
}

/**
 * 解析 `.mtl` 文本为带贴图的 PBR `MeshStandardMaterial` 映射表。
 */
export function parseMtlText(
  mtlText: string,
  resolveTextureUrl?: (texturePath: string) => string | null,
  textureLoader?: THREE.TextureLoader,
): Map<string, THREE.MeshStandardMaterial> {
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  const textureCache = new Map<string, THREE.Texture>();
  const loader = textureLoader ?? new THREE.TextureLoader();

  interface RawMtl {
    name: string;
    kd: [number, number, number];
    opacity: number;
    mapKd: string | null;
  }

  let current: RawMtl | null = null;
  const parsed: RawMtl[] = [];

  for (const rawLine of mtlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.startsWith('newmtl ')) {
      current = {
        name: line.slice(7).trim(),
        kd: [0.82, 0.82, 0.82],
        opacity: 1,
        mapKd: null,
      };
      parsed.push(current);
      continue;
    }
    if (!current) continue;

    if (line.startsWith('Kd ')) {
      const parts = line.slice(3).trim().split(/\s+/).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every((n) => Number.isFinite(n))) {
        current.kd = [parts[0], parts[1], parts[2]];
      }
    } else if (line.startsWith('d ')) {
      const alpha = Number(line.slice(2).trim());
      if (Number.isFinite(alpha)) current.opacity = Math.min(1, Math.max(0.05, alpha));
    } else if (line.startsWith('map_Kd ')) {
      current.mapKd = line.slice(7).trim().replace(/^["']|["']$/g, '');
    }
  }

  for (const entry of parsed) {
    const mat = new THREE.MeshStandardMaterial({
      roughness: 0.78,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    mat.name = entry.name;

    const url = entry.mapKd && resolveTextureUrl ? resolveTextureUrl(entry.mapKd) : null;
    if (url) {
      let tex = textureCache.get(url);
      if (!tex) {
        tex = loader.load(url);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = 4;
        textureCache.set(url, tex);
      }
      mat.map = tex;
      mat.color.setHex(0xffffff);
    } else {
      const [r, g, b] = entry.kd;
      // 防止部分导出的纯黑 Kd 0 0 0 材质丢失光照轮廓
      const floor = r === 0 && g === 0 && b === 0 ? 0.14 : 0;
      mat.color.setRGB(
        Math.max(floor, Math.min(1, r)),
        Math.max(floor, Math.min(1, g)),
        Math.max(floor, Math.min(1, b)),
        THREE.SRGBColorSpace,
      );
    }

    if (entry.opacity < 0.98) {
      mat.transparent = true;
      mat.opacity = entry.opacity;
      mat.depthWrite = false;
      mat.roughness = 0.14;
      mat.metalness = 0.12;
      mat.envMapIntensity = 1.5;
    }

    materials.set(entry.name, mat);
  }

  return materials;
}

/**
 * 解析 `.obj` 文本为规范化的 `THREE.Group`。
 *
 * 兼容旧签名 `parseObjModel(objText, labelMap)` 与新配置对象 `parseObjModel(objText, options)`。
 */
export function parseObjModel(
  objText: string,
  optionsOrLabels?: Record<string, number> | null | ObjParseOptions,
): THREE.Group {
  const opts: ObjParseOptions =
    optionsOrLabels && ('labelMap' in optionsOrLabels || 'mtlText' in optionsOrLabels || 'resolveTextureUrl' in optionsOrLabels)
      ? optionsOrLabels
      : { labelMap: (optionsOrLabels as Record<string, number> | null | undefined) ?? null };

  const fixedObj = hoistObjNormals(objText);
  const rawGroup = new OBJLoader().parse(fixedObj);
  const mtlMaterials = opts.mtlText
    ? parseMtlText(opts.mtlText, opts.resolveTextureUrl, opts.textureLoader)
    : null;
  const palette = objMaterials();
  const usedNames = new Set<string>();
  const kindCounts = new Map<string, number>();

  let meshCounter = 0;
  rawGroup.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshCounter += 1;

    const rawName = (mesh.name || mesh.parent?.name || '').trim() || `mesh_${meshCounter}`;
    let mapped = mapBuildingNetComponentName(rawName, opts.labelMap);

    const sem = deriveSemantics(mapped);
    if (opts.labelMap && sem.kind !== 'unknown') {
      const nextSeq = (kindCounts.get(sem.kind) ?? 0) + 1;
      kindCounts.set(sem.kind, nextSeq);
      mapped = mapBuildingNetComponentName(rawName, opts.labelMap, nextSeq);
    }

    let uniqueName = mapped;
    let suffix = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${mapped}_${suffix}`;
      suffix += 1;
    }
    usedNames.add(uniqueName);
    mesh.name = uniqueName;

    if (mesh.geometry) {
      ensureValidGeometry(mesh.geometry);
    }

    const fallback = materialForNodeName(uniqueName, palette);
    if (mtlMaterials && mtlMaterials.size > 0) {
      if (Array.isArray(mesh.material)) {
        mesh.material = mesh.material.map((slot) => mtlMaterials.get(slot.name) ?? fallback);
      } else {
        mesh.material = mtlMaterials.get(mesh.material?.name ?? '') ?? fallback;
      }
    } else {
      mesh.material = fallback;
    }
  });

  return rawGroup;
}
