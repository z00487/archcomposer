/**
 * L4 应用层 · M12 分镜播放
 *
 * 依据：《项目概要设计文档》§4.1 的 M12、§6.3 流程三。
 *
 * **播放的三条纪律**（§6.3）：
 *  1. **播放不改数据。** 作者在播放中手动转相机不污染 `step.camera`。这是
 *     「播放」与「编辑」的边界，避免 E2 的编辑成本统计被污染。
 *  2. **遇到未求解/失效的步骤要暂停并提示**，不静默跳过——静默跳过会让作者
 *     以为「播过了」。
 *  3. 相机与透明度用补间，**隐藏与高亮瞬时切换**（渐变会让观感混乱）。
 *
 * **实现选择**：不引 `@tweenjs/tween.js`，用手写的插值循环。
 * 理由：需要的插值只有「相机位姿」与「透明度」两种，手写 30 行就够；
 * 而 tween.js 会引入一个额外的运行时依赖与它自己的时间管理（与
 * requestAnimationFrame 的双重驱动容易打架）。**这条取舍与任务二 §2.1
 * 的选型表不同，已记入任务三文档的偏差说明。**
 */
import type { PlaybackStore, CameraStore, StoryboardStore } from '../stores/stores.ts';
import type { EffectManager } from '../../runtime/effects/effects.ts';
import type { Viewport } from '../../runtime/scene/viewport.ts';
import type { StoryboardStep } from '../../domain/types/storyboard.ts';
import type { Pose, Vec3 } from '../../domain/types/geometry.ts';
import type { SceneSummary } from '../../domain/types/solver.ts';
import { poseAtMotion, resolveMotionPivot } from '../../domain/motion/motion.ts';
import { clonePose, lerp, orbitAroundPivot, poseDistance, quatSlerp } from '../../core/math.ts';
import type { Narrator } from './narrator.ts';

export interface PlaybackDeps {
  playback: PlaybackStore;
  camera: CameraStore;
  storyboard: StoryboardStore;
  effects: EffectManager;
  viewport: Viewport;
  /** 场景摘要（可选）：运镜解析枢轴时要用它找目标包围盒中心 */
  scene?: () => SceneSummary | null;
  /** 可选语音讲解器（Web Speech API） */
  narrator?: Narrator;
  /** 静止镜头是否叠加柔和纪录片呼吸微运镜（默认 true） */
  cinematicIdle?: boolean;
  /** 60fps 步骤进度回调 [0, 1]，用于字幕进度条，避免触发全量 Store 重绘 */
  onProgress?: (progress: number, stepIndex: number, totalSteps: number) => void;
}

/** 播放器的对外能力。 */
export interface PlaybackController {
  play(fromIndex?: number): void;
  pause(): void;
  stop(): void;
  /** 跳到某一步（编辑时的「预览这一步」） */
  previewStep(index: number): void;
  isPlaying(): boolean;
}

/**
 * 位姿插值。
 *
 * 位置线性、朝向用**球面插值**（`quatSlerp`）。用逐分量线性插值四元数在
 * 大幅度转场时会出现「转速忽快忽慢」的观感，而 slerp 是匀速的。
 */
function interpolatePose(a: Pose, b: Pose, t: number): Pose {
  return {
    position: [
      lerp(a.position[0], b.position[0], t),
      lerp(a.position[1], b.position[1], t),
      lerp(a.position[2], b.position[2], t),
    ],
    quaternion: quatSlerp(a.quaternion, b.quaternion, t),
    fovY: lerp(a.fovY, b.fovY, t),
  };
}

/**
 * 防穿模球面/弧线插值：
 *  - 当提供 `pivot` 且两端均在外部高空且水平绕建筑跨度大于 45° 时，沿极坐标弧线扫过立面；
 *  - 仅在外部高空远距离转场时叠加克制的 Y 轴弧线抬升，低空游客步行与殿内镜头不做垂直弹跳，
 *    避免镜头撞顶或忽上忽下。
 */
