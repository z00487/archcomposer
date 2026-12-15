// @vitest-environment happy-dom
/**
 * L5 界面层的 DOM 测试。
 *
 * **这个文件为什么要存在**：`vite.config.ts` 里把默认测试环境定成了 `node`，
 * 理由是「L3 领域层不需要 DOM」（约束 C-1）。那条理由本身是对的，但它带来一个
 * 盲区——**「界面确实按预期响应」这件事一直没被验证过**。前面 143 项测试全部
 * 跑在 Node 下，测不到事件绑定、`replaceChildren` 的实际效果、以及「保存按钮
 * 在什么条件下被禁用」这类只存在于界面上的行为。
 *
 * 本文件补上这个盲区。它**只测 L5 与 L4 的界面契约**，不测算法（算法在各自
 * 的文件里已测）。因此它用 `happy-dom` 环境，而其它测试文件仍然跑在 `node` 下——
 * 每个文件用 `@vitest-environment` 文档注释声明自己的环境，互不影响。
 *
 * 测什么（都是「一改就可能悄悄坏掉、而算法测试抓不到」的地方）：
 *  - 步骤面板：能不能真的渲染出步骤、按钮点了会不会回调、失败区显示不显示；
 *  - 构件面板：搜索框输入能否过滤、点击行能否回调；
 *  - 存档区：**有 error 时保存按钮必须被禁用**（§4.5 的落地）；
 *  - 意图对话框：识别失败时是否显示「未能识别」而不是空列表。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { el, fill, byId, solveStateClass, solveStateBadge, escapeHtml } from '../ui/components/dom.ts';
import { createComponentPanel, createSemanticsView } from '../ui/panels/component-panel.ts';
import { createInspectorPanel, type ImportView } from '../ui/panels/inspector-panel.ts';
import { createSettingsPanel } from '../ui/panels/settings-panel.ts';
import { createIntentDialog } from '../ui/intent/intent-dialog.ts';
import { createSelectionStore, createStoryboardStore, createSceneStore, createSettingsStore } from '../app/stores/stores.ts';
import { BUILTIN_MODELS, type BuiltinModelId } from '../runtime/model/builtin.ts';
import type { RegisteredComponent } from '../runtime/model/registry.ts';
import type { PredictionBundle } from '../domain/types/storyboard.ts';
import { IntentKind, defaultPredicatesFor } from '../domain/types/intent.ts';
import { semantics } from './fixtures.ts';

beforeEach(() => {
  document.body.replaceChildren();
});

// ── dom.ts 的构建工具 ────────────────────────────────────────────

describe('DOM 构建工具', () => {
  it('el 设置属性、文本与子节点', () => {
    const node = el('div', { class: 'a', 'data-x': '1' }, [
      el('strong', { text: '标题' }),
      '尾文本',
    ]);
    expect(node.className).toBe('a');
    expect(node.dataset.x).toBe('1');
    expect(node.querySelector('strong')!.textContent).toBe('标题');
    expect(node.textContent).toBe('标题尾文本');
  });

  it('el 布尔属性 true/false 会正确增删', () => {
    expect(el('input', { disabled: true }).hasAttribute('disabled')).toBe(true);
    expect(el('input', { disabled: false }).hasAttribute('disabled')).toBe(false);
  });

  it('★ el 的 text 走 textContent —— 不会把尖括号当标签解析', () => {
    const node = el('div', { text: '<script>alert(1)</script>' });
    // 文本被原样保留，且没有真的产生一个 script 元素
    expect(node.textContent).toBe('<script>alert(1)</script>');
    expect(node.querySelector('script')).toBeNull();
    expect(node.children.length).toBe(0);
  });

  it('fill 用 replaceChildren —— 反复填充不累加', () => {
    const host = el('div', {}, [el('span', { text: '旧的' })]);
    fill(host, [el('span', { text: '新的' })]);
    expect(host.children.length).toBe(1);
    expect(host.textContent).toBe('新的');
    fill(host, [el('span', { text: '更新的' })]);
    expect(host.children.length).toBe(1);
  });

  it('escapeHtml 转义四个关键字符（单引号不转义——属性一律用双引号）', () => {
    expect(escapeHtml(`<>&"`)).toBe('&lt;&gt;&amp;&quot;');
    // 单引号原样保留：本项目的属性值全部用双引号包围，不需要为单引号转义；
    // 转义它反而会让构件名里合法的撇号在界面上显示成 `&#39;`
    expect(escapeHtml(`it's`)).toBe(`it's`);
  });

  it('solveStateClass 与 solveStateBadge 对四种状态都有输出，且两两不同', () => {
    const classes = new Set<string>();
    const labels = new Set<string>();
    for (const state of ['none', 'solved', 'stale', 'failed'] as const) {
      // 类名形如 is-solved；除 none 之外都带状态名
      const cls = solveStateClass(state);
      expect(cls.startsWith('is-')).toBe(true);
      const label = solveStateBadge(state);
      expect(label.length).toBeGreaterThan(0);
      classes.add(cls);
      labels.add(label);
    }
    // 四种状态必须有四个不同的类名与四个不同的文案
    expect(classes.size).toBe(4);
    expect(labels.size).toBe(4);
  });
});

// ── 构件面板 ────────────────────────────────────────────────────

function fakeComponent(id: string, displayName: string): RegisteredComponent {
  return {
    id,
    nodeName: id.slice(id.indexOf('/') + 1),
    displayName,
    semantics: semantics('column', 'e'),
    aabb: { min: [0, 0, 0], max: [1, 1, 1] },
    object: { visible: true } as never,
  };
}

describe('构件面板', () => {
  it('渲染出全部构件行，并显示数量', () => {
    const selection = createSelectionStore();
    const items = [fakeComponent('m@1/column_e__01', '柱 e 1'), fakeComponent('m@1/column_e__02', '柱 e 2')];
    const panel = createComponentPanel({
      selection,
      list: () => items,
      onPick: () => {},
      onSearch: () => {},
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    panel.render();
    expect(panel.root.querySelectorAll('.component-row').length).toBe(2);
    expect(byId('component-count').textContent).toBe('2');
  });

  it('★ 点击一行会带着该构件的 ID 回调', () => {
    const selection = createSelectionStore();
    const picked: string[] = [];
    const panel = createComponentPanel({
      selection,
      list: () => [fakeComponent('m@1/column_e__01', '柱 e 1')],
      onPick: (id) => picked.push(id),
      onSearch: () => {},
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    panel.render();
    panel.root.querySelector<HTMLButtonElement>('.component-row')!.click();
    expect(picked).toEqual(['m@1/column_e__01']);
  });

  it('搜索输入会原样传给 onSearch', () => {
    const selection = createSelectionStore();
    const queries: string[] = [];
    const panel = createComponentPanel({
      selection,
      list: () => [],
      onPick: () => {},
      onSearch: (q) => queries.push(q),
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    const input = panel.root.querySelector<HTMLInputElement>('#component-search')!;
    input.value = '柱';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(queries).toEqual(['柱']);
  });

  it('当前选中的构件行带 active 类', () => {
    const selection = createSelectionStore();
    selection.set((s) => ({ ...s, selectedId: 'm@1/column_e__02' }));
    const panel = createComponentPanel({
      selection,
      list: () => [fakeComponent('m@1/column_e__01', '柱 e 1'), fakeComponent('m@1/column_e__02', '柱 e 2')],
      onPick: () => {},
      onSearch: () => {},
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    panel.render();
    const active = panel.root.querySelectorAll('.component-row.active');
    expect(active.length).toBe(1);
    expect(active[0].getAttribute('title')).toBe('m@1/column_e__02');
  });

  it('没有匹配项时显示空状态而不是空白', () => {
    const selection = createSelectionStore();
    const panel = createComponentPanel({
      selection,
      list: () => [],
      onPick: () => {},
      onSearch: () => {},
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    panel.render();
    expect(panel.root.querySelector('.empty-state')!.textContent).toContain('没有匹配');
  });
});

describe('语义卡片（把「名字是语义唯一来源」显示出来）', () => {
  it('★ 词表外的构件显示 unknown（不在词表内），而不是猜一个标签', () => {
    const view = createSemanticsView();
    document.body.append(view.root);
    const component = fakeComponent('m@1/foo', 'foo');
    view.update(
      { ...component, semantics: { kind: 'unknown', part: '', label: 'unknown' } },
      'm@1/foo',
      ['节点名 foo 无法解析出类型词'],
    );
    expect(byId('sem-kind').textContent).toContain('unknown（不在词表内）');
    expect(view.root.dataset.known).toBe('no');
    // 解析警告挂在 title 上，悬停可见——不悄悄吞掉
    expect(view.root.title).toContain('无法解析');
  });

  it('正常构件的三项由名字解析结果填充', () => {
    const view = createSemanticsView();
    document.body.append(view.root);
    view.update(fakeComponent('m@1/column_e__01', '柱 e 1'), 'm@1/column_e__01', []);
    expect(byId('sem-kind').textContent).toBe('column');
    expect(byId('sem-part').textContent).toBe('e');
    expect(byId('sem-id').textContent).toBe('m@1/column_e__01');
    expect(view.root.dataset.known).toBe('yes');
  });

  it('没有选中构件时整块隐藏', () => {
    const view = createSemanticsView();
    document.body.append(view.root);
    view.update(null, '', []);
    expect(view.root.hidden).toBe(true);
  });
});

// ── 意图对话框 ──────────────────────────────────────────────────

function bundle(recognized: boolean, predictions: PredictionBundle['predictions'] = []): PredictionBundle {
  return {
    outcome: {
      selectedId: null,
      opacities: {},
      hidden: [],
      highlighted: [],
      cameraTrack: [],
      touchedIds: [],
    },
    predictions,
    recognized,
    signals: [],
  };
}

describe('意图确认对话框', () => {
  it('★ 未能识别出意图时显示明确说明，而不是一个空列表', () => {
    const dialog = createIntentDialog({ onAccept: () => {}, onManual: () => {}, onSkip: () => {} });
    document.body.append(dialog.root);
    dialog.open(bundle(false));
    expect(dialog.root.textContent).toContain('未能识别出明确的意图');
  });

  it('★ 识别失败时手动选择意图类型的入口仍然存在（推断不是必需的）', () => {
    const dialog = createIntentDialog({ onAccept: () => {}, onManual: () => {}, onSkip: () => {} });
    document.body.append(dialog.root);
    dialog.open(bundle(false));
    const select = dialog.root.querySelector<HTMLSelectElement>('.intent-manual')!;
    expect(select).not.toBeNull();
    // 五类意图一项不少
    const values = [...select.options].map((o) => o.value).filter(Boolean);
    expect(values).toEqual([
      'EMPHASIZE',
      'REDUCE_OCCLUSION',
      'KEEP_CONTEXT',
      'REVEAL_RELATION',
      'SHOW_OVERVIEW',
    ]);
  });

  it('★ 手动选择要**显式点按钮**才生效（不在 change 事件上直接应用）', () => {
    const onManual = vi.fn();
    const dialog = createIntentDialog({ onAccept: () => {}, onManual, onSkip: () => {} });
    document.body.append(dialog.root);
    dialog.open(bundle(false));
    const select = dialog.root.querySelector<HTMLSelectElement>('.intent-manual')!;
    const applyButton = dialog.root.querySelectorAll<HTMLButtonElement>('.apply-button')[0];

    // 只改下拉框的值：不该回调任何东西 —— 避免误触就改掉步骤的意图
    select.value = 'SHOW_OVERVIEW';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onManual).not.toHaveBeenCalled();

    // 点「用选中的类型」才回调
    applyButton.click();
    expect(onManual).toHaveBeenCalledWith('SHOW_OVERVIEW');
  });

  it('下拉框未选择时点按钮不会回调（不提交空值）', () => {
    const onManual = vi.fn();
    const dialog = createIntentDialog({ onAccept: () => {}, onManual, onSkip: () => {} });
    document.body.append(dialog.root);
    dialog.open(bundle(false));
    dialog.root.querySelectorAll<HTMLButtonElement>('.apply-button')[0].click();
    expect(onManual).not.toHaveBeenCalled();
  });

  it('候选意图带置信度，点击后回调对应预测', () => {
    const onAccept = vi.fn();
    const dialog = createIntentDialog({ onAccept, onManual: () => {}, onSkip: () => {} });
    document.body.append(dialog.root);
    const prediction = {
      intent: {
        id: 'i1',
        kind: IntentKind.Emphasize,
        predicates: defaultPredicatesFor(IntentKind.Emphasize),
        provenance: {
          source: 'demo' as const,
          confidence: 0.78,
          rationale: '示范时相机拉近',
          confirmedByUser: false,
        },
      },
      signals: [],
    };
    dialog.open(bundle(true, [prediction]));
    const applyButton = dialog.root.querySelector<HTMLButtonElement>('.apply-button')!;
    expect(applyButton).not.toBeNull();
    expect(dialog.root.textContent).toContain('示范时相机拉近');
    applyButton.click();
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept.mock.calls[0][0].intent.kind).toBe(IntentKind.Emphasize);
  });

  it('打开与关闭切换对话框的可见性', () => {
    const dialog = createIntentDialog({ onAccept: () => {}, onManual: () => {}, onSkip: () => {} });
    document.body.append(dialog.root);
    dialog.open(bundle(false));
    expect(dialog.root.hidden).toBe(false);
    dialog.close();
    expect(dialog.root.hidden).toBe(true);
  });
});

// ── 步骤面板（只测「渲染与回调」这一层，算法另测）──────────────

describe('步骤面板', () => {
  it('渲染出步骤行与求解状态徽章', async () => {
    const { createStepPanel } = await import('../ui/panels/step-panel.ts');
    const { createStoryboard, createStep } = await import('../domain/types/storyboard.ts');
    const { addStep } = await import('../domain/storyboard/storyboard.ts');

    const selection = createSelectionStore();
    // 用生产工厂装配 Store，避免测试手拼状态对象——状态的字段一旦增加，
    // 手拼的版本会**编译失败**（这是好事），但用工厂则自动跟随
    const storyboard = createStoryboardStore();
    storyboard.set((s) => ({
      ...s,
      storyboard: addStep(
        createStoryboard('测试分镜'),
        createStep({ form: 'single', component: { id: 'm@1/column_e__01', semantics: semantics('column', 'e') } }, '讲柱子'),
      ),
    }));
    const scene = createSceneStore();

    const panel = createStepPanel({
      storyboard,
      selection,
      scene,
      labelOf: (id) => id,
      onAddStep: () => {},
      onDeleteStep: () => {},
      onDuplicateStep: () => {},
      onMoveStep: () => {},
      onSelectStep: () => {},
      onRedirectStep: () => {},
      onSolveStep: () => {},
      onPreviewStep: () => {},
      onSetIntent: () => {},
      onUpdateText: () => {},
      onSetMotion: () => {},
      candidates: () => [],
      failureInfo: () => null,
    });
    document.body.append(panel.root);
    panel.render();

    expect(panel.root.querySelectorAll('.step-row').length).toBe(1);
    // ★ 标题是**可编辑的输入框**（FR-8），因此要查 value 而不是 textContent
    const titleInput = panel.root.querySelector<HTMLInputElement>('.step-title-input')!;
    expect(titleInput.value).toBe('讲柱子');
    // solve 默认是 none → 徽章应为「未求解」
    expect(panel.root.querySelector('.state-badge')!.textContent).toContain('未求解');
  });
});

// ── 失败区里的候选 chip：点了哪一个就必须换到哪一个 ──────────────

/**
 * 这组测试锁住一个**「看起来能用、用起来不对劲」**的 bug：
 * 候选 chip 最初只把 `step.id` 传出去，命令层于是按排序推荐挑**第一个**候选。
 * 结果是——无论用户点的是哪个 chip，换的永远是最上面那个。
 * 界面上显示的标签与实际的动作用不一致，用户会以为西侧柱换成了东侧柱。
 */
