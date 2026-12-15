/**
 * L3 领域层 · 基于大语言模型的生成器（装配层）
 *
 * 依据：开题报告 §3.2、答辩 PPT 第 5 页流程第一跳「LLM + RAG 组织知识与生成步骤」。
 *
 * **这一层的定位是「把 LLM 的输出归一成 `GenerationDraft`」**，它不自己发 HTTP——
 * 网络传输由一个注入进来的 `complete` 函数负责（实现在 L4 的 `app/llm/client.ts`，
 * 走本地代理转发）。这样切分有三个理由：
 *
 *  1. **可测**：给一个假的 `complete` 返回一段固定的 JSON，就能断言「构件 ID 校验」
 *     「字段缺失补齐」「模型胡说八道时的降级」这些真正容易出错的逻辑，
 *     不需要网络、不需要 key、不会因为模型换版本而测试红掉；
 *  2. **L3 不引运行时依赖**：`fetch` 虽然不在禁用清单里，但把传输层挡在外面
 *     能让领域层保持「纯数据进、纯数据出」，与约束 C-1 的精神一致；
 *  3. **换厂商只改一处**：DeepSeek / OpenAI 兼容网关 / 本地 Ollama 的差异全部
 *     收敛在 L4 那一个文件里。
 *
 * **一条不可让渡的纪律：LLM 不许编造构件。**
 * 模型返回的每一个 `targetId` 都会被拿去和真实构件清单比对，**对不上就丢弃这一步**
 * 并记进 `warnings`。原因是这条链路最危险的失败模式不是「讲得不好」，而是
 * 「指向一个不存在的构件」——那会让整个分镜在播放时崩掉，而且报错位置离原因很远，
 * 极难排查。宁可少讲一段，也不留下一个悬空引用。
 */
import type {
  DraftStep,
  GenerationComponent,
  GenerationDraft,
  GenerationRequest,
  StoryboardGenerator,
} from './types.ts';
import { deriveTitle, generateRuleDraft, planKnowledge, planTransitions } from './knowledge.ts';
import { CORPUS_BY_ID } from './corpus.ts';
import { retrieveKnowledge, type RetrievedKnowledge } from './retrieval.ts';
import { INTENT_LABELS } from '../types/intent.ts';
import type { IntentKind } from '../types/intent.ts';
import { KIND_LABELS } from '../types/vocabulary.ts';

export interface LlmToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface LlmToolCall {
  id?: string;
  name: string;
  arguments: string;
}

/** 一次对话补全的请求（与厂商无关的最小形状）。 */
export interface CompletionRequest {
  /** 系统提示词 */
  system: string;
  /** 用户提示词 */
  user: string;
  /** 期望是 JSON */
  jsonMode: boolean;
  /** OpenAI 兼容 Structured Tool Calling 工具清单（可选） */
  tools?: LlmToolDefinition[];
  /** 工具选择策略（可选） */
  toolChoice?: 'auto' | 'none' | { type: 'function'; function: { name: string } };
}

export interface CompletionResult {
  ok: boolean;
  text: string;
  /** 模型通过 Structured Tool Calling 返回的函数调用（可选） */
  toolCalls?: LlmToolCall[];
  /** 失败原因（网络、HTTP 状态、超时），供 UI 如实显示 */
  error?: string;
  /** 实际使用的模型名，供论文记录 */
  model?: string;
}

export type Complete = (request: CompletionRequest) => Promise<CompletionResult>;

const MAX_CATALOG_ENTRIES = 120;

/**
 * 把场景构件清单压成提示词里的一行行文本。
 * 构件数超过上限时按类型轮询抽样，确保大外部模型既覆盖所有类型又不超上下文预算。
 */
function spatialHint(c: GenerationComponent): string {
  const parts: string[] = [];
  if (typeof c.heightRatio === 'number') {
    parts.push(c.heightRatio >= 0.65 ? '高层' : c.heightRatio <= 0.25 ? '底层' : '中层');
  }
  if (typeof c.scale === 'number') {
    parts.push(c.scale >= 6 ? `大型主体 ${c.scale.toFixed(1)}m` : c.scale >= 2 ? `中型构件 ${c.scale.toFixed(1)}m` : `细部 ${c.scale.toFixed(1)}m`);
  }
  return parts.length > 0 ? ` ｜ ${parts.join('·')}` : '';
}

