# ArchComposer 视觉交互与光影渲染升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 面向演示打造「建筑宣传片」质感——实现天光同步写实光影与轻量电影后处理、大气自然地平线背景、根治实景 GLB 高视角底座闪烁、升级柔和电影级构件展示与宣传片镜头语言。

**Architecture:** 严格保持 L1–L5 单向分层：在 L2 运行时拆分环境/天穹/单层着色器地面与 PMREM 烘焙模块（`environment.ts`）、GLB 材质校准器（`material-calibrate.ts`）、带 `groundOffset` 与收紧 `near/far` 的取景数学（`framing.ts`）、集成轻量 GTAO+Bloom 与 `flyTo`/控制权接管的 `Viewport`（`viewport.ts`），以及差量帧驱动补间与暖金呼吸边缘光的 `EffectManager`（`effects.ts`）；在 L3 领域层新增纯数学 `crane` 运镜（`motion.ts`）；在 L4 播放层（`playback.ts`）与入口装配（`main.ts`）串起舒缓宣传片节奏、拖拽自动暂停与主循环 `dt` 驱动。

**Architecture Diagram:**

```mermaid
graph TD
    subgraph "L5 / Entry (src/main.ts)"
        M[animate loop & UI wiring]
    end

    subgraph "L4 App (src/app/playback)"
        PB[PlaybackController<br/>unhurried arc, diff effects, auto-pause]
    end

    subgraph "L3 Domain (src/domain/motion)"
        MO[motion.ts + types/motion.ts<br/>orbit / dolly / drift / crane]
    end

    subgraph "L2 Runtime (src/runtime)"
        VP[Viewport<br/>PMREM, GTAO+Bloom, flyTo, control lock]
        ENV[environment.ts<br/>sky dome, PMREM baker, single-layer stone ground, ridges]
        FR[framing.ts<br/>seatForFraming + groundOffset, near/far 1:3500]
        MC[material-calibrate.ts<br/>anisotropy, envMapIntensity, alphaTest fix]
        EF[EffectManager<br/>diff fade, warm gold Fresnel highlight, frosted X-ray]
    end

    M --> VP
    M --> EF
    M --> MC
    M --> PB
    VP --> ENV
    VP --> FR
    PB --> VP
    PB --> EF
    PB --> MO
```

**Tech Stack:** TypeScript 6, Three.js 0.186 (`EffectComposer`, `GTAOPass`, `UnrealBloomPass`, `OutputPass`, `PMREMGenerator`, `OrbitControls`), Vite 8, Vitest 5 (`node` / `happy-dom`).

**Spec:** [2026-12-16-visual-interaction-upgrade-design.md](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/docs/superpowers/specs/2026-12-16-visual-interaction-upgrade-design.md)

## Global Constraints

- L3 领域层（`src/domain/`）严禁 import `three`、`runtime/`、`app/`、`ui/`（由 `npm run check:layering` 强制守卫）。
- 零外部 `.hdr`/`.exr` 资产依赖，所有天空、PMREM 环境光与石材地面纹理程序化生成，离线可秒开。
- Node / happy-dom 环境无 WebGL 时，`framing.ts`、`material-calibrate.ts`、`effects.ts`、`motion.ts`、`playback.ts` 均须无报错运行并通过现有全部单测。
- 兼容现有分镜 JSON（`VisualEffects`、`CameraMotion`）及视口工具栏全部交互按钮（南/东/北/西/顶、晴日/黄昏/棚拍、AO、X 光透视、重置、网格）。
- 播放途中用户主动拖拽或滚轮缩放时，必须立即自动暂停播放并将相机控制权无冲突交还鼠标。

## Review Focus

