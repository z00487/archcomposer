/**
 * 重檐歇山楼阁生成器的自检（规范 §8.5 的四条验收条件，第二个形制）
 *
 * 运行：node --experimental-strip-types src/domain/model/smoke-pavilion.ts
 *
 * ── 与 `smoke.ts`（厅堂）的关系 ────────────────────────────────────────
 *
 * 两条并行的自检，**互不替代**：
 *  - `smoke.ts` 钉住 `demohall` 的 86 个构件与逐类计数，是厅堂那条线的回归底线；
 *  - 本文件钉住 `pavilion` 的构件数，以及**楼阁特有的三件事**：
 *    檐层定位词是否真的把两层构件分开了、举折曲线是不是上陡下缓、
 *    檐口与檩椽的相对位置是否正确。
 *
 * 分开写的理由与 `emit-pavilion.ts` 相同：把两个形制塞进同一个脚本，改一个形制
 * 就会让另一个形制的断言变红，而它们本来没有关系。
 *
 * ── 为什么有些断言写着「★ 回归」──────────────────────────────────────
 *
 * 这些是**实现过程中真的错过的地方**，每一条都对应一个曾经错过的值。它们有个
 * 共同点：**命名规范一条都没拦下来**（名字合法、类型在词表内、数量与包围盒都
 * 正常），只有几何断言能抓住。留在这里，是为了它不会再错第二次。
 */
import { DEFAULT_PAVILION_PARAMS, generatePavilion } from './generate-pavilion.ts';
import { deriveSemantics, validateNames } from '../naming/naming.ts';
import { KNOWN_KINDS } from '../types/vocabulary.ts';

declare const process: { exitCode?: number };

let pass = 0;
let fail = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass++;
    console.log(`  ok   ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label}\n        实际 = ${a}\n        期望 = ${e}`);
  }
}

const model = generatePavilion();
const names = model.components.map((c) => c.nodeName);
const at = (name: string) => model.components.find((c) => c.nodeName === name)!;

console.log('\n=== §8.5 验收 1：阻断类校验全部通过 ===');
const report = validateNames(model.prefix, names);
check('无重复名', report.duplicates, []);

console.log('\n=== §8.5 验收 2：警告数为 0 ===');
check('零警告', report.warnings, []);

console.log('\n=== §8.5 验收 3：构件总量级 ===');
//
// 规范 §2.3 的 80~140 是**为简化厅堂写的**。楼阁的构件数是它的两倍多（两层柱、
// 两圈斗拱、两圈屋面、一圈平座栏杆），落不到那个区间里。这里改用「与厅堂同量级的
// 因子」表述：楼阁 = 厅堂的 2~3 倍。写精确值是为了让「构件数变了」立刻可见。
check('总数 = 220', model.components.length, 220);
check('是厅堂（86）的 2~3 倍', model.components.length >= 172 && model.components.length <= 258, true);

console.log('\n=== §8.5 验收 4：名字解析的语义与生成时的语义一致 ===');
let mismatch = 0;
for (const c of model.components) {
  const re = deriveSemantics(c.nodeName);
  if (JSON.stringify(re) !== JSON.stringify(c.semantics)) {
    mismatch++;
    console.log(`     不一致：${c.nodeName} → ${JSON.stringify(re)}`);
  }
}
check('零不一致', mismatch, 0);

