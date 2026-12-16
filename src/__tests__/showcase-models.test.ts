import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SHOWCASE_ID,
  SHOWCASE_MODELS,
  showcaseById,
  showcaseByPrefix,
} from '../runtime/model/showcase.ts';
import { applyExternalSemantics, applyShowcaseSemantics } from '../runtime/model/semantic-mapper.ts';
import { registerModel, toSceneSummary } from '../runtime/model/registry.ts';
import { deriveComponentId, validateNames } from '../domain/naming/naming.ts';
import { evaluatePredicates, measureVisibleFraction } from '../domain/intent/predicates.ts';
import { SamplingSolver } from '../domain/solver/solver.ts';
import { normalizeDraft } from '../domain/generator/llm-generator.ts';
import { parseEditInstruction } from '../domain/language/instructions.ts';
import { IntentKind, defaultPredicatesFor, predicate } from '../domain/types/intent.ts';
import { createStoryboard } from '../domain/types/storyboard.ts';
import { box, poseLookingNorth, relationTarget, singleTarget } from './fixtures.ts';
import type { SceneSummary } from '../domain/types/solver.ts';

function fakeMesh(name: string, size: [number, number, number], pos: [number, number, number], matName = ''): THREE.Mesh {
  const geom = new THREE.BoxGeometry(size[0], size[1], size[2]);
  const mat = new THREE.MeshStandardMaterial();
  mat.name = matName;
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  mesh.position.set(pos[0], pos[1], pos[2]);
  return mesh;
}

describe('世界实景建筑典藏清单（GLB Showcase）', () => {
  it('默认实景模型在清单中，且 id 与 prefix 唯一合法', () => {
    expect(SHOWCASE_MODELS.some((m) => m.id === DEFAULT_SHOWCASE_ID)).toBe(true);
    const ids = SHOWCASE_MODELS.map((m) => m.id);
    const prefixes = SHOWCASE_MODELS.map((m) => m.prefix);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(prefixes).size).toBe(prefixes.length);

    for (const m of SHOWCASE_MODELS) {
      expect(m.file).toBe(`showcase/${m.id}.glb`);
      expect(m.title.trim().length).toBeGreaterThan(0);
      expect(m.badge.trim().length).toBeGreaterThan(0);
      expect(m.blurb.trim().length).toBeGreaterThan(10);
      expect(m.credit.trim().length).toBeGreaterThan(4);
      expect(m.targetMaxDimension).toBeGreaterThanOrEqual(10);
      expect(m.prefix).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(deriveComponentId(m.prefix, 'column_c__01')).toBe(`${m.prefix}@1/column_c__01`);
      expect(showcaseById(m.id)).toEqual(m);
      expect(showcaseByPrefix(m.prefix)).toEqual(m);
    }
    expect(showcaseById('non-existent')).toBeNull();
    expect(showcaseByPrefix('non-existent')).toBeNull();
  });

  it('实景语义映射消除 unknown 与命名告警，并注入可读中文展示名', () => {
    const group = new THREE.Group();
    group.add(
      fakeMesh('spire', [1.2, 8, 1.2], [0, 8, 0]),
      fakeMesh('glass', [3, 3, 1.5], [0, 3, 2]),
      fakeMesh('stone', [12, 7, 14], [0, 3.5, 0]),
      fakeMesh('roofs', [8, 3, 10], [0, 6, 0]),
    );

    applyShowcaseSemantics(group, 'notre-dame');
    const reg = registerModel(group, 'showcase_notre_dame', '巴黎圣母院');
    expect(reg.nameReport.warnings).toEqual([]);
    expect(reg.nameReport.duplicates).toEqual([]);
    expect(reg.components.every((c) => c.semantics.kind !== 'unknown')).toBe(true);
    expect(reg.components.map((c) => c.displayName)).toContain('彩色玫瑰花窗与高窗');

    const mosqueGroup = new THREE.Group();
    mosqueGroup.add(
      fakeMesh('Devonaboy_Jome_Masjidi', [4, 2, 4], [0, 5, 0], 'M_roof_cobalt'),
      fakeMesh('Devonaboy_Jome_Masjidi', [3, 3, 1], [0, 2, 4], 'M_door'),
      fakeMesh('Devonaboy_Jome_Masjidi', [10, 0.3, 10], [0, 0, 0], 'M_paving'),
    );
    applyShowcaseSemantics(mosqueGroup, 'devonaboy-mosque');
    const mReg = registerModel(mosqueGroup, 'showcase_devonaboy_mosque', '德沃纳博伊宣礼寺');
    expect(mReg.nameReport.warnings).toEqual([]);
    expect(mReg.nameReport.duplicates).toEqual([]);
  });

  it('外部模型的英文/重复网格名自动归类为标准词表并去重', () => {
    const ext = new THREE.Group();
    ext.add(
      fakeMesh('Gothic_Rose_Window.001', [2, 2, 0.5], [0, 4, 2]),
      fakeMesh('Main_Dome', [5, 3, 5], [0, 7, 0]),
      fakeMesh('Main_Dome', [5, 3, 5], [2, 7, 0]),
    );
    applyExternalSemantics(ext);
    const names = ext.children.map((c) => c.name);
    const report = validateNames('ext', names);
    expect(report.warnings).toEqual([]);
    expect(report.duplicates).toEqual([]);
  });
});