- **高视角下实景 GLB 底座与地面共面闪烁**：`normalizeExternalModel(..., groundY + item.groundOffset)` 后再调用 `seatForFraming(..., groundOffset)` 时，模型底面必须严格保持在 `groundY + groundOffset` 且再次调用幂等（Task 1 断言）。
- **切预设 / 卸载时 PMREM 显存泄漏与无 WebGL 降级**：连续切换 `day` → `sunset` → `studio` 及 `dispose()` 必须释放旧 `WebGLRenderTarget`；GTAO/Bloom 初始化异常时静默回退 `renderer.render()`（Task 3 断言/保护）。
- **GLB 镂空材质（`alphaTest > 0`）透明排序闪烁**：校准器不得把 `alphaTest > 0` 的雕花/树叶设为 `transparent = true, depthWrite = false`，应规范为 `transparent = false, depthWrite = true`（Task 2 断言）。
- **连续分镜步骤切换时 `EffectManager` 闪烁与旧单测回归**：`apply(effects)` 不传 `durationMs` 时保持同步幂等兼容既有单测；传入 `durationMs > 0` 时不得调用 `restoreAll()` 硬切，且隐藏构件在淡出到 0 后才置 `visible = false`，高亮叠加层不干扰 `raycast` 和 `capture()`（Task 4 断言）。
- **播放控制器与精简 Mock Viewport 兼容 & 拖拽自动暂停**：`playback.ts` 调用 `viewport.setExternalCameraControl?.(...)` / `flyTo?.(...)` 必须容忍精简 mock；用户拖拽触发 `pause()` 后立刻释放外部相机锁并停止 rAF（Task 5 & Task 6 断言）。

---

### Task 1: Framing & Ground-Offset Anti-Flicker Math

**Files:**
- Modify: [framing.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/runtime/scene/framing.ts)
- Test: [framing.test.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/__tests__/framing.test.ts)

**Interfaces:**
- Consumes: none
- Produces:
  - `FRAMING_RATIO` with `near: 1 / 100` (`0.01`), `far: 35` (so `far / near <= 3500` for all `maxDim >= 2`)
  - `seatForFraming(root: THREE.Object3D, keepOrigin: boolean, groundY?: number, groundOffset?: number): { size: THREE.Vector3; center: THREE.Vector3; isEmpty: boolean }`

- [ ] **Step 1: Write failing tests in `src/__tests__/framing.test.ts`**

Add two test cases to `src/__tests__/framing.test.ts`:
```ts
it('★ 传入 groundOffset 时保留模型底面离地微距且重复调用幂等（防止底座与地面共面闪烁）', () => {
  const root = tallTree();
  const offset = 0.03;
  normalizeExternalModel(root, { targetMaxDimension: 18, groundY: GROUND_Y + offset });
  seatForFraming(root, false, GROUND_Y, offset);
  const first = new THREE.Box3().setFromObject(root);
  expect(first.min.y).toBeCloseTo(GROUND_Y + offset, 4);

  seatForFraming(root, false, GROUND_Y, offset);
  const second = new THREE.Box3().setFromObject(root);
  expect(second.min.y).toBeCloseTo(first.min.y, 6);
});

it('★ 相机远近裁面比收紧至 <= 4000（保障高视角深度缓冲精度，避免 Z-fighting）', () => {
  for (const dim of [2, 12, 18, 60]) {
    const f = solveFraming([dim, dim, dim], false);
    expect(f.far / f.near).toBeLessThanOrEqual(4000);
    expect(f.near).toBeGreaterThan(0);
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/framing.test.ts`
Expected: FAIL (`seatForFraming` ignores 4th arg / `far / near` is `100000`).

- [ ] **Step 3: Update `FRAMING_RATIO` and `seatForFraming` in `src/runtime/scene/framing.ts`**

- Update `FRAMING_RATIO`:
  ```diff
  -  near: 1 / 1000,
  -  far: 100,
  +  near: 1 / 100,
  +  far: 35,
  ```
- Update `seatForFraming(root: THREE.Object3D, keepOrigin: boolean, groundY = -0.46, groundOffset = 0)` so `root.position.y += (groundY + groundOffset) - box.min.y`.
- Verify `small = solveFraming([2, 2, 2], true)` gives `small.near = 0.02 < 0.1` (existing test passes).

- [ ] **Step 4: Run tests to verify pass**

Run: `npx vitest run src/__tests__/framing.test.ts`
Expected: PASS (all existing + 2 new tests).

- [ ] **Step 5: Commit**

```powershell
git add src/runtime/scene/framing.ts src/__tests__/framing.test.ts
git commit -m "fix(framing): tighten near/far ratio and preserve groundOffset to prevent base z-fighting"
```