function componentCatalog(request: GenerationRequest): string {
  const formatLine = (c: GenerationRequest['components'][number]): string =>
    `- ${c.id} ｜ ${KIND_LABELS[c.kind as keyof typeof KIND_LABELS] ?? c.kind} ｜ ${c.label}${spatialHint(c)}`;

  if (request.components.length <= MAX_CATALOG_ENTRIES) {
    return request.components.map(formatLine).join('\n');
  }

  const byKind = new Map<string, GenerationRequest['components']>();
  for (const c of request.components) {
    const bucket = byKind.get(c.kind) ?? [];
    bucket.push(c);
    byKind.set(c.kind, bucket);
  }
  // 同一类型下优先保留尺度更大的主体构件，避免抽样全被细碎装饰占满
  for (const bucket of byKind.values()) {
    bucket.sort((a, b) => (b.scale ?? 0) - (a.scale ?? 0));
  }

  const selected: GenerationRequest['components'] = [];
  const cursors = new Map<string, number>();
  const kinds = [...byKind.keys()];
  while (selected.length < MAX_CATALOG_ENTRIES) {
    let added = false;
    for (const kind of kinds) {
      const bucket = byKind.get(kind)!;
      const idx = cursors.get(kind) ?? 0;
      if (idx < bucket.length) {
        selected.push(bucket[idx]);
        cursors.set(kind, idx + 1);
        added = true;
        if (selected.length >= MAX_CATALOG_ENTRIES) break;
      }
    }
    if (!added) break;
  }

  const omittedSummary = kinds
    .map((k) => {
      const total = byKind.get(k)!.length;
      const shown = cursors.get(k) ?? 0;
      return total > shown ? `${KIND_LABELS[k as keyof typeof KIND_LABELS] ?? k}略${total - shown}` : '';
    })
    .filter(Boolean)
    .join('、');

  return [
    ...selected.map(formatLine),
    `（模型共 ${request.components.length} 个构件，已按类型与尺度均衡抽样展示 ${selected.length} 项；${omittedSummary}）`,
  ].join('\n');
}

