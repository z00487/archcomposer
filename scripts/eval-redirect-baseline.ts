/**
 * E1 对照实验脚本：系统性枚举（非人工挑选）全模型可替换构件 × 4 类单目标意图，
 * 对比三种跨目标重定向方法：
 *   - A  意图重解（Ours）：沿用原意图的全部谓词，以原机位为种子重新求解并重算视觉效果
 *   - B1 参数复制（Baseline 1）：直接把原机位 pose 与原视觉效果 effects 搬到新目标（模拟快照式工具）
 *   - B2 无意图重解（Baseline 2）：不区分意图类型，一律用通用 EMPHASIZE 目标重新求解，再用真实意图打分
 *
 * 运行：
 *   npm run eval:redirect -- --model demohall
 *   npm run eval:redirect -- --model pavilion
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { SceneSummary, TargetRef, VisualIntent } from '../src/domain/types/index.ts';
import { IntentKind } from '../src/domain/types/index.ts';
import { defaultPredicatesFor } from '../src/domain/types/intent.ts';
import { createDefaultRegistry } from '../src/domain/solver/registry.ts';
import { isSameKind, rankReplacementCandidates } from '../src/domain/naming/naming.ts';
import { evaluateFidelity, evaluateRedirectionFidelity } from '../src/domain/fidelity/fidelity.ts';
import { computeContextIds } from '../src/domain/solver/context.ts';
import { REPLACEABLE_KINDS } from '../src/domain/types/vocabulary.ts';
import { loadGeometryScene } from './lib/scene-from-geometry.ts';

const INTENTS: IntentKind[] = [
  IntentKind.Emphasize,
  IntentKind.ReduceOcclusion,
  IntentKind.KeepContext,
  IntentKind.ShowOverview,
];

const TIE_EPS = 0.02;
const PASS_THRESHOLD = 0.8;

interface EvalArgs {
  model: string;
  limit: number | null;
}

function parseArgs(argv: string[]): EvalArgs {
  let model = 'demohall';
  let limit: number | null = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--model' && argv[i + 1]) {
      model = argv[++i];
    } else if (arg.startsWith('--model=')) {
      model = arg.slice('--model='.length);
    } else if (arg === '--limit' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) limit = Math.floor(n);
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (Number.isFinite(n) && n > 0) limit = Math.floor(n);
    }
  }
  return { model, limit };
}

function intentFor(kind: IntentKind): VisualIntent {
  return {
    id: `eval_${kind}`,
    kind,
    predicates: defaultPredicatesFor(kind, []),
    provenance: { source: 'manual', confidence: 1, rationale: 'E1 自动枚举实验构造', confirmedByUser: true },
  };
}

function singleTarget(scene: SceneSummary, id: string): TargetRef {
  const component = scene.components.find((c) => c.id === id)!;
  return { form: 'single', component: { id: component.id, semantics: component.semantics } };
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  const frac = idx - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

interface MethodMetrics {
  n: number;
  mean: number;
  median: number;
  p10: number;
  passRate: number;
  meanMs: number;
}

function summarize(scores: number[], durationsMs: number[]): MethodMetrics {
  const n = scores.length;
  if (n === 0) return { n: 0, mean: 0, median: 0, p10: 0, passRate: 0, meanMs: 0 };
  const sorted = [...scores].sort((a, b) => a - b);
  const sum = scores.reduce((s, x) => s + x, 0);
  const passCount = scores.filter((s) => s >= PASS_THRESHOLD).length;
  const msSum = durationsMs.reduce((s, x) => s + x, 0);
  return {
    n,
    mean: sum / n,
    median: quantile(sorted, 0.5),
    p10: quantile(sorted, 0.1),
    passRate: passCount / n,
    meanMs: msSum / n,
  };
}

interface PairComparison {
  wins: number;
  ties: number;
  losses: number;
  pValue: number;
}

/** 计算 log(n!) 近似/精确值（n <= 5000 直接累加对数）。 */
function logFact(n: number): number {
  let acc = 0;
  for (let i = 2; i <= n; i += 1) acc += Math.log(i);
  return acc;
}

