/**
 * 应用入口 —— **只负责装配**（《项目概要设计文档》§7.3）
 *
 * 本文件曾经把 UI 骨架、场景装配、拾取、特效全写在一起（约 280 行）。
 * 现在它的职责收窄到三件事：
 *
 *   1. 创建各层实例；
 *   2. 把依赖接起来（L4 的 CommandContext、L5 各面板的 deps）；
 *   3. 订阅 Store，把状态变化映射成界面重绘。
 *
 * **一条纪律：本文件不写业务逻辑。** 判「红色」是为了什么、什么时候标 stale、
 * 求解失败了怎么办——这些都在 L3/L4 里，这里只把结果呈现出去。
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

import './style.css';

// L1
import { clonePose } from './core/math.ts';

// L2
import { buildModelGroup, type GeometryFile } from './runtime/generated-model.ts';
import { registerModel, toSceneSummary, searchComponents } from './runtime/model/registry.ts';
import { normalizeExternalModel, disposeModelTree } from './runtime/model/normalize.ts';
import { calibrateModelMaterials } from './runtime/model/material-calibrate.ts';
import {
  describeLoadFailure,
  fileExtension,
  inspectGlbBytes,
  inspectGltfText,
  inspectObjText,
  type LoadFailure,
} from './runtime/model/external-file.ts';
import { parseObjModel } from './runtime/model/obj-loader.ts';
import { parseBuildingNetLabelJson } from './runtime/model/buildingnet.ts';
import { Viewport, type LightingPreset } from './runtime/scene/viewport.ts';
import { EffectManager } from './runtime/effects/effects.ts';
import { Picker } from './runtime/picking/picker.ts';
import { DemoRecorder } from './runtime/demo/recorder.ts';

// L3
import { createDefaultRegistry } from './domain/solver/registry.ts';
import { analyzeDemo } from './domain/intent/rules.ts';
import { suggestRemedies, evaluateFidelity } from './domain/fidelity/fidelity.ts';
import type { ConstraintConflict } from './domain/types/solver.ts';
import type { Storyboard } from './domain/types/storyboard.ts';
import {
  modelPrefixFromFileName,
  summarizeNameReport,
  type NameReportSummary,
} from './domain/naming/naming.ts';
import { orbitMotion } from './domain/types/motion.ts';
import { parseEditInstruction } from './domain/language/instructions.ts';
import { parseEditWithLlm } from './domain/language/llm-editor.ts';
import { diagnoseFeedback } from './domain/language/feedback.ts';
import {
  builtinById,
  builtinByPrefix,
  commitBuiltinLoad,
  type BuiltinModelId,
} from './runtime/model/builtin.ts';
import {
  DEFAULT_SHOWCASE_ID,
  showcaseById,
  showcaseByPrefix,
  type ShowcaseModelId,
} from './runtime/model/showcase.ts';
import { applyExternalSemantics, applyShowcaseSemantics } from './runtime/model/semantic-mapper.ts';

// L4
import { createAppStores, activeStep } from './app/stores/stores.ts';
import * as cmd from './app/commands/commands.ts';
import { computeContextIds } from './domain/solver/context.ts';
import { createPlaybackController } from './app/playback/playback.ts';
import { createSpeechNarrator } from './app/playback/narrator.ts';
import { downloadStoryboard, readStoryboardFile, loadExampleStoryboard, estimateSize } from './app/io/io.ts';
import { generateDraft } from './app/generate/generate.ts';
import { loadLlmSettings, saveLlmSettings } from './app/llm/settings-store.ts';
import { createLlmComplete, DEFAULT_LLM_SETTINGS, probeLlmProxy } from './app/llm/client.ts';

// L5
import { byId, fill } from './ui/components/dom.ts';
import { createComponentPanel, createSemanticsView } from './ui/panels/component-panel.ts';
import { createStepPanel } from './ui/panels/step-panel.ts';
import { createInspectorPanel, type ImportView } from './ui/panels/inspector-panel.ts';
import { createStudioPanel } from './ui/panels/studio-panel.ts';
import { createSettingsPanel } from './ui/panels/settings-panel.ts';
import { createTimeline } from './ui/timeline/timeline.ts';
import { createIntentDialog } from './ui/intent/intent-dialog.ts';
import type { BuildingNetBrowserView } from './ui/panels/inspector-panel.ts';

// ── 1. 界面骨架 ─────────────────────────────────────────────────

const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
  <header class="topbar">
    <div class="brand-mark" aria-hidden="true">A</div>
    <div class="brand-copy">
      <strong>ArchComposer</strong>
      <span class="brand-badge">STUDIO</span>
      <span id="scene-subtitle">正在载入建筑场景…</span>
    </div>
    <div class="top-meta">
      <span class="meta-pill" id="object-count">构件 0</span>
      <span class="meta-warn" id="dirty-indicator"></span>
    </div>
    <div class="top-actions">
      <div class="top-status"><i></i> <span id="model-status">准备场景中…</span></div>
      <div class="shortcut-wrap">
        <button id="shortcut-toggle" class="studio-ghost-btn" type="button" aria-expanded="false" aria-controls="shortcut-popover">快捷键</button>
        <div id="shortcut-popover" class="shortcut-popover" hidden>
          <strong>视口与导演快捷键</strong>
          <div><span>旋转 / 平移 / 缩放</span><kbd>左键 / 右键 / 滚轮</kbd></div>
          <div><span>拾取目标构件</span><kbd>左键单击</kbd></div>
          <div><span>播放 / 暂停分镜</span><kbd>Space</kbd></div>
          <div><span>重置机位视角</span><kbd>R</kbd></div>
          <div><span>取消选中 / 关弹层</span><kbd>Esc</kbd></div>
        </div>
      </div>
    </div>
  </header>
  <main class="workspace">
    <section class="viewport-panel">
      <div id="viewport" class="viewport">
        <div id="viewport-slate" class="viewport-slate" hidden>
          <span id="slate-badge" class="slate-badge"></span>
          <strong id="slate-title"></strong>
        </div>
        <div class="viewport-tools" role="toolbar" aria-label="视角预设、日照与参考选项">
          <button class="viewport-tool" type="button" data-view="south" title="正南立面">南</button>
          <button class="viewport-tool" type="button" data-view="east" title="东侧立面">东</button>
          <button class="viewport-tool" type="button" data-view="north" title="正北背面">北</button>
          <button class="viewport-tool" type="button" data-view="west" title="西侧立面">西</button>
          <button class="viewport-tool" type="button" data-view="top" title="顶部俯视">顶</button>
          <span class="tool-sep" aria-hidden="true"></span>
          <button class="viewport-tool is-active" type="button" data-lighting="day" title="晴朗建筑日光">晴日</button>
          <button class="viewport-tool" type="button" data-lighting="sunset" title="暖金黄昏斜阳">黄昏</button>
          <button class="viewport-tool" type="button" data-lighting="studio" title="展示棚柔光">棚拍</button>
          <span class="tool-sep" aria-hidden="true"></span>
          <button class="viewport-tool" type="button" id="toggle-ao" aria-pressed="false" title="开启或关闭环境光遮蔽 (GTAO)">AO</button>
          <label class="viewport-tool viewport-xray-toggle" title="遮挡构件半透明时叠加 X 光边缘透视轮廓">
            <input id="toggle-xray" type="checkbox" checked />
            <span>X 光透视</span>
          </label>
          <button id="reset-camera" class="viewport-tool" type="button" title="重置视角 (R)">⟲ 重置</button>
          <button class="viewport-tool" type="button" id="toggle-grid" aria-pressed="false" title="显示或隐藏地面网格">网格</button>
        </div>
        <div id="selection-hud" class="selection-hud" hidden>
          <div class="selection-hud-info">
            <strong id="hud-name"></strong>
            <span id="hud-kind" class="hud-pill"></span>
          </div>
          <div class="selection-hud-actions">
            <button id="hud-highlight" class="hud-btn" type="button">✦ 高亮</button>
            <button id="hud-hide" class="hud-btn" type="button">◉ 隐藏</button>
            <button id="hud-add-step" class="hud-btn primary" type="button">＋ 建镜头</button>
          </div>
        </div>
        <div id="viewport-subtitle" class="viewport-subtitle" hidden>
          <div class="subtitle-meta">
            <span id="subtitle-step-badge" class="subtitle-badge"></span>
            <span id="subtitle-step-title" class="subtitle-title"></span>
          </div>
          <p id="subtitle-text" class="subtitle-text"></p>
          <div class="subtitle-progress-track">
            <div id="subtitle-progress-bar" class="subtitle-progress-bar"></div>
          </div>
        </div>
        <div id="loading" class="loading">正在构建三维建筑舞台…</div>
        <div id="toast" class="toast"></div>
      </div>
      <div id="timeline-host"></div>
    </section>
    <div class="rail-resizer" id="rail-resizer" role="separator" aria-orientation="vertical"
         aria-label="拖动调整右侧面板宽度" tabindex="0"></div>
    <aside class="side-panel">
      <div class="tabs" role="tablist">
        <button class="tab-button active" data-tab="studio" type="button" role="tab">编创台</button>
        <button class="tab-button" data-tab="steps" type="button" role="tab">分镜 <span class="tab-badge" id="tab-badge-steps" hidden>0</span></button>
        <button class="tab-button" data-tab="components" type="button" role="tab">构件 <span class="tab-badge" id="tab-badge-components" hidden>0</span></button>
        <button class="tab-button" data-tab="model" type="button" role="tab">场景库</button>
      </div>
      <div class="tab-panel" data-panel="studio" id="panel-studio"></div>
      <div class="tab-panel" data-panel="steps" id="panel-steps" hidden></div>
      <div class="tab-panel" data-panel="components" id="panel-components" hidden></div>
      <div class="tab-panel" data-panel="model" id="panel-model" hidden></div>
    </aside>
  </main>
`;

const viewportHost = byId<HTMLDivElement>('viewport');
const loading = byId<HTMLDivElement>('loading');
const toastNode = byId<HTMLDivElement>('toast');

// ── 2. 各层实例 ─────────────────────────────────────────────────

const viewport = new Viewport(viewportHost);
const effects = new EffectManager();
const picker = new Picker();
const recorder = new DemoRecorder();
const registry = createDefaultRegistry();
const stores = createAppStores();

/** 作者为这次示范写的旁白。它参与意图推断（FR-13），是「状态差异」之外的第二条通道。 */
let demoNarrationText = '';

