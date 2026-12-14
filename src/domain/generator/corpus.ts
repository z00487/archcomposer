/**
 * L3 领域层 · 建筑讲解轻量知识库语料（供本地 BM25 检索 + LLM 提示词增强）
 *
 * **为什么是可审、可测的本地语料，而不是外接向量库**：
 *  1. 本项目覆盖 7 种内置形制与典型东西方古建地标，核心建筑学条目在数十条量级；
 *  2. 词条全部为标准建筑史/构造教材级陈述，人工可读、可审计、可追溯编号（`K-01`…）；
 *  3. 不依赖外部 embedding 服务或 API key，保证检索结果 100% 确定性（可进 `vitest` 离线回归）。
 *
 * 注意：除标注具体形制的条目（如 `styles: ['demohall']`）外，通用条目不写死特定模型的开间或数量。
 */
import { KNOWLEDGE_BASE } from './knowledge.ts';

export interface KnowledgeDoc {
  /** 稳定编号，如 `K-01`，供提示词引用与结果溯源 */
  id: string;
  /** 条目标题 */
  title: string;
  /** 1~3 句标准建筑学事实或讲解组织规范 */
  text: string;
  /** 关联的构件类型（来自受控词表 `ComponentKind`） */
  kinds: string[];
  /** 适用形制前缀（`'any'` 表示通用；否则为具体形制如 `'demohall'` / `'cathedral'`） */
  styles: string[];
}

const HALL_ONLY_NAMES = new Set(['整体', '屋顶', '山墙']);
const CHINESE_TIMBER_NAMES = new Set(['柱础', '斗拱', '柱与斗拱的关系', '梁', '檩条', '椽', '正脊']);

function docFromKnowledgeEntry(
  entry: (typeof KNOWLEDGE_BASE)[number],
  index: number,
): KnowledgeDoc {
  const id = `K-${String(index + 1).padStart(2, '0')}`;
  const styles = HALL_ONLY_NAMES.has(entry.name)
    ? ['demohall']
    : CHINESE_TIMBER_NAMES.has(entry.name)
      ? ['demohall', 'pavilion', 'palace', 'rotunda', 'tower']
      : ['any'];
  return {
    id,
    title: entry.name,
    text: entry.narration,
    kinds: [...entry.kinds],
    styles,
  };
}

const DERIVED_DOCS: KnowledgeDoc[] = KNOWLEDGE_BASE.map(docFromKnowledgeEntry);

