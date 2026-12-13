/**
 * 景点级地标生成 —— 哥特双塔主座教堂（cathedral）
 *
 * 规制特点：
 *  - 宽大石砌前庭台基（plinth）与宏伟西立面阶梯（steps）
 *  - 对称高耸双钟楼立面（column_upper）+ 尖顶小塔 + 三重深进尖券拱门（door）
 *  - 巨型彩绘玫瑰花窗与双侧尖拱彩绘长窗（window）
 *  - 两侧飞扶壁柱列（bracket）与高挑中殿青铜尖坡屋顶（roof / ridge）+ 中央针状高塔（finial）
 */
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
  makeGothicLancetWindowParts,
  makeRoseWindowParts,
} from './landmark-parts.ts';

export interface CathedralParams {
  podiumHeight: number;
  naveWidth: number;
  naveLength: number;
  naveHeight: number;
  towerHeight: number;
}

export const DEFAULT_CATHEDRAL_PARAMS: CathedralParams = {
  podiumHeight: 1.0,
  naveWidth: 10.6,
  naveLength: 24.5,
  naveHeight: 13.8,
  towerHeight: 20.5,
};

function makeForecourtStairs(width: number, height: number, depth: number): CompositePart[] {
  const parts: CompositePart[] = [];
  const count = 7;
  const stepH = height / count;
  for (let i = 0; i < count; i += 1) {
    const len = depth * (1 - i / count);
    parts.push({
      shape: { form: 'box', size: [width, stepH, len] },
      offset: [0, -height / 2 + stepH * (i + 0.5), -depth / 2 + len / 2],
      materialKey: 'limestone',
    });
  }
  return parts;
}

function makeGothicBellTowerParts(width: number, height: number): CompositePart[] {
  const parts: CompositePart[] = [
    // 主体石灰岩方形塔楼
    { shape: { form: 'box', size: [width, height, width] }, offset: [0, 0, 0], materialKey: 'limestone' },
    // 四角通高竖向扶壁柱墩（Buttress Piers，强化哥特竖直向上感）
  ];
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      parts.push(
        {
          shape: { form: 'box', size: [width * 0.24, height * 1.02, width * 0.24] },
          offset: [sx * width * 0.46, 0, sz * width * 0.46],
          materialKey: 'travertine',
        },
        // 塔顶四角小尖塔（Pinnacle）
        {
          shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: width * 0.14, height: 2.2, radialSegments: 4, axis: 'y' },
          offset: [sx * width * 0.46, height * 0.5 + 1.1, sz * width * 0.46],
          rotation: [0, Math.PI / 4, 0],
          materialKey: 'limestone',
        },
      );
    }
  }
  // 三道水平雕花腰线带（Stringcourses）
  for (const frac of [-0.18, 0.12, 0.48]) {
    parts.push({
      shape: { form: 'box', size: [width * 1.14, 0.34, width * 1.14] },
      offset: [0, height * frac, 0],
      materialKey: 'travertine',
    });
  }
  // 钟楼层双联高尖拱百叶窗槽（前后左右四面）
  for (const sx of [-1, 1] as const) {
    parts.push({
      shape: { form: 'box', size: [width * 0.24, height * 0.26, 0.22] },
      offset: [sx * width * 0.18, height * 0.3, width * 0.51],
      materialKey: 'woodDark',
    });
  }
  // 钟楼顶八角尖锥屋冠
  parts.push({
    shape: { form: 'frustum', radiusTop: 0.08, radiusBottom: width * 0.48, height: 4.8, radialSegments: 8, axis: 'y' },
    offset: [0, height * 0.5 + 2.4, 0],
    materialKey: 'bronze',
  });
  return parts;
}

function makePortalParts(width: number, height: number, depth: number): CompositePart[] {
  const parts: CompositePart[] = [
    // 三重退进透视拱门石框（Archivolts）
    { shape: { form: 'box', size: [width * 1.24, height, depth] }, offset: [0, 0, -depth * 0.2], materialKey: 'limestone' },
    { shape: { form: 'box', size: [width * 0.96, height * 0.88, depth * 0.8] }, offset: [0, -height * 0.04, 0], materialKey: 'travertine' },
    // 门楣浮雕与青铜包裹双开橡木门
    { shape: { form: 'box', size: [width * 0.68, height * 0.72, depth * 0.7] }, offset: [0, -height * 0.12, depth * 0.15], materialKey: 'bronze' },
    // 哥特尖山花 Wimperg 装饰顶
    {
      shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: width * 0.65, height: height * 0.42, radialSegments: 4, axis: 'y' },
      offset: [0, height * 0.66, 0.06],
      rotation: [0, Math.PI / 4, 0],
      materialKey: 'limestone',
    },
  ];
  return parts;
}

