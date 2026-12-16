/**
 * L2 运行时 · 外部 / 实景 GLB 模型语义映射器
 *
 * 将下载的世界实景 `.glb` 与用户外部上传模型里的原始英文网格名（如 `Object649_paintmat_0`、
 * `tower_jesus`、`M_roof_cobalt`）规范映射为符合《命名与语义标注规范》的节点名
 * （`<kind>[_<locator>]__<NN>`），同时写入中文展示名 `object.userData.archDisplayName`，
 * 使构件检索、自然语言编辑指令、AI 分镜生成与同类替换都能读懂实景建筑。
 */
import * as THREE from 'three';
import {
  ALLOWED_LOCATORS,
  ComponentKind,
  KIND_LABELS,
} from '../../domain/types/vocabulary.ts';
import { parseNodeName } from '../../domain/naming/naming.ts';
import type { ShowcaseModelId } from './showcase.ts';

interface SpecMapping {
  kind: ComponentKind;
  locators: string[];
  label: string;
}

const EXACT_SHOWCASE_MAPS: Partial<Record<ShowcaseModelId, Record<string, SpecMapping>>> = {
  neuschwanstein: {
    palas: { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '新天鹅堡主宫殿（Palas）与高耸尖塔' },
    gilding: { kind: ComponentKind.Finial, locators: [], label: '屋脊鎏金装饰与塔尖风向标' },
    square_tower: { kind: ComponentKind.Upturn, locators: ['ne'], label: '东侧方形雉堞瞭望主塔' },
    knights_house: { kind: ComponentKind.Gable, locators: ['e'], label: '北翼骑士楼与拱窗立面' },
    kemenate: { kind: ComponentKind.Gable, locators: ['w'], label: '南翼女眷楼与侧翼塔楼' },
    gatehouse: { kind: ComponentKind.Door, locators: ['c', 'front'], label: '红砖对称拱门主门楼' },
    courtyards: { kind: ComponentKind.Platform, locators: [], label: '城堡上下阶梯内庭院' },
    rock: { kind: ComponentKind.Plinth, locators: [], label: '阿尔卑斯山岩崖壁台基' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '周边山脊场地基准' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
  'st-pauls': {
    dome: { kind: ComponentKind.Finial, locators: [], label: '巴洛克三层巨型穹顶与鎏金十字宝顶' },
    west_front: { kind: ComponentKind.Door, locators: ['c', 'front'], label: '双钟楼西立面与双层科林斯门廊' },
    porches: { kind: ComponentKind.Column, locators: ['c'], label: '南北耳堂半圆形柱廊门厅' },
    roofs: { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '拉丁十字中殿铅皮坡屋顶' },
    body: { kind: ComponentKind.Gable, locators: ['e'], label: '波特兰石主体墙身与壁柱拱窗' },
    churchyard: { kind: ComponentKind.Steps, locators: ['front'], label: '大教堂前阶梯与周边庭院步道' },
    seat_plinth: { kind: ComponentKind.Plinth, locators: [], label: '圣保罗大教堂石砌台基' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '大教堂周边广场基准' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
  'notre-dame': {
    spire: { kind: ComponentKind.Finial, locators: [], label: '中央哥特尖塔与屋脊塔尖' },
    roofs: { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '中殿铅皮坡屋顶' },
    stone: { kind: ComponentKind.Gable, locators: ['e'], label: '双钟塔西立面与飞扶壁石构' },
    glass: { kind: ComponentKind.Window, locators: ['c', 'front'], label: '彩色玫瑰花窗与高窗' },
    decor: { kind: ComponentKind.Dougong, locators: ['c', 'front'], label: '尖券门楣与哥特雕饰' },
    statues: { kind: ComponentKind.Column, locators: ['c'], label: '西立面圣像与檐角石雕群' },
    metal: { kind: ComponentKind.Railing, locators: ['c', 'front', '1'], label: '屋脊铁艺花饰与栏杆' },
    seat_plinth: { kind: ComponentKind.Plinth, locators: [], label: '西岱岛石砌台基' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '巴黎圣母院前广场' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
  'sagrada-familia': {
    cross_star: { kind: ComponentKind.Finial, locators: [], label: '顶部十字架与伯利恒之星宝顶' },
    tower_jesus: { kind: ComponentKind.Finial, locators: [], label: '中央耶稣基督主塔' },
    tower_mary: { kind: ComponentKind.Finial, locators: [], label: '圣母玛利亚高塔' },
    towers_evangelists: { kind: ComponentKind.Upturn, locators: ['se'], label: '四福音使徒群塔' },
    nativity: { kind: ComponentKind.Door, locators: ['e', 'front'], label: '诞生立面与东侧钟塔群' },
    passion: { kind: ComponentKind.Door, locators: ['w', 'front'], label: '受难立面与西侧柱廊' },
    crossing: { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '交叉耳堂高耸穹顶' },
    nave: { kind: ComponentKind.Roof, locators: ['c', 'lower'], label: '中殿双曲面高拱顶' },
    transept: { kind: ComponentKind.Gable, locators: ['e'], label: '南北耳堂侧翼立面' },
    apse: { kind: ComponentKind.Gable, locators: ['w'], label: '半圆形后殿礼拜堂群' },
    podium_cloister: { kind: ComponentKind.Platform, locators: [], label: '高迪回廊底座与外柱廊' },
    seat_plinth: { kind: ComponentKind.Plinth, locators: [], label: '圣家堂石砌台基' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '街区周边广场基准' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
  colosseum: {
    travertine: { kind: ComponentKind.Column, locators: ['e'], label: '四层石灰华券柱外立面' },
    brick_buttresses: { kind: ComponentKind.Gable, locators: ['e'], label: '砖砌加固扶壁与断壁' },
    cavea_ruins: { kind: ComponentKind.Steps, locators: ['front'], label: '观众席阶梯看台遗址' },
    hypogeum: { kind: ComponentKind.Beam, locators: ['c'], label: '地下室迷宫与升降通道遗构' },
    arena_floor: { kind: ComponentKind.Platform, locators: [], label: '椭圆形中央角斗场地面' },
    paving: { kind: ComponentKind.Plinth, locators: [], label: '外环古罗马石板广场' },
    seat_plinth: { kind: ComponentKind.Plinth, locators: [], label: '台基底座' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '场地周边平面基准' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
  'taj-mahal': {
    tomb: { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '白大理石洋葱穹顶主陵与四角宣礼塔' },
    gilt: { kind: ComponentKind.Finial, locators: [], label: '穹顶鎏金新月宝顶' },
    plinth: { kind: ComponentKind.Plinth, locators: [], label: '白色大理石方形主台基' },
    mosque_jawab: { kind: ComponentKind.Gable, locators: ['e'], label: '东西两侧红砂岩清真寺与答辩楼' },
    walls_gate: { kind: ComponentKind.Door, locators: ['c', 'front'], label: '红砂岩南大门与园墙' },
    terrace: { kind: ComponentKind.Platform, locators: [], label: '亚穆纳河畔大理石高台' },
    water: { kind: ComponentKind.Steps, locators: ['front'], label: '十字形中央倒影水池' },
    garden: { kind: ComponentKind.Railing, locators: ['c', 'mid', '1'], label: '四分对称莫卧儿园林' },
    seat_plinth: { kind: ComponentKind.Plinth, locators: [], label: '陵园基础台座' },
    seat_floor: { kind: ComponentKind.Platform, locators: [], label: '周边场地基准' },
    seat_skirt: { kind: ComponentKind.Bracket, locators: [], label: '地形台缘护坡（外围基座）' },
  },
};

function primaryMaterialName(mesh: THREE.Mesh): string {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return (mat?.name || '').trim();
}

function classifyMosquePrimitive(rawName: string, matName: string, yNorm: number): SpecMapping {
  const hay = `${rawName} ${matName}`.toLowerCase();
  if (/dome_interior/.test(hay)) {
    return { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '主穹顶内壁彩绘穹窿' };
  }
  if (/dome_tile/.test(hay)) {
    return { kind: ComponentKind.Finial, locators: [], label: '绿松石琉璃大穹顶与双塔冠' };
  }
  if (/roof|cobalt|dome/.test(hay)) {
    return yNorm > 0.62
      ? { kind: ComponentKind.Finial, locators: [], label: '宣礼塔冠与琉璃小穹顶' }
      : { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '钴蓝琉璃主屋面与大穹顶' };
  }
  if (/muq_/.test(hay)) {
    return { kind: ComponentKind.Dougong, locators: ['c', 'front'], label: '米哈拉布穆卡纳斯蜂窝拱' };
  }
  if (/mihrab|border_script|cartouche/.test(hay)) {
    return { kind: ComponentKind.Gable, locators: ['w'], label: '米哈拉布圣龛与书法铭文带' };
  }
  if (/crystal/.test(hay)) {
    return { kind: ComponentKind.Finial, locators: [], label: '礼拜大殿中央水晶吊灯' };
  }
  if (/octagon|drum_/.test(hay)) {
    return { kind: ComponentKind.Dougong, locators: ['c', 'front'], label: '方转圆八角过渡与穹顶鼓座' };
  }
  if (/cuttile/.test(hay)) {
    return { kind: ComponentKind.Gable, locators: ['e'], label: '正立面剪瓷拼花琉璃饰面' };
  }
  if (/girih/.test(hay)) {
    return { kind: ComponentKind.Gable, locators: ['e'], label: '吉里赫几何釉砖饰面' };
  }
  if (/turquoise/.test(hay)) {
    return { kind: ComponentKind.Gable, locators: ['e'], label: '绿松石釉面腰带与塔身饰环' };
  }
  if (/carpet/.test(hay)) {
    return { kind: ComponentKind.Platform, locators: [], label: '礼拜大殿编织地毯' };
  }
  if (/pier_/.test(hay)) {
    return { kind: ComponentKind.Column, locators: ['c', 'lower'], label: '殿内四方柱墩与柱头饰面' };
  }
  if (/gold/.test(hay)) {
    return yNorm > 0.4
      ? { kind: ComponentKind.Finial, locators: [], label: '穹顶与塔尖鎏金新月宝顶' }
      : { kind: ComponentKind.Dougong, locators: ['c', 'front'], label: '殿内圣龛与柱头鎏金饰线' };
  }
  if (/panjara|window|glass/.test(hay)) {
    return { kind: ComponentKind.Window, locators: ['c', 'front'], label: '中亚透雕几何花窗（潘贾拉）' };
  }
  if (/door/.test(hay)) {
    return { kind: ComponentKind.Door, locators: ['c', 'front'], label: '雕花木质主入口拱门' };
  }
  if (/trim|ganch/.test(hay)) {
    return { kind: ComponentKind.Dougong, locators: ['c', 'front'], label: '白色石膏浮雕线脚与券楣' };
  }
  if (/brick/.test(hay)) {
    return yNorm > 0.6
      ? { kind: ComponentKind.Column, locators: ['e', 'upper'], label: '高耸砖砌宣礼塔身' }
      : { kind: ComponentKind.Gable, locators: ['e'], label: '伊万砖雕拱券外墙立面' };
  }
  if (/wood/.test(hay)) {
    return { kind: ComponentKind.Column, locators: ['c', 'lower'], label: '伊万木构雕花廊柱与檐枋' };
  }
  if (/iron|metal/.test(hay)) {
    return { kind: ComponentKind.Railing, locators: ['c', 'front', '1'], label: '宣礼塔挑台铁艺护栏' };
  }
  if (/granite/.test(hay)) {
    return { kind: ComponentKind.Plinth, locators: [], label: '花岗岩台阶与勒脚台基' };
  }
  if (/paving|floor|plaza/.test(hay)) {
    return { kind: ComponentKind.Platform, locators: [], label: '寺前矩形石砖庭院广场' };
  }
  if (yNorm > 0.65) return { kind: ComponentKind.Finial, locators: [], label: '宣礼塔与高穹顶饰件' };
  if (yNorm < 0.16) return { kind: ComponentKind.Plinth, locators: [], label: '底层基础石砌台座' };
  return { kind: ComponentKind.Gable, locators: ['w'], label: '德沃纳博伊宣礼寺立面墙体' };
}

function classifyTokyoMesh(rawName: string, matName: string, yNorm: number): SpecMapping {
  const n = rawName.toLowerCase();
  const m = matName.toLowerCase();
  if (/^(hand|foot|body)/.test(n)) {
    return { kind: ComponentKind.Finial, locators: [], label: '屋顶招财猫雕塑细节' };
  }
  if (n.includes('wire') || m.includes('wire')) {
    return { kind: ComponentKind.Purlin, locators: ['e', 'front', '1'], label: '街区架空线缆与挑架' };
  }
  if (n.includes('leaf') || m.includes('leaf')) {
    return { kind: ComponentKind.Railing, locators: ['c', 'front', '1'], label: '阳台与街角绿植盆景' };
  }
  if (m.includes('glass')) {
    return { kind: ComponentKind.Window, locators: ['c', 'front'], label: '街铺橱窗与二层玻璃窗' };
  }
  if (m.includes('interior')) {
    return { kind: ComponentKind.Door, locators: ['c', 'front'], label: '木格门廊与室内景深构件' };
  }
  if (m.includes('plastic_soft')) {
    return { kind: ComponentKind.Upturn, locators: ['se'], label: '彩色遮阳棚、招牌与装饰件' };
  }
  if (m.includes('metalmat')) {
    if (yNorm > 0.62) return { kind: ComponentKind.Roof, locators: ['c', 'upper'], label: '顶层金属屋檐与管道设施' };
    if (yNorm < 0.25) return { kind: ComponentKind.Steps, locators: ['front'], label: '街角有轨电车与铁轨构件' };
    return { kind: ComponentKind.Beam, locators: ['e'], label: '金属灯箱支架与外墙桁架' };
  }
  if (m.includes('paintmat')) {
    if (yNorm > 0.58) return { kind: ComponentKind.Roof, locators: ['c', 'lower'], label: '木构坡屋顶瓦面与老虎窗' };
    if (yNorm < 0.22) return { kind: ComponentKind.Platform, locators: [], label: '街区柏油路面与人行道缘' };
    return { kind: ComponentKind.Gable, locators: ['e'], label: '彩绘和风商铺木构外立面' };
  }
  if (m.includes('outline')) {
    return { kind: ComponentKind.Upturn, locators: ['sw'], label: '边缘描线与檐口轮廓' };
  }
  if (yNorm > 0.62) return { kind: ComponentKind.Roof, locators: ['e', 'upper'], label: '上层屋面与阁楼木构' };
  if (yNorm < 0.2) return { kind: ComponentKind.Plinth, locators: [], label: '街角建筑石砌台基与路缘' };
  return { kind: ComponentKind.Column, locators: ['e'], label: '街角木构立柱与框架外墙' };
}

function inferFromKeywords(rawName: string, matName: string, yNorm: number): ComponentKind {
  const text = `${rawName} ${matName}`.toLowerCase();
  if (/plinth|base|foundation|skirt|terrain|台基|基座|地基/.test(text)) return ComponentKind.Plinth;
  if (/step|stair|hypogeum|track|bridge|阶梯|踏道|台阶/.test(text)) return ComponentKind.Steps;
  if (/platform|plaza|terrace|paving|floor|court|podium|arena|ground|广场|平台|平座/.test(text)) return ComponentKind.Platform;
  if (/railing|rail|balustrad|fence|balcony|garden|tree|leaf|栏杆|护栏/.test(text)) return ComponentKind.Railing;
  if (/columnbase|pedestal|柱础/.test(text)) return ComponentKind.ColumnBase;
  if (/column|pillar|colonnade|pilaster|statue|柱/.test(text)) return ComponentKind.Column;
  if (/dougong|bracket_set|ornament|carv|decor|trim|斗拱|雕饰/.test(text)) return ComponentKind.Dougong;
  if (/beam|architrave|lintel|truss|梁/.test(text)) return ComponentKind.Beam;
  if (/purlin|wire|cable|檩/.test(text)) return ComponentKind.Purlin;
  if (/rafter|椽/.test(text)) return ComponentKind.Rafter;
  if (/door|gate|portal|entrance|arch|facade|门/.test(text)) return ComponentKind.Door;
  if (/window|glass|rose|panjara|glazing|窗/.test(text)) return ComponentKind.Window;
  if (/finial|spire|cross|minaret|pinnacle|stupa|tower|塔尖|尖塔|宝顶/.test(text)) return ComponentKind.Finial;
  if (/hipridge|hip_ridge|垂脊/.test(text)) return ComponentKind.HipRidge;
  if (/ridge|正脊|屋脊/.test(text)) return ComponentKind.Ridge;
  if (/upturn|eave|cornice|飞檐|翼角/.test(text)) return ComponentKind.Upturn;
  if (/roof|dome|vault|cupola|tile|canopy|屋顶|屋面|穹顶/.test(text)) return ComponentKind.Roof;
  if (/wall|gable|brick|stone|buttress|ap[se]|transept|墙|立面/.test(text)) return ComponentKind.Gable;
  if (yNorm > 0.72) return ComponentKind.Roof;
  if (yNorm < 0.14) return ComponentKind.Plinth;
  return ComponentKind.Bracket;
}

function allocateSpecName(
  kind: ComponentKind,
  locators: string[],
  used: Set<string>,
  counters: Map<string, number>,
): string {
  const allowed = ALLOWED_LOCATORS[kind];
  let validLocators = locators.filter((w) => allowed.has(w));
  let stem = validLocators.length > 0 ? `${kind}_${validLocators.join('_')}` : kind;

  const nextForStem = (s: string): string | null => {
    let seq = (counters.get(s) ?? 0) + 1;
    while (seq <= 99) {
      const candidate = `${s}__${String(seq).padStart(2, '0')}`;
      if (!used.has(candidate)) {
        counters.set(s, seq);
        used.add(candidate);
        return candidate;
      }
      seq += 1;
    }
    return null;
  };

  const direct = nextForStem(stem);
  if (direct) return direct;

  // 单一前缀超过 99 件时（极端多面体外部模型）换有效定位词前缀，确保严格满足 2 位序号正则
  for (const fallbackLoc of allowed) {
    const alt = nextForStem(`${kind}_${fallbackLoc}`);
    if (alt) return alt;
  }
  return nextForStem(ComponentKind.Bracket) ?? `${ComponentKind.Bracket}__99`;
}

function collectOrderedMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) meshes.push(obj as THREE.Mesh);
  });
  return meshes;
}

function sceneYBounds(root: THREE.Object3D): { minY: number; spanY: number } {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return { minY: 0, spanY: 1 };
  const span = Math.max(box.max.y - box.min.y, 1e-4);
  return { minY: box.min.y, spanY: span };
}

function normalizedY(mesh: THREE.Mesh, bounds: { minY: number; spanY: number }): number {
  const box = new THREE.Box3().setFromObject(mesh);
  if (box.isEmpty()) return 0.5;
  const cy = (box.min.y + box.max.y) * 0.5;
  return Math.max(0, Math.min(1, (cy - bounds.minY) / bounds.spanY));
}

/**
 * 为内置下载的 8 栋世界实景 `.glb` 模型注入规范构件名与中文构件标签。
 */
export function applyShowcaseSemantics(root: THREE.Object3D, showcaseId: ShowcaseModelId): void {
  const meshes = collectOrderedMeshes(root);
  if (meshes.length === 0) return;

  const bounds = sceneYBounds(root);
  const used = new Set<string>();
  const counters = new Map<string, number>();
  const exactMap = EXACT_SHOWCASE_MAPS[showcaseId];

  for (const mesh of meshes) {
    const rawName = (mesh.name || '').trim();
    const matName = primaryMaterialName(mesh);
    const yNorm = normalizedY(mesh, bounds);

    let spec: SpecMapping | undefined = exactMap?.[rawName] ?? exactMap?.[rawName.toLowerCase()];
    if (!spec) {
      if (showcaseId === 'devonaboy-mosque') {
        spec = classifyMosquePrimitive(rawName, matName, yNorm);
      } else if (showcaseId === 'littlest-tokyo') {
        spec = classifyTokyoMesh(rawName, matName, yNorm);
      } else {
        const kind = inferFromKeywords(rawName, matName, yNorm);
        spec = {
          kind,
          locators: [],
          label: rawName ? `${KIND_LABELS[kind]} · ${rawName}` : KIND_LABELS[kind],
        };
      }
    }

    mesh.name = allocateSpecName(spec.kind, spec.locators, used, counters);
    mesh.userData = {
      ...mesh.userData,
      archOriginalName: rawName || mesh.name,
      archDisplayName: spec.label,
    };
  }
}

/**
 * 为外部上传的 `.glb` / `.gltf` 模型做宽容语义归一化：
 * 若网格节点名已符合规范则原样保留；若解析为 `unknown` 或存在重复/非法命名，
 * 按英文/中文关键词与垂直高度归类为标准构件词表，消除成片「不在词表内」阻断。
 */
export function applyExternalSemantics(root: THREE.Object3D): void {
  const meshes = collectOrderedMeshes(root);
  if (meshes.length === 0) return;

  const bounds = sceneYBounds(root);
  const used = new Set<string>();
  const counters = new Map<string, number>();

  for (const mesh of meshes) {
    const rawName = (mesh.name || '').trim();
    const parsed = parseNodeName(rawName);
    if (parsed.wellFormed && parsed.kind !== ComponentKind.Unknown && parsed.warnings.length === 0 && !used.has(rawName)) {
      used.add(rawName);
      continue;
    }

    const matName = primaryMaterialName(mesh);
    const yNorm = normalizedY(mesh, bounds);
    const kind = inferFromKeywords(rawName, matName, yNorm);
    const shortRaw = rawName.replace(/\.[0-9]+$/, '').replace(/_/g, ' ').trim();
    const label = shortRaw ? `${KIND_LABELS[kind]} · ${shortRaw}` : KIND_LABELS[kind];

    mesh.name = allocateSpecName(kind, [], used, counters);
    mesh.userData = {
      ...mesh.userData,
      archOriginalName: rawName || mesh.name,
      archDisplayName: label,
    };
  }
}
