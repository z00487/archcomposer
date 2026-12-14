/**
 * L2 运行时 · M3 视觉效果（高亮 / 透明 / 隐藏）
 *
 * 依据：《项目概要设计文档》§4.1 的 M3、§7.3 的「搬运而非重写」策略
 * （原 `main.ts` 里的 `rememberState` / `setHighlight` / `restoreObject` 移到这里）。
 *
 * **核心设计：材质状态快照。** 每个构件的材质状态（颜色、自发光、透明度、
 * 是否透明、是否写深度）在首次触碰前被记下来，之后任何特效都能被完整撤销，
 * 回到模型出厂状态。
 *
 * **为什么必须 clone 材质**：GLTF/程序化模型里多个构件常常**共享同一个材质实例**，
 * 若直接改材质属性，改一个构件会连带改掉所有共享它的构件——这是「调透明一根柱子，
 * 结果所有柱子都透明了」这类 bug 的根源。
 */
import * as THREE from 'three';
import type { ComponentId } from '../../domain/types/component.ts';
import type { VisualEffects } from '../../domain/types/solver.ts';
import type { ModelRegistry, RegisteredComponent } from '../model/registry.ts';

/** 一个材质的可恢复状态快照。 */
interface MaterialSnapshot {
  material: THREE.Material;
  color?: THREE.Color;
  emissive?: THREE.Color;
  emissiveIntensity?: number;
  opacity: number;
  transparent: boolean;
  depthWrite: boolean;
}

/** 高亮色与强度，集中在一处便于调。 */
export const HIGHLIGHT_COLOR = '#ff8a24';
export const HIGHLIGHT_INTENSITY = 0.85;
export const XRAY_COLOR = '#48d1ff';
const XRAY_OPACITY_THRESHOLD = 0.5;

const XRAY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPosition.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const XRAY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(-vViewPos))), 2.0);
    float alpha = clamp(rim * 0.78 * uStrength, 0.0, 0.85);
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const SHARED_FRESNEL_MATERIAL = new THREE.ShaderMaterial({
  uniforms: {
    uColor: { value: new THREE.Color(XRAY_COLOR) },
    uStrength: { value: 1.0 },
  },
  vertexShader: XRAY_VERTEX_SHADER,
  fragmentShader: XRAY_FRAGMENT_SHADER,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
});
SHARED_FRESNEL_MATERIAL.customProgramCacheKey = () => 'archcomposer-xray-fresnel-v1';

const SHARED_EDGE_MATERIAL = new THREE.LineBasicMaterial({
  color: XRAY_COLOR,
  transparent: true,
  opacity: 0.55,
  depthWrite: false,
});

interface XrayOverlayItem {
  parent: THREE.Object3D;
  shell: THREE.Mesh;
  edges: THREE.LineSegments;
  edgesGeometry: THREE.EdgesGeometry;
  fresnelMaterial: THREE.ShaderMaterial;
}

const NOOP_RAYCAST = () => {};

function collectTargetMeshes(object: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  object.traverse((node) => {
    if (node.userData?.xrayOverlay) return;
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry) meshes.push(mesh);
  });
  return meshes;
}