function makeFlyingButtressParts(sideSign: 1 | -1, wallTopY: number, pierDist: number): CompositePart[] {
  const pierH = wallTopY * 0.72;
  const strutDx = pierDist - 0.5;
  const strutDy = wallTopY * 0.26;
  const strutLen = Math.hypot(strutDx, strutDy);
  const strutAngle = Math.atan2(strutDy, strutDx);

  return [
    // 外立扶壁墩（Stepped Buttress Pier）
    {
      shape: { form: 'box', size: [1.1, pierH, 0.9] },
      offset: [sideSign * pierDist, pierH / 2, 0],
      materialKey: 'limestone',
    },
    // 扶壁加宽底座
    {
      shape: { form: 'box', size: [1.55, pierH * 0.38, 1.1] },
      offset: [sideSign * pierDist, pierH * 0.19, 0],
      materialKey: 'travertine',
    },
    // 扶壁顶部尖塔配重（Pinnacle）
    {
      shape: { form: 'frustum', radiusTop: 0.04, radiusBottom: 0.46, height: 2.35, radialSegments: 4, axis: 'y' },
      offset: [sideSign * pierDist, pierH + 1.15, 0],
      rotation: [0, Math.PI / 4, 0],
      materialKey: 'limestone',
    },
    // 下层飞券斜撑（Lower Flyer）
    {
      shape: { form: 'box', size: [strutLen, 0.42, 0.46] },
      offset: [sideSign * (pierDist * 0.52), wallTopY * 0.58, 0],
      rotation: [0, 0, -sideSign * strutAngle],
      materialKey: 'travertine',
    },
    // 上层飞券斜撑（Upper Flyer）
    {
      shape: { form: 'box', size: [strutLen * 0.96, 0.36, 0.42] },
      offset: [sideSign * (pierDist * 0.52), wallTopY * 0.77, 0],
      rotation: [0, 0, -sideSign * strutAngle],
      materialKey: 'limestone',
    },
  ];
}