/** 系统提示词。**约束写得越死，后续校验越轻松。** */
export function buildSystemPrompt(): string {
  const intentList = Object.entries(INTENT_LABELS)
    .map(([k, v]) => `${k}（${v}）`)
    .join('、');
  return [
    '你是一位建筑三维讲解导演助手，服务于中国传统建筑与世界经典建筑地标的可视化分镜制作。你要根据用户的讲解目标与当前模型的真实构件清单，规划一套可拍摄、机位可求解的分镜步骤。',
    '',
    '硬性要求：',
    '1. 只能使用用户给出的构件清单里的 ID（targetId / partnerId），一个字都不能改、不能编造。若某个知识点找不到对应构件，直接不输出那一步。',
    '2. 尽量选取清单中的「大型主体」或「中型构件」，不要把外围地形台缘护坡（bracket/skirt）或极小杂件当作主角（除非用户明确提到）。',
    '3. 讲解顺序遵循建筑叙事习惯：先整体概览（从大底座/整体屋面切入）→ 自下而上或从外到内拆解主体结构 → 关键细部；当步骤不少于 3 步时，末尾需补 1 步「整体回顾」（intentKind 为 SHOW_OVERVIEW，transition 为 smooth）。',
    '4. 准确选用 5 种视觉意图 intentKind（只能从 ' + intentList + ' 中选择），严格遵守各自适用条件：',
    '   - SHOW_OVERVIEW（总体俯瞰）：用于开篇全貌、全景巡览、环绕展示；目标选台基/广场/大屋面等宏观部件，可设 motionDegrees 为 180 或 360。',
    '   - EMPHASIZE（强调目标）：用于特写/聚焦/重点介绍外部清晰可见的主体构件（如主塔、花窗、大屋顶、柱廊、门楼）。',
    '   - KEEP_CONTEXT（保留结构上下文）：用于讲解某部分与周边建筑立面、庭院环境的关系（单目标）。',
    '   - REVEAL_RELATION（揭示构件关系）：仅当讲解两个**不同**构件的承托、对比或空间衔接时使用，**必须同时填写不同的 targetId 与 partnerId**；如果只讲一个构件，禁止使用 REVEAL_RELATION！',
    '   - REDUCE_OCCLUSION（减少遮挡）：用于透视、看内部结构、或容易被外墙/廊柱遮挡的室内/深层构件，求解器会自动半透明化遮挡物。',
    '5. 每步必须给出转场方式 transition（只能为 "smooth" 或 "cut"）与自然运镜 motionKind（"orbit" 环绕 / "dolly" 缓推缓拉 / "drift" 侧移视差 / null）：',
    '   - SHOW_OVERVIEW 建议配 "motionKind":"orbit"（motionDegrees 为 180 或 360）；',
    '   - EMPHASIZE / REDUCE_OCCLUSION 建议配 "motionKind":"dolly"（zoomRatio 0.84 缓慢推进特写）；',
    '   - KEEP_CONTEXT / REVEAL_RELATION 建议配 "motionKind":"drift"（motionDegrees 14~18）。',
    '6. 务必在 planSummary 里用 1~2 句话明确复述你理解到的用户诉求（重点构件、受众口吻、节奏时长与运镜安排），做到需求先对齐再出镜。',
    '7. 每步的 narration 是像真人建筑讲解员面对观众说出的自然口语旁白（25~65 字，富有画面引导感，如「大家抬头看……」），不要写「本步」「该构件」这类百科词条腔。',
    '8. 只输出纯 JSON，不要任何解释文字或 Markdown 代码块。',
    '',
    'JSON 结构：',
    '{"title":"分镜标题","planSummary":"需求理解与导演编排思路（1~2句）","steps":[{"title":"步骤名","narration":"口语解说旁白","targetId":"构件ID","partnerId":"仅 REVEAL_RELATION 时必填的第二构件ID，否则省略或 null","intentKind":"EMPHASIZE","durationMs":4500,"transition":"smooth|cut","motionKind":"orbit|dolly|drift|null","motionDegrees":0,"zoomRatio":0.84,"sources":["K-05"]}]}',
  ].join('\n');
}

const KNOWN_STYLES = new Set([
  'palace',
  'rotunda',
  'tower',
  'pantheon',
  'cathedral',
  'demohall',
  'pavilion',
]);

/** 从请求前缀或建筑名称推断形制键（未知则返回 `'any'`）。 */
export function inferStyleFromRequest(request: GenerationRequest): string {
  const prefix = request.modelPrefix.toLowerCase();
  if (KNOWN_STYLES.has(prefix)) return prefix;
  const label = request.modelLabel ?? '';
  if (/圣母院|主座教堂|哥特|大教堂/.test(label)) return 'cathedral';
  if (/万神殿|神殿|穹顶神/.test(label)) return 'pantheon';
  if (/太和殿|紫禁城|故宫|宫殿|庑殿/.test(label)) return 'palace';
  if (/祈年殿|天坛|圆殿|攒尖/.test(label)) return 'rotunda';
  if (/黄鹤楼|名楼|高塔/.test(label)) return 'tower';
  if (/楼阁|歇山/.test(label)) return 'pavilion';
  if (/厅堂|悬山/.test(label)) return 'demohall';
  return 'any';
}

function retrieveForRequest(request: GenerationRequest): RetrievedKnowledge[] {
  const kinds = Array.from(new Set(request.components.map((c) => c.kind)));
  const queryText = [request.goal, request.modelLabel ?? ''].filter(Boolean).join(' ');
  return retrieveKnowledge(
    {
      text: queryText,
      kinds,
      style: inferStyleFromRequest(request),
    },
    6,
  );
}

