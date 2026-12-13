/**
 * L2 运行时 · BuildingNet v1 建筑数据集语义映射
 *
 * BuildingNet（ICCV 2021）的 `.obj` 模型以数字编号作为子对象名（`o 0`、`o 1`…），
 * 配套的 `component_labels/<model>_label.json` 给出 `component_ID -> part_label_ID`（0..31）。
 *
 * 本模块**纯 TypeScript、不 import three**，负责：
 *  1. 解析 BuildingNet 的标签 JSON；
 *  2. 将 BuildingNet 32 类构件标签映射到 ArchComposer 词表（能匹配的映射为合法
 *     `ComponentKind` 命名以参与同类替换与语义过滤，其余保留可读英文标签）。
 */

/** BuildingNet v1 原始 32 类标签表（与 BuildingNet `IOU.py` `toplabels` 逐项一致）。 */
export const BUILDINGNET_LABELS: Readonly<Record<number, string>> = {
  0: 'undetermined',
  1: 'wall',
  2: 'window',
  3: 'vehicle',
  4: 'roof',
  5: 'plant_tree',
  6: 'door',
  7: 'tower_steeple',
  8: 'furniture',
  9: 'ground_grass',
  10: 'beam_frame',
  11: 'stairs',
  12: 'column',
  13: 'railing_baluster',
  14: 'floor',
  15: 'chimney',
  16: 'ceiling',
  17: 'fence',
  18: 'pond_pool',
  19: 'corridor_path',
  20: 'balcony_patio',
  21: 'garage',
  22: 'dome',
  23: 'road',
  24: 'entrance_gate',
  25: 'parapet_merlon',
  26: 'buttress',
  27: 'dormer',
  28: 'lantern_lamp',
  29: 'arch',
  30: 'awning',
  31: 'shutters',
};

/** 与 ArchComposer 词表存在直接结构对应的 BuildingNet 标签映射。 */
export const BUILDINGNET_TO_KIND: Readonly<Record<number, string>> = {
  2: 'window',
  4: 'roof',
  6: 'door',
  10: 'beam',
  11: 'steps',
  12: 'column',
  13: 'railing',
};

/** 安全的 BuildingNet 标签 JSON 解析（期望为 `{ [componentId]: number }`）。 */
export function parseBuildingNetLabelJson(text: string): Record<string, number> | null {
  try {
    const raw = JSON.parse(text) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const out: Record<string, number> = {};
    let count = 0;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 31) {
        out[k] = v;
        count += 1;
      }
    }
    return count > 0 ? out : null;
  } catch {
    return null;
  }
}

/** 从原始 OBJ 节点名中提取组件数字编号（用于查表）。 */
export function extractBuildingNetComponentKey(rawObjName: string): string | null {
  const trimmed = rawObjName.trim();
  if (/^\d+$/.test(trimmed)) return trimmed;
  const tail = /(\d+)$/.exec(trimmed);
  return tail ? tail[1] : null;
}

/**
 * 把 BuildingNet 原始组件名与标签号规范化为 ArchComposer 节点名。
 *
 * - 若标签落在 `BUILDINGNET_TO_KIND`（window / roof / door / beam / steps / column / railing），
 *   生成符合 §3.1 语法的节点名（如 `column__01`、`window_g1__05`），从而获得完整中文语义与同类替换能力；
 * - 若为其它 BuildingNet 建筑标签（如 `wall`、`dome`、`arch`），生成 `bn_<label>_<id>` 保留可读语义；
 * - 未命中标签表时原样返回。
 */
export function mapBuildingNetComponentName(
  rawObjName: string,
  labelMap?: Record<string, number> | null,
  sequenceIndex?: number,
): string {
  const trimmed = rawObjName.trim() || 'part';
  if (!labelMap) return trimmed;

  const key = trimmed in labelMap ? trimmed : extractBuildingNetComponentKey(trimmed);
  if (!key || !(key in labelMap)) return trimmed;

  const labelId = labelMap[key];
  const archKind = BUILDINGNET_TO_KIND[labelId];
  const seq = sequenceIndex ?? (Number.parseInt(key, 10) + 1);

  if (archKind) {
    if (seq >= 1 && seq <= 99) {
      return `${archKind}__${String(seq).padStart(2, '0')}`;
    }
    const group = Math.floor(seq / 100);
    const rem = seq % 100;
    return `${archKind}_g${group}__${String(rem).padStart(2, '0')}`;
  }

  const labelName = BUILDINGNET_LABELS[labelId] ?? `label${labelId}`;
  const cleanLabel = labelName.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'part';
  return `bn_${cleanLabel}_${key}`;
}