---

### Task 2: Showcase GLB Material Calibration Helper

**Files:**
- Create: `src/runtime/model/material-calibrate.ts`
- Test: `src/__tests__/material-calibrate.test.ts`

**Interfaces:**
- Consumes: `three`
- Produces:
  - `export interface CalibrateMaterialOptions { maxAnisotropy?: number; minEnvMapIntensity?: number; maxEnvMapIntensity?: number }`
  - `export function calibrateModelMaterials(root: THREE.Object3D, options?: CalibrateMaterialOptions): number` (returns calibrated material count)

- [ ] **Step 1: Write failing tests in `src/__tests__/material-calibrate.test.ts`**

```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/material-calibrate.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `calibrateModelMaterials` in `src/runtime/model/material-calibrate.ts`**

- Deduplicate shared materials with a `Set<THREE.Material>`.
- Compute normals on any `THREE.Mesh` missing `geometry.getAttribute('normal')`.
- For each `MeshStandardMaterial` / `MeshPhysicalMaterial`:
  - Clamp `envMapIntensity` into `[minEnvMapIntensity ?? 0.95, maxEnvMapIntensity ?? 1.2]`.
  - Apply `anisotropy = Math.min(8, Math.max(1, options.maxAnisotropy ?? 8))` to `map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap`, `emissiveMap` (mark `tex.needsUpdate = true` when changed).
  - If `mat.alphaTest > 0`: set `mat.transparent = false`, `mat.depthWrite = true`.
  - Set `mat.needsUpdate = true`.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run src/__tests__/material-calibrate.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add src/runtime/model/material-calibrate.ts src/__tests__/material-calibrate.test.ts
git commit -m "feat(model): add GLB material calibration for anisotropy, IBL intensity, and alphaTest stability"
```

---

### Task 3: Atmospheric Environment, Single-Layer Anti-Flicker Ground, Sky-Synced PMREM, Post-Processing & Smooth `Viewport` Camera

**Files:**
- Create: `src/runtime/scene/environment.ts`
- Modify: [viewport.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/runtime/scene/viewport.ts)
- Test: `src/__tests__/environment.test.ts`

**Interfaces:**
- Consumes: `seatForFraming`, `solveFraming`, `FRAMING_RATIO` from `./framing.ts`; `LightingPreset`
- Produces:
  - `src/runtime/scene/environment.ts`:
    - `export type LightingPreset = 'day' | 'sunset' | 'studio'`
    - `export interface LightingTheme { ... }` & `export const LIGHTING_THEMES: Record<LightingPreset, LightingTheme>`
    - `export function createSkyDome(sunDir: THREE.Vector3): THREE.Mesh`
    - `export function createSingleLayerGround(groundY: number): { mesh: THREE.Mesh; uniforms: { uPlazaRadius: { value: number }; uOuterColor: { value: THREE.Color }; uFogColor: { value: THREE.Color }; uFadeStart: { value: number }; uFadeEnd: { value: number } }; dispose: () => void }`
    - `export function createHorizonRidges(groundY: number): { group: THREE.Group; setTheme: (theme: LightingTheme) => void; setScale: (scale: number) => void; dispose: () => void }`
    - `export function createContactShadow(groundY: number): { mesh: THREE.Mesh; dispose: () => void }`
    - `export function bakePresetEnvironment(renderer: THREE.WebGLRenderer, preset: LightingPreset, sunDir: THREE.Vector3): THREE.WebGLRenderTarget | null`
  - `Viewport` additions in `src/runtime/scene/viewport.ts`:
    - `frame(root: THREE.Object3D, keepOrigin?: boolean, options?: { groundOffset?: number }): { size: THREE.Vector3; center: THREE.Vector3 }`
    - `isAoEnabled(): boolean`
    - `setExternalCameraControl(active: boolean): void`
    - `onUserInteract(cb: () => void): () => void`
    - `flyTo(pose: Pose, target: [number, number, number], durationMs?: number): void`
    - `cancelFlyTo(): void`
    - `tick(dtSeconds: number): void`

- [ ] **Step 1: Write failing tests in `src/__tests__/environment.test.ts`**

