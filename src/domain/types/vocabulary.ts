/**
 * 受控词表（词表真源）
 *
 * 依据：《命名与语义标注规范》§5。本文档与代码必须逐项一致。
 *
 * 两条使用约定（规范 §5.3）：
 *  - 解析外部模型时**宽容**：表外词归为 unknown 并记警告，不阻断加载；
 *  - 生成模型时**严格**：表外词直接报错，说明代码与规范已偏离。
 *
 * ⚠️ 2026-12 扩充：为「重檐歇山楼阁」形制补入 8 个类型词与 1 组定位词
 *    （规范 §5.1 / §5.2.5 / §8.6）。**新词只增不改**——原有 11 个类型词与
 *    全部既有定位词的行为一字未动，因此 `demohall` 的解析结果保持逐位不变。
 */

// ── §5.1 构件类型词表 ─────────────────────────────────────────────
export const ComponentKind = {
  Unknown: 'unknown',
  Plinth: 'plinth',
  Steps: 'steps',
  Platform: 'platform',
  Railing: 'railing',
  Column: 'column',
  ColumnBase: 'columnbase',
  Dougong: 'dougong',
  Beam: 'beam',
  Purlin: 'purlin',
  Rafter: 'rafter',
  Door: 'door',
  Window: 'window',
  Ridge: 'ridge',
  HipRidge: 'hipridge',
  Upturn: 'upturn',
  Finial: 'finial',
  Roof: 'roof',
  Gable: 'gable',
  Bracket: 'bracket',
} as const;
export type ComponentKind = (typeof ComponentKind)[keyof typeof ComponentKind];

/** 类型词 → 中文名（用于生成 label） */
export const KIND_LABELS: Record<ComponentKind, string> = {
  unknown: '未知构件',
  plinth: '台基',
  steps: '踏道',
  platform: '平座',
  railing: '栏杆',
  column: '柱',
  columnbase: '柱础',
  dougong: '斗拱',
  beam: '梁',
  purlin: '檩',
  rafter: '椽',
  door: '门',
  window: '窗',
  ridge: '正脊',
  hipridge: '垂脊',
  upturn: '翼角',
  finial: '宝顶',
  roof: '屋面',
  gable: '山墙',
  bracket: '支撑件',
};

/**
 * 可作为 FR-16 替换目标的类型（unknown 与 bracket 被排除，规范 §5.1 / §5.3）。
 *
 * **单件构件不进这张表**：`plinth` / `ridge` / `platform` / `finial` 在模型里各只有
 * 一件，没有「同类」可换，列进来只会给候选排序制造空列表。判据是「在形制里存在
 * 多个同类实例」，不是「是不是重要构件」——台基与正脊当然重要，但它们不可替换。
 */
export const REPLACEABLE_KINDS: ReadonlySet<ComponentKind> = new Set([
  ComponentKind.Steps,
  ComponentKind.Railing,
  ComponentKind.Column,
  ComponentKind.ColumnBase,
  ComponentKind.Dougong,
  ComponentKind.Beam,
  ComponentKind.Purlin,
  ComponentKind.Rafter,
  ComponentKind.Door,
  ComponentKind.Window,
  ComponentKind.HipRidge,
  ComponentKind.Upturn,
  ComponentKind.Roof,
  ComponentKind.Gable,
]);

// ── §5.2.1 侧向定位 ──────────────────────────────────────────────
export const SIDE = { East: 'e', West: 'w', Center: 'c' } as const;
export type Side = (typeof SIDE)[keyof typeof SIDE];
export const SIDE_LABELS: Record<Side, string> = { e: '东侧', w: '西侧', c: '中央' };

// ── §5.2.2 檐面定位 ──────────────────────────────────────────────
export const EAVE = { Front: 'front', Back: 'back', Mid: 'mid' } as const;
export type Eave = (typeof EAVE)[keyof typeof EAVE];
export const EAVE_LABELS: Record<Eave, string> = {
  front: '前檐',
  back: '后檐',
  mid: '中间跨',
};

// ── §5.2.3 转角 ─────────────────────────────────────────────────
/** 注意：首个字母表示檐面（n = 后檐 / s = 前檐），末字母表示侧向（e = 东 / w = 西）。
 *  故 'ne' 是「后檐东转角」。规范 §5.2.3 专门写明了这条反直觉之处。 */
export const CORNER = { SE: 'se', SW: 'sw', NE: 'ne', NW: 'nw' } as const;
export type Corner = (typeof CORNER)[keyof typeof CORNER];
export const CORNER_LABELS: Record<Corner, string> = {
  se: '前檐东转角',
  sw: '前檐西转角',
  ne: '后檐东转角',
  nw: '后檐西转角',
};

// ── §5.2.4 檩的层序号 ────────────────────────────────────────────
export const PURLIN_LAYERS = [1, 2, 3] as const;
export type PurlinLayer = (typeof PURLIN_LAYERS)[number];
export const PURLIN_LAYER_LABELS: Record<PurlinLayer, string> = {
  1: '檐檩',
  2: '金檩',
  3: '脊檩',
};

// ── §5.2.5 檐层定位（重檐专用）───────────────────────────────────
/**
 * 重檐建筑（楼阁、重檐殿宇）有两圈屋檐，同一类型的构件在两圈上各有一套。
 * 没有这个定位词，`column_e__01` 就会同时指一层柱与二层柱——**同名冲突**，
 * 而重复构件名是规范 §7.4 的阻断项。
 *
 * 只用 `lower` / `upper` 两个词，不用 `1` / `2`：数字定位词已被檩的层号占用，
 * 再拿来表示檐层会让 `purlin_c_front_2` 有两种读法（第二层檐？第二层檩？）。
 */
