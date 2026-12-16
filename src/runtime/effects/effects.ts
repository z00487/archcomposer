/**
 * L2 运行时 · M3 视觉效果（柔和电影级暖金高亮 / 温润透视轮廓 / 差量平滑过渡）
 *
 * **核心设计：材质状态快照 + 差量帧驱动补间。**
 *  - 每个构件的材质状态在首次触碰前被记录，随时可无损复原；
 *  - 高亮改用「暖金微呼吸 Fresnel 边缘光壳 + 克制低强度提亮」，保留实景 GLB 原始材质纹理；
 *  - 遮挡半透明采用温润素白/浅金磨砂透视轮廓，且与高亮壳体统一启用负 `polygonOffset` 防共面闪烁；
 *  - 分镜步骤切换支持 `apply(effects, { durationMs })` 差量淡入淡出（由 `tick(dt)` 驱动），
 *    消除 `restoreAll()` 硬切跳闪。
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

export interface ApplyEffectsOptions {
  /** 过渡时长（毫秒）。0 或省略表示立即生效；> 0 时走差量平滑淡入淡出。 */
  durationMs?: number;
}

/** 暖金高亮色与克制提亮强度（保留建筑原始纹理细节）。 */
export const HIGHLIGHT_COLOR = '#f5b855';
export const HIGHLIGHT_INTENSITY = 0.16;
/** 温润素白/浅金透视轮廓色（融入温暖写实宣传片氛围）。 */
export const XRAY_COLOR = '#f3ead8';
const XRAY_OPACITY_THRESHOLD = 0.5;

const FRESNEL_VERTEX_SHADER = /* glsl */ `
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
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(-vViewPos))), 2.2);
    float alpha = clamp(rim * 0.62 * uStrength, 0.0, 0.72);
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const HIGHLIGHT_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform float uPulse;
  varying vec3 vNormal;
  varying vec3 vViewPos;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(-vViewPos))), 2.4);
    float alpha = clamp(rim * 0.72 * uStrength * uPulse, 0.0, 0.78);
    gl_FragColor = vec4(uColor, alpha);
  }
`;

const SHARED_FRESNEL_MATERIAL = new THREE.ShaderMaterial({
  uniforms: {
    uColor: { value: new THREE.Color(XRAY_COLOR) },
    uStrength: { value: 1.0 },
  },
  vertexShader: FRESNEL_VERTEX_SHADER,
  fragmentShader: XRAY_FRAGMENT_SHADER,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  blending: THREE.AdditiveBlending,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});
SHARED_FRESNEL_MATERIAL.customProgramCacheKey = () => 'archcomposer-xray-fresnel-v2';

const SHARED_EDGE_MATERIAL = new THREE.LineBasicMaterial({
  color: XRAY_COLOR,
  transparent: true,
  opacity: 0.42,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});

const SHARED_HIGHLIGHT_MATERIAL = new THREE.ShaderMaterial({
  uniforms: {
    uColor: { value: new THREE.Color(HIGHLIGHT_COLOR) },
    uStrength: { value: 1.0 },
    uPulse: { value: 1.0 },
  },
  vertexShader: FRESNEL_VERTEX_SHADER,
  fragmentShader: HIGHLIGHT_FRAGMENT_SHADER,
  transparent: true,
  depthWrite: false,
  side: THREE.FrontSide,
  blending: THREE.AdditiveBlending,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1,
});
SHARED_HIGHLIGHT_MATERIAL.customProgramCacheKey = () => 'archcomposer-highlight-fresnel-v1';

interface XrayOverlayItem {
  parent: THREE.Object3D;
  shell: THREE.Mesh;
  edges: THREE.LineSegments;
  edgesGeometry: THREE.EdgesGeometry;
  fresnelMaterial: THREE.ShaderMaterial;
}

interface HighlightOverlayItem {
  parent: THREE.Object3D;
  shell: THREE.Mesh;
  fresnelMaterial: THREE.ShaderMaterial;
}

interface ComponentTransition {
  fromOpacity: number;
  toOpacity: number;
  fromHighlight: number;
  toHighlight: number;
  targetHidden: boolean;
  allowXray: boolean;
  restoreBaselineOnFinish: boolean;
  elapsed: number;
  duration: number;
}

const NOOP_RAYCAST = () => {};

function smootherstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function collectTargetMeshes(object: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  object.traverse((node) => {
    if (node.userData?.xrayOverlay || node.userData?.highlightOverlay) return;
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

export class EffectManager {
  private readonly snapshots = new WeakMap<THREE.Object3D, MaterialSnapshot[]>();
  private readonly xrayOverlays = new WeakMap<THREE.Object3D, XrayOverlayItem[]>();
  private readonly highlightOverlays = new WeakMap<THREE.Object3D, HighlightOverlayItem[]>();
  private readonly highlightWeights = new WeakMap<THREE.Object3D, number>();
  private readonly activeHighlightObjects = new Set<THREE.Object3D>();
  private readonly transitions = new Map<THREE.Object3D, ComponentTransition>();

  private xrayMode = true;
  private highlighted = new Set<THREE.Object3D>();
  private registry: ModelRegistry | null = null;
  private pulseTime = 0;

  isXrayMode(): boolean {
    return this.xrayMode;
  }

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

  attach(registry: ModelRegistry | null): void {
    this.registry = registry;
    this.highlighted = new Set();
    this.activeHighlightObjects.clear();
    this.transitions.clear();
  }

  get model(): ModelRegistry | null {
    return this.registry;
  }

  remember(object: THREE.Object3D): void {
    if (this.snapshots.has(object)) return;
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.material) {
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
    this.transitions.delete(object);
    if (enabled) this.highlighted.add(object);
    else this.highlighted.delete(object);
    this.applyHighlightWeight(object, enabled ? 1 : 0);
  }

  private applyHighlightWeight(object: THREE.Object3D, weight: number): void {
    const w = Math.max(0, Math.min(1, weight));
    this.remember(object);
    this.highlightWeights.set(object, w);

    const hlColor = new THREE.Color(HIGHLIGHT_COLOR);
    for (const material of materialsOf(object)) {
      const m = material as THREE.MeshStandardMaterial;
      if (!m.emissive) continue;
      const snapshot = this.snapshots.get(object)?.find((s) => s.material === material);
      const baseColor = snapshot?.emissive ?? new THREE.Color(0);
      const baseIntensity = snapshot?.emissiveIntensity ?? 1;

      if (w > 1e-3) {
        m.emissive.copy(baseColor).lerp(hlColor, w);
        m.emissiveIntensity = baseIntensity * (1 - w) + HIGHLIGHT_INTENSITY * w;
      } else {
        m.emissive.copy(baseColor);
        m.emissiveIntensity = baseIntensity;
      }
    }

    this.syncHighlightOverlay(object, w);
  }

  private syncHighlightOverlay(object: THREE.Object3D, weight: number): void {
    if (weight <= 1e-3) {
      this.clearHighlightOverlay(object);
      return;
    }
    const pulse = this.currentPulse();
    let items = this.highlightOverlays.get(object);
    if (!items) {
      items = [];
      for (const mesh of collectTargetMeshes(object)) {
        const fresnelMaterial = SHARED_HIGHLIGHT_MATERIAL.clone();
        fresnelMaterial.uniforms.uStrength.value = weight;
        fresnelMaterial.uniforms.uPulse.value = pulse;

        const shell = new THREE.Mesh(mesh.geometry, fresnelMaterial);
        shell.userData.highlightOverlay = true;
        shell.raycast = NOOP_RAYCAST;
        shell.renderOrder = 2;

        mesh.add(shell);
        items.push({ parent: mesh, shell, fresnelMaterial });
      }
      this.highlightOverlays.set(object, items);
      this.activeHighlightObjects.add(object);
    } else {
      for (const item of items) {
        item.fresnelMaterial.uniforms.uStrength.value = weight;
        item.fresnelMaterial.uniforms.uPulse.value = pulse;
      }
    }
  }

  private clearHighlightOverlay(object: THREE.Object3D): void {
    const items = this.highlightOverlays.get(object);
    if (!items) return;
    for (const item of items) {
      item.parent.remove(item.shell);
      item.fresnelMaterial.dispose();
    }
    this.highlightOverlays.delete(object);
    this.activeHighlightObjects.delete(object);
  }

  private currentPulse(): number {
    // 约 3.0 秒周期的柔和呼吸律动
    return 0.78 + 0.22 * Math.sin(this.pulseTime * 2.1);
  }

  setOpacity(object: THREE.Object3D, opacity: number): void {
    this.setOpacityInternal(object, opacity, true);
  }

  private setOpacityInternal(object: THREE.Object3D, opacity: number, allowXray: boolean): void {
    const clamped = Math.max(0, Math.min(1, opacity));
    this.remember(object);
    for (const material of materialsOf(object)) {
      const nextTransparent = clamped < 1;
      const transparentChanged = material.transparent !== nextTransparent;
      material.transparent = nextTransparent;
      material.opacity = clamped;
      material.depthWrite = clamped >= 1;
      if (transparentChanged) material.needsUpdate = true;
    }
    if (allowXray) {
      this.syncXrayOverlay(object, clamped);
    } else {
      this.clearXrayOverlay(object);
    }
  }

  private syncXrayOverlay(object: THREE.Object3D, opacity: number): void {
    if (!this.xrayMode || opacity >= XRAY_OPACITY_THRESHOLD || opacity <= 1e-3) {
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
    this.transitions.delete(object);
    object.visible = visible;
  }

  restore(object: THREE.Object3D): void {
    this.transitions.delete(object);
    this.clearXrayOverlay(object);
    this.clearHighlightOverlay(object);
    this.highlightWeights.set(object, 0);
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

  restoreAll(): void {
    this.transitions.clear();
    if (!this.registry) return;
    for (const c of this.registry.components) this.restore(c.object);
  }

  /**
   * 施加一组 `VisualEffects`。
   * - `durationMs` 为 0 或省略时同步立即生效（幂等兼容单测与即时切换）；
   * - `durationMs > 0` 时做差量平滑过渡（不调用 `restoreAll()` 硬切），由 `tick(dt)` 逐帧推进。
   */
  apply(effects: VisualEffects, options?: ApplyEffectsOptions): void {
    if (!this.registry) return;
    const durationMs = options?.durationMs ?? 0;

    if (durationMs <= 0) {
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
      return;
    }

    const highlightSet = new Set(effects.highlight);
    const hiddenSet = new Set(effects.hidden);
    const transparentMap = new Map(effects.transparent.map((t) => [t.id, t.opacity]));
    const durationSec = durationMs / 1000;

    for (const c of this.registry.components) {
      const obj = c.object;
      const targetHidden = hiddenSet.has(c.id);
      const targetHighlight = highlightSet.has(c.id) ? 1 : 0;
      const hasExplicitTransparent = transparentMap.has(c.id);
      const curMat = materialsOf(obj)[0];
      const baselineOpacity = this.snapshots.get(obj)?.[0]?.opacity ?? (curMat ? curMat.opacity : 1);
      const targetOpacity = targetHidden ? 0 : (transparentMap.get(c.id) ?? baselineOpacity);

      const curOpacity = !obj.visible ? 0 : (curMat ? curMat.opacity : 1);
      const curHighlight = this.highlightWeights.get(obj) ?? (this.highlighted.has(obj) ? 1 : 0);

      if (targetHighlight > 0) this.highlighted.add(obj);
      else this.highlighted.delete(obj);

      // 若状态已与目标一致且可见性也一致，跳过无谓补间
      const opacitySame = Math.abs(curOpacity - targetOpacity) < 1e-3;
      const highlightSame = Math.abs(curHighlight - targetHighlight) < 1e-3;
      const visSame = obj.visible === !targetHidden;
      if (opacitySame && highlightSame && visSame) {
        this.transitions.delete(obj);
        continue;
      }

      const allowXray = !targetHidden && hasExplicitTransparent && targetOpacity < XRAY_OPACITY_THRESHOLD;
      const restoreBaselineOnFinish = !targetHidden && !hasExplicitTransparent && targetHighlight === 0;

      // 从隐藏恢复显现时立即打开 visible 并从 0 淡入（不触发 X 光闪烁）
      if (!targetHidden && !obj.visible) {
        obj.visible = true;
        this.setOpacityInternal(obj, 0, allowXray);
      }

      this.transitions.set(obj, {
        fromOpacity: curOpacity,
        toOpacity: targetOpacity,
        fromHighlight: curHighlight,
        toHighlight: targetHighlight,
        targetHidden,
        allowXray,
        restoreBaselineOnFinish,
        elapsed: 0,
        duration: durationSec,
      });
    }
  }

  /** 主渲染循环逐帧驱动：更新高亮呼吸律动与差量平滑淡入淡出。 */
  tick(dtSeconds: number): void {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
    this.pulseTime += dt;

    const pulse = this.currentPulse();
    for (const obj of this.activeHighlightObjects) {
      const items = this.highlightOverlays.get(obj);
      if (!items) continue;
      for (const item of items) {
        item.fresnelMaterial.uniforms.uPulse.value = pulse;
      }
    }

    if (this.transitions.size === 0) return;
    for (const [obj, tr] of this.transitions) {
      tr.elapsed += dt;
      const rawT = Math.min(1, tr.elapsed / Math.max(tr.duration, 1e-4));
      const e = smootherstep(rawT);

      const nextOpacity = tr.fromOpacity + (tr.toOpacity - tr.fromOpacity) * e;
      const nextHighlight = tr.fromHighlight + (tr.toHighlight - tr.fromHighlight) * e;

      this.setOpacityInternal(obj, nextOpacity, tr.allowXray);
      this.applyHighlightWeight(obj, nextHighlight);

      if (rawT >= 1) {
        if (tr.targetHidden) {
          obj.visible = false;
        } else if (tr.restoreBaselineOnFinish) {
          const snapshots = this.snapshots.get(obj) ?? [];
          for (const state of snapshots) {
            const material = state.material;
            const transparentChanged = material.transparent !== state.transparent;
            material.opacity = state.opacity;
            material.transparent = state.transparent;
            material.depthWrite = state.depthWrite;
            if (transparentChanged) material.needsUpdate = true;
          }
        }
        this.transitions.delete(obj);
      }
    }
  }

  capture(): VisualEffects {
    const effects: VisualEffects = { highlight: [], transparent: [], hidden: [] };
    if (!this.registry) return effects;
    for (const c of this.registry.components) {
      if (!c.object.visible) effects.hidden.push(c.id);
      if (this.highlighted.has(c.object)) effects.highlight.push(c.id);
      const material = materialsOf(c.object)[0];
      if (material && material.opacity < 1 && c.object.visible) {
        effects.transparent.push({ id: c.id, opacity: Number(material.opacity.toFixed(3)) });
      }
    }
    return effects;
  }

  private byId(id: ComponentId): RegisteredComponent | undefined {
    return this.registry?.byId.get(id);
  }
}