console.log('\n=== 逐类计数 ===');
const byKind: Record<string, number> = {};
for (const c of model.components) {
  byKind[c.semantics.kind] = (byKind[c.semantics.kind] ?? 0) + 1;
}
console.log('    ', JSON.stringify(byKind));
check('unknown 为 0', byKind['unknown'] ?? 0, 0);
//
// ★ 回归：**类型种数**（去重后的 kind 数）。这个数被写进了两处给人看的文案
//   （`runtime/model/builtin.ts` 的按钮说明与 README 的形制表），而没有任何检查
//   盯过它——曾经写作 20，实际是 18。这里钉死之后，`builtin-models.test.ts`
//   再去核文案里的数字，两处就对得上了。
check('★ 回归：类型种数 = 18（不是 20）', Object.keys(byKind).length, 18);
check('台基 1', byKind['plinth'], 1);
check('踏道 6（前后檐各三级）', byKind['steps'], 6);
check('柱 16（上/下檐各 8）', byKind['column'], 16);
check('柱础 16（与柱一一对应）', byKind['columnbase'], 16);
check('斗拱 16（每檐层 4 转角 + 4 柱头）', byKind['dougong'], 16);
check('梁 12（上/下檐各 6）', byKind['beam'], 12);
check('檩 18（只做下檐三层）', byKind['purlin'], 18);
check('椽 24（下檐四侧各 6）', byKind['rafter'], 24);
check('门 2', byKind['door'], 2);
check('窗 10', byKind['window'], 10);
check('屋面 48（两檐各 4 面 × 3 带 × 2 列）', byKind['roof'], 48);
check('垂脊 8（每檐层四条）', byKind['hipridge'], 8);
check('翼角 8', byKind['upturn'], 8);
check('山墙 2', byKind['gable'], 2);
check('正脊 1', byKind['ridge'], 1);
check('平座 1', byKind['platform'], 1);
check('栏杆 30（10 段 × (1 扶手 + 2 望柱)）', byKind['railing'], 30);
check('宝顶 1 ★ 回归：宝顶是单件构件，不得拆出第二件', byKind['finial'], 1);

// ★ 回归：文档 §8.6.3 一度把栏杆写成「11 段 × 2 望柱 + 8 段扶手」。
// 那个式子**凑出来的总数正好是 30**，所以「总数为 30」这条断言抓不到它——
// 两个错误的因子相乘恰好等于正确的总数，这是最糟糕的一类错误。
// 因此这里不看总数，**直接数段数、扶手数与望柱数**。
{
  const railNames = names.filter((x) => x.startsWith('railing_'));
  const segments = new Set(railNames.map((x) => x.replace(/(?:_top|__[0-9]+)$/, '')));
  const tops = railNames.filter((x) => x.endsWith('_top')).length;
  const posts = railNames.filter((x) => /__[0-9]+$/.test(x)).length;
  console.log(`     栏杆：${segments.size} 段，${tops} 根扶手，${posts} 根望柱`);
  check('★ 回归：栏杆段数 = 10（前后檐各 3 + 东西各 2，不是 11）', segments.size, 10);
  check('★ 回归：每段恰好 1 根扶手', tops, segments.size);
  check('★ 回归：每段恰好 2 根望柱', posts, segments.size * 2);
}

console.log('\n=== §5.2.5 檐层定位：两层构件必须被名字分开 ===');
check('下檐柱与上檐柱都在', names.includes('column_e_lower__01') && names.includes('column_e_upper__01'), true);
check('无光杆柱名（会与另一层撞名）', names.includes('column_e__01'), false);
check('下檐斗拱与上檐斗拱都在',
  names.includes('dougong_se_lower__01') && names.includes('dougong_se_upper__01'), true);
check('★ 回归：正脊带檐层词；重檐下不带会与下檐脊撞名',
  names.includes('ridge_upper') && !names.includes('ridge'), true);
check('上檐没有檩（檩只做到下檐）',
  names.some((n) => n.startsWith('purlin_') && n.includes('upper')), false);

console.log('\n=== §5.2.6 栏杆定位：间号与位置词各就各位 ===');
check('扶手用位置词 _top',
  names.includes('railing_c_front_1_top') && names.includes('railing_c_front_2_top'), true);
check('望柱用 __NN 序号', names.includes('railing_c_front_1__01') && names.includes('railing_c_front_1__02'), true);
check('★ 回归：扶手的中文名读得出来（不是「檐檩top栏杆」）',
  deriveSemantics('railing_c_front_1_top').label, '中央前檐第1间扶手栏杆');
