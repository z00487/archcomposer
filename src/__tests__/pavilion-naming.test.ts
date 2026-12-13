/**
 * 第二个形制（重檐歇山楼阁）带来的词表与命名规则（规范 §5.1 / §5.2.5 / §5.2.6 / §8.6）
 *
 * **这个文件守的是「只增不改」这句话。** 给词表加词是有代价的：`vocabulary.ts` 是
 * 厅堂与楼阁**共用**的一份真源，任何一处改动都可能让厅堂的解析结果悄悄变样。
 * 而厅堂那条线的产出（86 个构件）被五个脚本和一批测试写死，真变样了会立刻红——
 * 但那是**症状**，不是病因；病因在词表。
 *
 * 因此这里分两组断言：
 *
 *  - **只增**：楼阁的词进了表（檐层 `lower`/`upper`、栏杆 `top`、8 个类型词）；
 *  - **不改**：厅堂那些名字的解析结果一个字段都没动（kind / part / label 逐一钉死）。
 *
 * 第二组是重点。它不读磁盘、不依赖生成的模型，因此**在词表被改动的那一刻就会红**，
 * 而不用等到 `npm run verify` 的第五步。
 *
 * 为什么不像 `smoke-pavilion.ts` 那样放进冒烟脚本：那 69 项量的是**几何**
 * （举折、翼角、踏步在台基外），要跑生成器、要几百毫秒；这里全是纯函数，
 * 毫秒级。混在一起会让「词表错了」与「几何错了」在输出里长得一样。
 */
import { describe, expect, it } from 'vitest';

import { deriveSemantics, buildLabel, parseNodeName, isSameKind } from '../domain/naming/naming.ts';
import {
  ALLOWED_LOCATORS,
  KNOWN_KINDS,
  RAILING_TOP,
  REPLACEABLE_KINDS,
  ComponentKind,
  type ComponentKind as Kind,
} from '../domain/types/vocabulary.ts';

// ── 「只增」：楼阁的词确实进了表 ──────────────────────────────

describe('§5.1 / §5.2.5 新增的词确实在表内', () => {
  it('8 个类型词都在已知类型里', () => {
    const introduced = ['plinth', 'steps', 'platform', 'railing', 'hipridge', 'upturn', 'finial', 'door', 'window'];
    for (const word of introduced) expect(KNOWN_KINDS.has(word)).toBe(true);
  });

  it('檐层词 lower / upper 对每一类需要它的构件都放行了', () => {
    // 「需要檐层词」的判据是**这个类型在两层上都出现**。少放行一类，那一类构件
    // 就会在两层上撞名；多放行一类，作者就多一个能写但没意义的词。
    const needsTier: Kind[] = [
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
      ComponentKind.Ridge,
    ];
    for (const kind of needsTier) {
      const allowed = ALLOWED_LOCATORS[kind];
      expect(allowed.has('lower'), `${kind} 缺 lower`).toBe(true);
      expect(allowed.has('upper'), `${kind} 缺 upper`).toBe(true);
    }
  });

  it('檐层词**没有**被放给单件构件（台基、平座、宝顶、踏道）', () => {
    // 这些构件在形制里只有一件，没有「哪一层」可言。放行会让
    // `plinth_upper` 变成合法名字，而它指向的东西不存在。
    for (const kind of [ComponentKind.Plinth, ComponentKind.Platform, ComponentKind.Finial]) {
      expect(ALLOWED_LOCATORS[kind].size).toBe(0);
    }
    // 踏道只有前/后，没有檐层
    expect([...ALLOWED_LOCATORS[ComponentKind.Steps]].sort()).toEqual(['back', 'front']);
  });

  it('栏杆的定位词里有 `top` 与间号，且间号与檩的层号用的是同一个数字集合', () => {
    const railing = ALLOWED_LOCATORS[ComponentKind.Railing];
    expect(railing.has(RAILING_TOP)).toBe(true);
    expect(railing.has('1')).toBe(true);
    expect([...ALLOWED_LOCATORS[ComponentKind.Purlin]].filter((w) => /^[0-9]+$/.test(w)).sort())
      .toEqual(['1', '2', '3']);
  });

  it('单件构件不进可替换集合（没有同类可换，列进去只会给排序造空列表）', () => {
    for (const kind of [
      ComponentKind.Plinth,
      ComponentKind.Ridge,
      ComponentKind.Platform,
      ComponentKind.Finial,
      ComponentKind.Unknown,
      ComponentKind.Bracket,
    ]) {
      expect(REPLACEABLE_KINDS.has(kind), `${kind} 不该可替换`).toBe(false);
    }
    // 翼角与垂脊是「同类多件」（每个檐层四条），必须可替换
    expect(REPLACEABLE_KINDS.has(ComponentKind.Upturn)).toBe(true);
    expect(REPLACEABLE_KINDS.has(ComponentKind.HipRidge)).toBe(true);
  });
});

// ── §5.2.6 栏杆：同一个数字在两种类型下读法不同 ─────────────

