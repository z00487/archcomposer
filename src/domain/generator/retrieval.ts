/**
 * L3 领域层 · 确定性本地 BM25 知识检索（轻量化 RAG，无外部依赖、无随机性）
 *
 * 对中文文本提取二字词组（bigram）与单字建筑实词，对英文标识符按词切分，
 * 在 `CORPUS` 上按 BM25（k1=1.2, b=0.75）排序，并结合：
 *  1. 形制过滤（`style !== 'any'` 时排除只属于其它形制的词条）；
 *  2. 模型已有构件类型加权（`doc.kinds ∩ modelKinds`）；
 *  3. 确定性 ID 字典序破平。
 */
import { CORPUS, type KnowledgeDoc } from './corpus.ts';

export interface RetrievalQuery {
  text: string;
  kinds?: string[];
  style?: string;
}

export interface RetrievedKnowledge {
  doc: KnowledgeDoc;
  score: number;
  matched: string[];
}

const STOP_CHARS = new Set([
  '的', '了', '在', '是', '和', '与', '把', '这', '那', '一', '个', '中', '上', '下',
  '有', '对', '为', '着', '过', '并', '也', '而', '及', '或', '将', '从', '到', '被',
  '让', '使', '其', '所', '以', '之', '于', '向', '用', '讲', '看', '说', '做', '给',
]);

const K1 = 1.2;
const B = 0.75;

/** 把中英文混合文本切分为确定性检索词条：中文连续串取 bigram + 非停用单字，ASCII 取小写词。 */
export function tokenizeForRetrieval(text: string): string[] {
  const tokens: string[] = [];
  const lower = text.toLowerCase();

  const asciiMatches = lower.match(/[a-z0-9_]+/g);
  if (asciiMatches) {
    for (const w of asciiMatches) tokens.push(w);
  }

  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g);
  if (cjkRuns) {
    for (const run of cjkRuns) {
      for (let i = 0; i < run.length; i += 1) {
        const ch = run[i];
        if (!STOP_CHARS.has(ch)) tokens.push(ch);
        if (i + 1 < run.length) {
          tokens.push(run.slice(i, i + 2));
        }
      }
    }
  }
  return tokens;
}

interface IndexedDoc {
  doc: KnowledgeDoc;
  tf: Map<string, number>;
  length: number;
}

const INDEXED_CORPUS: IndexedDoc[] = CORPUS.map((doc) => {
  const tokens = tokenizeForRetrieval(`${doc.title} ${doc.title} ${doc.text} ${doc.kinds.join(' ')}`);
  const tf = new Map<string, number>();
  for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
  return { doc, tf, length: Math.max(1, tokens.length) };
});

const AVG_DOC_LEN =
  INDEXED_CORPUS.reduce((sum, item) => sum + item.length, 0) / Math.max(1, INDEXED_CORPUS.length);

const DOC_FREQ = new Map<string, number>();
for (const item of INDEXED_CORPUS) {
  for (const term of item.tf.keys()) {
    DOC_FREQ.set(term, (DOC_FREQ.get(term) ?? 0) + 1);
  }
}

function idf(term: string): number {
  const df = DOC_FREQ.get(term) ?? 0;
  if (df === 0) return 0;
  return Math.log(1 + (INDEXED_CORPUS.length - df + 0.5) / (df + 0.5));
}

/**
 * 检索与讲解目标和当前模型最相关的 `k` 条知识。
 * 保证纯函数、零网络、同输入同输出。
 */
export function retrieveKnowledge(query: RetrievalQuery, k = 6): RetrievedKnowledge[] {
  const limit = Math.max(0, Math.floor(k));
  if (limit === 0) return [];

  const qStyle = query.style && query.style !== 'any' ? query.style : null;
  const queryKinds = new Set(query.kinds ?? []);
  const rawQueryTokens = tokenizeForRetrieval(query.text);
  // 去重同时保持确定顺序，避免长句里重复停用词压偏分数
  const uniqueQueryTokens = Array.from(new Set(rawQueryTokens));

  const scored: RetrievedKnowledge[] = [];
  for (const item of INDEXED_CORPUS) {
    const { doc, tf, length } = item;
    if (qStyle !== null && !doc.styles.includes('any') && !doc.styles.includes(qStyle)) {
      continue;
    }

    let bm25 = 0;
    const matched: string[] = [];
    for (const term of uniqueQueryTokens) {
      const freq = tf.get(term) ?? 0;
      if (freq === 0) continue;
      // 二字及以上词组权重高于单字，防止单字高频词盖过完整术语（如「斗拱」）
      const termWeight = term.length >= 2 ? 1.8 : 0.6;
      const denom = freq + K1 * (1 - B + B * (length / AVG_DOC_LEN));
      bm25 += termWeight * idf(term) * ((freq * (K1 + 1)) / denom);
      if (term.length >= 2 || uniqueQueryTokens.every((t) => t.length < 2)) {
        matched.push(term);
      }
    }

    const kindOverlap = doc.kinds.filter((kind) => queryKinds.has(kind));
    const overlapCount = kindOverlap.length;
    const styleBonus = qStyle !== null && doc.styles.includes(qStyle) ? 0.35 : 0;
    const kindBoost = overlapCount > 0 ? 0.4 * overlapCount : 0;

    // 既没命中词也没匹配到当前模型构件时，只在查询文本为空（默认概览场景）下保留通用叙事规范
    if (bm25 === 0 && overlapCount === 0 && uniqueQueryTokens.length > 0) {
      continue;
    }

    const score =
      bm25 > 0
        ? bm25 * (1 + 0.25 * overlapCount) + kindBoost + styleBonus
        : kindBoost + styleBonus + (doc.kinds.length === 0 ? 0.2 : 0);

    if (score > 0) {
      scored.push({
        doc,
        score,
        matched: matched.length > 0 ? matched : kindOverlap,
      });
    }
  }

  scored.sort((a, b) => {
    const diff = b.score - a.score;
    if (Math.abs(diff) > 1e-9) return diff;
    return a.doc.id < b.doc.id ? -1 : a.doc.id > b.doc.id ? 1 : 0;
  });

  return scored.slice(0, limit);
}