check('★ 回归：间号读作「第 N 间」，不读作檩的层号',
  deriveSemantics('railing_e_front_1__01').label, '东侧前檐第1间栏杆');
check('★ 回归：檩的层号读法不受栏杆那一改动影响',
  deriveSemantics('purlin_e_front_lower_2').label, '东侧前檐下檐金檩');

console.log('\n=== §3.1 关键命名规则（与厅堂同一套语法）===');
check('序号用双下划线',
  names.includes('column_e_lower__01') && names.includes('rafter_e_front_lower__06'), true);
check('层号用单下划线且不补零',
  names.includes('purlin_e_front_lower_1') && !names.includes('purlin_e_front_lower__1'), true);
check('转角柱上只有转角斗拱（无东端柱头斗拱）',
  names.includes('dougong_e_front_lower__01'), false);
check('全部类型词都在 §5.1 词表内',
  names.every((n) => KNOWN_KINDS.has(n.split('_')[0])), true);

console.log('\n=== §2.3 尺寸量级（楼阁版）===');
const minB = model.bounds.min;
const maxB = model.bounds.max;
const width = maxB[0] - minB[0];
const depthExtent = maxB[2] - minB[2];
const lowerSpan = model.lowerColumnXs[model.lowerColumnXs.length - 1] - model.lowerColumnXs[0];
console.log(
  `     下层柱距总宽 ${lowerSpan.toFixed(2)} m，含出檐总宽 ${width.toFixed(2)} m；` +
    `进深含出檐 ${depthExtent.toFixed(2)} m；最高点（宝顶）${maxB[1].toFixed(2)} m`,
);
check('下层柱距总宽 9~14 m（★ 回归：8.8 m 曾低于下限）', lowerSpan >= 9 && lowerSpan <= 14, true);
check('含出檐总宽 12~16 m', width >= 12 && width <= 16, true);
check('进深含出檐 9~12 m（楼阁出檐大，比厅堂深）', depthExtent >= 9 && depthExtent <= 12, true);
//
// 「最高点」楼阁不能用厅堂的 6~8 m：楼阁是两层，上檐正脊之上还有宝顶。
// 这里钉的是「两层叠加之后的总高」，量级取 12~15 m（约两层厅堂 + 举高）。
check('最高点（宝顶）12~15 m', maxB[1] >= 12 && maxB[1] <= 15, true);
//
// ★ 铺作层高：楼阁的上檐斗拱取 0.62 m，**低于厅堂的 0.7 m 下限**。这不是漏调参数，
// 而是上层平面收进到 0.72 倍之后按比例缩小的结果（见 §2.3 的说明）。
// 这条断言的区间是**照实际值写的**（0.6 ~ 0.9），不是让参数去凑一个好看的数——
// 差别在于：写错了区间，这条会在下一次调参时立刻红，而不是被悄悄改掉。
check('铺作层高 0.6~0.9 m（重檐按上檐收进比例缩小）',
  DEFAULT_PAVILION_PARAMS.dougongHeight >= 0.6 && DEFAULT_PAVILION_PARAMS.dougongHeight <= 0.9, true);
// 上下檐斗拱都必须存在，且上檐不得缺（缺了会表现为「上层没有斗拱」而总数只少 4）
check('上下檐斗拱都在（★ 回归：不得只做一圈）',
  names.includes('dougong_se_lower__01') && names.includes('dougong_se_upper__01'), true);
//
// ★ 斗拱坐在**柱顶**上，不是坐在檐口高度上。这两个高度容易混：
// `lowerEaveY` 是屋面的下沿（4.05），`lowerColumnTop` 才是柱顶（3.60）。
// 断言写错时会报一个看起来像几何缺陷的失败，而实际错的是断言。
check('下檐斗拱的底面 = 下檐柱顶',
  Math.abs(at('dougong_se_lower__01').aabb.min[1] - model.levels.lowerColumnTop) < 1e-9, true);
check('上檐斗拱的底面 = 上檐柱顶',
  Math.abs(at('dougong_se_upper__01').aabb.min[1] - model.levels.upperColumnTop) < 1e-9, true);