describe('§5.2.6 同一个数字在两个类型下的读法', () => {
  it('★ 栏杆里的 `1` 读作「第 1 间」，不是檩的「檐檩」', () => {
    // 最初 buildLabel 不按 kind 分派，`railing_c_front_1_top` 被读成
    // 「中央前檐檐檩top栏杆」——**两个错误叠在一起**：层号读错了，
    // `top` 干脆没被认出来，原样吐在了中文名里。
    expect(buildLabel(ComponentKind.Railing, ['c', 'front', '1', RAILING_TOP]))
      .toBe('中央前檐第1间扶手栏杆');
    expect(buildLabel(ComponentKind.Railing, ['e', 'front', '1'])).toBe('东侧前檐第1间栏杆');
  });

  it('★ 檩里的 `1`/`2`/`3` 仍然读作檐檩/金檩/脊檩（分派没有伤到它）', () => {
    expect(buildLabel(ComponentKind.Purlin, ['e', 'front', 'lower', '1'])).toBe('东侧前檐下檐檐檩');
    expect(buildLabel(ComponentKind.Purlin, ['e', 'front', 'lower', '2'])).toBe('东侧前檐下檐金檩');
    expect(buildLabel(ComponentKind.Purlin, ['e', 'front', 'lower', '3'])).toBe('东侧前檐下檐脊檩');
  });

  it('★ 檐层词插在层号之前，檩名的末段仍是层号（否则会拼出「檐檩檩」）', () => {
    const label = buildLabel(ComponentKind.Purlin, ['e', 'front', 'upper', '3']);
    expect(label).toBe('东侧前檐上檐脊檩');
    expect(label.includes('檩檩')).toBe(false);
  });
});

// ── 「不改」：厅堂那批名字的解析结果逐字段钉死 ─────────────────

describe('★ 只增不改：厅堂的解析结果一个字段都没动', () => {
  /**
   * 这批名字**照抄 `demohall.geometry.json`**，不是自己编的。
   *
   * 为什么必须是真名字：自己编的名字可能恰好避开被改动的那条规则，
   * 于是「不改」这条断言就成了自证。这些是产出文件里真实存在、且覆盖了
   * 每种 kind 与每种定位词组合的名字。
   */
  const HALL_NAMES: Array<[string, Kind, string, string]> = [
    ['plinth', ComponentKind.Plinth, '', '台基'],
    ['steps_front__01', ComponentKind.Steps, 'front', '前檐踏道'],
    ['column_c__01', ComponentKind.Column, 'c', '中央柱'],
    ['columnbase_e__02', ComponentKind.ColumnBase, 'e', '东侧柱础'],
    ['dougong_se__01', ComponentKind.Dougong, 'se', '前檐东转角斗拱'],
    ['dougong_c_front__01', ComponentKind.Dougong, 'c-front', '中央前檐斗拱'],
    ['beam_e__01', ComponentKind.Beam, 'e', '东侧梁'],
    ['purlin_e_front_1', ComponentKind.Purlin, 'e-front-1', '东侧前檐檐檩'],
    ['purlin_c_back_3', ComponentKind.Purlin, 'c-back-3', '中央后檐脊檩'],
    ['rafter_e_front__01', ComponentKind.Rafter, 'e-front', '东侧前檐椽'],
    ['ridge', ComponentKind.Ridge, '', '正脊'],
    ['roof_front', ComponentKind.Roof, 'front', '前檐屋面'],
    ['gable_w', ComponentKind.Gable, 'w', '西侧山墙'],
  ];

  it.each(HALL_NAMES)('%s → kind / part / label 全对', (name, kind, part, label) => {
    const s = deriveSemantics(name);
    expect(s.kind).toBe(kind);
    expect(s.part).toBe(part);
    expect(s.label).toBe(label);
  });

  it.each(HALL_NAMES)('%s 解析时零警告', (name) => {
    // 警告不是「无害的附带信息」：它会让 `verify-output.ts` 第 4 项失败，
    // 而那一项是厅堂那条交付链的验收条件（§8.5 第 2 条：警告数为 0）。
    expect(parseNodeName(name).warnings).toEqual([]);
  });

  it('厅堂的光杆 `ridge` 没有被檐层词污染成必填', () => {
    // 重檐建筑用 `ridge_upper`，但厅堂用的是光杆 `ridge`。若哪天有人把
    // 「重檐必须带檐层词」写进**解析器**，厅堂这条线会立刻断——
    // 而那个约束的归属是**生成器**（§5.3「解析宽容、生成严格」）。
    expect(parseNodeName('ridge').warnings).toEqual([]);
    expect(deriveSemantics('ridge').part).toBe('');
  });

  it('表外的类型词仍然是 unknown + 一条警告（宽容没有收紧）', () => {
    const parsed = parseNodeName('castle_01');
    expect(parsed.kind).toBe(ComponentKind.Unknown);
    expect(parsed.warnings.length).toBeGreaterThan(0);
  });
});

// ── 同类判定：新类型也要遵守「unknown / bracket 不作替换目标」──

describe('§7.3 同类判定对新增类型同样成立', () => {
  it('翼角与垂脊各自成类，不互通', () => {
    expect(isSameKind(deriveSemantics('upturn_se_upper__01'), deriveSemantics('upturn_sw_upper__01'))).toBe(true);
    expect(isSameKind(deriveSemantics('upturn_se_upper__01'), deriveSemantics('hipridge_se_upper__01'))).toBe(false);
  });

  it('unknown 永远不是同类——两边都是 unknown 也不算', () => {
    expect(isSameKind(deriveSemantics('castle_01'), deriveSemantics('tower_02'))).toBe(false);
  });
});