/**
 * 提示条。
 *
 * `tone` 决定底色：默认（中性）/ ok / warn / err。加这一层是因为原来所有 toast
 * 都是同一个深蓝底——「已保存」和「保存被阻断」长得一模一样，作者得把整句话
 * 读完才知道刚才那一下是成了还是败了。语气色让**结论先到眼睛**，文字随后。
 *
 * 判定仍然留在 L4/L5 的调用点上（哪一句话属于哪个语气），这个函数只负责画。
 */
let toastTimer = 0;
let toastHideTimer = 0;
type ToastTone = 'ok' | 'warn' | 'err' | undefined;

function toast(message: string, tone?: ToastTone): void {
  // 先撤掉上一次的收起过渡，否则连续两次提示会叠在一起
  window.clearTimeout(toastHideTimer);
  toastNode.classList.remove('is-ok', 'is-warn', 'is-err');
  toastNode.textContent = message;
  if (tone) toastNode.classList.add(`is-${tone}`);
  toastNode.classList.add('show');
  window.clearTimeout(toastTimer);
  // 失败类的提示留久一点：需要读的信息比「已保存」多
  const dwell = tone === 'err' || tone === 'warn' ? 4200 : 2600;
  toastTimer = window.setTimeout(() => {
    toastNode.classList.remove('show');
    // 收起动画走完再清颜色，避免淡出过程中底色突然跳回深蓝
    toastHideTimer = window.setTimeout(() => {
      toastNode.classList.remove('is-ok', 'is-warn', 'is-err');
    }, 220);
  }, dwell);
}

