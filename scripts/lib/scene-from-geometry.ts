/**
 * 从 `public/models/<prefix>.geometry.json` 构造领域层 `SceneSummary`（纯 Node，不经过 three）。
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { GeneratedComponent } from '../../src/domain/model/generate-hall.ts';
import type { SceneComponent, SceneSummary } from '../../src/domain/types/index.ts';
import { deriveComponentId, deriveSemantics } from '../../src/domain/naming/naming.ts';
import { REPLACEABLE_KINDS } from '../../src/domain/types/vocabulary.ts';

export interface GeometryFile {
  schemaVersion: number;
  prefix: string;
  bounds: { min: [number, number, number]; max: [number, number, number] };
  components: GeneratedComponent[];
}

export function toSceneSummary(file: GeometryFile, aspect = 16 / 9): SceneSummary {
  const components: SceneComponent[] = file.components.map((c) => {
    const semantics = deriveSemantics(c.nodeName);
    return {
      id: deriveComponentId(file.prefix, c.nodeName),
      semantics,
      aabbMin: [...c.aabb.min] as [number, number, number],
      aabbMax: [...c.aabb.max] as [number, number, number],
      visible: true,
      replaceable: REPLACEABLE_KINDS.has(semantics.kind),
    };
  });
  return {
    components,
    boundsMin: [...file.bounds.min] as [number, number, number],
    boundsMax: [...file.bounds.max] as [number, number, number],
    aspect,
    modelPrefix: file.prefix,
  };
}

export function loadGeometryScene(
  modelPrefix: string,
  aspect = 16 / 9,
): { file: GeometryFile; scene: SceneSummary; modelPath: string } {
  const here = dirname(fileURLToPath(import.meta.url));
  const modelPath = join(here, '..', '..', 'public', 'models', `${modelPrefix}.geometry.json`);
  const file: GeometryFile = JSON.parse(readFileSync(modelPath, 'utf8'));
  return { file, scene: toSceneSummary(file, aspect), modelPath };
}