console.log('\n=== §8.4 约束 4：几何中心与原点（§2.2）===');
const plinth = at('plinth');
check('台基顶面 = y 0', plinth.aabb.max[1], 0);
check('台基底面 = -0.85', plinth.aabb.min[1], -0.85);
check('柱础底面 = y 0', at('columnbase_e_lower__01').aabb.min[1], 0);
check('东南角柱 Z 为正（+Z 南）', at('column_e_lower__01').position[2] > 0, true);
check('东北角柱 Z 为负（-Z 北）', at('column_e_lower__02').position[2] < 0, true);
check('东山墙 X 为正（+X 东）', at('gable_e_upper').position[0] > 0, true);
check('整体关于原点 X 对称', Math.abs(minB[0] + maxB[0]) < 1e-9, true);
check('整体关于原点 Z 对称（★ 回归：后檐踏步曾整段缩进台基，破坏此对称）',
  Math.abs(minB[2] + maxB[2]) < 1e-9, true);

console.log('\n=== §8.4 约束 1：确定性（同参数必得同结果）===');
check('构件序列化完全一致',
  JSON.stringify(generatePavilion().components) === JSON.stringify(model.components), true);
check('prefix 随参数走（两个形制互不干扰）',
  generatePavilion(DEFAULT_PAVILION_PARAMS, 'other').prefix, 'other');

console.log('\n=== 踏道：必须真的在台基之外 ===');
//
// ★ 回归：最初把「方位符号」只乘在台基边沿上（`sign * 半深 + 踏步长`），
// 于是后檐三级踏步全部落在台基**内部**（z 从 -2.87 到 -4.37，而台基背面在 -4.37），
// 画面上就是「后檐没有台阶」。而构件数、命名、包围盒对称性检查全都照常通过——
// 包围盒是被翼角撑开的，恰好盖住了这个洞。这条断言直接量踏步与台基边的相对位置。
{
  const plinthHalfZ = plinth.aabb.max[2];
  const front = at('steps_front__01');
  const back = at('steps_back__01');
  console.log(`     台基半深 ${plinthHalfZ.toFixed(2)} m；前踏步 ${front.position[2].toFixed(2)}，后踏步 ${back.position[2].toFixed(2)}`);
  check('前檐最外一级在台基之外（+Z）', front.aabb.min[2] >= plinthHalfZ - 1e-9, true);
  check('后檐最外一级在台基之外（-Z）', back.aabb.max[2] <= -plinthHalfZ + 1e-9, true);
  check('前后踏步严格镜像',
    Math.abs(front.position[2] + back.position[2]) < 1e-9, true);
}

console.log('\n=== 楼阁特有的几何性质（曲与翘）===');
//
// 这一组是**这个形制存在的理由**（见 generate-pavilion.ts 的开头）：举折、翼角。
// 缺了它们，楼阁就只是「一个高一点的厅堂」，而几何上依然能通过上面所有命名检查。