/** 宿主能力：L4 命令层通过它回调 L2/L5，而命令层本身不 import three。 */
const ctx: cmd.CommandContext = {
  stores,
  registry,
  effects,
  refOf(id) {
    const component = picker.byId(id);
    return component ? { id: component.id, semantics: component.semantics } : null;
  },
  labelOf(id) {
    const component = picker.byId(id);
    return component ? component.displayName : id;
  },
  applyCamera(pose) {
    viewport.setPose(pose);
    stores.camera.set((s) => ({ ...s, pose: clonePose(pose) }));
  },
  focusOn(id) {
    const component = picker.byId(id);
    if (!component) return;
    const { min, max } = component.aabb;
    viewport.setTarget([(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
  },
  toast,
};

// ── 3. L5 面板 ──────────────────────────────────────────────────

const semanticSearch = { query: '' };
let currentLabelOf = (id: string): string => id;

const componentPanel = createComponentPanel({
  selection: stores.selection,
  list: () => {
    const model = picker.model;
    if (!model) return [];
    return searchComponents(model, semanticSearch.query);
  },
  onPick: (id) => pickComponent(id),
  onSearch: (query) => {
    semanticSearch.query = query;
  },
  labelOf: (id) => currentLabelOf(id),
  statusOf: (id) => {
    const step = activeStep(stores.storyboard.get());
    if (step && step.target.form === 'single' && step.target.component.id === id) return '步骤目标';
    if (step && step.target.form === 'relation' && (step.target.from.id === id || step.target.to.id === id)) return '步骤目标';
    return '';
  },
});

const semanticsView = createSemanticsView();

const stepPanel = createStepPanel({
  storyboard: stores.storyboard,
  selection: stores.selection,
  scene: stores.scene,
  labelOf: (id) => currentLabelOf(id),
  onAddStep: () => {
    const stepId = cmd.addStepAndSolve(ctx);
    if (stepId) {
      const idx = stores.storyboard.get().storyboard.steps.findIndex((s) => s.id === stepId);
      if (idx >= 0) playback.previewStep(idx);
      refreshAll();
    }
  },
  onDeleteStep: (id) => {
    cmd.deleteStep(ctx, id);
    refreshAll();
  },
  onDuplicateStep: (id) => {
    cmd.duplicateStep(ctx, id);
    refreshAll();
  },
  onMoveStep: (from, to) => {
    cmd.moveStep(ctx, from, to);
    refreshAll();
  },
  onSelectStep: (id) => {
    cmd.setActiveStep(ctx, id);
    const step = activeStep(stores.storyboard.get());
    if (step?.camera) playback.previewStep(stores.storyboard.get().storyboard.steps.findIndex((s) => s.id === id));
    refreshAll();
  },
  onRedirectStep: (id, candidateId) => {
    // 指定了候选（点了失败区里的 chip）→ 就换成那一个；
    // 没指定（工具条上的按钮）→ 取排序第一的候选（命名规范 §7.3 的推荐顺序）
    let target = candidateId;
    if (!target) {
      const candidates = cmd.candidateCandidates(ctx, id);
      if (candidates.length === 0) {
        toast('没有找到可替换的同类构件', 'warn');
        return;
      }
      target = candidates[0];
    }
    const result = cmd.replaceWithSameKind(ctx, id, target);
    reportRedirect(result);
    refreshAll();
  },
  onSolveStep: (id) => {
    cmd.solveStep(ctx, id);
    refreshAll();
  },
  onPreviewStep: (id) => {
    const steps = stores.storyboard.get().storyboard.steps;
    playback.previewStep(steps.findIndex((s) => s.id === id));
    refreshAll();
  },
  onSetIntent: (id, kind) => {
    cmd.setManualIntent(ctx, id, kind as never);
    refreshAll();
  },
  onUpdateText: (id, patch) => {
    cmd.updateStepText(ctx, id, patch);
    refreshAll();
  },
  onSetMotion: (id, degrees) => {
    cmd.setStepMotion(ctx, id, degrees === null ? null : orbitMotion(degrees));
    refreshAll();
  },
  onSetMotionSpec: (id, motion) => {
    cmd.setStepMotion(ctx, id, motion);
    refreshAll();
  },
  onCaptureCamera: (id) => {
    if (cmd.updateStepCameraFromCurrent(ctx, id, viewport.getPose(), effects.capture())) {
      refreshAll();
    }
  },
  onEstimateDuration: (id) => {
    const step = stores.storyboard.get().storyboard.steps.find((s) => s.id === id);
    if (!step) return;
    const ms = cmd.estimateNarrationDurationMs(step.narration);
    cmd.updateStepText(ctx, id, { durationMs: ms });
    toast(`已按旁白字数设定时长为 ${(ms / 1000).toFixed(1)} 秒`, 'ok');
    refreshAll();
  },
  onUndo: () => {
    if (cmd.undoStoryboard(ctx)) refreshAll();
  },
  onRedo: () => {
    if (cmd.redoStoryboard(ctx)) refreshAll();
  },
  canUndo: () => cmd.canUndoStoryboard(ctx),
  canRedo: () => cmd.canRedoStoryboard(ctx),
  candidates: (id) => cmd.candidateCandidates(ctx, id),
  failureInfo: (id) => failureInfoOf(id),
});

const inspectorDeps: Parameters<typeof createInspectorPanel>[0] = {
  selection: stores.selection,
  labelOf: (id) => currentLabelOf(id),
  idOf: (id) => id,
  semanticsOf: (id) => {
    const component = picker.byId(id);
    if (!component) return null;
    const report = picker.model?.nameReport;
    const warnings = report?.entries.find((e) => e.nodeName === component.nodeName)?.warnings ?? [];
    return { kind: component.semantics.kind, part: component.semantics.part, warnings };
  },
  onOpacity: (value) => {
    const id = stores.selection.get().selectedId;
    if (!id) return;
    const component = picker.byId(id);
    if (!component) return;
    effects.setOpacity(component.object, value);
    if (recorder.recording) recorder.setOpacity(id, value);
    inspector.setOpacityDisplay(value);
  },
  onToggleHighlight: () => {
    const id = stores.selection.get().selectedId;
    if (!id) return;
    const component = picker.byId(id);
    if (!component) return;
    const enable = !effects.isHighlighted(component.object);
    effects.setHighlight(component.object, enable);
    if (recorder.recording) recorder.setHighlight(id, enable);
    inspector.setHighlightActive(enable);
  },
  onToggleVisible: () => {
    const id = stores.selection.get().selectedId;
    if (!id) return;
    const component = picker.byId(id);
    if (!component) return;
    const visible = !component.object.visible;
    effects.setVisible(component.object, visible);
    if (recorder.recording) recorder.setVisibility(id, visible);
    inspector.setVisibilityLabel(visible);
    componentPanel.render();
  },
  onRestore: () => {
    const id = stores.selection.get().selectedId;
    if (!id) return;
    const component = picker.byId(id);
    if (!component) return;
    effects.restore(component.object);
    selectComponent(id);
    toast('已恢复该构件的默认状态', 'ok');
  },
  isRecording: () => recorder.recording,
  demoNarration: () => demoNarrationText,
  onDemoNarration: (text) => {
    demoNarrationText = text;
  },
  onStartDemo: () => {
    recorder.start();
    stores.demo.set((s) => ({ ...s, recording: true, actionCount: 0, pending: null }));
    toast('示范录制已开始：选构件、转相机、调透明度，完成后点「结束示范」', 'ok');
    refreshAll();
  },
  onFinishDemo: () => {
    const outcome = recorder.stop(viewport.getPose());
    if (!outcome) return;
    const scene = stores.scene.get().summary;
    if (!scene) return;
    // ★ FR-13 的自然语言通道：把作者写的旁白一并交给推断，
    //   与「状态差异」这条通道并列——两条通道都进 signals，由打分统一权衡
    const bundle = analyzeDemo(outcome.outcome, scene, demoNarrationText);
    stores.demo.set((s) => ({ ...s, lastRecord: outcome.record }));
    cmd.finishDemo(ctx, { ...bundle, outcome: outcome.outcome });
    intentDialog.open({ ...bundle, outcome: outcome.outcome });
    refreshAll();
  },
  onPickModel: (file, companionLabel, extraFiles) => loadExternalModel(file, companionLabel, extraFiles),
  onSelectShowcase: (id) => loadShowcaseModel(id),
  currentShowcase: () => currentShowcaseId,
  onSelectBuiltin: (id) => loadBuiltinModel(id),
  currentBuiltin: () => currentBuiltinId,
  buildingNetState: () => bnState,
  onSelectBuildingNet: (modelName) => loadBuildingNetModel(modelName),
  onSearchBuildingNet: (query) => searchBuildingNet(query),
  // 面板不自己持有导入状态，每次 render 来问一次（与 saveInfo() 同一套写法）
  importState: () => importView,

  // ── 存档（FR-10）────────────────────────────────────────────
  onSaveStoryboard: () => {
    const validation = cmd.validateCurrent(ctx);
    if (validation.errors.length > 0) {
      // §4.5：error 阻断保存，且必须把每一条都说清楚
      toast(`保存被阻断：${validation.errors[0]}`, 'err');
      refreshAll();
      return;
    }
    cmd.stampModelRef(ctx);
    const board = stores.storyboard.get().storyboard;
    downloadStoryboard(board);
    if (validation.warnings.length > 0) {
      toast(`已保存（有 ${validation.warnings.length} 条提示：${validation.warnings[0]}）`, 'warn');
    } else {
      toast(`已保存分镜「${board.title}」`, 'ok');
    }
  },
  onOpenStoryboard: (file) => {
    void readStoryboardFile(file).then((result) => {
      if (!result.ok || !result.storyboard) {
        toast(`打开失败：${result.errors[0] ?? '未知原因'}`, 'err');
        return;
      }
      adoptStoryboard(result.storyboard);
      if (result.warnings.length > 0) {
        toast(`已打开，但有 ${result.warnings.length} 条提示：${result.warnings[0]}`, 'warn');
      } else {
        toast(`已打开分镜「${result.storyboard.title}」`, 'ok');
      }
    });
  },
  onLoadExample: () => {
    const activeShowcase = currentShowcaseId ? showcaseById(currentShowcaseId) : null;
    const exampleName = activeShowcase?.promoStoryboard ?? '入口厅堂讲解.storyboard.json';
    void loadExampleStoryboard(exampleName).then((result) => {
      if (!result.ok || !result.storyboard) {
        toast(`示例分镜载入失败：${result.errors[0] ?? '未知原因'}`, 'err');
        return;
      }
      adoptStoryboard(result.storyboard);
      toast(`已载入分镜「${result.storyboard.title}」`, 'ok');
    });
  },
  saveInfo: () => {
    const validation = cmd.validateCurrent(ctx);
    const board = stores.storyboard.get().storyboard;
    const stats = derivedStats(board.steps);
    return {
      detail: `${stats.total} 个步骤 · 已求解 ${stats.solved} / 待重算 ${stats.stale} / 失败 ${stats.failed} · 约 ${(estimateSize(board) / 1024).toFixed(1)} KB`,
      blocked: validation.errors,
    };
  },
  onCommitToStep: () => {
    const stepId = cmd.commitCurrentViewToStep(ctx, viewport.getPose(), effects.capture());
    if (stepId) refreshAll();
  },
};

const inspector = createInspectorPanel(inspectorDeps);

const TTS_STORAGE_KEY = 'archcomposer.tts';
let savedTts = true;
try {
  savedTts = window.localStorage.getItem(TTS_STORAGE_KEY) !== 'false';
} catch {
  savedTts = true;
}
const narrator = createSpeechNarrator(savedTts);

const subtitleHost = byId<HTMLElement>('viewport-subtitle');
const subtitleBadge = byId<HTMLElement>('subtitle-step-badge');
const subtitleTitle = byId<HTMLElement>('subtitle-step-title');
const subtitleText = byId<HTMLElement>('subtitle-text');
const subtitleProgressBar = byId<HTMLElement>('subtitle-progress-bar');

function syncSubtitleHud(): void {
  const pb = stores.playback.get();
  const steps = stores.storyboard.get().storyboard.steps;
  if (!pb.playing || pb.index < 0 || pb.index >= steps.length) {
    subtitleHost.hidden = true;
    return;
  }
  const step = steps[pb.index];
  subtitleHost.hidden = false;
  subtitleBadge.textContent = `${String(pb.index + 1).padStart(2, '0')} / ${String(steps.length).padStart(2, '0')}`;
  subtitleTitle.textContent = step.title;
  subtitleText.textContent = step.narration || step.title;
}

const timeline = createTimeline({
  storyboard: stores.storyboard,
  playback: stores.playback,
  onPlay: () => {
    playback.play();
    refreshAll();
  },
  onPause: () => {
    playback.pause();
    refreshAll();
  },
  onStop: () => {
    playback.stop();
    refreshAll();
  },
  onSeek: (index) => {
    const step = stores.storyboard.get().storyboard.steps[index];
    if (step) cmd.setActiveStep(ctx, step.id);
    playback.previewStep(index);
    refreshAll();
  },
  ttsEnabled: () => narrator.isEnabled(),
  onToggleTts: () => {
    const next = !narrator.isEnabled();
    narrator.setEnabled(next);
    try {
      window.localStorage.setItem(TTS_STORAGE_KEY, String(next));
    } catch {
      /* 隐私模式忽略 */
    }
    timeline.render();
    toast(next ? '已开启播放语音讲解' : '已切换为静音字幕播放', 'ok');
  },
});

const playback = createPlaybackController({
  playback: stores.playback,
  camera: stores.camera,
  storyboard: stores.storyboard,
  effects,
  viewport,
  scene: () => stores.scene.get().summary,
  narrator,
  onProgress: (progress) => {
    subtitleProgressBar.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
  },
});

// 播放途中用户主动拖拽或滚轮缩放时，立即自动暂停播放并将镜头控制权交还鼠标
viewport.onUserInteract(() => {
  if (playback.isPlaying()) playback.pause();
});

const intentDialog = createIntentDialog({
  onAccept: (prediction) => {
    cmd.acceptPrediction(ctx, prediction);
    intentDialog.close();
    refreshAll();
  },
  onManual: (kind) => {
    // 「手动选择」这条路：直接给当前选中构件建一个新步骤
    cmd.addStepFromSelection(ctx);
    const steps = stores.storyboard.get().storyboard.steps;
    const newest = steps[steps.length - 1];
    if (newest) {
      cmd.setManualIntent(ctx, newest.id, kind as never);
      cmd.solveStep(ctx, newest.id);
    }
    intentDialog.close();
    refreshAll();
  },
  onSkip: () => {
    intentDialog.close();
    toast('已跳过意图指定，可稍后在步骤面板里选择', 'warn');
    refreshAll();
  },
});


// ── 生成 / 语言编创面板（PPT 第 3 页「01 生成 · 03 编辑」）────────

/**
 * 面板的 deps 里有**六条**回调，它们共同回答一个问题：
 * 「作者说了一句话之后，从解析到落库之间发生了什么？」
 *
 * 这里刻意把「解析」与「执行」分成两个动作，中间隔着界面上的确认：
 *  - `onParseInstruction` 只解析 → 写进 language store → 作者核对；
 *  - `onApplyParsed` 才真正执行。
 *
 * **为什么不一步到位直接执行**：自然语言指令必然有理解错的概率。一步到位意味着
 * 作者要先看着它改错、再自己撤销——撤销还得先想清楚「它刚才到底改了什么」。
 * 中间加一次确认，把纠错的成本从「撤销」降到「重说一句」。
 */
const studioPanel = createStudioPanel({
  generation: stores.generation,
  language: stores.language,

  onGenerate: (input) => {
    stores.generation.set((s) => ({ ...s, running: true, error: null }));
    void generateDraft(input, {
      scene: () => stores.scene.get().summary,
      settings: () => stores.settings.get().llm,
      modelLabel: () => stores.model.get().label,
      existingSteps: () =>
        stores.storyboard.get().storyboard.steps.map((st, idx) => ({
          index: idx + 1,
          title: st.title,
          targetId: st.target.form === 'single' ? st.target.component.id : st.target.from.id,
          intentKind: st.intent?.kind ?? 'EMPHASIZE',
          narration: st.narration,
        })),
    })
      .then((outcome) => {
        stores.generation.set(() => ({
          running: false,
          draft: outcome.draft,
          source: outcome.source,
          error: null,
        }));
      })
      .catch((err: unknown) => {
        // 生成通道内部已经把「网络失败」降级成规则生成；能走到这里的只有
        // 真正的程序性错误，因此如实报出来而不是吞掉
        stores.generation.set((s) => ({
          ...s,
          running: false,
          error: `生成失败：${err instanceof Error ? err.message : String(err)}`,
        }));
      });
  },

  onAdoptDraft: (draft) => {
    const outcome = cmd.adoptDraft(ctx, draft, { title: draft.title });
    // 被跳过的步骤 / 求解失败的步骤「必须让作者看见」，否则他会以为生成结果完整。
    // 报在生成区（草稿原来的位置）而不是别处：刚点完「采纳」的目光就在那里，
    // 报在隔着两段的面板下面等于没报。
    stores.generation.set(() => ({
      running: false,
      draft: null,
      source: '',
      error: outcome.needsAttention ? outcome.messages.join('；') : null,
    }));
    refreshAll();
  },

  onDiscardDraft: () => {
    stores.generation.set((s) => ({ ...s, draft: null, error: null }));
    refreshAll();
  },

  onParseInstruction: (text) => {
    const parseContext = {
      scene: stores.scene.get().summary,
      storyboard: stores.storyboard.get().storyboard,
      activeStepId: stores.storyboard.get().activeStepId,
      labelOf: (id: string) => currentLabelOf(id),
    };
    const useAi = Boolean(studioPanel.isUseLlmEnabled?.());
    if (!useAi) {
      const parsed = parseEditInstruction(text, parseContext);
      stores.language.set((s) => ({ ...s, parsed, outcomes: [] }));
      refreshAll();
      return;
    }

    studioPanel.setParseBusy?.(true);
    const complete = createLlmComplete(() => stores.settings.get().llm);
    void parseEditWithLlm(text, parseContext, complete, {
      selectedComponentId: stores.selection.get().selectedId,
      modelLabel: stores.model.get().label,
    })
      .then((parsed) => {
        stores.language.set((s) => ({ ...s, parsed, outcomes: [] }));
        refreshAll();
      })
      .catch(() => {
        const fallback = parseEditInstruction(text, parseContext);
        stores.language.set((s) => ({ ...s, parsed: fallback, outcomes: [] }));
        refreshAll();
      })
      .finally(() => {
        studioPanel.setParseBusy?.(false);
      });
  },

  onApplyParsed: () => {
    const parsed = stores.language.get().parsed;
    if (!parsed) return;
    const outcomes = cmd.applyInstructions(ctx, parsed.commands, {
      activeStepId: stores.storyboard.get().activeStepId,
    });
    stores.language.set((s) => ({
      ...s,
      parsed: null,
      outcomes: outcomes.map((o) => ({ ok: o.ok, message: o.message })),
    }));
    refreshAll();
  },

  onClearParsed: () => {
    stores.language.set((s) => ({ ...s, parsed: null, outcomes: [] }));
    refreshAll();
  },

  onFeedback: (text) => {
    const feedback = diagnoseFeedback(text, {
      scene: stores.scene.get().summary,
      storyboard: stores.storyboard.get().storyboard,
      activeStepId: stores.storyboard.get().activeStepId,
    });
    stores.language.set((s) => ({ ...s, feedback, feedbackOutcomes: [] }));
    refreshAll();
  },

  onApplyDiagnosis: (index) => {
    const diagnosis = stores.language.get().feedback?.diagnoses[index];
    if (!diagnosis) return;
    const outcome = cmd.applyFeedback(ctx, diagnosis, {
      activeStepId: stores.storyboard.get().activeStepId,
    });
    // 写在**反馈区自己**的结果槽里（不是指令区那个），作者点完按钮立刻能看见
    stores.language.set((s) => ({
      ...s,
      feedbackOutcomes: [{ ok: outcome.ok, message: outcome.message }],
    }));
    refreshAll();
  },

  onQuickOrbit: (degrees) => {
    const step = activeStep(stores.storyboard.get());
    if (!step) {
      toast('请先在分镜里选中一个步骤', 'warn');
      return;
    }
    cmd.setStepMotion(ctx, step.id, orbitMotion(degrees));
    refreshAll();
  },
});

// ── 大模型设置面板 ───────────────────────────────────────────────

const settingsPanel = createSettingsPanel({
  settings: stores.settings,

  onSave: (patch) => {
    const current = stores.settings.get().llm;
    const next = { ...current, ...patch };
    const persisted = saveLlmSettings(next);
    stores.settings.set((s) => ({
      ...s,
      llm: next,
      // 保存后旧的探活结果就作废了（地址或 key 可能变了）
      proxyReachable: null,
      proxyHasKey: false,
      proxyNote: persisted
        ? '已保存。再「检测代理」确认一下连通性。'
        : '设置已生效，但没能写进浏览器本地存储（隐私模式？），刷新后会丢失。',
    }));
    refreshAll();
  },

  onProbe: () => {
    const endpoint = stores.settings.get().llm.endpoint;
    stores.settings.set((s) => ({ ...s, proxyNote: '正在检测…' }));
    void probeLlmProxy(endpoint).then((result) => {
      stores.settings.set((s) => ({
        ...s,
        llm:
          result.reachable && result.defaultModel && s.llm.model === DEFAULT_LLM_SETTINGS.model
            ? { ...s.llm, model: result.defaultModel }
            : s.llm,
        proxyReachable: result.reachable,
        proxyHasKey: result.hasServerKey,
        proxyNote: result.note,
        // ★ 把上游一起存下来：设置面板要显示「模型名 ↔ 上游」是否对得上。
        proxyUpstream: result.upstream,
        proxyDefaultModel: result.defaultModel,
      }));
      refreshAll();
    });
  },
});

// ── 4. 行为 ─────────────────────────────────────────────────────
function pickComponent(id: string | null): void {
  selectComponent(id);
  if (recorder.recording) {
    if (id) recorder.select(id);
    else recorder.deselect();
  }
}

function selectComponent(id: string | null): void {
  stores.selection.set((s) => ({ ...s, selectedId: id }));

  const component = id ? picker.byId(id) : null;
  if (component) {
    const material = (component.object as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    inspector.setOpacityDisplay(material?.opacity ?? 1);
    inspector.setHighlightActive(effects.isHighlighted(component.object));
    inspector.setVisibilityLabel(component.object.visible);
  }
  inspector.render();
}

/** 报告重定向的结果（FR-18 / FR-19 的界面反馈）。 */
function reportRedirect(result: { ok: boolean; fidelity: number; warnings: string[]; conflicts: string[] }): void {
  if (result.warnings.length > 0) {
    // 非同类构件的警告必须让用户看到（§6.2 步骤 ⑦）
    toast(result.warnings[0], 'warn');
    return;
  }
  if (result.ok) {
    toast(`已按原意图重解，保真度 ${Math.round(result.fidelity * 100)}%`, 'ok');
  } else if (result.conflicts.length > 0) {
    toast(`重解未通过：${result.conflicts[0]}`, 'err');
  }
}

/** 取出某步骤的失败详情（冲突清单 + 替代建议）。 */
function failureInfoOf(stepId: string): { conflicts: ConstraintConflict[]; remedies: string[]; note: string } | null {
  const step = stores.storyboard.get().storyboard.steps.find((s) => s.id === stepId);
  if (!step) return null;
  if (step.solve !== 'failed' && step.solve !== 'stale') return null;

  const scene = stores.scene.get().summary;
  const intent = step.intent;
  if (!scene || !intent) {
    return { conflicts: [], remedies: [], note: step.solveNote ?? '需要重算' };
  }

  // 用保真度模块重算一次当前状态的评估，拿到冲突清单与建议。
  // **注意这里不改任何数据**——只是「按当前机位（或默认机位）算一遍分数」。
  const pose = step.camera ?? viewport.getPose();
  const contextIds = computeContextIds(step.target, scene);
  const { report } = evaluateFidelity(
    { intent, target: step.target, pose, effects: step.effects, scene },
    contextIds,
  );
  return {
    conflicts: report.conflicts,
    remedies: suggestRemedies(report, scene, intent),
    note: step.solveNote ?? '需要重算',
  };
}

// ── 5. 模型加载 ─────────────────────────────────────────────────

/**
 * 当前已经挂进场景的模型根。切模型时要**先释放它**——否则显存只增不减，
 * 换几次模型之后浏览器会因为显存耗尽而整个页面崩掉（见 `disposeModelTree`）。
 */
let mountedRoot: THREE.Object3D | null = null;

/**
 * 注册一棵模型树并把所有下游状态刷新到「新模型」的状态。
 *
 * `label` 只写「这是什么模型」；**构件数与命名结论由本函数补上**，因为它们要等
 * `registerModel()` 跑完才知道。返回它们给调用方，是为了让外部导入那条路径能据此
 * 组装导入报告，**而不必自己再跑一遍 `registerModel`**——第一版就是那么写的，
 * 一次导入要把整棵树遍历两遍。
 */
function adoptModel(
  root: THREE.Object3D,
  prefix: string,
  label: string,
  keepOrigin: boolean,
  groundOffset = 0,
): { componentCount: number; summary: NameReportSummary } {
  // ★ 释放上一棵树。顺序很重要：**先摘掉、再释放**，否则正在渲染的那一帧
  //   会用到已经被 dispose 的几何（表现是场景闪一下黑或直接报 WebGL 错误）。
  if (mountedRoot && mountedRoot !== root) {
    viewport.detach(mountedRoot);
    const released = disposeModelTree(mountedRoot);
    mountedRoot = null;
    // 释放了多少个 mesh 值得记一笔：它既是「没泄漏」的证据，也是排查显存问题时的线索
    console.info(`[M1] 已释放上一个模型：${released} 个 mesh 的几何与材质`);
  }

  viewport.frame(root, keepOrigin, { groundOffset });
  mountedRoot = root;

  // 阴影必须逐 mesh 打开（默认 false 且不继承），否则整栋建筑贴在
  // 地上、屋檐与柱列之间没有明暗关系。外部 GLB 尤其明显——见
  // `Viewport.enableShadows()` 的说明。
  viewport.enableShadows(root);

  const model = registerModel(root, prefix, label, [viewport.ground]);
  effects.attach(model);
  picker.attach(model, effects);
  recorder.attach(model);

  const summary = summarizeNameReport(model.nameReport);
  const fullLabel = `${label} · ${model.components.length} 个构件`;

  stores.model.set(() => ({
    prefix: model.prefix,
    label: fullLabel,
    componentCount: model.components.length,
    nameWarningCount: model.nameReport.warnings.length,
    nameHeadline: summary.headline,
    distinctWarningCount: summary.distinctWarnings.length,
    unknownKindWords: summary.unknownKindWords,
    duplicateCount: model.nameReport.duplicates.length,
    ready: true,
  }));

  syncSceneSummary();
  byId<HTMLElement>('scene-subtitle').textContent = fullLabel;
  byId<HTMLElement>('object-count').textContent = `构件 ${model.components.length}`;

  const matchedShowcase = showcaseByPrefix(model.prefix);
  const matchedBuiltin = builtinByPrefix(model.prefix);
  const slateNode = byId<HTMLElement>('viewport-slate');
  const slateBadge = byId<HTMLElement>('slate-badge');
  const slateTitle = byId<HTMLElement>('slate-title');
  slateNode.hidden = false;
  if (matchedShowcase) {
    slateBadge.textContent = matchedShowcase.badge;
    slateTitle.textContent = matchedShowcase.title;
  } else if (matchedBuiltin) {
    slateBadge.textContent = matchedBuiltin.badge;
    slateTitle.textContent = matchedBuiltin.buttonLabel;
  } else {
    slateBadge.textContent = label.includes('BuildingNet') ? 'BuildingNet' : '自定义资产';
    slateTitle.textContent = label.replace(/\s*·\s*$/, '');
  }
  // ★ 顶栏显示的是**去重后的结论**，不是原始告警条数。
  //
  //   原始条数是构件数的倍数（5 个构件就能报出 26 条），摆一个「语义告警 26」
  //   给作者看，他既不知道是什么问题、也不知道该不该管。压成一句话之后是
  //   「5 个构件名都不在词表内」——同样诚实，但可读、可行动。
  byId<HTMLElement>('model-status').textContent =
    summary.distinctWarnings.length === 0
      ? `${model.components.length} 个构件 · 命名规范 ✓`
      : summary.headline.startsWith(`${model.components.length} 个构件`)
        ? summary.headline
        : `${model.components.length} 个构件 · ${summary.headline}`;
  loading.classList.add('hidden');

  selectComponent(null);

  // 加载报告里有重复构件名时**必须让用户知道**：重复名意味着 ID 会冲突，
  // 也就是「重定向时可能换错构件」（规范 §7.4 把重复列为阻断项）
  if (model.nameReport.duplicates.length > 0) {
    toast(`模型里有 ${model.nameReport.duplicates.length} 个重复构件名，稳定 ID 会冲突，请修正命名`, 'warn');
  }

  // 分镜与模型兼容性检查（支撑 C-3）
  const compatibility = cmd.checkCompatibility(ctx);
  if (!compatibility.compatible) {
    byId<HTMLElement>('dirty-indicator').textContent = '⚠ 当前分镜与模型不匹配';
    toast(compatibility.reason, 'warn');
  } else {
    byId<HTMLElement>('dirty-indicator').textContent = '';
  }

  refreshAll();
  return { componentCount: model.components.length, summary };
}

function syncSceneSummary(): void {
  const model = picker.model;
  if (!model) {
    stores.scene.set(() => ({ summary: null }));
    return;
  }
  stores.scene.set(() => ({ summary: toSceneSummary(model, viewport.aspect) }));
  stores.camera.set((s) => ({ ...s, aspect: viewport.aspect, pose: viewport.getPose() }));
}

/**
 * 当前载入的是哪个内置形制；载入外部模型后置 null。
 *
 * ★ **它必须与「场上真正站着的那棵树」同步，而不是与「作者点过哪个按钮」同步。**
 *   二者会在导入失败时分开：作者点了「楼阁」→ 载入失败 → 场上仍是厅堂，
 *   此时高亮必须是厅堂。因此这个变量只在 `adoptModel()` 成功之后才写。
 */
let currentBuiltinId: BuiltinModelId | null = null;
let currentShowcaseId: ShowcaseModelId | null = null;
let showcaseLoadToken = 0;

let sharedDracoLoader: DRACOLoader | null = null;
function createGltfLoader(): GLTFLoader {
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  }
  const loader = new GLTFLoader();
  loader.setDRACOLoader(sharedDracoLoader);
  return loader;
}

function loadShowcaseModel(id: ShowcaseModelId): void {
  const item = showcaseById(id);
  if (!item) {
    toast(`未知的实景典藏模型「${id}」`, 'err');
    return;
  }
  const token = ++showcaseLoadToken;
  const startedAt = performance.now();

  loading.classList.remove('hidden');
  loading.textContent = `正在载入实景建筑「${item.title}」…`;

  createGltfLoader().load(
    `${import.meta.env.BASE_URL}${item.file}`,
    (gltf) => {
      if (token !== showcaseLoadToken) {
        disposeModelTree(gltf.scene);
        return;
      }
      loading.textContent = `正在装配「${item.title}」的高精网格与材质…`;
      calibrateModelMaterials(gltf.scene, {
        maxAnisotropy: viewport.renderer.capabilities.getMaxAnisotropy(),
      });
      normalizeExternalModel(gltf.scene, {
        targetMaxDimension: item.targetMaxDimension,
        groundY: viewport.ground.position.y + item.groundOffset,
      });
      applyShowcaseSemantics(gltf.scene, item.id);

      currentShowcaseId = item.id;
      currentBuiltinId = null;
      bnState = { ...bnState, activeModel: null };
      revokeBlobUrls();
      setImportView({ kind: 'idle' });

      const { componentCount } = adoptModel(
        gltf.scene,
        item.prefix,
        `${item.title} · 实景 GLB`,
        false,
        item.groundOffset,
      );
      toast(`已载入「${item.title}」（${componentCount} 个构件，用时 ${Math.round(performance.now() - startedAt)} ms）`, 'ok');

      if (item.promoStoryboard) {
        void loadExampleStoryboard(item.promoStoryboard).then((res) => {
          if (token !== showcaseLoadToken) return;
          if (res.ok && res.storyboard) {
            adoptStoryboard(res.storyboard);
            toast(`已自动导入配套宣传片分镜「${res.storyboard.title}」（${res.storyboard.steps.length} 个镜头），按空格即可播放`, 'ok');
          }
        });
      }
    },
    (event) => {
      if (token !== showcaseLoadToken || !event.lengthComputable) return;
      const pct = Math.min(100, Math.round((event.loaded / event.total) * 100));
      loading.textContent = `正在下载实景建筑「${item.title}」… ${pct}%`;
    },
    (error) => {
      if (token !== showcaseLoadToken) return;
      console.error('[ShowcaseGLB]', error);
      loading.classList.add('hidden');
      byId<HTMLElement>('model-status').textContent = '实景模型载入失败';
      const failure = describeLoadFailure(item.file, error, 0);
      toast(`载入「${item.title}」失败：${failure.message}`, 'err');
    },
  );
}

/** 生成器脚本的命令名（错误提示里要指向具体那一条，而不是笼统的「重新生成模型」）。 */
const GEN_COMMAND: Record<BuiltinModelId, string> = {
  palace: 'npm run gen:landmarks',
  rotunda: 'npm run gen:landmarks',
  tower: 'npm run gen:landmarks',
  pantheon: 'npm run gen:landmarks',
  cathedral: 'npm run gen:landmarks',
  demohall: 'npm run gen:model',
  pavilion: 'npm run gen:pavilion',
};

/**
 * 载入一个内置形制。
 *
 * **为什么参数是 id 而不是 URL**：形制的清单在 `runtime/model/builtin.ts`
 * （唯一来源），这里只负责「按 id 去取、取到就装上」。把 URL 从界面传进来
 * 会让「有哪些内置模型」这件事散到界面层。
 */
function loadBuiltinModel(id: BuiltinModelId): void {
  const builtin = builtinById(id);
  if (!builtin) {
    toast(`未知的内置模型「${id}」`, 'err');
    return;
  }

  loading.classList.remove('hidden');
  loading.textContent = `正在载入${builtin.buttonLabel}…`;

  fetch(`${import.meta.env.BASE_URL}${builtin.file}`)
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json() as Promise<GeometryFile>;
    })
    .then((file) => {
      // ★ 用文件里的 `prefix`，不用清单里的——**两者不一致时以文件为准**，
      //   因为构件 ID 是由文件里的名字派生的，用错了会导致 ID 与内容对不上。
      //   （不一致本身就是产出脚本的错，`verify-output.ts` 会在那条链上报出来。）
      if (file.prefix !== builtin.prefix) {
        console.warn(
          `[M1] ${builtin.file} 的前缀是「${file.prefix}」，与清单里写的「${builtin.prefix}」不一致；以文件为准`,
        );
      }
      // ★ 「当前是哪一个」**必须写在装配之前**：`adoptModel()` 内部会刷新界面，
      //   界面那一刻读的就是这个值。顺序反了的表现是「切到楼阁之后高亮的仍是
      //   厅堂」——模型换对了，只有高亮慢一拍。详见 `commitBuiltinLoad()` 的说明。
      commitBuiltinLoad(
        file.prefix,
        () => {
          currentShowcaseId = null;
          bnState = { ...bnState, activeModel: null };
          revokeBlobUrls();
          return adoptModel(buildModelGroup(file), file.prefix, builtin.formName, true);
        },
        (id) => { currentBuiltinId = id; },
      );
      toast(`已载入${builtin.buttonLabel}`, 'ok');
    })
    .catch((err) => {
      console.error(err);
      loading.classList.add('hidden');
      byId<HTMLElement>('model-status').textContent = '模型载入失败';
      // ★ 「去跑哪条命令」写清楚：两个形制各有自己的产出脚本，笼统地说
      //   「重新生成模型」会让作者去跑错的那一条，然后发现「跑了也没用」。
      toast(`未找到 ${builtin.file}，请先运行 ${GEN_COMMAND[id]}`, 'err');
    });
}

// ── 外部模型导入 ─────────────────────────────────────────────────
//
// 这一条路径被重写过一次，因为第一版让作者无法自己解决问题：
//
//   ① 失败时只弹一句「请检查文件格式」，而加载器抛出的真实原因（Draco 压缩、
//      KTX2 贴图、旧版 glTF）全都被 `console.error` 吞掉了；
//   ② 没有进度，30 MB 的模型让界面长时间看起来像卡死；
//   ③ 不做尺度归一化——Blender 里 33 米高的城堡在这个 12 米厅堂的场景里直接
//      被雾吃掉，作者看到的是「加载成功 + 一片灰」；
//   ④ 换模型不释放旧模型，显存只增不减。
//
// 现在这四件事分别由 `external-file.ts`（预检与错误翻译）、`onProgress`、
// `normalize.ts`（归一化与释放）负责，本函数只负责把它们串起来。

/** 归一化后最长边的目标长度（米）。与生成厅堂的 12.76 m 同量级。 */
const IMPORT_TARGET_MAX_DIMENSION = 12;

/**
 * 导入区的当前状态。
 *
 * **为什么单独一个变量而不是塞进 store**：它描述的是「这次导入进行到哪一步」，
 * 属于界面过程状态；而 store 存的是「当前模型是什么」，属于业务状态。混在一起
 * 会让「模型已经加载好了、但导入报告还停在读取中」这种自相矛盾的状态变得可能。
 */
let importView: ImportView = { kind: 'idle' };

function setImportView(next: ImportView): void {
  importView = next;
  inspector.render();
}

function reportImportFailure(failure: LoadFailure): void {
  loading.classList.add('hidden');
  byId<HTMLElement>('model-status').textContent = failure.message;
  // 结论进 toast（会消失），**结论 + 该怎么办**留在「模型」页签的导入报告里
  toast(failure.message, 'err');
  setImportView({ kind: 'failure', failure });
  refreshAll();
}

let bnState: BuildingNetBrowserView = {
  available: false,
  total: 0,
  query: '',
  loading: false,
  activeModel: null,
  models: [],
};
let bnSearchTimer = 0;

function fetchBuildingNetCatalog(query = ''): void {
  bnState = { ...bnState, query, loading: true };
  fetch(`/api/buildingnet/list?q=${encodeURIComponent(query)}&limit=36`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { available?: boolean; total?: number; models?: BuildingNetBrowserView['models'] } | null) => {
      if (!data || !data.available) {
        bnState = { ...bnState, available: false, loading: false, models: [] };
      } else {
        bnState = {
          ...bnState,
          available: true,
          loading: false,
          total: data.total ?? 0,
          models: data.models ?? [],
        };
      }
      inspector.render();
    })
    .catch(() => {
      bnState = { ...bnState, available: false, loading: false };
    });
}

