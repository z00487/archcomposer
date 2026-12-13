/**
 * L5 界面层 · M14 构件检查器（视觉操作 + 示范录制控制 + 模型加载）
 *
 * 依据：《项目概要设计文档》§4.1 的 M14、§6.1（示范录制的入口）、FR-11。
 *
 * **这一个面板同时是「编排模式」与「示范模式」的操作台**：
 *  - 编排模式下，透明度/高亮/隐藏直接改当前步骤的视觉状态；
 *  - 示范模式下，同样的操作被 M5 记录成 `DemoAction`。
 *
 * **为什么不在界面上区分两个模式**：因为作者的动作是**一样的**——他就是在调构件。
 * 让他在模式间切换只会增加认知负担。差别由「是否在录制」这个开关决定，
 * 由 L4 的命令层处理。
 */
import type { SelectionStore } from '../../app/stores/stores.ts';
import type { ComponentId } from '../../domain/types/component.ts';
import type { ImportReport, LoadFailure } from '../../runtime/model/external-file.ts';
import type { BuiltinModelId } from '../../runtime/model/builtin.ts';
import { BUILTIN_MODELS } from '../../runtime/model/builtin.ts';
import { el, fill } from '../components/dom.ts';

export interface InspectorDeps {
  selection: SelectionStore;
  labelOf(id: ComponentId): string;
  idOf(id: ComponentId): string;
  /** 当前选中构件的语义摘要（类型/部位），由 L2 提供 */
  semanticsOf(id: ComponentId): { kind: string; part: string; warnings: string[] } | null;

  onOpacity(value: number): void;
  onToggleHighlight(): void;
  onToggleVisible(): void;
  onRestore(): void;

  /** 示范录制 */
  isRecording(): boolean;
  onStartDemo(): void;
  onFinishDemo(): void;
  /** 示范时作者写的旁白（FR-13 的自然语言通道的输入） */
  demoNarration(): string;
  onDemoNarration(text: string): void;

  /** 模型加载 */
  onPickModel(file: File): void;
  /** 切到某个内置形制（厅堂 / 楼阁） */
  onSelectBuiltin(id: BuiltinModelId): void;
  /** 当前载入的是哪个内置形制；载入的是外部模型时为 null */
  currentBuiltin(): BuiltinModelId | null;

  /** 新建步骤（把当前视觉状态记入步骤） */
  onCommitToStep(): void;

  /** 存档（FR-10）：保存 / 打开 / 载入示例 */
  onSaveStoryboard(): void;
  onOpenStoryboard(file: File): void;
  onLoadExample(): void;
  /** 保存前的预估信息（「N 个步骤 · 约 M KB」）与阻断原因 */
  saveInfo(): { detail: string; blocked: string[] };

  /**
   * 模型导入的当前状态（读取中 / 成功报告 / 失败原因）。
   *
   * ★ 这一项是**这一版导入体验的核心**：第一版失败时只弹一句「请检查文件格式」，
   * toast 两秒后就消失了，界面上不留任何痕迹，作者只能靠回忆去猜哪里不对。
   * 现在失败原因与「该怎么办」留在面板里，直到下一次导入。
   *
   * 与 `saveInfo()` 同一套写法：面板不持有状态，每次 `render()` 去问。
   */
  importState(): ImportView;
}

/** 面板要画出来的导入状态。四种情形互斥。 */
export type ImportView =
  | { kind: 'idle' }
  | { kind: 'working'; text: string }
  | { kind: 'success'; report: ImportReport }
  | { kind: 'failure'; failure: LoadFailure };

export interface InspectorPanel {
  root: HTMLElement;
  render(): void;
  /** 从外部更新透明度滑块的显示（如预览某一步时） */
  setOpacityDisplay(value: number): void;
  setHighlightActive(active: boolean): void;
  setVisibilityLabel(visible: boolean): void;
  setDemoCount(text: string): void;
  /** 刷新存档区的信息与阻断提示 */
  setSaveInfo(info: { detail: string; blocked: string[] }): void;
}

