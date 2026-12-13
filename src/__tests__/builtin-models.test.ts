/**
 * 内置形制清单（L2 `runtime/model/builtin.ts`）
 *
 * **这个文件守的是一条容易被忽略的接缝：清单与产出的路径。**
 *
 * 清单里的 `file` 是**运行时 fetch 的资产路径**（`main.ts` 直接拼 `BASE_URL + file`），
 * 而 `verify-output.ts` 核的是**磁盘上的文件名**。两者不一致时，检查会全绿而界面
 * 404——一个「所有测试都过、点了没反应」的洞。这里把「清单内容自洽」的那一半钉住，
 * 另一半（清单 ↔ 磁盘）在 `verify-output.ts` 里，因为它要读磁盘。
 *
 * 与 `pavilion-naming.test.ts` 的分工：那个测**词表**（L1），这个测**清单**（L2）。
 */
import { describe, expect, it } from 'vitest';

import {
  BUILTIN_MODELS,
  DEFAULT_BUILTIN_ID,
  builtinById,
  builtinByPrefix,
  commitBuiltinLoad,
} from '../runtime/model/builtin.ts';
import { deriveComponentId, validateNames } from '../domain/naming/naming.ts';
import { generateHall } from '../domain/model/generate-hall.ts';
import { generatePavilion } from '../domain/model/generate-pavilion.ts';

