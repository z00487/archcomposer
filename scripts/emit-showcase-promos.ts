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

interface EnrichedComponent {
  comp: SceneComponent;
  matName: string;
}

interface ShotSpec {
  title: string;
  narration: string;
  target: SceneComponent;
  kind: IntentKind;
  motion: CameraMotion;
  durationMs: number;
  highlightTarget?: boolean;
  highlightIds?: string[];
  transparent?: Array<{ id: string; opacity: number }>;
  hidden?: string[];
  /** 精确电影机位（位置 + 注视点 + 可选视场角），用于游客导览主线与结构特写 */
  directCamera?: {
    position: [number, number, number];
    lookAt: [number, number, number];
    fovDeg?: number;
  };
  /** 若提供，用球面方向机位微调 */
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
  buildShots: (
    components: SceneComponent[],
    scene: SceneSummary,
    enriched: EnrichedComponent[],
  ) => ShotSpec[],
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

  const enriched: EnrichedComponent[] = scene.components.map((comp) => {
    const reg = model.byId.get(comp.id);
    const mesh = reg?.object as THREE.Mesh | undefined;
    const mat = mesh ? (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) : undefined;
    return { comp, matName: (mat?.name || '').trim() };
  });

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

  const shots = buildShots(scene.components, scene, enriched);
  for (const shot of shots) {
    const target = singleRef(shot.target);
    const explicitHighlights =
      shot.highlightIds ?? (shot.highlightTarget ? [shot.target.id] : []);
    const explicitTransparent = shot.transparent ?? [];
    const explicitHidden = shot.hidden ?? [];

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
          rationale: '答辩旗舰宣传片游客导览编排',
          confirmedByUser: true,
        },
      },
    };

    if (shot.directCamera) {
      const { position, lookAt, fovDeg = 45 } = shot.directCamera;
      step = {
        ...step,
        camera: {
          position,
          quaternion: quatLookAt(v3sub(lookAt, position), [0, 1, 0]),
          fovY: (fovDeg * Math.PI) / 180,
        },
        effects: {
          highlight: explicitHighlights,
          transparent: explicitTransparent,
          hidden: explicitHidden,
        },
        solve: SolveState.Solved,
        solveNote: '答辩宣传片游客导览精调机位',
      };
    } else if (shot.heroPose) {
      step = {
        ...step,
        camera: buildHeroPose(shot, scene),
        effects: {
          highlight: explicitHighlights,
          transparent: explicitTransparent,
          hidden: explicitHidden,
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
          : explicitHighlights;
        step = {
          ...step,
          camera: solved.camera,
          effects: {
            highlight: hl,
            transparent: explicitTransparent.length > 0 ? explicitTransparent : solved.effects.transparent,
            hidden: explicitHidden.length > 0 ? explicitHidden : solved.effects.hidden,
          },
          solve: SolveState.Solved,
          solveNote: `已求解（保真度 ${Math.round(solved.fidelity * 100)}%）`,
        };
      } else {
        step = {
          ...step,
          camera: buildHeroPose(
            { ...shot, heroPose: { azimuthDeg: 32, elevationDeg: 22, distFactor: 1.55 } },
            scene,
          ),
          effects: {
            highlight: explicitHighlights,
            transparent: explicitTransparent,
            hidden: explicitHidden,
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

// ── 1. 德沃纳博伊宣礼寺建筑群 · 答辩旗舰宣传片（10 镜 · 约 95 秒） ─────────
const mosqueBoard = buildShowcasePromo(
  'devonaboy-mosque',
  '安集延 · 德沃纳博伊宣礼寺建筑导览宣传片',
  '面向答辩的 10 镜约 95 秒旗舰建筑宣传片：以费尔干纳晨光全景开篇，随后切入游客人眼步行导览主线——拾级入庭、拉近细赏伊万拱门与潘贾拉花窗、仰望双塔与琉璃穹顶，继而透视外墙步入礼拜大殿揭秘“方→八角→圆”穹顶力学与米哈拉布穆卡纳斯蜂窝拱，最终建筑复原、全景礼赞落幕。',
  (comps, scene, enriched) => {
    const byMat = (pattern: RegExp, fallbackIdx = 0): SceneComponent =>
      enriched.find((e) => pattern.test(e.matName))?.comp ?? comps[fallbackIdx];
    const idsByMat = (pattern: RegExp): string[] =>
      enriched.filter((e) => pattern.test(e.matName)).map((e) => e.comp.id);

    const sceneCenter: [number, number, number] = [
      (scene.boundsMin[0] + scene.boundsMax[0]) * 0.5,
      scene.boundsMin[1] + (scene.boundsMax[1] - scene.boundsMin[1]) * 0.42,
      (scene.boundsMin[2] + scene.boundsMax[2]) * 0.5,
    ];

    const plaza = byMat(/^M_paving$/i, 0);
    const granite = byMat(/^M_granite$/i, 0);
    const cuttile = byMat(/^M_cuttile$/i, 0);
    const portalGanch = byMat(/^M_ganch_buff$/i, 0);
    const door = byMat(/^M_door$/i, 0);
    const panjara = byMat(/^M_panjara$/i, 0);
    const girih = byMat(/^M_girih_tile$/i, 0);
    const turquoise = byMat(/^M_turquoise_glaze$/i, 0);
    const ironRail = byMat(/^M_iron$/i, 0);
    const cobaltRoof = byMat(/^M_roof_cobalt$/i, 0);
    const domeTile = byMat(/^M_dome_tile$/i, 0);
    const goldFinial = byMat(/^M_gold$/i, 0);

    // 内部礼拜大殿核心结构构件
    const octagon = byMat(/^M_octagon_panel$/i, 0);
    const drumDentil = byMat(/^M_drum_dentil$/i, 0);
    const drumPanel = byMat(/^M_drum_panel$/i, 0);
    const domeInterior = byMat(/^M_dome_interior$/i, 0);
    const crystal = byMat(/^M_crystal$/i, 0);
    const carpet = byMat(/^M_carpet$/i, 0);
    const pierGirih = byMat(/^M_pier_girih\.001$/i, 0);
    const pierCrown = byMat(/^M_pier_crown\.001$/i, 0);
    const mihrabMuqCell = byMat(/^M_muq_cell\.001$/i, 0);
    const mihrabIds = idsByMat(/^M_(mihrab_|muq_|border_script|gold\.001|cartouche_)/i);

    // 步入大殿透视揭秘时：屋面与天花隐藏，外立面砖墙柔化为温润半透明透视轮廓（保留建筑整体空间感）
    const ceilingHideIds = idsByMat(/^M_(roof_cobalt|ceiling_|skylight|soffit_grey|ganch_white\.003)/i);
    const shellTransparent = idsByMat(/^M_(brick|cuttile|girih_tile|turquoise_glaze|glass_dark|panjara|trim|ganch_white$|ganch_cream$|ganch_buff)/i)
      .map((id) => ({ id, opacity: 0.14 }));

    return [
      {
        title: '01 · 序幕：费尔干纳晨光中的圣寺',
        narration: '在乌兹别克斯坦安集延的晨光里，德沃纳博伊宣礼寺静立于方正石坪之上。对称的伊万立面、双塔天际线与绿松石琉璃穹顶，勾勒出中亚古典建筑的庄严秩序。',
        target: plaza,
        kind: IntentKind.ShowOverview,
        motion: craneMotion(2.2, 10, sceneCenter),
        durationMs: 10000,
        directCamera: {
          position: [10.4, 4.8, 12.2],
          lookAt: [0, 1.85, 0.3],
          fovDeg: 44,
        },
      },
      {
        title: '02 · 入境：游客视角步入石砖广场',
        narration: '现在，请随镜头落回人眼高度，像一名初访的旅人踏上宽阔的石砖广场。沿中轴拾级而前，花岗岩勒脚与剪瓷琉璃正立面在视野中缓缓展开。',
        target: granite,
        kind: IntentKind.Emphasize,
        motion: dollyMotion(0.74, [0, 1.35, 3.4]),
        durationMs: 9000,
        highlightIds: [granite.id, cuttile.id],
        directCamera: {
          position: [2.1, 1.15, 9.4],
          lookAt: [0, 1.35, 3.4],
          fovDeg: 45,
        },
      },
      {
        title: '03 · 驻足：主入口伊万拱门与石膏浮雕',
        narration: '在主入口前驻足拉近——高耸的伊万券洞以白石膏浮雕线脚层层收束，将精雕木质拱门深护其中，日光在浅浮雕间雕刻出细腻的明暗韵律。',
        target: portalGanch,
        kind: IntentKind.Emphasize,
        motion: dollyMotion(0.80, [0, 1.18, 3.35]),
        durationMs: 9000,
        highlightIds: [portalGanch.id, door.id],
        directCamera: {
          position: [0.55, 1.12, 6.1],
          lookAt: [0, 1.18, 3.35],
          fovDeg: 42,
        },
      },
      {
        title: '04 · 踱步：潘贾拉花窗与吉里赫釉砖',
        narration: '沿东南廊壁缓步侧移，视线贴近中亚特有的潘贾拉透雕几何花窗与吉里赫拼花釉砖。严密的几何星纹在斜射暖阳下折射出温润而克制的材质肌理。',
        target: panjara,
        kind: IntentKind.Emphasize,
        motion: driftMotion(-12, [2.2, 1.5, 2.2]),
        durationMs: 9000,
        highlightIds: [panjara.id, girih.id],
        directCamera: {
          position: [6.2, 1.35, 5.8],
          lookAt: [2.2, 1.5, 2.2],
          fovDeg: 42,
        },
      },
      {
        title: '05 · 仰观：双宣礼塔、挑台与琉璃穹顶',
        narration: '在庭院一侧抬首仰望，镜头沿砖砌宣礼塔身缓步攀升——掠过绿松石釉面腰带与铁艺挑台护栏，直至钴蓝主屋面之上熠熠生辉的大穹顶与鎏金新月宝顶。',
        target: domeTile,
        kind: IntentKind.Emphasize,
        motion: craneMotion(2.5, 14, [0.4, 3.4, 0.8]),
        durationMs: 9500,
        highlightIds: [turquoise.id, ironRail.id, domeTile.id, goldFinial.id],
        directCamera: {
          position: [5.4, 1.65, 6.4],
          lookAt: [0.4, 3.35, 0.8],
          fovDeg: 44,
        },
      },
      {
        title: '06 · 穿廊：外墙透视，步入礼拜大殿',
        narration: '伴随外墙与钴蓝屋顶柔和化作温润的半透明透视轮廓，我们得以穿过厚重砖壁，直入建筑心脏——宽敞静谧的礼拜大殿与对称柱墩回廊豁然呈现。',
        target: carpet,
        kind: IntentKind.ShowInside,
        motion: dollyMotion(0.78, [-0.6, 0.95, 0]),
        durationMs: 9500,
        highlightIds: [pierGirih.id, pierCrown.id],
        transparent: shellTransparent,
        hidden: ceilingHideIds,
        directCamera: {
          position: [4.2, 1.75, 4.8],
          lookAt: [-0.6, 0.95, 0],
          fovDeg: 45,
        },
      },
      {
        title: '07 · 仰穹：“方→八角→圆”穹顶力学揭秘',
        narration: '置身大殿中央仰望穹宇：方形柱网借由八角过渡鼓座平滑承托圆形齿饰鼓墙，再托起彩绘大穹顶与垂落的水晶吊灯——这是中亚建筑最精妙的空间力学转译。',
        target: octagon,
        kind: IntentKind.ShowInside,
        motion: orbitMotion(38, [0, 2.35, 0]),
        durationMs: 10000,
        highlightIds: [octagon.id, drumDentil.id, drumPanel.id, domeInterior.id, crystal.id],
        transparent: shellTransparent,
        hidden: ceilingHideIds,
        directCamera: {
          position: [3.2, 1.35, 3.3],
          lookAt: [0, 2.35, 0],
          fovDeg: 46,
        },
      },
      {
        title: '08 · 巡礼：沿柱墩回廊缓步走向西墙',
        narration: '沿着编织地毯继续深入，镜头穿过吉里赫雕饰柱墩与鎏金柱头，一路引向整座礼拜大殿的精神焦点——正西方向的朝拜主墙。',
        target: pierGirih,
        kind: IntentKind.ShowInside,
        motion: dollyMotion(0.76, [-2.8, 0.78, 0]),
        durationMs: 9000,
        highlightIds: [pierGirih.id],
        transparent: shellTransparent,
        hidden: ceilingHideIds,
        directCamera: {
          position: [1.5, 0.98, 2.0],
          lookAt: [-2.8, 0.78, 0],
          fovDeg: 44,
        },
      },
      {
        title: '09 · 瑰宝：米哈拉布圣龛与穆卡纳斯蜂窝拱',
        narration: '在西墙米哈拉布圣龛前定格特写：层层叠涩的穆卡纳斯蜂窝拱如钟乳石般悬垂，四周环绕阿拉伯书法铭文带与鎏金框线，凝聚着中亚装饰艺术的巅峰匠心。',
        target: mihrabMuqCell,
        kind: IntentKind.Emphasize,
        motion: driftMotion(9, [-3.42, 0.78, 0]),
        durationMs: 10500,
        highlightIds: mihrabIds,
        transparent: shellTransparent,
        hidden: ceilingHideIds,
        directCamera: {
          position: [-1.1, 0.86, 0.55],
          lookAt: [-3.42, 0.78, 0],
          fovDeg: 40,
        },
      },
      {
        title: '10 · 终章：屋宇复原，永恒礼赞',
        narration: '随着镜头徐徐退步升空，钴蓝屋面与伊万砖墙重新归位。从广场初见到圣龛细部，德沃纳博伊宣礼寺的每一寸光影与构造，皆在眼前完整苏醒。',
        target: cobaltRoof,
        kind: IntentKind.ShowOverview,
        motion: orbitMotion(95, sceneCenter),
        durationMs: 9500,
        highlightIds: [],
        transparent: [],
        hidden: [],
        directCamera: {
          position: [-9.2, 5.2, 11.4],
          lookAt: [0, 1.85, 0],
          fovDeg: 44,
        },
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