export function materialsOf(object: THREE.Object3D): THREE.Material[] {
  const mesh = object as THREE.Mesh;
  if (!mesh.isMesh || !mesh.material) return [];
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/**
 * 特效管理器：以**构件 ID** 为键施加视觉状态，而不是以 THREE 对象为键。
 *
 * **为什么用 ID 而不是对象引用**：因为 `VisualEffects`（领域层）里存的就是 ID
 * （约束 C-4：纯数据、可 JSON 序列化）。分镜文件里不可能存 THREE 对象，
 * 所以施放特效时必须先做一次「ID → 对象」的解析。这个解析放在这里，
 * 让上层（L4）完全不用碰 three。
 */
export class EffectManager {
  private readonly snapshots = new WeakMap<THREE.Object3D, MaterialSnapshot[]>();
  private readonly xrayOverlays = new WeakMap<THREE.Object3D, XrayOverlayItem[]>();
  private xrayMode = true;
  /**
   * 当前被高亮的对象。
   *
   * ⚠️ **不能用 WeakSet**：`WeakSet` 没有 `clear()`，而切换模型或重放分镜时必须
   * 能整体清空。用普通 `Set` 会持有对象引用，所以这里靠 `attach()` 时重建来避免
   * 泄漏——模型切换本来就不频繁。
   */
  private highlighted = new Set<THREE.Object3D>();
  private registry: ModelRegistry | null = null;

  /** 是否启用 X 光透视轮廓叠加（当透明度 < 0.5 时叠加 Fresnel 边光 + 轮廓线）。 */
  isXrayMode(): boolean {
    return this.xrayMode;
  }

  /** 切换 X 光透视模式，并即时同步当前所有透明构件的叠加层。 */
  setXrayMode(enabled: boolean): void {
    if (this.xrayMode === enabled) return;
    this.xrayMode = enabled;
    if (!this.registry) return;
    for (const c of this.registry.components) {
      if (!enabled) {
        this.clearXrayOverlay(c.object);
      } else {
        const mat = materialsOf(c.object)[0];
        if (mat && mat.opacity < XRAY_OPACITY_THRESHOLD) {
          this.syncXrayOverlay(c.object, mat.opacity);
        }
      }
    }
  }

  /** 切换模型时调用：换掉注册表并清空特效。 */
  attach(registry: ModelRegistry | null): void {
    this.registry = registry;
    this.highlighted = new Set();
  }

  get model(): ModelRegistry | null {
    return this.registry;
  }

  /** 首次触碰某对象前记录其材质状态。可重复调用，只记一次。 */
  remember(object: THREE.Object3D): void {
    if (this.snapshots.has(object)) return;
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.material) {
      // clone：避免改动影响共享同一材质实例的其它构件
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map((m) => m.clone())
        : mesh.material.clone();
    }
    this.snapshots.set(
      object,
      materialsOf(object).map((material) => {
        const m = material as THREE.MeshStandardMaterial;
        return {
          material,
          color: m.color?.clone(),
          emissive: m.emissive?.clone(),
          emissiveIntensity: m.emissiveIntensity,
          opacity: material.opacity,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
        };
      }),
    );
  }

  isHighlighted(object: THREE.Object3D): boolean {
    return this.highlighted.has(object);
  }

  setHighlight(object: THREE.Object3D, enabled: boolean): void {
    this.remember(object);
    for (const material of materialsOf(object)) {
      const m = material as THREE.MeshStandardMaterial;
      if (enabled && m.emissive) {
        m.emissive.set(HIGHLIGHT_COLOR);
        m.emissiveIntensity = HIGHLIGHT_INTENSITY;
      } else if (m.emissive) {
        const snapshot = this.snapshots.get(object)?.find((s) => s.material === material);
        m.emissive.copy(snapshot?.emissive ?? new THREE.Color(0));
        m.emissiveIntensity = snapshot?.emissiveIntensity ?? 1;
      }
    }
    if (enabled) this.highlighted.add(object);
    else this.highlighted.delete(object);
  }

  setOpacity(object: THREE.Object3D, opacity: number): void {
    this.remember(object);
    for (const material of materialsOf(object)) {
      const nextTransparent = opacity < 1;
      const transparentChanged = material.transparent !== nextTransparent;
      material.transparent = nextTransparent;
      material.opacity = opacity;
      // depthWrite 必须跟着走：半透明还写深度会导致自身的背面被裁掉，出现「空洞」
      material.depthWrite = opacity >= 1;
      // 仅在 transparent 开关翻转时才需重新编译着色器程序
      if (transparentChanged) material.needsUpdate = true;
    }
    this.syncXrayOverlay(object, opacity);
  }

  private syncXrayOverlay(object: THREE.Object3D, opacity: number): void {
    if (!this.xrayMode || opacity >= XRAY_OPACITY_THRESHOLD) {
      this.clearXrayOverlay(object);
      return;
    }
    const strength = Math.max(0, Math.min(1, 1 - opacity));
    let items = this.xrayOverlays.get(object);
    if (!items) {
      items = [];
      for (const mesh of collectTargetMeshes(object)) {
        const fresnelMaterial = SHARED_FRESNEL_MATERIAL.clone();
        fresnelMaterial.uniforms.uStrength.value = strength;

        const shell = new THREE.Mesh(mesh.geometry, fresnelMaterial);
        shell.userData.xrayOverlay = true;
        shell.raycast = NOOP_RAYCAST;
        shell.renderOrder = 2;

        const edgesGeometry = new THREE.EdgesGeometry(mesh.geometry, 30);
        const edges = new THREE.LineSegments(edgesGeometry, SHARED_EDGE_MATERIAL);
        edges.userData.xrayOverlay = true;
        edges.raycast = NOOP_RAYCAST;
        edges.renderOrder = 3;

        mesh.add(shell);
        mesh.add(edges);
        items.push({ parent: mesh, shell, edges, edgesGeometry, fresnelMaterial });
      }
      this.xrayOverlays.set(object, items);
    } else {
      for (const item of items) {
        item.fresnelMaterial.uniforms.uStrength.value = strength;
      }
    }
  }

  private clearXrayOverlay(object: THREE.Object3D): void {
    const items = this.xrayOverlays.get(object);
    if (!items) return;
    for (const item of items) {
      item.parent.remove(item.shell);
      item.parent.remove(item.edges);
      item.edgesGeometry.dispose();
      item.fresnelMaterial.dispose();
    }
    this.xrayOverlays.delete(object);
  }

  setVisible(object: THREE.Object3D, visible: boolean): void {
    object.visible = visible;
  }

  /** 恢复单个构件的出厂状态。 */
  restore(object: THREE.Object3D): void {
    this.clearXrayOverlay(object);
    const snapshots = this.snapshots.get(object) ?? [];
    for (const state of snapshots) {
      const material = state.material as THREE.MeshStandardMaterial;
      if (state.color && material.color) material.color.copy(state.color);
      if (state.emissive && material.emissive) material.emissive.copy(state.emissive);
      if (state.emissiveIntensity !== undefined && 'emissiveIntensity' in material) {
        material.emissiveIntensity = state.emissiveIntensity;
      }
      const transparentChanged = material.transparent !== state.transparent;
      material.opacity = state.opacity;
      material.transparent = state.transparent;
      material.depthWrite = state.depthWrite;
      if (transparentChanged) material.needsUpdate = true;
    }
    object.visible = true;
    this.highlighted.delete(object);
  }

  /** 恢复全部构件（切换模型、退出分镜播放时调用）。 */
  restoreAll(): void {
    if (!this.registry) return;
    for (const c of this.registry.components) this.restore(c.object);
  }

  /**
   * 施加一组 `VisualEffects`。
   *
   * **实现方式是「先全部复原，再施加」**，而不是「算出与上一组效果的差集」。
   * 理由：差分实现要维护「上一组效果」的状态，任何一处漏掉更新就会留下
   * 「幽灵高亮」；而全量复位在这个体量（86 个构件）下只需几毫秒，
   * 换来的是**幂等性**——同一组特效施加两次的结果必然相同。
   */
  apply(effects: VisualEffects): void {
    if (!this.registry) return;
    this.restoreAll();

    for (const id of effects.highlight) {
      const entry = this.byId(id);
      if (entry) this.setHighlight(entry.object, true);
    }
    for (const t of effects.transparent) {
      const entry = this.byId(t.id);
      if (entry) this.setOpacity(entry.object, t.opacity);
    }
    for (const id of effects.hidden) {
      const entry = this.byId(id);
      if (entry) this.setVisible(entry.object, false);
    }
  }

  /**
   * 从当前场景状态**反向导出**一组 `VisualEffects`。
   *
   * 用途：示范录制（M5）与保存分镜。这里只能读出「高亮、透明、隐藏」三类可表达
   * 的状态；像「材质颜色被就地改过」这类不在 `VisualEffects` 里的变化会被忽略，
   * 这是有意的——分镜只记录可复现的语义状态。
   */
  capture(): VisualEffects {
    const effects: VisualEffects = { highlight: [], transparent: [], hidden: [] };
    if (!this.registry) return effects;
    for (const c of this.registry.components) {
      if (!c.object.visible) effects.hidden.push(c.id);
      if (this.highlighted.has(c.object)) effects.highlight.push(c.id);
      const material = materialsOf(c.object)[0];
      if (material && material.opacity < 1) {
        effects.transparent.push({ id: c.id, opacity: Number(material.opacity.toFixed(3)) });
      }
    }
    return effects;
  }

  private byId(id: ComponentId): RegisteredComponent | undefined {
    return this.registry?.byId.get(id);
  }
}