export const TIER = { Lower: 'lower', Upper: 'upper' } as const;
export type Tier = (typeof TIER)[keyof typeof TIER];
export const TIER_LABELS: Record<Tier, string> = { lower: '下檐', upper: '上檐' };

const TIER_WORDS = Object.values(TIER);

// ── §5.2.6 栏杆构件定位（栏杆专用）───────────────────────────────
/**
 * 一段栏杆下的构件位置。**只用一个词 `top`（扶手）**，剩下的位置由 `__NN`
 * 序号表达（望柱）。
 *
 * 为什么不给望柱也开一个词（如 `post`）：望柱是**同类多件**，它的区分方式是序号
 * （§3.1 硬性规定 4），而不是位置词。扶手在一段里只有一根，用位置词把它与望柱
 * 分开即可。多开一个 `post` 会让「同一段里的第一根望柱」既可以用词也可以用序号，
 * 两种写法都对——而一个位置有两种合法名字，正是 §7.4 唯一性校验最难办的情形。
 */
export const RAILING_TOP = 'top';
/** `top`（扶手）的中文名。放在这里而不是 naming.ts：词的写法与它的读法必须成对定义。 */
export const RAILING_TOP_LABEL = '扶手';

/**
 * 栏杆间号的中文读法：`1` → 「第 1 间」。
 *
 * **必须与檩层号分开**：`1`/`2`/`3` 在檩名里是檐檩/金檩/脊檩，在栏杆名里却是「第几间」。
 * 同一个数字在两个类型下含义不同，所以读法只能按 `kind` 分派——`buildLabel()` 里
 * 那一处 `kind === Purlin` 的判断就是为此。少了它，`railing_c_front_1_top`
 * 会读成「中央前檐檐檩top栏杆」，而那是两个错误叠在一起（层号错 + `top` 没读出来）。
 */
export function railingBayLabel(word: string): string {
  return `第${word}间`;
}

// ── 按类型允许的定位词集合（§4.12 速查表的机器可读形式） ─────────
/**
 * 每种类型允许出现在名字中的定位词。解析器据此逐段校验。
 *
 * 顺序无关（是一个集合）；但**写入名字时的顺序必须遵循 §5.2 的固定次序**：
 * 侧向 → 檐面 → 檐层 → 层号。
 */
export const ALLOWED_LOCATORS: Record<ComponentKind, ReadonlySet<string>> = {
  unknown: new Set(),
  plinth: new Set(),
  steps: new Set([EAVE.Front, EAVE.Back]),
  platform: new Set(),
  /**
   * 栏杆：`railing_<侧向>_<檐面>_<间号>`。
   *
   * 这一组**数字定位词是必需的**：一段栏杆由「一根扶手 + 两根望柱」组成，
   * 三者都得挂在这一段之下。若靠 `__NN` 序号区分，扶手与望柱就会争用同一个序号
   * （`railing_c_front__01` 既指扶手又指望柱），而「两段栏杆的扶手同名」更是
   * §7.4 的重复名阻断项。间号作为定位词（`_1` / `_2`）把「第几间」与「段内的
   * 第几根」分开——与檩的层号是同一个思路。
   */
  railing: new Set([
    ...Object.values(SIDE),
    ...Object.values(EAVE),
    ...[1, 2, 3, 4, 5, 6, 7, 8].map(String),
    RAILING_TOP,
  ]),
  column: new Set([...Object.values(SIDE), ...TIER_WORDS]),
  columnbase: new Set([...Object.values(SIDE), ...TIER_WORDS]),
  dougong: new Set([
    ...Object.values(SIDE),
    ...Object.values(EAVE),
    ...Object.values(CORNER),
    ...TIER_WORDS,
  ]),
  beam: new Set([...Object.values(SIDE), ...TIER_WORDS]),
  purlin: new Set([
    ...Object.values(SIDE),
    ...Object.values(EAVE),
    ...PURLIN_LAYERS.map(String),
    ...TIER_WORDS,
  ]),
  rafter: new Set([...Object.values(SIDE), ...Object.values(EAVE), ...TIER_WORDS]),
  door: new Set([...Object.values(SIDE), ...Object.values(EAVE), ...TIER_WORDS]),
  window: new Set([...Object.values(SIDE), ...Object.values(EAVE), ...TIER_WORDS]),
  /**
   * 正脊：单檐建筑用光杆 `ridge`（厅堂如此）；重檐建筑必须说明是哪一圈屋檐的，
   * 用 `ridge_upper` / `ridge_lower`。**两圈的檐层词是必需的而不是可选的**——
   * 否则重檐建筑里「正脊」这一个名字会同时指上檐与下檐两条脊，撞上 §7.4 的
   * 重复名阻断项。
   */
  ridge: new Set(TIER_WORDS),
  hipridge: new Set([...Object.values(CORNER), ...TIER_WORDS]),
  upturn: new Set([...Object.values(CORNER), ...TIER_WORDS]),
  finial: new Set(),
  roof: new Set([
    ...Object.values(SIDE),
    ...Object.values(EAVE),
    ...Object.values(CORNER),
    ...TIER_WORDS,
  ]),
  gable: new Set([SIDE.East, SIDE.West, ...TIER_WORDS]),
  bracket: new Set(),
};

/** 类型词集合（含 unknown，用于判定名字首段是否合法） */
export const KNOWN_KINDS: ReadonlySet<string> = new Set(Object.values(ComponentKind));
