/**
 * 景点级地标建筑生成器 CLI —— 统一产出 5 座东西方宏伟建筑的几何与语义文件
 *
 * 运行：
 *   npm run gen:landmarks
 *   node --experimental-strip-types scripts/emit-landmarks.ts [输出目录]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PALACE_PARAMS, generatePalace } from '../src/domain/model/generate-palace.ts';
import { DEFAULT_ROTUNDA_PARAMS, generateRotunda } from '../src/domain/model/generate-rotunda.ts';
import { DEFAULT_TOWER_PARAMS, generateTower } from '../src/domain/model/generate-tower.ts';
import { DEFAULT_PANTHEON_PARAMS, generatePantheon } from '../src/domain/model/generate-pantheon.ts';
import { DEFAULT_CATHEDRAL_PARAMS, generateCathedral } from '../src/domain/model/generate-cathedral.ts';
import { serializeSemanticsFile } from '../src/domain/model/semantics-file.ts';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, '..', 'public', 'models'));

const models = [
  generatePalace(DEFAULT_PALACE_PARAMS, 'palace'),
  generateRotunda(DEFAULT_ROTUNDA_PARAMS, 'rotunda'),
  generateTower(DEFAULT_TOWER_PARAMS, 'tower'),
  generatePantheon(DEFAULT_PANTHEON_PARAMS, 'pantheon'),
  generateCathedral(DEFAULT_CATHEDRAL_PARAMS, 'cathedral'),
];

mkdirSync(outDir, { recursive: true });

for (const model of models) {
  const geometryPath = join(outDir, `${model.prefix}.geometry.json`);
  const semanticsPath = join(outDir, `${model.prefix}.semantics.json`);
  writeFileSync(
    geometryPath,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        prefix: model.prefix,
        unit: 'm',
        params: model.params,
        bounds: model.bounds,
        components: model.components,
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  writeFileSync(semanticsPath, serializeSemanticsFile(model), 'utf8');
  console.log(`已写出：${model.prefix}（${model.components.length} 个构件）`);
}