const TONE_DESCRIPTIONS: Record<NonNullable<GenerationRequest['styleTone']>, string> = {
  guide: '现场导游讲解（亲切口语、移步换景、通俗有画面感）',
  academic: '建筑构造剖析（注重受力传力路径与传统营建法式术语）',
  story: '沉浸空间漫游（舒缓纪录片质感、讲究光影轮廓与空间叙事节奏）',
};

/** 用户提示词。 */
export function buildUserPrompt(request: GenerationRequest): string {
  const plannedNames = planKnowledge(request.goal).map((e) => e.name);
  const retrieved = retrieveForRequest(request);
  const ragLines = retrieved.length > 0
    ? [
        '',
        '参考知识（本地知识库检索，可在对应步骤的 sources 里引用编号）：',
        ...retrieved.map((r) => `- [${r.doc.id}] ${r.doc.title}：${r.doc.text}`),
      ]
    : [];
  const existingLines =
    request.existingSteps && request.existingSteps.length > 0
      ? [
          '',
          '当前已有分镜（新生成的镜头将追加在其后，注意衔接与避免重复）：',
          ...request.existingSteps.map(
            (s) => `- 第 ${s.index} 步「${s.title}」目标=${s.targetId} 意图=${s.intentKind}`,
          ),
        ]
      : [];

  return [
    ...(request.modelLabel ? [`当前建筑场景：${request.modelLabel}`] : []),
    `讲解目标：${request.goal || '（未填写，请自行组织一段完整的建筑讲解）'}`,
    `观众：${request.audience || '一般观众'}`,
    `讲解口吻：${TONE_DESCRIPTIONS[request.styleTone ?? 'guide']}`,
    `目标总时长：${request.targetDurationMs ? `${Math.round(request.targetDurationMs / 1000)} 秒` : '（未指定，请按知识点数量估算）'}`,
    `建议知识点与顺序（离线知识表命中）：${plannedNames.join(' → ')}`,
    ...existingLines,
    ...ragLines,
    '',
    '可用构件清单（格式：ID ｜ 类型 ｜ 名称 ｜ 层级与尺度）：',
    componentCatalog(request),
  ].join('\n');
}

/** 从模型输出里抠出 JSON——**模型常把 JSON 包在 ```json 里，或前后加解释**。 */
export function extractJson(text: string): unknown | null {
  const trimmed = text.trim();

  // ① 直接就是 JSON
  try {
    return JSON.parse(trimmed);
  } catch {
    /* 继续尝试 */
  }

  // ② 剥掉 Markdown 代码块
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      /* 继续尝试 */
    }
  }

  // ③ 取第一个 `{` 到最后一个 `}` 之间——模型有时会在前后写「好的，这是结果：」
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1));
    } catch {
      /* 放弃 */
    }
  }

  return null;
}

const VALID_INTENTS = new Set(Object.keys(INTENT_LABELS));

/**
 * 把模型的 JSON 输出校验、归一成 `GenerationDraft`。
 *
 * **这是本文件最重要的函数**，因为模型的输出不可信。逐项检查：
 *  - `targetId` 必须存在于构件清单里 → 否则**丢弃整步**并记 warning；
 *  - `partnerId` 同样要存在 → 不存在就只丢这个字段（保留单目标），不必丢整步；
 *  - `intentKind` 必须在枚举里 → 否则退回 `EMPHASIZE` 并记 warning；
 *  - `durationMs` 必须是正数 → 否则取 4000；
 *  - `narration` / `title` 缺失 → 用目标构件的名字兜底，**不留空字符串**
 *    （空旁白在播放时是一段静默，比一句占位文案更糟）。
 */
