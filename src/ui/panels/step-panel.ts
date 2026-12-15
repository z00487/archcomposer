/**
 * L5 界面层 · M14 步骤面板（分镜的编辑与重定向入口）
 *
 * 依据：《项目概要设计文档》§4.1 的 M14、§6.2（重定向的 UI 呈现）、FR-19。
 *
 * **面板上最重要的是两处呈现：**
 *
 *  1. **求解状态徽章**（已求解 / 待重算 / 求解失败 / 未求解）。其中「待重算」
 *     就是 §5.6 那个 `SolveState.Stale` 在界面上的样子。Navisworks 的视点
 *     没有任何等价状态——它连「我该重算了」都表达不出来。
 *
 *  2. **失败时显示冲突清单与替代方案**（FR-19）。求解失败不会被藏起来，
 *     而是变成面板上一块醒目的区域，写明「哪条约束没满足、可以怎么办」。
 *
 * ── 可用性的三处补充（本次改版）──────────────────────────────────
 *
 *  a. **卡片默认折叠，当前步骤自动展开。** 一段分镜动辄七八步，而每一步的
 *     完整编辑器有 7 行（意图下拉 / 旁白 / 时长 / 运镜 / 五个按钮）。全部展开
 *     的结果是「一屏只能看两步」，作者要不停上下滚动才能对全局有感觉。
 *     折叠后每张卡只剩「标题 + 状态 + 目标意图 + 主要动作」，一屏能看到五六步，
 *     而点哪一步就展开哪一步——**点击既选中又展开**，这两个动作本来就是一件事。
 *     折叠只是**视觉收起**（`display:none`），DOM 一个不删：控件的值与事件
 *     绑定都还在，撤销折叠不需要重建任何东西。
 *
 *  b. **上下移动按钮。** 命令层早就有 `moveStep`，只是面板上一直没有入口——
 *     作者排错了一步的顺序，只能删掉重建，而重建会把那一步写好的旁白一起丢掉。
 *
 *  c. **当前步骤自动滚入视野。** 从「创作」页生成草稿后再切到「分镜」页，
 *     或者按时间轴跳到第 9 步，如果面板还停在顶部，作者看到的是第 1 步，
 *     与当前工作对象不一致。只在**当前步骤发生变化时**滚动（不是每次重绘都滚），
 *     否则每次改完旁白都会被拽一下视线。
 */
import type { StoryboardStore, SelectionStore, SceneStore } from '../../app/stores/stores.ts';
import type { StoryboardStep, SolveState } from '../../domain/types/storyboard.ts';
import { SOLVE_STATE_LABELS } from '../../domain/types/storyboard.ts';
import type { ComponentId } from '../../domain/types/component.ts';
import type { ConstraintConflict } from '../../domain/types/solver.ts';
import {
  MOTION_PRESETS,
  dollyMotion,
  driftMotion,
  orbitMotion,
  type CameraMotion,
} from '../../domain/types/motion.ts';
import { el, fill, solveStateClass } from '../components/dom.ts';