async function stepPanelWith(
  onRedirectStep: (id: string, candidateId?: string) => void,
  candidates: string[],
  solve: 'none' | 'failed' = 'failed',
) {
  const { createStepPanel } = await import('../ui/panels/step-panel.ts');
  const { createStoryboard, createStep } = await import('../domain/types/storyboard.ts');
  const { addStep } = await import('../domain/storyboard/storyboard.ts');

  const storyboard = createStoryboardStore();
  storyboard.set((s) => ({
    ...s,
    storyboard: addStep(
      createStoryboard('测试分镜'),
      {
        ...createStep(
          { form: 'single', component: { id: 'm@1/column_c__01', semantics: semantics('column', 'c') } },
          '讲中间的柱子',
        ),
        solve,
      },
    ),
  }));

  const panel = createStepPanel({
    storyboard,
    selection: createSelectionStore(),
    scene: createSceneStore(),
    labelOf: (id) => id,
    onAddStep: () => {},
    onDeleteStep: () => {},
    onDuplicateStep: () => {},
    onMoveStep: () => {},
    onSelectStep: () => {},
    onRedirectStep,
    onSolveStep: () => {},
    onPreviewStep: () => {},
    onSetIntent: () => {},
    onUpdateText: () => {},
    onSetMotion: () => {},
    candidates: () => candidates,
    failureInfo: () => (solve === 'failed'
      ? { conflicts: [], remedies: ['换一个同类构件试试'], note: '求解失败' }
      : null),
  });
  document.body.append(panel.root);
  panel.render();
  return panel;
}