/** 对称二项符号检验（双侧精确 p 值，log 空间计算避免大样本溢出）。 */
function twoSidedSignTestPValue(wins: number, losses: number): number {
  const n = wins + losses;
  if (n === 0) return 1;
  const k = Math.min(wins, losses);
  const logN = logFact(n);
  const logHalfN = n * Math.log(0.5);
  let tail = 0;
  for (let i = 0; i <= k; i += 1) {
    const logProb = logN - logFact(i) - logFact(n - i) + logHalfN;
    tail += Math.exp(logProb);
  }
  return Math.min(1, 2 * tail);
}

function comparePaired(aScores: number[], bScores: number[]): PairComparison {
  let wins = 0;
  let ties = 0;
  let losses = 0;
  for (let i = 0; i < aScores.length; i += 1) {
    const diff = aScores[i] - bScores[i];
    if (Math.abs(diff) <= TIE_EPS) ties += 1;
    else if (diff > 0) wins += 1;
    else losses += 1;
  }
  return { wins, ties, losses, pValue: twoSidedSignTestPValue(wins, losses) };
}

interface CaseResult {
  fromId: string;
  toId: string;
  kind: string;
  intent: IntentKind;
  scoreA: number;
  redirFidelityA: number;
  msA: number;
  scoreB1: number;
  msB1: number;
  scoreB2: number;
  msB2: number;
}

const args = parseArgs(process.argv.slice(2));
const { file, scene } = loadGeometryScene(args.model, 16 / 9);
const registry = createDefaultRegistry();

const rawPairs: Array<{ fromId: string; toId: string; kind: string }> = [];
for (const c of scene.components) {
  if (!REPLACEABLE_KINDS.has(c.semantics.kind)) continue;
  const candidates = scene.components.filter(
    (other) => other.id !== c.id && isSameKind(c.semantics, other.semantics),
  );
  if (candidates.length === 0) continue;
  const ranked = rankReplacementCandidates(c.semantics, candidates);
  rawPairs.push({ fromId: c.id, toId: ranked[0].id, kind: c.semantics.kind });
}

let allCases = rawPairs.flatMap((pair) =>
  INTENTS.map((intent) => ({ ...pair, intent })),
);
const totalEnumerated = allCases.length;
if (args.limit !== null && args.limit < allCases.length) {
  allCases = allCases.slice(0, args.limit);
}

let originUnsolvable = 0;
const results: CaseResult[] = [];
const genericIntent = intentFor(IntentKind.Emphasize);

for (const item of allCases) {
  const from = singleTarget(scene, item.fromId);
  const to = singleTarget(scene, item.toId);
  const intent = intentFor(item.intent);

  const before = registry.solve({ target: from, intent, scene, maxCandidates: 640 });
  if (!before.camera) {
    originUnsolvable += 1;
    continue;
  }

  const contextIds = computeContextIds(to, scene);

  // A: 意图重解（Ours）
  const t0 = performance.now();
  const after = registry.solve({
    target: to,
    intent,
    scene,
    seed: before.camera,
    maxCandidates: 640,
  });
  const msA = performance.now() - t0;
  const scoreA = after.camera
    ? evaluateFidelity({ intent, target: to, pose: after.camera, effects: after.effects, scene }, contextIds).report.overall
    : 0;
  const redirFidelityA = after.camera
    ? evaluateRedirectionFidelity(
        { pose: before.camera, effects: before.effects, target: from },
        { pose: after.camera, effects: after.effects, target: to },
        intent,
        scene,
        contextIds,
      ).overall
    : 0;

  // B1: 参数复制（Snapshot copy）
  const t1 = performance.now();
  const scoreB1 = evaluateFidelity(
    { intent, target: to, pose: before.camera, effects: before.effects, scene },
    contextIds,
  ).report.overall;
  const msB1 = performance.now() - t1;

  // B2: 无意图重解（始终按 EMPHASIZE 求解，再用真实意图评估）
  const t2 = performance.now();
  const blind = registry.solve({
    target: to,
    intent: genericIntent,
    scene,
    maxCandidates: 640,
  });
  const msB2 = performance.now() - t2;
  const scoreB2 = blind.camera
    ? evaluateFidelity({ intent, target: to, pose: blind.camera, effects: blind.effects, scene }, contextIds).report.overall
    : 0;

  results.push({
    fromId: item.fromId,
    toId: item.toId,
    kind: item.kind,
    intent: item.intent,
    scoreA,
    redirFidelityA,
    msA,
    scoreB1,
    msB1,
    scoreB2,
    msB2,
  });
}

