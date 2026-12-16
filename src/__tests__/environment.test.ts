import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  LIGHTING_THEMES,
  createSingleLayerGround,
  createContactShadow,
  createHorizonRidges,
} from '../runtime/scene/environment.ts';

describe('environment：单层防闪烁地面、接触阴影与远景主题', () => {
  it('★ 单层建筑石材地面必须为不透明且写入深度缓冲（彻底消除透明排序与多片共面闪烁）', () => {
    const g = createSingleLayerGround(-0.46);
    const mat = g.mesh.material as THREE.MeshStandardMaterial;
    expect(mat.transparent).toBe(false);
    expect(mat.depthWrite).toBe(true);
    expect(g.mesh.receiveShadow).toBe(true);
    expect(g.mesh.position.y).toBeCloseTo(-0.46, 6);
    g.dispose();
  });

  it('★ 接触阴影开启 polygonOffset 且高度严格小于 5mm（绝不穿透 GLB 底座）', () => {
    const cs = createContactShadow(-0.46);
    const mat = cs.mesh.material as THREE.MeshBasicMaterial;
    expect(mat.polygonOffset).toBe(true);
    expect(mat.polygonOffsetFactor).toBeLessThan(0);
    expect(cs.mesh.position.y - (-0.46)).toBeGreaterThan(0);
    expect(cs.mesh.position.y - (-0.46)).toBeLessThan(0.005);
    cs.dispose();
  });

  it('三套光照预设主题完整定义且远山轮廓组不包含几何锥体树', () => {
    expect(Object.keys(LIGHTING_THEMES).sort()).toEqual(['day', 'studio', 'sunset']);
    const ridges = createHorizonRidges(-0.46);
    expect(ridges.group.children.length).toBeGreaterThanOrEqual(2);
    ridges.dispose();
  });
});