describe('失败区的「可换的同类构件」候选', () => {
  it('★ 点第二个 chip 会把它**自己的**构件 ID 传出去（不是传排序第一的那个）', async () => {
    const picked: Array<[string, string | undefined]> = [];
    const panel = await stepPanelWith(
      (stepId, candidateId) => picked.push([stepId, candidateId]),
      ['m@1/column_e__01', 'm@1/column_c__02'],
    );

    const chips = panel.root.querySelectorAll<HTMLButtonElement>('.candidate-chip');
    expect(chips.length).toBe(2);
    expect(chips[1].textContent).toBe('m@1/column_c__02');

    chips[1].click();
    expect(picked).toHaveLength(1);
    // ★ 必须换成被点的那个，而不是「第一个」
    expect(picked[0][1]).toBe('m@1/column_c__02');
  });

  it('工具条上的「换目标并重解」不指定候选（交给命令层按排序推荐）', async () => {
    const picked: Array<[string, string | undefined]> = [];
    const panel = await stepPanelWith(
      (stepId, candidateId) => picked.push([stepId, candidateId]),
      [],
      'none',
    );

    const redirectButton = [...panel.root.querySelectorAll<HTMLButtonElement>('.step-action')]
      .find((b) => b.textContent!.includes('换目标并重解'))!;
    expect(redirectButton).toBeTruthy();
    redirectButton.click();

    expect(picked).toHaveLength(1);
    // 第二个参数为 undefined ⟹ 命令层自己挑
    expect(picked[0][1]).toBeUndefined();
  });
});