Test pure geometry/material invariants in Node (no WebGL required):
```ts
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/environment.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/runtime/scene/environment.ts`**

- Define `LIGHTING_THEMES` for `day` (warm crisp daylight `#fff3e0`, sky `#558cc8`→`#bad7f0`→`#ede8df`), `sunset` (warm golden `#ffbe73`, sky `#2d4675`→`#d9845b`→`#efd0b4`), `studio` (clean gallery soft light `#ffffff`, neutral sky `#d8dee7`→`#eceff3`→`#f4f5f7`).
- `createSkyDome`: physically-inspired Rayleigh/Mie sun halo + soft layered FBM cirrus/cumulus clouds + warm horizon band.
- `createSingleLayerGround(groundY)`: single large `CircleGeometry(280, 72)` with opaque `MeshStandardMaterial` (`transparent: false, depthWrite: true`), procedural 512px architectural stone paving map + bumpMap, and `onBeforeCompile` shader injection that blends smoothly from refined inner plaza paving (`r < uPlazaRadius`) to warm outer sandstone/earth tone (`uOuterColor`) and fades seamlessly into `uFogColor` near the horizon (`uFadeStart`..`uFadeEnd`) while keeping full shadow reception.
- `createHorizonRidges(groundY)`: 2 undulating distant ridge rings using custom `ShaderMaterial` with vertical atmospheric height-fade at the bottom (no harsh horizon cut, no toy cone trees).
- `createContactShadow(groundY)`: soft radial shadow plane at `groundY + 0.003` with `polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false`.
- `bakePresetEnvironment(renderer, preset, sunDir)`:
  - For `studio`: bake from `RoomEnvironment`.
  - For `day` / `sunset`: create a temporary lightweight `THREE.Scene` containing a sky dome + subtle warm ground bounce hemisphere, bake via `PMREMGenerator.fromScene(envScene, 0.035)`, and dispose all temporary geometries/materials/PMREMGenerator in `finally`.

- [ ] **Step 4: Upgrade `src/runtime/scene/viewport.ts`**

- Replace old multi-layer `ground` + `plazaCurb` + `meadowGround` + `treesGroup` + `mNear`/`mFar` with `environment.ts` (`skyDome`, `singleLayerGround`, `horizonRidges`, `contactShadow`).
- Update `setLightingPreset(preset)` to apply `LIGHTING_THEMES[preset]`, toggle `horizonRidges.group.visible = preset !== 'studio'`, re-bake `scene.environment` via `bakePresetEnvironment` (disposing previous `environmentTarget`), and update ground/fog uniforms.
- Upgrade `setAoEnabled(enabled)` post-processing stack to `RenderPass` → `GTAOPass` (restrained `blendIntensity: 0.55`, `radius: 0.45`, `samples: 12`) → `UnrealBloomPass` (restrained `threshold: 0.94`, `strength: 0.16`, `radius: 0.45`) → `OutputPass`, and attempt `this.setAoEnabled(true)` at end of constructor (gracefully falling back to `false` on error). Add `isAoEnabled()`.
- Update `frame(root, keepOrigin = false, options?: { groundOffset?: number })` to pass `options?.groundOffset ?? 0` into `seatForFraming` and remember `this.framedGroundOffset` for `resetView`.
- Implement smooth camera `flyTo(pose, target, durationMs = 700)` with smootherstep easing + slight anti-clipping arc, driven by `tick(dtSeconds)`. Wire `setPresetView` and `resetView` to use `flyTo`.
- Implement `setExternalCameraControl(active)` (skips `controls.update()` in `render()` when `active || flyState !== null`) and `onUserInteract(cb)` wired to `this.controls.addEventListener('start', ...)` which immediately calls `cancelFlyTo()` and invokes registered listeners.

- [ ] **Step 5: Run tests & typecheck**

Run: `npx vitest run src/__tests__/environment.test.ts src/__tests__/framing.test.ts` and `npm run check`
Expected: PASS and 0 TypeScript errors.

- [ ] **Step 6: Commit**

```powershell
git add src/runtime/scene/environment.ts src/runtime/scene/viewport.ts src/__tests__/environment.test.ts
git commit -m "feat(viewport): sky-synced PMREM, single-layer stone ground, GTAO+Bloom, and smooth camera flyTo"
```

