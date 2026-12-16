/**
 * L2 运行时 · 外部/实景 GLB 模型材质与纹理校准
 *
 * 统一提升实景建筑贴图在斜视角与高视角下的锐度（各向异性过滤）、校准 IBL 反射权重，
 * 并规范 alphaTest 镂空材质的透明与深度写入属性，防止高视角透明排序闪烁。
 */
import * as THREE from 'three';

export interface CalibrateMaterialOptions {
  /** 渲染器支持的最大各向异性过滤级别（内部限制在 [1, 8]）。 */
  maxAnisotropy?: number;
  /** PBR 材质 envMapIntensity 下限（默认 0.95）。 */
  minEnvMapIntensity?: number;
  /** PBR 材质 envMapIntensity 上限（默认 1.2）。 */
  maxEnvMapIntensity?: number;
}

const PBR_TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
] as const;

export function calibrateModelMaterials(
  root: THREE.Object3D,
  options: CalibrateMaterialOptions = {},
): number {
  const anisotropy = Math.min(8, Math.max(1, Math.floor(options.maxAnisotropy ?? 8)));
  const minEnv = options.minEnvMapIntensity ?? 0.95;
  const maxEnv = options.maxEnvMapIntensity ?? 1.2;
  const seen = new Set<THREE.Material>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    if (mesh.geometry && !mesh.geometry.getAttribute('normal')) {
      mesh.geometry.computeVertexNormals();
    }

    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];

    for (const mat of mats) {
      if (seen.has(mat)) continue;
      seen.add(mat);

      if (mat instanceof THREE.MeshStandardMaterial) {
        const currentEnv = typeof mat.envMapIntensity === 'number' ? mat.envMapIntensity : 1;
        mat.envMapIntensity = Math.min(maxEnv, Math.max(minEnv, currentEnv));

        for (const slot of PBR_TEXTURE_SLOTS) {
          const tex = mat[slot];
          if (tex && tex.anisotropy < anisotropy) {
            tex.anisotropy = anisotropy;
            tex.needsUpdate = true;
          }
        }

        if (mat.alphaTest > 0) {
          mat.transparent = false;
          mat.depthWrite = true;
        }

        mat.needsUpdate = true;
      }
    }
  });

  return seen.size;
}