interface BucketSummary {
  label: string;
  A: MethodMetrics;
  B1: MethodMetrics;
  B2: MethodMetrics;
  A_vs_B1: PairComparison;
  A_vs_B2: PairComparison;
}

function summarizeBucket(label: string, subset: CaseResult[]): BucketSummary {
  const aScores = subset.map((r) => r.scoreA);
  const b1Scores = subset.map((r) => r.scoreB1);
  const b2Scores = subset.map((r) => r.scoreB2);
  return {
    label,
    A: summarize(aScores, subset.map((r) => r.msA)),
    B1: summarize(b1Scores, subset.map((r) => r.msB1)),
    B2: summarize(b2Scores, subset.map((r) => r.msB2)),
    A_vs_B1: comparePaired(aScores, b1Scores),
    A_vs_B2: comparePaired(aScores, b2Scores),
  };
}

const byIntent: Record<string, BucketSummary> = {};
for (const intent of INTENTS) {
  byIntent[intent] = summarizeBucket(intent, results.filter((r) => r.intent === intent));
}
const overall = summarizeBucket('OVERALL', results);

const pct = (v: number): string => `${(v * 100).toFixed(1)}%`;
const fmtP = (p: number): string => (p < 0.0001 ? p.toExponential(2) : p.toFixed(4));

console.log(`E1 跨目标重定向对照实验 · 模型 ${file.prefix} (${file.components.length} 构件)`);
console.log(`用例规则：全量自动枚举（REPLACEABLE_KINDS × rankReplacementCandidates[0] × 4 类意图），非人工挑选`);
console.log(`总枚举用例=${totalEnumerated}，运行=${allCases.length}，原目标无解跳过=${originUnsolvable}，有效样本=${results.length}`);
console.log();
console.log('分组              N    方法         均值    中位数    P10    通过率(>=80%)  平均耗时');
console.log('-'.repeat(84));
for (const bucket of [...INTENTS.map((k) => byIntent[k]), overall]) {
  for (const [tag, m] of [['A 意图重解', bucket.A], ['B1 参数复制', bucket.B1], ['B2 无意图重解', bucket.B2]] as const) {
    console.log(
      bucket.label.padEnd(18) +
      String(m.n).padStart(3) + '  ' +
      tag.padEnd(13) +
      pct(m.mean).padStart(7) + '  ' +
      pct(m.median).padStart(7) + '  ' +
      pct(m.p10).padStart(6) + '  ' +
      pct(m.passRate).padStart(10) + '     ' +
      m.meanMs.toFixed(1).padStart(6) + 'ms',
    );
  }
  console.log(
    `  配对对比(|Δ|<=0.02平): A vs B1 = ${bucket.A_vs_B1.wins}胜/${bucket.A_vs_B1.ties}平/${bucket.A_vs_B1.losses}负 (p=${fmtP(bucket.A_vs_B1.pValue)})` +
    ` | A vs B2 = ${bucket.A_vs_B2.wins}胜/${bucket.A_vs_B2.ties}平/${bucket.A_vs_B2.losses}负 (p=${fmtP(bucket.A_vs_B2.pValue)})`,
  );
}
console.log('注：当真实意图为 EMPHASIZE 时，B2 与 A 求解目标同为 EMPHASIZE（差异仅在是否使用原机位 seed）。');

const dateStr = new Date().toISOString().slice(0, 10);
const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, '..', 'experiments', 'results');
mkdirSync(outDir, { recursive: true });