export function normalizeDraft(
  raw: unknown,
  request: GenerationRequest,
  generatorName: string,
): GenerationDraft {
  const warnings: string[] = [];
  const notes: string[] = [];
  const byId = new Map(request.components.map((c) => [c.id, c]));

  if (typeof raw !== 'object' || raw === null) {
    return {
      title: deriveTitle(request.goal),
      steps: [],
      generator: generatorName,
      notes,
      warnings: ['模型返回的内容不是 JSON 对象，无法解析'],
    };
  }

  const obj = raw as Record<string, unknown>;
  const rawSteps = Array.isArray(obj.steps) ? obj.steps : [];
  if (rawSteps.length === 0) notes.push('模型没有给出任何步骤');

  const steps: DraftStep[] = [];
  for (const [index, item] of rawSteps.entries()) {
    if (typeof item !== 'object' || item === null) {
      warnings.push(`第 ${index + 1} 步不是一个对象，已丢弃`);
      continue;
    }
    const s = item as Record<string, unknown>;
    const targetId = typeof s.targetId === 'string' ? s.targetId.trim() : '';
    const component = byId.get(targetId);

    // ★ 最重要的一条校验：绝不接受模型编造的构件 ID
    if (!component) {
      warnings.push(
        `第 ${index + 1} 步引用了模型里不存在的构件「${targetId || '(空)'}」，已丢弃这一步`,
      );
      continue;
    }

    let intentKind = typeof s.intentKind === 'string' ? s.intentKind.toUpperCase() : '';
    if (!VALID_INTENTS.has(intentKind)) {
      if (intentKind) warnings.push(`第 ${index + 1} 步的意图「${intentKind}」不是合法类型，已退回「强调目标」`);
      intentKind = 'EMPHASIZE';
    }

    let partnerId: string | undefined;
    if (typeof s.partnerId === 'string' && s.partnerId.trim()) {
      const candidatePartner = s.partnerId.trim();
      if (candidatePartner === component.id) {
        warnings.push(`第 ${index + 1} 步的 partnerId 与 targetId 相同，已忽略自反关系`);
      } else if (byId.has(candidatePartner)) {
        partnerId = candidatePartner;
      } else {
        warnings.push(`第 ${index + 1} 步的关系另一端「${s.partnerId}」不存在，已忽略该字段`);
      }
    }

    if (intentKind === 'REVEAL_RELATION' && !partnerId) {
      warnings.push(`第 ${index + 1} 步为「揭示关系」但缺少有效的第二个构件，已自动转为「保留结构上下文」`);
      intentKind = 'KEEP_CONTEXT';
    }

    const durationMs =
      typeof s.durationMs === 'number' && Number.isFinite(s.durationMs) && s.durationMs > 0
        ? Math.round(Math.min(Math.max(s.durationMs, 1500), 30000))
        : 4000;

    const motionDegrees =
      typeof s.motionDegrees === 'number' && Number.isFinite(s.motionDegrees) && s.motionDegrees !== 0
        ? s.motionDegrees
        : undefined;

    const rawMotionKind = typeof s.motionKind === 'string' ? s.motionKind.toLowerCase() : '';
    const motionKind: DraftStep['motionKind'] =
      rawMotionKind === 'orbit' || rawMotionKind === 'dolly' || rawMotionKind === 'drift'
        ? rawMotionKind
        : motionDegrees !== undefined
          ? 'orbit'
          : undefined;
    const zoomRatio =
      motionKind === 'dolly' && typeof s.zoomRatio === 'number' && Number.isFinite(s.zoomRatio) && s.zoomRatio > 0
        ? Math.min(1.5, Math.max(0.6, s.zoomRatio))
        : motionKind === 'dolly'
          ? 0.84
          : undefined;

    const transition =
      s.transition === 'cut' || s.transition === 'smooth' ? s.transition : undefined;

    const title = typeof s.title === 'string' && s.title.trim() ? s.title.trim() : component.label;
    const narration =
      typeof s.narration === 'string' && s.narration.trim()
        ? s.narration.trim()
        : `这一步讲${component.label}。`;

    const validSources = Array.isArray(s.sources)
      ? Array.from(
          new Set(
            s.sources
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter((id) => CORPUS_BY_ID.has(id)),
          ),
        )
      : [];
    const sourceSuffix = validSources.length > 0
      ? `（参考：${validSources.map((id) => `${id} ${CORPUS_BY_ID.get(id)!.title}`).join('、')}）`
      : '';

    steps.push({
      title,
      narration,
      targetId: component.id,
      partnerId,
      intentKind: intentKind as IntentKind,
      durationMs,
      transition,
      motionKind,
      motionDegrees,
      zoomRatio,
      reason: `由大语言模型根据讲解目标生成${sourceSuffix}`,
    });
  }

  const plannedTransitions = planTransitions(steps);
  for (let i = 0; i < steps.length; i += 1) {
    if (steps[i].transition === undefined) {
      steps[i].transition = plannedTransitions[i];
    }
  }

  // 目标总时长偏差超过 25% 时按比例微调（每步夹在 2.5s~15s，保证节奏从容）
  if (request.targetDurationMs && steps.length > 0) {
    const rawTotal = steps.reduce((sum, st) => sum + st.durationMs, 0);
    if (rawTotal > 0 && Math.abs(rawTotal - request.targetDurationMs) / request.targetDurationMs > 0.25) {
      const ratio = request.targetDurationMs / rawTotal;
      for (const st of steps) {
        st.durationMs = Math.round(Math.min(15000, Math.max(2500, st.durationMs * ratio)));
      }
      notes.push(`已按目标总时长（${Math.round(request.targetDurationMs / 1000)} 秒）校准各步节奏`);
    }
  }

  const planSummary =
    typeof obj.planSummary === 'string' && obj.planSummary.trim()
      ? obj.planSummary.trim()
      : undefined;

  return {
    title: typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : deriveTitle(request.goal),
    ...(planSummary ? { planSummary } : {}),
    steps,
    generator: generatorName,
    notes,
    warnings,
  };
}

