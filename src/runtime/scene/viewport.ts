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
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Pose } from '../../domain/types/geometry.ts';
import { clonePose } from '../../core/math.ts';
import { FRAMING_RATIO, seatForFraming, solveFraming } from './framing.ts';

export type LightingPreset = 'day' | 'sunset' | 'studio';

export interface ViewportSize {
  width: number;
  height: number;
}

/** 场景装配的配置。默认值取自原型的观感（§7.3 的「搬运而非重写」）。 */
export interface SceneOptions {
  background?: string;
  fogNear?: number;
  fogFar?: number;
  groundY?: number;
  /**
   * 环境光（IBL 贴图）对材质的照明贡献强度，与 `background` 无关。默认 0.85，
   * 与 keyLight 3.0 + 半球光 2.0 相称。**别调到 0**：外部 GLB 的金属面全靠它，
   * 关掉之后那些面会渲染成纯黑（原因见文件底部 `installEnvironment()` 的说明）。
   */
  environmentIntensity?: number;
}

export class Viewport {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  readonly ground: THREE.Mesh;
  readonly grid: THREE.GridHelper;

  private readonly container: HTMLElement;
  /**
   * 场景地面的高度。
   *
   * 存一份而不是每次读 `ground.position.y`：落地（`frame()`）、归一化（`main.ts` 的导入
   * 路径）、阴影相机都要用它，读属性的写法在「地面被挪动」时不会有报错，只会让模型
   * 悄无声息地浮起来或埋进去。
   */
  private readonly groundY: number;
  /**
   * 主平行光。取景时要按模型尺度重设它的**阴影相机**：DirectionalLight 的阴影相机是
   * 正交的，默认只有 ±5 米，模型一大就只剩原点附近一小块有影子，外围一片死平。
   */
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly skyDome: THREE.Mesh;
  private readonly contactShadow: THREE.Mesh;
  private readonly scenicGroup: THREE.Group;
  private readonly plazaCurb: THREE.Mesh;
  private readonly meadowGround: THREE.Mesh;
  private readonly mountainNearMat: THREE.MeshBasicMaterial;
  private readonly mountainFarMat: THREE.MeshBasicMaterial;
  private readonly treesGroup: THREE.Group;
  private readonly treeCanopyMat: THREE.MeshStandardMaterial;
  private readonly baseFogNear: number;
  private readonly baseFogFar: number;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private composer: EffectComposer | null = null;
  private gtaoPass: GTAOPass | null = null;
  private outputPass: OutputPass | null = null;
  private aoEnabled = false;
  private lightPreset: LightingPreset = 'day';
  private lastLightScale = 12;
  private lastPlazaScale = 1;
  /** 当前已经挂进 scene 的模型根，用于切模型时把上一棵摘掉。 */
  private framedRoot: THREE.Object3D | null = null;
  /**
   * 上一次 `frame()` 走的是哪种原点约定，`resetView()` 复用它。
   *
   * 不复用就会出问题：「重置视角」要复原的是**当初那个**视角，而程序生成的厅堂
   * （`keepOrigin`）与外部模型（需落地居中）的取景基准不一样，凭猜会还原错。
   */
  private framedKeepOrigin = true;

  constructor(container: HTMLElement, options: SceneOptions = {}) {
    const background = options.background ?? '#ebe8e1';
    const groundY = options.groundY ?? -0.46;

    this.container = container;
    this.groundY = groundY;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(background);
    this.baseFogNear = options.fogNear ?? 58;
    this.baseFogFar = options.fogFar ?? 185;
    this.scene.fog = new THREE.Fog(background, this.baseFogNear, this.baseFogFar);

    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
    this.camera.position.set(10, 8, 12);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    // 用 PCFShadowMap 而不是 PCFSoftShadowMap：后者在 three r186 已被移除
    // （`constants.js` 里标了 deprecated，运行时会降级并打印告警）。
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0, 1.8, 0);
    this.controls.minDistance = 3;
    this.controls.maxDistance = 40;

