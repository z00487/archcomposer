/**
 * 景点级地标生成 —— 罗马万神殿式 · 古典穹顶神殿（pantheon）
 *
 * 规制特点：
 *  - 宽阔石灰华台基（plinth）与全宽宏伟踏道（steps）
 *  - 八柱科林斯式门廊（column / columnbase / beam）+ 宏伟三角山花屋檐（roof / gable）
 *  - 巨型圆柱鼓座墙体（platform / wall）与环形腰线（beam）及盲拱壁龛（window）
 *  - 阶梯石质半球大穹顶（roof_upper）与顶部开放青铜采光天窗 Oculus（finial）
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
import { makeCorinthianColumnParts } from './landmark-parts.ts';

export interface PantheonParams {
  podiumHeight: number;
  drumRadius: number;
  drumHeight: number;
  porticoColH: number;
}

export const DEFAULT_PANTHEON_PARAMS: PantheonParams = {
  podiumHeight: 1.5,
  drumRadius: 10.6,
  drumHeight: 9.6,
  porticoColH: 7.4,
};

function makeWideClassicalStairs(width: number, height: number, depth: number): CompositePart[] {
  const parts: CompositePart[] = [];
  const count = 9;
  const stepH = height / count;
  for (let i = 0; i < count; i += 1) {
    const len = depth * (1 - i / count);
    parts.push({
      shape: { form: 'box', size: [width, stepH, len] },
      offset: [0, -height / 2 + stepH * (i + 0.5), -depth / 2 + len / 2],
      materialKey: 'travertine',
    });
  }
  for (const sx of [-1, 1] as const) {
    parts.push({
      shape: { form: 'box', size: [0.85, height, depth] },
      offset: [sx * (width / 2 + 0.42), 0, 0],
      materialKey: 'travertine',
    });
  }
  return parts;
}

export function generatePantheon(
  params: PantheonParams = DEFAULT_PANTHEON_PARAMS,
  prefix = 'pantheon',
): GeneratedModelBase<PantheonParams> {
  const sink: GeneratedComponent[] = [];
  const baseBottom = -0.45;
  const podiumTop = baseBottom + params.podiumHeight; // 1.05
  const drumCenterZ = -3.4;

  // 1. 古典台基（圆殿基座 + 前突门廊平台）
  pushComponent(sink, prefix, 'plinth', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'cylinder', radius: params.drumRadius + 1.15, height: params.podiumHeight, radialSegments: 48, axis: 'y' }, offset: [0, 0, drumCenterZ], materialKey: 'travertine' },
        { shape: { form: 'box', size: [17.4, params.podiumHeight, 9.6] }, offset: [0, 0, 7.2], materialKey: 'travertine' },
        // 顶部大理石压沿
        { shape: { form: 'box', size: [17.6, 0.22, 9.8] }, offset: [0, params.podiumHeight / 2 - 0.11, 7.2], materialKey: 'marble' },
      ],
    },
    position: [0, baseBottom + params.podiumHeight / 2, 0],
    materialKey: 'travertine',
  });

  // 2. 门廊前宏伟全宽石阶踏道
  pushComponent(sink, prefix, 'steps_front__01', {
    shape: { form: 'composite', parts: makeWideClassicalStairs(16.0, params.podiumHeight, 3.6) },
    position: [0, baseBottom + params.podiumHeight / 2, 13.8],
    materialKey: 'travertine',
  });

  // 3. 八柱科林斯门廊（前排 8 柱 + 中排 4 柱）
  const frontRowXs = [-6.8, -4.85, -2.9, -0.97, 0.97, 2.9, 4.85, 6.8];
  const porticoFrontZ = 11.25;
  const colMidY = podiumTop + params.porticoColH / 2;
  const entabY = podiumTop + params.porticoColH; // 8.45

  const seqs: Record<string, number> = {};
  const nextSeq = (k: string): string => {
    seqs[k] = (seqs[k] ?? 0) + 1;
    return String(seqs[k]).padStart(2, '0');
  };

  for (const x of frontRowXs) {
    const s: 'w' | 'c' | 'e' = x < -2.2 ? 'w' : x > 2.2 ? 'e' : 'c';
    const idx = nextSeq(`col_l_${s}`);
    pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
      shape: { form: 'composite', parts: makeCorinthianColumnParts(0.46, params.porticoColH) },
      position: [x, colMidY, porticoFrontZ],
      materialKey: 'granite',
    });
  }
  for (const x of [-6.8, -2.9, 2.9, 6.8]) {
    const s: 'w' | 'c' | 'e' = x < -2.2 ? 'w' : x > 2.2 ? 'e' : 'c';
    const idx = nextSeq(`col_l_${s}`);
    pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
      shape: { form: 'composite', parts: makeCorinthianColumnParts(0.46, params.porticoColH) },
      position: [x, colMidY, porticoFrontZ - 2.6],
      materialKey: 'granite',
    });
  }
  for (const x of [-6.8, -2.9, 2.9, 6.8]) {
    const s: 'w' | 'c' | 'e' = x < -2.2 ? 'w' : x > 2.2 ? 'e' : 'c';
    const idx = nextSeq(`col_l_${s}`);
    pushComponent(sink, prefix, `column_${s}_lower__${idx}`, {
      shape: { form: 'composite', parts: makeCorinthianColumnParts(0.46, params.porticoColH) },
      position: [x, colMidY, porticoFrontZ - 5.1],
      materialKey: 'granite',
    });
  }

  // 4. 古典额枋（Architrave + Frieze + 齿饰檐口）与连接前后廊的方亭体（Intermediate Block）
  pushComponent(sink, prefix, 'beam_c_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        // 额枋与铭文带（Frieze）
        { shape: { form: 'box', size: [15.4, 1.35, 6.4] }, offset: [0, 0.68, 8.6], materialKey: 'marble' },
        // 凸出檐壁压顶线脚
        { shape: { form: 'box', size: [16.1, 0.34, 7.0] }, offset: [0, 1.48, 8.6], materialKey: 'travertine' },
        // 额枋凹槽装饰框（前立面）
        { shape: { form: 'box', size: [13.2, 0.56, 0.16] }, offset: [0, 0.68, 11.82], materialKey: 'bronze' },
        // 连接门廊与圆殿鼓座的高大过渡砖石方台（Pantheon 特有的中间矩形体）
        { shape: { form: 'box', size: [15.2, params.drumHeight + 1.1, 3.8] }, offset: [0, (params.drumHeight - params.porticoColH) * 0.45, 4.1], materialKey: 'travertine' },
      ],
    },
    position: [0, entabY, 0],
    materialKey: 'marble',
  });

  // 5. 古典三角山花与双斜门廊屋面（Pantheon 前倾经典山墙 + 后部高层小山墙）
  const pedBaseY = entabY + 1.65;
  const pedPeakY = pedBaseY + 2.85;
  const roofW = plateFromWorld(
    [[-8.1, pedBaseY, 12.1], [0, pedPeakY, 12.1], [0, pedPeakY, 5.2], [-8.1, pedBaseY, 5.2]],
    0.34,
    'y',
  );
  const roofE = plateFromWorld(
    [[0, pedPeakY, 12.1], [8.1, pedBaseY, 12.1], [8.1, pedBaseY, 5.2], [0, pedPeakY, 5.2]],
    0.34,
    'y',
  );
  pushComponent(sink, prefix, 'roof_w_front_lower__01', {
    shape: roofW.shape,
    position: roofW.position,
    materialKey: 'bronze',
  });
  pushComponent(sink, prefix, 'roof_e_front_lower__01', {
    shape: roofE.shape,
    position: roofE.position,
    materialKey: 'bronze',
  });

  // 三角山花 Tympanum 浮雕壁（front pediment）
  const pedVerts: Vec3[] = [[-7.6, pedBaseY - 0.1, 11.75], [7.6, pedBaseY - 0.1, 11.75], [0, pedPeakY - 0.15, 11.75]];
  const pedPlate = plateFromWorld(pedVerts, 0.55, 'z');
  pushComponent(sink, prefix, 'roof_c_front_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        { shape: pedPlate.shape, offset: [0, 0, 0], materialKey: 'marble' },
        { shape: { form: 'sphere', radius: 0.65, widthSegments: 14, heightSegments: 10 }, offset: [0, -0.1, 0.3], materialKey: 'gold' },
      ],
    },
    position: pedPlate.position,
    materialKey: 'marble',
  });

  // 6. 青铜双开神殿大门（Portico 深处）
  pushComponent(sink, prefix, 'door_c_front_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'box', size: [4.2, 6.2, 0.7] }, offset: [0, 0, 0], materialKey: 'marble' },
        { shape: { form: 'box', size: [3.2, 5.4, 0.45] }, offset: [0, -0.25, 0.16], materialKey: 'bronze' },
        { shape: { form: 'box', size: [0.16, 5.4, 0.55] }, offset: [0, -0.25, 0.24], materialKey: 'gold' },
        { shape: { form: 'box', size: [3.2, 1.0, 0.52] }, offset: [0, 2.25, 0.22], materialKey: 'gold' },
      ],
    },
    position: [0, podiumTop + 3.1, 5.8],
    materialKey: 'bronze',
  });

  // 7. 巨型圆柱鼓座墙体（platform + 环带腰线 + 盲拱壁龛）
  const drumBaseY = podiumTop;
  const drumTopY = drumBaseY + params.drumHeight; // 10.65
  pushComponent(sink, prefix, 'platform', {
    shape: {
      form: 'composite',
      parts: [
        // 鼓座巨墙主体
        { shape: { form: 'cylinder', radius: params.drumRadius, height: params.drumHeight, radialSegments: 48, axis: 'y' }, offset: [0, params.drumHeight / 2, 0], materialKey: 'travertine' },
        // 下/中/上三圈经典古典凸起腰线与檐壁
        { shape: { form: 'cylinder', radius: params.drumRadius + 0.32, height: 0.42, radialSegments: 48, axis: 'y' }, offset: [0, params.drumHeight * 0.36, 0], materialKey: 'marble' },
        { shape: { form: 'cylinder', radius: params.drumRadius + 0.34, height: 0.42, radialSegments: 48, axis: 'y' }, offset: [0, params.drumHeight * 0.7, 0], materialKey: 'marble' },
        { shape: { form: 'cylinder', radius: params.drumRadius + 0.48, height: 0.58, radialSegments: 48, axis: 'y' }, offset: [0, params.drumHeight - 0.2, 0], materialKey: 'marble' },
      ],
    },
    position: [0, drumBaseY, drumCenterZ],
    materialKey: 'travertine',
  });

  // 鼓座立面环形壁龛装饰窗（东西两侧）
  for (const [i, ang] of [Math.PI * 0.45, Math.PI * 0.72, Math.PI * 1.28, Math.PI * 1.55].entries()) {
    const x = Math.sin(ang) * (params.drumRadius + 0.08);
    const z = drumCenterZ + Math.cos(ang) * (params.drumRadius + 0.08);
    const s = x < 0 ? 'w' : 'e';
    pushComponent(sink, prefix, `window_${s}_mid_lower__0${i + 1}`, {
      shape: {
        form: 'composite',
        parts: [
          { shape: { form: 'box', size: [1.6, 2.7, 0.35] }, offset: [0, 0, 0], materialKey: 'marble' },
          { shape: { form: 'box', size: [1.1, 2.2, 0.42] }, offset: [0, 0, 0.05], materialKey: 'bronze' },
        ],
      },
      position: [x, drumBaseY + params.drumHeight * 0.53, z],
      rotY: ang,
      materialKey: 'marble',
    });
  }

  // 8. 万神殿经典阶梯底座 + 半球形石质大穹顶 + 顶部开放采光天窗 Oculus
  const stepBaseY = drumTopY;
  pushComponent(sink, prefix, 'roof_c_mid_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        // 阶梯环台（万神殿标志性的外阶梯式穹顶基座）
        { shape: { form: 'cylinder', radius: params.drumRadius + 0.15, height: 0.52, radialSegments: 48, axis: 'y' }, offset: [0, 0.26, 0], materialKey: 'travertine' },
        { shape: { form: 'cylinder', radius: params.drumRadius - 0.45, height: 0.48, radialSegments: 48, axis: 'y' }, offset: [0, 0.72, 0], materialKey: 'travertine' },
        { shape: { form: 'cylinder', radius: params.drumRadius - 1.05, height: 0.46, radialSegments: 48, axis: 'y' }, offset: [0, 1.16, 0], materialKey: 'travertine' },
        { shape: { form: 'cylinder', radius: params.drumRadius - 1.65, height: 0.44, radialSegments: 48, axis: 'y' }, offset: [0, 1.58, 0], materialKey: 'travertine' },
      ],
    },
    position: [0, stepBaseY, drumCenterZ],
    materialKey: 'travertine',
  });

  // 上层大穹顶（开顶圆天窗 openTopRatio = 0.2）
  const domeH = 5.4;
  const domeCenterY = stepBaseY + 1.4 + domeH / 2;
  pushComponent(sink, prefix, 'roof_c_mid_upper__01', {
    shape: {
      form: 'dome',
      radius: params.drumRadius - 1.55,
      height: domeH,
      radialSegments: 48,
      heightSegments: 20,
      openTopRatio: 0.22,
      curvePower: 1.0,
    },
    position: [0, domeCenterY, drumCenterZ],
    materialKey: 'limestone',
  });

  // 顶部青铜圆环天窗 Oculus（finial）
  pushComponent(sink, prefix, 'finial', {
    shape: {
      form: 'torus',
      radius: (params.drumRadius - 1.55) * 0.22,
      tube: 0.24,
      radialSegments: 12,
      tubularSegments: 32,
      axis: 'y',
    },
    position: [0, stepBaseY + 1.4 + domeH - 0.05, drumCenterZ],
    materialKey: 'bronze',
  });

  // 门廊后方接续鼓座的高阶小山花（Pantheon 特有的双层山花构造）
  const backPedVerts: Vec3[] = [[-7.6, drumTopY - 0.3, 4.9], [7.6, drumTopY - 0.3, 4.9], [0, drumTopY + 2.5, 4.9]];
  const backPedPlate = plateFromWorld(backPedVerts, 0.45, 'z');
  pushComponent(sink, prefix, 'roof_c_front_upper__01', {
    shape: backPedPlate.shape,
    position: backPedPlate.position,
    materialKey: 'travertine',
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