---

### Task 4: Cinematic Smooth `EffectManager` (Warm Gold Breathing Highlight, Frosted X-Ray & Differential Fade)

**Files:**
- Modify: [effects.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/runtime/effects/effects.ts)
- Test: [effects.test.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/__tests__/effects.test.ts)

**Interfaces:**
- Consumes: `ModelRegistry`, `VisualEffects`
- Produces:
  - `HIGHLIGHT_COLOR = '#f5b855'` (warm gold), `XRAY_COLOR = '#f3ead8'` (warm frosted ivory)
  - `EffectManager.apply(effects: VisualEffects, options?: { durationMs?: number }): void`
  - `EffectManager.tick(dtSeconds: number): void`
  - Existing methods (`setHighlight`, `setOpacity`, `setVisible`, `restore`, `restoreAll`, `capture`, `isXrayMode`, `setXrayMode`) keep exact signatures & backwards-compatible synchronous behavior.

- [ ] **Step 1: Write failing tests in `src/__tests__/effects.test.ts`**

Add test cases verifying:
```ts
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

  // tick 驱动呼吸动画不报错
  effects.tick(0.5);
  expect(effects.capture().highlight).toEqual(['demohall@1/column_e__01']);

  effects.setHighlight(mesh, false);
  expect(mesh.children.filter((c) => c.userData.highlightOverlay === true)).toHaveLength(0);
});

it('★ 差量平滑 apply(effects, { durationMs }) 不硬切，隐藏构件淡出到 0 后才置 visible = false', () => {
  const { mesh, effects } = buildFixture();
  const id = 'demohall@1/column_e__01';
  effects.apply({ highlight: [], transparent: [], hidden: [id] }, { durationMs: 500 });

  // 刚开始淡出时仍可见，避免突兀闪没
  effects.tick(0.25);
  expect(mesh.visible).toBe(true);
  expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeLessThan(1);
  expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeGreaterThan(0);

  // 过渡结束后置为不可见
  effects.tick(0.3);
  expect(mesh.visible).toBe(false);

  // 重新显现时立即恢复 visible 并平滑淡入
  effects.apply({ highlight: [], transparent: [], hidden: [] }, { durationMs: 500 });
  effects.tick(0.25);
  expect(mesh.visible).toBe(true);
  expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeGreaterThan(0);
  effects.tick(0.3);
  expect((mesh.material as THREE.MeshStandardMaterial).opacity).toBeCloseTo(1, 3);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/effects.test.ts`
Expected: FAIL (`polygonOffset` false, `highlightOverlay` missing, `tick` not a function).

- [ ] **Step 3: Upgrade `src/runtime/effects/effects.ts`**

- Update `HIGHLIGHT_COLOR = '#f5b855'`, `HIGHLIGHT_INTENSITY = 0.16` (restrained warm lift preserving GLB textures), `XRAY_COLOR = '#f3ead8'` (warm frosted ivory).
- Add `polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1` to `SHARED_FRESNEL_MATERIAL` and `SHARED_EDGE_MATERIAL`.
- Add warm gold highlight Fresnel shell (`userData.highlightOverlay = true`, `NOOP_RAYCAST`, `polygonOffset: true`, `AdditiveBlending`, `uPulse` uniform driven by `tick(dt)` with ~3.2s breathing cycle). Exclude both `xrayOverlay` and `highlightOverlay` in `collectTargetMeshes`.
- Implement differential transition state map `transitions = new Map<THREE.Object3D, TransitionState>()` tracking smooth interpolation for `opacity`, `highlightWeight`, and `targetHidden`:
  - `apply(effects, { durationMs = 0 })`: when `durationMs <= 0`, keep synchronous fast path; when `durationMs > 0`, compute per-component target state across `this.registry.components` without calling `restoreAll()`, and enqueue smooth transitions.
  - `tick(dtSeconds)`: advance breathing clock (`pulseTime += dtSeconds`), update all active highlight shell `uPulse` uniforms, and step all active `transitions` using smootherstep easing (setting `object.visible = false` only when `targetHidden` completes, and setting `object.visible = true` immediately when un-hiding).
  - Clear active transitions on `restore()`, `restoreAll()`, and `attach()`.