    // 冷暖对比建筑光照：天光偏冷青、地面反射偏暖石色，主光为柔和暖日照
    this.hemiLight = new THREE.HemisphereLight(0xdcecff, 0x9b8c78, 1.55);
    this.scene.add(this.hemiLight);
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.9);
    keyLight.position.set(8, 14, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.radius = 3;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    this.scene.add(keyLight);
    this.keyLight = keyLight;
    const fillLight = new THREE.DirectionalLight(0xc2dcff, 1.05);
    fillLight.position.set(-8, 7, -6);
    this.scene.add(fillLight);
    this.fillLight = fillLight;

    this.environmentTarget = installEnvironment(this.scene, this.renderer, options.environmentIntensity ?? 0.9);

    this.skyDome = createSkyDome(new THREE.Vector3(8, 14, 7).normalize());
    this.scene.add(this.skyDome);

    const groundTex = createCourtyardGroundTextures();
    const groundAlpha = createPlazaAlphaMap();
    const groundMatParams: THREE.MeshStandardMaterialParameters = {
      color: '#d8d2c6',
      roughness: 0.9,
      metalness: 0.02,
    };
    if (groundTex.map) groundMatParams.map = groundTex.map;
    if (groundTex.bumpMap) {
      groundMatParams.bumpMap = groundTex.bumpMap;
      groundMatParams.bumpScale = 0.035;
    }
    if (groundAlpha) {
      groundMatParams.alphaMap = groundAlpha;
      groundMatParams.transparent = true;
      groundMatParams.depthWrite = false;
    }
    this.ground = new THREE.Mesh(
      new THREE.CircleGeometry(14.5, 64),
      new THREE.MeshStandardMaterial(groundMatParams),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = groundY;
    this.ground.receiveShadow = true;
    this.ground.renderOrder = 1;
    this.ground.name = '场景地面';
    this.scene.add(this.ground);

    // 写实外部园林与远山背景组（独立于 framedRoot，棚拍模式下自动隐藏）
    const scenic = createScenicLandscape(groundY);
    this.scenicGroup = scenic.group;
    this.plazaCurb = scenic.plazaCurb;
    this.meadowGround = scenic.meadowGround;
    this.mountainNearMat = scenic.mountainNearMat;
    this.mountainFarMat = scenic.mountainFarMat;
    this.treesGroup = scenic.treesGroup;
    this.treeCanopyMat = scenic.treeCanopyMat;
    this.scene.add(this.scenicGroup);

    const contactTex = createContactShadowTexture();
    const contactMatParams: THREE.MeshBasicMaterialParameters = {
      color: '#1b1712',
      transparent: true,
      opacity: contactTex ? 0.38 : 0,
      depthWrite: false,
    };
    if (contactTex) contactMatParams.map = contactTex;
    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial(contactMatParams),
    );
    this.contactShadow.rotation.x = -Math.PI / 2;
    this.contactShadow.position.y = groundY + 0.008;
    this.contactShadow.renderOrder = 3;
    this.contactShadow.visible = Boolean(contactTex);
    this.contactShadow.name = '接触阴影';
    this.scene.add(this.contactShadow);

    this.grid = new THREE.GridHelper(40, 40, 0x9aa9b8, 0xc6cfd8);
    this.grid.position.y = groundY + 0.01;
    const gridMats = Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material];
    for (const gm of gridMats) {
      gm.transparent = true;
      gm.opacity = 0.28;
    }
    this.grid.visible = false;
    this.scene.add(this.grid);

    this.resize();
  }

  get domElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  get aspect(): number {
    return this.camera.aspect;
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
  }

  /**
   * 把一棵模型树从场景里摘掉，**但不动它的资源**。
   *
   * 存在的理由是「摘」与「释放」必须分开做：释放几何之后，正在跑的那一帧若还在
   * 用这棵树，会直接报 WebGL 错误。所以调用方先 `detach()`、下一帧再 `dispose()`
   * 的顺序是刻意安排的，不是可以合并的两步。
   *
   * 返回是否真的摘掉了（`root` 不是当前挂着的那棵时返回 false，避免误摘别的模型）。
   */
  detach(root: THREE.Object3D): boolean {
    if (this.framedRoot !== root) return false;
    this.scene.remove(root);
    this.framedRoot = null;
    return true;
  }

  /**
   * 把整个模型纳入视野。
   *
   * ── 参数 `keepOrigin` 的两种取值，对应两种**原点约定** ──────────────────
   *
   * `true`：原点已经在正确的位置上（平面中心 + 台基顶面，规范 §2.2），**一个坐标都不许改**。
   * 程序生成的厅堂走这条；再平移会破坏「柱子中心在原点正上方」这一可断言的性质。
   *
   * `false`（默认）：外部 GLB 走这条。它的尺寸与原点是任意的，因此要补上
   * 「落地 + 平面居中」——具体规则与其中的坑全在 `framing.ts` 的
   * `seatForFraming()` 里（**尤其「不可垂直居中」那一条**）。
   *
   * ── 落地这件事为什么会重复做而无害 ────────────────────────────────────
   *
   * `normalizeExternalModel()` 已经落过一次地，这里会再落一次；测出来的盒底面
   * 恰好就在地面上，于是那一步退化成恒等变换。**重复是幂等的，垂直居中是错的**
   * ——早先这里写的是 `root.position.sub(center)`，减掉整盒中心、连 y 一起减，
   * 模型下沉半个身高、下半截埋进地面，就是「导入后只能看见上一半」那个 bug。
   */
  frame(root: THREE.Object3D, keepOrigin = false): { size: THREE.Vector3; center: THREE.Vector3 } {
    // **模型必须真的进场景**：注册、拾取、特效都只持有对象引用，谁都不负责把它
    // 挂到 scene 上。少了这一段，界面会显示「86 个构件」而画面空无一物——
    // 因为 Box3 从对象自身算得出来，渲染却只认 scene 的子树。
    // 切模型时先把上一棵摘掉，避免新旧两棵树叠在场景里。
    if (this.framedRoot && this.framedRoot !== root) this.scene.remove(this.framedRoot);
    if (!this.scene.children.includes(root)) this.scene.add(root);
    this.framedRoot = root;
    this.framedKeepOrigin = keepOrigin;

    const seated = seatForFraming(root, keepOrigin, this.groundY);
    if (seated.isEmpty) return { size: seated.size, center: seated.center };

    this.applyFraming(seated.size, seated.center, keepOrigin);
    return { size: seated.size, center: seated.center };
  }

  /**
   * 重置到初始视角（顶栏的「重置视角」按钮）。
   *
   * **必须与 `frame()` 算同一套东西**，否则会漂。原先这里自己算了一遍，且漏掉了
   * `near`/`far` 与 `updateProjectionMatrix()`——从别的模型切回来时，相机就可能
   * 带着上一套裁面，模型近处被切掉一块。现在两条路径都走 `solveFraming()`，无法再各算各的。
   *
   * `keepOrigin` 复用上一次 `frame()` 的取值：「重置」要还原的是**当初那个**视角。
   */
  resetView(root: THREE.Object3D): void {
    const box = new THREE.Box3().setFromObject(root);
    if (box.isEmpty()) return;
    this.applyFraming(
      box.getSize(new THREE.Vector3()),
      box.getCenter(new THREE.Vector3()),
      this.framedKeepOrigin,
    );
  }

  /**
   * 把 `solveFraming()` 的解施加到相机 / 控制器 / 阴影相机上。
   *
   * 数学在 `framing.ts` 里（纯函数，Node 下可测）；这里只做「写进 three 对象」
   * 这件事——`frame()` 与 `resetView()` 共用它，因此不可能再各自漂移。
   */
  private applyFraming(size: THREE.Vector3, center: THREE.Vector3, keepOrigin: boolean): void {
    const f = solveFraming([size.x, size.y, size.z], keepOrigin);

    this.controls.target.set(f.target[0], f.target[1], f.target[2]);
    this.camera.position.set(f.position[0], f.position[1], f.position[2]);
    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = f.minDistance;
    this.controls.maxDistance = f.maxDistance;
    this.controls.update();

    const shadowCamera = this.keyLight.shadow.camera;
    shadowCamera.left = -f.shadowExtent;
    shadowCamera.right = f.shadowExtent;
    shadowCamera.top = f.shadowExtent;
    shadowCamera.bottom = -f.shadowExtent;
    shadowCamera.near = f.shadowExtent * FRAMING_RATIO.shadowNear;
    shadowCamera.far = shadowCamera.near + f.shadowExtent * FRAMING_RATIO.shadowFar;
    shadowCamera.updateProjectionMatrix();

    // 光源位置与雾效范围跟随模型尺度动态适配，避免大型外部模型被光源穿模或被雾吞没
    this.lastLightScale = Math.max(10, f.shadowExtent * 1.15);
    this.applyPresetPositions();
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = Math.max(this.baseFogNear, f.maxDistance * 1.15);
      this.scene.fog.far = Math.max(this.baseFogFar, f.maxDistance * 3.4);
    }
    this.skyDome.scale.setScalar(Math.max(1, f.far / 180));

    // 广场石坪紧贴建筑周边，外围立即铺展绿意草坪与树木，在俯视与高视角下层次同样清晰
    const plazaScale = Math.max(0.95, Math.hypot(size.x, size.z) * 0.045);
    this.lastPlazaScale = plazaScale;
    const groundScale = this.lightPreset === 'studio' ? plazaScale * 2.5 : plazaScale;
    this.ground.position.set(center.x, this.groundY, center.z);
    this.ground.scale.set(groundScale, groundScale, 1);
    this.plazaCurb.position.set(center.x, this.groundY - 0.004, center.z);
    this.plazaCurb.scale.set(plazaScale, plazaScale, 1);
    this.meadowGround.position.set(center.x, this.groundY - 0.025, center.z);
    this.treesGroup.position.set(center.x, this.groundY, center.z);
    this.treesGroup.scale.set(plazaScale, Math.min(1.35, plazaScale), plazaScale);

    // 接触阴影紧贴建筑底面并略微外扩
    this.contactShadow.position.set(center.x, this.groundY + 0.008, center.z);
    this.contactShadow.scale.set(Math.max(size.x * 1.24, 3), Math.max(size.z * 1.24, 3), 1);

    if (this.gtaoPass) {
      this.gtaoPass.setSceneClipBox(
        new THREE.Box3(
          new THREE.Vector3(center.x - size.x * 0.65, this.groundY - 0.5, center.z - size.z * 0.65),
          new THREE.Vector3(center.x + size.x * 0.65, center.y + size.y * 0.65, center.z + size.z * 0.65),
        ),
      );
    }
  }

  /** 快速切换到常用正交/俯视建筑观察方向（供视口快捷工具栏使用）。 */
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
    const pos: [number, number, number] = [
      f.target[0] + (raw[0] / len) * dist,
      Math.max(this.groundY + 0.3, f.target[1] + (raw[1] / len) * dist),
      f.target[2] + (raw[2] / len) * dist,
    ];

    this.controls.target.set(f.target[0], f.target[1], f.target[2]);
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.near = f.near;
    this.camera.far = f.far;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /** 切换地面参考网格显示。 */
  toggleGrid(): boolean {
    this.grid.visible = !this.grid.visible;
    return this.grid.visible;
  }

  /** 切换建筑光照氛围预设：晴日 / 黄昏 / 棚拍。 */
  setLightingPreset(preset: LightingPreset): void {
    this.lightPreset = preset;
    const skyMat = this.skyDome.material as THREE.ShaderMaterial;
    const groundMat = this.ground.material as THREE.MeshStandardMaterial;
    const meadowMat = this.meadowGround.material as THREE.MeshStandardMaterial;

    if (preset === 'sunset') {
      this.scenicGroup.visible = true;
      this.hemiLight.color.set('#ffdcb5');
      this.hemiLight.groundColor.set('#7a6250');
      this.hemiLight.intensity = 1.32;
      this.keyLight.color.set('#ffc27a');
      this.keyLight.intensity = 3.35;
      this.fillLight.color.set('#7c99d1');
      this.fillLight.intensity = 1.05;
      this.renderer.toneMappingExposure = 1.05;
      skyMat.uniforms.uTopColor.value.set('#365282');
      skyMat.uniforms.uMidColor.value.set('#d88760');
      skyMat.uniforms.uHorizonColor.value.set('#eccbb0');
      skyMat.uniforms.uSunColor.value.set('#ffe2a8');
      skyMat.uniforms.uCloudColor.value.set('#f7c79c');
      this.scene.background = new THREE.Color('#eccbb0');
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set('#eccbb0');
      this.ground.scale.set(this.lastPlazaScale, this.lastPlazaScale, 1);
      groundMat.color.set('#d6c0ab');
      meadowMat.color.set('#6d754a');
      this.mountainNearMat.color.set('#8f7572');
      this.mountainFarMat.color.set('#b8978d');
      this.treeCanopyMat.color.set('#4c603f');
    } else if (preset === 'studio') {
      this.scenicGroup.visible = false;
      this.ground.scale.set(this.lastPlazaScale * 2.5, this.lastPlazaScale * 2.5, 1);
      this.hemiLight.color.set('#f5f8fc');
      this.hemiLight.groundColor.set('#b4b0a8');
      this.hemiLight.intensity = 1.7;
      this.keyLight.color.set('#ffffff');
      this.keyLight.intensity = 2.35;
      this.fillLight.color.set('#dce6f5');
      this.fillLight.intensity = 1.35;
      this.renderer.toneMappingExposure = 1.04;
      skyMat.uniforms.uTopColor.value.set('#cfd6e0');
      skyMat.uniforms.uMidColor.value.set('#e6e9ef');
      skyMat.uniforms.uHorizonColor.value.set('#f0f1f4');
      skyMat.uniforms.uSunColor.value.set('#ffffff');
      skyMat.uniforms.uCloudColor.value.set('#f7f8fa');
      this.scene.background = new THREE.Color('#f0f1f4');
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set('#f0f1f4');
      groundMat.color.set('#e2e1dd');
    } else {
      this.scenicGroup.visible = true;
      this.ground.scale.set(this.lastPlazaScale, this.lastPlazaScale, 1);
      this.hemiLight.color.set('#dcecff');
      this.hemiLight.groundColor.set('#9b8c78');
      this.hemiLight.intensity = 1.55;
      this.keyLight.color.set('#fff1dc');
      this.keyLight.intensity = 2.9;
      this.fillLight.color.set('#c2dcff');
      this.fillLight.intensity = 1.05;
      this.renderer.toneMappingExposure = 1.08;
      skyMat.uniforms.uTopColor.value.set('#5e92c9');
      skyMat.uniforms.uMidColor.value.set('#b9d6ef');
      skyMat.uniforms.uHorizonColor.value.set('#ebe7de');
      skyMat.uniforms.uSunColor.value.set('#fff5dc');
      skyMat.uniforms.uCloudColor.value.set('#ffffff');
      this.scene.background = new THREE.Color('#ebe7de');
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.set('#ebe7de');
      groundMat.color.set('#d8d2c6');
      meadowMat.color.set('#6f8d54');
      this.mountainNearMat.color.set('#96aab5');
      this.mountainFarMat.color.set('#c5d0d4');
      this.treeCanopyMat.color.set('#4c6b49');
    }

    this.applyPresetPositions();
  }

  private applyPresetPositions(): void {
    const s = this.lastLightScale;
    const skyMat = this.skyDome.material as THREE.ShaderMaterial;
    if (this.lightPreset === 'sunset') {
      this.keyLight.position.set(s * 1.15, s * 0.58, s * 0.95);
      this.fillLight.position.set(-s * 0.85, s * 0.8, -s * 0.7);
    } else if (this.lightPreset === 'studio') {
      this.keyLight.position.set(s * 0.65, s * 1.55, s * 0.85);
      this.fillLight.position.set(-s * 0.9, s * 0.9, -s * 0.5);
    } else {
      this.keyLight.position.set(s * 0.8, s * 1.4, s * 0.7);
      this.fillLight.position.set(-s * 0.8, s * 0.7, -s * 0.6);
    }
    skyMat.uniforms.uSunDir.value.copy(this.keyLight.position).normalize();
  }

  /** 开启/关闭屏幕空间环境光遮蔽（GTAO）。初始化失败时自动回退标准渲染。 */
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
        gtao.blendIntensity = 0.68;
        gtao.updateGtaoMaterial({
          radius: 0.55,
          distanceExponent: 1.5,
          thickness: 1.0,
          scale: 1.15,
          samples: 12,
        });
        gtao.updatePdMaterial({ rings: 2, samples: 8 });
        if (this.framedRoot) {
          const box = new THREE.Box3().setFromObject(this.framedRoot);
          if (!box.isEmpty()) gtao.setSceneClipBox(box);
        }
        const output = new OutputPass();
        composer.addPass(gtao);
        composer.addPass(output);
        this.composer = composer;
        this.gtaoPass = gtao;
        this.outputPass = output;
      } catch (err) {
        console.warn('[Viewport] GTAO 初始化失败，回退常规渲染:', err);
        this.aoEnabled = false;
        return false;
      }
    }
    this.aoEnabled = true;
    return true;
  }

  /** 释放渲染器、环境贴图与辅助网格占用的 GPU 资源。 */
  dispose(): void {
    this.controls.dispose();
    this.environmentTarget?.dispose();
    this.environmentTarget = null;
    this.gtaoPass?.dispose();
    this.outputPass?.dispose();
    this.composer?.dispose();
    this.gtaoPass = null;
    this.outputPass = null;
    this.composer = null;
    this.skyDome.geometry.dispose();
    (this.skyDome.material as THREE.Material).dispose();
    this.ground.geometry.dispose();
    const groundMat = this.ground.material as THREE.MeshStandardMaterial;
    groundMat.map?.dispose();
    groundMat.bumpMap?.dispose();
    groundMat.alphaMap?.dispose();
    groundMat.dispose();
    this.scenicGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const std = mat as THREE.MeshStandardMaterial;
        std.map?.dispose();
        std.alphaMap?.dispose();
        mat.dispose();
      }
    });
    this.contactShadow.geometry.dispose();
    const csMat = this.contactShadow.material as THREE.MeshBasicMaterial;
    csMat.map?.dispose();
    csMat.dispose();
    this.grid.geometry.dispose();
    if (Array.isArray(this.grid.material)) {
      for (const m of this.grid.material) m.dispose();
    } else {
      this.grid.material.dispose();
    }
    this.renderer.dispose();
  }

  /**
   * 让一棵模型树参与阴影：每个 mesh 都既投影又接收。
   *
   * ── 为什么必须显式开 ──────────────────────────────────────────────────
   *
   * three 里 `castShadow` / `receiveShadow` 的默认值都是 **false**，而且**不会**
   * 从父节点继承——逐 mesh 设一遍是唯一办法。不开的后果不是「少个影子」，是整栋
   * 建筑**贴在地上**：屋檐与柱列之间没有明暗关系，看起来像一张剪影，立体感全无。
   *
   * ── 为什么既投影又接收 ────────────────────────────────────────────────
   *
   * 只开 `castShadow` 的话，檐口在墙面上投不下影子、二层在门廊上投不下影子，
   * 建筑内部的分层会全部压平；只开 `receiveShadow` 则地上没有落影。两个都开才对。
   *
   * `PlaneGeometry` 那类单面几何不在此列——它们被排除在构件之外（见 `registry.ts`
   * 的 `collectMeshes`），不会被走到。
   */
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

  // ── 位姿的读 / 写：L2 与 L3 之间的翻译 ────────────────────────

  /** 当前相机位姿 → 领域层的纯数据 `Pose`。 */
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

  /** 领域层的 `Pose` → 施加到相机上。 */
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

  /**
   * 只改 OrbitControls 的目标点，不动相机。
   *
   * 重定向求解器会同时给出新机位与新注视点；若只 setPose 而不更新 target，
   * 用户第一次拖动鼠标时相机会突然跳回旧目标——这是很典型的「看着没问题、
   * 一动就崩」的 bug。
   */
  setTarget(target: [number, number, number]): void {
    this.controls.target.set(target[0], target[1], target[2]);
    this.controls.update();
  }

  /** 深拷贝当前位姿（用于示范录制的快照）。 */
  snapshotPose(): Pose {
    return clonePose(this.getPose());
  }

  render(): void {
    this.controls.update();
    if (this.aoEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}

/**
 * 给场景装一张环境贴图（IBL）。
 *
 * ── 为什么非有不可 ────────────────────────────────────────────────────
 *
 * 程序生成的厅堂用的是 `MeshStandardMaterial`，且 `metalness` 全是 0（见
 * `runtime/generated-model.ts` 的 `createMaterials()`）——漫反射主导，靠几盏灯就够看。
 * **外部 GLB 不是这样**：Sketchfab 一类的导出普遍带 `metallicRoughnessTexture`，
 * glTF 规范里 `metallicFactor` 的默认值又是 1.0。而金属面的颜色**只**来自环境反射，
 * 没有环境贴图时 PBR 着色器算出的是纯黑（roughness 高的会渲染成一片死灰）。
 * 这不是「暗一点」，是「整面墙变成黑块」——用户看到的「模型发黑」就是它。
 *
 * ── 为什么用 RoomEnvironment 而不是加载一张 HDR ────────────────────────
 *
 * 它是一段程序生成的「房间」（几块发光板 + 中性墙），随 three 一起发布，不需要
 * 额外下载几 MB 的 `.hdr`，离线也能跑。代价是它只提供**中性、无方向性**的照明，
 * 因此它替代不了主光——默认强度只给 0.85，位置留给那两盏平行光。
 *
 * ── 关于 `PMREMGenerator.dispose()` ───────────────────────────────────
 *
 * 生成完就释放：它占的是那几块用于模糊的临时材质与几何，**不含**输出贴图。
 * 输出贴图挂在 `scene.environment` 上，由场景持有。
 */
function installEnvironment(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  intensity: number,
): THREE.WebGLRenderTarget | null {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  try {
    const target = pmrem.fromScene(room, 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = intensity;
    return target;
  } finally {
    // 无论成功与否都释放临时对象：`fromScene` 抛错时若跳过这步，
    // 换一次模型就漏一个 render target，而 WebGL 资源不归 GC 管。
    room.dispose();
    pmrem.dispose();
  }
}

/** 晴朗云霭天穹渐变球（程序软云 + 瑞利散射雾色），给建筑提供真实开阔空间背景。 */
function createSkyDome(sunDir: THREE.Vector3): THREE.Mesh {
  const geo = new THREE.SphereGeometry(120, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color('#5e92c9') },
      uMidColor: { value: new THREE.Color('#b9d6ef') },
      uHorizonColor: { value: new THREE.Color('#ebe7de') },
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color('#fff5dc') },
      uCloudColor: { value: new THREE.Color('#ffffff') },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uCloudColor;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float amp = 0.5;
        for (int i = 0; i < 4; i++) {
          v += amp * noise2(p);
          p *= 2.04;
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uTopColor, smoothstep(0.22, 0.88, h));

        // 柔和程序积云（仅在高空层隐约分布，保持建筑视觉重心）
        if (h > 0.05) {
          vec2 cloudUv = d.xz / (d.y + 0.24) * 1.45 + vec2(2.3, 1.1);
          float cMask = smoothstep(0.52, 0.82, fbm(cloudUv));
          cMask *= smoothstep(0.05, 0.25, h) * (1.0 - smoothstep(0.65, 0.96, h));
          sky = mix(sky, uCloudColor, cMask * 0.28);
        }

        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        sky += uSunColor * (pow(sunAmt, 16.0) * 0.22);
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const dome = new THREE.Mesh(geo, mat);
  dome.name = '天空穹顶';
  return dome;
}

/** 建筑广场花岗岩石板铺装（512px 错缝板岩纹理 + 凹凸）。 */
function createCourtyardGroundTextures(): {
  map: THREE.CanvasTexture | null;
  bumpMap: THREE.CanvasTexture | null;
} {
  if (typeof document === 'undefined') return { map: null, bumpMap: null };
  const size = 512;
  const cols = 8;
  const rows = 8;
  const cw = size / cols;
  const rh = size / rows;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');
  if (!ctx) return { map: null, bumpMap: null };

  ctx.fillStyle = '#ddd6ca';
  ctx.fillRect(0, 0, size, size);

  for (let r = 0; r < rows; r += 1) {
    const shift = (r % 2) * (cw * 0.5);
    for (let c = -1; c <= cols; c += 1) {
      const h = ((r * 31 + c * 17 + 120) % 13) / 13;
      const shade = Math.round(205 + h * 26);
      ctx.fillStyle = `rgb(${shade}, ${shade - 5}, ${shade - 12})`;
      ctx.fillRect(c * cw + shift + 2, r * rh + 2, cw - 4, rh - 4);
    }
  }
  for (let y = 0; y < size; y += 8) {
    for (let x = 0; x < size; x += 8) {
      const n = ((x * 73 + y * 151) % 17) - 8;
      ctx.fillStyle = n > 0 ? 'rgba(255,255,255,0.045)' : 'rgba(95,88,78,0.05)';
      ctx.fillRect(x, y, 4, 4);
    }
  }
  ctx.strokeStyle = 'rgba(116, 108, 96, 0.34)';
  ctx.lineWidth = 2;
  for (let r = 0; r <= rows; r += 1) {
    ctx.beginPath();
    ctx.moveTo(0, r * rh);
    ctx.lineTo(size, r * rh);
    ctx.stroke();
    const shift = (r % 2) * (cw * 0.5);
    for (let c = 0; c <= cols + 1; c += 1) {
      const x = c * cw + shift;
      ctx.beginPath();
      ctx.moveTo(x, r * rh);
      ctx.lineTo(x, (r + 1) * rh);
      ctx.stroke();
    }
  }

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');
  let bumpMap: THREE.CanvasTexture | null = null;
  if (bCtx) {
    bCtx.fillStyle = '#929292';
    bCtx.fillRect(0, 0, size, size);
    bCtx.strokeStyle = '#363636';
    bCtx.lineWidth = 3;
    for (let r = 0; r <= rows; r += 1) {
      bCtx.beginPath();
      bCtx.moveTo(0, r * rh);
      bCtx.lineTo(size, r * rh);
      bCtx.stroke();
      const shift = (r % 2) * (cw * 0.5);
      for (let c = 0; c <= cols + 1; c += 1) {
        const x = c * cw + shift;
        bCtx.beginPath();
        bCtx.moveTo(x, r * rh);
        bCtx.lineTo(x, (r + 1) * rh);
        bCtx.stroke();
      }
    }
    bumpMap = new THREE.CanvasTexture(bumpCanvas);
    bumpMap.colorSpace = THREE.NoColorSpace;
    bumpMap.wrapS = THREE.RepeatWrapping;
    bumpMap.wrapT = THREE.RepeatWrapping;
    bumpMap.repeat.set(7, 7);
    bumpMap.anisotropy = 8;
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(7, 7);
  map.anisotropy = 8;
  return { map, bumpMap };
}

/** 广场铺装边缘径向过渡遮罩：内部石坪清晰，外缘平滑接入园林草坪。 */
function createPlazaAlphaMap(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const r = size / 2;
  const grad = ctx.createRadialGradient(r, r, r * 0.88, r, r, r * 0.99);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.75, '#e8e8e8');
  grad.addColorStop(1, '#000000');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** 外围园林草坪纹理与远缘雾化遮罩。 */
function createMeadowTextures(): { map: THREE.CanvasTexture | null; alphaMap: THREE.CanvasTexture | null } {
  if (typeof document === 'undefined') return { map: null, alphaMap: null };
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return { map: null, alphaMap: null };
  ctx.fillStyle = '#7c9862';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 6) {
    for (let x = 0; x < 256; x += 6) {
      const n = (x * 43 + y * 89) % 19;
      ctx.fillStyle = n < 7 ? 'rgba(255,255,235,0.06)' : n > 13 ? 'rgba(35,54,28,0.09)' : 'rgba(110,136,84,0.05)';
      ctx.fillRect(x, y, 4, 4);
    }
  }
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(36, 36);

  const a = document.createElement('canvas');
  a.width = 256;
  a.height = 256;
  const aCtx = a.getContext('2d');
  let alphaMap: THREE.CanvasTexture | null = null;
  if (aCtx) {
    const grad = aCtx.createRadialGradient(128, 128, 76, 128, 128, 126);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.65, '#f0f0f0');
    grad.addColorStop(0.88, '#777777');
    grad.addColorStop(1, '#000000');
    aCtx.fillStyle = grad;
    aCtx.fillRect(0, 0, 256, 256);
    alphaMap = new THREE.CanvasTexture(a);
    alphaMap.colorSpace = THREE.NoColorSpace;
  }
  return { map, alphaMap };
}

