/**
 * L3 领域层 · 基于 Structured Tool Calling 的自然语言导演编辑解析器
 *
 * 依据：开题报告 §4「利用 Structured Tool Calling 将自然语言指令转换为对
 * Storyboard 和三维场景的具体操作」。
 *
 * 与 `instructions.ts`（离线确定性规则解析）协同工作：
 *  - 当在线大模型可用时，携带 `STORYBOARD_EDIT_TOOLS`（8 个结构化分镜编辑工具）与
 *    当前分镜/选中构件/真实构件清单上下文调用大模型；
 *  - 对模型返回的每条 tool_call 执行严格的**真实构件 ID 白名单校验**（绝不放行编造 ID）；
 *  - 当网络不可用、上游不支持 tool calling 或未产出有效动作时，自动回退到本地规则解析，
 *    并在 `evidence` 中透明告知来源。
 */
import type {
  Complete,
  LlmToolCall,
  LlmToolDefinition,
} from '../generator/llm-generator.ts';
import { extractJson } from '../generator/llm-generator.ts';
import { INTENT_LABELS, type IntentKind } from '../types/intent.ts';
import { KIND_LABELS } from '../types/vocabulary.ts';
import {
  EditCommandKind,
  parseEditInstruction,
  type EditCommand,
  type ParseContext,
  type ParseResult,
} from './instructions.ts';

const VALID_INTENTS = new Set<string>(Object.keys(INTENT_LABELS));
const MAX_EDITOR_CATALOG = 56;

export const STORYBOARD_EDIT_TOOLS: LlmToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'move_step',
      description: '调整分镜步骤的先后顺序（1 起序号）',
      parameters: {
        type: 'object',
        properties: {
          fromStepIndex: { type: 'integer', minimum: 1, description: '要移动的步骤序号（1起）' },
          toStepIndex: { type: 'integer', minimum: 1, description: '移动到的目标序号（1起）' },
        },
        required: ['fromStepIndex', 'toStepIndex'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_step',
      description: '删除指定序号的分镜步骤',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1, description: '要删除的步骤序号（1起），省略则删当前选中步骤' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'duplicate_step',
      description: '复制指定序号的分镜步骤',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1, description: '要复制的步骤序号（1起），省略则复制当前步骤' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_step',
      description: '在分镜末尾新增一个讲解镜头并绑定真实构件 ID',
      parameters: {
        type: 'object',
        properties: {
          targetId: { type: 'string', description: '必须来自构件清单的真实构件 ID' },
          partnerId: { type: 'string', description: '仅 REVEAL_RELATION 时必填的第二构件 ID' },
          title: { type: 'string', description: '步骤简短标题' },
          narration: { type: 'string', description: '适合朗读的中文口语旁白（20~65字）' },
          intentKind: {
            type: 'string',
            enum: ['EMPHASIZE', 'REDUCE_OCCLUSION', 'KEEP_CONTEXT', 'REVEAL_RELATION', 'SHOW_OVERVIEW'],
          },
          durationMs: { type: 'integer', minimum: 1500, maximum: 30000 },
          motionKind: { type: 'string', enum: ['orbit', 'dolly', 'drift'] },
          motionDegrees: { type: 'number', description: 'orbit 或 drift 的角度，如 360 / 180 / 16' },
          zoomRatio: { type: 'number', description: 'dolly 缩放比，如 0.84（推近）或 1.22（拉远）' },
          transition: { type: 'string', enum: ['smooth', 'cut'] },
        },
        required: ['targetId', 'title', 'narration', 'intentKind'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_step',
      description: '修改指定步骤的标题、旁白、时长、转场、意图或运镜（只传需要修改的字段）',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1, description: '步骤序号（1起），省略则改当前选中步骤' },
          title: { type: 'string' },
          narration: { type: 'string', description: '新的中文口语旁白' },
          durationMs: { type: 'integer', minimum: 1000, maximum: 60000 },
          transition: { type: 'string', enum: ['smooth', 'cut'] },
          intentKind: {
            type: 'string',
            enum: ['EMPHASIZE', 'REDUCE_OCCLUSION', 'KEEP_CONTEXT', 'REVEAL_RELATION', 'SHOW_OVERVIEW'],
          },
          motionKind: { type: 'string', enum: ['orbit', 'dolly', 'drift'] },
          motionDegrees: { type: 'number' },
          zoomRatio: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'retarget_step',
      description: '将某一步的讲解目标更换为另一个真实构件并保持原意图重算机位',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1, description: '步骤序号（1起），省略则改当前步骤' },
          targetId: { type: 'string', description: '新的真实构件 ID' },
        },
        required: ['targetId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_visibility',
      description: '在某一步隐藏、保留（恢复可见）或高亮指定真实构件',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1 },
          action: { type: 'string', enum: ['hide', 'keep', 'highlight'] },
          componentIds: {
            type: 'array',
            items: { type: 'string' },
            description: '必须全部来自构件清单的真实构件 ID',
          },
        },
        required: ['action', 'componentIds'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 're_solve_step',
      description: '按当前意图重新求解某一步的观察机位',
      parameters: {
        type: 'object',
        properties: {
          stepIndex: { type: 'integer', minimum: 1 },
        },
      },
    },
  },
];

