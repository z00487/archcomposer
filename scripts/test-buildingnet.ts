/**
 * BuildingNet 真实建筑数据集端到端测试与性能基准（`npm run test:buildingnet`）
 *
 * 直接读取本地 BuildingNet v1 数据集（默认 `D:\Study\datasets\buildingnet`）：
 *   1. 零依赖解压读取 `model_data/obj/component_labels.zip` 里的 `<model>_label.json`；
 *   2. 走生产导入链路 `parseObjModel()` → `normalizeExternalModel()` → `registerModel()` → `toSceneSummary()`；
 *   3. 检验语义映射、全 5 类视觉意图求解（含西侧构件与零地下相机断言）、同类重定向保真度、以及 BVH 加速求解耗时。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { inflateRawSync } from 'node:zlib';

import { parseObjModel } from '../src/runtime/model/obj-loader.ts';
import { parseBuildingNetLabelJson } from '../src/runtime/model/buildingnet.ts';
import { disposeModelTree, normalizeExternalModel } from '../src/runtime/model/normalize.ts';
import { registerModel, toSceneSummary } from '../src/runtime/model/registry.ts';
import { SamplingSolver } from '../src/domain/solver/solver.ts';
import { computeContextIds } from '../src/domain/solver/context.ts';
import { evaluateRedirectionFidelity } from '../src/domain/fidelity/fidelity.ts';
import { IntentKind, defaultPredicatesFor } from '../src/domain/types/intent.ts';
import type { SceneComponent, SceneSummary, TargetRef } from '../src/domain/types/solver.ts';
import type { VisualIntent } from '../src/domain/types/intent.ts';

const DATASET_DIR = process.argv[2] ?? 'D:\\Study\\datasets\\buildingnet';
const OBJ_DIR = join(DATASET_DIR, 'OBJ_MODELS');
const LABEL_ZIP = join(
  DATASET_DIR,
  'BuildingNet_dataset_v1-20261009T064642Z-1-003',
  'BuildingNet_dataset_v1',
  'model_data',
  'obj',
  'component_labels.zip',
);

const TEST_MODELS = [
  'RESIDENTIALoffice_building_mesh0391',
  'COMMERCIALoffice_building_mesh0781',
  'RELIGIOUSchurch_mesh0606',
  'COMMERCIALcity_hall_mesh0527',
  'COMMERCIALchurch_mesh3158',
  'COMMERCIALcastle_mesh2985',
  'COMMERCIALcastle_mesh0365',
];

interface ZipEntry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

function openZipIndex(zipPath: string): { buf: Buffer; entries: Map<string, ZipEntry> } {
  const buf = readFileSync(zipPath);
  const minOffset = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`无效 ZIP 文件：${zipPath}`);

  const totalEntries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, ZipEntry>();

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    entries.set(name, { method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }
  return { buf, entries };
}

function readZipText(zip: { buf: Buffer; entries: Map<string, ZipEntry> }, entryName: string): string | null {
  const entry = zip.entries.get(entryName);
  if (!entry) return null;
  const h = entry.localOffset;
  if (zip.buf.readUInt32LE(h) !== 0x04034b50) return null;
  const nameLen = zip.buf.readUInt16LE(h + 26);
  const extraLen = zip.buf.readUInt16LE(h + 28);
  const dataStart = h + 30 + nameLen + extraLen;
  const slice = zip.buf.subarray(dataStart, dataStart + entry.compressedSize);
  if (entry.method === 0) return slice.toString('utf8');
  if (entry.method === 8) return inflateRawSync(slice).toString('utf8');
  throw new Error(`不支持的 ZIP 压缩方法 ${entry.method}`);
}

function makeIntent(kind: IntentKind, subjects: string[] = []): VisualIntent {
  return {
    id: `bn-${kind}`,
    kind,
    predicates: defaultPredicatesFor(kind, subjects),
    provenance: { source: 'manual', confidence: 1, rationale: 'BuildingNet benchmark', confirmedByUser: true },
  };
}

function singleOf(c: SceneComponent): TargetRef {
  return { form: 'single', component: { id: c.id, semantics: c.semantics } };
}

function centerX(c: SceneComponent): number {
  return (c.aabbMin[0] + c.aabbMax[0]) * 0.5;
}

if (!existsSync(OBJ_DIR) || !existsSync(LABEL_ZIP)) {
  console.error(`未找到 BuildingNet 数据集路径：${DATASET_DIR}`);
  process.exit(1);
}

const zip = openZipIndex(LABEL_ZIP);
const solver = new SamplingSolver();

console.log(`BuildingNet 数据集测试：${DATASET_DIR}`);
console.log(`标签 ZIP 条目数：${zip.entries.size}\n`);
console.log(
  '模型名称'.padEnd(38) +
  '构件'.padStart(6) +
  '语义命中'.padStart(9) +
  '导入(ms)'.padStart(10) +
  '求解均时'.padStart(10) +
  '意图通过'.padStart(10) +
  '重定向保真'.padStart(11),
);
console.log('-'.repeat(94));

let totalModels = 0;
let totalSolves = 0;
let totalPassedSolves = 0;
let undergroundCameras = 0;
const allSolveMs: number[] = [];

for (const modelName of TEST_MODELS) {
  const objPath = join(OBJ_DIR, `${modelName}.obj`);
  if (!existsSync(objPath)) continue;

  const t0 = performance.now();
  const objText = readFileSync(objPath, 'utf8');
  const labelText = readZipText(zip, `component_labels/${modelName}_label.json`);
  const labelMap = labelText ? parseBuildingNetLabelJson(labelText) : null;

  const group = parseObjModel(objText, labelMap);
  normalizeExternalModel(group, { targetMaxDimension: 12, groundY: -0.46 });
  const reg = registerModel(group, modelName.toLowerCase().replace(/[^a-z0-9]/g, ''), modelName);
  const scene: SceneSummary = toSceneSummary(reg, 1.6);
  const importMs = performance.now() - t0;

  const semanticHits = scene.components.filter((c) => c.semantics.kind !== 'unknown').length;
  const replaceables = scene.components.filter((c) => c.replaceable);
  const westTarget = replaceables.find((c) => centerX(c) < -0.2) ?? replaceables[0] ?? scene.components[0];
  const anyTarget = scene.components[Math.floor(scene.components.length / 2)] ?? scene.components[0];

  const solveTimes: number[] = [];
  let passed = 0;
  let attempts = 0;

  const runCase = (target: TargetRef, kind: IntentKind) => {
    const subjects = target.form === 'relation' ? [target.from.id, target.to.id] : [];
    const s0 = performance.now();
    const res = solver.solve({ target, intent: makeIntent(kind, subjects), scene });
    const dt = performance.now() - s0;
    solveTimes.push(dt);
    allSolveMs.push(dt);
    attempts += 1;
    if (res.ok) passed += 1;
    if (res.camera && res.camera.position[1] < scene.boundsMin[1] - 1e-6) {
      undergroundCameras += 1;
    }
    return res;
  };

  // 1. 测试 5 类视觉意图（含西侧构件 EMPHASIZE）
  runCase(singleOf(westTarget), IntentKind.Emphasize);
  runCase(singleOf(anyTarget), IntentKind.ReduceOcclusion);
  runCase(singleOf(westTarget), IntentKind.KeepContext);
  runCase(singleOf(anyTarget), IntentKind.ShowOverview);

  const byKind = new Map<string, SceneComponent[]>();
  for (const c of replaceables) {
    const list = byKind.get(c.semantics.kind) ?? [];
    list.push(c);
    byKind.set(c.semantics.kind, list);
  }

  // 找一对同类构件测试 REVEAL_RELATION 与同类重定向
  const multiPairKind = [...byKind.values()].find((list) => list.length >= 2);
  let redirectFidelity = NaN;
  if (multiPairKind) {
    const a = multiPairKind[0];
    const b = multiPairKind[multiPairKind.length - 1];
    runCase({ form: 'relation', from: { id: a.id, semantics: a.semantics }, to: { id: b.id, semantics: b.semantics }, relation: 'aligned' }, IntentKind.RevealRelation);

    const beforeRes = runCase(singleOf(a), IntentKind.Emphasize);
    const afterRes = runCase(singleOf(b), IntentKind.Emphasize);
    if (beforeRes.camera && afterRes.camera) {
      const fid = evaluateRedirectionFidelity(
        { pose: beforeRes.camera, effects: beforeRes.effects, target: singleOf(a) },
        { pose: afterRes.camera, effects: afterRes.effects, target: singleOf(b) },
        makeIntent(IntentKind.Emphasize),
        scene,
        computeContextIds(singleOf(b), scene),
      );
      redirectFidelity = fid.overall;
    }
  }

  const avgMs = solveTimes.reduce((s, v) => s + v, 0) / solveTimes.length;
  console.log(
    modelName.padEnd(38) +
    String(scene.components.length).padStart(6) +
    `${semanticHits}/${scene.components.length}`.padStart(9) +
    `${Math.round(importMs)}ms`.padStart(10) +
    `${avgMs.toFixed(1)}ms`.padStart(10) +
    `${passed}/${attempts}`.padStart(10) +
    (Number.isFinite(redirectFidelity) ? `${(redirectFidelity * 100).toFixed(1)}%` : 'N/A').padStart(11),
  );

  totalModels += 1;
  totalSolves += attempts;
  totalPassedSolves += passed;
  disposeModelTree(group);
}

allSolveMs.sort((a, b) => a - b);
const avgAll = allSolveMs.reduce((s, v) => s + v, 0) / Math.max(allSolveMs.length, 1);
const p95 = allSolveMs[Math.min(allSolveMs.length - 1, Math.floor(allSolveMs.length * 0.95))] ?? 0;

console.log('-'.repeat(94));
console.log(`测试模型数：${totalModels} | 求解总数：${totalSolves}（通过 ${totalPassedSolves}）| 地下相机数：${undergroundCameras}`);
console.log(`求解耗时：平均 ${avgAll.toFixed(1)} ms | P95 ${p95.toFixed(1)} ms`);

if (totalModels === 0) throw new Error('未测试任何 BuildingNet 模型');
if (undergroundCameras > 0) throw new Error(`存在 ${undergroundCameras} 个地下相机`);
if (avgAll >= 2000) throw new Error(`平均求解耗时过高：${avgAll.toFixed(1)} ms`);
