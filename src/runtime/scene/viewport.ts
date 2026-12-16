/**
 * L2 运行时 · M2 场景装配与相机
 *
 * 依据：《项目概要设计文档》§4.1 的 M2、§7.3「`createDemoBuilding` 移到
 * `runtime/model/` 并保留作为无模型时的兜底」。
 *
 * **本模块把「三位一体」的东西（scene / camera / renderer / controls）收在一处**，
 * 对外只暴露少量方法。这样 `main.ts` 就真的只剩装配，逻辑全在各层里（§7.3）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Pose, Vec3 } from '../../domain/types/geometry.ts';
import { clonePose, lerp, poseDistance, quatLookAt, quatSlerp, v3sub } from '../../core/math.ts';
import { FRAMING_RATIO, seatForFraming, solveFraming } from './framing.ts';
import {
  LIGHTING_THEMES,
  bakePresetEnvironment,
  createContactShadow,
  createHorizonRidges,
  createSingleLayerGround,
  createSkyDome,
  type ContactShadowHandle,
  type HorizonRidgesHandle,
  type LightingPreset,
  type SingleLayerGroundHandle,
} from './environment.ts';

export type { LightingPreset };

export interface ViewportSize {
  width: number;
  height: number;
}

export interface FrameOptions {
  /** 实景 GLB 底座离地微距（米），默认 0；防止底座与地面共面产生高视角 Z-fighting。 */
  groundOffset?: number;
}

/** 场景装配的配置。 */
export interface SceneOptions {
  background?: string;
  fogNear?: number;
  fogFar?: number;
  groundY?: number;
  /** 环境光（IBL 贴图）对材质的照明贡献强度。 */
  environmentIntensity?: number;
}

interface FlyToState {
  fromPose: Pose;
  toPose: Pose;
  fromTarget: Vec3;
  toTarget: Vec3;
  elapsed: number;
  duration: number;
}

function smootherstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

export class Viewport {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly ground: THREE.Mesh;
  readonly grid: THREE.GridHelper;

  private readonly container: HTMLElement;
  private readonly groundY: number;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private readonly groundHandle: SingleLayerGroundHandle;
  private readonly ridgesHandle: HorizonRidgesHandle;
  private readonly contactShadowHandle: ContactShadowHandle;
  private readonly baseFogNear: number;
  private readonly baseFogFar: number;
  private readonly customEnvIntensity: number | undefined;

  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private composer: EffectComposer | null = null;
  private gtaoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private aoEnabled = false;
  private lightPreset: LightingPreset = 'day';
  private lastLightScale = 12;

  private framedRoot: THREE.Object3D | null = null;
  private framedKeepOrigin = true;
  private framedGroundOffset = 0;

  private externalCameraControl = false;
  private flyState: FlyToState | null = null;
  private readonly userInteractListeners = new Set<() => void>();
  private readonly handleControlStart: () => void;

  constructor(container: HTMLElement, options: SceneOptions = {}) {
    const theme = LIGHTING_THEMES.day;
    const background = options.background ?? theme.background;
    const groundY = options.groundY ?? -0.46;

    this.container = container;
    this.groundY = groundY;
    this.customEnvIntensity = options.environmentIntensity;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(background);
    this.baseFogNear = options.fogNear ?? 62;
    this.baseFogFar = options.fogFar ?? 215;
    this.scene.fog = new THREE.Fog(background, this.baseFogNear, this.baseFogFar);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.15, 420);
    this.camera.position.set(10, 8, 12);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = theme.exposure;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.target.set(0, 1.8, 0);
    this.controls.minDistance = 3;
    this.controls.maxDistance = 40;

    this.handleControlStart = () => {
      this.cancelFlyTo();
      for (const listener of this.userInteractListeners) listener();
    };
    this.controls.addEventListener('start', this.handleControlStart);