function searchBuildingNet(query: string): void {
  window.clearTimeout(bnSearchTimer);
  bnState = { ...bnState, query };
  bnSearchTimer = window.setTimeout(() => fetchBuildingNetCatalog(query), 160);
}

function encodeAssetPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/** 从本地 BuildingNet 桥接服务一键加载 .obj + .mtl + 贴图 + 标签 JSON。 */
function loadBuildingNetModel(modelName: string): void {
  const startedAt = performance.now();
  const prefix = modelPrefixFromFileName(`${modelName}.obj`);

  loading.classList.remove('hidden');
  loading.textContent = `正在载入 BuildingNet 建筑 ${modelName}…`;
  setImportView({ kind: 'working', text: `正在读取 ${modelName}.obj 与材质贴图…` });

  const objReq = fetch(`/api/buildingnet/asset/${encodeURIComponent(`${modelName}.obj`)}`).then((r) => {
    if (!r.ok) throw new Error(`模型读取失败（HTTP ${r.status}）`);
    return r.text();
  });
  const mtlReq = fetch(`/api/buildingnet/asset/${encodeURIComponent(`${modelName}.mtl`)}`)
    .then((r) => (r.ok ? r.text() : null))
    .catch(() => null);
  const labelReq = fetch(`/api/buildingnet/labels/${encodeURIComponent(modelName)}`)
    .then((r) => (r.ok ? r.text() : null))
    .then((txt) => (txt ? parseBuildingNetLabelJson(txt) : null))
    .catch(() => null);

  void Promise.all([objReq, mtlReq, labelReq])
    .then(([objText, mtlText, labelMap]) => {
      loading.textContent = `正在解析 ${modelName} 的网格与材质…`;
      revokeBlobUrls();
      const group = parseObjModel(objText, {
        labelMap,
        mtlText,
        resolveTextureUrl: (texPath) => `/api/buildingnet/asset/${encodeAssetPath(texPath)}`,
      });
      bnState = { ...bnState, activeModel: modelName };
      const fakeFile = { name: `${modelName}.obj`, size: objText.length } as File;
      finalizeExternalTree(group, fakeFile, prefix, startedAt, Boolean(labelMap));
    })
    .catch((err) => {
      console.error('[BuildingNet]', err);
      reportImportFailure(describeLoadFailure(`${modelName}.obj`, err, 0));
    });
}