describe('内置形制清单', () => {
  it('默认形制在清单里，且清单里没有重复的 id 或 prefix', () => {
    expect(BUILTIN_MODELS.some((m) => m.id === DEFAULT_BUILTIN_ID)).toBe(true);
    const ids = BUILTIN_MODELS.map((m) => m.id);
    const prefixes = BUILTIN_MODELS.map((m) => m.prefix);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it('★ 资产路径由 prefix 推出，且必须是 JSON、必须在 models/ 下', () => {
    // 这条不是形式主义：`main.ts` 拼 URL 时用的是 `file`，而构件 ID 前缀用的是
    // 文件**内容里**的 `prefix`。若两者是从不同字符串来的，就可能分家。
    for (const m of BUILTIN_MODELS) {
      expect(m.file).toBe(`models/${m.prefix}.geometry.json`);
    }
  });

  it('每个形制都有按钮文字与一句说明（界面上不能只剩一个空按钮）', () => {
    for (const m of BUILTIN_MODELS) {
      expect(m.buttonLabel.trim().length).toBeGreaterThan(0);
      expect(m.blurb.trim().length).toBeGreaterThan(10);
    }
  });

  it('★ 每个形制的 formName 都声明「简化示意形制」（规范 §8.3）', () => {
    // 这两个模型是程序化生成的示意形制，不是测绘成果。标签会进分镜文件、
    // 也会出现在答辩屏幕上——少了这四个字，观者会把示意尺寸当成实测尺寸。
    for (const m of BUILTIN_MODELS) {
      expect(m.formName).toContain('简化示意形制');
    }
  });

  it('两个形制的 prefix 都能当作合法的构件 ID 前缀', () => {
    // `deriveComponentId` 拼出的 ID 会被分镜文件引用。前缀里出现 `@` `/` 或
    // 大写字母都会让 ID 的解析（§7.1 用第一个 `@` 和第一个 `/` 切分）出错。
    for (const m of BUILTIN_MODELS) {
      const id = deriveComponentId(m.prefix, 'column_c__01');
      expect(id).toBe(`${m.prefix}@1/column_c__01`);
      expect(id.indexOf('@')).toBe(m.prefix.length);
      expect(m.prefix).toMatch(/^[a-z][a-z0-9]*$/);
    }
  });
});

/**
 * ★ 按钮说明里写的「N 个构件类型」必须是真的。
 *
 * **为什么值得单测**：这个数字有两处副本（`builtin.ts` 的 `blurb` 与 README 的表），
 * 而它是**说给作者听的**——「18 个类型」写错成 20，作者会去找那不存在的两个，
 * 或者以为模型做了缩水。而它从来没被任何检查盯过（写错的那一版就是 20 与 9）。
 *
 * 判据是「与生成器实际产出的 kind 种数一致」，因此形制加构件时会立刻红——
 * 而那时改文案正是应该做的事。
 */
describe('★ 按钮说明里的类型种数必须与生成器一致', () => {
  const distinctKinds = (model: { components: Array<{ semantics: { kind: string } }> }): number =>
    new Set(model.components.map((c) => c.semantics.kind)).size;

  it('厅堂：说明里写的数字 = 实际 kind 种数', () => {
    const actual = distinctKinds(generateHall());
    const stated = /(\d+)\s*个构件类型/.exec(builtinById('demohall')!.blurb);
    expect(stated, '说明里没有写类型种数').not.toBeNull();
    expect(Number(stated![1])).toBe(actual);
  });

  it('楼阁：说明里写的数字 = 实际 kind 种数', () => {
    const actual = distinctKinds(generatePavilion());
    const stated = /(\d+)\s*个构件类型/.exec(builtinById('pavilion')!.blurb);
    expect(stated, '说明里没有写类型种数').not.toBeNull();
    expect(Number(stated![1])).toBe(actual);
  });

  it('楼阁比厅堂多出的类型恰好是它独有的那些', () => {
    const hall = new Set(generateHall().components.map((c) => c.semantics.kind));
    const pavilion = new Set(generatePavilion().components.map((c) => c.semantics.kind));
    const onlyInPavilion = [...pavilion].filter((k) => !hall.has(k));
    // 楼阁独有的 8 个：踏道、平座、栏杆、垂脊、翼角、宝顶、门、窗
    expect(onlyInPavilion.sort()).toEqual(
      ['door', 'finial', 'hipridge', 'platform', 'railing', 'steps', 'upturn', 'window'].sort(),
    );
    // 厅堂的类型必须全部保留在楼阁里（只增不减）
    for (const k of hall) expect(pavilion.has(k), `楼阁少了 ${k}`).toBe(true);
  });
});

describe('按 id / prefix 反查形制', () => {
  it('按 id 查得到', () => {
    expect(builtinById('pavilion')?.prefix).toBe('pavilion');
  });

  it('★ 查不到时返回 null 而不是抛错（id 是从界面拿来的，可能是任意字符串）', () => {
    expect(builtinById('不存在')).toBeNull();
    expect(builtinById('')).toBeNull();
  });

  it('按 prefix 反查——这是「载入完成后回填当前形制」用的那一步', () => {
    // `main.ts` 在 adoptModel 之后用**文件里的 prefix** 回填 currentBuiltinId，
    // 而不是用作者点过的那个 id。二者在「产出脚本把前缀改名了」时会分开，
    // 而那时以文件为准才是对的（构件 ID 由文件里的名字派生）。
    expect(builtinByPrefix('demohall')?.id).toBe('demohall');
    expect(builtinByPrefix('unknown-prefix')).toBeNull();
  });
});

/**
 * ★ 装配顺序：**先写「当前形制」，再调装配**。
 *
 * **为什么这条必须有单测**：它是个纯顺序问题，编译器看不出、算法测试碰不到，
 * 只有真跑一次界面才会露出来。而实际就是这么露出来的——
 * 第一版先 `adoptModel()` 再回填 `currentBuiltinId`，于是**切到楼阁之后，
 * 高亮的仍是厅堂按钮**：模型换对了、220 个构件也对，只有那一格高亮慢一拍。
 * 再点一次才对，因为它显示的是上一次的结果。
 *
 * 这里用「记录调用顺序」的方式钉住，不依赖任何 DOM 与渲染。
 */
describe('★ 装配顺序：先写当前形制，再装配', () => {
  it('setCurrent 必须早于 adopt —— 反了界面会读到上一个形制', () => {
    const order: string[] = [];
    commitBuiltinLoad('pavilion', () => { order.push('adopt'); }, () => { order.push('setCurrent'); });
    expect(order).toEqual(['setCurrent', 'adopt']);
  });

  it('写进去的是形制标识，不是 prefix（两者将来可能分开）', () => {
    let written: string | null = 'UNSET';
    commitBuiltinLoad('pavilion', () => {}, (id) => { written = id; });
    expect(written).toBe('pavilion');
  });

  it('认不出的 prefix 写成 null（外部模型导入即走这条路，不需要额外分支）', () => {
    for (const bad of ['', 'castle-v2', 'demohall.geometry']) {
      let written: string | null = 'UNSET';
      commitBuiltinLoad(bad, () => {}, (id) => { written = id; });
      expect(written, `prefix=${bad}`).toBeNull();
    }
  });

  it('装配的返回值原样传出（调用方要拿 componentCount 与命名报告）', () => {
    const result = commitBuiltinLoad('demohall', () => ({ components: 86 }), () => {});
    expect(result.components).toBe(86);
  });

  it('★ 装配抛错时不吞异常（失败要能上抛到加载失败那条路径）', () => {
    expect(() =>
      commitBuiltinLoad('pavilion', () => { throw new Error('装配失败'); }, () => {}),
    ).toThrow('装配失败');
  });
});

describe('形制的产出名必须过得了命名校验（守住「清单说它合法」）', () => {
  it('两个 prefix 各自生成的 ID 互不相同（换了形制，分镜引用不会张冠李戴）', () => {
    const ids = BUILTIN_MODELS.map((m) => deriveComponentId(m.prefix, 'plinth'));
    expect(new Set(ids).size).toBe(BUILTIN_MODELS.length);
  });

  it('单件构件的名字（plinth / ridge）在两个形制下都不报警告', () => {
    // 这两个名字在厅堂与楼阁里都存在（楼阁的正脊带檐层词，但光杆 ridge 仍要
    // 解析得动——因为**解析是宽容的**，严格只在生成侧，见 §5.3）。
    for (const m of BUILTIN_MODELS) {
      const report = validateNames(m.prefix, ['plinth', 'ridge']);
      expect(report.warnings, `${m.id} 报了警告`).toEqual([]);
      expect(report.duplicates).toEqual([]);
    }
  });
});
