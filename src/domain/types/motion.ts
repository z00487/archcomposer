/**
 * 运镜（Camera Motion）类型 —— 步骤可选的「镜头自身运动」
 *
 * 依据：开题报告 §3.5「自动镜头编排」与开题答辩 PPT 第 9 页的镜头示例
 * 「01 全景环绕 · 360°」。
 *
 * **为什么需要它，而 `camera` 一个字段不够**：`camera` 描述的是这一步**停在哪**，
 * 是一个静态位姿。但讲解里有一类镜头是**动的**——绕建筑转一圈、从远处推近。
 * 这类镜头在原有的数据模型里无处表达：把它拆成若干个静态步骤既啰嗦，又会在
 * 语义上把「一次环绕」误读成「六次机位变化」。
 *
 * **设计上的克制**：本字段只描述「相对起始机位做什么运动」，不描述绝对轨迹。
 * 因此 `camera` 仍然是这一步的锚点（也是重定向时被重解的那个量），运镜只是在
 * 锚点上叠加的一个相对运动。这样**重定向与运镜不冲突**：换目标后 `camera` 重解，
 * 环绕仍然是「绕新目标转一圈」。
 */
import type { Vec3 } from './geometry.ts';

export const MotionKind = {
  /** 环绕：绕一个枢轴在水平面内旋转 */
  Orbit: 'orbit',
  /** 推拉：沿当前视线方向缓慢推进（zoomRatio < 1）或拉远（zoomRatio > 1） */
  Dolly: 'dolly',
  /** 漂移：小角度柔和侧移视差，营造纪录片呼吸感 */
  Drift: 'drift',
  /** 缓升揭示：缓慢升高相机并微绕枢轴，展现建筑立面与整体格局 */
  Crane: 'crane',
} as const;
export type MotionKind = (typeof MotionKind)[keyof typeof MotionKind];

export const MOTION_KIND_LABELS: Record<MotionKind, string> = {
  orbit: '环绕',
  dolly: '推拉',
  drift: '侧移视差',
  crane: '缓升揭示',
};

export interface CameraMotion {
  kind: MotionKind;
  /**
   * 环绕/侧移角度（度）。正数 = 俯视时顺时针（从东侧往南侧走），负数 = 逆时针。
   * 对 `dolly` 为 0。
   */
  degrees: number;
  /**
   * 枢轴（世界坐标）。`null` 表示用**步骤目标的包围盒中心**——这是常见情形，
   * 也是重定向后仍然正确的选择（换目标后枢轴自动跟着换）。
   */
  pivot: Vec3 | null;
  /** 仅 `dolly` 使用的距离缩放比（`< 1` 推近特写，`> 1` 拉远揭示，默认 0.84）。 */
  zoomRatio?: number;
  /** 仅 `crane` 使用的相机高度变化量（米，正数为缓升揭示，默认 2.4）。 */
  elevationDelta?: number;
}

/** 运镜的用户可读描述，如「环绕一周（360°）」。 */
export function describeMotion(motion: CameraMotion): string {
  if (motion.kind === MotionKind.Dolly) {
    const ratio = motion.zoomRatio ?? 0.84;
    return ratio <= 1 ? `缓慢推近特写（×${ratio.toFixed(2)}）` : `缓慢拉远揭示（×${ratio.toFixed(2)}）`;
  }
  if (motion.kind === MotionKind.Drift) {
    const deg = Math.round(motion.degrees || 16);
    return `柔和侧移视差（${deg}°）`;
  }
  if (motion.kind === MotionKind.Crane) {
    const lift = motion.elevationDelta ?? 2.4;
    return lift >= 0 ? `缓升揭示全貌（+${lift.toFixed(1)}m）` : `缓降贴近细部（${lift.toFixed(1)}m）`;
  }
  const deg = Math.round(motion.degrees);
  if (Math.abs(deg) === 360) return '环绕一周（360°）';
  if (Math.abs(deg) === 180) return '环绕半周（180°）';
  if (deg === 90) return '向右环绕 90°';
  if (deg === -90) return '向左环绕 90°';
  return `环绕 ${deg}°`;
}

/** 预设：UI 下拉框的选项。 */
export const MOTION_PRESETS: Array<{ kind: MotionKind; degrees: number; zoomRatio?: number; elevationDelta?: number; label: string }> = [
  { kind: 'orbit', degrees: 360, label: '全景环绕一周 · 360°' },
  { kind: 'orbit', degrees: 180, label: '环绕半周 · 180°' },
  { kind: 'orbit', degrees: 90, label: '向右环绕 90°' },
  { kind: 'orbit', degrees: -180, label: '反向环绕半周 · -180°' },
  { kind: 'dolly', degrees: 0, zoomRatio: 0.84, label: '缓慢推近特写 · Dolly In' },
  { kind: 'dolly', degrees: 0, zoomRatio: 1.22, label: '拉远揭示全局 · Dolly Out' },
  { kind: 'drift', degrees: 16, label: '柔和侧移视差 · Drift 16°' },
  { kind: 'crane', degrees: 10, elevationDelta: 2.4, label: '缓升揭示全貌 · Crane Rise' },
];

/** 构造一个环绕运镜。 */
export function orbitMotion(degrees: number, pivot: Vec3 | null = null): CameraMotion {
  return { kind: MotionKind.Orbit, degrees, pivot };
}

/** 构造一个推拉运镜。 */
export function dollyMotion(zoomRatio = 0.84, pivot: Vec3 | null = null): CameraMotion {
  return { kind: MotionKind.Dolly, degrees: 0, pivot, zoomRatio };
}

/** 构造一个柔和侧移视差运镜。 */
export function driftMotion(degrees = 16, pivot: Vec3 | null = null): CameraMotion {
  return { kind: MotionKind.Drift, degrees, pivot };
}

/** 构造一个宣传片缓升揭示运镜。 */
export function craneMotion(elevationDelta = 2.4, degrees = 10, pivot: Vec3 | null = null): CameraMotion {
  return { kind: MotionKind.Crane, degrees, pivot, elevationDelta };
}
