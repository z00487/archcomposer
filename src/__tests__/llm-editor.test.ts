/**
 * Structured Tool Calling 导演编辑解析器单元测试（2A）
 */
import { describe, expect, it } from 'vitest';

import { parseEditWithLlm, STORYBOARD_EDIT_TOOLS } from '../domain/language/llm-editor.ts';
import { EditCommandKind, type ParseContext } from '../domain/language/instructions.ts';
import { createStep, createStoryboard } from '../domain/types/storyboard.ts';
import { addStep } from '../domain/storyboard/storyboard.ts';
import { singleTarget, testScene } from './fixtures.ts';
import { IntentKind } from '../domain/types/intent.ts';

function makeCtx(): ParseContext {
  const scene = testScene();
  let sb = createStoryboard('测试');
  sb = addStep(sb, createStep(singleTarget('hall@1/column_c__01', 'column'), '讲柱子'));
  sb = addStep(sb, createStep(singleTarget('hall@1/roof_front', 'roof'), '讲屋顶'));
  return {
    scene,
    storyboard: sb,
    activeStepId: sb.steps[0].id,
    labelOf: (id) => scene.components.find((c) => c.id === id)?.semantics.label ?? id,
  };
}

describe('Structured Tool Calling 导演编辑（llm-editor）', () => {
  it('定义完整的 8 个分镜编辑工具契约', () => {
    const names = STORYBOARD_EDIT_TOOLS.map((t) => t.function.name);
    expect(names).toEqual([
      'move_step',
      'delete_step',
      'duplicate_step',
      'add_step',
      'update_step',
      'retarget_step',
      'update_visibility',
      're_solve_step',
    ]);
  });

  it('将 toolCalls（含 update_step 多字段 + add_step）准确翻译为 EditCommand', async () => {
    const res = await parseEditWithLlm(
      '把第一步时长改成 6 秒并加上推近运镜，再新增一步讲梁',
      makeCtx(),
      async (req) => {
        expect(req.tools).toHaveLength(8);
        return {
          ok: true,
          text: '',
          toolCalls: [
            {
              id: 'call_1',
              name: 'update_step',
              arguments: JSON.stringify({
                stepIndex: 1,
                durationMs: 6000,
                transition: 'cut',
                motionKind: 'dolly',
                zoomRatio: 0.82,
              }),
            },
            {
              id: 'call_2',
              name: 'add_step',
              arguments: JSON.stringify({
                targetId: 'hall@1/beam_c__01',
                title: '横梁承力',
                narration: '大家抬头看这道横梁，它把屋架的重量横向传递到柱头。',
                intentKind: 'EMPHASIZE',
                durationMs: 5000,
                motionKind: 'drift',
                motionDegrees: 14,
              }),
            },
          ],
        };
      },
      { selectedComponentId: 'hall@1/column_c__01', modelLabel: '测试厅堂' },
    );

    expect(res.recognized).toBe(true);
    expect(res.commands.map((c) => c.kind)).toEqual([
      EditCommandKind.SetDuration,
      EditCommandKind.SetTransition,
      EditCommandKind.SetMotion,
      EditCommandKind.AddStep,
    ]);
    expect(res.commands[0].payload?.durationMs).toBe(6000);
    expect(res.commands[2].payload?.motionKind).toBe('dolly');
    expect(res.commands[3].componentIds).toEqual(['hall@1/beam_c__01']);
  });

  it('绝不放行模型编造的 targetId / componentIds，全部非法时自动回退本地规则', async () => {
    const res = await parseEditWithLlm(
      '把第一步删掉',
      makeCtx(),
      async () => ({
        ok: true,
        text: '',
        toolCalls: [
          {
            name: 'retarget_step',
            arguments: JSON.stringify({ stepIndex: 1, targetId: 'hall@1/不存在的构件' }),
          },
        ],
      }),
    );

    expect(res.evidence.some((e) => e.includes('不存在的构件'))).toBe(true);
    // 回退到本地规则后仍能听懂「把第一步删掉」
    expect(res.recognized).toBe(true);
    expect(res.commands[0].kind).toBe(EditCommandKind.DeleteStep);
    expect(res.commands[0].stepIndex).toBe(1);
  });

  it('支持从 JSON 文本降级解析 toolCalls（兼容不返回原生 tool_calls 的网关）', async () => {
    const res = await parseEditWithLlm(
      '复制第2步并改为总体俯瞰',
      makeCtx(),
      async () => ({
        ok: true,
        text: JSON.stringify({
          toolCalls: [
            { name: 'duplicate_step', arguments: { stepIndex: 2 } },
            { name: 'update_step', arguments: { stepIndex: 2, intentKind: IntentKind.ShowOverview } },
          ],
        }),
      }),
    );

    expect(res.recognized).toBe(true);
    expect(res.commands.map((c) => c.kind)).toEqual([
      EditCommandKind.DuplicateStep,
      EditCommandKind.SetIntent,
    ]);
  });

  it('网络不可用时无缝回退到本地规则解析并写明原因', async () => {
    const res = await parseEditWithLlm(
      '不要把柱子隐藏掉',
      makeCtx(),
      async () => ({ ok: false, text: '', error: '模拟超时' }),
    );
    expect(res.recognized).toBe(true);
    expect(res.commands[0].kind).toBe(EditCommandKind.KeepComponents);
    expect(res.evidence[0]).toContain('大模型编辑不可用');
  });
});