// ── 求解状态在界面上的四种呈现 ──────────────────────────────────

describe('大模型设置面板', () => {
  it('模型名是「输入提示」而非枚举：datalist 里的名字能自由改，且不限于表内', async () => {
    const { createSettingsPanel } = await import('../ui/panels/settings-panel.ts');
    const { createSettingsStore } = await import('../app/stores/stores.ts');
    const { MODEL_PRESETS } = await import('../app/llm/client.ts');

    const settings = createSettingsStore();
    const saves: Array<{ model?: string }> = [];
    const panel = createSettingsPanel({
      settings,
      onSave: (patch) => saves.push(patch),
      onProbe: () => {},
    });
    document.body.append(panel.root);
    panel.render();

    // ① 后端是 `<datalist>` 而不是 `<select>`——**这是这条测试的重点**。
    //    用 select 会隐含「只能选这些」的错误承诺：模型名每周都在变，
    //    写死成枚举就等于给自己排好了下一次过期。
    const modelInput = panel.root.querySelector<HTMLInputElement>('#set-model')!;
    expect(modelInput.tagName).toBe('INPUT');
    expect(modelInput.getAttribute('list')).toBe('set-model-presets');
    expect(panel.root.querySelector('select#set-model')).toBeNull();

    // ② 预设确实填进了对应的 datalist。
    //
    //    ★ 这里**专门断言不是 optgroup**：`<datalist>` 的内容模型只有 option，
    //      放进 optgroup 是违规的，Chrome 会忽略分组，而 happy-dom 照单全收。
    //      第一版就是那么写的——单测全绿，真浏览器里分组没出现。
    //      这条断言就是那次教训留下的：它保证「两个环境行为一致」。
    const list = panel.root.querySelector('#set-model-presets')!;
    expect(list.querySelectorAll('optgroup').length).toBe(0);

    const options = [...list.querySelectorAll('option')];
    const expected = MODEL_PRESETS.flatMap((p) => p.models);
    expect(options.map((o) => o.getAttribute('value'))).toEqual(expected);
    // 厂商名写在 label 上，补回分组信息
    expect(options[0].getAttribute('label')).toContain(MODEL_PRESETS[0].provider);

    // ③ 自由输入的名字能原样保存——不被预设表拦下
    modelInput.value = '某个表里没有的模型名';
    panel.root.querySelector<HTMLButtonElement>('#set-save')!.click();
    expect(saves.at(-1)?.model).toBe('某个表里没有的模型名');

    // ④ 留空时才退回默认值
    modelInput.value = '   ';
    panel.root.querySelector<HTMLButtonElement>('#set-save')!.click();
    expect(saves.at(-1)?.model).toBe(MODEL_PRESETS[0].models[0]);
  });

  it('探活后把「上游是谁」显示出来（换模型不改 upstream 时能当场看出错配）', async () => {
    const { createSettingsPanel } = await import('../ui/panels/settings-panel.ts');
    const { createSettingsStore } = await import('../app/stores/stores.ts');

    const settings = createSettingsStore();
    settings.set((s) => ({
      ...s,
      llm: { ...s.llm, model: 'kimi-k3.1-pro' },
      proxyReachable: true,
      proxyHasKey: true,
      proxyNote: '代理已就绪，服务端已配置 API key',
      proxyUpstream: 'https://api.deepseek.com/v1/chat/completions',
      proxyDefaultModel: 'deepseek-flash',
    }));

    const panel = createSettingsPanel({ settings, onSave: () => {}, onProbe: () => {} });
    document.body.append(panel.root);
    panel.render();

    const status = panel.root.querySelector('#set-status')!.textContent ?? '';
    expect(status).toContain('api.deepseek.com');
    expect(status).toContain('deepseek-flash');

    // 上游没探到时（reachable 但 upstream 为空）不显示空行——避免出现
    // 一句「上游：」后面什么都没有的残缺提示
    settings.set((s) => ({ ...s, proxyUpstream: '' }));
    panel.render();
    expect(panel.root.querySelector('#set-status')!.textContent ?? '').not.toContain('上游：');
  });
});