const HANDWRITTEN_DOCS: KnowledgeDoc[] = [
  // ── 覆盖词表中尚未进入 KNOWLEDGE_BASE 的全部构件类型 ────────────
  {
    id: 'K-13',
    title: '踏道与台阶',
    text: '踏道与台阶连接地面与高台，引导观者沿中轴线或主入口拾级而上。讲解时宜强调其轴线仪式感与尺度过渡。',
    kinds: ['steps'],
    styles: ['any'],
  },
  {
    id: 'K-14',
    title: '丹陛与御路',
    text: '高等级宫殿台基正中设丹陛石雕与御路踏道，划分礼仪序列并增强立面纵深。',
    kinds: ['steps', 'plinth'],
    styles: ['palace'],
  },
  {
    id: 'K-15',
    title: '平座与出挑平台',
    text: '平座是楼阁与高层建筑的腰部挑台，既可承托上层柱网与回廊，也划分出清晰的竖向层段。',
    kinds: ['platform'],
    styles: ['pavilion', 'tower'],
  },
  {
    id: 'K-16',
    title: '广场与台面',
    text: '前庭广场与开阔台面决定了建筑群的观演距离与视廊开合，适合作为全局定场或轴线导览的锚点。',
    kinds: ['platform', 'plinth'],
    styles: ['any'],
  },
  {
    id: 'K-17',
    title: '栏杆与望柱',
    text: '栏杆沿台基、平座或阶梯边缘围合，既提供安全防护，又以连续韵律强化水平轮廓。',
    kinds: ['railing'],
    styles: ['any'],
  },
  {
    id: 'K-18',
    title: '门楼与入口门洞',
    text: '主入口大门与门廊是室内外空间转换的界面，在立面上往往通过门楣、券拱或额枋形成视觉焦点。',
    kinds: ['door'],
    styles: ['any'],
  },
  {
    id: 'K-19',
    title: '高窗与格扇采光',
    text: '建筑窗洞承担采光、通风与立面虚实对比，棂格或券窗的节奏往往决定室内光影层次。',
    kinds: ['window'],
    styles: ['any'],
  },
  {
    id: 'K-20',
    title: '哥特玫瑰窗与彩绘花窗',
    text: '玫瑰花窗多位于西立面主入口上方或耳堂山墙，以放射状石棂支撑彩色玻璃，是哥特教堂最具辨识度的光学构图中心。',
    kinds: ['window'],
    styles: ['cathedral'],
  },
  {
    id: 'K-21',
    title: '垂脊与戗脊',
    text: '垂脊沿屋面坡向自正脊向下延伸，歇山与庑殿建筑转角处另设戗脊与角脊，固定瓦件并勾勒屋顶轮廓线。',
    kinds: ['hipridge', 'ridge'],
    styles: ['pavilion', 'palace', 'rotunda', 'tower'],
  },
  {
    id: 'K-22',
    title: '翼角与飞檐起翘',
    text: '翼角是屋檐转角处由角梁挑出、檐椽渐次抬升形成的反宇起翘造型，兼具雨水远排与轻盈动势。',
    kinds: ['upturn'],
    styles: ['pavilion', 'palace', 'rotunda', 'tower'],
  },
  {
    id: 'K-23',
    title: '宝顶与攒尖收束',
    text: '宝顶置于攒尖顶或塔顶最高处，压实各坡屋脊交汇节点并完成天际线收束。',
    kinds: ['finial'],
    styles: ['rotunda', 'tower', 'pavilion'],
  },
  {
    id: 'K-24',
    title: '哥特尖塔与宣礼塔',
    text: '高耸主塔或尖塔将视觉重心引向高空，既是结构竖向延伸，也是城市天际线中的地标标志。',
    kinds: ['finial'],
    styles: ['cathedral'],
  },
  {
    id: 'K-25',
    title: '飞扶壁与侧向支撑件',
    text: '飞扶壁以跨空石拱桥将高墙与肋架拱顶的侧推力导至外侧墩柱，从而解放承重墙面以开设大面积花窗。',
    kinds: ['bracket', 'gable'],
    styles: ['cathedral'],
  },
  {
    id: 'K-26',
    title: '一般支撑与附属构配件',
    text: '支撑件与辅助构配件承担局部荷载过渡或边界收口，通常适合结合主体结构一起作为上下文参照展示。',
    kinds: ['bracket', 'unknown'],
    styles: ['any'],
  },

  // ── 专项建筑构造知识 ────────────────────────────────────────────
  {
    id: 'K-27',
    title: '重檐歇山屋顶与举折',
    text: '重檐歇山顶兼具上下两圈檐口与山花面，屋面轮廓通过逐架抬升的举折做法形成上陡下缓的曲线，兼顾采光与排水。',
    kinds: ['roof', 'ridge', 'hipridge'],
    styles: ['pavilion'],
  },
  {
    id: 'K-28',
    title: '重檐庑殿顶',
    text: '庑殿顶四面斜坡、五条屋脊交汇，重檐做法更显庄重尊贵，为中国古代最高等级殿堂屋顶形制。',
    kinds: ['roof', 'ridge', 'hipridge'],
    styles: ['palace'],
  },
  {
    id: 'K-29',
    title: '三重攒尖顶与圆形柱网',
    text: '圆形攒尖建筑以同心圆台基与内外圈柱列支撑逐层收分的锥形屋面，顶部交汇于宝顶，空间向心性强。',
    kinds: ['roof', 'column', 'finial'],
    styles: ['rotunda'],
  },
  {
    id: 'K-30',
    title: '古典穹顶与顶部天窗',
    text: '古典集中式穹顶由厚重圆形鼓座墙体承托，半球穹顶自下而上逐级减薄，顶部开圆洞天窗引入垂直自然光。',
    kinds: ['roof', 'gable', 'window'],
    styles: ['pantheon'],
  },
  {
    id: 'K-31',
    title: '科林斯柱廊与三角山花门廊',
    text: '西方古典门廊由等距排布的立柱、水平檐部与三角形山花组成，形成正面仪式立面与过渡灰空间。',
    kinds: ['column', 'beam', 'gable'],
    styles: ['pantheon'],
  },
  {
    id: 'K-32',
    title: '中国木构建筑传力顺序',
    text: '传统木构遵循屋面荷载经椽、檩、梁架、斗拱传至立柱、柱础与台基的层级路径，逐层放大承压面积并增强抗震耗能。',
    kinds: ['roof', 'rafter', 'purlin', 'beam', 'dougong', 'column', 'columnbase', 'plinth'],
    styles: ['demohall', 'pavilion', 'palace', 'rotunda', 'tower'],
  },
  {
    id: 'K-33',
    title: '西方石构拱券与推力平衡',
    text: '石构穹顶与尖券拱顶产生向外的水平侧推力，需要依靠厚实鼓座、壁柱或外部飞扶壁将推力导向下部基础。',
    kinds: ['roof', 'gable', 'column', 'bracket'],
    styles: ['pantheon', 'cathedral'],
  },

  // ── 7 个内置形制的总体概览条目 ──────────────────────────────────
  {
    id: 'K-34',
    title: '形制概览：单层悬山厅堂',
    text: '单层悬山厅堂体量简明、构件齐备，适合以「台基—柱础—立柱—斗拱—梁檩椽—悬山屋面」为主线讲解木构基本语法。',
    kinds: ['plinth', 'column', 'dougong', 'roof'],
    styles: ['demohall'],
  },
  {
    id: 'K-35',
    title: '形制概览：重檐歇山楼阁',
    text: '重檐歇山楼阁具有上下两重屋檐、平座栏杆与翼角起翘，适合重点对比上下檐关系、垂脊曲线与内部梁架遮挡穿透。',
    kinds: ['platform', 'railing', 'roof', 'upturn'],
    styles: ['pavilion'],
  },
  {
    id: 'K-36',
    title: '形制概览：重檐庑殿大殿',
    text: '大殿形制以多层台基、丹陛御路、廊柱队列与重檐庑殿屋顶体现礼制轴线，叙事可沿前庭踏道逐级推进至殿顶。',
    kinds: ['plinth', 'steps', 'column', 'roof'],
    styles: ['palace'],
  },
  {
    id: 'K-37',
    title: '形制概览：三重檐攒尖圆殿',
    text: '圆形祭坛与三重攒尖圆殿强调向心对称与多层蓝瓦轮廓，适合先用 360 度环绕展示圆坛比例，再拆解柱廊与宝顶。',
    kinds: ['plinth', 'column', 'roof', 'finial'],
    styles: ['rotunda'],
  },
  {
    id: 'K-38',
    title: '形制概览：多层飞檐名楼',
    text: '多层飞檐名楼竖向层叠显著，各层平座、栏杆与飞檐翼角逐层收分，讲解宜由底座自下而上攀升至塔刹。',
    kinds: ['plinth', 'platform', 'upturn', 'finial'],
    styles: ['tower'],
  },
  {
    id: 'K-39',
    title: '形制概览：古典穹顶神殿',
    text: '古典穹顶神殿由前方柱廊门厅与后方巨型圆形穹顶大厅组合而成，对比柱廊秩序与穹顶跨度是核心看点。',
    kinds: ['column', 'door', 'gable', 'roof'],
    styles: ['pantheon'],
  },
  {
    id: 'K-40',
    title: '形制概览：哥特双塔主座教堂',
    text: '哥特主座教堂以双塔西立面、尖券门洞、玫瑰花窗、外侧飞扶壁与交叉尖塔构成，突出竖向升腾感与结构骨架外露。',
    kinds: ['door', 'window', 'finial', 'bracket'],
    styles: ['cathedral'],
  },

  // ── 叙事组织与导演编排规范 ──────────────────────────────────────
  {
    id: 'K-41',
    title: '叙事原则：先观其形，再拆其构',
    text: '建筑视觉讲解宜先给出 SHOW_OVERVIEW 全局概览建立空间坐标系，再逐一聚焦结构关键节点，避免一开始就迷失在局部细节中。',
    kinds: [],
    styles: ['any'],
  },
  {
    id: 'K-42',
    title: '关系揭示原则：成对呈现承托与衔接',
    text: '当讲解构件之间的力学传力或空间搭接关系时，应选用 REVEAL_RELATION 并同时绑定两个不同构件，使二者同框且保持可辨间距。',
    kinds: [],
    styles: ['any'],
  },
  {
    id: 'K-43',
    title: '遮挡处理原则：内部构造用去遮挡透视',
    text: '面对被屋面、外墙或廊柱遮挡的室内及深层构件，应选用 REDUCE_OCCLUSION，令挡路构件半透明化或以透视方式保留参照关系。',
    kinds: [],
    styles: ['any'],
  },
  {
    id: 'K-44',
    title: '镜头转场与收束回顾规范',
    text: '相邻结构或进出全局概览适合使用 smooth 平滑运镜过渡，大跨度部位切换使用 cut；多步讲解结尾应补一步「整体回顾」完成闭环。',
    kinds: [],
    styles: ['any'],
  },
];

export const CORPUS: readonly KnowledgeDoc[] = [...DERIVED_DOCS, ...HANDWRITTEN_DOCS];

export const CORPUS_BY_ID: ReadonlyMap<string, KnowledgeDoc> = new Map(
  CORPUS.map((doc) => [doc.id, doc]),
);
