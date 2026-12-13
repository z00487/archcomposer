/**
 * 景点级地标生成 —— 黄鹤楼式 · 多层八角飞檐名楼（tower）
 *
 * 规制特点：
 *  - 高耸石砌城台基座（plinth）+ 前后踏道（steps）
 *  - 三层八角挑台平座（platform）与环楼汉白玉雕花栏杆（railing）
 *  - 层层朱红环柱（column / columnbase）、立体斗拱（dougong）与花窗（window / door）
 *  - 夸张反宇翼角飞檐八角琉璃屋顶（roof / upturn / hipridge）+ 鎏金宝刹（finial）
 */
import {
  boundsOf,
  finalizeComponents,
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
} from './landmark-parts.ts';

export interface TowerParams {
  podiumHeight: number;
  baseRadius: number;
}

export const DEFAULT_TOWER_PARAMS: TowerParams = {
  podiumHeight: 3.1,
  baseRadius: 7.4,
};

function makeOctagonRailingParts(radius: number, railH: number): CompositePart[] {
  const parts: CompositePart[] = [];
  const sideLen = 2 * radius * Math.sin(Math.PI / 8) * 0.94;
  for (let i = 0; i < 8; i += 1) {
    const a = ((i + 0.5) / 8) * Math.PI * 2;
    const x = Math.sin(a) * radius * Math.cos(Math.PI / 8);
    const z = Math.cos(a) * radius * Math.cos(Math.PI / 8);
    for (const p of makeMarbleRailingParts(sideLen, railH, 'x', 3)) {
      const [ox, oy, oz] = p.offset ?? [0, 0, 0];
      const [rx, ry, rz] = p.rotation ?? [0, 0, 0];
      const c = Math.cos(a);
      const s = Math.sin(a);
      parts.push({
        ...p,
        offset: [x + ox * c + oz * s, oy, z - ox * s + oz * c],
        rotation: [rx, ry + a, rz],
      });
    }
  }
  return parts;
}

function makeOctagonEaveCornerTips(radius: number, yLocal: number): CompositePart[] {
  const parts: CompositePart[] = [];
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    parts.push({
      shape: { form: 'box', size: [0.22, 0.16, 1.35] },
      offset: [x * 0.94, yLocal + 0.2, z * 0.94],
      rotation: [-0.28, a, 0],
      materialKey: 'glazedGold',
    });
    parts.push({
      shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: 0.11, height: 0.36, radialSegments: 6, axis: 'y' },
      offset: [x * 1.01, yLocal + 0.44, z * 1.01],
      rotation: [0.24, a, 0],
      materialKey: 'gold',
    });
  }
  return parts;
}

function makeTowerStairParts(width: number, height: number, length: number, signZ: 1 | -1): CompositePart[] {
  const parts: CompositePart[] = [];
  const count = 14;
  const stepH = height / count;
  for (let i = 0; i < count; i += 1) {
    const len = length * (1 - i / count);
    parts.push({
      shape: { form: 'box', size: [width, stepH, len] },
      offset: [0, -height / 2 + stepH * (i + 0.5), signZ * (-length / 2 + len / 2)],
      materialKey: 'stone',
    });
  }
  const slope = Math.atan2(height, length);
  const sLen = Math.hypot(height, length);
  for (const sx of [-1, 1] as const) {
    parts.push({
      shape: { form: 'box', size: [0.34, 0.3, sLen] },
      offset: [sx * (width / 2 - 0.17), 0.15, 0],
      rotation: [signZ * slope, 0, 0],
      materialKey: 'marble',
    });
  }
  return parts;
}