let activeBlobUrls: string[] = [];
function revokeBlobUrls(): void {
  for (const url of activeBlobUrls) URL.revokeObjectURL(url);
  activeBlobUrls = [];
}

function loadExternalModel(file: File, companionLabel?: File, extraFiles?: File[]): void {
  const startedAt = performance.now();
  const extension = fileExtension(file.name);
  const prefix = modelPrefixFromFileName(file.name);

  loading.classList.remove('hidden');
  loading.textContent = `正在读取 ${file.name}…`;
  setImportView({ kind: 'working', text: `正在读取 ${file.name}…` });

  // ① 先看扩展名。`.fbx` / `.stl` 等在真正读文件之前就拦下来，
  //    `.obj` 已支持并可附带 `.mtl` / 贴图 / BuildingNet `_label.json` 标签文件。
  if (extension !== 'glb' && extension !== 'gltf' && extension !== 'obj') {
    reportImportFailure({
      message: extension === 'json'
        ? '你只选择了标签 JSON 文件，缺少对应的 .obj 模型文件。'
        : extension
          ? `不支持 .${extension} 格式，目前支持 .glb / .gltf / .obj。`
          : '这个文件没有扩展名，无法判断格式；请导入 .glb / .gltf / .obj。',
      hint: extension === 'json'
        ? '请在文件框里同时多选（或拖拽）.obj 模型文件与 _label.json 标签文件。'
        : extension === 'fbx' || extension === 'stl' || extension === 'dae'
          ? '请在建模工具里把模型导出为「glTF 2.0 二进制（.glb）」或 Wavefront「.obj」，再导入。'
          : '请确认文件是 glTF 2.0（.glb / .gltf）或 Wavefront OBJ（.obj）。',
    });
    return;
  }

  // ② 读字节并预检。`.gltf`/`.obj` 是文本、`.glb` 是二进制。
  const reader = new FileReader();
  reader.addEventListener('progress', (event) => {
    if (!event.lengthComputable) return;
    const percent = Math.round((event.loaded / event.total) * 100);
    loading.textContent = `正在读取 ${file.name}… ${percent}%（${(event.loaded / 1048576).toFixed(1)} / ${(event.total / 1048576).toFixed(1)} MB）`;
  });
  reader.addEventListener('error', () => {
    reportImportFailure(describeLoadFailure(file.name, 'error', file.size));
  });
  reader.addEventListener('load', () => {
    if (extension === 'obj') {
      const text = typeof reader.result === 'string' ? reader.result : null;
      const check = inspectObjText(text);
      if (!check.ok) {
        reportImportFailure({ message: check.message ?? '这个 .obj 文件读不出有效网格。', hint: check.hint ?? '' });
        return;
      }

      const mtlFile = extraFiles?.find((f) => fileExtension(f.name) === 'mtl');
      const textureBlobs = new Map<string, string>();
      revokeBlobUrls();
      for (const f of extraFiles ?? []) {
        if (/\.(jpg|jpeg|png|webp)$/i.test(f.name)) {
          const url = URL.createObjectURL(f);
          activeBlobUrls.push(url);
          textureBlobs.set(f.name.toLowerCase(), url);
        }
      }

      const baseName = file.name.replace(/\.obj$/i, '');
      const localMtlPromise = mtlFile
        ? mtlFile.text()
        : bnState.available
          ? fetch(`/api/buildingnet/asset/${encodeURIComponent(`${baseName}.mtl`)}`).then((r) => (r.ok ? r.text() : null)).catch(() => null)
          : Promise.resolve(null);
      const labelPromise = companionLabel
        ? companionLabel.text().then((jsonText) => {
            const parsed = parseBuildingNetLabelJson(jsonText);
            if (!parsed) {
              toast(`伴随文件 ${companionLabel.name} 不是有效的 BuildingNet 标签 JSON，将按原始对象名载入`, 'warn');
            }
            return parsed;
          }).catch(() => null)
        : bnState.available
          ? fetch(`/api/buildingnet/labels/${encodeURIComponent(baseName)}`).then((r) => (r.ok ? r.text() : null)).then((t) => (t ? parseBuildingNetLabelJson(t) : null)).catch(() => null)
          : Promise.resolve(null);

      void Promise.all([localMtlPromise, labelPromise]).then(([mtlText, labelMap]) => {
        try {
          loading.textContent = `正在解析 ${file.name} 的几何与材质…`;
          const group = parseObjModel(String(reader.result), {
            labelMap,
            mtlText,
            resolveTextureUrl: (texPath) => {
              const clean = texPath.replace(/\\/g, '/');
              const base = clean.split('/').pop()?.toLowerCase() ?? clean.toLowerCase();
              const localUrl = textureBlobs.get(base);
              if (localUrl) return localUrl;
              return bnState.available ? `/api/buildingnet/asset/${encodeAssetPath(clean)}` : null;
            },
          });
          bnState = { ...bnState, activeModel: null };
          finalizeExternalTree(group, file, prefix, startedAt, Boolean(labelMap));
        } catch (err) {
          console.error('[OBJLoader]', err);
          reportImportFailure(describeLoadFailure(file.name, err, file.size));
        }
      });
      return;
    }

    const check =
      extension === 'gltf'
        ? inspectGltfText(typeof reader.result === 'string' ? reader.result : null)
        : inspectGlbBytes(reader.result instanceof ArrayBuffer ? reader.result : null);

    if (!check.ok) {
      reportImportFailure({ message: check.message ?? '这个文件读不出有效内容。', hint: check.hint ?? '' });
      return;
    }

    const payload = extension === 'gltf' ? String(reader.result) : (reader.result as ArrayBuffer);
    revokeBlobUrls();
    bnState = { ...bnState, activeModel: null };
    parseExternalModel(payload, file, prefix, startedAt);
  });

  if (extension === 'gltf' || extension === 'obj') reader.readAsText(file);
  else reader.readAsArrayBuffer(file);
}