describe('实景与大模型求解稳定性增强', () => {
  it('大型外墙壳体包围内部构件中心时，不应把内部构件误判为全遮挡，且部分擦边不跌零分', () => {
    const shell = box('nd@1/gable_e__01', 'gable', [0, 3.5, 0], [12, 8, 12]);
    const windowTarget = box('nd@1/window_c_front__01', 'window', [0, 3.5, 0], [3, 3, 2]);
    const scene: SceneSummary = {
      components: [shell, windowTarget],
      boundsMin: [-6, -0.5, -6],
      boundsMax: [6, 7.5, 6],
      aspect: 1.6,
      modelPrefix: 'nd',
    };
    const pose = poseLookingNorth(12, 4);
    const vis = measureVisibleFraction(windowTarget, pose, scene);
    expect(vis).toBe(1);

    const solver = new SamplingSolver();
    const res = solver.solve({
      target: singleTarget('nd@1/window_c_front__01'),
      intent: {
        id: 'i_test',
        kind: IntentKind.Emphasize,
        predicates: defaultPredicatesFor(IntentKind.Emphasize),
        provenance: { source: 'manual', confidence: 1, rationale: 'test', confirmedByUser: true },
      },
      scene,
    });
    expect(res.ok).toBe(true);

    // 8/9 可见时连续分保持高位、不因 == 1 阶跃判为失败
    const partialTarget = box('p@1/t', 'column', [0, 1, 0], [2, 2, 2]);
    const cornerPost = box('p@1/b', 'beam', [1, 1.9, 3], [0.4, 0.4, 0.4]);
    const partialScene: SceneSummary = {
      components: [partialTarget, cornerPost],
      boundsMin: [-4, 0, -4],
      boundsMax: [4, 4, 4],
      aspect: 1.6,
      modelPrefix: 'p',
    };
    const evals = evaluatePredicates({
      intent: {
        id: 'i_partial',
        kind: IntentKind.Emphasize,
        predicates: defaultPredicatesFor(IntentKind.Emphasize),
        provenance: { source: 'manual', confidence: 1, rationale: 'test', confirmedByUser: true },
      },
      target: singleTarget('p@1/t'),
      pose: poseLookingNorth(6, 1),
      effects: { highlight: [], transparent: [], hidden: [] },
      scene: partialScene,
    });
    const unoccludedEval = evals.find((e) => e.predicate.measure === 'unoccluded')!;
    expect(unoccludedEval.score).toBeGreaterThan(0.75);
    expect(unoccludedEval.satisfied).toBe(true);
  });

  it('缺少 partnerId 的单目标 REVEAL_RELATION 自动降级为 KEEP_CONTEXT', () => {
    const draft = normalizeDraft(
      {
        title: '测试分镜',
        steps: [
          {
            title: '主塔关系',
            narration: '观察尖塔与周边结构。',
            targetId: 'nd@1/finial__01',
            intentKind: 'REVEAL_RELATION',
            durationMs: 4000,
          },
        ],
      },
      {
        goal: '看尖塔',
        audience: '游客',
        targetDurationMs: 60000,
        modelPrefix: 'nd',
        components: [{ id: 'nd@1/finial__01', kind: 'finial', part: '', label: '中央哥特尖塔' }],
      },
      'llm:DeepSeek',
    );
    expect(draft.steps.length).toBe(1);
    expect(draft.steps[0].intentKind).toBe('KEEP_CONTEXT');
    expect(draft.warnings.length).toBeGreaterThan(0);
  });

  it('导演指令支持世界建筑地标词与特写/透视意图词', () => {
    const group = new THREE.Group();
    group.add(
      fakeMesh('spire', [1, 6, 1], [0, 6, 0]),
      fakeMesh('glass', [3, 3, 1], [0, 3, 2]),
    );
    applyShowcaseSemantics(group, 'notre-dame');
    const reg = registerModel(group, 'showcase_notre_dame', '巴黎圣母院');
    const summary = toSceneSummary(reg, 1.6);

    const parsed1 = parseEditInstruction('把第1步的玫瑰窗设为特写并透视内部', {
      scene: summary,
      storyboard: createStoryboard('巴黎圣母院'),
      activeStepId: null,
      labelOf: (id) => reg.byId.get(id)?.displayName ?? id,
    });
    expect(parsed1.recognized).toBe(true);
    expect(parsed1.commands[0].payload?.intentKind).toBe('REDUCE_OCCLUSION');
    expect(parsed1.commands[0].componentIds.some((id) => id.includes('window'))).toBe(true);
  });

  it('同心/上下叠合的大构件关系目标（如花窗与石砌立面）采样与求解不再钻进模型内部', () => {
    const stone = box('nd@1/gable_e__01', 'gable', [0, 3.5, 0], [12, 7, 16]);
    const glass = box('nd@1/window_c_front__01', 'window', [0, 2.5, 0.2], [9, 3.5, 13]);
    const scene: SceneSummary = {
      components: [stone, glass],
      boundsMin: [-6, -0.5, -8],
      boundsMax: [6, 7.5, 8],
      aspect: 1.6,
      modelPrefix: 'nd',
    };
    const solver = new SamplingSolver();
    const res = solver.solve({
      target: relationTarget('nd@1/window_c_front__01', 'nd@1/gable_e__01'),
      intent: {
        id: 'i_rel',
        kind: IntentKind.RevealRelation,
        predicates: [
          predicate.coVisible(['nd@1/window_c_front__01', 'nd@1/gable_e__01']),
          predicate.screenDistanceIn([0.02, 1.1], ['nd@1/window_c_front__01', 'nd@1/gable_e__01']),
          predicate.unoccluded(['nd@1/window_c_front__01', 'nd@1/gable_e__01']),
        ],
        provenance: { source: 'language', confidence: 0.7, rationale: 'test', confirmedByUser: false },
      },
      scene,
    });
    expect(res.ok).toBe(true);
    expect(res.camera).not.toBeNull();
  });

  it('已移除天坛与故宫建筑群，替换为新天鹅堡与圣保罗大教堂华丽单体且语义映射零告警', () => {
    expect(showcaseById('temple-of-heaven')).toBeNull();
    expect(showcaseById('forbidden-city')).toBeNull();
    expect(showcaseById('neuschwanstein')?.title).toContain('新天鹅堡');
    expect(showcaseById('st-pauls')?.title).toContain('圣保罗大教堂');

    const castleGroup = new THREE.Group();
    castleGroup.add(
      fakeMesh('palas', [8, 12, 10], [0, 6, 0]),
      fakeMesh('square_tower', [3, 14, 3], [5, 7, 2]),
      fakeMesh('gatehouse', [5, 6, 4], [-6, 3, 0]),
      fakeMesh('gilding', [2, 2, 2], [0, 13, 0]),
      fakeMesh('rock', [16, 4, 14], [0, 2, 0]),
    );
    applyShowcaseSemantics(castleGroup, 'neuschwanstein');
    const cReg = registerModel(castleGroup, 'showcase_neuschwanstein', '德国新天鹅堡');
    expect(cReg.nameReport.warnings).toEqual([]);
    expect(cReg.nameReport.duplicates).toEqual([]);
    expect(cReg.components.every((c) => c.semantics.kind !== 'unknown')).toBe(true);
    expect(cReg.components.map((c) => c.displayName)).toContain('新天鹅堡主宫殿（Palas）与高耸尖塔');

    const cathedralGroup = new THREE.Group();
    cathedralGroup.add(
      fakeMesh('dome', [6, 10, 6], [0, 12, 0]),
      fakeMesh('west_front', [8, 9, 4], [0, 4.5, 6]),
      fakeMesh('porches', [4, 6, 4], [5, 3, 0]),
      fakeMesh('roofs', [10, 3, 12], [0, 7, 0]),
      fakeMesh('body', [12, 7, 16], [0, 3.5, 0]),
    );
    applyShowcaseSemantics(cathedralGroup, 'st-pauls');
    const sReg = registerModel(cathedralGroup, 'showcase_st_pauls', '伦敦圣保罗大教堂');
    expect(sReg.nameReport.warnings).toEqual([]);
    expect(sReg.nameReport.duplicates).toEqual([]);
    expect(sReg.components.every((c) => c.semantics.kind !== 'unknown')).toBe(true);
    expect(sReg.components.map((c) => c.displayName)).toContain('巴洛克三层巨型穹顶与鎏金十字宝顶');
  });
});
