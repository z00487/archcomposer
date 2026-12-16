/**
 * L2 运行时 · 世界实景建筑典藏清单（高精 GLB 资产）
 *
 * 与程序生成的 `BUILTIN_MODELS` 分离维护：这里收录从开源三维馆藏与公共建筑测绘库
 * 下载并随项目静态发布的 `.glb` 实景模型，统一放置于 `public/showcase/*.glb`。
 * 保持 L2 纯数据清单，不依赖 Three.js，方便在 Node 单测与 UI 面板中复用。
 */

export type ShowcaseModelId =
  | 'devonaboy-mosque'
  | 'littlest-tokyo'
  | 'neuschwanstein'
  | 'st-pauls'
  | 'notre-dame'
  | 'sagrada-familia'
  | 'colosseum'
  | 'taj-mahal';

export type ShowcaseModelGroup = 'featured' | 'monument' | 'world';

export interface ShowcaseModel {
  id: ShowcaseModelId;
  group: ShowcaseModelGroup;
  badge: string;
  file: string;
  prefix: string;
  title: string;
  blurb: string;
  credit: string;
  targetMaxDimension: number;
  groundOffset: number;
  /** 可选配套宣传片示例分镜文件名（位于 `public/examples/`） */
  promoStoryboard?: string;
}

export const SHOWCASE_MODELS: readonly ShowcaseModel[] = [
  {
    id: 'devonaboy-mosque',
    group: 'featured',
    badge: '精雕实拍 · PBR',
    file: 'showcase/devonaboy-mosque.glb',
    prefix: 'showcase_devonaboy_mosque',
    title: '德沃纳博伊宣礼寺建筑群（安集延实测）',
    blurb: '69 组高精 PBR 材质与 102 张高清贴图还原砖雕券门、琉璃宣礼塔与穹顶庭院细部。',
    credit: 'Bilol Makhmudov Monuments · CC BY-SA 4.0',
    targetMaxDimension: 19,
    groundOffset: 0.02,
    promoStoryboard: '德沃纳博伊宣礼寺宣传片.storyboard.json',
  },
  {
    id: 'littlest-tokyo',
    group: 'featured',
    badge: '手工微缩 · 街区',
    file: 'showcase/littlest-tokyo.glb',
    prefix: 'showcase_littlest_tokyo',
    title: '微缩东京街区木构角楼（Three.js 典藏）',
    blurb: '高密度手绘贴图建筑群落，包含木质屋檐、招牌街铺、铁轨有轨电车与檐角构件细节。',
    credit: 'Glenatron / Three.js Examples · CC BY 4.0',
    targetMaxDimension: 17,
    groundOffset: 0.02,
    promoStoryboard: '微缩东京街区宣传片.storyboard.json',
  },
  {
    id: 'neuschwanstein',
    group: 'monument',
    badge: '华丽单体 · 浪漫城堡',
    file: 'showcase/neuschwanstein.glb',
    prefix: 'showcase_neuschwanstein',
    title: '德国新天鹅堡（巴伐利亚王宫单体）',
    blurb: '矗立阿尔卑斯岩崖之上的浪漫主义单体城堡，完整呈现高耸主宫殿（Palas）、细长塔楼群、方形瞭望塔、红砖门楼与鎏金尖顶。',
    credit: 'OfflinedLandmarks3D (Q4152) · CC BY 4.0',
    targetMaxDimension: 18,
    groundOffset: 0.02,
  },
  {
    id: 'st-pauls',
    group: 'monument',
    badge: '华丽单体 · 巴洛克穹顶',
    file: 'showcase/st-pauls.glb',
    prefix: 'showcase_st_pauls',
    title: '伦敦圣保罗大教堂（巴洛克巨穹单体）',
    blurb: '克里斯托弗·雷恩设计的巴洛克单体大教堂，拥有双层科林斯柱廊鼓座巨型穹顶、鎏金顶球十字、双钟楼西立面与半圆柱廊门厅。',
    credit: 'OfflinedLandmarks3D (Q173882) · CC BY 4.0',
    targetMaxDimension: 18,
    groundOffset: 0.02,
  },
  {
    id: 'notre-dame',
    group: 'world',
    badge: '西方名胜 · 哥特',
    file: 'showcase/notre-dame.glb',
    prefix: 'showcase_notre_dame',
    title: '巴黎圣母院主座教堂（实测版）',
    blurb: '哥特式双钟塔西立面、飞扶壁列阵、彩色玫瑰窗、中殿高窗与屋脊塔尖群像。',
    credit: 'OfflinedLandmarks3D (Q2981) · CC BY 4.0',
    targetMaxDimension: 17,
    groundOffset: 0.02,
  },
  {
    id: 'sagrada-familia',
    group: 'world',
    badge: '西方名胜 · 现代哥特',
    file: 'showcase/sagrada-familia.glb',
    prefix: 'showcase_sagrada_familia',
    title: '巴塞罗那圣家堂（实测版）',
    blurb: '高迪设计的诞生立面与受难立面集群尖塔、双曲面拱顶结构与回廊群楼实测模型。',
    credit: 'OfflinedLandmarks3D (Q48435) · CC BY 4.0',
    targetMaxDimension: 17,
    groundOffset: 0.02,
  },
  {
    id: 'colosseum',
    group: 'world',
    badge: '西方名胜 · 古罗马',
    file: 'showcase/colosseum.glb',
    prefix: 'showcase_colosseum',
    title: '罗马斗兽场（弗拉维圆形剧场）',
    blurb: '四层连续券柱外立面、石灰华残垣剖面、观众席阶梯与地下室迷宫遗址群。',
    credit: 'OfflinedLandmarks3D (Q10285) · CC BY 4.0',
    targetMaxDimension: 19,
    groundOffset: 0.02,
  },
  {
    id: 'taj-mahal',
    group: 'world',
    badge: '亚洲名胜 · 莫卧儿',
    file: 'showcase/taj-mahal.glb',
    prefix: 'showcase_taj_mahal',
    title: '阿格拉泰姬陵建筑群（实测版）',
    blurb: '中央洋葱穹顶主陵、四角宣礼塔、对称红砂岩清真寺与几何十字水渠园林。',
    credit: 'OfflinedLandmarks3D (Q9141) · CC BY 4.0',
    targetMaxDimension: 22,
    groundOffset: 0.02,
  },
] as const;

export const DEFAULT_SHOWCASE_ID: ShowcaseModelId = 'littlest-tokyo';

export function showcaseById(id: string): ShowcaseModel | null {
  return SHOWCASE_MODELS.find((m) => m.id === id) ?? null;
}

export function showcaseByPrefix(prefix: string): ShowcaseModel | null {
  return SHOWCASE_MODELS.find((m) => m.prefix === prefix) ?? null;
}