export function generateCathedral(
  params: CathedralParams = DEFAULT_CATHEDRAL_PARAMS,
  prefix = 'cathedral',
): GeneratedModelBase<CathedralParams> {
  const sink: GeneratedComponent[] = [];
  const baseBottom = -0.45;
  const podiumTop = baseBottom + params.podiumHeight; // 0.55

  // 1. 宽阔大教堂基座台基（覆盖主殿 + 双塔 + 耳堂纵深）
  pushComponent(sink, prefix, 'plinth', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'box', size: [17.8, params.podiumHeight, params.naveLength + 3.6] }, offset: [0, 0, 0], materialKey: 'limestone' },
        { shape: { form: 'box', size: [21.6, params.podiumHeight, 7.6] }, offset: [0, 0, -5.0], materialKey: 'limestone' },
        { shape: { form: 'box', size: [18.2, 0.18, params.naveLength + 4.0] }, offset: [0, params.podiumHeight / 2 - 0.09, 0], materialKey: 'travertine' },
      ],
    },
    position: [0, baseBottom + params.podiumHeight / 2, 0],
    materialKey: 'limestone',
  });

  // 2. 西立面宽台阶踏道
  pushComponent(sink, prefix, 'steps_front__01', {
    shape: { form: 'composite', parts: makeForecourtStairs(14.8, params.podiumHeight, 2.8) },
    position: [0, baseBottom + params.podiumHeight / 2, params.naveLength / 2 + 2.8],
    materialKey: 'limestone',
  });

  // 3. 对称双钟楼西立面（塔高 20.5m + 4.8m 铜尖塔）
  const facadeZ = params.naveLength / 2 - 1.2; // ~11.05
  const towerOffsetX = 4.65;
  pushComponent(sink, prefix, 'column_w_upper__01', {
    shape: { form: 'composite', parts: makeGothicBellTowerParts(4.2, params.towerHeight) },
    position: [-towerOffsetX, podiumTop + params.towerHeight / 2, facadeZ],
    materialKey: 'limestone',
  });
  pushComponent(sink, prefix, 'column_e_upper__01', {
    shape: { form: 'composite', parts: makeGothicBellTowerParts(4.2, params.towerHeight) },
    position: [towerOffsetX, podiumTop + params.towerHeight / 2, facadeZ],
    materialKey: 'limestone',
  });

  // 4. 三重深进哥特尖券大门
  pushComponent(sink, prefix, 'door_c_front_lower__01', {
    shape: { form: 'composite', parts: makePortalParts(3.3, 4.8, 1.45) },
    position: [0, podiumTop + 2.4, facadeZ + 1.6],
    materialKey: 'bronze',
  });
  pushComponent(sink, prefix, 'door_w_front_lower__01', {
    shape: { form: 'composite', parts: makePortalParts(2.4, 4.1, 1.35) },
    position: [-towerOffsetX, podiumTop + 2.05, facadeZ + 2.05],
    materialKey: 'bronze',
  });
  pushComponent(sink, prefix, 'door_e_front_lower__01', {
    shape: { form: 'composite', parts: makePortalParts(2.4, 4.1, 1.35) },
    position: [towerOffsetX, podiumTop + 2.05, facadeZ + 2.05],
    materialKey: 'bronze',
  });

  // 5. 国王廊柱列横带（Gallery of Kings，连接双塔）& 中心彩绘玫瑰花窗
  pushComponent(sink, prefix, 'beam_c_lower__01', {
    shape: {
      form: 'composite',
      parts: [
        // 联廊墙体段
        { shape: { form: 'box', size: [5.4, 5.2, 2.2] }, offset: [0, 0, 0], materialKey: 'limestone' },
        // 国王廊小拱柱列（5 小柱）
        ...[-2.0, -1.0, 0, 1.0, 2.0].map((kx): CompositePart => ({
          shape: { form: 'cylinder', radius: 0.16, height: 1.85, radialSegments: 10, axis: 'y' },
          offset: [kx, -1.75, 1.15],
          materialKey: 'travertine',
        })),
        { shape: { form: 'box', size: [5.5, 0.34, 2.45] }, offset: [0, -0.75, 0.05], materialKey: 'travertine' },
      ],
    },
    position: [0, podiumTop + 7.4, facadeZ + 0.5],
    materialKey: 'limestone',
  });

  pushComponent(sink, prefix, 'window_c_front_upper__01', {
    shape: { form: 'composite', parts: makeRoseWindowParts(2.15, 0.65, 'z') },
    position: [0, podiumTop + 9.4, facadeZ + 1.55],
    materialKey: 'stainedGlass',
  });

  // 6. 中殿与耳堂高墙体（platform 汇集主体墙、侧廊与半圆后殿 Apse）
  pushComponent(sink, prefix, 'platform', {
    shape: {
      form: 'composite',
      parts: [
        // 高大主中殿箱体（Nave Clerestory）
        { shape: { form: 'box', size: [7.4, params.naveHeight, params.naveLength - 2.6] }, offset: [0, params.naveHeight / 2, -1.1], materialKey: 'limestone' },
        // 左右较低侧廊（Side Aisles）
        { shape: { form: 'box', size: [2.8, params.naveHeight * 0.52, params.naveLength - 3.4] }, offset: [-4.9, params.naveHeight * 0.26, -1.2], materialKey: 'limestone' },
        { shape: { form: 'box', size: [2.8, params.naveHeight * 0.52, params.naveLength - 3.4] }, offset: [4.9, params.naveHeight * 0.26, -1.2], materialKey: 'limestone' },
        // 横向交叉耳堂（Transept）
        { shape: { form: 'box', size: [18.4, params.naveHeight * 0.94, 5.2] }, offset: [0, params.naveHeight * 0.47, -5.0], materialKey: 'limestone' },
        // 后端多边形后殿（Apse）
        { shape: { form: 'cylinder', radius: 4.1, height: params.naveHeight * 0.88, radialSegments: 10, axis: 'y' }, offset: [0, params.naveHeight * 0.44, -params.naveLength / 2 - 0.2], materialKey: 'limestone' },
      ],
    },
    position: [0, podiumTop, 0],
    materialKey: 'limestone',
  });

  // 侧高窗彩绘尖拱长窗（左右各 5 扇高窗 + 耳堂小玫瑰窗）
  const clerestoryZs = [6.8, 3.6, 0.4, -2.8, -8.8];
  clerestoryZs.forEach((z, idx) => {
    const seq = String(idx + 1).padStart(2, '0');
    pushComponent(sink, prefix, `window_w_mid_upper__${seq}`, {
      shape: { form: 'composite', parts: makeGothicLancetWindowParts(1.5, 3.8, 0.35, 'x') },
      position: [-3.76, podiumTop + params.naveHeight * 0.72, z],
      materialKey: 'stainedGlass',
    });
    pushComponent(sink, prefix, `window_e_mid_upper__${seq}`, {
      shape: { form: 'composite', parts: makeGothicLancetWindowParts(1.5, 3.8, 0.35, 'x') },
      position: [3.76, podiumTop + params.naveHeight * 0.72, z],
      materialKey: 'stainedGlass',
    });
  });

  // 耳堂东西立面玫瑰花窗
  pushComponent(sink, prefix, 'window_w_mid_lower__01', {
    shape: { form: 'composite', parts: makeRoseWindowParts(1.75, 0.45, 'x') },
    position: [-9.25, podiumTop + params.naveHeight * 0.62, -5.0],
    materialKey: 'stainedGlass',
  });
  pushComponent(sink, prefix, 'window_e_mid_lower__01', {
    shape: { form: 'composite', parts: makeRoseWindowParts(1.75, 0.45, 'x') },
    position: [9.25, podiumTop + params.naveHeight * 0.62, -5.0],
    materialKey: 'stainedGlass',
  });

  // 7. 两侧 10 组外部飞扶壁（bracket__01..__10 —— 哥特力学代表构造）
  const buttressZs = [6.8, 3.6, 0.4, -1.6, -8.8];
  let bCount = 0;
  for (const z of buttressZs) {
    for (const sideSign of [-1, 1] as const) {
      bCount += 1;
      const bSeq = String(bCount).padStart(2, '0');
      pushComponent(sink, prefix, `bracket__${bSeq}`, {
        shape: { form: 'composite', parts: makeFlyingButtressParts(sideSign, params.naveHeight * 0.92, 3.4) },
        position: [sideSign * 3.6, podiumTop, z],
        materialKey: 'limestone',
      });
    }
  }

  // 8. 陡峭青铜/石板中殿屋顶与交叉高塔尖顶（Flèche）
  const naveRoofBaseY = podiumTop + params.naveHeight; // 14.35
  const naveRoofPeakY = naveRoofBaseY + 4.4;          // 18.75
  const zFrontRoof = facadeZ - 1.4;
  const zBackRoof = -params.naveLength / 2 - 0.6;

  const wSlope = plateFromWorld(
    [
      [-3.95, naveRoofBaseY, zFrontRoof],
      [-3.95, naveRoofBaseY, zBackRoof],
      [0, naveRoofPeakY, zBackRoof],
      [0, naveRoofPeakY, zFrontRoof],
    ],
    0.26,
    'y',
  );
  const eSlope = plateFromWorld(
    [
      [3.95, naveRoofBaseY, zBackRoof],
      [3.95, naveRoofBaseY, zFrontRoof],
      [0, naveRoofPeakY, zFrontRoof],
      [0, naveRoofPeakY, zBackRoof],
    ],
    0.26,
    'y',
  );
  pushComponent(sink, prefix, 'roof_w_mid_upper__01', {
    shape: wSlope.shape,
    position: wSlope.position,
    materialKey: 'bronze',
  });
  pushComponent(sink, prefix, 'roof_e_mid_upper__01', {
    shape: eSlope.shape,
    position: eSlope.position,
    materialKey: 'bronze',
  });

  // 耳堂斜坡屋顶 + 西立面中央三角山花
  const transRoofW = plateFromWorld(
    [
      [-9.35, naveRoofBaseY - 0.7, -2.2],
      [-9.35, naveRoofBaseY - 0.7, -7.8],
      [-2.5, naveRoofPeakY - 0.4, -5.0],
    ],
    0.24,
    'y',
  );
  const transRoofE = plateFromWorld(
    [
      [9.35, naveRoofBaseY - 0.7, -7.8],
      [9.35, naveRoofBaseY - 0.7, -2.2],
      [2.5, naveRoofPeakY - 0.4, -5.0],
    ],
    0.24,
    'y',
  );
  pushComponent(sink, prefix, 'roof_w_mid_lower__01', {
    shape: transRoofW.shape,
    position: transRoofW.position,
    materialKey: 'bronze',
  });
  pushComponent(sink, prefix, 'roof_e_mid_lower__01', {
    shape: transRoofE.shape,
    position: transRoofE.position,
    materialKey: 'bronze',
  });

  // 中殿雕饰屋脊线（ridge_upper）
  pushComponent(sink, prefix, 'ridge_upper', {
    shape: { form: 'box', size: [0.34, 0.44, zFrontRoof - zBackRoof + 0.4] },
    position: [0, naveRoofPeakY + 0.14, (zFrontRoof + zBackRoof) / 2],
    materialKey: 'bronze',
  });

  // 高耸中殿交叉针状尖塔（Flèche，全高突破 28 米）
  pushComponent(sink, prefix, 'finial', {
    shape: {
      form: 'composite',
      parts: [
        { shape: { form: 'cylinder', radius: 0.95, height: 2.2, radialSegments: 8, axis: 'y' }, offset: [0, 0.6, 0], materialKey: 'bronze' },
        { shape: { form: 'frustum', radiusTop: 0.06, radiusBottom: 0.95, height: 8.6, radialSegments: 8, axis: 'y' }, offset: [0, 5.9, 0], materialKey: 'bronze' },
        { shape: { form: 'box', size: [0.14, 1.35, 0.14] }, offset: [0, 10.65, 0], materialKey: 'gold' },
        { shape: { form: 'box', size: [0.75, 0.14, 0.14] }, offset: [0, 10.85, 0], materialKey: 'gold' },
      ],
    },
    position: [0, naveRoofPeakY - 0.4, -5.0],
    materialKey: 'bronze',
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