describe('求解状态的界面呈现（I-ST-5 的可视化）', () => {
  it('★ 四种状态的文案两两不同 —— 「待重算」不会被显示成「已求解」', () => {
    const labels = (['none', 'solved', 'stale', 'failed'] as const).map(solveStateBadge);
    expect(new Set(labels).size).toBe(4);
    expect(solveStateBadge('stale')).toContain('待重算');
    expect(solveStateBadge('failed')).toContain('失败');
    expect(solveStateBadge('solved')).toContain('已求解');
    // 「待重算」与「已求解」必须能分辨——这正是 I-ST-5 要让用户看到的东西
    expect(solveStateBadge('stale')).not.toBe(solveStateBadge('solved'));
  });
});

// ── 模型导入区（这一版重写的重点）────────────────────────────────

/**
 * 这一组测的是「导入失败之后界面上留着什么」。
 *
 * 第一版的失败表现是：弹一句「模型加载失败，请检查文件格式」，2.6 秒后消失，
 * `console.error` 里那段真正的原因作者看不到、也不会去看。于是**他能做的只有再试一次**。
 *
 * 现在失败原因与「该怎么办」留在面板里。这是一条纯界面契约，算法测试抓不到，
 * 因此必须在这里钉住。
 */
function inspectorWithImportState(state: ImportView) {
  const panel = createInspectorPanel({
    selection: createSelectionStore(),
    labelOf: (id) => id,
    idOf: (id) => id,
    semanticsOf: () => null,
    onOpacity: () => {},
    onToggleHighlight: () => {},
    onToggleVisible: () => {},
    onRestore: () => {},
    isRecording: () => false,
    onStartDemo: () => {},
    onFinishDemo: () => {},
    demoNarration: () => '',
    onDemoNarration: () => {},
    onPickModel: () => {},
    onSelectBuiltin: () => {},
    currentBuiltin: () => null,
    onCommitToStep: () => {},
    onSaveStoryboard: () => {},
    onOpenStoryboard: () => {},
    onLoadExample: () => {},
    saveInfo: () => ({ detail: '', blocked: [] }),
    importState: () => state,
  });
  document.body.append(panel.root);
  panel.render();
  return panel;
}

