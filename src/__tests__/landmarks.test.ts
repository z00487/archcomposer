import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import {
  aabbOf,
  halfExtents,
  type GeneratedComponent,
} from '../domain/model/component-spec.ts';
import { generatePalace } from '../domain/model/generate-palace.ts';
import { generateRotunda } from '../domain/model/generate-rotunda.ts';
import { generateTower } from '../domain/model/generate-tower.ts';
import { generatePantheon } from '../domain/model/generate-pantheon.ts';
import { generateCathedral } from '../domain/model/generate-cathedral.ts';
import { validateNames } from '../domain/naming/naming.ts';
import { deriveSemantics } from '../domain/naming/naming.ts';
import { buildModelGroup } from '../runtime/generated-model.ts';
import { BUILTIN_MODELS, DEFAULT_BUILTIN_ID, builtinById } from '../runtime/model/builtin.ts';

describe('复合几何与新 ShapeSpec 包围盒计算', () => {
  it('halfExtents 与 aabbOf 正确计算 frustum / dome / torus / composite 及三维旋转', () => {
    expect(
      halfExtents({ form: 'frustum', radiusTop: 1, radiusBottom: 3, height: 6, radialSegments: 16, axis: 'y' }),
    ).toEqual([3, 3, 3]);
    expect(
      halfExtents({ form: 'dome', radius: 5, height: 4, radialSegments: 24, heightSegments: 10 }),
    ).toEqual([5, 2, 5]);
    expect(
      halfExtents({ form: 'torus', radius: 4, tube: 0.5, radialSegments: 8, tubularSegments: 16, axis: 'y' }),
    ).toEqual([4.5, 0.5, 4.5]);

    const comp: GeneratedComponent = {
      id: 'palace@1/dougong_se__01',
      nodeName: 'dougong_se__01',
      semantics: deriveSemantics('dougong_se__01'),
      shape: {
        form: 'composite',
        parts: [
          { shape: { form: 'box', size: [2, 1, 4] }, offset: [1, 2, 0] },
          { shape: { form: 'cylinder', radius: 0.5, height: 2, radialSegments: 8, axis: 'y' }, offset: [0, -1, 0] },
        ],
      },
      position: [10, 5, 0],
      rotX: 0,
      rotY: Math.PI / 2,
      aabb: { min: [0, 0, 0], max: [0, 0, 0] },
      materialKey: 'woodDark',
    };

    const box = aabbOf(comp);
    // 绕 +Y 旋转 90° 后，原 X 偏移 [0..2] 变 -Z 方向，原 Z 范围 [-2..2] 变 X 方向 [8..12]
    expect(box.min[0]).toBeCloseTo(8, 4);
    expect(box.max[0]).toBeCloseTo(12, 4);
    expect(box.min[1]).toBeCloseTo(3, 4);
    expect(box.max[1]).toBeCloseTo(7.5, 4);
    expect(box.min[2]).toBeCloseTo(-2, 4);
    expect(box.max[2]).toBeCloseTo(0.5, 4);
  });
});

describe('5 座东西方景点级地标生成器', () => {
  const suites = [
    { id: 'palace', run: () => generatePalace() },
    { id: 'rotunda', run: () => generateRotunda() },
    { id: 'tower', run: () => generateTower() },
    { id: 'pantheon', run: () => generatePantheon() },
    { id: 'cathedral', run: () => generateCathedral() },
  ] as const;

  it('默认内置建筑已切换为紫禁太和殿式（palace）且全部 7 座均可反查', () => {
    expect(DEFAULT_BUILTIN_ID).toBe('palace');
    expect(BUILTIN_MODELS).toHaveLength(7);
    for (const s of suites) {
      expect(builtinById(s.id)).not.toBeNull();
    }
  });

  for (const s of suites) {
    it(`${s.id}：确定性产出、零命名告警零重名、贴地 y ≈ -0.45 且可在 Node 构造成 THREE.Group`, () => {
      const m1 = s.run();
      const m2 = s.run();
      expect(JSON.stringify(m1)).toBe(JSON.stringify(m2));
      expect(m1.components.length).toBeGreaterThanOrEqual(30);
      expect(m1.bounds.min[1]).toBeCloseTo(-0.45, 2);

      const report = validateNames(m1.prefix, m1.components.map((c) => c.nodeName));
      expect(report.duplicates).toEqual([]);
      expect(report.warnings).toEqual([]);

      const group = buildModelGroup({
        schemaVersion: 1,
        prefix: m1.prefix,
        unit: 'm',
        bounds: m1.bounds,
        components: m1.components,
      });
      expect(group).toBeInstanceOf(THREE.Group);
      expect(group.children).toHaveLength(m1.components.length);
      for (const child of group.children) {
        const mesh = child as THREE.Mesh;
        expect(mesh.isMesh).toBe(true);
        const pos = mesh.geometry.getAttribute('position');
        expect(pos).toBeDefined();
        expect(pos.count).toBeGreaterThan(0);
      }
    });
  }
});