/** 归一化、装配并汇报一次外部模型导入（glTF / GLB / OBJ 共用）。 */
function finalizeExternalTree(
  root: THREE.Object3D,
  file: File,
  prefix: string,
  startedAt: number,
  hasBuildingNetLabels: boolean,
): void {
  const normalized = normalizeExternalModel(root, {
    targetMaxDimension: IMPORT_TARGET_MAX_DIMENSION,
    groundY: viewport.ground.position.y,
  });

  const baseLabel = hasBuildingNetLabels
    ? `${file.name} · BuildingNet 语义模型`
    : `${file.name} · 外部模型`;

  const { componentCount, summary } = commitBuiltinLoad(
    prefix,
    () => {
      currentShowcaseId = null;
      return adoptModel(root, prefix, baseLabel, false);
    },
    (id) => { currentBuiltinId = id; },
  );

  // 根据实际命名检查结果更新副标题，不误伤已带合法命名的外部模型
  if (summary.distinctWarnings.length === 0) {
    byId<HTMLElement>('scene-subtitle').textContent = `${baseLabel} · 命名合规 · ${componentCount} 个构件`;
  }

  setImportView({
    kind: 'success',
    report: {
      fileName: file.name,
      fileSize: file.size,
      originalMaxDimension: normalized.originalMaxDimension,
      scale: normalized.scale,
      targetMaxDimension: IMPORT_TARGET_MAX_DIMENSION,
      nameHeadline: summary.headline,
      unknownKindWords: summary.unknownKindWords,
      distinctWarningCount: summary.distinctWarnings.length,
      elapsedMs: Math.round(performance.now() - startedAt),
    },
  });

  toast(
    `模型加载成功：${componentCount} 个构件${hasBuildingNetLabels ? '（已映射 BuildingNet 语义）' : ''}，用时 ${Math.round(performance.now() - startedAt)} ms`,
    'ok',
  );
}

