/**
 * L2 运行时 · EffectManager X 光透视叠加层单元测试
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { EffectManager } from '../runtime/effects/effects.ts';
import { registerModel } from '../runtime/model/registry.ts';
import { Picker } from '../runtime/picking/picker.ts';

function buildFixture() {
  const root = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(1, 2, 1),
    new THREE.MeshStandardMaterial({ color: '#cccccc' }),
  );
  mesh.name = 'column_e__01';
  root.add(mesh);

  const registry = registerModel(root, 'demohall', '测试厅堂');
  const effects = new EffectManager();
  effects.attach(registry);

  const picker = new Picker();
  picker.attach(registry, effects);
  return { mesh, registry, effects, picker };
}

describe('EffectManager X 光透视渲染模式', () => {
  it('默认启用 xrayMode；透明度 < 0.5 时幂等挂载 Fresnel 壳体与 EdgesGeometry 轮廓且不影响 capture()', () => {
    const { mesh, effects } = buildFixture();
    expect(effects.isXrayMode()).toBe(true);

    // 模拟播放 lerp：多次调用 setOpacity(< 0.5) 必须幂等，只挂 2 个 overlay 子节点
    effects.setOpacity(mesh, 0.45);
    effects.setOpacity(mesh, 0.18);

    const overlays = mesh.children.filter((c) => c.userData.xrayOverlay === true);
    expect(overlays).toHaveLength(2);
    expect(overlays.some((c) => (c as THREE.Mesh).isMesh)).toBe(true);
    expect(overlays.some((c) => (c as THREE.LineSegments).isLineSegments)).toBe(true);

    // 强度随 opacity 线性插值变化（1 - 0.18 = 0.82）
    const shell = overlays.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh;
    const mat = shell.material as THREE.ShaderMaterial;
    expect(mat.uniforms.uStrength.value).toBeCloseTo(0.82, 3);

    // raycast 被禁用，不干扰拾取
    const hits: THREE.Intersection[] = [];
    shell.raycast(new THREE.Raycaster(), hits);
    expect(hits).toEqual([]);

    // capture() 仍精确返回底层材质透明度
    const captured = effects.capture();
    expect(captured.transparent).toEqual([{ id: 'demohall@1/column_e__01', opacity: 0.18 }]);
  });

  it('恢复状态或透明度回到 >= 0.5 时清理叠加层，开关 setXrayMode 可即时切换', () => {
    const { mesh, effects } = buildFixture();
    effects.setOpacity(mesh, 0.18);
    expect(mesh.children.filter((c) => c.userData.xrayOverlay)).toHaveLength(2);

    effects.setXrayMode(false);
    expect(mesh.children.filter((c) => c.userData.xrayOverlay)).toHaveLength(0);
    // 底层材质透明度保持不变
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBe(0.18);

    effects.setXrayMode(true);
    expect(mesh.children.filter((c) => c.userData.xrayOverlay)).toHaveLength(2);

    effects.restore(mesh);
    expect(mesh.children.filter((c) => c.userData.xrayOverlay)).toHaveLength(0);
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBe(1);
  });

  it('★ X 光透视叠加层开启 polygonOffset 防止与原网格共面闪烁', () => {
    const { mesh, effects } = buildFixture();
    effects.setOpacity(mesh, 0.2);
    const overlays = mesh.children.filter((c) => c.userData.xrayOverlay === true);
    const shell = overlays.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh;
    const edges = overlays.find((c) => (c as THREE.LineSegments).isLineSegments) as THREE.LineSegments;
    expect((shell.material as THREE.Material).polygonOffset).toBe(true);
    expect((edges.material as THREE.Material).polygonOffset).toBe(true);
  });

  it('★ 高亮叠加暖金微呼吸 Fresnel 壳体（保留原始纹理低强度自发光），不干扰拾取与 capture()', () => {
    const { mesh, effects } = buildFixture();
    effects.setHighlight(mesh, true);
    const hlOverlays = mesh.children.filter((c) => c.userData.highlightOverlay === true);
    expect(hlOverlays.length).toBe(1);
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat.emissiveIntensity).toBeLessThanOrEqual(0.25);

    const hits: THREE.Intersection[] = [];
    hlOverlays[0].raycast(new THREE.Raycaster(), hits);
    expect(hits).toEqual([]);

    effects.tick(0.5);
    expect(effects.capture().highlight).toEqual(['demohall@1/column_e__01']);

    effects.setHighlight(mesh, false);
    expect(mesh.children.filter((c) => c.userData.highlightOverlay === true)).toHaveLength(0);
  });

  it('★ 差量平滑 apply(effects, { durationMs }) 不硬切，隐藏构件淡出到 0 后才置 visible = false', () => {
    const { mesh, effects } = buildFixture();
    const id = 'demohall@1/column_e__01';
    effects.apply({ highlight: [], transparent: [], hidden: [id] }, { durationMs: 500 });

    effects.tick(0.25);
    expect(mesh.visible).toBe(true);
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeLessThan(1);
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeGreaterThan(0);

    effects.tick(0.3);
    expect(mesh.visible).toBe(false);

    effects.apply({ highlight: [], transparent: [], hidden: [] }, { durationMs: 500 });
    effects.tick(0.25);
    expect(mesh.visible).toBe(true);
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeGreaterThan(0);
    effects.tick(0.3);
    expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(1, 3);
  });
});