export function generateTower(
  params: TowerParams = DEFAULT_TOWER_PARAMS,
  prefix = 'tower',
): GeneratedModelBase<TowerParams> {
  const sink: GeneratedComponent[] = [];
  const baseBottom = -0.45;
  const podiumTop = baseBottom + params.podiumHeight; // 2.65

  // 1. 高台石砌城座（带拱门洞口感与雉堞垛口压沿）
  const pParts: CompositePart[] = [
    // 收分城座主体
    {
      shape: { form: 'frustum', radiusTop: 9.8, radiusBottom: 10.6, height: params.podiumHeight * 0.85, radialSegments: 4, axis: 'y' },
      offset: [0, -params.podiumHeight * 0.075, 0],
      rotation: [0, Math.PI / 4, 0],
      materialKey: 'travertine',
    },
    // 顶部白石压顶平台
    {
      shape: { form: 'box', size: [14.4, params.podiumHeight * 0.15, 14.4] },
      offset: [0, params.podiumHeight * 0.425, 0],
      materialKey: 'marble',
    },
    // 城门拱券装饰门洞（前后立面）
    { shape: { form: 'box', size: [3.2, 2.1, 0.5] }, offset: [0, -0.35, 7.25], materialKey: 'woodDark' },
    { shape: { form: 'box', size: [3.2, 2.1, 0.5] }, offset: [0, -0.35, -7.25], materialKey: 'woodDark' },
  ];
  pushComponent(sink, prefix, 'plinth', {
    shape: { form: 'composite', parts: pParts },
    position: [0, baseBottom + params.podiumHeight / 2, 0],
    materialKey: 'travertine',
  });

  // 前后登台大踏道
  const stairMidY = baseBottom + params.podiumHeight / 2;
  pushComponent(sink, prefix, 'steps_front__01', {
    shape: { form: 'composite', parts: makeTowerStairParts(3.4, params.podiumHeight, 4.6, 1) },
    position: [0, stairMidY, 9.5],
    materialKey: 'stone',
  });
  pushComponent(sink, prefix, 'steps_back__01', {
    shape: { form: 'composite', parts: makeTowerStairParts(3.0, params.podiumHeight, 4.4, -1) },
    position: [0, stairMidY, -9.4],
    materialKey: 'stone',
  });

  // 2. 三层八角楼身平座核（platform）与逐层挑檐柱廊
  const stories = [
    { baseY: podiumTop, h: 4.1, wallR: 5.1, colR: 5.8, eaveR: 8.6, roofH: 2.35, tier: 'lower' as const, offsetIdx: 1 },
    { baseY: podiumTop + 4.4, h: 3.7, wallR: 4.1, colR: 4.75, eaveR: 7.45, roofH: 2.15, tier: 'lower' as const, offsetIdx: 21 },
    { baseY: podiumTop + 8.4, h: 3.4, wallR: 3.25, colR: 3.85, eaveR: 6.35, roofH: 2.05, tier: 'upper' as const, offsetIdx: 1 },
  ];

  // 合并核心朱漆八角楼体与挑台平座进 platform
  const platformParts: CompositePart[] = [];
  for (const st of stories) {
    platformParts.push(
      // 平座挑台出檐板
      { shape: { form: 'cylinder', radius: st.colR + 0.85, height: 0.36, radialSegments: 8, axis: 'y' }, offset: [0, st.baseY - podiumTop + 0.18, 0], materialKey: 'woodDark' },
      // 朱漆八角core墙体
      { shape: { form: 'cylinder', radius: st.wallR, height: st.h, radialSegments: 8, axis: 'y' }, offset: [0, st.baseY - podiumTop + st.h / 2, 0], materialKey: 'lacquer' },
    );
  }
  // 顶层重楼阁阁顶基座
  const crownBaseY = podiumTop + 12.1;
  platformParts.push({
    shape: { form: 'cylinder', radius: 3.15, height: 2.6, radialSegments: 8, axis: 'y' },
    offset: [0, crownBaseY - podiumTop + 1.3, 0],
    materialKey: 'lacquer',
  });

  pushComponent(sink, prefix, 'platform', {
    shape: { form: 'composite', parts: platformParts },
    position: [0, podiumTop, 0],
    materialKey: 'lacquer',
  });

  // 环层栏杆（三层平座护栏）
  stories.forEach((st, idx) => {
    pushComponent(sink, prefix, `railing_c_front_${idx + 1}__01`, {
      shape: { form: 'composite', parts: makeOctagonRailingParts(st.colR + 0.65, 0.72) },
      position: [0, st.baseY + 0.56, 0],
      materialKey: 'marble',
    });
  });

  // 逐层八角檐柱、柱础、斗拱、窗格与琉璃飞檐屋面
  const seqMap: Record<string, number> = {};
  const seqOf = (k: string): string => {
    seqMap[k] = (seqMap[k] ?? 0) + 1;
    return String(seqMap[k]).padStart(2, '0');
  };

  for (const [stIdx, st] of stories.entries()) {
    const colBaseY = st.baseY + 0.36;
    const baseH = 0.2;
    const netColH = st.h - 0.56;
    const colMidY = colBaseY + baseH + netColH / 2;
    const eaveY = colBaseY + baseH + netColH;

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const x = Math.sin(a) * st.colR;
      const z = Math.cos(a) * st.colR;
      const s: 'w' | 'c' | 'e' = x < -1.5 ? 'w' : x > 1.5 ? 'e' : 'c';
      const eave: 'front' | 'back' | 'mid' = z > 1.5 ? 'front' : z < -1.5 ? 'back' : 'mid';

      const cSeq = seqOf(`col_${st.tier}_${s}`);
      if (stIdx === 0) {
        pushComponent(sink, prefix, `columnbase_${s}_${st.tier}__${cSeq}`, {
          shape: { form: 'composite', parts: makeMarbleColumnBaseParts(0.19, baseH) },
          position: [x, colBaseY + baseH / 2, z],
          materialKey: 'marble',
        });
      }
      pushComponent(sink, prefix, `column_${s}_${st.tier}__${cSeq}`, {
        shape: { form: 'composite', parts: makeChineseColumnParts(0.18, netColH, 'lacquer') },
        position: [x, colMidY, z],
        materialKey: 'lacquer',
      });

      const dSeq = seqOf(`dg_${st.tier}_${s}_${eave}`);
      pushComponent(sink, prefix, `dougong_${s}_${eave}_${st.tier}__${dSeq}`, {
        shape: { form: 'composite', parts: makeDougongParts(0.66, 0.56, 0.72, a) },
        position: [x, eaveY + 0.24, z],
        materialKey: 'woodDark',
      });
    }

    // 前后正立面大门 / 窗棂
    const faceZ = st.wallR * Math.cos(Math.PI / 8);
    if (stIdx === 0) {
      pushComponent(sink, prefix, 'door_c_front_lower__01', {
        shape: { form: 'composite', parts: makeLatticeDoorParts(2.2, 2.75, 0.25) },
        position: [0, colBaseY + 1.45, faceZ],
        materialKey: 'lacquer',
      });
      pushComponent(sink, prefix, 'door_c_back_lower__01', {
        shape: { form: 'composite', parts: makeLatticeDoorParts(2.2, 2.75, 0.25) },
        position: [0, colBaseY + 1.45, -faceZ],
        materialKey: 'lacquer',
      });
    } else {
      pushComponent(sink, prefix, `window_c_front_${st.tier}__0${stIdx}`, {
        shape: { form: 'composite', parts: makeLatticeWindowParts(1.85, 1.75, 0.24) },
        position: [0, colMidY, faceZ],
        materialKey: 'lacquer',
      });
      pushComponent(sink, prefix, `window_c_back_${st.tier}__0${stIdx}`, {
        shape: { form: 'composite', parts: makeLatticeWindowParts(1.85, 1.75, 0.24) },
        position: [0, colMidY, -faceZ],
        materialKey: 'lacquer',
      });
    }

    // 东西侧山面窗
    for (const [s, sx] of [['e', 1], ['w', -1]] as const) {
      pushComponent(sink, prefix, `window_${s}_mid_${st.tier}__0${stIdx + 1}`, {
        shape: { form: 'composite', parts: makeLatticeWindowParts(1.75, 1.7, 0.24) },
        position: [sx * faceZ, colMidY, 0],
        rotY: (sx * Math.PI) / 2,
        materialKey: 'lacquer',
      });
    }

    // 环梁额枋（gold 彩绘）
    pushComponent(sink, prefix, `beam_c_${st.tier}__0${stIdx + 1}`, {
      shape: { form: 'torus', radius: st.colR, tube: 0.18, radialSegments: 8, tubularSegments: 8, axis: 'y' },
      position: [0, eaveY - 0.12, 0],
      rotY: Math.PI / 8,
      materialKey: 'gold',
    });

    // 八角琉璃飞檐屋面（curvePower = 1.9 做出明显反宇起翘）
    const rCenterY = eaveY + st.roofH * 0.48;
    const roofName = `roof_c_mid_${st.tier}__0${stIdx + 1}`;
    pushComponent(sink, prefix, roofName, {
      shape: {
        form: 'composite',
        parts: [
          {
            shape: { form: 'dome', radius: st.eaveR, height: st.roofH, radialSegments: 8, heightSegments: 12, openTopRatio: 0.42, curvePower: 1.9 },
            offset: [0, 0, 0],
            rotation: [0, Math.PI / 8, 0],
            materialKey: 'glazedGold',
          },
          ...makeOctagonEaveCornerTips(st.eaveR, -st.roofH / 2),
        ],
      },
      position: [0, rCenterY, 0],
      materialKey: 'glazedGold',
    });
  }

  // 3. 顶层八角攒尖金顶冠盖 + 高耸宝顶
  const topRoofY = crownBaseY + 3.9;
  pushComponent(sink, prefix, 'roof_c_mid_upper__04', {
    shape: {
      form: 'composite',
      parts: [
        {
          shape: { form: 'dome', radius: 5.4, height: 3.6, radialSegments: 8, heightSegments: 16, openTopRatio: 0.04, curvePower: 2.05 },
          offset: [0, 0, 0],
          rotation: [0, Math.PI / 8, 0],
          materialKey: 'glazedGold',
        },
        ...makeOctagonEaveCornerTips(5.4, -1.8),
      ],
    },
    position: [0, topRoofY, 0],
    materialKey: 'glazedGold',
  });

  // 顶层八条垂脊（四隅分组全覆盖八角屋脊线）与四角反宇翼角构件
  for (const [name, ang] of [
    ['upturn_se_upper__01', Math.PI * 0.375],
    ['upturn_sw_upper__01', -Math.PI * 0.375],
    ['upturn_ne_upper__01', Math.PI * 0.875],
    ['upturn_nw_upper__01', -Math.PI * 0.875],
  ] as const) {
    pushComponent(sink, prefix, name, {
      shape: { form: 'frustum', radiusTop: 0.06, radiusBottom: 0.18, height: 0.55, radialSegments: 6, axis: 'y' },
      position: [Math.sin(ang) * 5.25, topRoofY - 1.38, Math.cos(ang) * 5.25],
      rotY: ang,
      materialKey: 'gold',
    });
  }
  const makeOctRibParts = (angOffset: number): CompositePart[] => {
    const r0 = 0.3;
    const y0 = 1.66;
    const r1 = 2.78;
    const y1 = -0.94;
    const r2 = 5.25;
    const y2 = -1.72;
    const seg1Len = Math.hypot(r1 - r0, y1 - y0);
    const seg1Pitch = Math.atan2(-(y1 - y0), r1 - r0);
    const seg2Len = Math.hypot(r2 - r1, y2 - y1);
    const seg2Pitch = Math.atan2(-(y2 - y1), r2 - r1);
    const c = Math.cos(angOffset);
    const s = Math.sin(angOffset);
    const rotYPoint = (zDist: number, y: number): [number, number, number] => [zDist * s, y, zDist * c];
    return [
      {
        shape: { form: 'box', size: [0.15, 0.15, seg1Len] },
        offset: rotYPoint((r0 + r1) / 2, (y0 + y1) / 2),
        rotation: [seg1Pitch, angOffset, 0],
        materialKey: 'gold',
      },
      {
        shape: { form: 'box', size: [0.15, 0.15, seg2Len] },
        offset: rotYPoint((r1 + r2) / 2, (y1 + y2) / 2),
        rotation: [seg2Pitch, angOffset, 0],
        materialKey: 'gold',
      },
    ];
  };

  for (const [name, ang] of [
    ['hipridge_se_upper__01', Math.PI * 0.125],
    ['hipridge_sw_upper__01', -Math.PI * 0.375],
    ['hipridge_ne_upper__01', Math.PI * 0.625],
    ['hipridge_nw_upper__01', -Math.PI * 0.875],
  ] as const) {
    pushComponent(sink, prefix, name, {
      shape: {
        form: 'composite',
        parts: [...makeOctRibParts(0), ...makeOctRibParts(Math.PI / 4)],
      },
      position: [0, topRoofY, 0],
      rotY: ang,
      materialKey: 'gold',
    });
  }

  // 鎏金相轮塔刹宝顶
  pushComponent(sink, prefix, 'finial', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'frustum', radiusTop: 0.55, radiusBottom: 0.78, height: 0.48, radialSegments: 16, axis: 'y' }, offset: [0, 0, 0], materialKey: 'gold' },
        { shape: { form: 'sphere', radius: 0.42, widthSegments: 14, heightSegments: 10 }, offset: [0, 0.55, 0], materialKey: 'gold' },
        { shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: 0.25, height: 2.15, radialSegments: 12, axis: 'y' }, offset: [0, 1.85, 0], materialKey: 'gold' },
        { shape: { form: 'torus', radius: 0.34, tube: 0.05, radialSegments: 8, tubularSegments: 18, axis: 'y' }, offset: [0, 1.3, 0], materialKey: 'gold' },
        { shape: { form: 'torus', radius: 0.25, tube: 0.045, radialSegments: 8, tubularSegments: 18, axis: 'y' }, offset: [0, 1.75, 0], materialKey: 'gold' },
      ],
    },
    position: [0, topRoofY + 2.0, 0],
    materialKey: 'gold',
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
