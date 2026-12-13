/**
 * 景点级地标生成 —— 天坛祈年殿式 · 三重檐攒尖圆殿（rotunda）
 *
 * 规制特点：
 *  - 三层同心圆形汉白玉祈谷坛（plinth）+ 四向石阶踏道（steps）
 *  - 环坛雕花汉白玉栏杆（railing）
 *  - 双环朱红十二柱廊（column / columnbase）与菱花窗（window / door）
 *  - 三重收分深蓝琉璃攒尖曲坡圆檐（roof_lower / roof_upper）+ 立体斗拱 + 鎏金宝顶（finial）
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

export interface RotundaParams {
  altarHeight: number;
  baseRadius: number;
  hallHeight: number;
}

export const DEFAULT_ROTUNDA_PARAMS: RotundaParams = {
  altarHeight: 2.55,
  baseRadius: 11.4,
  hallHeight: 7.4,
};

function makeRadialStairParts(width: number, height: number, length: number, signZ: 1 | -1): CompositePart[] {
  const parts: CompositePart[] = [];
  const count = 12;
  const stepH = height / count;
  for (let i = 0; i < count; i += 1) {
    const len = length * (1 - i / count);
    parts.push({
      shape: { form: 'box', size: [width, stepH, len] },
      offset: [0, -height / 2 + stepH * (i + 0.5), signZ * (-length / 2 + len / 2)],
      materialKey: 'marble',
    });
  }
  const slope = Math.atan2(height, length);
  const sLen = Math.hypot(height, length);
  for (const sx of [-1, 1] as const) {
    parts.push({
      shape: { form: 'box', size: [0.3, 0.24, sLen] },
      offset: [sx * (width / 2 - 0.15), 0.14, 0],
      rotation: [signZ * slope, 0, 0],
      materialKey: 'marble',
    });
  }
  parts.push({
    shape: { form: 'box', size: [width * 0.36, 0.18, sLen * 0.96] },
    offset: [0, 0.16, 0],
    rotation: [signZ * slope, 0, 0],
    materialKey: 'travertine',
  });
  return parts;
}

function makeCircularRailingRing(radius: number, railH: number, segments = 16): CompositePart[] {
  const parts: CompositePart[] = [];
  const chord = 2 * radius * Math.sin(Math.PI / segments) * 0.95;
  for (let i = 0; i < segments; i += 1) {
    const a = ((i + 0.5) / segments) * Math.PI * 2;
    const x = Math.sin(a) * radius;
    const z = Math.cos(a) * radius;
    // 在入口四向留缺口，让石阶通达坛面
    const cardinalDist = Math.min(Math.abs(Math.sin(a)), Math.abs(Math.cos(a)));
    if (cardinalDist < 0.22) continue;
    for (const p of makeMarbleRailingParts(chord, railH, 'x', 2)) {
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

export function generateRotunda(
  params: RotundaParams = DEFAULT_ROTUNDA_PARAMS,
  prefix = 'rotunda',
): GeneratedModelBase<RotundaParams> {
  const sink: GeneratedComponent[] = [];
  const baseBottom = -0.45;
  const altarTop = baseBottom + params.altarHeight; // 2.1

  // 1. 三层同心圆形祈谷坛（汉白玉石坛 + 束腰雕饰）
  const h1 = params.altarHeight * 0.36;
  const h2 = params.altarHeight * 0.33;
  const h3 = params.altarHeight - h1 - h2;
  pushComponent(sink, prefix, 'plinth', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'frustum', radiusTop: 11.2, radiusBottom: 11.5, height: h1 * 0.82, radialSegments: 48, axis: 'y' }, offset: [0, -params.altarHeight / 2 + h1 * 0.41, 0], materialKey: 'marble' },
        { shape: { form: 'frustum', radiusTop: 11.35, radiusBottom: 11.1, height: h1 * 0.2, radialSegments: 48, axis: 'y' }, offset: [0, -params.altarHeight / 2 + h1 * 0.9, 0], materialKey: 'travertine' },
        { shape: { form: 'frustum', radiusTop: 9.6, radiusBottom: 9.85, height: h2 * 0.82, radialSegments: 48, axis: 'y' }, offset: [0, -params.altarHeight / 2 + h1 + h2 * 0.41, 0], materialKey: 'marble' },
        { shape: { form: 'frustum', radiusTop: 9.75, radiusBottom: 9.5, height: h2 * 0.2, radialSegments: 48, axis: 'y' }, offset: [0, -params.altarHeight / 2 + h1 + h2 * 0.9, 0], materialKey: 'travertine' },
        { shape: { form: 'frustum', radiusTop: 8.1, radiusBottom: 8.3, height: h3, radialSegments: 48, axis: 'y' }, offset: [0, params.altarHeight / 2 - h3 / 2, 0], materialKey: 'marble' },
      ],
    },
    position: [0, baseBottom + params.altarHeight / 2, 0],
    materialKey: 'marble',
  });

  // 2. 前后及左右石阶踏道（归入 front / back 合法定位词）
  const stairMidY = baseBottom + params.altarHeight / 2;
  pushComponent(sink, prefix, 'steps_front__01', {
    shape: { form: 'composite', parts: makeRadialStairParts(3.2, params.altarHeight, 4.4, 1) },
    position: [0, stairMidY, 9.8],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_back__01', {
    shape: { form: 'composite', parts: makeRadialStairParts(3.2, params.altarHeight, 4.4, -1) },
    position: [0, stairMidY, -9.8],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_front__02', {
    shape: { form: 'composite', parts: makeRadialStairParts(2.6, params.altarHeight, 4.2, 1) },
    position: [9.7, stairMidY, 0],
    rotY: Math.PI / 2,
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'steps_back__02', {
    shape: { form: 'composite', parts: makeRadialStairParts(2.6, params.altarHeight, 4.2, 1) },
    position: [-9.7, stairMidY, 0],
    rotY: -Math.PI / 2,
    materialKey: 'marble',
  });

  // 3. 三层圆坛护栏
  pushComponent(sink, prefix, 'railing_c_front_1__01', {
    shape: { form: 'composite', parts: makeCircularRailingRing(7.95, 0.78, 24) },
    position: [0, altarTop + 0.39, 0],
    materialKey: 'marble',
  });
  pushComponent(sink, prefix, 'railing_c_front_2__01', {
    shape: { form: 'composite', parts: makeCircularRailingRing(9.5, 0.72, 24) },
    position: [0, baseBottom + h1 + h2 + 0.36, 0],
    materialKey: 'marble',
  });

  // 4. 大殿圆墙台座（platform）+ 十二檐柱（外圈朱红柱列）
  const colRadius = 0.22;
  const baseH = 0.22;
  const colH = 3.38;
  const ringR = 6.2;
  const colY = altarTop + baseH + colH / 2;
  const seqs: Record<string, number> = {};
  const nextSeq = (k: string): string => {
    seqs[k] = (seqs[k] ?? 0) + 1;
    return String(seqs[k]).padStart(2, '0');
  };

  for (let i = 0; i < 12; i += 1) {
    const a = (i / 12) * Math.PI * 2;
    const x = Math.sin(a) * ringR;
    const z = Math.cos(a) * ringR;
    const s: 'w' | 'c' | 'e' = x < -2.2 ? 'w' : x > 2.2 ? 'e' : 'c';
    const eave: 'front' | 'back' | 'mid' = z > 2 ? 'front' : z < -2 ? 'back' : 'mid';
    const idx = nextSeq(`col_l_${s}`);
    pushComponent(sink, prefix, `columnbase_${s}_lower__${idx}`, {
      shape: { form: 'composite', parts: makeMarbleColumnBaseParts(colRadius, baseH) },
      position: [x, altarTop + baseH / 2, z],
      materialKey: 'marble',
    });
    pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
      shape: { form: 'composite', parts: makeChineseColumnParts(colRadius, colH, 'lacquer') },
      position: [x, colY, z],
      materialKey: 'lacquer',
    });
    const dIdx = nextSeq(`dg_l_${s}_${eave}`);
    pushComponent(sink, prefix, `dougong_${s}_${eave}_lower__${dIdx}`, {
      shape: { form: 'composite', parts: makeDougongParts(0.74, 0.64, 0.78, a) },
      position: [x, altarTop + baseH + colH + 0.28, z],
      materialKey: 'woodDark',
    });
  }

  // 内层圆殿朱红殿壁 + 三层递进核心筒
  pushComponent(sink, prefix, 'platform', {
    shape: {
      form: 'composite',
      parts: [
        // 底层殿身朱漆墙
        { shape: { form: 'cylinder', radius: 5.55, height: 4.15, radialSegments: 32, axis: 'y' }, offset: [0, 2.08, 0], materialKey: 'lacquer' },
        // 中层檐下金漆圆柱墙
        { shape: { form: 'cylinder', radius: 4.45, height: 3.15, radialSegments: 32, axis: 'y' }, offset: [0, 5.2, 0], materialKey: 'lacquer' },
        // 顶层檐下圆殿墙
        { shape: { form: 'cylinder', radius: 3.25, height: 2.55, radialSegments: 32, axis: 'y' }, offset: [0, 7.65, 0], materialKey: 'lacquer' },
        // 坛心汉白玉祈谷基石台圈
        { shape: { form: 'cylinder', radius: 6.75, height: 0.24, radialSegments: 36, axis: 'y' }, offset: [0, 0.12, 0], materialKey: 'marble' },
      ],
    },
    position: [0, altarTop, 0],
    materialKey: 'lacquer',
  });

  // 底层四向菱花大门 + 环窗
  pushComponent(sink, prefix, 'door_c_front_lower__01', {
    shape: { form: 'composite', parts: makeLatticeDoorParts(2.2, 2.95, 0.28) },
    position: [0, altarTop + 1.55, 5.6],
    materialKey: 'lacquer',
  });
  pushComponent(sink, prefix, 'door_c_back_lower__01', {
    shape: { form: 'composite', parts: makeLatticeDoorParts(2.2, 2.95, 0.28) },
    position: [0, altarTop + 1.55, -5.6],
    materialKey: 'lacquer',
  });
  for (const [i, a] of [0.55, -0.55, Math.PI - 0.55, -Math.PI + 0.55, Math.PI / 2, -Math.PI / 2].entries()) {
    const x = Math.sin(a) * 5.6;
    const z = Math.cos(a) * 5.6;
    const s = x < -2 ? 'w' : x > 2 ? 'e' : 'c';
    const eave = z > 1.5 ? 'front' : z < -1.5 ? 'back' : 'mid';
    pushComponent(sink, prefix, `window_${s}_${eave}_lower__0${i + 1}`, {
      shape: { form: 'composite', parts: makeLatticeWindowParts(1.6, 1.85, 0.26) },
      position: [x, altarTop + 2.05, z],
      rotY: a,
      materialKey: 'lacquer',
    });
  }

  // 上层环柱与环列斗拱
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const x = Math.sin(a) * 4.72;
    const z = Math.cos(a) * 4.72;
    const s: 'w' | 'c' | 'e' = x < -1.6 ? 'w' : x > 1.6 ? 'e' : 'c';
    const eave: 'front' | 'back' | 'mid' = z > 1.5 ? 'front' : z < -1.5 ? 'back' : 'mid';
    const cIdx = nextSeq(`col_u_${s}`);
    pushComponent(sink, prefix, `column_${s}_upper__${cIdx}`, {
      shape: { form: 'composite', parts: makeChineseColumnParts(0.16, 2.6, 'lacquer') },
      position: [x, altarTop + 5.25, z],
      materialKey: 'lacquer',
    });
    const dIdx = nextSeq(`dg_u_${s}_${eave}`);
    pushComponent(sink, prefix, `dougong_${s}_${eave}_upper__${dIdx}`, {
      shape: { form: 'composite', parts: makeDougongParts(0.62, 0.54, 0.68, a) },
      position: [x, altarTop + 6.58, z],
      materialKey: 'woodDark',
    });
  }

  // 金色环梁额枋（衬托蓝瓦红柱）
  pushComponent(sink, prefix, 'beam_c_lower__01', {
    shape: { form: 'torus', radius: 6.2, tube: 0.22, radialSegments: 10, tubularSegments: 36, axis: 'y' },
    position: [0, altarTop + baseH + colH - 0.12, 0],
    materialKey: 'gold',
  });
  pushComponent(sink, prefix, 'beam_c_upper__01', {
    shape: { form: 'torus', radius: 4.72, tube: 0.19, radialSegments: 10, tubularSegments: 32, axis: 'y' },
    position: [0, altarTop + 6.32, 0],
    materialKey: 'gold',
  });

  // 5. 三重深蓝琉璃攒尖圆檐（利用 curvePower = 1.9 做出优美中式凹弧反宇曲坡）
  // 第一重檐（下檐外裙）
  pushComponent(sink, prefix, 'roof_c_mid_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'dome', radius: 8.15, height: 2.35, radialSegments: 48, heightSegments: 14, openTopRatio: 0.42, curvePower: 1.85 }, offset: [0, 0, 0], materialKey: 'glazedBlue' },
        { shape: { form: 'torus', radius: 8.05, tube: 0.14, radialSegments: 8, tubularSegments: 48, axis: 'y' }, offset: [0, -1.12, 0], materialKey: 'gold' },
      ],
    },
    position: [0, altarTop + 5.15, 0],
    materialKey: 'glazedBlue',
  });

  // 第二重檐（中檐环裙）
  pushComponent(sink, prefix, 'roof_c_mid_lower__02', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'dome', radius: 6.45, height: 2.2, radialSegments: 44, heightSegments: 14, openTopRatio: 0.36, curvePower: 1.9 }, offset: [0, 0, 0], materialKey: 'glazedBlue' },
        { shape: { form: 'torus', radius: 6.36, tube: 0.12, radialSegments: 8, tubularSegments: 44, axis: 'y' }, offset: [0, -1.04, 0], materialKey: 'gold' },
      ],
    },
    position: [0, altarTop + 7.65, 0],
    materialKey: 'glazedBlue',
  });

  // 第三重檐（上檐攒尖顶）
  const topRoofCenterY = altarTop + 10.65;
  pushComponent(sink, prefix, 'roof_c_mid_upper__01', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'dome', radius: 4.85, height: 3.45, radialSegments: 40, heightSegments: 16, openTopRatio: 0.04, curvePower: 2.0 }, offset: [0, 0, 0], materialKey: 'glazedBlue' },
        { shape: { form: 'torus', radius: 4.78, tube: 0.11, radialSegments: 8, tubularSegments: 40, axis: 'y' }, offset: [0, -1.66, 0], materialKey: 'gold' },
      ],
    },
    position: [0, topRoofCenterY, 0],
    materialKey: 'glazedBlue',
  });

  // 四角飞檐翘角标识与贴合凹曲线的二段垂脊
  for (const [name, ang] of [
    ['upturn_se_lower__01', Math.PI * 0.25],
    ['upturn_sw_lower__01', -Math.PI * 0.25],
    ['upturn_ne_lower__01', Math.PI * 0.75],
    ['upturn_nw_lower__01', -Math.PI * 0.75],
  ] as const) {
    pushComponent(sink, prefix, name, {
      shape: { form: 'frustum', radiusTop: 0.05, radiusBottom: 0.14, height: 0.36, radialSegments: 6, axis: 'y' },
      position: [Math.sin(ang) * 8.05, altarTop + 4.14, Math.cos(ang) * 8.05],
      rotX: 0.35,
      rotY: ang,
      materialKey: 'gold',
    });
  }

  for (const [name, ang] of [
    ['hipridge_se_upper__01', Math.PI * 0.25],
    ['hipridge_sw_upper__01', -Math.PI * 0.25],
    ['hipridge_ne_upper__01', Math.PI * 0.75],
    ['hipridge_nw_upper__01', -Math.PI * 0.75],
  ] as const) {
    // 贴合 curvePower = 2.0 凹曲线的两段斜脊（上段陡 + 下段缓）
    const r0 = 0.28;
    const y0 = 1.56;
    const r1 = 2.52;
    const y1 = -0.84;
    const r2 = 4.76;
    const y2 = -1.64;
    const seg1Len = Math.hypot(r1 - r0, y1 - y0);
    const seg1Pitch = Math.atan2(-(y1 - y0), r1 - r0);
    const seg2Len = Math.hypot(r2 - r1, y2 - y1);
    const seg2Pitch = Math.atan2(-(y2 - y1), r2 - r1);
    pushComponent(sink, prefix, name, {
      shape: {
        form: 'composite',
        parts: [
          {
            shape: { form: 'box', size: [0.14, 0.14, seg1Len] },
            offset: [0, (y0 + y1) / 2, (r0 + r1) / 2],
            rotation: [seg1Pitch, 0, 0],
            materialKey: 'gold',
          },
          {
            shape: { form: 'box', size: [0.14, 0.14, seg2Len] },
            offset: [0, (y1 + y2) / 2, (r1 + r2) / 2],
            rotation: [seg2Pitch, 0, 0],
            materialKey: 'gold',
          },
        ],
      },
      position: [0, topRoofCenterY, 0],
      rotY: ang,
      materialKey: 'gold',
    });
  }

  // 6. 多层鎏金宝顶（宝瓶 + 莲座 + 火焰顶珠）
  pushComponent(sink, prefix, 'finial', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'frustum', radiusTop: 0.62, radiusBottom: 0.85, height: 0.42, radialSegments: 20, axis: 'y' }, offset: [0, 0, 0], materialKey: 'gold' },
        { shape: { form: 'frustum', radiusTop: 0.46, radiusBottom: 0.62, height: 0.55, radialSegments: 20, axis: 'y' }, offset: [0, 0.46, 0], materialKey: 'gold' },
        { shape: { form: 'sphere', radius: 0.44, widthSegments: 16, heightSegments: 12 }, offset: [0, 1.0, 0], materialKey: 'gold' },
        { shape: { form: 'frustum', radiusTop: 0.05, radiusBottom: 0.26, height: 0.95, radialSegments: 14, axis: 'y' }, offset: [0, 1.65, 0], materialKey: 'gold' },
      ],
    },
    position: [0, topRoofCenterY + 1.85, 0],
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