/** 预检通过之后才真正交给 GLTFLoader 解析。 */
function parseExternalModel(
  payload: ArrayBuffer | string,
  file: File,
  prefix: string,
  startedAt: number,
): void {
  // 用已读到的字节/文本而不是 object URL：`URL.createObjectURL` 造出的地址一旦
  // 提前 revoke，加载器读到的就是空响应，而错误信息只会说「读取失败」。既然内容
  // 已在手上，直接 parse 少一个失效点，也少一次内存拷贝。
  createGltfLoader().parse(
    payload,
    '',
    (gltf) => {
      loading.textContent = `正在整理 ${file.name} 的构件…`;
      calibrateModelMaterials(gltf.scene, {
        maxAnisotropy: viewport.renderer.capabilities.getMaxAnisotropy(),
      });
      applyExternalSemantics(gltf.scene);
      finalizeExternalTree(gltf.scene, file, prefix, startedAt, false);
    },
    (error) => {
      console.error('[GLTFLoader]', error);
      reportImportFailure(describeLoadFailure(file.name, error, file.size));
    },
  );
}

/** 步骤统计（存档区显示用）。放在这里而不是 L3，因为它只是界面的措辞。 */
function derivedStats(steps: ReadonlyArray<{ solve: string }>): {
  total: number;
  solved: number;
  stale: number;
  failed: number;
} {
  const stats = { total: steps.length, solved: 0, stale: 0, failed: 0 };
  for (const step of steps) {
    if (step.solve === 'solved') stats.solved += 1;
    else if (step.solve === 'stale') stats.stale += 1;
    else if (step.solve === 'failed') stats.failed += 1;
  }
  return stats;
}

/**
 * 载入一份分镜，并**检查它与当前模型的兼容性**。
 *
 * 兼容性检查放在这里而不是 IO 层，因为只有这里同时拿得到「分镜」与「当前模型」
 * （概要设计 §3.4 / C-3）。不兼容时不拒绝加载——让用户看到内容、知道哪里对不上，
 * 比打不开有用——但必须明确提示。
 */
function adoptStoryboard(board: Storyboard): void {
  const previous = stores.storyboard.get();
  stores.storyboard.set(() => ({
    ...previous,
    storyboard: board,
    activeStepId: board.steps[0]?.id ?? null,
    dirty: false,
  }));
  const compatibility = cmd.checkCompatibility(ctx);
  if (!compatibility.compatible) {
    byId<HTMLElement>('dirty-indicator').textContent = '⚠ 当前分镜与模型不匹配';
    toast(compatibility.reason, 'warn');
  }
  // 载入后把视口移到第一个步骤的机位，用户能立刻看到内容
  const first = board.steps.find((step) => step.camera);
  if (first?.camera) {
    viewport.setPose(first.camera);
    effects.apply(first.effects);
  }
  refreshAll();
}

// ── 6. 界面刷新 ─────────────────────────────────────────────────

function refreshAll(): void {
  componentPanel.render();
  stepPanel.render();
  inspector.render();
  timeline.render();
  studioPanel.render();
  settingsPanel.render();

  const component = stores.selection.get().selectedId ? picker.byId(stores.selection.get().selectedId!) : null;
  const entry = component
    ? picker.model?.nameReport.entries.find((e) => e.nodeName === component.nodeName)
    : undefined;
  semanticsView.update(component, component?.id ?? '', entry?.warnings ?? []);

  inspector.setDemoCount(recorder.recording ? `已记录 ${recorder.actionCount} 次操作` : '');
  inspector.setSaveInfo(inspectorDeps.saveInfo());

  // 同步页签数字徽标与视口左下角悬浮选区操作条
  const stepCount = stores.storyboard.get().storyboard.steps.length;
  const stepBadge = byId<HTMLElement>('tab-badge-steps');
  stepBadge.textContent = String(stepCount);
  stepBadge.hidden = stepCount === 0;

  const compCount = picker.model?.components.length ?? 0;
  const compBadge = byId<HTMLElement>('tab-badge-components');
  compBadge.textContent = String(compCount);
  compBadge.hidden = compCount === 0;

  const hud = byId<HTMLElement>('selection-hud');
  if (component) {
    hud.hidden = false;
    byId<HTMLElement>('hud-name').textContent = component.displayName;
    byId<HTMLElement>('hud-kind').textContent = component.semantics.kind;
    const isHl = effects.isHighlighted(component.object);
    byId<HTMLButtonElement>('hud-highlight').classList.toggle('is-active', isHl);
    byId<HTMLButtonElement>('hud-hide').textContent = component.object.visible ? '◉ 隐藏' : '◉ 显示';
  } else {
    hud.hidden = true;
  }
}

// ── 7. 事件绑定 ─────────────────────────────────────────────────

// 在 pointerup 且鼠标移动距离 < 5px 时才触发拾取，避免左键拖拽旋转或右键平移误选构件
let pointerDownPos: { x: number; y: number; button: number } | null = null;
viewport.domElement.addEventListener('pointerdown', (event) => {
  pointerDownPos = { x: event.clientX, y: event.clientY, button: event.button };
});
viewport.domElement.addEventListener('pointerup', (event) => {
  if (!pointerDownPos) return;
  const moved = Math.hypot(event.clientX - pointerDownPos.x, event.clientY - pointerDownPos.y);
  const isPrimaryClick = pointerDownPos.button === 0 && event.button === 0 && moved < 5;
  pointerDownPos = null;
  if (!isPrimaryClick) return;
  const hit = picker.pick(event, viewport.domElement, viewport.camera);
  pickComponent(hit?.id ?? null);
});

// 视口快捷视角预设与网格开关
document.querySelectorAll<HTMLButtonElement>('.viewport-tool[data-view]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const model = picker.model;
    if (!model) return;
    const view = btn.dataset.view as 'south' | 'east' | 'north' | 'west' | 'top';
    viewport.setPresetView(view, model.root);
    syncSceneSummary();
  });
});

byId<HTMLButtonElement>('toggle-grid').addEventListener('click', (event) => {
  const btn = event.currentTarget as HTMLButtonElement;
  const visible = viewport.toggleGrid();
  btn.classList.toggle('is-active', visible);
  btn.setAttribute('aria-pressed', String(visible));
});

const lightingButtons = document.querySelectorAll<HTMLButtonElement>('.viewport-tool[data-lighting]');
lightingButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = btn.dataset.lighting as LightingPreset;
    viewport.setLightingPreset(preset);
    lightingButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

const aoBtn = byId<HTMLButtonElement>('toggle-ao');
const initialAo = viewport.isAoEnabled();
aoBtn.classList.toggle('is-active', initialAo);
aoBtn.setAttribute('aria-pressed', String(initialAo));
aoBtn.addEventListener('click', (event) => {
  const btn = event.currentTarget as HTMLButtonElement;
  const next = btn.getAttribute('aria-pressed') !== 'true';
  const active = viewport.setAoEnabled(next);
  btn.classList.toggle('is-active', active);
  btn.setAttribute('aria-pressed', String(active));
});

const XRAY_STORAGE_KEY = 'archcomposer.xray';
const xrayCheckbox = byId<HTMLInputElement>('toggle-xray');
const syncXrayControl = (enabled: boolean): void => {
  xrayCheckbox.checked = enabled;
  effects.setXrayMode(enabled);
  xrayCheckbox.parentElement?.classList.toggle('is-active', enabled);
};
try {
  const savedXray = window.localStorage.getItem(XRAY_STORAGE_KEY);
  syncXrayControl(savedXray !== 'false');
} catch {
  syncXrayControl(true);
}
xrayCheckbox.addEventListener('change', () => {
  const enabled = xrayCheckbox.checked;
  syncXrayControl(enabled);
  try {
    window.localStorage.setItem(XRAY_STORAGE_KEY, String(enabled));
  } catch {
    // 隐私模式忽略持久化异常
  }
});

// 视口悬浮选区操作条
byId<HTMLButtonElement>('hud-highlight').addEventListener('click', () => inspectorDeps.onToggleHighlight());
byId<HTMLButtonElement>('hud-hide').addEventListener('click', () => inspectorDeps.onToggleVisible());
byId<HTMLButtonElement>('hud-add-step').addEventListener('click', () => {
  const stepId = cmd.addStepAndSolve(ctx);
  if (stepId) {
    const idx = stores.storyboard.get().storyboard.steps.findIndex((s) => s.id === stepId);
    if (idx >= 0) playback.previewStep(idx);
    refreshAll();
  }
});

// 视口直接拖放外部模型（支持同时拖入 .obj + _label.json）
viewportHost.addEventListener('dragover', (event) => {
  event.preventDefault();
  viewportHost.classList.add('is-dragover');
});
viewportHost.addEventListener('dragleave', () => {
  viewportHost.classList.remove('is-dragover');
});
viewportHost.addEventListener('drop', (event) => {
  event.preventDefault();
  viewportHost.classList.remove('is-dragover');
  const files = event.dataTransfer?.files;
  if (!files || files.length === 0) return;
  const list = [...files];
  const labelFile = list.find((f) => f.name.toLowerCase().endsWith('.json'));
  const modelFile =
    list.find((f) => /\.(glb|gltf|obj)$/i.test(f.name)) ??
    list.find((f) => !f.name.toLowerCase().endsWith('.json')) ??
    list[0];
  const extraFiles = list.filter((f) => f !== modelFile && f !== labelFile);
  loadExternalModel(
    modelFile,
    modelFile === labelFile ? undefined : labelFile,
    extraFiles.length > 0 ? extraFiles : undefined,
  );
});

// 顶栏快捷键提示弹层
const shortcutToggle = byId<HTMLButtonElement>('shortcut-toggle');
const shortcutPopover = byId<HTMLElement>('shortcut-popover');
shortcutToggle.addEventListener('click', (event) => {
  event.stopPropagation();
  const nextHidden = !shortcutPopover.hidden;
  shortcutPopover.hidden = nextHidden;
  shortcutToggle.setAttribute('aria-expanded', String(!nextHidden));
});
document.addEventListener('click', (event) => {
  if (!shortcutPopover.hidden && !shortcutPopover.contains(event.target as Node) && event.target !== shortcutToggle) {
    shortcutPopover.hidden = true;
    shortcutToggle.setAttribute('aria-expanded', 'false');
  }
});

