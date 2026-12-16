/**
 * 为前两个精细实景典藏（德沃纳博伊宣礼寺、微缩东京街区）生成宣传片分镜：
 *  - `public/examples/德沃纳博伊宣礼寺宣传片.storyboard.json`
 *  - `public/examples/微缩东京街区宣传片.storyboard.json`
 *
 * 直接解析 `.glb` JSON 头里的节点变换、材质名与精确 POSITION 包围盒，在 Node 下复用
 * 与浏览器完全一致的归一化、语义映射、落地与求解管线，确保每条构件 ID 与机位真实可用。
 *
 * 运行：npm run gen:promos
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import { showcaseById, type ShowcaseModelId } from '../src/runtime/model/showcase.ts';
import { normalizeExternalModel } from '../src/runtime/model/normalize.ts';
import { applyShowcaseSemantics } from '../src/runtime/model/semantic-mapper.ts';
import { seatForFraming } from '../src/runtime/scene/framing.ts';
import { registerModel, toSceneSummary } from '../src/runtime/model/registry.ts';
import { createDefaultRegistry } from '../src/domain/solver/registry.ts';
import { IntentKind, defaultPredicatesFor } from '../src/domain/types/intent.ts';
import { createStep, createStoryboard, SolveState, type Storyboard, type StoryboardStep } from '../src/domain/types/storyboard.ts';
import { addStep } from '../src/domain/storyboard/storyboard.ts';
import { craneMotion, dollyMotion, driftMotion, orbitMotion, type CameraMotion } from '../src/domain/types/motion.ts';
import type { SceneComponent, SceneSummary, TargetRef } from '../src/domain/types/index.ts';
import { aabbCenter, quatLookAt, v3sub } from '../src/core/math.ts';
import { serializeStoryboard, parseStoryboard } from '../src/app/io/io.ts';
import { resetIdCounter } from '../src/core/id.ts';

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = join(here, '..');
const GROUND_Y = -0.46;

interface GltfJson {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: Array<{
    name?: string;
    children?: number[];
    mesh?: number;
    matrix?: number[];
    translation?: [number, number, number];
    rotation?: [number, number, number, number];
    scale?: [number, number, number];
  }>;
  meshes?: Array<{
    name?: string;
    primitives: Array<{
      attributes: Record<string, number>;
      material?: number;
    }>;
  }>;
  materials?: Array<{ name?: string }>;
  accessors?: Array<{ min?: number[]; max?: number[] }>;
}

/** 从 GLB JSON 头构建与 GLTFLoader DFS 顺序和包围盒一致的代理场景树。 */
function buildProxyGroupFromGlb(glbPath: string): THREE.Group {
  const buf = readFileSync(glbPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf: GltfJson = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const materials = gltf.materials ?? [];
  const accessors = gltf.accessors ?? [];

  function buildNode(nodeIdx: number): THREE.Object3D {
    const def = nodes[nodeIdx] ?? {};
    const nodeName = def.name ?? '';

    let obj: THREE.Object3D;
    if (def.mesh !== undefined && meshes[def.mesh]) {
      const meshDef = meshes[def.mesh];
      const prims = meshDef.primitives ?? [];
      if (prims.length === 1) {
        obj = makePrimitiveMesh(prims[0], nodeName || meshDef.name || `mesh_${def.mesh}`, materials, accessors);
      } else {
        const g = new THREE.Group();
        g.name = nodeName || meshDef.name || `mesh_${def.mesh}`;
        prims.forEach((p, idx) => {
          const base = meshDef.name || nodeName || `mesh_${def.mesh}`;
          const m = makePrimitiveMesh(p, idx === 0 ? base : `${base}_${idx}`, materials, accessors);
          g.add(m);
        });
        obj = g;
      }
    } else {
      obj = new THREE.Group();
      obj.name = nodeName;
    }

    if (def.matrix && def.matrix.length === 16) {
      const mat = new THREE.Matrix4().fromArray(def.matrix);
      mat.decompose(obj.position, obj.quaternion, obj.scale);
    } else {
      if (def.translation) obj.position.set(def.translation[0], def.translation[1], def.translation[2]);
      if (def.rotation) obj.quaternion.set(def.rotation[0], def.rotation[1], def.rotation[2], def.rotation[3]);
      if (def.scale) obj.scale.set(def.scale[0], def.scale[1], def.scale[2]);
    }

    for (const childIdx of def.children ?? []) {
      obj.add(buildNode(childIdx));
    }
    return obj;
  }

  const root = new THREE.Group();
  const sceneDef = (gltf.scenes ?? [])[gltf.scene ?? 0];
  for (const idx of sceneDef?.nodes ?? []) {
    root.add(buildNode(idx));
  }
  return root;
}

function makePrimitiveMesh(
  prim: { attributes: Record<string, number>; material?: number },
  name: string,
  materials: Array<{ name?: string }>,
  accessors: Array<{ min?: number[]; max?: number[] }>,
): THREE.Mesh {
  const acc = accessors[prim.attributes.POSITION];
  const min = acc?.min ?? [-0.1, -0.1, -0.1];
  const max = acc?.max ?? [0.1, 0.1, 0.1];
  const sx = Math.max(1e-4, max[0] - min[0]);
  const sy = Math.max(1e-4, max[1] - min[1]);
  const sz = Math.max(1e-4, max[2] - min[2]);
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  geo.translate((min[0] + max[0]) * 0.5, (min[1] + max[1]) * 0.5, (min[2] + max[2]) * 0.5);

  const mat = new THREE.MeshStandardMaterial();
  if (prim.material !== undefined && materials[prim.material]?.name) {
    mat.name = materials[prim.material].name!;
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  return mesh;
}

function volumeOf(c: SceneComponent): number {
  return (
    Math.max(0.01, c.aabbMax[0] - c.aabbMin[0]) *
    Math.max(0.01, c.aabbMax[1] - c.aabbMin[1]) *
    Math.max(0.01, c.aabbMax[2] - c.aabbMin[2])
  );
}

function pickBest(
  components: SceneComponent[],
  predicate: (c: SceneComponent) => boolean,
  fallbackIndex = 0,
): SceneComponent {
  const matches = components.filter(predicate).sort((a, b) => volumeOf(b) - volumeOf(a));
  return matches[0] ?? components[Math.min(fallbackIndex, components.length - 1)];
}

function singleRef(c: SceneComponent): TargetRef {
  return { form: 'single', component: { id: c.id, semantics: c.semantics } };
}

interface ShotSpec {
  title: string;
  narration: string;
  target: SceneComponent;
  kind: IntentKind;
  motion: CameraMotion;
  durationMs: number;
  highlightTarget: boolean;
  /** 若提供，用自定义宣传片机位方向（相对模型中心/目标中心的球面方向与距离倍率）微调 */
  heroPose?: { azimuthDeg: number; elevationDeg: number; distFactor: number; useSceneCenter?: boolean };
}

function buildHeroPose(
  spec: ShotSpec,
  scene: SceneSummary,
): { position: [number, number, number]; quaternion: [number, number, number, number]; fovY: number } {
  const hp = spec.heroPose!;
  const center: [number, number, number] = hp.useSceneCenter
    ? [
        (scene.boundsMin[0] + scene.boundsMax[0]) * 0.5,
        scene.boundsMin[1] + (scene.boundsMax[1] - scene.boundsMin[1]) * 0.42,
        (scene.boundsMin[2] + scene.boundsMax[2]) * 0.5,
      ]
    : aabbCenter({ min: spec.target.aabbMin, max: spec.target.aabbMax });

  const span = hp.useSceneCenter
    ? Math.max(
        scene.boundsMax[0] - scene.boundsMin[0],
        scene.boundsMax[1] - scene.boundsMin[1],
        scene.boundsMax[2] - scene.boundsMin[2],
      )
    : Math.max(
        2.5,
        Math.hypot(
          spec.target.aabbMax[0] - spec.target.aabbMin[0],
          spec.target.aabbMax[1] - spec.target.aabbMin[1],
          spec.target.aabbMax[2] - spec.target.aabbMin[2],
        ),
      );

  const dist = span * hp.distFactor;
  const az = (hp.azimuthDeg * Math.PI) / 180;
  const el = (hp.elevationDeg * Math.PI) / 180;
  const pos: [number, number, number] = [
    center[0] + Math.sin(az) * Math.cos(el) * dist,
    Math.max(GROUND_Y + 0.8, center[1] + Math.sin(el) * dist),
    center[2] + Math.cos(az) * Math.cos(el) * dist,
  ];
  return {
    position: pos,
    quaternion: quatLookAt(v3sub(center, pos), [0, 1, 0]),
    fovY: (45 * Math.PI) / 180,
  };
}

function buildShowcasePromo(
  showcaseId: ShowcaseModelId,
  boardTitle: string,
  description: string,
  buildShots: (components: SceneComponent[], scene: SceneSummary) => ShotSpec[],
): Storyboard {
  const item = showcaseById(showcaseId);
  if (!item) throw new Error(`Unknown showcase model: ${showcaseId}`);

  const glbPath = join(rootDir, 'public', item.file);
  const proxy = buildProxyGroupFromGlb(glbPath);
  normalizeExternalModel(proxy, {
    targetMaxDimension: item.targetMaxDimension,
    groundY: GROUND_Y + item.groundOffset,
  });
  applyShowcaseSemantics(proxy, item.id);
  seatForFraming(proxy, false, GROUND_Y, item.groundOffset);

  const model = registerModel(proxy, item.prefix, item.title);
  const scene = toSceneSummary(model, 16 / 9);
  const solverRegistry = createDefaultRegistry();

  resetIdCounter();
  let board: Storyboard = {
    ...createStoryboard(boardTitle),
    modelRef: {
      name: `${item.title} · 实景 GLB`,
      componentCount: model.components.length,
      modelPrefix: item.prefix,
    },
    meta: {
      author: 'ArchComposer Studio',
      description,
      createdAt: '2026-12-16T00:00:00.000Z',
    },
  };

  const shots = buildShots(scene.components, scene);
  for (const shot of shots) {
    const target = singleRef(shot.target);
    let step: StoryboardStep = {
      ...createStep(target, shot.title),
      narration: shot.narration,
      durationMs: shot.durationMs,
      transition: 'smooth',
      motion: shot.motion,
      intent: {
        id: `intent_${board.steps.length + 1}`,
        kind: shot.kind,
        predicates: defaultPredicatesFor(shot.kind),
        provenance: {
          source: 'manual',
          confidence: 1,
          rationale: '宣传片分镜编排',
          confirmedByUser: true,
        },
      },
    };

    if (shot.heroPose) {
      step = {
        ...step,
        camera: buildHeroPose(shot, scene),
        effects: {
          highlight: shot.highlightTarget ? [shot.target.id] : [],
          transparent: [],
          hidden: [],
        },
        solve: SolveState.Solved,
        solveNote: '宣传片定制电影机位',
      };
    } else {
      const solved = solverRegistry.solve({
        target,
        intent: step.intent!,
        scene,
      });
      if (solved.ok && solved.camera) {
        const hl = shot.highlightTarget
          ? Array.from(new Set([...solved.effects.highlight, shot.target.id]))
          : [];
        step = {
          ...step,
          camera: solved.camera,
          effects: {
            highlight: hl,
            transparent: solved.effects.transparent,
            hidden: solved.effects.hidden,
          },
          solve: SolveState.Solved,
          solveNote: `已求解（保真度 ${Math.round(solved.fidelity * 100)}%）`,
        };
      } else {
        // 若局部构件被周围复杂几何挡住导致求解未达标，退回到清晰可观的斜前方特写机位
        step = {
          ...step,
          camera: buildHeroPose(
            { ...shot, heroPose: { azimuthDeg: 32, elevationDeg: 22, distFactor: 1.55 } },
            scene,
          ),
          effects: {
            highlight: shot.highlightTarget ? [shot.target.id] : [],
            transparent: [],
            hidden: [],
          },
          solve: SolveState.Solved,
          solveNote: '宣传片斜前特写机位',
        };
      }
    }

    board = addStep(board, step);
  }

  return board;
}

// ── 1. 德沃纳博伊宣礼寺建筑群宣传片 ──────────────────────────────
const mosqueBoard = buildShowcasePromo(
  'devonaboy-mosque',
  '德沃纳博伊宣礼寺 · 光影建筑宣传片',
  '面向演示的 6 镜头建筑宣传片：以缓升总览开篇，循序走过石砖庭院、雕花木门、伊万砖雕、钴蓝琉璃大穹顶与宣礼塔冠。',
  (comps, scene) => {
    const sceneCenter: [number, number, number] = [
      (scene.boundsMin[0] + scene.boundsMax[0]) * 0.5,
      scene.boundsMin[1] + (scene.boundsMax[1] - scene.boundsMin[1]) * 0.42,
      (scene.boundsMin[2] + scene.boundsMax[2]) * 0.5,
    ];
    const plaza = pickBest(comps, (c) => c.semantics.kind === 'platform' || c.semantics.kind === 'plinth', 0);
    const door = pickBest(comps, (c) => c.semantics.kind === 'door', 1);
    const brick = pickBest(comps, (c) => c.semantics.kind === 'gable' || c.semantics.kind === 'dougong', 2);
    const dome = pickBest(comps, (c) => c.semantics.kind === 'roof', 3);
    const minaret = pickBest(comps, (c) => c.semantics.kind === 'finial' || (c.semantics.kind === 'column' && c.semantics.part.includes('upper')), 4);

    return [
      {
        title: '序幕 · 安集延圣寺全貌',
        narration: '暖阳洒落中亚大地，德沃纳博伊宣礼寺静立于开阔石坪之上，对称的伊万立面与双塔天际线尽显庄严秩序。',
        target: plaza,
        kind: IntentKind.ShowOverview,
        motion: craneMotion(3.2, 12, sceneCenter),
        durationMs: 6500,
        highlightTarget: false,
        heroPose: { azimuthDeg: 34, elevationDeg: 18, distFactor: 1.32, useSceneCenter: true },
      },
      {
        title: '礼序 · 庭院广场与石砌台基',
        narration: '步入寺前矩形石砖广场，厚重的花岗岩勒脚与台阶托起整座建筑群，奠定沉稳克制的空间仪式感。',
        target: plaza,
        kind: IntentKind.Emphasize,
        motion: driftMotion(14, sceneCenter),
        durationMs: 5500,
        highlightTarget: true,
        heroPose: { azimuthDeg: -22, elevationDeg: 22, distFactor: 1.12, useSceneCenter: true },
      },
      {
        title: '门庭 · 雕花木质主入口拱门',
        narration: '镜头缓步推近中轴主入口，精雕木质拱门深藏于高耸伊万券洞之中，在明暗交错里勾勒出细腻的中亚木构工艺。',
        target: door,
        kind: IntentKind.Emphasize,
        motion: dollyMotion(0.82),
        durationMs: 6000,
        highlightTarget: true,
      },
      {
        title: '雕饰 · 伊万砖雕与石膏线脚',
        narration: '暖调砖砌外墙与白色石膏浮雕线脚相映成趣，斜射日光在几何凹槽与券楣间拉出层次分明的立体阴影。',
        target: brick,
        kind: IntentKind.Emphasize,
        motion: driftMotion(-16),
        durationMs: 6000,
        highlightTarget: true,
      },
      {
        title: '穹顶 · 钴蓝琉璃主屋面',
        narration: '视线向上攀升，深邃的钴蓝琉璃大穹顶在晴空下泛起温润光泽，成为整座宣礼寺最具辨识度的视觉冠冕。',
        target: dome,
        kind: IntentKind.Emphasize,
        motion: orbitMotion(75, sceneCenter),
        durationMs: 6500,
        highlightTarget: true,
        heroPose: { azimuthDeg: 45, elevationDeg: 32, distFactor: 0.95, useSceneCenter: true },
      },
      {
        title: '终章 · 宣礼塔冠与全景礼赞',
        narration: '随着镜头自塔尖舒展环绕半周，砖雕、拱券、庭院与双塔融为一体，定格这座中亚建筑典藏的永恒气度。',
        target: minaret,
        kind: IntentKind.ShowOverview,
        motion: orbitMotion(160, sceneCenter),
        durationMs: 7500,
        highlightTarget: false,
        heroPose: { azimuthDeg: -40, elevationDeg: 28, distFactor: 1.38, useSceneCenter: true },
      },
    ];
  },
);

// ── 2. 微缩东京街区木构角楼宣传片 ──────────────────────────────
const tokyoBoard = buildShowcasePromo(
  'littlest-tokyo',
  '微缩东京街区 · 匠心角楼宣传片',
  '面向演示的 6 镜头宣传片：从晨光缓升全景切入，依次细赏有轨电车、和风商铺立面、彩色遮阳棚招牌与屋顶招财猫，最后以半周巡礼收束。',
  (comps, scene) => {
    const sceneCenter: [number, number, number] = [
      (scene.boundsMin[0] + scene.boundsMax[0]) * 0.5,
      scene.boundsMin[1] + (scene.boundsMax[1] - scene.boundsMin[1]) * 0.44,
      (scene.boundsMin[2] + scene.boundsMax[2]) * 0.5,
    ];
    const street = pickBest(comps, (c) => c.semantics.kind === 'platform' || c.semantics.kind === 'plinth', 0);
    const tram = pickBest(comps, (c) => c.semantics.kind === 'steps', 1);
    const facade = pickBest(comps, (c) => c.semantics.kind === 'gable' || c.semantics.kind === 'column', 2);
    const awning = pickBest(comps, (c) => c.semantics.kind === 'upturn' || c.semantics.kind === 'railing', 3);
    const cat = pickBest(comps, (c) => c.semantics.kind === 'finial' || c.semantics.kind === 'roof', 4);

    return [
      {
        title: '序幕 · 晨光中的微缩东京街角',
        narration: '柔和日光铺满石材展台，镜头缓缓抬升，一座满载昭和烟火气的微缩东京木构角楼在眼前徐徐展开。',
        target: street,
        kind: IntentKind.ShowOverview,
        motion: craneMotion(2.8, 12, sceneCenter),
        durationMs: 6500,
        highlightTarget: false,
        heroPose: { azimuthDeg: 36, elevationDeg: 20, distFactor: 1.32, useSceneCenter: true },
      },
      {
        title: '街景 · 有轨电车与转角铁轨',
        narration: '视线轻落街角地面，复古有轨电车与蜿蜒铁轨紧贴柏油路缘，勾勒出微缩街区生动流淌的时间感。',
        target: tram,
        kind: IntentKind.Emphasize,
        motion: dollyMotion(0.84),
        durationMs: 6000,
        highlightTarget: true,
      },
      {
        title: '立面 · 彩绘和风商铺与木构框架',
        narration: '横移审视多层木构商铺立面，手绘木板、传统格栅与温暖的店招文字在立体光影下纤毫毕现。',
        target: facade,
        kind: IntentKind.Emphasize,
        motion: driftMotion(16),
        durationMs: 6000,
        highlightTarget: true,
      },
      {
        title: '烟火 · 遮阳棚招牌与檐角细节',
        narration: '柔和推近二层彩绘遮阳棚、招牌与阳台绿植，错落有致的出挑构件让这座小小角楼充满日常呼吸感。',
        target: awning,
        kind: IntentKind.Emphasize,
        motion: dollyMotion(0.85),
        durationMs: 5500,
        highlightTarget: true,
      },
      {
        title: '屋宇 · 阁楼坡顶与招财猫巧思',
        narration: '镜头沿屋檐缓步升起，定格在顶层红瓦坡顶与憨态可掬的招财猫雕塑上，点亮整座街区的匠心灵魂。',
        target: cat,
        kind: IntentKind.Emphasize,
        motion: craneMotion(1.6, -10),
        durationMs: 6000,
        highlightTarget: true,
      },
      {
        title: '终章 · 微缩角楼全景巡礼',
        narration: '最后由舒缓的半周环绕收束全局，从街角路缘到层叠屋檐，完整领略微缩建筑艺术的精致与温度。',
        target: street,
        kind: IntentKind.ShowOverview,
        motion: orbitMotion(165, sceneCenter),
        durationMs: 7500,
        highlightTarget: false,
        heroPose: { azimuthDeg: -32, elevationDeg: 26, distFactor: 1.35, useSceneCenter: true },
      },
    ];
  },
);

const outDir = join(rootDir, 'public', 'examples');
mkdirSync(outDir, { recursive: true });

const outputs: Array<{ file: string; board: Storyboard }> = [
  { file: '德沃纳博伊宣礼寺宣传片.storyboard.json', board: mosqueBoard },
  { file: '微缩东京街区宣传片.storyboard.json', board: tokyoBoard },
];

for (const { file, board } of outputs) {
  const json = serializeStoryboard(board);
  const check = parseStoryboard(json);
  if (!check.ok || !check.storyboard) {
    throw new Error(`生成的分镜 ${file} 校验失败：${check.errors.join('; ')}`);
  }
  const fullPath = join(outDir, file);
  writeFileSync(fullPath, `${json}\n`, 'utf8');
  console.log(
    `✓ 已写出 ${file}（${board.steps.length} 个镜头，模型 ${board.modelRef?.modelPrefix}，${board.modelRef?.componentCount} 个构件）`,
  );
}