    // 温暖清晰的建筑三点/半球照明
    this.hemiLight = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiIntensity);
    this.scene.add(this.hemiLight);

    const keyLight = new THREE.DirectionalLight(theme.keyColor, theme.keyIntensity);
    keyLight.position.set(
      theme.keyDir[0] * this.lastLightScale,
      theme.keyDir[1] * this.lastLightScale,
      theme.keyDir[2] * this.lastLightScale,
    );
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.radius = 3;
    keyLight.shadow.bias = -0.00035;
    keyLight.shadow.normalBias = 0.022;
    this.scene.add(keyLight);
    this.keyLight = keyLight;

    const fillLight = new THREE.DirectionalLight(theme.fillColor, theme.fillIntensity);
    fillLight.position.set(
      theme.fillDir[0] * this.lastLightScale,
      theme.fillDir[1] * this.lastLightScale,
      theme.fillDir[2] * this.lastLightScale,
    );
    this.scene.add(fillLight);
    this.fillLight = fillLight;

    // 天穹 + 与天光同步的 PMREM 环境反射
    const sunDir = keyLight.position.clone().normalize();
    this.skyDome = createSkyDome(sunDir, theme);
    this.scene.add(this.skyDome);
    this.rebuildEnvironment('day', sunDir);

    // 单层实心石材展示台（无多层透明叠片，彻底消除高视角底座闪烁）
    this.groundHandle = createSingleLayerGround(groundY);
    this.ground = this.groundHandle.mesh;
    this.scene.add(this.ground);

    // 柔和大气透视远景山脉轮廓（棚拍模式自动隐藏）
    this.ridgesHandle = createHorizonRidges(groundY);
    this.scene.add(this.ridgesHandle.group);

    // 紧贴地面上方 3mm 的接触阴影（开启负 polygonOffset，绝不穿透 GLB 底座）
    this.contactShadowHandle = createContactShadow(groundY);
    this.scene.add(this.contactShadowHandle.mesh);

    this.grid = new THREE.GridHelper(40, 40, 0x9aa9b8, 0xc6cfd8);
    this.grid.position.y = groundY + 0.006;
    const gridMats = Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.28;
    }
    this.grid.visible = false;
    this.scene.add(this.grid);

    this.resize();

    // 默认开启轻量电影后处理（GTAO + 克制柔光 Bloom），WebGL 异常时静默回退原生前向渲染
    this.setAoEnabled(true);
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get aspect(): number {
    return this.camera.aspect;
  }

  isAoEnabled(): boolean {
    return this.aoEnabled;
  }

  size(): ViewportSize {
    return { width: this.container.clientWidth, height: this.container.clientHeight };
  }

  resize(): void {
    const { width, height } = this.size();
    const w = Math.max(width, 1);
    const h = Math.max(height, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer?.setSize(w, h);
    this.gtaoPass?.setSize(w, h);
    this.bloomPass?.setSize(w, h);
  }

  /** 注册用户主动交互（拖拽/滚轮开始）回调；返回取消订阅函数。 */
  onUserInteract(cb: () => void): () => void {
    this.userInteractListeners.add(cb);
    return () => {
      this.userInteractListeners.delete(cb);
    };
  }

  /** 播放期间暂停 OrbitControls 每帧覆盖相机位姿，结束或暂停时交还控制权。 */
  setExternalCameraControl(active: boolean): void {
    this.externalCameraControl = active;
    if (active) this.cancelFlyTo();
  }

  /** 取消正在进行的交互式平滑飞镜动画。 */
  cancelFlyTo(): void {
    this.flyState = null;
  }

  /** 平滑飞镜到目标位姿与注视点（用于预设视角、重置视角、单步预览）。 */
  flyTo(pose: Pose, target: Vec3, durationMs = 700): void {
    const dur = Math.max(0, durationMs);
    if (dur <= 1) {
      this.cancelFlyTo();
      this.setPose(pose);
      this.setTarget(target);
      return;
    }
    this.flyState = {
      fromPose: this.snapshotPose(),
      toPose: clonePose(pose),
      fromTarget: [this.controls.target.x, this.controls.target.y, this.controls.target.z],
      toTarget: [target[0], target[1], target[2]],
      elapsed: 0,
      duration: dur / 1000,
    };
  }

  /** 主渲染循环逐帧驱动（推进平滑飞镜动画）。 */
  tick(dtSeconds: number): void {
    const fly = this.flyState;
    if (!fly) return;
    const dt = Math.max(0, Math.min(0.1, dtSeconds));
    fly.elapsed += dt;
    const rawT = Math.min(1, fly.elapsed / Math.max(fly.duration, 1e-4));
    const e = smootherstep(rawT);

    const dist = poseDistance(fly.fromPose, fly.toPose);
    const lift = dist > 1.2 ? Math.sin(e * Math.PI) * Math.min(1.4, dist * 0.08) : 0;

    const pos: Vec3 = [
      lerp(fly.fromPose.position[0], fly.toPose.position[0], e),
      lerp(fly.fromPose.position[1], fly.toPose.position[1], e) + lift,
      lerp(fly.fromPose.position[2], fly.toPose.position[2], e),
    ];
    const quat = quatSlerp(fly.fromPose.quaternion, fly.toPose.quaternion, e);
    const fovY = lerp(fly.fromPose.fovY, fly.toPose.fovY, e);

    this.setPose({ position: pos, quaternion: quat, fovY });
    this.controls.target.set(
      lerp(fly.fromTarget[0], fly.toTarget[0], e),
      lerp(fly.fromTarget[1], fly.toTarget[1], e),
      lerp(fly.fromTarget[2], fly.toTarget[2], e),
    );

    if (rawT >= 1) {
      this.flyState = null;
      this.setPose(fly.toPose);
      this.controls.target.set(fly.toTarget[0], fly.toTarget[1], fly.toTarget[2]);
      this.controls.update();
    }
  }

  detach(root: THREE.Object3D): boolean {
    if (this.framedRoot !== root) return false;
    this.scene.remove(root);
    this.framedRoot = null;
    return true;
  }

  frame(
    root: THREE.Object3D,
    keepOrigin = false,
    options?: FrameOptions,
  ): { size: THREE.Vector3; center: THREE.Vector3 } {
    if (this.framedRoot && this.framedRoot !== root) this.scene.remove(this.framedRoot);
    if (!this.scene.children.includes(root)) this.scene.add(root);
    this.framedRoot = root;
    this.framedKeepOrigin = keepOrigin;
    this.framedGroundOffset = options?.groundOffset ?? 0;

    const seated = seatForFraming(root, keepOrigin, this.groundY, this.framedGroundOffset);
    if (seated.isEmpty) return { size: seated.size, center: seated.center };

    this.cancelFlyTo();
    this.applyFraming(seated.size, seated.center, keepOrigin, false);
    return { size: seated.size, center: seated.center };
  }

  resetView(root: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) return;
    this.applyFraming(
      box.getSize(new THREE.Vector3()),
      box.getCenter(new THREE.Vector3()),
      this.framedKeepOrigin,
      true,
    );
  }

  private applyFraming(
    size: THREE.Vector3,
    center: THREE.Vector3,
    keepOrigin: boolean,
    smooth: boolean,
  ): void {
    const f = solveFraming([size.x, size.y, size.z], keepOrigin);

    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = f.minDistance;
    this.controls.maxDistance = f.maxDistance;

    const targetPose: Pose = {
      position: [f.position[0], f.position[1], f.position[2]],
      quaternion: quatLookAt(v3sub(f.target, f.position), [0, 1, 0]),
      fovY: (this.camera.fov * Math.PI) / 180,
    };

    if (smooth) {
      this.flyTo(targetPose, f.target, 750);
    } else {
      this.controls.target.set(f.target[0], f.target[1], f.target[2]);
      this.camera.position.set(f.position[0], f.position[1], f.position[2]);
      this.controls.update();
    }

    const shadowCamera = this.keyLight.shadow.camera;
    shadowCamera.left = -f.shadowExtent;
    shadowCamera.right = f.shadowExtent;
    shadowCamera.top = f.shadowExtent;
    shadowCamera.bottom = -f.shadowExtent;
    shadowCamera.near = f.shadowExtent * FRAMING_RATIO.shadowNear;
    shadowCamera.far = shadowCamera.near + f.shadowExtent * FRAMING_RATIO.shadowFar;
    shadowCamera.updateProjectionMatrix();

    this.lastLightScale = Math.max(10, f.shadowExtent * 1.15);
    this.applyPresetPositions();

    const fogNear = Math.max(this.baseFogNear, f.maxDistance * 0.95);
    const fogFar = Math.max(this.baseFogFar, f.maxDistance * 2.65);
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = fogNear;
      this.scene.fog.far = fogFar;
    }

    const skyScale = Math.max(1, (f.far * 0.72) / 140);
    this.skyDome.scale.setScalar(skyScale);
    this.ridgesHandle.setScale(Math.max(1, f.maxDistance / 96));

    // 单层石材展示台自适应广场半径与地平线雾化范围
    const plazaRadius = Math.max(12, Math.hypot(size.x, size.z) * 0.78);
    this.groundHandle.uniforms.uPlazaCenter.value.set(center.x, center.z);
    this.groundHandle.uniforms.uPlazaRadius.value = plazaRadius;
    this.groundHandle.uniforms.uFadeStart.value = fogNear * 0.85;
    this.groundHandle.uniforms.uFadeEnd.value = fogFar * 0.92;
    this.ground.position.set(center.x, this.groundY, center.z);

    // 接触阴影紧贴建筑底面下方并略微外扩
    const contactMesh = this.contactShadowHandle.mesh;
    contactMesh.position.set(center.x, this.groundY + 0.003, center.z);
    contactMesh.scale.set(Math.max(size.x * 1.22, 3), Math.max(size.z * 1.22, 3), 1);

    if (this.gtaoPass) {
      this.gtaoPass.setSceneClipBox(
        new THREE.Box3(
          new THREE.Vector3(center.x - size.x * 0.65, this.groundY - 0.5, center.z - size.z * 0.65),
          new THREE.Vector3(center.x + size.x * 0.65, center.y + size.y * 0.65, center.z + size.z * 0.65),
        ),
      );
    }
  }

  /** 快速平滑飞镜到常用立面/俯视建筑观察方向。 */
  setPresetView(preset: 'south' | 'east' | 'north' | 'west' | 'top', root: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const f = solveFraming([size.x, size.y, size.z], this.framedKeepOrigin);
    const dx = f.position[0] - f.target[0];
    const dy = f.position[1] - f.target[1];
    const dz = f.position[2] - f.target[2];
    const dist = Math.max(Math.hypot(dx, dy, dz), 3);

    const dirMap: Record<typeof preset, [number, number, number]> = {
      south: [0, 0.35, 1],
      east: [1, 0.35, 0],
      north: [0, 0.35, -1],
      west: [-1, 0.35, 0],
      top: [0, 1, 0.08],
    };
    const raw = dirMap[preset];
    const len = Math.hypot(raw[0], raw[1], raw[2]) || 1;
    const pos: Vec3 = [
      f.target[0] + (raw[0] / len) * dist,
      Math.max(this.groundY + 0.3, f.target[1] + (raw[1] / len) * dist),
      f.target[2] + (raw[2] / len) * dist,
    ];

    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();

    const targetPose: Pose = {
      position: pos,
      quaternion: quatLookAt(v3sub(f.target, pos), [0, 1, 0]),
      fovY: (this.camera.fov * Math.PI) / 180,
    };
    this.flyTo(targetPose, f.target, 700);
  }

  toggleGrid(): boolean {
    this.grid.visible = !this.grid.visible;
    return this.grid.visible;
  }

  /** 切换建筑光照氛围预设：晴日 / 黄昏 / 棚拍（同步重烘焙 PMREM 环境光）。 */
  setLightingPreset(preset: LightingPreset): void {
    this.lightPreset = preset;
    const theme = LIGHTING_THEMES[preset];
    const skyMat = this.skyDome.material as THREE.ShaderMaterial;
    const groundMat = this.ground.material as THREE.MeshStandardMaterial;

    this.hemiLight.color.set(theme.hemiSky);
    this.hemiLight.groundColor.set(theme.hemiGround);
    this.hemiLight.intensity = theme.hemiIntensity;
    this.keyLight.color.set(theme.keyColor);
    this.keyLight.intensity = theme.keyIntensity;
    this.fillLight.color.set(theme.fillColor);
    this.fillLight.intensity = theme.fillIntensity;
    this.renderer.toneMappingExposure = theme.exposure;

    skyMat.uniforms.uTopColor.value.set(theme.skyTop);
    skyMat.uniforms.uMidColor.value.set(theme.skyMid);
    skyMat.uniforms.uHorizonColor.value.set(theme.skyHorizon);
    skyMat.uniforms.uSunColor.value.set(theme.sunColor);
    skyMat.uniforms.uCloudColor.value.set(theme.cloudColor);
    skyMat.uniforms.uCloudOpacity.value = theme.showRidges ? 0.24 : 0.0;

    this.scene.background = new THREE.Color(theme.background);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set(theme.background);

    groundMat.color.set(theme.groundTint);
    this.groundHandle.uniforms.uOuterColor.value.set(theme.groundOuterColor);
    this.groundHandle.uniforms.uFogColor.value.set(theme.background);
    this.ridgesHandle.setTheme(theme);

    this.applyPresetPositions();
    this.rebuildEnvironment(preset, this.keyLight.position.clone().normalize());
    if (this.bloomPass) {
      this.bloomPass.enabled = preset !== 'studio';
    }
  }

  private applyPresetPositions(): void {
    const s = this.lastLightScale;
    const theme = LIGHTING_THEMES[this.lightPreset];
    const skyMat = this.skyDome.material as THREE.ShaderMaterial;
    this.keyLight.position.set(theme.keyDir[0] * s, theme.keyDir[1] * s, theme.keyDir[2] * s);
    this.fillLight.position.set(theme.fillDir[0] * s, theme.fillDir[1] * s, theme.fillDir[2] * s);
    skyMat.uniforms.uSunDir.value.copy(this.keyLight.position).normalize();
  }

  private rebuildEnvironment(preset: LightingPreset, sunDir: THREE.Vector3): void {
    const theme = LIGHTING_THEMES[preset];
    try {
      const next = bakePresetEnvironment(this.renderer, preset, sunDir);
      if (next) {
        const prev = this.environmentTarget;
        this.environmentTarget = next;
        this.scene.environment = next.texture;
        this.scene.environmentIntensity = this.customEnvIntensity ?? theme.environmentIntensity;
        prev?.dispose();
      }
    } catch (err) {
      console.warn('[Viewport] PMREM 环境贴图烘焙失败，保留当前环境光:', err);
    }
  }

  /** 开启/关闭轻量电影后处理（GTAO 环境光遮蔽 + 克制暖调柔光 Bloom）。异常时自动回退原生渲染。 */
  setAoEnabled(enabled: boolean): boolean {
    if (!enabled) {
      this.aoEnabled = false;
      return false;
    }
    if (!this.composer) {
      try {
        const { width, height } = this.size();
        const w = Math.max(width, 1);
        const h = Math.max(height, 1);
        const composer = new EffectComposer(this.renderer);
        composer.addPass(new RenderPass(this.scene, this.camera));

        const gtao = new GTAOPass(this.scene, this.camera, w, h);
        gtao.blendIntensity = 0.55;
        gtao.updateGtaoMaterial({
          radius: 0.45,
          distanceExponent: 1.5,
          thickness: 0.9,
          scale: 1.1,
          samples: 12,
        });
        gtao.updatePdMaterial({ rings: 2, samples: 8 });
        if (this.framedRoot) {
          const box = new THREE.Box3().setFromObject(this.framedRoot);
          if (!box.isEmpty()) gtao.setSceneClipBox(box);
        }

        // 极克制 HDR 暖调日光柔晕（仅在晴日/黄昏户外预设启用，棚拍保持纯粹锐利无泛光）
        const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.14, 0.42, 1.06);
        bloom.enabled = this.lightPreset !== 'studio';
        const output = new OutputPass();

        composer.addPass(gtao);
        composer.addPass(bloom);
        composer.addPass(output);

        this.composer = composer;
        this.gtaoPass = gtao;
        this.bloomPass = bloom;
        this.outputPass = output;
      } catch (err) {
        console.warn('[Viewport] 电影后处理初始化失败，回退常规渲染:', err);
        this.aoEnabled = false;
        return false;
      }
    }
    this.aoEnabled = true;
    return true;
  }

  dispose(): void {
    this.controls.removeEventListener('start', this.handleControlStart);
    this.userInteractListeners.clear();
    this.controls.dispose();
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.gtaoPass?.dispose();
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.composer?.dispose();
    this.gtaoPass = null;
    this.bloomPass = null;
    this.outputPass = null;
    this.composer = null;
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.groundHandle.dispose();
    this.ridgesHandle.dispose();
    this.contactShadowHandle.dispose();
    this.grid.geometry.dispose();
    if (Array.isArray(this.grid.material)) {
      for (const m of this.grid.material) m.dispose();
    } else {
      this.grid.material.dispose();
    }
    this.renderer.dispose();
  }

  enableShadows(root: THREE.Object3D): number {
    let count = 0;
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      count += 1;
    });
    return count;
  }

  getPose(): Pose {
    return {
      position: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      quaternion: [
        this.camera.quaternion.x,
        this.camera.quaternion.y,
        this.camera.quaternion.z,
        this.camera.quaternion.w,
      ],
      fovY: (this.camera.fov * Math.PI) / 180,
    };
  }

  setPose(pose: Pose): void {
    this.camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    this.camera.quaternion.set(
      pose.quaternion[0],
      pose.quaternion[1],
      pose.quaternion[2],
      pose.quaternion[3],
    );
    this.camera.fov = (pose.fovY * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  setTarget(target: [number, number, number]): void {
    this.controls.target.set(target[0], target[1], target[2]);
    if (!this.externalCameraControl && !this.flyState) {
      this.controls.update();
    }
  }

  snapshotPose(): Pose {
    return clonePose(this.getPose());
  }

  render(): void {
    if (!this.externalCameraControl && !this.flyState) {
      this.controls.update();
    }
    if (this.aoEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