describe('模型导入区', () => {
  it('★ 导入失败时把「结论」与「该怎么办」两句都留在面板上', () => {
    const panel = inspectorWithImportState({
      kind: 'failure',
      failure: {
        message: '这是旧版 glTF 二进制格式（第 1 版）。',
        hint: '请用较新的导出工具重新导出为 glTF 2.0。',
      },
    });
    const host = panel.root.querySelector('#import-report')!;
    expect(host.textContent).toContain('旧版 glTF');
    // ★ 只留结论等于让作者去搜索引擎——「该怎么办」必须也在
    expect(host.textContent).toContain('重新导出');
    expect(host.querySelector('.import-note-fail')).not.toBeNull();
  });

  it('读取中显示进度文案，且不带结论框', () => {
    const panel = inspectorWithImportState({ kind: 'working', text: '正在读取 castle.glb… 42%' });
    const host = panel.root.querySelector('#import-report')!;
    expect(host.textContent).toContain('42%');
    expect(host.querySelector('.import-note-fail')).toBeNull();
    expect(host.querySelector('.import-note-ok')).toBeNull();
  });

  it('★ 导入成功后交代「原尺寸 → 缩放后」——否则作者会以为模型本来就那么小', () => {
    const panel = inspectorWithImportState({
      kind: 'success',
      report: {
        fileName: 'castle.glb',
        fileSize: 2_919_956,
        originalMaxDimension: 33.45,
        scale: 0.3587,
        targetMaxDimension: 12,
        nameHeadline: '5 个构件名都不在词表内',
        unknownKindWords: ['castle'],
        distinctWarningCount: 4,
        elapsedMs: 180,
      },
    });
    const host = panel.root.querySelector('#import-report')!;
    const text = host.textContent ?? '';
    expect(text).toContain('castle.glb');
    // 原始尺寸与缩放后的尺寸必须都出现——只说「已缩放」等于没说
    expect(text).toMatch(/原始最长边 33\.\d m/);
    expect(text).toContain('缩放到 12 m');
    // 表外词清单要列出来——这是作者能据以改导出设置的唯一线索
    expect(text).toContain('castle');
    expect(text).toContain('5 个构件名都不在词表内');
    // 显示的是**去重后**的条数，不是压死人的原始 26 条
    expect(text).toContain('去重后 4 条');
  });

  it('尺寸本来合适时不提「已缩放」（避免说一件没发生的事）', () => {
    const panel = inspectorWithImportState({
      kind: 'success',
      report: {
        fileName: 'hall.glb',
        fileSize: 1024,
        originalMaxDimension: 12.1,
        scale: 0.99,
        targetMaxDimension: 12,
        nameHeadline: '3 个构件名全部符合命名规范',
        unknownKindWords: [],
        distinctWarningCount: 0,
        elapsedMs: 40,
      },
    });
    const text = panel.root.querySelector('#import-report')!.textContent ?? '';
    expect(text).toContain('未做缩放');
    expect(text).not.toContain('已按比例缩放');
  });

  it('初始状态不显示任何导入框（不占位置）', () => {
    const panel = inspectorWithImportState({ kind: 'idle' });
    expect(panel.root.querySelector('#import-report')!.children.length).toBe(0);
  });

  it('上传控件的 accept 与代码里接受的扩展名一致', () => {
    const panel = inspectorWithImportState({ kind: 'idle' });
    const input = panel.root.querySelector<HTMLInputElement>('#model-file')!;
    const accept = input.getAttribute('accept') ?? '';
    // 文件框放行、代码拒绝（或反过来）会让作者以为「换个格式就好了」
    expect(accept).toContain('.glb');
    expect(accept).toContain('.gltf');
    expect(accept).toContain('.obj');
    expect(accept).not.toContain('.fbx');
  });
});

