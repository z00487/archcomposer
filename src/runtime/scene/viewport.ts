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
import type { Pose } from '../../domain/types/geometry.ts';
import { clonePose } from '../../core/math.ts';
import { FRAMING_RATIO, seatForFraming, solveFraming } from './framing.ts';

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
  private readonly keyLight: THREE.DirectionalLight;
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
    const background = options.background ?? '#eaf0f5';
    const groundY = options.groundY ?? -0.46;

    this.container = container;
    this.groundY = groundY;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(background);
    this.scene.fog = new THREE.Fog(background, options.fogNear ?? 22, options.fogFar ?? 65);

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
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.target.set(0, 1.8, 0);
    this.controls.minDistance = 3;
    this.controls.maxDistance = 40;

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a9bad, 2.0));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.0);
    keyLight.position.set(8, 14, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0006;
    keyLight.shadow.normalBias = 0.02;
    this.scene.add(keyLight);
    this.keyLight = keyLight;
    const fillLight = new THREE.DirectionalLight(0xd7e8ff, 1.2);
    fillLight.position.set(-8, 7, -6);
    this.scene.add(fillLight);

    installEnvironment(this.scene, this.renderer, options.environmentIntensity ?? 0.85);

    this.ground = new THREE.Mesh(
      new THREE.PlaneGeometry(100, 100),
      new THREE.MeshStandardMaterial({ color: '#dce4eb', roughness: 1 }),
    );
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = groundY;
    this.ground.receiveShadow = true;
    this.ground.name = '场景地面';
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(40, 40, 0xb6c5d3, 0xd0dbe4);
    this.grid.position.y = groundY + 0.01;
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
    this.camera.aspect = width / Math.max(height, 1);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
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

    this.applyFraming(seated.size, keepOrigin);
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
    this.applyFraming(box.getSize(new THREE.Vector3()), this.framedKeepOrigin);
  }

  /**
   * 把 `solveFraming()` 的解施加到相机 / 控制器 / 阴影相机上。
   *
   * 数学在 `framing.ts` 里（纯函数，Node 下可测）；这里只做「写进 three 对象」
   * 这件事——`frame()` 与 `resetView()` 共用它，因此不可能再各自漂移。
   */
  private applyFraming(size: THREE.Vector3, keepOrigin: boolean): void {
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
    this.renderer.render(this.scene, this.camera);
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
): void {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  try {
    const target = pmrem.fromScene(room, 0.04);
    scene.environment = target.texture;
    scene.environmentIntensity = intensity;
  } finally {
    // 无论成功与否都释放临时对象：`fromScene` 抛错时若跳过这步，
    // 换一次模型就漏一个 render target，而 WebGL 资源不归 GC 管。
    room.dispose();
    pmrem.dispose();
  }
}