/**
 * LLM 生成器。
 *
 * **失败时的行为是本文件最需要想清楚的地方。** 三种失败各自不同：
 *  - **网络/鉴权失败**（`ok: false`）→ 回退到规则生成器，并在 `notes` 里写明
 *    「LLM 不可用（原因），已改用离线知识表生成」。作者拿到的仍是一份可用的初稿；
 *  - **返回了内容但不是合法 JSON** → 同样回退，并记下模型原文的前 200 字便于排查；
 *  - **解析成功但校验后一步不剩**（模型把 ID 全编错了）→ **不回退**，而是返回
 *    空草稿 + warning。因为这时作者需要知道的是「模型不听话」，而不是
 *    「悄悄换了一套结果」。
 */
export class LlmStoryboardGenerator implements StoryboardGenerator {
  readonly name: string;
  readonly requiresNetwork = true;
  /**
   * 注意：这里**不用构造函数参数属性**（`constructor(private x)`）——
   * 本工程的 `erasableSyntaxOnly` 禁止该语法（它是 TS 独有、无法擦除的运行时语义）。
   */
  private readonly complete: Complete;

  constructor(complete: Complete, modelLabel = 'llm') {
    this.complete = complete;
    this.name = `llm:${modelLabel}`;
  }

  async generate(request: GenerationRequest): Promise<GenerationDraft> {
    const result = await this.complete({
      system: buildSystemPrompt(),
      user: buildUserPrompt(request),
      jsonMode: true,
    });

    if (!result.ok) {
      const fallback = generateRuleDraft(request);
      fallback.notes.unshift(`大语言模型不可用（${result.error ?? '未知原因'}），已改用离线知识表生成`);
      return fallback;
    }

    const parsed = extractJson(result.text);
    if (parsed === null) {
      const fallback = generateRuleDraft(request);
      fallback.notes.unshift(
        `大语言模型没有返回可解析的 JSON，已改用离线知识表生成。模型原文开头：${result.text.slice(0, 200)}`,
      );
      return fallback;
    }

    const draft = normalizeDraft(parsed, request, this.name);
    const retrieved = retrieveForRequest(request);
    if (retrieved.length > 0) {
      draft.notes.push(`检索到 ${retrieved.length} 条参考知识：${retrieved.map((r) => r.doc.id).join('、')}`);
    }
    if (draft.steps.length === 0) {
      draft.warnings.push(
        '模型返回的步骤没有一个引用了真实存在的构件——这一步**没有**回退到离线生成，以便你先看清模型的问题',
      );
    }
    return draft;
  }
}