describe('构件面板的类型过滤条', () => {
  it('多种类型构件时渲染过滤 chip，点击可筛选并更新计数', () => {
    const selection = createSelectionStore();
    const col: RegisteredComponent = {
      ...fakeComponent('m@1/column_e__01', '柱 e 1'),
      semantics: semantics('column', 'e'),
    };
    const beam: RegisteredComponent = {
      ...fakeComponent('m@1/beam_c__01', '梁 c 1'),
      semantics: semantics('beam', 'c'),
    };
    const panel = createComponentPanel({
      selection,
      list: () => [col, beam],
      onPick: () => {},
      onSearch: () => {},
      labelOf: (id) => id,
    });
    document.body.append(panel.root);
    panel.render();

    const chips = panel.root.querySelectorAll<HTMLButtonElement>('.kind-chip');
    expect(chips.length).toBe(3); // 全部 + 柱 + 梁
    const beamChip = [...chips].find((c) => c.dataset.kind === 'beam')!;
    beamChip.click();

    expect(panel.root.querySelectorAll('.component-row').length).toBe(1);
    expect(byId('component-count').textContent).toBe('1');
  });
});

// ── 右侧面板的信息分层（这一版版式调整的重点）────────────────────

/**
 * 第一版被反馈「右侧 UI 用起来很糟糕」，主因是**说明文字常驻**：
 * 三个功能块各挂一段 80 字的设计理由，读起来像产品文档。
 *
 * 这一版把它们收进 `<details class="hint">`：一行摘要常驻，理由按需展开。
 * 下面两条断言锁住这个契约——**理由不能被删掉**（那是设计意图的证据），
 * 只是默认不展开。
 */
describe('创作面板的信息分层', () => {
  async function studioPanel() {
    const { createStudioPanel } = await import('../ui/panels/studio-panel.ts');
    const { createGenerationStore, createLanguageStore } = await import('../app/stores/stores.ts');
    const panel = createStudioPanel({
      generation: createGenerationStore(),
      language: createLanguageStore(),
      onGenerate: () => {},
      onAdoptDraft: () => {},
      onDiscardDraft: () => {},
      onParseInstruction: () => {},
      onApplyParsed: () => {},
      onClearParsed: () => {},
      onFeedback: () => {},
      onApplyDiagnosis: () => {},
      onQuickOrbit: () => {},
    });
    document.body.append(panel.root);
    panel.render();
    return panel;
  }

  it('★ 长说明收进 details 且默认折叠——不再是一面常驻的文字墙', async () => {
    await studioPanel();
    const hints = [...document.body.querySelectorAll<HTMLDetailsElement>('details.hint')];
    expect(hints.length).toBeGreaterThanOrEqual(3);
    for (const node of hints) {
      expect(node.open).toBe(false);
      // 摘要必须是一句问得出口的话，而不是「说明」两个字
      expect((node.querySelector('summary')!.textContent ?? '').length).toBeGreaterThan(6);
    }
  });

  it('★ 理由没有被删掉：展开后能读到完整的设计意图', async () => {
    await studioPanel();
    const first = document.body.querySelector<HTMLDetailsElement>('details.hint')!;
    const full = first.textContent ?? '';
    // 「不会覆盖你已经编好的内容」是这一块最需要说清的一句话，不能因为折叠就消失
    expect(full).toContain('不会覆盖');
    expect(full).toContain('追加在现有分镜之后');
  });

  it('每个功能块有独立标题与序号，作者能一眼看出「这一步做什么」', async () => {
    await studioPanel();
    const blocks = [...document.body.querySelectorAll('.studio-block')];
    expect(blocks.length).toBe(3);
    for (const block of blocks) {
      expect(block.querySelector('.studio-block-title .step-index')).not.toBeNull();
      expect((block.querySelector('.studio-block-title')!.textContent ?? '').length).toBeGreaterThan(3);
    }
  });

  it('交互控件仍然齐全（折叠说明不该顺手删掉功能）', async () => {
    await studioPanel();
    for (const id of ['gen-goal', 'gen-audience', 'gen-minutes', 'gen-use-llm', 'gen-run', 'lang-instruction', 'lang-parse', 'lang-feedback', 'lang-feedback-run']) {
      expect(document.body.querySelector(`#${id}`), `缺少 #${id}`).not.toBeNull();
    }
  });
});

// ── 内置形制切换区（第二个形制接进界面）──────────────────────────
//
// **这一组守的是「切换形制的界面契约」**，它有三个容易出错的地方，算法测试全抓不到：
//
//  1. 载入外部模型之后，两个内置按钮**都不该高亮**——若上一个形制继续亮着，
//     作者会以为「现在场上还是厅堂 + 我刚导入的东西」，而实际只剩导入的那个；
//  2. 点按钮必须**带上形制标识**回调，不能只说「点了」（否则主程序不知道载谁）；
//  3. 形制清单是**唯一来源**——按钮数量必须等于清单长度，加第三个形制时
//     界面自动跟上，不需要改这里。
//
// 这三个都是「一改就可能悄悄坏、而不会让任何编译或算法测试变红」的地方。