// 全局快捷键（输入框内不劫持）
window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
  ) {
    return;
  }
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      event.preventDefault();
      if (cmd.undoStoryboard(ctx)) refreshAll();
      return;
    }
    if (key === 'y' || (key === 'z' && event.shiftKey)) {
      event.preventDefault();
      if (cmd.redoStoryboard(ctx)) refreshAll();
      return;
    }
  }
  if (event.code === 'Space') {
    event.preventDefault();
    if (playback.isPlaying()) playback.pause();
    else playback.play();
    refreshAll();
  } else if (event.key === 'r' || event.key === 'R') {
    const model = picker.model;
    if (!model) return;
    viewport.resetView(model.root);
    syncSceneSummary();
    toast('已重置相机视角', 'ok');
  } else if (event.key === 'Escape') {
    if (!shortcutPopover.hidden) {
      shortcutPopover.hidden = true;
      shortcutToggle.setAttribute('aria-expanded', 'false');
    } else if (!intentDialog.root.hidden) {
      intentDialog.close();
    } else if (stores.selection.get().selectedId) {
      selectComponent(null);
    }
  }
});

window.addEventListener('beforeunload', () => viewport.dispose());

byId<HTMLButtonElement>('reset-camera').addEventListener('click', () => {
  const model = picker.model;
  if (!model) return;
  viewport.resetView(model.root);
  syncSceneSummary();
  toast('已重置相机视角', 'ok');
});

// 标签页切换
document.querySelectorAll<HTMLButtonElement>('.tab-button').forEach((button) => {
  button.addEventListener('click', () => {
    const tab = button.dataset.tab!;
    document.querySelectorAll<HTMLButtonElement>('.tab-button').forEach((b) =>
      b.classList.toggle('active', b === button),
    );
    document.querySelectorAll<HTMLElement>('.tab-panel').forEach((panel) => {
      panel.hidden = panel.dataset.panel !== tab;
    });
    // 切到构件页时刷一次列表：期间可能发生了求解/预览，导致「步骤目标」标记变化
    refreshAll();
    // 切到分镜页 → 把当前步骤滚进视野。面板在隐藏期间几何量全是 0，
    // 自动滚动的机会只能在这里补（详见 step-panel.ts 的 revealActive）。
    if (tab === 'steps') stepPanel.revealActive();
  });
});

window.addEventListener('resize', () => {
  viewport.resize();
  syncSceneSummary();
});

// ── 右栏宽度可拖拽 ──────────────────────────────────────────────
//
// **为什么要可拖拽**：右栏宽度不是一个能在代码里定死的数字——作者在写生成目标时
// 想要宽一点、在核对构件名时想要窄一点。固定 330px（这一版之前的值）是「界面用
// 起来很糟糕」的头号成因：扣掉两层内边距后正文只剩约 260px，所有说明文字都被挤
// 成又窄又碎的小字。
//
// 宽度写进 `--rail-width` 这个 CSS 变量而不是直接改网格列宽：网格定义在样式表里，
// 让 JS 记一份列宽的副本，两边一旦不同步就会出现「拖了没反应」这类难查的问题。
// 持久化到 localStorage，作者下次打开还是他习惯的宽度。

const RAIL_MIN_WIDTH = 320;
const RAIL_MAX_WIDTH = 720;
const RAIL_STORAGE_KEY = 'archcomposer.rail-width';

function setRailWidth(px: number): void {
  const clamped = Math.min(RAIL_MAX_WIDTH, Math.max(RAIL_MIN_WIDTH, px));
  document.documentElement.style.setProperty('--rail-width', `${Math.round(clamped)}px`);
  try {
    window.localStorage.setItem(RAIL_STORAGE_KEY, String(Math.round(clamped)));
  } catch {
    // 隐私模式下 localStorage 会抛异常。拖拽本身照常工作，**不能因为存不了就失灵**。
  }
  viewport.resize();
  syncSceneSummary();
}

const railResizer = byId<HTMLElement>('rail-resizer');
let railDragging = false;

railResizer.addEventListener('pointerdown', (event) => {
  railDragging = true;
  railResizer.classList.add('is-dragging');
  railResizer.setPointerCapture(event.pointerId);
  event.preventDefault();
});
railResizer.addEventListener('pointermove', (event) => {
  if (!railDragging) return;
  setRailWidth(window.innerWidth - event.clientX - 22);
});
const endRailDrag = (): void => {
  railDragging = false;
  railResizer.classList.remove('is-dragging');
};
railResizer.addEventListener('pointerup', endRailDrag);
railResizer.addEventListener('pointercancel', endRailDrag);
// 键盘也能调（无障碍）：左右方向键每次 24px
railResizer.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const current = railResizer.parentElement
    ? railResizer.parentElement.querySelector<HTMLElement>('.side-panel')?.offsetWidth ?? 400
    : 400;
  setRailWidth(current + (event.key === 'ArrowLeft' ? 24 : -24));
  event.preventDefault();
});

// 读回上次拖到的宽度。**只读数值，且做范围夹取**：localStorage 里的东西是外部
// 输入，一个被改坏的字符串（或某次调试留下的 NaN）会让整个 `--rail-width`
// 失效，界面上表现为右栏塌成 0 宽——比「宽度不记忆」严重得多。
try {
  const saved = Number(window.localStorage.getItem(RAIL_STORAGE_KEY));
  if (Number.isFinite(saved) && saved >= RAIL_MIN_WIDTH && saved <= RAIL_MAX_WIDTH) {
    document.documentElement.style.setProperty('--rail-width', `${Math.round(saved)}px`);
  }
} catch {
  // 读不到就用样式表里的默认值
}

// 渲染循环
let lastFrameTime = performance.now();
function animate(): void {
  requestAnimationFrame(animate);
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000));
  lastFrameTime = now;

  viewport.tick(dt);
  effects.tick(dt);

  // 录制中持续采样相机（M5 内部有抽稀，不会逐帧堆积）
  if (recorder.recording) {
    recorder.sampleCamera(viewport.getPose());
    stores.demo.set((s) =>
      s.actionCount === recorder.actionCount ? s : { ...s, actionCount: recorder.actionCount },
    );
  }
  viewport.render();
}

// ── 8. 面板挂载 ─────────────────────────────────────────────────

// ★ 生成与语言编创放在第一个标签页，因为它是**流程的第一跳**（PPT 第 5 页）：
//   作者的入口是「说一句要什么」，不是「手搓第一步」。放在最后等于把它藏起来。
const settingsDrawer = document.createElement('details');
settingsDrawer.className = 'tool-drawer';
const settingsSummary = document.createElement('summary');
settingsSummary.textContent = '⚙ AI 生成引擎配置（可选）';
settingsDrawer.append(settingsSummary, settingsPanel.root);

fill(byId('panel-studio'), [studioPanel.root]);
fill(byId('panel-steps'), [stepPanel.root]);
fill(byId('panel-components'), [semanticsView.root, componentPanel.root]);
fill(byId('panel-model'), [inspector.root, settingsDrawer]);
fill(byId('timeline-host'), [timeline.root]);
document.body.append(intentDialog.root);

// ── 9. 订阅（L4 的 Store 是唯一真源，L5 只订阅）───────────────────

stores.storyboard.subscribe((state, prev) => {
  if (state.storyboard !== prev.storyboard) {
    byId<HTMLElement>('dirty-indicator').textContent = state.storyboard.steps.some((s) => s.solve === 'stale')
      ? '⚠ 有步骤待重算'
      : '';
  }
});
stores.playback.subscribe(() => {
  timeline.render();
  syncSubtitleHud();
});
stores.selection.subscribe(() => refreshAll());
// 生成与语言这两个 Store 的变化**全部**来自异步回调（生成要等网络、探活要等
// 请求），因此统一用订阅驱动重绘，而不是让每个回调各自记得调一次 `refreshAll`——
// 「漏调一次就一直显示转圈」是这类界面最常见的 bug。
stores.generation.subscribe(() => studioPanel.render());
stores.language.subscribe(() => studioPanel.render());
stores.settings.subscribe(() => settingsPanel.render());

// ── 10. 启动 ────────────────────────────────────────────────────

// `currentLabelOf` 在面板创建时就被捕获（闭包），所以必须先它一步设好真实实现
currentLabelOf = (id) => picker.byId(id)?.displayName ?? id;

// 设置从浏览器本地存储读回来（没有就用默认值）。这一句必须在
// `settingsPanel.render()` 之前执行，否则界面会先把默认值画一遍再跳变。
const savedLlm = loadLlmSettings();
stores.settings.set((s) => ({
  ...s,
  llm: savedLlm,
  proxyNote: savedLlm.apiKey
    ? '已从浏览器本地存储读回设置（含 key）。建议改为在服务端配置环境变量。'
    : '尚未探活。点「检测代理」看看 /api/llm 是否就绪。',
}));

viewport.resize();
animate();
loadShowcaseModel(DEFAULT_SHOWCASE_ID);
fetchBuildingNetCatalog();
refreshAll();

// 启动时自动探一次代理：作者打开「大模型设置」就能看到结论，
// 而不是先勾选「用大模型」、等 60 秒、再看一句报错。
void probeLlmProxy(stores.settings.get().llm.endpoint).then((result) => {
  stores.settings.set((s) => ({
    ...s,
    llm:
      result.reachable && result.defaultModel && s.llm.model === DEFAULT_LLM_SETTINGS.model
        ? { ...s.llm, model: result.defaultModel }
        : s.llm,
    proxyReachable: result.reachable,
    proxyHasKey: result.hasServerKey,
    proxyNote: result.note,
    proxyUpstream: result.upstream,
    proxyDefaultModel: result.defaultModel,
  }));
  if (result.hasServerKey) studioPanel.setUseLlmDefault?.(true);
  settingsPanel.render();
});

// 暴露给控制台，方便答辩时现场演示（`__arch` 是刻意的调试入口，不是 API）
Object.assign(window, { __arch: { stores, ctx, registry, picker, effects, viewport, recorder, cmd } });
// 说明：示例分镜**不自动加载**——自动载入会覆盖用户正在编的内容。
// 入口在「分镜存档」区的「载入示例分镜」按钮上（见 inspector 的 onLoadExample）。
