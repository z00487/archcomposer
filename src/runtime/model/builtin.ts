/**
 * L2 运行时 · 内置形制清单
 *
 * **这个文件存在的唯一理由：让「有哪些内置模型」只有一处定义。**
 *
 * 楼阁（规范 §8.6）接进来之后，同一份清单至少有三个地方要用：主程序的加载函数、
 * 模型面板的切换按钮、以及测试。三处各写一遍，就会出现「面板上显示两个形制、
 * 但代码只认一个」「测试里钉住的路径与运行时 fetch 的不是同一个」这类错位——
 * 而错位的表现是「点了没反应」，排查起来要跨三个文件比对字符串。
 *
 * 因此清单在这里，**它是一张表而不是一组常量**：加第三个形制（如重檐庑殿）
 * 时只改这张表，其余三处自动跟上。
 *
 * ── 为什么是 L2 而不是 L5 ─────────────────────────────────────────
 *
 * 表里有 `file`（资产路径）与 `prefix`（模型前缀），两者都是**运行时事实**，
 * 不是界面文案。放 L5 会让「界面层定义了模型的加载路径」这件事成真——而加载
 * 路径一旦由界面决定，「同一份分镜换个界面就打不开」就会变成可能。
 * L2 只依赖 L1，且主程序（L4）读它、界面（L5）也读它，方向是顺的。
 */

/** 内置形制的标识。 */
export type BuiltinModelId =
  | 'palace'
  | 'rotunda'
  | 'tower'
  | 'pantheon'
  | 'cathedral'
  | 'demohall'
  | 'pavilion';

export type BuiltinModelGroup = 'eastern' | 'western' | 'study';

export interface BuiltinModel {
  id: BuiltinModelId;
  /** 面板分组（东方古建地标 / 西方经典地标 / 教学基础形制） */
  group: BuiltinModelGroup;
  /** 卡片右侧简短标签 */
  badge: string;
  /** 资产路径（相对 `BASE_URL`），fetch 的就是它 */
  file: string;
  /** 几何文件里的 `prefix`，也是构件 ID 的前缀 */
  prefix: string;
  /** 面板上的按钮文字 */
  buttonLabel: string;
  /** 面板上的一句话说明（说清「这个形制是什么、有什么可讲的」） */
  blurb: string;
  /**
   * 一句话的形制归属，写进加载后的模型标签里。
   *
   * **必须写清「这是简化示意形制」**（规范 §8.3 的声明）：标签会出现在顶栏与
   * 后续的分镜文件里，是作者与答辩评委都会读到的一行，不能只剩下好听的形制名。
   */
  formName: string;
}