export function createInspectorPanel(deps: InspectorDeps): InspectorPanel {
  const nameNode = el('div', { class: 'selected-name', id: 'selected-name', text: '尚未选择构件' });
  const typeNode = el('div', { class: 'muted', id: 'selected-type', text: '点击场景中的构件开始编辑' });

  const opacitySlider = el('input', {
    id: 'opacity',
    type: 'range',
    min: 10,
    max: 100,
    value: 100,
    disabled: true,
  }) as HTMLInputElement;
  const opacityValue = el('strong', { id: 'opacity-value', text: '100%' });

  const highlightButton = el('button', { class: 'action-button primary', id: 'highlight', type: 'button', disabled: true, text: '✦ 高亮构件' });
  const visibilityButton = el('button', { class: 'action-button', id: 'toggle-visible', type: 'button', disabled: true, text: '◉ 隐藏构件' });
  const restoreButton = el('button', { class: 'restore-button', id: 'restore', type: 'button', disabled: true, text: '恢复该构件默认状态' });

  const narrationInput = el('textarea', {
    id: 'demo-narration',
    class: 'narration-input',
    rows: '2',
    placeholder: '（可选）用一句话描述这一步想讲什么，如「强调这根柱子」',
    'aria-label': '示范旁白',
  }) as HTMLTextAreaElement;
  const demoButton = el('button', { class: 'apply-button', id: 'demo-toggle', type: 'button', text: '● 开始示范录制' });
  const demoCount = el('span', { class: 'demo-count', id: 'demo-count', text: '' });

  const commitButton = el('button', { class: 'quiet-button', id: 'commit-step', type: 'button', text: '把当前视觉状态记入新步骤' });

  const fileInput = el('input', {
    id: 'model-file',
    type: 'file',
    // ★ 只接受 .glb / .gltf。这一栏与 `loadExternalModel()` 里的扩展名检查
    //   必须一致：文件框放行、代码拒绝（或反过来）会让作者以为「换了格式就好了」。
    //   MIME 一并写上，因为某些系统从「最近文件」里选时只按 MIME 过滤。
    accept: '.glb,.gltf,model/gltf-binary,model/gltf+json',
    hidden: true,
  }) as HTMLInputElement;
  const uploadLabel = el('label', { class: 'upload-button', for: 'model-file', text: '＋ 选择 GLB / GLTF 文件' });

  /** 导入状态区：进度 / 成功报告 / 失败原因，三者共用这一个宿主。 */
  const importHost = el('div', { id: 'import-report', class: 'import-host', role: 'status', 'aria-live': 'polite' });

  /**
   * 内置形制切换区。
   *
   * ★ **为什么把「切换形制」放在「导入自定义模型」之上**：两者其实是同一件事的
   *   两个入口（都是「换一个模型」），但内置形制是**一键、零风险、随时可切回**的，
   *   而导入是**不可逆的**（换了就回不到刚才那个内置形制，除非再点一次）。
   *   把零风险的放在前面，作者才愿意先点一下看看楼阁长什么样。
   */
  const builtinHost = el('div', { id: 'builtin-models', class: 'builtin-host' });

  // 按钮在创建时就绑好事件（面板不重新创建按钮，只切 `is-active`）——
  // 与 `render()` 里重建整个列表相比，这样按钮的焦点与 DOM 身份在刷新之间保持稳定。
  const builtinButtons = new Map<BuiltinModelId, HTMLButtonElement>();
  for (const model of BUILTIN_MODELS) {
    const button = el('button', {
      class: 'builtin-button',
      type: 'button',
      'data-builtin': model.id,
    }) as HTMLButtonElement;
    button.append(
      el('strong', { text: model.buttonLabel }),
      el('span', { class: 'builtin-blurb', text: model.blurb }),
    );
    button.addEventListener('click', () => deps.onSelectBuiltin(model.id));
    builtinButtons.set(model.id, button);
    builtinHost.append(button);
  }

  // ── 存档区（FR-10）──────────────────────────────────────────
  const saveButton = el('button', { class: 'apply-button', id: 'save-storyboard', type: 'button', text: '⤓ 保存分镜' });
  const saveInfoNode = el('p', { class: 'muted small', id: 'save-info', text: '' });
  const saveBlockNode = el('ul', { class: 'save-block-list', id: 'save-block', hidden: true });
  const openInput = el('input', {
    id: 'storyboard-file',
    type: 'file',
    accept: '.json,application/json',
    hidden: true,
  }) as HTMLInputElement;
  const openLabel = el('label', { class: 'upload-button', for: 'storyboard-file', text: '打开分镜文件' });
  const exampleButton = el('button', { class: 'quiet-button', id: 'load-example', type: 'button', text: '载入示例分镜' });

  opacitySlider.addEventListener('input', () => {
    deps.onOpacity(Number(opacitySlider.value) / 100);
  });
  highlightButton.addEventListener('click', () => deps.onToggleHighlight());
  visibilityButton.addEventListener('click', () => deps.onToggleVisible());
  restoreButton.addEventListener('click', () => deps.onRestore());
  narrationInput.addEventListener('input', () => deps.onDemoNarration(narrationInput.value));
  demoButton.addEventListener('click', () => {
    if (deps.isRecording()) deps.onFinishDemo();
    else deps.onStartDemo();
  });
  commitButton.addEventListener('click', () => deps.onCommitToStep());
  saveButton.addEventListener('click', () => deps.onSaveStoryboard());
  exampleButton.addEventListener('click', () => deps.onLoadExample());
  openInput.addEventListener('change', () => {
    const file = openInput.files?.[0];
    if (file) deps.onOpenStoryboard(file);
    openInput.value = '';
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) deps.onPickModel(file);
    fileInput.value = '';
  });

  const root = el('div', {}, [
    el('section', { class: 'side-section selected-section' }, [
      el('div', { class: 'section-title' }, [
        el('strong', { text: '当前构件' }),
        el('span', { class: 'live-label', text: 'LIVE' }),
      ]),
      nameNode,
      typeNode,
      el('div', { class: 'control-block' }, [
        el('div', { class: 'control-label' }, [
          el('label', { for: 'opacity', text: '透明度' }),
          opacityValue,
        ]),
        opacitySlider,
        el('div', { class: 'range-ends' }, [el('span', { text: '更透明' }), el('span', { text: '不透明' })]),
      ]),
      el('div', { class: 'action-grid' }, [highlightButton, visibilityButton]),
      restoreButton,
    ]),
    el('section', { class: 'side-section demo-section' }, [
      el('div', { class: 'section-title' }, [
        el('strong', { text: '示范录制' }),
        demoCount,
      ]),
      el('p', { class: 'muted small', text: '点「开始示范录制」，然后像平时一样选构件、转相机、调透明度。结束后系统会从你的操作里推断意图，交给你确认。' }),
      el('div', { class: 'control-label' }, [
        el('label', { for: 'demo-narration', text: '旁白 / 意图描述' }),
        el('span', { class: 'muted small', text: '参与推断' }),
      ]),
      narrationInput,
      demoButton,
      commitButton,
    ]),
    el('section', { class: 'side-section save-section' }, [
      el('div', { class: 'section-title' }, [el('strong', { text: '分镜存档' })]),
      saveInfoNode,
      saveBlockNode,
      saveButton,
      el('div', { class: 'action-grid' }, [openLabel, exampleButton]),
      openInput,
    ]),
    el('section', { class: 'side-section model-section' }, [
      el('div', { class: 'section-title' }, [el('strong', { text: '内置模型' })]),
      el('p', {
        class: 'muted small',
        text: '两个形制共用同一套命名规范与语义体系，可以随时切换。切换会重新载入模型，当前未保存的分镜可能与之不匹配（系统会提示）。',
      }),
      builtinHost,
      el('div', { class: 'section-title', style: 'margin-top:14px' }, [el('strong', { text: '加载自定义模型' })]),
      el('p', {
        class: 'muted small',
        text: '导入本地 .glb / .gltf，用来替换内置模型。模型名必须遵循《命名与语义标注规范》才能被识别成语义（斗拱、柱子…）；外部模型的构件名几乎都不合规范，因此语义会如实显示为 unknown，而不会猜一个标签。',
      }),
      uploadLabel,
      fileInput,
      importHost,
    ]),
  ]);

  function render(): void {
    const state = deps.selection.get();
    const id = state.selectedId;
    const enabled = id !== null;

    opacitySlider.disabled = !enabled;
    highlightButton.disabled = !enabled;
    visibilityButton.disabled = !enabled;
    restoreButton.disabled = !enabled;

    if (!id) {
      nameNode.textContent = '尚未选择构件';
      typeNode.textContent = '点击场景中的构件开始编辑';
    } else {
      const semantics = deps.semanticsOf(id);
      nameNode.textContent = deps.labelOf(id);
      typeNode.textContent = semantics
        ? `${semantics.kind === 'unknown' ? 'unknown（不在词表内）' : semantics.kind} · ${semantics.part || '无定位词'}`
        : '';
      typeNode.title = semantics?.warnings.join('\n') ?? '';
    }

    const recording = deps.isRecording();
    demoButton.textContent = recording ? '■ 结束示范并推断意图' : '● 开始示范录制';
    demoButton.classList.toggle('is-recording', recording);

    const importState = deps.importState();
    fill(importHost, importState.kind === 'idle' ? [] : [renderImportState(importState)]);

    // 形制按钮的高亮态。
    //
    // ★ **载入外部模型时，两个内置按钮都不高亮**（`currentBuiltin()` 返回 null）。
    //   这一点必须如实呈现——若让上一个内置形制继续亮着，作者会以为「现在是厅堂 +
    //   我刚导入的东西」，而实际场上只剩导入的那个模型。
    const activeBuiltin = deps.currentBuiltin();
    for (const [id, button] of builtinButtons) {
      const active = id === activeBuiltin;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }
  }

  // ── 导入状态的呈现 ──────────────────────────────────────────
  //
  // ★ 三种情形各有各的用途，不是同一个框换文案：
  //   - working：长文件读取期间界面必须**持续说明在做什么**，否则看起来就是卡死；
  //   - success：把「导入那一刻的四个事实」（原始尺寸、缩放、命名结论、耗时）
  //     留下来。作者据此判断「我下次要不要改导出设置」，而不是重新导入一遍去观察；
  //   - failure：**结论 + 该怎么办**两句都留着。只留结论等于让作者去搜索引擎。
  function renderImportState(state: ImportView): Node {
    // idle 在调用处就被挡掉了（不渲染任何东西）。这里保留一个窄化分支，
    // 而不是把类型改成「非 idle」——那样调用处的联合判断就得手写类型断言，
    // 而断言一旦与实际不符，编译期就再也拦不住「idle 掉进成功分支」这类错误。
    if (state.kind === 'idle') return el('span', { class: 'studio-empty' });

    if (state.kind === 'working') {
      return el('p', { class: 'import-note import-note-working', text: state.text });
    }

    if (state.kind === 'failure') {
      return el('div', { class: 'import-note import-note-fail', role: 'alert' }, [
        el('strong', { text: '导入失败' }),
        el('p', { class: 'import-line', text: state.failure.message }),
        el('p', { class: 'import-line import-hint', text: state.failure.hint }),
      ]);
    }

    const report = state.report;
    const rows: Node[] = [
      el('strong', { text: `已导入 ${report.fileName}` }),
      el('p', { class: 'import-line', text: report.nameHeadline }),
    ];

    // 只在实际做过缩放时才提这件事。「原尺寸 33.4 m、已缩放到 12 m」是作者
    // 最需要看到的一行——否则他会以为「这个模型本来就这么小」。
    if (report.originalMaxDimension > 0) {
      const resized = Math.abs(report.scale - 1) > 0.02;
      rows.push(
        el('p', {
          class: 'import-line',
          text: resized
            ? `原始最长边 ${report.originalMaxDimension.toFixed(1)} m，已按比例缩放到 ${report.targetMaxDimension} m 并对齐地面（与内置厅堂同一尺度）。`
            : `最长边 ${report.originalMaxDimension.toFixed(1)} m，尺寸已在合适量级，未做缩放。`,
        }),
      );
    }

    if (report.unknownKindWords.length > 0) {
      rows.push(
        el('p', {
          class: 'import-line',
          text: `词表外的类型词：${report.unknownKindWords.join('、')}。按规范 §5.3，解析是宽容的——模型照常加载，只是这些构件的语义为 unknown、无法参与「同类替换」。`,
        }),
      );
    }

    rows.push(
      el('p', {
        class: 'import-line import-meta',
        text: `${(report.fileSize / 1048576).toFixed(1)} MB · 去重后 ${report.distinctWarningCount} 条命名说明 · 耗时 ${report.elapsedMs} ms`,
      }),
    );

    return el('div', { class: 'import-note import-note-ok' }, rows);
  }

  function setOpacityDisplay(value: number): void {
    opacitySlider.value = String(Math.round(value * 100));
    opacityValue.textContent = `${Math.round(value * 100)}%`;
  }

  function setHighlightActive(active: boolean): void {
    highlightButton.classList.toggle('is-active', active);
  }

  function setVisibilityLabel(visible: boolean): void {
    visibilityButton.textContent = visible ? '◉ 隐藏构件' : '◉ 显示构件';
  }

  function setDemoCount(text: string): void {
    demoCount.textContent = text;
  }

  /// 存档区的信息。**有 error 时保存按钮被禁用**——这是 §4.5「error 阻断、warning 放行」的界面落实
  function setSaveInfo(info: { detail: string; blocked: string[] }): void {
    saveInfoNode.textContent = info.detail;
    const hasBlock = info.blocked.length > 0;
    saveButton.disabled = hasBlock;
    saveBlockNode.hidden = !hasBlock;
    if (hasBlock) {
      saveBlockNode.replaceChildren(
        ...info.blocked.map((message) => el('li', { text: message })),
      );
    } else {
      saveBlockNode.replaceChildren();
    }
  }

  return { root, render, setOpacityDisplay, setHighlightActive, setVisibilityLabel, setDemoCount, setSaveInfo };
}