/** 面板需要的宿主能力。全部由 main.ts 注入，面板自身不含业务规则。 */
export interface StepPanelDeps {
  storyboard: StoryboardStore;
  selection: SelectionStore;
  scene: SceneStore;
  labelOf(id: ComponentId): string;
  /** 新建步骤（用当前选中构件） */
  onAddStep(): void;
  onDeleteStep(id: string): void;
  onDuplicateStep(id: string): void;
  onMoveStep(from: number, to: number): void;
  onSelectStep(id: string): void;
  /** 改目标并重解（核心流程） */
  /**
   * 换目标并重解。
   *
   * `candidateId` 省略时由命令层自己挑一个候选（工具条上的「⇄ 换目标并重解」）；
   * 传了就换成**指定的那一个**（失败区里点某个候选 chip 时）。
   *
   * ⚠️ 这个参数是后加的：最初 chip 也只传 `step.id`，于是**点任何一个 chip 都会换到
   * 排序第一的那个构件**——用户点了「西侧檐柱」却换成了「东侧檐柱」。
   * 界面显示的标签与实际的动作用不一致，是那种「看起来能用、用起来不对劲」的 bug。
   */
  onRedirectStep(id: string, candidateId?: string): void;
  /** 仅求解（不换目标） */
  onSolveStep(id: string): void;
  onPreviewStep(id: string): void;
  onSetIntent(id: string, kind: string): void;
  onUpdateText(id: string, patch: { title?: string; narration?: string; durationMs?: number; transition?: StoryboardStep['transition'] }): void;
  /** 设置运镜（degrees 为 null 表示改为静态镜头） */
  onSetMotion(id: string, degrees: number | null): void;
  /** 设置任意类型的运镜（orbit / dolly / drift） */
  onSetMotionSpec?(id: string, motion: CameraMotion | null): void;
  /** 用当前手动视角更新本步机位与特效（1A） */
  onCaptureCamera?(id: string): void;
  /** 按旁白字数自动估算本步时长（1A） */
  onEstimateDuration?(id: string): void;
  /** 撤销 / 重做（1A） */
  onUndo?(): void;
  onRedo?(): void;
  canUndo?(): boolean;
  canRedo?(): boolean;
  /** 候选替换列表 */
  candidates(id: string): ComponentId[];
  /** 失败详情（冲突 + 建议），由 L4 提供 */
  failureInfo(id: string): { conflicts: ConstraintConflict[]; remedies: string[]; note: string } | null;
}

export interface StepPanel {
  root: HTMLElement;
  render(): void;
  /** 把当前步骤滚到视野里。切回「分镜」页签时调用——那时面板刚从
   *  `display:none` 变成可见，之前算出来的位置是 0，滚过去的动作会落空。 */
  revealActive(): void;
}

const INTENT_CHOICES: Array<{ value: string; label: string }> = [
  { value: 'EMPHASIZE', label: '强调目标' },
  { value: 'REDUCE_OCCLUSION', label: '减少遮挡' },
  { value: 'KEEP_CONTEXT', label: '保留上下文' },
  { value: 'REVEAL_RELATION', label: '揭示关系' },
  { value: 'SHOW_OVERVIEW', label: '总体俯瞰' },
];

/** 折叠与否是**纯粹的呈现状态**，不进 Store：它不影响任何求解结果，
 *  也不该被保存进分镜文件。存在面板自己的闭包里就够了。 */
type ExpandOverride = Map<string, boolean>;