function summarizeStoryboard(context: ParseContext): string {
  const steps = context.storyboard.steps;
  if (steps.length === 0) return '（当前分镜为空，尚无任何步骤）';
  return steps
    .map((s, idx) => {
      const target =
        s.target.form === 'single'
          ? s.target.component.id
          : `${s.target.from.id} ↔ ${s.target.to.id}`;
      const intent = s.intent ? s.intent.kind : '未指定';
      const motion = s.motion ? `${s.motion.kind}(${s.motion.degrees}°)` : '静态';
      const sec = (s.durationMs / 1000).toFixed(1);
      return `${idx + 1}. 「${s.title}」 目标=${target} 意图=${intent} 时长=${sec}s 转场=${s.transition} 运镜=${motion} 旁白=「${s.narration.slice(0, 36)}」`;
    })
    .join('\n');
}

function summarizeComponents(
  context: ParseContext,
  selectedComponentId?: string | null,
): string {
  const scene = context.scene;
  if (!scene || scene.components.length === 0) return '（场景无构件）';
  const visible = scene.components.filter((c) => c.visible);
  const byId = new Map(visible.map((c) => [c.id, c]));

  const chosen: typeof visible = [];
  const seenIds = new Set<string>();
  const addComp = (c: (typeof visible)[number] | undefined): void => {
    if (!c || seenIds.has(c.id)) return;
    seenIds.add(c.id);
    chosen.push(c);
  };

  if (selectedComponentId) addComp(byId.get(selectedComponentId));
  for (const step of context.storyboard.steps) {
    if (step.target.form === 'single') {
      addComp(byId.get(step.target.component.id));
    } else {
      addComp(byId.get(step.target.from.id));
      addComp(byId.get(step.target.to.id));
    }
  }

  // 按类型轮询补齐代表构件，避免 100+ 构件全塞进提示词引发推理模型超时
  const buckets = new Map<string, (typeof visible)[number][]>();
  for (const c of visible) {
    if (seenIds.has(c.id)) continue;
    const list = buckets.get(c.semantics.kind) ?? [];
    list.push(c);
    buckets.set(c.semantics.kind, list);
  }
  const kinds = [...buckets.keys()];
  const cursors = new Map<string, number>();
  while (chosen.length < MAX_EDITOR_CATALOG) {
    let added = false;
    for (const k of kinds) {
      const list = buckets.get(k)!;
      const idx = cursors.get(k) ?? 0;
      if (idx < list.length) {
        addComp(list[idx]);
        cursors.set(k, idx + 1);
        added = true;
        if (chosen.length >= MAX_EDITOR_CATALOG) break;
      }
    }
    if (!added) break;
  }

  const lines = chosen.map((c) => {
    const kLabel = KIND_LABELS[c.semantics.kind as keyof typeof KIND_LABELS] ?? c.semantics.kind;
    return `- ${c.id} ｜ ${kLabel} ｜ ${c.semantics.label || c.id}`;
  });
  if (visible.length > chosen.length) {
    lines.push(`（模型共 ${visible.length} 个构件，已优先展示分镜已用与按类型均衡抽样 ${chosen.length} 项）`);
  }
  return lines.join('\n');
}

function parseArgsJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractFallbackToolCalls(text: string): LlmToolCall[] {
  const parsed = extractJson(text);
  if (!parsed) return [];
  const rawList = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && Array.isArray((parsed as { toolCalls?: unknown }).toolCalls)
      ? ((parsed as { toolCalls: unknown[] }).toolCalls)
      : [];
  const out: LlmToolCall[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.name !== 'string' || !obj.name) continue;
    const args = obj.arguments ?? obj.args ?? {};
    out.push({
      name: obj.name,
      arguments: typeof args === 'string' ? args : JSON.stringify(args),
    });
  }
  return out;
}