- [ ] **Step 4: Run test to verify pass**

Run: `npx vitest run src/__tests__/effects.test.ts`
Expected: PASS (all existing + 3 new tests).

- [ ] **Step 5: Commit**

```powershell
git add src/runtime/effects/effects.ts src/__tests__/effects.test.ts
git commit -m "feat(effects): warm gold breathing highlight, frosted anti-flicker X-ray, and differential fade transitions"
```

---

### Task 5: Cinematic `crane` Motion & Unhurried Playback Controller

**Files:**
- Modify: [types/motion.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/domain/types/motion.ts)
- Modify: [motion.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/domain/motion/motion.ts)
- Modify: [playback.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/app/playback/playback.ts)
- Test: [motion.test.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/__tests__/motion.test.ts)

**Interfaces:**
- Consumes: `Viewport.setExternalCameraControl?`, `Viewport.flyTo?`, `EffectManager.apply(effects, { durationMs })`
- Produces:
  - `MotionKind.Crane = 'crane'` and `craneMotion(elevationDelta?: number, degrees?: number, pivot?: Vec3 | null): CameraMotion`
  - `CameraMotion.elevationDelta?: number`
  - `interpolatePoseArc(a: Pose, b: Pose, t: number, pivot?: Vec3): Pose` (exported for testability)
  - `PlaybackController` properly locks/releases `viewport.setExternalCameraControl?.(true/false)` on `play`/`pause`/`stop`/completion and uses smooth `flyTo` in `previewStep`.

- [ ] **Step 1: Write failing tests in `src/__tests__/motion.test.ts`**

Add tests for `craneMotion`, `poseAtMotion` for `crane`, and `PlaybackController` external camera control lock/release:
```ts
it('★ crane 缓升揭示运镜：随 t 升高相机高度并始终注视枢轴', () => {
  const step: StoryboardStep = {
    ...createStep(singleTarget('hall@1/column_c__01'), '缓升揭示'),
    camera: southPose(),
    motion: craneMotion(3.0, 12),
  };
  const scene = testScene();
  const c0 = poseAtMotion(step, scene, 0)!;
  const c1 = poseAtMotion(step, scene, 1)!;
  expect(c1.position[1] - c0.position[1]).toBeCloseTo(3.0, 4);
  expect(describeMotion(craneMotion(3.0, 12))).toContain('缓升');
});

it('★ 播放开始时锁定外部相机控制，暂停或停止时立即释放', async () => {
  // verify setExternalCameraControl called with true on play() and false on pause()/stop()
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run src/__tests__/motion.test.ts`
Expected: FAIL (`craneMotion` not exported, `setExternalCameraControl` not called).

- [ ] **Step 3: Implement `crane` motion in `src/domain/types/motion.ts` and `src/domain/motion/motion.ts`**

- Add `Crane: 'crane'` to `MotionKind`, `crane: '缓升揭示'` to `MOTION_KIND_LABELS`, optional `elevationDelta?: number` to `CameraMotion`, `craneMotion(elevationDelta = 2.4, degrees = 10, pivot: Vec3 | null = null)`, description branch in `describeMotion`, and preset entry `{ kind: 'crane', degrees: 10, elevationDelta: 2.4, label: '缓升揭示全貌 · Crane Rise' }` in `MOTION_PRESETS`.
- In `motion.ts` `poseAtMotion`: handle `MotionKind.Crane` by gently orbiting `degrees * clamped`, adding `elevationDelta * clamped` to `position[1]`, and pointing `quatLookAt(v3sub(pivot, position), [0, 1, 0])`. (Zero `three` imports!)

- [ ] **Step 4: Upgrade `src/app/playback/playback.ts`**

- Upgrade `interpolatePoseArc(a, b, t, pivot?)`: when `pivot` is supplied and horizontal sweep around `pivot` exceeds ~35°, interpolate azimuth/radius spherically around `pivot` plus gentle Y arc lift so large angle shifts sweep gracefully around the building instead of clipping straight through it.
- Unhurried promo-film pacing:
  - Transition duration `transMs`: for smooth transitions, `Math.min(Math.max(1100, Math.min(2200, dist * 165)), duration * 0.45)`.
  - Idle breathing drift: gentle `4°` slow drift with smooth ease-in-out.