function interpolatePoseArc(a: Pose, b: Pose, t: number, pivot?: Vec3): Pose {
  const base = interpolatePose(a, b, t);
  const dist = poseDistance(a, b);
  if (dist <= 1.2) return base;

  const isExteriorElevated = a.position[1] > 1.8 && b.position[1] > 1.8;
  const lift = isExteriorElevated && dist > 3.5 ? Math.sin(t * Math.PI) * Math.min(1.1, dist * 0.06) : 0;

  if (pivot && isExteriorElevated) {
    const ax = a.position[0] - pivot[0];
    const az = a.position[2] - pivot[2];
    const bx = b.position[0] - pivot[0];
    const bz = b.position[2] - pivot[2];
    const rA = Math.hypot(ax, az);
    const rB = Math.hypot(bx, bz);
    if (rA > 0.5 && rB > 0.5) {
      const angA = Math.atan2(ax, az);
      const angB = Math.atan2(bx, bz);
      let delta = angB - angA;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;

      if (Math.abs(delta) > (45 * Math.PI) / 180) {
        const ang = angA + delta * t;
        const r = lerp(rA, rB, t);
        return {
          position: [
            pivot[0] + Math.sin(ang) * r,
            lerp(a.position[1], b.position[1], t) + lift,
            pivot[2] + Math.cos(ang) * r,
          ],
          quaternion: base.quaternion,
          fovY: base.fovY,
        };
      }
    }
  }

  return {
    ...base,
    position: [base.position[0], base.position[1] + lift, base.position[2]],
  };
}

/**
 * 缓动函数。用 smootherstep 而不是线性：线性运动的相机启停过于生硬，
 * 而 smootherstep 的首尾导数为 0，观感接近专业分镜软件。
 */