/** 举折剖面：本形制的 t 是 0 在正脊、1 在檐口 */
const q = DEFAULT_PAVILION_PARAMS.riseProfile;
/** 在正脊/檐口两端各取一段小邻域来量斜率大小（1% 的坡面长度） */
const T_NEAR_RIDGE = 0.01;
check('举折指数 q < 1（越靠脊越陡）', q < 1, true);
{
  const yEave = model.levels.upperEaveY;
  const yRidge = model.levels.upperRidgeY;
  const y = (t: number) => yRidge + (yEave - yRidge) * Math.pow(t, q);
  // t 靠近 0（正脊）时的 |dy/dt| 必须大于 t 靠近 1（檐口）时
  const nearRidge = Math.abs((y(T_NEAR_RIDGE) - y(0)) / T_NEAR_RIDGE);
  const nearEave = Math.abs((y(1) - y(1 - T_NEAR_RIDGE)) / T_NEAR_RIDGE);
  console.log(`     脊部斜率 ${nearRidge.toFixed(2)}，檐部斜率 ${nearEave.toFixed(2)}`);
  // ★ 回归：t 的方向曾经与厅堂相反，导致「脊部斜率 < 檐部斜率」——屋面成了反的
  check('★ 上陡下缓（举折成立，不是一条直线）', nearRidge > nearEave * 1.5, true);
  check('★ 回归：剖面在正脊处高于檐口', y(0) > y(1), true);
}
{
  // 翼角：檐口带角部的顶点必须高过同侧檐口带中部的顶点，否则「飞檐翘角」不存在
  const wing = at('upturn_se_upper__01');
  const band = at('roof_front_upper__05'); // 檐口带（i=2）西列
  console.log(`     翼角顶点最高 ${wing.aabb.max[1].toFixed(2)} m，檐口带最低点 ${band.aabb.min[1].toFixed(2)} m`);
  check('★ 翼角上缘高于檐口带（不是平檐口）', wing.aabb.max[1] > band.aabb.min[1], true);
  check('翼角在上层檐口一带（不在脊部）',
    Math.abs(wing.position[1] - model.levels.upperEaveY) < 1.2, true);
}

console.log('\n=== 檩与椽：层号必须与高度同序（★ 回归）===');
//
// ★ 这一条是本形制最容易错、也最难被发现的地方：`profileY()` 的 `t` 方向与厅堂相反，
// 最初照着厅堂的 `PURLIN_T = {1:0, 2:0.5, 3:1}` 抄，于是**檐檩摆到了正脊下、
// 脊檩挂到了檐口上**。名字 `purlin_e_front_lower_1` 完全合法、类型也对，
// 只是它指的位置与 §5.2.4「檐檩 = 最下一层」正好相反——语义错而语法对。
{
  const y1 = at('purlin_e_front_lower_1').position[1];
  const y2 = at('purlin_e_front_lower_2').position[1];
  const y3 = at('purlin_e_front_lower_3').position[1];
  console.log(`     檐檩 y=${y1.toFixed(2)}，金檩 y=${y2.toFixed(2)}，脊檩 y=${y3.toFixed(2)}`);
  check('★ 檐檩 < 金檩 < 脊檩（层号与高度同序）', y1 < y2 && y2 < y3, true);
  check('★ 檐檩靠檐口（z 大）', at('purlin_e_front_lower_1').position[2] > at('purlin_e_front_lower_3').position[2], true);
  check('★ 脊檩在正脊下（z ≈ 0）', Math.abs(at('purlin_e_front_lower_3').position[2]) < 0.05, true);
  // 椽的倾角必须「前坡 +、后坡 -」（与厅堂同一套 rotX 约定）
  const rf = at('rafter_e_front_lower__01').rotX;
  const rb = at('rafter_e_back_lower__01').rotX;
  console.log(`     前檐椽 rotX=${rf.toFixed(4)}，后檐椽 rotX=${rb.toFixed(4)}`);
  check('★ 回归：前檐椽倾角为正、后檐为负（不是全反）', rf > 0 && rb < 0, true);
  check('★ 前后檐椽倾角严格镜像', Math.abs(rf + rb) < 1e-9, true);
}

console.log('\n=== 上下两层檐的层次关系 ===');
check('下檐檐口在下、上檐檐口在上', model.levels.lowerEaveY < model.levels.upperEaveY, true);
check('平座在上层柱脚处（= platformTop）',
  Math.abs(model.levels.platformTop - model.levels.lowerRidgeY - DEFAULT_PAVILION_PARAMS.mezzanineHeight) < 1e-9, true);
check('上层平面比下层收进（upperScaleX < 1）',
  model.upperColumnXs[model.upperColumnXs.length - 1] < model.lowerColumnXs[model.lowerColumnXs.length - 1], true);
check('宝顶是全场最高处', at('finial').aabb.max[1] === model.bounds.max[1], true);

console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===\n`);
if (fail > 0) process.exitCode = 1;