function inspectorWithBuiltin(active: BuiltinModelId | null) {
  const picked: BuiltinModelId[] = [];
  const panel = createInspectorPanel({
    selection: createSelectionStore(),
    labelOf: (id) => id,
    idOf: (id) => id,
    semanticsOf: () => null,
    onOpacity: () => {},
    onToggleHighlight: () => {},
    onToggleVisible: () => {},
    onRestore: () => {},
    isRecording: () => false,
    onStartDemo: () => {},
    onFinishDemo: () => {},
    demoNarration: () => '',
    onDemoNarration: () => {},
    onPickModel: () => {},
    onSelectBuiltin: (id) => picked.push(id),
    currentBuiltin: () => active,
    onCommitToStep: () => {},
    onSaveStoryboard: () => {},
    onOpenStoryboard: () => {},
    onLoadExample: () => {},
    saveInfo: () => ({ detail: '', blocked: [] }),
    importState: () => ({ kind: 'idle' }),
  });
  document.body.append(panel.root);
  panel.render();
  return { panel, picked };
}

describe('内置形制切换区', () => {
  it('★ 按钮数量等于清单长度（清单是唯一来源，加形制不用改界面）', () => {
    const { panel } = inspectorWithBuiltin(null);
    const buttons = [...panel.root.querySelectorAll('.builtin-button')];
    expect(buttons.length).toBe(BUILTIN_MODELS.length);
    for (const model of BUILTIN_MODELS) {
      expect(panel.root.querySelector(`[data-builtin="${model.id}"]`)).not.toBeNull();
    }
  });

  it('点某个形制时回调**带上它的标识**（否则主程序不知道该载谁）', () => {
    const { panel, picked } = inspectorWithBuiltin(null);
    (panel.root.querySelector('[data-builtin="pavilion"]') as HTMLButtonElement).click();
    expect(picked).toEqual(['pavilion']);
  });

  it('当前形制高亮，其余不高亮', () => {
    const { panel } = inspectorWithBuiltin('pavilion');
    const active = panel.root.querySelector('.builtin-button.is-active')!;
    expect(active.getAttribute('data-builtin')).toBe('pavilion');
    expect(panel.root.querySelectorAll('.builtin-button.is-active').length).toBe(1);
    // 高亮态也要反映在无障碍属性上：只靠颜色区分，色觉障碍的人读不出来
    expect(active.getAttribute('aria-pressed')).toBe('true');
  });

  it('★ 载入外部模型时两个内置按钮都不高亮（场上已不是任何内置形制）', () => {
    const { panel } = inspectorWithBuiltin(null);
    expect(panel.root.querySelectorAll('.builtin-button.is-active').length).toBe(0);
  });

  it('切换区排在「导入自定义模型」之前（零风险的入口放在不可逆的之前）', () => {
    const { panel } = inspectorWithBuiltin(null);
    const order = [...panel.root.querySelectorAll('.builtin-host, #model-file')];
    expect(order[0].classList.contains('builtin-host')).toBe(true);
  });

  it('每个按钮都写清「这个形制是什么」（只有形制名，作者不知道点它看什么）', () => {
    const { panel } = inspectorWithBuiltin(null);
    for (const button of panel.root.querySelectorAll('.builtin-button')) {
      expect((button.querySelector('.builtin-blurb')?.textContent ?? '').length).toBeGreaterThan(10);
    }
  });

  it('★ 形制说明里声明了「简化示意形制」（不能只剩下好听的形制名）', () => {
    // 规范 §8.3：这两个模型都是程序化生成的简化示意，不是测绘成果。
    // 标签会进分镜文件、也会上答辩屏幕，因此必须在界面上就能看到这一点。
    for (const model of BUILTIN_MODELS) {
      expect(model.formName).toContain('简化示意形制');
    }
  });
});

describe('大模型设置面板的超时配置', () => {
  it('展示秒级超时输入框，点击保存时回传毫秒数 timeoutMs', () => {
    const settings = createSettingsStore();
    const saved: Array<{ timeoutMs?: number }> = [];
    const panel = createSettingsPanel({
      settings,
      onSave: (patch) => saved.push(patch),
      onProbe: () => {},
    });
    document.body.append(panel.root);
    panel.render();

    const timeoutInput = panel.root.querySelector('#set-timeout') as HTMLInputElement;
    expect(timeoutInput).not.toBeNull();
    expect(timeoutInput.value).toBe('150');

    timeoutInput.value = '210';
    (panel.root.querySelector('#set-save') as HTMLButtonElement).click();
    expect(saved).toHaveLength(1);
    expect(saved[0].timeoutMs).toBe(210000);
  });
});