function ease(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** 柔和运镜缓动（起步更轻盈、结尾平缓收束，避免入镜到位后出现明显“刹停再起步”顿挫）。 */
function easeGentleMotion(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(x * Math.PI);
}

export function createPlaybackController(deps: PlaybackDeps): PlaybackController {
  let rafId = 0;
  let cancelled = false;
  let pausedIndex: number | null = null;

  function cancelLoop(): void {
    cancelled = true;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function setBlocked(reason: string | null): void {
    deps.playback.set((s) => ({ ...s, blockedReason: reason }));
  }

  /**
   * 执行单个步骤：把相机与透明度补间到目标状态，然后瞬时切换隐藏/高亮。
   *
   * **返回一个 Promise**，让 `play` 能顺序等待。这里刻意不用 async 语法糖
   * 包整个流程，而是用「回调 + rAF」——因为要能在任意时刻 `cancelLoop()`
   * 打断，Promise 链的打断需要额外的信号传递。
   */
  function runStep(step: StoryboardStep, onDone: () => void): void {
    const from = deps.viewport.getPose();
    const to = step.camera;
    if (!to) {
      onDone();
      return;
    }

    const duration = Math.max(step.durationMs, 1);
    const start = performance.now();
    const sceneSummary = deps.scene?.() ?? null;
    const dist = poseDistance(from, to);

    // ★ 宣传片两段式舒缓节奏：
    //   Phase 1 (0 .. transMs)：从容平滑入镜（拉长转场窗口，消除急促飞镜）+ 差量淡入淡出；
    //   Phase 2 (transMs .. duration)：柔和过渡到本镜运镜（余弦缓动，消除刹停顿挫）。
    const transMs =
      step.transition === 'cut'
        ? Math.min(180, duration * 0.15)
        : dist < 0.05
          ? 0
          : Math.min(Math.max(1600, Math.min(3000, dist * 210)), duration * 0.42);

    // 差量平滑施加构件特效（高亮/隐藏/半透明统一淡入淡出，无 restoreAll 硬切跳闪）
    const effectFadeMs = step.transition === 'cut' ? 220 : Math.max(650, Math.min(1200, transMs || 700));
    deps.effects.apply(step.effects, { durationMs: effectFadeMs });

    deps.playback.set((s) => ({ ...s, narration: step.narration || step.title }));

    // 注视点指向这一步的目标，这样转场结束后用户手动转相机时是绕着目标转的。
    // 只在播放路径做，**不写回 step**（纪律 1）。
    const firstTargetId = step.target.form === 'single' ? step.target.component.id : step.target.from.id;
    const targetComponent = deps.effects.model?.byId.get(firstTargetId);
    const fallbackPivot: Vec3 = targetComponent
      ? [
          (targetComponent.aabb.min[0] + targetComponent.aabb.max[0]) / 2,
          (targetComponent.aabb.min[1] + targetComponent.aabb.max[1]) / 2,
          (targetComponent.aabb.min[2] + targetComponent.aabb.max[2]) / 2,
        ]
      : sceneSummary
        ? [
            (sceneSummary.boundsMin[0] + sceneSummary.boundsMax[0]) / 2,
            (sceneSummary.boundsMin[1] + sceneSummary.boundsMax[1]) / 2,
            (sceneSummary.boundsMin[2] + sceneSummary.boundsMax[2]) / 2,
          ]
        : [0, 0, 0];
    if (targetComponent) {
      deps.viewport.setTarget(fallbackPivot);
    }

    const stepsList = deps.storyboard.get().storyboard.steps;
    const stepIdx = stepsList.findIndex((s) => s.id === step.id);
    const totalSteps = stepsList.length;

    // 同步触发创作者语音讲解
    deps.narrator?.speak(step.narration || step.title);

    const idleBreathing = deps.cinematicIdle !== false;
    let settledPose: Pose = to;
    let speechHoldStartedAt: number | null = null;
    const MAX_SPEECH_GRACE_MS = 3500;

    cancelled = false;
    const tick = (): void => {
      if (cancelled) return;
      const now = performance.now();
      const elapsed = now - start;
      const totalT = Math.min(1, elapsed / duration);
      deps.onProgress?.(totalT, stepIdx, totalSteps);

      if (transMs > 0 && elapsed < transMs) {
        const transE = ease(elapsed / transMs);
        deps.viewport.setPose(interpolatePoseArc(from, to, transE, fallbackPivot));
      } else {
        const dwellSpan = Math.max(1, duration - transMs);
        const dwellT = Math.min(1, Math.max(0, (elapsed - transMs) / dwellSpan));
        const dwellE = easeGentleMotion(dwellT);

        if (step.motion) {
          const m = poseAtMotion(step, sceneSummary, dwellE);
          if (m) {
            settledPose = m;
            deps.viewport.setPose(m);
          }
        } else if (idleBreathing && step.transition !== 'cut') {
          const drifted = orbitAroundPivot(to, fallbackPivot, ((3 * Math.PI) / 180) * dwellE);
          settledPose = drifted;
          deps.viewport.setPose(drifted);
        } else {
          settledPose = to;
          deps.viewport.setPose(to);
        }
      }

      if (elapsed < duration) {
        rafId = requestAnimationFrame(tick);
        return;
      }

      // 若语音还在朗读本句，适度等待（最多 +3.5s）避免切句生硬
      if (deps.narrator?.isSpeaking()) {
        if (speechHoldStartedAt === null) speechHoldStartedAt = now;
        if (now - speechHoldStartedAt < MAX_SPEECH_GRACE_MS) {
          rafId = requestAnimationFrame(tick);
          return;
        }
      }

      rafId = 0;
      deps.camera.set((s) => ({ ...s, pose: clonePose(settledPose) }));
      const pivot = step.motion ? tryPivot(step, sceneSummary) : null;
      if (pivot) deps.viewport.setTarget(pivot);
      onDone();
    };
    rafId = requestAnimationFrame(tick);
  }

  /** 取这一步环绕的枢轴（没有运镜时返回 null）。 */
  function tryPivot(step: StoryboardStep, scene: SceneSummary | null): [number, number, number] | null {
    if (!step.motion) return null;
    const p = resolveMotionPivot(step.motion, step, scene);
    return [p[0], p[1], p[2]];
  }

  /**
   * 顺序播放。
   *
   * **遇到未求解/失效的步骤暂停**（纪律 2）。`'none'` 与 `'stale'` 的处理不同：
   *  - `'none'`：这一步从来没定过机位，无法播放；
   *  - `'stale'`：有机位，但它是「针对旧目标」的——**播放它可以，但必须提示**，
   *    因为画面看起来正常，只是讲的不是当前目标。
   */
  function stepTo(index: number): void {
    const sb = deps.storyboard.get().storyboard;
    if (index >= sb.steps.length) {
      deps.viewport.setExternalCameraControl?.(false);
      deps.playback.set((s) => ({ ...s, playing: false, index: -1, blockedReason: null, narration: '' }));
      return;
    }

    const step = sb.steps[index];
    deps.playback.set((s) => ({ ...s, index }));

    if (step.solve === 'none' || step.camera === null) {
      deps.viewport.setExternalCameraControl?.(false);
      deps.playback.set((s) => ({
        ...s,
        playing: false,
        blockedReason: `第 ${index + 1} 步「${step.title}」尚未求解机位，播放已暂停。请先为它求解后再播放。`,
      }));
      return;
    }

    if (step.solve === 'failed') {
      deps.viewport.setExternalCameraControl?.(false);
      deps.playback.set((s) => ({
        ...s,
        playing: false,
        blockedReason: `第 ${index + 1} 步「${step.title}」最近一次求解失败，机位可能不符合作者意图，播放已暂停。`,
      }));
      return;
    }

    const stale = step.solve === 'stale';
    if (stale) {
      // 不阻断播放，但明确提示「这一步的机位是针对旧目标解的」
      deps.playback.set((s) => ({
        ...s,
        blockedReason: `第 ${index + 1} 步「${step.title}」的机位尚待按当前意图重算，正在播放旧机位。`,
      }));
    } else {
      setBlocked(null);
    }

    runStep(step, () => {
      if (cancelled) return;
      stepTo(index + 1);
    });
  }

  return {
    play(fromIndex?: number): void {
      const sb = deps.storyboard.get().storyboard;
      if (sb.steps.length === 0) {
        setBlocked('分镜还没有步骤，无法播放');
        return;
      }
      const startIndex = fromIndex !== undefined
        ? Math.max(0, fromIndex)
        : (pausedIndex !== null && pausedIndex < sb.steps.length ? pausedIndex : 0);
      pausedIndex = null;
      cancelLoop();
      deps.viewport.setExternalCameraControl?.(true);
      // ★ 纪律 1：播放不改数据。这里从前一步的机位出发，但不写回 step.camera
      deps.playback.set((s) => ({ ...s, playing: true, index: startIndex, blockedReason: null }));
      stepTo(startIndex);
    },

    pause(): void {
      const cur = deps.playback.get().index;
      pausedIndex = cur >= 0 ? cur : null;
      cancelLoop();
      deps.viewport.setExternalCameraControl?.(false);
      deps.narrator?.cancel();
      deps.playback.set((s) => ({ ...s, playing: false }));
    },

    stop(): void {
      pausedIndex = null;
      cancelLoop();
      deps.viewport.setExternalCameraControl?.(false);
      deps.narrator?.cancel();
      deps.effects.restoreAll();
      deps.onProgress?.(0, -1, 0);
      deps.playback.set((s) => ({ ...s, playing: false, index: -1, blockedReason: null, narration: '' }));
    },

    previewStep(index: number): void {
      const sb = deps.storyboard.get().storyboard;
      const step = sb.steps[index];
      if (!step || !step.camera) return;
      pausedIndex = null;
      cancelLoop();
      deps.viewport.setExternalCameraControl?.(false);
      deps.narrator?.cancel();
      deps.effects.apply(step.effects, { durationMs: 420 });

      const firstTargetId = step.target.form === 'single' ? step.target.component.id : step.target.from.id;
      const targetComp = deps.effects.model?.byId.get(firstTargetId);
      const targetPos: Vec3 = targetComp
        ? [
            (targetComp.aabb.min[0] + targetComp.aabb.max[0]) / 2,
            (targetComp.aabb.min[1] + targetComp.aabb.max[1]) / 2,
            (targetComp.aabb.min[2] + targetComp.aabb.max[2]) / 2,
          ]
        : [0, 1.5, 0];

      if (deps.viewport.flyTo) {
        deps.viewport.flyTo(step.camera, targetPos, 650);
      } else {
        deps.viewport.setPose(step.camera);
        deps.viewport.setTarget(targetPos);
      }
      deps.storyboard.set((s) => ({ ...s, activeStepId: step.id }));
      deps.camera.set((s) => ({ ...s, pose: clonePose(step.camera!) }));
    },

    isPlaying(): boolean {
      return deps.playback.get().playing;
    },
  };
}

/** 供 UI 显示：总时长。 */
export function totalDuration(steps: StoryboardStep[]): number {
  return steps.reduce((sum, s) => sum + s.durationMs, 0);
}

/** 供 UI 显示：把毫秒格式化成 `1:23`。 */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export { interpolatePose, interpolatePoseArc, ease };