- Replace hard-cut `effects.apply(...)` in `runStep` with smooth differential `deps.effects.apply(step.effects, { durationMs: Math.max(450, Math.min(800, transMs || 550)) })` (removing the manual per-frame `setOpacity` loop since `EffectManager.tick()` now drives all fades smoothly without `restoreAll()` flashes).
- Call `deps.viewport.setExternalCameraControl?.(true)` on `play()` and `deps.viewport.setExternalCameraControl?.(false)` on `pause()`, `stop()`, blocked pause, and final step completion.
- In `previewStep(index)`: use `deps.viewport.flyTo?.(step.camera, targetCenter, 650)` (falling back to `setPose` if `flyTo` is absent on mock) and `deps.effects.apply(step.effects, { durationMs: 420 })`.

- [ ] **Step 5: Run tests & layering check**

Run: `npx vitest run src/__tests__/motion.test.ts` and `npm run check:layering`
Expected: PASS and zero layering violations.

- [ ] **Step 6: Commit**

```powershell
git add src/domain/types/motion.ts src/domain/motion/motion.ts src/app/playback/playback.ts src/__tests__/motion.test.ts
git commit -m "feat(playback): add crane motion, unhurried orbital arc transitions, and camera control handoff"
```

---

### Task 6: Main App Wiring, Auto-Pause on Drag, & End-to-End Verification

**Files:**
- Modify: [main.ts](file:///C:/Users/Sparky/.gemini/antigravity/worktrees/archcomposer_stage4/optimize_visual_lighting_and_rendering/src/main.ts)

**Interfaces:**
- Consumes: `calibrateModelMaterials`, `Viewport.frame(..., { groundOffset })`, `Viewport.tick`, `Viewport.onUserInteract`, `Viewport.isAoEnabled`, `EffectManager.tick`
- Produces: complete wired application with default-on AO+Bloom synced to toolbar button, auto-pause on viewport drag, and calibrated showcase GLB loading.

- [ ] **Step 1: Wire `main.ts`**

- Replace inline `prepareShowcaseTree` with `calibrateModelMaterials(gltf.scene, { maxAnisotropy: viewport.renderer.capabilities.getMaxAnisotropy() })`.
- Update `adoptModel` to accept optional `groundOffset = 0` and pass `{ groundOffset }` into `viewport.frame(root, keepOrigin, { groundOffset })`; pass `item.groundOffset` from `loadShowcaseModel`.
- In `animate()` loop, compute clamped `dt = Math.min(0.05, (now - lastFrameTime) / 1000)` and call `viewport.tick(dt)` and `effects.tick(dt)` before `viewport.render()`.
- Register `viewport.onUserInteract(() => { if (playback.isPlaying()) playback.pause(); })` so dragging/scrolling during playback auto-pauses immediately and hands camera control to the user.
- Sync initial `#toggle-ao` button `aria-pressed` and `.is-active` class with `viewport.isAoEnabled()`.

- [ ] **Step 2: Run full project verification suite**

Run: `npm run verify`
Expected: TypeScript check, layering check, generators, smoke checks, walkthrough, and all Vitest tests PASS with exit code 0.

- [ ] **Step 3: Build production bundle**

Run: `npm run build`
Expected: Clean Vite + `tsc` production build with exit code 0.

- [ ] **Step 4: Visual verification in browser**

Start dev server (`npm run dev`), inspect live rendered Showcase GLB models (`littlest-tokyo`, `devonaboy-mosque`, `taj-mahal`) across `day`/`sunset`/`studio` presets, high-elevation top/oblique angles (confirming zero base flickering), smooth preset `flyTo`, and storyboard playback (confirming warm gold breathing highlight, smooth fade transitions, and drag auto-pause).

- [ ] **Step 5: Commit**

```powershell
git add src/main.ts
git commit -m "feat(app): wire calibrated GLB loading, frame-driven visual ticks, and playback auto-pause on drag"
```
