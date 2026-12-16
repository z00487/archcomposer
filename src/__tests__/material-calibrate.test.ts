import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { calibrateModelMaterials } from '../runtime/model/material-calibrate.ts';

describe('calibrateModelMaterials：实景 GLB 材质与纹理精修', () => {
  it('统一开启贴图各向异性过滤（上限 8，受硬件 maxAnisotropy 限制）并校准 envMapIntensity', () => {
    const tex = new THREE.Texture();
    const normal = new THREE.Texture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, normalMap: normal, envMapIntensity: 0.4 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    const root = new THREE.Group();
    root.add(mesh);

    const count = calibrateModelMaterials(root, { maxAnisotropy: 16 });
    expect(count).toBe(1);
    expect(tex.anisotropy).toBe(8);
    expect(normal.anisotropy).toBe(8);
    expect(mat.envMapIntensity).toBeGreaterThanOrEqual(0.95);
    expect(mat.envMapIntensity).toBeLessThanOrEqual(1.2);
  });

  it('★ alphaTest > 0 的镂空材质规范为非透明写深度，防止高视角排序闪烁', () => {
    const mat = new THREE.MeshStandardMaterial({ alphaTest: 0.5, transparent: true, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
    calibrateModelMaterials(mesh, { maxAnisotropy: 4 });
    expect(mat.transparent).toBe(false);
    expect(mat.depthWrite).toBe(true);
  });

  it('缺少顶点法线的几何体自动补算法线', () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.deleteAttribute('normal');
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial());
    calibrateModelMaterials(mesh);
    expect(mesh.geometry.getAttribute('normal')).toBeDefined();
  });
});