export function createStepPanel(deps: StepPanelDeps): StepPanel {
  const listHost = el('div', { class: 'step-list', id: 'step-list' });
  const statsLine = el('span', { class: 'step-stats', id: 'step-stats' });
  const undoButton = el('button', {
    class: 'step-undo-btn',
    id: 'step-undo',
    type: 'button',
    text: '↶ 撤销',
    title: '撤销上一步编辑 (Ctrl+Z)',
  }) as HTMLButtonElement;
  const redoButton = el('button', {
    class: 'step-undo-btn',
    id: 'step-redo',
    type: 'button',
    text: '↷ 重做',
    title: '重做编辑 (Ctrl+Y)',
  }) as HTMLButtonElement;
  const undoGroup = el('div', { class: 'step-undo-group' }, [undoButton, redoButton]);
  const addButton = el('button', { class: 'apply-button', id: 'add-step', type: 'button', text: '＋ 选中构件一键建镜' });

  const root = el('section', { class: 'side-section step-section' }, [
    el('div', { class: 'section-title' }, [
      el('strong', { text: '分镜序列' }),
      undoGroup,
    ]),
    statsLine,
    addButton,
    listHost,
  ]);

  addButton.addEventListener('click', () => deps.onAddStep());
  undoButton.addEventListener('click', () => deps.onUndo?.());
  redoButton.addEventListener('click', () => deps.onRedo?.());

  /** 作者手动折叠/展开过哪些卡片。没有记录时用「是否当前步骤」作默认。 */
  const expandOverride: ExpandOverride = new Map();
  /** 上一次自动滚动到的步骤，用来判断「当前步骤变了没有」。 */
  let lastScrolledId: string | null = null;
  let draggedIndex: number | null = null;

  function render(): void {
    const state = deps.storyboard.get();
    const steps = state.storyboard.steps;
    const activeId = state.activeStepId;

    undoButton.disabled = !(deps.canUndo?.() ?? false);
    redoButton.disabled = !(deps.canRedo?.() ?? false);
    undoGroup.hidden = !deps.onUndo && !deps.onRedo;

    const counts: Record<SolveState, number> = { none: 0, solved: 0, stale: 0, failed: 0 };
    for (const s of steps) counts[s.solve] += 1;
    const activeIndex = steps.findIndex((s) => s.id === activeId);
    statsLine.textContent = steps.length === 0
      ? '暂无步骤'
      : `${steps.length} 步 · 已求解 ${counts.solved} · 待重算 ${counts.stale} · 失败 ${counts.failed}`
        + (activeIndex >= 0 ? ` · 当前第 ${activeIndex + 1} 步` : '');

    if (steps.length === 0) {
      fill(listHost, [el('div', { class: 'empty-state', text: '先在场景里选一个构件，再点上面的按钮新建步骤' })]);
      lastScrolledId = null;
      return;
    }

    fill(listHost, steps.map((step, index) => renderStepRow(step, index, activeId)));

    // ★ 当前步骤变了才滚动。`block:'nearest'` 让「已经在视野里」的卡片保持不动，
    //   避免每次刷新都把面板顶到某一步上去。
    if (activeId && activeId !== lastScrolledId) {
      lastScrolledId = activeId;
      scrollStepIntoView(activeId);
    }
  }

  function scrollStepIntoView(stepId: string): void {
    const row = listHost.querySelector<HTMLElement>(`.step-row[data-step-id="${cssEscape(stepId)}"]`);
    if (!row || typeof row.scrollIntoView !== 'function') return;
    // 面板隐藏时（`display:none`）所有几何量都是 0，这时滚动是空操作，
    // 而且会把 lastScrolledId 记上，导致切过去之后不再滚。见 revealActive()。
    if (!listHost.offsetParent && listHost.offsetHeight === 0) return;
    let smooth = true;
    try {
      // 系统里开了「减少动态效果」就不要滑动，直接落位
      smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    } catch {
      // matchMedia 不可用时按有动效处理
    }
    try {
      row.scrollIntoView({ block: 'nearest', behavior: smooth ? 'smooth' : 'auto' });
    } catch {
      // 某些环境（含测试用的 happy-dom）未实现 scrollIntoView 的选项参数
    }
  }

  /**
   * 把当前步骤滚进视野。
   *
   * **为什么需要单独一个入口**：`render()` 里的自动滚动只在「当前步骤变了」时
   * 触发。而从「创作」页生成草稿、或是打开一个存档分镜时，分镜页签是隐藏的
   * （`display:none`），此时 DOM 里所有元素的几何量都是 0，滚动请求会落空；
   * 等作者切到「分镜」页时，当前步骤并没有「变」，于是滚动的机会就这样错过了
   * ——他看到的面板停在最顶上，而当前工作是第 5 步。
   *
   * 所以切页签时要主动调一次这里。它无条件重滚，不看 lastScrolledId。
   */
  function revealActive(): void {
    const activeId = deps.storyboard.get().activeStepId;
    if (!activeId) return;
    lastScrolledId = activeId;
    scrollStepIntoView(activeId);
  }

  function renderStepRow(step: StoryboardStep, index: number, activeId: string | null): HTMLElement {
    const active = activeId === step.id;
    const total = deps.storyboard.get().storyboard.steps.length;
    // 默认展开两类：**当前步骤**，以及**求解失败/需要重算的步骤**。
    // 折叠的目的是让正常的步骤变紧凑，而失败的步骤恰恰是最需要被处理的那一步——
    // 把它一起收起来，作者就得先猜哪一步出了问题。作者的手动选择优先于两者。
    const needsAttention = step.solve === 'failed' || step.solve === 'stale';
    const expanded = expandOverride.get(step.id) ?? (active || needsAttention);

    // ── 折叠开关：与标题并排，点它只切换展开，不改变选中 ──
    const toggle = el('button', {
      class: 'step-toggle',
      type: 'button',
      text: '▾',
      'aria-expanded': expanded ? 'true' : 'false',
      'aria-label': expanded ? '收起这一步的编辑控件' : '展开这一步的编辑控件',
      title: expanded ? '收起' : '展开',
    });
    toggle.addEventListener('click', (event) => {
      event.stopPropagation();
      expandOverride.set(step.id, !expanded);
      render();
    });

    // ── 标题行：序号、标题（可编辑）、状态徽章、折叠开关 ──
    const titleInput = el('input', {
      class: 'step-title-input',
      type: 'text',
      value: step.title,
      'aria-label': '步骤标题',
    }) as HTMLInputElement;
    titleInput.addEventListener('change', () => deps.onUpdateText(step.id, { title: titleInput.value }));
    titleInput.addEventListener('click', (event) => event.stopPropagation());

    const badge = el('span', {
      class: `state-badge ${solveStateClass(step.solve)}`,
      text: SOLVE_STATE_LABELS[step.solve],
      title: step.solveNote ?? '',
    });

    const header = el('div', { class: 'step-header' }, [
      el('span', { class: 'step-index', text: `${index + 1}` }),
      titleInput,
      badge,
      toggle,
    ]);

    // ── 目标与意图摘要（折叠态也可扫到运镜与保真度）──
    const targetText = step.target.form === 'single'
      ? deps.labelOf(step.target.component.id)
      : `${deps.labelOf(step.target.from.id)} ↔ ${deps.labelOf(step.target.to.id)}`;
    const intentText = step.intent
      ? `${step.intent.kind}${step.intent.provenance.confirmedByUser ? '（已确认）' : '（未确认）'}`
      : '未指定意图';

    const metaPills: Node[] = [];
    if (step.motion?.kind === 'orbit') {
      metaPills.push(el('span', { class: 'step-meta-pill', text: `↻ ${Math.round(step.motion.degrees)}°` }));
    } else if (step.motion?.kind === 'dolly') {
      const r = step.motion.zoomRatio ?? 0.84;
      metaPills.push(el('span', { class: 'step-meta-pill', text: r <= 1 ? '⌖ 缓慢推近' : '⌖ 拉远揭示' }));
    } else if (step.motion?.kind === 'drift') {
      metaPills.push(el('span', { class: 'step-meta-pill', text: `↔ 侧移 ${Math.round(step.motion.degrees)}°` }));
    }
    const fidelityMatch = step.solve === 'solved' && step.solveNote
      ? /(\d+%)/.exec(step.solveNote)
      : null;
    if (fidelityMatch) {
      metaPills.push(el('span', { class: 'step-meta-pill is-ok', text: `保真 ${fidelityMatch[1]}` }));
    }

    const summary = el('div', { class: 'step-summary' }, [
      el('span', { class: 'step-target', text: `目标：${targetText}`, title: targetText }),
      el('div', { class: 'step-intent-row' }, [
        el('span', { class: 'step-intent', text: `意图：${intentText}` }),
        ...metaPills,
      ]),
    ]);

    // ── 旁白编辑 ──
    const narration = el('textarea', {
      class: 'step-narration',
      rows: 2,
      placeholder: '这一步要讲的旁白…',
      'aria-label': '旁白',
    }) as HTMLTextAreaElement;
    narration.value = step.narration;
    narration.addEventListener('change', () => deps.onUpdateText(step.id, { narration: narration.value }));
    narration.addEventListener('click', (event) => event.stopPropagation());

    // ── 时长（秒，0.5s 步进）──
    const durationSec = Number((step.durationMs / 1000).toFixed(1));
    const duration = el('input', {
      class: 'step-duration',
      type: 'number',
      min: 0.5,
      max: 60,
      step: 0.5,
      value: durationSec,
      'aria-label': '时长（秒）',
    }) as HTMLInputElement;
    duration.addEventListener('change', () => {
      const sec = Number(duration.value);
      if (!Number.isFinite(sec) || sec <= 0) return;
      deps.onUpdateText(step.id, { durationMs: Math.max(500, Math.round(sec * 1000)) });
    });
    duration.addEventListener('click', (event) => event.stopPropagation());

    const durationChildren: Node[] = [
      el('label', { text: '时长(秒)' }),
      duration,
    ];
    if (deps.onEstimateDuration && step.narration.trim().length > 0) {
      const estBtn = el('button', {
        class: 'step-estimate-btn',
        type: 'button',
        text: '⏱ 按字数估算',
        title: '按旁白字数（约 4 字/秒 + 转场缓冲）自动匹配时长',
      });
      estBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        deps.onEstimateDuration?.(step.id);
      });
      durationChildren.push(estBtn);
    }
    const durationRow = el('div', { class: 'step-duration-row' }, durationChildren);

    // ── 转场方式 ──
    const transitionSelect = el('select', { class: 'step-transition-select', 'aria-label': '转场方式' }) as HTMLSelectElement;
    for (const opt of [
      { value: 'smooth', label: '平滑运镜过渡' },
      { value: 'cut', label: '直接瞬切' },
    ] as const) {
      const o = el('option', { value: opt.value, text: opt.label }) as HTMLOptionElement;
      if (step.transition === opt.value) o.selected = true;
      transitionSelect.append(o);
    }
    transitionSelect.addEventListener('change', () => {
      deps.onUpdateText(step.id, { transition: transitionSelect.value as StoryboardStep['transition'] });
    });
    transitionSelect.addEventListener('click', (event) => event.stopPropagation());
    const transitionRow = el('div', { class: 'step-transition-row' }, [
      el('label', { text: '转场' }),
      transitionSelect,
    ]);

    // ── 运镜（环绕 orbit / 推拉 dolly / 侧移视差 drift）──
    const motionSelect = el('select', { class: 'step-motion-select', 'aria-label': '设置运镜' }) as HTMLSelectElement;
    motionSelect.append(el('option', { value: '', text: '静态镜头（轻柔呼吸）' }));
    for (const preset of MOTION_PRESETS) {
      const key =
        preset.kind === 'dolly'
          ? `dolly:${preset.zoomRatio ?? 0.84}`
          : `${preset.kind}:${preset.degrees}`;
      const option = el('option', {
        value: key,
        text: preset.label,
      }) as HTMLOptionElement;
      if (
        step.motion &&
        step.motion.kind === preset.kind &&
        (preset.kind === 'dolly'
          ? Math.abs((step.motion.zoomRatio ?? 0.84) - (preset.zoomRatio ?? 0.84)) < 0.05
          : step.motion.degrees === preset.degrees)
      ) {
        option.selected = true;
      }
      motionSelect.append(option);
    }
    motionSelect.addEventListener('change', () => {
      const raw = motionSelect.value;
      if (raw === '') {
        if (deps.onSetMotionSpec) deps.onSetMotionSpec(step.id, null);
        else deps.onSetMotion(step.id, null);
        return;
      }
      const [kind, numStr] = raw.split(':');
      const num = Number(numStr);
      if (deps.onSetMotionSpec) {
        if (kind === 'dolly') deps.onSetMotionSpec(step.id, dollyMotion(num));
        else if (kind === 'drift') deps.onSetMotionSpec(step.id, driftMotion(num));
        else deps.onSetMotionSpec(step.id, orbitMotion(num));
      } else {
        deps.onSetMotion(step.id, num);
      }
    });
    motionSelect.addEventListener('click', (event) => event.stopPropagation());

    const motionRow = el('div', { class: 'step-motion-row' }, [
      el('label', { text: '运镜' }),
      motionSelect,
    ]);

    // ── ★ 意图选择（FR-14 的「人工确认」路径，也是 §6.1 的失败兜底）──
    const intentSelect = el('select', { class: 'step-intent-select', 'aria-label': '设置意图' }) as HTMLSelectElement;
    intentSelect.append(el('option', { value: '', text: '选择意图类型…' }));
    for (const choice of INTENT_CHOICES) {
      const option = el('option', { value: choice.value, text: choice.label }) as HTMLOptionElement;
      if (step.intent?.kind === choice.value) option.selected = true;
      intentSelect.append(option);
    }
    intentSelect.addEventListener('change', () => {
      if (intentSelect.value) deps.onSetIntent(step.id, intentSelect.value);
    });
    intentSelect.addEventListener('click', (event) => event.stopPropagation());

    // ── 主操作：按意图求解 / 换目标并重解 ──
    const solveButton = el('button', {
      class: 'step-action primary',
      type: 'button',
      text: step.solve === 'solved' ? '⟲ 重新求解' : '▷ 按意图求解机位',
    });
    solveButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onSolveStep(step.id);
    });

    const redirectButton = el('button', {
      class: 'step-action',
      type: 'button',
      text: '⇄ 换目标并重解',
      title: '更换目标构件，意图保持不变，系统按原意图重新求解机位',
    });
    redirectButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onRedirectStep(step.id);
    });

    const previewButton = el('button', {
      class: 'step-action quiet',
      type: 'button',
      text: '◉ 预览',
      title: '把相机移到这一步的机位，不改动分镜',
    });
    previewButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onPreviewStep(step.id);
    });

    const duplicateButton = el('button', {
      class: 'step-action quiet',
      type: 'button',
      text: '⧉ 复制',
      title: '复制这一步（含旁白与运镜），插在它后面',
    });
    duplicateButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onDuplicateStep(step.id);
    });

    // ── ★ 顺序调整：命令层早就有 moveStep，之前面板上没有入口 ──
    const upButton = el('button', {
      class: 'step-action quiet step-move',
      type: 'button',
      text: '↑',
      'aria-label': `把第 ${index + 1} 步上移`,
      title: '上移一步',
    }) as HTMLButtonElement;
    if (index === 0) upButton.disabled = true;
    upButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onMoveStep(index, index - 1);
    });

    const downButton = el('button', {
      class: 'step-action quiet step-move',
      type: 'button',
      text: '↓',
      'aria-label': `把第 ${index + 1} 步下移`,
      title: '下移一步',
    }) as HTMLButtonElement;
    if (index === total - 1) downButton.disabled = true;
    downButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onMoveStep(index, index + 1);
    });

    const deleteButton = el('button', {
      class: 'step-action danger',
      type: 'button',
      text: '✕ 删除',
      title: '删除这一步（可用 Ctrl+Z / 撤销恢复）',
    });
    deleteButton.addEventListener('click', (event) => {
      event.stopPropagation();
      deps.onDeleteStep(step.id);
    });

    const actionNodes: Node[] = [solveButton, redirectButton, previewButton];
    if (deps.onCaptureCamera) {
      const captureBtn = el('button', {
        class: 'step-action quiet',
        type: 'button',
        text: '📷 存当前视角',
        title: '把三维视口里当前手动调好的视角与透明/高亮状态存入这一步',
      });
      captureBtn.addEventListener('click', (event) => {
        event.stopPropagation();
        deps.onCaptureCamera?.(step.id);
      });
      actionNodes.push(captureBtn);
    }
    actionNodes.push(duplicateButton, upButton, downButton, deleteButton);

    const actions = el('div', { class: 'step-actions' }, actionNodes);

    const children: Node[] = [header, summary, intentSelect, narration, durationRow, transitionRow, motionRow, actions];
    const failure = deps.failureInfo(step.id);
    if (failure) children.push(renderFailure(step, failure));

    const row = el('div', {
      class: `step-row${active ? ' active' : ''}${expanded ? '' : ' is-collapsed'}`,
      'data-step-id': step.id,
      'data-solve': step.solve,
      draggable: 'true',
      title: '点击选中；拖动卡片可调整顺序',
    }, children);

    row.addEventListener('dragstart', (event) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.tagName === 'BUTTON')) {
        event.preventDefault();
        return;
      }
      draggedIndex = index;
      row.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(index));
      }
    });
    row.addEventListener('dragover', (event) => {
      if (draggedIndex === null || draggedIndex === index) return;
      event.preventDefault();
      row.classList.add('is-drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('is-drag-over'));
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      row.classList.remove('is-drag-over');
      if (draggedIndex !== null && draggedIndex !== index) {
        const from = draggedIndex;
        draggedIndex = null;
        deps.onMoveStep(from, index);
      }
    });
    row.addEventListener('dragend', () => {
      draggedIndex = null;
      row.classList.remove('is-dragging');
      listHost.querySelectorAll('.is-drag-over').forEach((elNode) => elNode.classList.remove('is-drag-over'));
    });

    row.addEventListener('click', () => deps.onSelectStep(step.id));
    return row;
  }

  /**
   * 失败区（FR-19 的界面形态）。
   *
   * **这块区域的存在本身就是论文的论点之一。** 竞品在求解/匹配失败时通常
   * 「静默产出劣质结果」，用户看到的是一个看起来正常、实际不达标的画面，
   * 且**没有任何线索知道它不达标**。这里反过来：把「哪条约束没满足、实测多少、
   * 要求多少、可以怎么办」全部摊开。
   *
   * 注意：失败区**不参与折叠**。折叠是为了让正常步骤变紧凑，而失败步骤恰恰是
   * 最需要被看见的那一步——把它一起收起来，等于把 FR-19 的整个论点藏起来。
   */
  function renderFailure(
    step: StoryboardStep,
    info: { conflicts: ConstraintConflict[]; remedies: string[]; note: string },
  ): HTMLElement {
    const conflictItems = info.conflicts.map((c) =>
      el('li', { class: 'conflict-item' }, [
        el('strong', { text: c.measure }),
        el('span', { class: 'conflict-detail', text: `实测 ${formatNumber(c.achieved)}，要求 ${c.required}` }),
        c.note ? el('p', { class: 'conflict-note', text: c.note }) : el('span'),
      ]),
    );

    const remedyItems = info.remedies.map((r) => el('li', { text: r }));

    // 「换一个同类构件试试」——失败后最常见、也最有效的下一步
    const candidates = deps.candidates(step.id);
    const candidateArea = candidates.length > 0
      ? el('div', { class: 'candidate-area' }, [
          el('span', { class: 'candidate-label', text: '可换的同类构件：' }),
          el('div', { class: 'candidate-chips' }, candidates.slice(0, 6).map((id) => {
            const chip = el('button', { class: 'candidate-chip', type: 'button', text: deps.labelOf(id), title: id });
            chip.addEventListener('click', (event) => {
              event.stopPropagation();
              deps.onSelectStep(step.id);
              // ★ 传 chip 自己的构件 ID，而不是让命令层另挑一个
              deps.onRedirectStep(step.id, id);
            });
            return chip;
          })),
        ])
      : el('span');

    return el('div', { class: 'failure-box', role: 'alert' }, [
      el('div', { class: 'failure-head' }, [
        el('strong', { text: step.solve === 'failed' ? '⚠ 求解未通过' : '⚠ 需要重算' }),
        el('span', { class: 'failure-note', text: info.note }),
      ]),
      conflictItems.length > 0
        ? el('div', {}, [
            el('div', { class: 'failure-subtitle', text: '未满足的约束' }),
            el('ul', { class: 'conflict-list' }, conflictItems),
          ])
        : el('span'),
      remedyItems.length > 0
        ? el('div', {}, [
            el('div', { class: 'failure-subtitle', text: '可以尝试' }),
            el('ul', { class: 'remedy-list' }, remedyItems),
          ])
        : el('span'),
      candidateArea,
    ]);
  }

  return { root, render, revealActive };
}

/** CSS 属性选择器里的 id 转义：构件 id 含 `@` `/` `__` 等字符。 */
function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value);
  return value.replace(/["\\]/g, '\\$&');
}

/** 数字格式化：整数不带小数点，小数保留 3 位。 */
function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return Number.isInteger(n) ? String(n) : n.toFixed(3);
}