export const BUILTIN_MODELS: readonly BuiltinModel[] = [
  {
    id: 'palace',
    group: 'eastern',
    badge: '东方 · 宫殿',
    file: 'models/palace.geometry.json',
    prefix: 'palace',
    buttonLabel: '重檐庑殿大殿（太和殿式）',
    blurb: '三层汉白玉须弥座、丹陛御路、七开间朱红廊柱、立体斗拱与黄琉璃重檐庑殿顶。',
    formName: '简化示意形制 · 重檐庑殿大殿',
  },
  {
    id: 'rotunda',
    group: 'eastern',
    badge: '东方 · 祭坛',
    file: 'models/rotunda.geometry.json',
    prefix: 'rotunda',
    buttonLabel: '三重檐攒尖圆殿（祈年殿式）',
    blurb: '三层白石圆形祭坛、四向石阶、朱红十二柱廊与深蓝琉璃三重攒尖飞檐鎏金宝顶。',
    formName: '简化示意形制 · 三重檐攒尖圆殿',
  },
  {
    id: 'tower',
    group: 'eastern',
    badge: '东方 · 名楼',
    file: 'models/tower.geometry.json',
    prefix: 'tower',
    buttonLabel: '多层飞檐名楼（黄鹤楼式）',
    blurb: '高台城座、三层八角递进挑台平座、环楼汉白玉栏杆与夸张反宇飞檐塔刹。',
    formName: '简化示意形制 · 多层飞檐名楼',
  },
  {
    id: 'pantheon',
    group: 'western',
    badge: '西方 · 古典',
    file: 'models/pantheon.geometry.json',
    prefix: 'pantheon',
    buttonLabel: '古典穹顶神殿（万神殿式）',
    blurb: '八柱科林斯柱廊、三角山花与青铜大门、巨型鼓座墙体、阶梯半球穹顶及顶部天窗。',
    formName: '简化示意形制 · 古典穹顶神殿',
  },
  {
    id: 'cathedral',
    group: 'western',
    badge: '西方 · 哥特',
    file: 'models/cathedral.geometry.json',
    prefix: 'cathedral',
    buttonLabel: '双塔玫瑰窗主座教堂（哥特式）',
    blurb: '对称双钟楼、三重尖券拱门、彩绘玫瑰花窗、外侧飞扶壁与高耸交叉尖塔。',
    formName: '简化示意形制 · 哥特双塔主座教堂',
  },
  {
    id: 'demohall',
    group: 'study',
    badge: '基础 · 悬山',
    file: 'models/demohall.geometry.json',
    prefix: 'demohall',
    buttonLabel: '简化厅堂（悬山）',
    blurb: '单层悬山顶，10 个构件类型全都有：台基、斗拱、柱、梁、檩、椽、正脊、山墙。',
    formName: '简化示意形制 · 单层悬山厅堂',
  },
  {
    id: 'pavilion',
    group: 'study',
    badge: '基础 · 歇山',
    file: 'models/pavilion.geometry.json',
    prefix: 'pavilion',
    buttonLabel: '重檐歇山楼阁',
    blurb: '两层屋檐，18 个构件类型。多了举折（屋面越靠脊越陡）与翼角起翘这两个讲点。',
    formName: '简化示意形制 · 重檐歇山楼阁',
  },
] as const;

/** 按 id 取一个内置形制。**找不到时返回 null 而不是抛错**——调用方多半是从界面拿到的 id。 */
export function builtinById(id: string): BuiltinModel | null {
  return BUILTIN_MODELS.find((m) => m.id === id) ?? null;
}

/** 默认形制。程序启动时载入的就是它。 */
export const DEFAULT_BUILTIN_ID: BuiltinModelId = 'palace';

/** 按 prefix 反查形制（加载完成后要回填「当前是哪一个」）。 */
export function builtinByPrefix(prefix: string): BuiltinModel | null {
  return BUILTIN_MODELS.find((m) => m.prefix === prefix) ?? null;
}

/**
 * 装配一个模型：**先把「当前是哪个形制」写下去，再调装配**，并把装配的返回值原样传出。
 *
 * ★ **顺序不能反，而且反了很难看出来。** 装配（`adopt`）内部会刷新整个界面，
 *   界面那一刻读的就是这个「当前形制」的记录。若先装配再写，界面读到的还是
 *   **上一次**的结果——表现是「切到楼阁之后，高亮的仍是厅堂按钮」：模型换对了、
 *   构件数也对，只有那个高亮慢了一拍。
 *
 *   这个缺陷是**浏览器实测抓出来的**：`npm run verify` 的 430 项测试一条都不碰
 *   真实的渲染与刷新顺序，因此全都放它过去了。把它提成一个具名函数，是为了让
 *   「先写后装配」这件事有名字、能被单测钉住（见 `builtin-models.test.ts`），
 *   而不是散在 `main.ts` 的两行语句里靠人记住。
 *
 * `prefix` 允许是任意字符串（含空串）：认不出来时按「不是任何内置形制」处理——
 * 外部模型的导入正好走这条路，不需要为它开一条分支。
 */
export function commitBuiltinLoad<T>(
  prefix: string,
  adopt: () => T,
  setCurrent: (id: BuiltinModelId | null) => void,
): T {
  setCurrent(builtinByPrefix(prefix)?.id ?? null);
  return adopt();
}