function normalizeStepIndex(raw: unknown, fallbackActive: number | null): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) return raw;
  return fallbackActive;
}

function translateToolCall(
  call: LlmToolCall,
  context: ParseContext,
  validIds: Set<string>,
  activeIndex: number | null,
  evidence: string[],
): EditCommand[] {
  const args = parseArgsJson(call.arguments);
  if (!args) {
    evidence.push(`工具 ${call.name} 参数不是合法 JSON，已忽略`);
    return [];
  }

  switch (call.name) {
    case 'move_step': {
      const fromIdx = normalizeStepIndex(args.fromStepIndex, null);
      const toIdx = normalizeStepIndex(args.toStepIndex, null);
      if (fromIdx === null || toIdx === null) {
        evidence.push('move_step 缺少起止序号');
        return [];
      }
      return [
        {
          kind: EditCommandKind.MoveStep,
          stepIndex: toIdx,
          componentIds: [],
          payload: { sourceStepIndex: fromIdx },
          confidence: 0.92,
          rationale: `将第 ${fromIdx} 步调整到第 ${toIdx} 步（AI 工具调用 move_step）`,
        },
      ];
    }

    case 'delete_step': {
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      if (stepIndex === null) return [];
      return [
        {
          kind: EditCommandKind.DeleteStep,
          stepIndex,
          componentIds: [],
          confidence: 0.9,
          rationale: `删除第 ${stepIndex} 步（AI 工具调用 delete_step）`,
        },
      ];
    }

    case 'duplicate_step': {
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      if (stepIndex === null) return [];
      return [
        {
          kind: EditCommandKind.DuplicateStep,
          stepIndex,
          componentIds: [],
          confidence: 0.9,
          rationale: `复制第 ${stepIndex} 步（AI 工具调用 duplicate_step）`,
        },
      ];
    }

    case 're_solve_step': {
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      return [
        {
          kind: EditCommandKind.ReSolve,
          stepIndex,
          componentIds: [],
          confidence: 0.9,
          rationale: `重新求解第 ${stepIndex ?? '当前'} 步机位（AI 工具调用 re_solve_step）`,
        },
      ];
    }

    case 'retarget_step': {
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      if (!validIds.has(targetId)) {
        evidence.push(`retarget_step 引用了不存在的构件「${targetId || '(空)'}」，已拒绝`);
        return [];
      }
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      return [
        {
          kind: EditCommandKind.Retarget,
          stepIndex,
          componentIds: [targetId],
          confidence: 0.92,
          rationale: `将第 ${stepIndex ?? '当前'} 步目标换为「${context.labelOf(targetId)}」并重解（AI 工具调用 retarget_step）`,
        },
      ];
    }

    case 'update_visibility': {
      const action = typeof args.action === 'string' ? args.action : '';
      const rawIds = Array.isArray(args.componentIds) ? args.componentIds : [];
      const ids = rawIds
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.trim())
        .filter((id) => validIds.has(id));
      if (ids.length === 0) {
        evidence.push('update_visibility 没有命中任何真实存在的构件 ID，已忽略');
        return [];
      }
      const kind =
        action === 'hide'
          ? EditCommandKind.HideComponents
          : action === 'keep'
            ? EditCommandKind.KeepComponents
            : action === 'highlight'
              ? EditCommandKind.HighlightComponents
              : null;
      if (!kind) return [];
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      const verb = action === 'hide' ? '隐藏' : action === 'keep' ? '保留' : '高亮';
      return [
        {
          kind,
          stepIndex,
          componentIds: ids,
          confidence: 0.9,
          rationale: `在第 ${stepIndex ?? '当前'} 步${verb} ${ids.map((id) => context.labelOf(id)).join('、')}（AI 工具调用 update_visibility）`,
        },
      ];
    }

    case 'add_step': {
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : '';
      if (!validIds.has(targetId)) {
        evidence.push(`add_step 引用了不存在的构件「${targetId || '(空)'}」，已拒绝`);
        return [];
      }
      const partnerId =
        typeof args.partnerId === 'string' && validIds.has(args.partnerId.trim())
          ? args.partnerId.trim()
          : undefined;
      let intentKind = typeof args.intentKind === 'string' ? args.intentKind.toUpperCase() : 'EMPHASIZE';
      if (!VALID_INTENTS.has(intentKind)) intentKind = 'EMPHASIZE';
      if (intentKind === 'REVEAL_RELATION' && (!partnerId || partnerId === targetId)) {
        intentKind = 'KEEP_CONTEXT';
      }
      const title = typeof args.title === 'string' && args.title.trim() ? args.title.trim() : context.labelOf(targetId);
      const narration = typeof args.narration === 'string' && args.narration.trim() ? args.narration.trim() : `接下来看${context.labelOf(targetId)}。`;
      const durationMs =
        typeof args.durationMs === 'number' && Number.isFinite(args.durationMs) && args.durationMs >= 1000
          ? Math.round(Math.min(60000, args.durationMs))
          : 4500;
      const transition = args.transition === 'cut' || args.transition === 'smooth' ? args.transition : 'smooth';
      const motionKind =
        args.motionKind === 'orbit' || args.motionKind === 'dolly' || args.motionKind === 'drift'
          ? args.motionKind
          : undefined;
      const motionDegrees = typeof args.motionDegrees === 'number' && Number.isFinite(args.motionDegrees) ? args.motionDegrees : undefined;
      const zoomRatio = typeof args.zoomRatio === 'number' && Number.isFinite(args.zoomRatio) ? args.zoomRatio : undefined;

      return [
        {
          kind: EditCommandKind.AddStep,
          stepIndex: null,
          componentIds: [targetId],
          payload: {
            title,
            narration,
            intentKind: intentKind as IntentKind,
            durationMs,
            transition,
            motionKind,
            motionDegrees,
            zoomRatio,
            partnerId,
          },
          confidence: 0.92,
          rationale: `新增镜头「${title}」聚焦「${context.labelOf(targetId)}」（AI 工具调用 add_step）`,
        },
      ];
    }

    case 'update_step': {
      const stepIndex = normalizeStepIndex(args.stepIndex, activeIndex);
      const cmds: EditCommand[] = [];
      if (typeof args.intentKind === 'string') {
        const ik = args.intentKind.toUpperCase();
        if (VALID_INTENTS.has(ik)) {
          cmds.push({
            kind: EditCommandKind.SetIntent,
            stepIndex,
            componentIds: [],
            payload: { intentKind: ik as IntentKind },
            confidence: 0.9,
            rationale: `将第 ${stepIndex ?? '当前'} 步意图改为「${INTENT_LABELS[ik as IntentKind]}」（AI 工具调用 update_step）`,
          });
        }
      }
      if (typeof args.narration === 'string' && args.narration.trim()) {
        cmds.push({
          kind: EditCommandKind.SetNarration,
          stepIndex,
          componentIds: [],
          payload: { narration: args.narration.trim() },
          confidence: 0.9,
          rationale: `改写第 ${stepIndex ?? '当前'} 步旁白为「${args.narration.trim().slice(0, 28)}…」（AI 工具调用 update_step）`,
        });
      }
      if (typeof args.durationMs === 'number' && Number.isFinite(args.durationMs) && args.durationMs > 0) {
        const durationMs = Math.round(Math.min(60000, Math.max(500, args.durationMs)));
        cmds.push({
          kind: EditCommandKind.SetDuration,
          stepIndex,
          componentIds: [],
          payload: { durationMs },
          confidence: 0.9,
          rationale: `将第 ${stepIndex ?? '当前'} 步时长改为 ${(durationMs / 1000).toFixed(1)} 秒（AI 工具调用 update_step）`,
        });
      }
      if (args.transition === 'cut' || args.transition === 'smooth') {
        cmds.push({
          kind: EditCommandKind.SetTransition,
          stepIndex,
          componentIds: [],
          payload: { transition: args.transition },
          confidence: 0.9,
          rationale: `将第 ${stepIndex ?? '当前'} 步转场改为「${args.transition === 'cut' ? '瞬切' : '平滑过渡'}」（AI 工具调用 update_step）`,
        });
      }
      if (
        args.motionKind === 'orbit' ||
        args.motionKind === 'dolly' ||
        args.motionKind === 'drift' ||
        typeof args.motionDegrees === 'number'
      ) {
        const motionKind =
          args.motionKind === 'orbit' || args.motionKind === 'dolly' || args.motionKind === 'drift'
            ? args.motionKind
            : 'orbit';
        const degrees =
          typeof args.motionDegrees === 'number' && Number.isFinite(args.motionDegrees)
            ? args.motionDegrees
            : motionKind === 'drift'
              ? 16
              : motionKind === 'orbit'
                ? 360
                : 0;
        const zoomRatio =
          typeof args.zoomRatio === 'number' && Number.isFinite(args.zoomRatio)
            ? args.zoomRatio
            : 0.84;
        cmds.push({
          kind: EditCommandKind.SetMotion,
          stepIndex,
          componentIds: [],
          payload: { motionKind, degrees, zoomRatio },
          confidence: 0.9,
          rationale: `将第 ${stepIndex ?? '当前'} 步运镜设为 ${motionKind}（AI 工具调用 update_step）`,
        });
      }
      return cmds;
    }

    default:
      evidence.push(`未识别的工具名 ${call.name}，已忽略`);
      return [];
  }
}

