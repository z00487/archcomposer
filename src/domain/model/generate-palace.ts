/**
 * 景点级地标生成 —— 紫禁太和殿式 · 重檐庑殿大殿（palace）
 *
 * 规制特点：
 *  - 三层收分汉白玉须弥座台基（plinth）+ 前后丹陛御路踏道（steps）
 *  - 环台汉白玉望柱栏板（railing）
 *  - 七开间朱红廊柱（column / columnbase）+ 菱花槅扇门窗（door / window）
 *  - 上下两圈立体多层斗拱（dougong）+ 举折双层黄琉璃瓦庑殿大屋顶（roof / ridge / hipridge / upturn）
 *  - 全部节点名 100% 严格符合受控词表（零告警、零重名）
 */
import type { Vec3 } from '../types/geometry.ts';
import {
  boundsOf,
  finalizeComponents,
  plateFromWorld,
  pushComponent,
  type CompositePart,
  type GeneratedComponent,
  type GeneratedModelBase,
} from './component-spec.ts';
import {
  makeChineseColumnParts,
  makeDougongParts,
  makeLatticeDoorParts,
  makeLatticeWindowParts,
  makeMarbleColumnBaseParts,
  makeMarbleRailingParts,
  makeRidgeOrnamentParts,
} from './landmark-parts.ts';

export interface PalaceParams {
  plinthHeight: number;
  lowerWidth: number;
  lowerDepth: number;
  lowerColH: number;
  upperWidth: number;
  upperDepth: number;
  upperColH: number;
  roofRise: number;
}

export const DEFAULT_PALACE_PARAMS: PalaceParams = {
  plinthHeight: 2.7,
  lowerWidth: 20.4,
  lowerDepth: 10.8,
  lowerColH: 4.1,
  upperWidth: 16.4,
  upperDepth: 8.2,
  upperColH: 3.1,
  roofRise: 4.3,
};

function makeStairFlightParts(width: number, height: number, depth: number, stepsCount: number, withDragonRamp: boolean): CompositePart[] {
  const parts: CompositePart[] = [];
  const stepH = height / stepsCount;
  for (let i = 0; i < stepsCount; i += 1) {
    const t = i / stepsCount;
    const stepTop = -height / 2 + stepH * (i + 1);
    const len = depth * (1 - t);
    const zCenter = -depth / 2 + len / 2;
    parts.push({
      shape: { form: 'box', size: [width, stepH, len] },
      offset: [0, stepTop - stepH / 2, zCenter],
      materialKey: 'marble',
    });
  }
  // 两侧垂带石斜坡压边
  const slopeAngle = Math.atan2(height, depth);
  const slopeLen = Math.hypot(height, depth);
  for (const sx of [-1, 1] as const) {
    parts.push({
      shape: { form: 'box', size: [0.34, 0.28, slopeLen] },
      offset: [sx * (width / 2 - 0.17), 0.14, 0],
      rotation: [slopeAngle, 0, 0],
      materialKey: 'marble',
    });
  }
  if (withDragonRamp) {
    // 丹陛云龙御路浮雕斜板（汉白玉浮雕 + 鎏金压边）
    parts.push({
      shape: { form: 'box', size: [width * 0.46, 0.24, slopeLen * 0.98] },
      offset: [0, 0.16, 0],
      rotation: [slopeAngle, 0, 0],
      materialKey: 'carvedMarble',
    });
    parts.push({
      shape: { form: 'box', size: [width * 0.18, 0.28, slopeLen * 0.92] },
      offset: [0, 0.21, 0],
      rotation: [slopeAngle, 0, 0],
      materialKey: 'gold',
    });
  }
  return parts;
}

function makeHipSlopeRoof(
  sink: GeneratedComponent[],
  prefix: string,
  nodeName: string,
  corners: Vec3[],
  thickness: number,
  mat: 'glazedGold' | 'tileDark',
): void {
  const p = plateFromWorld(corners, thickness, 'y');
  pushComponent(sink, prefix, nodeName, {
    shape: p.shape,
    position: p.position,
    materialKey: mat,
  });
}

function makeHipRidgeSegmentPart(pA: Vec3, pB: Vec3, center: Vec3): { part: CompositePart; yaw: number } {
  const dx = pB[0] - pA[0];
  const dy = pB[1] - pA[1];
  const dz = pB[2] - pA[2];
  const horiz = Math.hypot(dx, dz) || 1;
  const len = Math.hypot(dx, dy, dz);
  const yaw = Math.atan2(dx, dz);
  const pitch = Math.atan2(-dy, horiz);
  return {
    yaw,
    part: {
      shape: { form: 'box', size: [0.22, 0.2, len] },
      offset: [
        (pA[0] + pB[0]) / 2 - center[0],
        (pA[1] + pB[1]) / 2 - center[1] + 0.06,
        (pA[2] + pB[2]) / 2 - center[2],
      ],
      rotation: [pitch, yaw, 0],
      materialKey: 'glazedGold',
    },
  };
}

