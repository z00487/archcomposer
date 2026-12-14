/**
 * 轻量本地知识库与 BM25 检索单元测试（§3.2 / §4 RAG 通道）
 */
import { describe, expect, it } from 'vitest';

import { CORPUS, CORPUS_BY_ID } from '../domain/generator/corpus.ts';
import { retrieveKnowledge } from '../domain/generator/retrieval.ts';
import {
  LlmStoryboardGenerator,
  buildSystemPrompt,
  buildUserPrompt,
  normalizeDraft,
} from '../domain/generator/llm-generator.ts';
import type { GenerationRequest } from '../domain/generator/types.ts';
import { KIND_LABELS } from '../domain/types/vocabulary.ts';

function sampleRequest(overrides: Partial<GenerationRequest> = {}): GenerationRequest {
  return {
    goal: '重点介绍斗拱的承托作用与屋顶造型',
    audience: '建筑学初学者',
    targetDurationMs: 120000,
    modelPrefix: 'demohall',
    modelLabel: '简化示意形制 · 单层悬山厅堂',
    components: [
      { id: 'demohall@1/plinth__01', kind: 'plinth', part: '', label: '台基' },
      { id: 'demohall@1/dougong_se__01', kind: 'dougong', part: 'se', label: '前檐东转角斗拱' },
      { id: 'demohall@1/roof_front', kind: 'roof', part: 'front', label: '前坡屋面' },
    ],
    ...overrides,
  };
}

describe('本地知识库语料覆盖度（corpus）', () => {
  it('语料规模处于 40~60 条且编号唯一', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(40);
    expect(CORPUS.length).toBeLessThanOrEqual(60);
    expect(CORPUS_BY_ID.size).toBe(CORPUS.length);
  });

  it('词表 KIND_LABELS 中的每一种构件类型都在语料中有所覆盖', () => {
    const covered = new Set(CORPUS.flatMap((d) => d.kinds));
    for (const kind of Object.keys(KIND_LABELS)) {
      expect(covered.has(kind)).toBe(true);
    }
  });
});

describe('确定性 BM25 检索（retrieval）', () => {
  it('同一查询两次检索结果逐字段一致', () => {
    const query = { text: '斗拱与柱头承托关系', kinds: ['column', 'dougong', 'roof'], style: 'demohall' };
    const a = retrieveKnowledge(query, 6);
    const b = retrieveKnowledge(query, 6);
    expect(a).toEqual(b);
  });

  it('查询「斗拱」时 top-1 的关联构件类型包含 dougong', () => {
    const hits = retrieveKnowledge({ text: '斗拱', kinds: ['dougong', 'roof'], style: 'demohall' }, 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].doc.kinds).toContain('dougong');
  });

  it('cathedral 形制查询不会混入仅限 demohall 的条目', () => {
    const hits = retrieveKnowledge(
      { text: '玫瑰窗、飞扶壁与整体结构', kinds: ['window', 'bracket', 'finial', 'door'], style: 'cathedral' },
      8,
    );
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      const allowed = hit.doc.styles.includes('any') || hit.doc.styles.includes('cathedral');
      expect(allowed).toBe(true);
    }
  });
});

describe('RAG 注入 LLM 提示词与来源溯源', () => {
  it('buildUserPrompt 注入离线知识表命中建议与检索到的 [K-xx] 条目', () => {
    const req = sampleRequest();
    const expectedHits = retrieveKnowledge(
      { text: `${req.goal} ${req.modelLabel ?? ''}`, kinds: ['plinth', 'dougong', 'roof'], style: 'demohall' },
      6,
    );
    const prompt = buildUserPrompt(req);
    expect(prompt).toContain('建议知识点与顺序（离线知识表命中）');
    expect(prompt).toContain('参考知识（本地知识库检索');
    for (const hit of expectedHits) {
      expect(prompt).toContain(`[${hit.doc.id}]`);
    }
  });

  it('buildSystemPrompt 保持确定性且包含 sources 字段说明', () => {
    const a = buildSystemPrompt();
    const b = buildSystemPrompt();
    expect(a).toBe(b);
    expect(a).toContain('"sources"');
  });

  it('normalizeDraft 仅保留已知编号写入 reason 并丢弃未知编号', () => {
    const req = sampleRequest();
    const draft = normalizeDraft(
      {
        title: '测试草稿',
        steps: [
          {
            title: '斗拱',
            narration: '斗拱承上启下。',
            targetId: 'demohall@1/dougong_se__01',
            intentKind: 'EMPHASIZE',
            durationMs: 4000,
            sources: ['K-05', 'K-999-UNKNOWN', 'K-05'],
          },
        ],
      },
      req,
      'llm:deepseek-flash',
    );
    expect(draft.steps).toHaveLength(1);
    expect(draft.steps[0].reason).toContain('K-05 斗拱');
    expect(draft.steps[0].reason).not.toContain('K-999-UNKNOWN');
  });

  it('LlmStoryboardGenerator 保留 llm: 名称并在成功时记录检索条数，失败时保持原样回退', async () => {
    const req = sampleRequest();
    const okGen = new LlmStoryboardGenerator(
      async () => ({
        ok: true,
        text: JSON.stringify({
          title: '厅堂导览',
          steps: [
            {
              title: '斗拱',
              narration: '斗拱挑出深远屋檐。',
              targetId: 'demohall@1/dougong_se__01',
              intentKind: 'EMPHASIZE',
              durationMs: 4000,
              sources: ['K-05'],
            },
          ],
        }),
      }),
      'deepseek-flash',
    );
    expect(okGen.name).toBe('llm:deepseek-flash');
    const okDraft = await okGen.generate(req);
    expect(okDraft.notes.some((n) => /^检索到 \d+ 条参考知识：/.test(n))).toBe(true);

    const failGen = new LlmStoryboardGenerator(async () => ({ ok: false, text: '', error: '超时' }), 'deepseek-flash');
    const fallbackDraft = await failGen.generate(req);
    expect(fallbackDraft.generator).toBe('rule-kb-v1');
    expect(fallbackDraft.notes[0]).toContain('大语言模型不可用');
  });
});