const jsonReport = {
  experiment: 'E1-cross-target-redirection-baseline',
  date: dateStr,
  model: file.prefix,
  componentCount: file.components.length,
  caseRule: '自动枚举所有 REPLACEABLE_KINDS 构件，与 rankReplacementCandidates[0] 配对 × 4 类单目标意图（非人工挑选）',
  enumeratedCases: totalEnumerated,
  executedCases: allCases.length,
  originUnsolvable,
  validSamples: results.length,
  passThreshold: PASS_THRESHOLD,
  tieEpsilon: TIE_EPS,
  byIntent,
  overall,
};

const jsonPath = join(outDir, `e1-redirect-${file.prefix}.json`);
writeFileSync(jsonPath, JSON.stringify(jsonReport, null, 2) + '\n', 'utf8');

const mdLines: string[] = [
  `# E1 跨目标重定向基线对照实验（${file.prefix}）`,
  '',
  `- **日期**：${dateStr}`,
  `- **模型**：\`${file.prefix}\`（${file.components.length} 个构件）`,
  `- **用例生成规则**：遍历全部 \`REPLACEABLE_KINDS\` 构件，与 \`rankReplacementCandidates[0]\` 自动配对 × 4 类单目标意图（\`EMPHASIZE\` / \`REDUCE_OCCLUSION\` / \`KEEP_CONTEXT\` / \`SHOW_OVERVIEW\`），**用例全量自动枚举，非人工挑选**`,
  `- **样本统计**：总枚举 ${totalEnumerated} 组，运行 ${allCases.length} 组，原目标无解跳过 ${originUnsolvable} 组，有效样本 **${results.length}** 组`,
  `- **通过阈值**：新目标下意图保真度 \`overall >= ${PASS_THRESHOLD}\`；配对胜负平判定阈值 \`|Δ| <= ${TIE_EPS}\` 计为平局，显著性采用双侧二项符号检验（exact binomial sign test）`,
  '',
  '> 注：当真实意图本身为 `EMPHASIZE` 时，基线 B2（无意图重解，固定以 `EMPHASIZE` 求解）与方法 A 的求解目标一致（仅差是否沿用原机位 `seed`），因此在 `EMPHASIZE` 行两者表现接近属于预期现象。',
  '',
  '## 1. 分意图与总览指标',
  '',
  '| 分组 | 样本 N | 方法 | 均值 | 中位数 | P10 | 通过率 (≥80%) | 平均耗时 |',
  '|---|---:|---|---:|---:|---:|---:|---:|',
];

for (const bucket of [...INTENTS.map((k) => byIntent[k]), overall]) {
  for (const [tag, m] of [['A 意图重解 (Ours)', bucket.A], ['B1 参数复制', bucket.B1], ['B2 无意图重解', bucket.B2]] as const) {
    mdLines.push(
      `| ${bucket.label} | ${m.n} | ${tag} | ${pct(m.mean)} | ${pct(m.median)} | ${pct(m.p10)} | ${pct(m.passRate)} | ${m.meanMs.toFixed(1)} ms |`,
    );
  }
}

mdLines.push(
  '',
  '## 2. 配对符号检验（A vs B1 / A vs B2）',
  '',
  '| 分组 | A vs B1 (胜/平/负) | p 值 (A vs B1) | A vs B2 (胜/平/负) | p 值 (A vs B2) |',
  '|---|---|---|---|---|',
);

for (const bucket of [...INTENTS.map((k) => byIntent[k]), overall]) {
  const b1 = bucket.A_vs_B1;
  const b2 = bucket.A_vs_B2;
  mdLines.push(
    `| ${bucket.label} | ${b1.wins} / ${b1.ties} / ${b1.losses} | ${fmtP(b1.pValue)} | ${b2.wins} / ${b2.ties} / ${b2.losses} | ${fmtP(b2.pValue)} |`,
  );
}

const mdPath = join(outDir, `e1-redirect-${file.prefix}.md`);
writeFileSync(mdPath, mdLines.join('\n') + '\n', 'utf8');
console.log();
console.log(`已写出结果：${jsonPath}`);
console.log(`已写出报告：${mdPath}`);