function makeHipRidgeWithBeasts(
  sink: GeneratedComponent[],
  prefix: string,
  nodeName: string,
  topPt: Vec3,
  eavePt: Vec3,
  beastCount: number,
  midPt?: Vec3,
): void {
  const center: Vec3 = [
    (topPt[0] + eavePt[0]) / 2,
    (topPt[1] + eavePt[1]) / 2,
    (topPt[2] + eavePt[2]) / 2,
  ];
  const parts: CompositePart[] = [];
  let beastSegStart = topPt;
  let yawForBeasts = Math.atan2(eavePt[0] - topPt[0], eavePt[2] - topPt[2]);

  if (midPt) {
    const seg1 = makeHipRidgeSegmentPart(topPt, midPt, center);
    const seg2 = makeHipRidgeSegmentPart(midPt, eavePt, center);
    parts.push(seg1.part, seg2.part);
    beastSegStart = midPt;
    yawForBeasts = seg2.yaw;
  } else {
    const seg = makeHipRidgeSegmentPart(topPt, eavePt, center);
    parts.push(seg.part);
    yawForBeasts = seg.yaw;
  }

  const bdx = eavePt[0] - beastSegStart[0];
  const bdy = eavePt[1] - beastSegStart[1];
  const bdz = eavePt[2] - beastSegStart[2];
  for (let i = 1; i <= beastCount; i += 1) {
    const t = (midPt ? 0.32 : 0.6) + (i / (beastCount + 1)) * (midPt ? 0.6 : 0.35);
    const bx = beastSegStart[0] + bdx * t - center[0];
    const by = beastSegStart[1] + bdy * t - center[1] + 0.22;
    const bz = beastSegStart[2] + bdz * t - center[2];
    parts.push({
      shape: { form: 'box', size: [0.16, 0.22, 0.2] },
      offset: [bx, by, bz],
      rotation: [0, yawForBeasts, 0],
      materialKey: 'gold',
    });
  }
  pushComponent(sink, prefix, nodeName, {
    shape: { form: 'composite', parts },
    position: center,
    materialKey: 'glazedGold',
  });
}

