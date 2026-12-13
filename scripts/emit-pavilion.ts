/**
 * 楼阁生成器 CLI —— 把重檐歇山楼阁产出为可交付的文件
 *
 * 运行：
 *   node --experimental-strip-types scripts/emit-pavilion.ts [输出目录]
 *
 * 产出两个文件（与厅堂同规则，规范 §8.1）：
 *   <prefix>.geometry.json    —— 纯几何描述（运行时据此建 THREE 网格）
 *   <prefix>.semantics.json   —— 语义清单（规范 §6.3 格式，供独立校验）
 *
 * **为什么不改 `emit-model.ts` 而是新开一个**：`emit-model.ts` 的产出
 * `demohall.*` 被 `verify-output.ts` / `emit-example.ts` / `walkthrough.ts` /
 * `smoke-generate.ts` / `demo-redirect.ts` 与一批测试**写死了构件数 86**。
 * 把它改成「按参数产出不同形制」会让这一串全部变红，而那串检查是项目的
 * 回归底线。两条产出路径各走各的脚本，互不干扰。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_PAVILION_PARAMS, generatePavilion } from '../src/domain/model/generate-pavilion.ts';
import { serializeSemanticsFile } from '../src/domain/model/semantics-file.ts';

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] ?? join(here, '..', 'public', 'models'));

const model = generatePavilion(DEFAULT_PAVILION_PARAMS, 'pavilion');

mkdirSync(outDir, { recursive: true });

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

console.log('已写出：');
console.log(`  ${geometryPath}`);
console.log(`  ${semanticsPath}`);
console.log(`构件总数：${model.components.length}`);