export async function parseEditWithLlm(
  text: string,
  context: ParseContext,
  complete: Complete,
  options: { selectedComponentId?: string | null; modelLabel?: string } = {},
): Promise<ParseResult> {
  const raw = text.trim();
  if (!raw) return { commands: [], recognized: false, evidence: [] };

  const activeIdx = context.activeStepId
    ? (() => {
        const i = context.storyboard.steps.findIndex((s) => s.id === context.activeStepId);
        return i >= 0 ? i + 1 : null;
      })()
    : null;

  const system = [
    '你是三维建筑解说导演编辑助手。请把创作者的自然语言修改要求转换为对分镜的 Structured Tool Calling 函数调用。',
    '硬性规则：',
    '1. 只能使用工具清单中的函数；所有 targetId / componentIds 必须逐字来自当前构件清单，绝对不能编造。',
    '2. 序号均为 1 起；如果用户说「这一步 / 当前镜头」，传入或沿用当前选中步骤序号。',
    '3. 若用户一次提出多个修改（如改旁白并设推近运镜），可以同时调用多个工具或一次调用 update_step 传多字段。',
    '4. 可用工具名：move_step、delete_step、duplicate_step、add_step、update_step、set_effects、replace_target、re_solve_step。若当前网关未注入原生 tool_calls，请直接输出纯 JSON：{"toolCalls":[{"name":"工具名","arguments":{...}}]}，不要附加解释文字。',
  ].join('\n');

  const user = [
    ...(options.modelLabel ? [`当前模型：${options.modelLabel}`] : []),
    `当前选中步骤：${activeIdx !== null ? `第 ${activeIdx} 步` : '无'}`,
    `当前场景选中构件：${options.selectedComponentId ?? '无'}`,
    '',
    '当前分镜列表：',
    summarizeStoryboard(context),
    '',
    '可用构件清单：',
    summarizeComponents(context, options.selectedComponentId),
    '',
    `创作者指令：${raw}`,
  ].join('\n');

  const res = await complete({
    system,
    user,
    jsonMode: false,
    tools: STORYBOARD_EDIT_TOOLS,
    toolChoice: 'auto',
  });

  if (!res.ok) {
    const local = parseEditInstruction(raw, context);
    return {
      ...local,
      evidence: [`大模型编辑不可用（${res.error ?? '未知原因'}），已自动回退至本地规则解析`, ...local.evidence],
    };
  }

  const calls =
    res.toolCalls && res.toolCalls.length > 0
      ? res.toolCalls
      : extractFallbackToolCalls(res.text);

  const validIds = new Set((context.scene?.components ?? []).filter((c) => c.visible).map((c) => c.id));
  const evidence: string[] = [];
  const commands: EditCommand[] = [];

  for (const call of calls) {
    const translated = translateToolCall(call, context, validIds, activeIdx, evidence);
    commands.push(...translated);
  }

  if (commands.length === 0) {
    const local = parseEditInstruction(raw, context);
    return {
      ...local,
      evidence: [
        calls.length === 0
          ? '大模型未返回结构化工具调用，已尝试本地规则解析'
          : '大模型工具调用未通过构件校验，已尝试本地规则解析',
        ...evidence,
        ...local.evidence,
      ],
    };
  }

  return {
    commands,
    recognized: true,
    evidence: [`由 AI Structured Tool Calling 解析出 ${commands.length} 条可执行操作`, ...evidence],
  };
}