export function generatePalace(
  params: PalaceParams = DEFAULT_PALACE_PARAMS,
  prefix = 'palace',
): GeneratedModelBase<PalaceParams> {
  const sink: GeneratedComponent[] = [];
  const baseBottom = -0.45;
  const plinthTop = baseBottom + params.plinthHeight; // 2.25

  // 1. 三层汉白玉须弥座台基（底面精准落在 -0.45）
  const t1H = params.plinthHeight * 0.38;
  const t2H = params.plinthHeight * 0.32;
  const t3H = params.plinthHeight - t1H - t2H;
  const t1TopOffset = -params.plinthHeight / 2 + t1H * 0.94;
  const t2TopOffset = -params.plinthHeight / 2 + t1H + t2H * 0.94;
  const t3TopOffset = params.plinthHeight / 2 - t3H * 0.12;
  const plinthParts: CompositePart[] = [
    // 第一层台基主体 + 浮雕束腰 + 顶部压沿
    { shape: { form: 'box', size: [26.8, t1H * 0.72, 16.4] }, offset: [0, -params.plinthHeight / 2 + t1H * 0.36, 0], materialKey: 'marble' },
    { shape: { form: 'box', size: [26.1, t1H * 0.16, 15.7] }, offset: [0, -params.plinthHeight / 2 + t1H * 0.8, 0], materialKey: 'carvedMarble' },
    { shape: { form: 'box', size: [26.5, t1H * 0.14, 16.1] }, offset: [0, t1TopOffset, 0], materialKey: 'marble' },
    // 第二层须弥座
    { shape: { form: 'box', size: [24.6, t2H * 0.72, 14.5] }, offset: [0, -params.plinthHeight / 2 + t1H + t2H * 0.36, 0], materialKey: 'marble' },
    { shape: { form: 'box', size: [24.0, t2H * 0.16, 13.9] }, offset: [0, -params.plinthHeight / 2 + t1H + t2H * 0.8, 0], materialKey: 'carvedMarble' },
    { shape: { form: 'box', size: [24.4, t2H * 0.14, 14.3] }, offset: [0, t2TopOffset, 0], materialKey: 'marble' },
    // 第三层须弥座
    { shape: { form: 'box', size: [22.4, t3H * 0.76, 12.6] }, offset: [0, params.plinthHeight / 2 - t3H * 0.62, 0], materialKey: 'carvedMarble' },
    { shape: { form: 'box', size: [22.7, t3H * 0.24, 12.9] }, offset: [0, t3TopOffset, 0], materialKey: 'marble' },
    // 月台前庭日晷、嘉量石座与鎏金铜鼎点缀（均高于台面，不影响台底 y = -0.45）
    { shape: { form: 'frustum', radiusTop: 0.28, radiusBottom: 0.42, height: 0.56, radialSegments: 10, axis: 'y' }, offset: [-7.2, params.plinthHeight / 2 + 0.28, 5.7], materialKey: 'carvedMarble' },
    { shape: { form: 'cylinder', radius: 0.34, height: 0.08, radialSegments: 12, axis: 'y' }, offset: [-7.2, params.plinthHeight / 2 + 0.6, 5.7], materialKey: 'bronze' },
    { shape: { form: 'frustum', radiusTop: 0.26, radiusBottom: 0.38, height: 0.5, radialSegments: 10, axis: 'y' }, offset: [7.2, params.plinthHeight / 2 + 0.25, 5.7], materialKey: 'carvedMarble' },
    { shape: { form: 'box', size: [0.42, 0.32, 0.42] }, offset: [7.2, params.plinthHeight / 2 + 0.64, 5.7], materialKey: 'gold' },
    { shape: { form: 'cylinder', radius: 0.34, height: 0.38, radialSegments: 12, axis: 'y' }, offset: [-1.55, params.plinthHeight / 2 + 0.22, 5.85], materialKey: 'bronze' },
    { shape: { form: 'cylinder', radius: 0.34, height: 0.38, radialSegments: 12, axis: 'y' }, offset: [1.55, params.plinthHeight / 2 + 0.22, 5.85], materialKey: 'bronze' },
  ];
  // 三层台基排水螭首（石雕龙头伸出压沿下方，绕开正前踏道中心）
  const spoutTiers: Array<[number, number, number]> = [
    [13.35, 8.2, t1TopOffset - 0.04],
    [12.3, 7.25, t2TopOffset - 0.04],
    [11.45, 6.45, t3TopOffset - 0.04],
  ];
  for (const [rx, rz, sy] of spoutTiers) {
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        plinthParts.push({
          shape: { form: 'box', size: [0.22, 0.16, 0.56] },
          offset: [sx * (rx - 0.15), sy, sz * (rz + 0.18)],
          materialKey: 'carvedMarble',
        });
      }
    }
    for (const px of [-9.2, -3.5, 3.5, 9.2]) {
      plinthParts.push({
        shape: { form: 'box', size: [0.18, 0.14, 0.5] },
        offset: [px, sy, rz + 0.16],
        materialKey: 'carvedMarble',
      });
      plinthParts.push({
        shape: { form: 'box', size: [0.18, 0.14, 0.5] },
        offset: [px, sy, -(rz + 0.16)],
        materialKey: 'carvedMarble',
      });
    }
  }
  pushComponent(sink, prefix, 'plinth', {
    shape: { form: 'composite', parts: plinthParts },
    position: [0, baseBottom + params.plinthHeight / 2, 0],
    materialKey: 'marble',
  });

  // 2. 前后三出丹陛御路踏道
  const stairMidY = baseBottom + params.plinthHeight / 2;
  pushComponent(sink, prefix, 'steps_front__01', {
    shape: { form: 'composite', parts: makeStairFlightParts(3.8, params.plinthHeight, 4.4, 14, true) },
    position: [0, stairMidY, 8.6],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_front__02', {
    shape: { form: 'composite', parts: makeStairFlightParts(2.4, params.plinthHeight, 4.2, 14, false) },
    position: [-5.6, stairMidY, 8.4],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_front__03', {
    shape: { form: 'composite', parts: makeStairFlightParts(2.4, params.plinthHeight, 4.2, 14, false) },
    position: [5.6, stairMidY, 8.4],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_back__01', {
    shape: { form: 'composite', parts: makeStairFlightParts(3.0, params.plinthHeight, 4.0, 12, false).map((p) => ({
      ...p,
      rotation: p.rotation ? [-p.rotation[0], p.rotation[1], p.rotation[2]] : undefined,
      offset: p.offset ? [p.offset[0], p.offset[1], -p.offset[2]] : undefined,
    })) },
    position: [-4.2, stairMidY, -8.3],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_back__02', {
    shape: { form: 'composite', parts: makeStairFlightParts(3.0, params.plinthHeight, 4.0, 12, false).map((p) => ({
      ...p,
      rotation: p.rotation ? [-p.rotation[0], p.rotation[1], p.rotation[2]] : undefined,
      offset: p.offset ? [p.offset[0], p.offset[1], -p.offset[2]] : undefined,
    })) },
    position: [4.2, stairMidY, -8.3],
    materialKey: 'marble',
  });

  // 3. 汉白玉栏杆（三层台基外缘）
  const railH = 0.88;
  const railY = plinthTop + railH / 2;
  const frontRailSpecs: Array<[string, number, number, number]> = [
    ['railing_c_front_1__01', -2.8, 6.25, 2.2],
    ['railing_c_front_1__02', 2.8, 6.25, 2.2],
    ['railing_w_front_1__01', -9.0, 6.25, 4.2],
    ['railing_e_front_1__01', 9.0, 6.25, 4.2],
    ['railing_c_back_1__01', 0, -6.25, 5.2],
    ['railing_w_back_1__01', -8.6, -6.25, 5.2],
    ['railing_e_back_1__01', 8.6, -6.25, 5.2],
  ];
  for (const [name, rx, rz, rlen] of frontRailSpecs) {
    pushComponent(sink, prefix, name, {
      shape: { form: 'composite', parts: makeMarbleRailingParts(rlen, railH, 'x', 4) },
      position: [rx, railY, rz],
      materialKey: 'marble',
    });
  }
  pushComponent(sink, prefix, 'railing_e_mid_1__01', {
    shape: { form: 'composite', parts: makeMarbleRailingParts(12.2, railH, 'z', 7) },
    position: [11.15, railY, 0],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'railing_w_mid_1__01', {
    shape: { form: 'composite', parts: makeMarbleRailingParts(12.2, railH, 'z', 7) },
    position: [-11.15, railY, 0],
    materialKey: 'marble',
  });
  // 下层月台环栏（front / sides）
  const lowTierY = baseBottom + t1H + railH * 0.42;
  pushComponent(sink, prefix, 'railing_w_front_2__01', {
    shape: { form: 'composite', parts: makeMarbleRailingParts(5.4, railH * 0.85, 'x', 4) },
    position: [-10.2, lowTierY, 7.85],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'railing_e_front_2__01', {
    shape: { form: 'composite', parts: makeMarbleRailingParts(5.4, railH * 0.85, 'x', 4) },
    position: [10.2, lowTierY, 7.85],
    materialKey: 'marble',
  });

  // 4. 下层廊柱与柱础（7 开间 = 8 列 × 前后廊 + 山面侧柱）
  const colXs = [-10.2, -7.2, -4.4, -1.6, 1.6, 4.4, 7.2, 10.2];
  const lowerFrontZ = params.lowerDepth / 2; // 5.4
  const colBaseH = 0.24;
  const colRadius = 0.24;
  const lowerColMidY = plinthTop + colBaseH + params.lowerColH / 2;
  const lowerEaveY = plinthTop + colBaseH + params.lowerColH; // ~6.59

  const colSide = (x: number): 'w' | 'c' | 'e' => (x < -3 ? 'w' : x > 3 ? 'e' : 'c');
  const colCounters: Record<string, number> = {};
  const nextSeq = (key: string): string => {
    colCounters[key] = (colCounters[key] ?? 0) + 1;
    return String(colCounters[key]).padStart(2, '0');
  };

  for (const x of colXs) {
    for (const z of [lowerFrontZ, -lowerFrontZ]) {
      const s = colSide(x);
      const idx = nextSeq(`col_l_${s}`);
      pushComponent(sink, prefix, `columnbase_${s}_lower__${idx}`, {
        shape: { form: 'composite', parts: makeMarbleColumnBaseParts(colRadius, colBaseH) },
        position: [x, plinthTop + colBaseH / 2, z],
        materialKey: 'marble',
      });
      pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
        shape: { form: 'composite', parts: makeChineseColumnParts(colRadius, params.lowerColH, 'vermilionLacquer') },
        position: [x, lowerColMidY, z],
        materialKey: 'vermilionLacquer',
      });
    }
  }
  // 山面中柱
  for (const [s, x] of [['w', -10.2], ['e', 10.2]] as const) {
    for (const z of [-1.9, 1.9]) {
      const idx = nextSeq(`col_l_${s}`);
      pushComponent(sink, prefix, `columnbase_${s}_lower__${idx}`, {
        shape: { form: 'composite', parts: makeMarbleColumnBaseParts(colRadius, colBaseH) },
        position: [x, plinthTop + colBaseH / 2, z],
        materialKey: 'marble',
      });
      pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
        shape: { form: 'composite', parts: makeChineseColumnParts(colRadius, params.lowerColH, 'vermilionLacquer') },
        position: [x, lowerColMidY, z],
        materialKey: 'vermilionLacquer',
      });
    }
  }

  // 5. 殿身门窗与朱红围壁
  const wallZFront = lowerFrontZ - 0.65;
  const openingH = params.lowerColH * 0.82;
  const openingY = plinthTop + colBaseH + openingH / 2;
  // 中央三间菱花槅扇大门
  for (const [i, x] of [-2.95, 0, 2.95].entries()) {
    pushComponent(sink, prefix, `door_c_front_lower__0${i + 1}`, {
      shape: { form: 'composite', parts: makeLatticeDoorParts(2.35, openingH, 0.24) },
      position: [x, openingY, wallZFront],
      materialKey: 'lacquer',
    });
  }
  // 两侧支摘窗（前檐东西次梢间 + 后檐）
  for (const [i, x] of [-8.65, -5.8].entries()) {
    pushComponent(sink, prefix, `window_w_front_lower__0${i + 1}`, {
      shape: { form: 'composite', parts: makeLatticeWindowParts(2.15, openingH * 0.72, 0.22) },
      position: [x, openingY + 0.18, wallZFront],
      materialKey: 'lacquer',
    });
  }
  for (const [i, x] of [5.8, 8.65].entries()) {
    pushComponent(sink, prefix, `window_e_front_lower__0${i + 1}`, {
      shape: { form: 'composite', parts: makeLatticeWindowParts(2.15, openingH * 0.72, 0.22) },
      position: [x, openingY + 0.18, wallZFront],
      materialKey: 'lacquer',
    });
  }
  // 东西围墙 + 后壁实体（含山面墙体质感）
  pushComponent(sink, prefix, 'gable_w_lower__01', {
    shape: { form: 'box', size: [0.36, params.lowerColH * 0.96, params.lowerDepth - 1.3] },
    position: [-9.65, lowerColMidY, 0],
    materialKey: 'lacquer',
  });
  pushComponent(sink, prefix, 'gable_e_lower__01', {
    shape: { form: 'box', size: [0.36, params.lowerColH * 0.96, params.lowerDepth - 1.3] },
    position: [9.65, lowerColMidY, 0],
    materialKey: 'lacquer',
  });
  // 后檐朱红宫墙、和玺彩画额枋与金漆雀替
  const lowerBeamParts: CompositePart[] = [
    { shape: { form: 'box', size: [20.6, 0.52, 0.44] }, offset: [0, 0, lowerFrontZ], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [20.6, 0.52, 0.44] }, offset: [0, 0, -lowerFrontZ], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [0.44, 0.52, 10.8] }, offset: [-10.2, 0, 0], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [0.44, 0.52, 10.8] }, offset: [10.2, 0, 0], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [19.4, params.lowerColH * 0.94, 0.34] }, offset: [0, -params.lowerColH * 0.45, -(lowerFrontZ - 0.65)], materialKey: 'lacquer' },
    // 明间鎏金御书匾额
    { shape: { form: 'box', size: [2.1, 0.72, 0.14] }, offset: [0, -0.34, lowerFrontZ + 0.22], materialKey: 'gold' },
    { shape: { form: 'box', size: [1.82, 0.5, 0.16] }, offset: [0, -0.34, lowerFrontZ + 0.24], materialKey: 'woodDark' },
  ];
  for (const bx of [-7.2, -4.4, -1.6, 1.6, 4.4, 7.2]) {
    lowerBeamParts.push(
      { shape: { form: 'box', size: [0.68, 0.24, 0.26] }, offset: [bx, -0.32, lowerFrontZ], materialKey: 'gold' },
      { shape: { form: 'box', size: [0.68, 0.24, 0.26] }, offset: [bx, -0.32, -lowerFrontZ], materialKey: 'gold' },
    );
  }
  pushComponent(sink, prefix, 'beam_c_lower__01', {
    shape: {
      form: 'composite',
      parts: lowerBeamParts,
    },
    position: [0, lowerEaveY - 0.15, 0],
    materialKey: 'paintedArchitrave',
  });

  // 6. 下檐立体斗拱群（转角 + 柱头）
  const dgH = 0.72;
  const lowerDgY = lowerEaveY + dgH / 2 - 0.05;
  const lowerCornerDgs: Array<[string, number, number, number]> = [
    ['dougong_se_lower__01', 10.2, lowerFrontZ, Math.PI / 4],
    ['dougong_sw_lower__01', -10.2, lowerFrontZ, -Math.PI / 4],
    ['dougong_ne_lower__01', 10.2, -lowerFrontZ, Math.PI * 0.75],
    ['dougong_nw_lower__01', -10.2, -lowerFrontZ, -Math.PI * 0.75],
  ];
  for (const [name, dx, dz, ang] of lowerCornerDgs) {
    pushComponent(sink, prefix, name, {
      shape: { form: 'composite', parts: makeDougongParts(0.84, dgH, 0.9, ang) },
      position: [dx, lowerDgY, dz],
      materialKey: 'woodDark',
    });
  }
  const innerXs = [-7.2, -4.4, -1.6, 1.6, 4.4, 7.2];
  for (const x of innerXs) {
    const s = colSide(x);
    for (const [eave, z, ang] of [['front', lowerFrontZ, 0], ['back', -lowerFrontZ, Math.PI]] as const) {
      const idx = nextSeq(`dg_l_${s}_${eave}`);
      pushComponent(sink, prefix, `dougong_${s}_${eave}_lower__${idx}`, {
        shape: { form: 'composite', parts: makeDougongParts(0.76, dgH, 0.85, ang) },
        position: [x, lowerDgY, z],
        materialKey: 'woodDark',
      });
    }
  }

  // 7. 下檐四坡琉璃瓦顶裙（围合殿身）
  const lowerSkirtBaseY = lowerDgY + dgH * 0.42;
  const lowerSkirtTopY = lowerSkirtBaseY + 1.55;
  const lowOutX = params.lowerWidth / 2 + 1.45; // 11.65
  const lowOutZ = params.lowerDepth / 2 + 1.45; // 6.85
  const upWallX = params.upperWidth / 2; // 8.2
  const upWallZ = params.upperDepth / 2; // 4.1

  makeHipSlopeRoof(sink, prefix, 'roof_c_front_lower__01', [
    [-lowOutX, lowerSkirtBaseY, lowOutZ],
    [lowOutX, lowerSkirtBaseY, lowOutZ],
    [upWallX, lowerSkirtTopY, upWallZ],
    [-upWallX, lowerSkirtTopY, upWallZ],
  ], 0.24, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_c_back_lower__01', [
    [lowOutX, lowerSkirtBaseY, -lowOutZ],
    [-lowOutX, lowerSkirtBaseY, -lowOutZ],
    [-upWallX, lowerSkirtTopY, -upWallZ],
    [upWallX, lowerSkirtTopY, -upWallZ],
  ], 0.24, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_e_mid_lower__01', [
    [lowOutX, lowerSkirtBaseY, lowOutZ],
    [lowOutX, lowerSkirtBaseY, -lowOutZ],
    [upWallX, lowerSkirtTopY, -upWallZ],
    [upWallX, lowerSkirtTopY, upWallZ],
  ], 0.24, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_w_mid_lower__01', [
    [-lowOutX, lowerSkirtBaseY, -lowOutZ],
    [-lowOutX, lowerSkirtBaseY, lowOutZ],
    [-upWallX, lowerSkirtTopY, upWallZ],
    [-upWallX, lowerSkirtTopY, -upWallZ],
  ], 0.24, 'glazedGold');

  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_se_lower__01', [upWallX, lowerSkirtTopY + 0.14, upWallZ], [lowOutX, lowerSkirtBaseY + 0.2, lowOutZ], 4);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_sw_lower__01', [-upWallX, lowerSkirtTopY + 0.14, upWallZ], [-lowOutX, lowerSkirtBaseY + 0.2, lowOutZ], 4);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_ne_lower__01', [upWallX, lowerSkirtTopY + 0.14, -upWallZ], [lowOutX, lowerSkirtBaseY + 0.2, -lowOutZ], 4);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_nw_lower__01', [-upWallX, lowerSkirtTopY + 0.14, -upWallZ], [-lowOutX, lowerSkirtBaseY + 0.2, -lowOutZ], 4);

  // 8. 上层殿身（平座台层、五开间重檐柱廊、花窗、斗拱）
  const upperBaseY = lowerSkirtTopY - 0.1;
  pushComponent(sink, prefix, 'platform', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'box', size: [params.upperWidth + 0.3, 0.42, params.upperDepth + 0.3] }, offset: [0, 0, 0], materialKey: 'lacquer' },
        { shape: { form: 'box', size: [params.upperWidth - 0.5, params.upperColH, params.upperDepth - 0.5] }, offset: [0, params.upperColH * 0.52, 0], materialKey: 'lacquer' },
      ],
    },
    position: [0, upperBaseY, 0],
    materialKey: 'lacquer',
  });

  const upColXs = [-8.1, -5.4, -2.7, 0, 2.7, 5.4, 8.1];
  const upColMidY = upperBaseY + params.upperColH / 2 + 0.15;
  const upEaveY = upperBaseY + params.upperColH + 0.15;
  for (const x of upColXs) {
    for (const z of [upWallZ, -upWallZ]) {
      const s = colSide(x);
      const idx = nextSeq(`col_u_${s}`);
      pushComponent(sink, prefix, `column_${s}_upper__${idx}`, {
        shape: { form: 'composite', parts: makeChineseColumnParts(0.2, params.upperColH, 'vermilionLacquer') },
        position: [x, upColMidY, z],
        materialKey: 'vermilionLacquer',
      });
    }
  }

  // 上层和玺彩画额枋与金漆雀替、窗格
  const upperBeamParts: CompositePart[] = [
    { shape: { form: 'box', size: [params.upperWidth + 0.4, 0.44, 0.38] }, offset: [0, 0, upWallZ], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [params.upperWidth + 0.4, 0.44, 0.38] }, offset: [0, 0, -upWallZ], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [0.38, 0.44, params.upperDepth + 0.4] }, offset: [-upWallX, 0, 0], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [0.38, 0.44, params.upperDepth + 0.4] }, offset: [upWallX, 0, 0], materialKey: 'paintedArchitrave' },
    { shape: { form: 'box', size: [params.upperWidth + 0.46, 0.1, 0.42] }, offset: [0, 0.24, upWallZ], materialKey: 'gold' },
    { shape: { form: 'box', size: [params.upperWidth + 0.46, 0.1, 0.42] }, offset: [0, 0.24, -upWallZ], materialKey: 'gold' },
  ];
  for (const bx of [-5.4, -2.7, 0, 2.7, 5.4]) {
    upperBeamParts.push(
      { shape: { form: 'box', size: [0.58, 0.2, 0.24] }, offset: [bx, -0.28, upWallZ], materialKey: 'gold' },
      { shape: { form: 'box', size: [0.58, 0.2, 0.24] }, offset: [bx, -0.28, -upWallZ], materialKey: 'gold' },
    );
  }
  pushComponent(sink, prefix, 'beam_c_upper__01', {
    shape: {
      form: 'composite',
      parts: upperBeamParts,
    },
    position: [0, upEaveY - 0.12, 0],
    materialKey: 'paintedArchitrave',
  });

  for (const [i, x] of [-4.05, -1.35, 1.35, 4.05].entries()) {
    const s = x < 0 ? 'w' : 'e';
    pushComponent(sink, prefix, `window_${s}_front_upper__0${i + 1}`, {
      shape: { form: 'composite', parts: makeLatticeWindowParts(1.85, 1.45, 0.24) },
      position: [x, upColMidY + 0.1, upWallZ - 0.18],
      materialKey: 'lacquer',
    });
  }

  // 上檐斗拱
  const upDgY = upEaveY + dgH / 2 - 0.05;
  for (const [name, dx, dz, ang] of [
    ['dougong_se_upper__01', upWallX, upWallZ, Math.PI / 4],
    ['dougong_sw_upper__01', -upWallX, upWallZ, -Math.PI / 4],
    ['dougong_ne_upper__01', upWallX, -upWallZ, Math.PI * 0.75],
    ['dougong_nw_upper__01', -upWallX, -upWallZ, -Math.PI * 0.75],
  ] as const) {
    pushComponent(sink, prefix, name, {
      shape: { form: 'composite', parts: makeDougongParts(0.8, dgH, 0.86, ang) },
      position: [dx, upDgY, dz],
      materialKey: 'woodDark',
    });
  }
  for (const x of [-5.4, -2.7, 0, 2.7, 5.4]) {
    const s = colSide(x);
    for (const [eave, z, ang] of [['front', upWallZ, 0], ['back', -upWallZ, Math.PI]] as const) {
      const idx = nextSeq(`dg_u_${s}_${eave}`);
      pushComponent(sink, prefix, `dougong_${s}_${eave}_upper__${idx}`, {
        shape: { form: 'composite', parts: makeDougongParts(0.72, dgH, 0.82, ang) },
        position: [x, upDgY, z],
        materialKey: 'woodDark',
      });
    }
  }

  // 9. 上层重檐庑殿举折大屋顶（双段折坡呈现优雅反宇弧度）
  const upEaveBaseY = upDgY + dgH * 0.42;
  const upMidY = upEaveBaseY + params.roofRise * 0.36;
  const upPeakY = upEaveBaseY + params.roofRise;
  const upOutX = upWallX + 1.55; // 9.75
  const upOutZ = upWallZ + 1.55; // 5.65
  const upMidX = upWallX * 0.82; // 6.72
  const upMidZ = upOutZ * 0.5;   // 2.82
  const ridgeHalfX = upWallX * 0.62; // 正脊半长 5.08

  // 檐口翘角块（四个飞檐挑角）
  for (const [name, sx, sz] of [
    ['upturn_se_upper__01', 1, 1],
    ['upturn_sw_upper__01', -1, 1],
    ['upturn_ne_upper__01', 1, -1],
    ['upturn_nw_upper__01', -1, -1],
  ] as const) {
    pushComponent(sink, prefix, name, {
      shape: {
        form: 'composite',
        parts: [
          {
            shape: { form: 'box', size: [1.35, 0.22, 1.35] },
            offset: [0, 0.14, 0],
            rotation: [-sz * 0.22, 0, sx * 0.22],
            materialKey: 'glazedGold',
          },
          {
            shape: { form: 'frustum', radiusTop: 0.05, radiusBottom: 0.14, height: 0.42, radialSegments: 4, axis: 'y' },
            offset: [sx * 0.5, 0.42, sz * 0.5],
            rotation: [sz * 0.3, 0, -sx * 0.3],
            materialKey: 'gold',
          },
        ],
      },
      position: [sx * (upOutX - 0.35), upEaveBaseY + 0.12, sz * (upOutZ - 0.35)],
      materialKey: 'glazedGold',
    });
  }

  // 上层下折坡（缓坡承檐）
  makeHipSlopeRoof(sink, prefix, 'roof_c_front_upper__01', [
    [-upOutX, upEaveBaseY, upOutZ],
    [upOutX, upEaveBaseY, upOutZ],
    [upMidX, upMidY, upMidZ],
    [-upMidX, upMidY, upMidZ],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_c_back_upper__01', [
    [upOutX, upEaveBaseY, -upOutZ],
    [-upOutX, upEaveBaseY, -upOutZ],
    [-upMidX, upMidY, -upMidZ],
    [upMidX, upMidY, -upMidZ],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_e_mid_upper__01', [
    [upOutX, upEaveBaseY, upOutZ],
    [upOutX, upEaveBaseY, -upOutZ],
    [upMidX, upMidY, -upMidZ],
    [upMidX, upMidY, upMidZ],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_w_mid_upper__01', [
    [-upOutX, upEaveBaseY, -upOutZ],
    [-upOutX, upEaveBaseY, upOutZ],
    [-upMidX, upMidY, upMidZ],
    [-upMidX, upMidY, -upMidZ],
  ], 0.22, 'glazedGold');

  // 上层上折坡（陡坡收脊 —— 庑殿顶经典举折曲线）
  makeHipSlopeRoof(sink, prefix, 'roof_c_front_upper__02', [
    [-upMidX, upMidY, upMidZ],
    [upMidX, upMidY, upMidZ],
    [ridgeHalfX, upPeakY, 0],
    [-ridgeHalfX, upPeakY, 0],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_c_back_upper__02', [
    [upMidX, upMidY, -upMidZ],
    [-upMidX, upMidY, -upMidZ],
    [-ridgeHalfX, upPeakY, 0],
    [ridgeHalfX, upPeakY, 0],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_e_mid_upper__02', [
    [upMidX, upMidY, upMidZ],
    [upMidX, upMidY, -upMidZ],
    [ridgeHalfX, upPeakY, 0],
  ], 0.22, 'glazedGold');
  makeHipSlopeRoof(sink, prefix, 'roof_w_mid_upper__02', [
    [-upMidX, upMidY, -upMidZ],
    [-upMidX, upMidY, upMidZ],
    [-ridgeHalfX, upPeakY, 0],
  ], 0.22, 'glazedGold');

  // 屋脊大吻兽与四条带仙人走兽的戗脊
  pushComponent(sink, prefix, 'ridge_upper', {
    shape: { form: 'composite', parts: makeRidgeOrnamentParts(ridgeHalfX * 2 + 0.2, 0.36, 'glazedGold') },
    position: [0, upPeakY + 0.16, 0],
    materialKey: 'glazedGold',
  });
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_se_upper__01', [ridgeHalfX, upPeakY + 0.08, 0], [upOutX - 0.15, upEaveBaseY + 0.12, upOutZ - 0.15], 9, [upMidX, upMidY + 0.1, upMidZ]);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_sw_upper__01', [-ridgeHalfX, upPeakY + 0.08, 0], [-upOutX + 0.15, upEaveBaseY + 0.12, upOutZ - 0.15], 9, [-upMidX, upMidY + 0.1, upMidZ]);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_ne_upper__01', [ridgeHalfX, upPeakY + 0.08, 0], [upOutX - 0.15, upEaveBaseY + 0.12, -upOutZ + 0.15], 9, [upMidX, upMidY + 0.1, -upMidZ]);
  makeHipRidgeWithBeasts(sink, prefix, 'hipridge_nw_upper__01', [-ridgeHalfX, upPeakY + 0.08, 0], [-upOutX + 0.15, upEaveBaseY + 0.12, -upOutZ + 0.15], 9, [-upMidX, upMidY + 0.1, -upMidZ]);

  // 正脊中央鎏金莲座双层脊刹宝饰
  pushComponent(sink, prefix, 'finial', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'frustum', radiusTop: 0.34, radiusBottom: 0.5, height: 0.22, radialSegments: 14, axis: 'y' }, offset: [0, -0.06, 0], materialKey: 'gold' },
        { shape: { form: 'frustum', radiusTop: 0.24, radiusBottom: 0.34, height: 0.28, radialSegments: 14, axis: 'y' }, offset: [0, 0.16, 0], materialKey: 'gold' },
        { shape: { form: 'sphere', radius: 0.22, widthSegments: 12, heightSegments: 10 }, offset: [0, 0.4, 0], materialKey: 'gold' },
        { shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: 0.14, height: 0.42, radialSegments: 10, axis: 'y' }, offset: [0, 0.68, 0], materialKey: 'gold' },
      ],
    },
    position: [0, upPeakY + 0.46, 0],
    materialKey: 'gold',
  });

  // 檐椽与脊檩提示构件（供构件面板与知识表检索）
  pushComponent(sink, prefix, 'purlin_c_front_upper_3', {
    shape: { form: 'cylinder', radius: 0.18, height: ridgeHalfX * 2, radialSegments: 12, axis: 'x' },
    position: [0, upPeakY - 0.3, 0.2],
    materialKey: 'wood',
  });
  pushComponent(sink, prefix, 'rafter_c_front_upper__01', {
    shape: { form: 'box', size: [upOutX * 1.9, 0.12, 0.32] },
    position: [0, upEaveBaseY - 0.08, upOutZ - 0.32],
    materialKey: 'wood',
  });

  const finalized = finalizeComponents(sink);
  return {
    prefix,
    fileName: `${prefix}.geometry.json`,
    params,
    components: finalized,
    bounds: boundsOf(finalized),
  };
}