/** 构造一层 360° 轮廓远山剪影环。 */
function createMountainRingGeometry(innerR: number, baseY: number, minH: number, maxH: number, seed: number): THREE.BufferGeometry {
  const segs = 96;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segs; i += 1) {
    const a = (i / segs) * Math.PI * 2;
    const wave =
      0.5 +
      0.28 * Math.sin(a * 3 + seed) +
      0.15 * Math.sin(a * 7 + seed * 1.7) +
      0.07 * Math.cos(a * 13 + seed * 0.4);
    const h = minH + Math.max(0, Math.min(1, wave)) * (maxH - minH);
    const x = Math.sin(a) * innerR;
    const z = Math.cos(a) * innerR;
    positions.push(x, baseY, z, x, baseY + h, z);
  }
  for (let i = 0; i < segs; i += 1) {
    const b0 = i * 2;
    const t0 = i * 2 + 1;
    const b1 = (i + 1) * 2;
    const t1 = (i + 1) * 2 + 1;
    indices.push(b0, t0, b1, t0, t1, b1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** 构建真实外部园林广场环境：广场石缘环 + 外围绿地 + 远山剪影 + 外围树木（保留正南视觉通廊）。 */
function createScenicLandscape(groundY: number): {
  group: THREE.Group;
  plazaCurb: THREE.Mesh;
  meadowGround: THREE.Mesh;
  mountainNearMat: THREE.MeshBasicMaterial;
  mountainFarMat: THREE.MeshBasicMaterial;
  treesGroup: THREE.Group;
  treeCanopyMat: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.name = '外部环境景致';

  // 1. 石坪外围石沿环（紧扣内圈广场石坪，外侧即为开阔园林草坪）
  const curbGeo = new THREE.RingGeometry(13.8, 14.8, 64);
  const curbMat = new THREE.MeshStandardMaterial({ color: '#c4bcb0', roughness: 0.88 });
  const plazaCurb = new THREE.Mesh(curbGeo, curbMat);
  plazaCurb.rotation.x = -Math.PI / 2;
  plazaCurb.position.y = groundY - 0.004;
  plazaCurb.renderOrder = 2;
  plazaCurb.receiveShadow = true;
  group.add(plazaCurb);

  // 2. 外围园林草坪大地
  const meadowTex = createMeadowTextures();
  const meadowMatParams: THREE.MeshStandardMaterialParameters = {
    color: '#6f8d54',
    roughness: 0.96,
    metalness: 0,
  };
  if (meadowTex.map) meadowMatParams.map = meadowTex.map;
  if (meadowTex.alphaMap) {
    meadowMatParams.alphaMap = meadowTex.alphaMap;
    meadowMatParams.transparent = true;
    meadowMatParams.depthWrite = false;
  }
  const meadowGround = new THREE.Mesh(
    new THREE.CircleGeometry(235, 64),
    new THREE.MeshStandardMaterial(meadowMatParams),
  );
  meadowGround.rotation.x = -Math.PI / 2;
  meadowGround.position.y = groundY - 0.025;
  meadowGround.renderOrder = 0;
  meadowGround.receiveShadow = true;
  group.add(meadowGround);

  // 3. 两层大气透视远山剪影
  const mountainNearMat = new THREE.MeshBasicMaterial({
    color: '#96aab5',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const mountainFarMat = new THREE.MeshBasicMaterial({
    color: '#c5d0d4',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const mNear = new THREE.Mesh(createMountainRingGeometry(118, groundY - 0.4, 3.5, 11.5, 1.2), mountainNearMat);
  const mFar = new THREE.Mesh(createMountainRingGeometry(168, groundY - 0.6, 7.0, 20.5, 3.8), mountainFarMat);
  group.add(mNear, mFar);

  // 4. 外围园林树列（跳过正南中轴 ±28°，绝不遮挡正面主机位）
  const treesGroup = new THREE.Group();
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.6, 8);
  const crownConeGeo = new THREE.ConeGeometry(1.15, 3.8, 7);
  const crownBallGeo = new THREE.IcosahedronGeometry(1.55, 1);
  const trunkMat = new THREE.MeshStandardMaterial({ color: '#5c4636', roughness: 0.9 });
  const treeCanopyMat = new THREE.MeshStandardMaterial({ color: '#4c6b49', roughness: 0.86 });

  const treeCount = 24;
  for (let i = 0; i < treeCount; i += 1) {
    const a = (i / treeCount) * Math.PI * 2;
    // 跳过正南（a ≈ 0 / 2π）中轴前导通道
    if (Math.cos(a) > 0.8) continue;
    const r = 18.5 + (i % 3) * 4.5;
    const x = Math.sin(a) * r;
    const z = Math.cos(a) * r;
    const s = 0.88 + ((i * 7) % 5) * 0.14;

    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.position.set(x, 0.8 * s, z);
    trunk.scale.setScalar(s);
    trunk.castShadow = true;

    const isCypress = i % 2 === 0;
    const crown = new THREE.Mesh(isCypress ? crownConeGeo : crownBallGeo, treeCanopyMat);
    crown.position.set(x, (isCypress ? 3.1 : 2.55) * s, z);
    crown.scale.set(s, s * (isCypress ? 1.15 : 0.9), s);
    crown.castShadow = true;
    crown.receiveShadow = true;
    treesGroup.add(trunk, crown);
  }
  group.add(treesGroup);

  return { group, plazaCurb, meadowGround, mountainNearMat, mountainFarMat, treesGroup, treeCanopyMat };
}

/** 建筑底缘接触阴影渐变纹理（提升台基落地紧实感）。 */
function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const r = size / 2;
  const grad = ctx.createRadialGradient(r, r, r * 0.08, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
