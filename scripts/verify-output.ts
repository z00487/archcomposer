/**
 * 交付物自检：核对 public/models 下的产出文件
 *
 * 运行：node --experimental-strip-types scripts/verify-output.ts
 *
 * 检查的是一条**最强的一致性链**（规范 §8.5 第 4 条）：
 *   几何 JSON 里的节点名  →  重新解析出的语义  →  语义文件里写的语义
 * 三者必须两两一致。任何一环不同，说明规范没被忠实执行。
 *
 * ── 2026-12：把楼阁（§8.6）并入本脚本 ─────────────────────────────────
 *
 * 两个形制都跑**同一段**三链核对代码（下面 `checkChain()`），但示例分镜的检查
 * 只对厅堂做——示例分镜讲的是厅堂，它引用的构件 ID 前缀是 `demohall@1`，
 * 拿它去核楼阁必然全错，而那个「错」不说明任何问题。
 *
 * **为什么是「同一段代码」而不是复制一份**：三链核对是规范 §8.5 第 4 条的
 * 可执行形式，若两个形制各有一份实现，就会出现「楼阁那条链的检查被改松了而
 * 厅堂没有」——而这正是最容易发生、也最难发现的偏差。
 */
import { closeSync, openSync, readFileSync, readSync, rmSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { deriveComponentId, deriveSemantics, validateNames } from '../src/domain/naming/naming.ts';
import { BUILTIN_MODELS, DEFAULT_BUILTIN_ID } from '../src/runtime/model/builtin.ts';
import { SHOWCASE_MODELS } from '../src/runtime/model/showcase.ts';
import type { GeometryFile } from '../src/runtime/generated-model.ts';
import { parseStoryboard } from '../src/app/io/io.ts';
import { checkModelCompatibility, validateStoryboard } from '../src/domain/storyboard/storyboard.ts';

const here = dirname(fileURLToPath(import.meta.url));
const dir = resolve(process.argv[2] ?? join(here, '..', 'public', 'models'));

let problems = 0;
const bad = (msg: string) => { problems++; console.log(`  ✗ ${msg}`); };

/** 一个形制的产出名。**厅堂必须在第一个**——示例分镜那一节假定 `models[0]` 是它。 */
const PREFIXES = ['demohall', 'pavilion', 'palace', 'rotunda', 'tower', 'pantheon', 'cathedral'] as const;

interface ChainResult {
  geo: GeometryFile;
  sem: { model: string; unit: string; components: Array<{ node: string; kind: string; part: string; label: string }> };
  componentCount: number;
  /** 本形制**自己**报出的问题数（不含别的形制、也不含示例分镜那一节） */
  problems: number;
}

/**
 * 第 1~4 项：一个形制的三链核对。**与另一个形制完全无关**，因此可以只跑一个。
 *
 * 之所以包成函数而不是在顶层循环体里写：示例分镜那一节需要拿到厅堂的 `geo`
 * 才能算出构件 ID 全集，而它必须用**核对通过之后**的那份数据。返回结构比
 * 「在闭包里留一个 let」更能说明这层先后关系。
 */
function checkChain(prefix: string): ChainResult | null {
  // ★ 每个形制各自记账。**不能只看全局的 `problems`**：那样一个形制出了问题，
  //   另一个形制的「✓ 三链一致」照样会打出来——而那行字正是作者唯一会读的一行，
  //   它错了就等于报告撒谎。（这条是自检反过来抓出来的：故意改坏一个 label 之后，
  //   失败信息出来了，可上面还挂着一行「✓ pavilion：220 个构件，三链一致」。）
  const problemsBefore = problems;
  let geo: GeometryFile;
  let sem: ChainResult['sem'];
  try {
    geo = JSON.parse(readFileSync(join(dir, `${prefix}.geometry.json`), 'utf8')) as GeometryFile;
    sem = JSON.parse(readFileSync(join(dir, `${prefix}.semantics.json`), 'utf8')) as ChainResult['sem'];
  } catch (err) {
    bad(`${prefix} 产出文件读取失败：${(err as Error).message}（请运行 npm run ${
      prefix === 'demohall' ? 'gen:model' : prefix === 'pavilion' ? 'gen:pavilion' : 'gen:landmarks'
    }）`);
    return null;
  }

  // 1. 语义文件的 model 字段与几何文件的产出名一致（规范 §7.4 阻断项）
  if (sem.model !== `${geo.prefix}.geometry.json`) {
    bad(`[${prefix}] 语义文件的 model="${sem.model}" 与几何文件 "${geo.prefix}.geometry.json" 不一致`);
  }

  // 1b. ★ 文件名前缀与文件内容前缀一致。
  //
  // 这条在只有一个形制时不可能失败（文件名是脚本写死的），有了第二个形制就
  // 有了失败空间：`emit-pavilion.ts` 若哪天被改成按参数产出前缀，就可能写出
  // `pavilion.geometry.json` 而里面 prefix 是别的。而运行时的**资产路径**是按
  // 文件名取的（`runtime/model/builtin.ts` 的 `file` 字段），**构件 ID 前缀**
  // 是按内容取的——两者不一致时，界面上载入的模型与分镜里记的前缀会分家。
  if (geo.prefix !== prefix) {
    bad(`[${prefix}] 几何文件自称 prefix="${geo.prefix}"，与文件名不一致`);
  }

  // 2. 数量一致且一一对应
  if (sem.components.length !== geo.components.length) {
    bad(`[${prefix}] 语义条目 ${sem.components.length} ≠ 几何构件 ${geo.components.length}`);
  }
  const byNode = new Map(sem.components.map((c) => [c.node, c]));

  // 3. 逐构件三链核对
  //
  // ★ **按缺陷类别汇总，而不是逐件打印。** 这条不是审美问题：一个 220 构件的模型
  //   若把前缀写错，逐件打印会刷出 220 行「id 应为 …」，而真正的那一行病因
  //   （前缀不一致）被埋在第 3 行。**报错要能被读完**才算报错。
  //   因此每类缺陷最多给一行样例 + 一行计数，具体到哪一件靠第二行样例去追。
  //
  //   这个改法本身就是自检抓出来的：先把 `pavilion.geometry.json` 的 prefix 改成
  //   `notpavilion` 跑一遍，输出刷了 223 行——那时才看见问题。
  const missingNodes: string[] = [];
  const kindBad: string[] = [];
  const partBad: string[] = [];
  const labelBad: string[] = [];
  const idBad: string[] = [];

  for (const c of geo.components) {
    const s = byNode.get(c.nodeName);
    if (!s) { missingNodes.push(c.nodeName); continue; }
    const re = deriveSemantics(c.nodeName);
    if (re.kind !== s.kind) kindBad.push(`${c.nodeName}: 解析为 ${re.kind}，文件写 ${s.kind}`);
    if (re.part !== s.part) partBad.push(`${c.nodeName}: 解析为 "${re.part}"，文件写 "${s.part}"`);
    if (re.label !== s.label) labelBad.push(`${c.nodeName}: 解析为 "${re.label}"，文件写 "${s.label}"`);
    // 几何文件里内嵌的 id 也必须与按名字重算的一致
    const expectId = deriveComponentId(geo.prefix, c.nodeName);
    if (c.id !== expectId) idBad.push(`${c.nodeName}: id="${c.id}"，应为 "${expectId}"`);
  }

  const groups: Array<[string, string[]]> = [
    ['语义文件缺少节点', missingNodes],
    ['kind 不一致', kindBad],
    ['part 不一致', partBad],
    ['label 不一致', labelBad],
    ['内嵌 id 与按名字重算的不一致', idBad],
  ];
  for (const [what, list] of groups) {
    if (list.length === 0) continue;
    bad(`[${prefix}] ${what}：${list.length} 处。例如 ${list[0]}`);
    if (list.length > 1) console.log(`      另有 ${list.length - 1} 处同类问题（${what}）`);
  }

  // 4. 加载报告的阻断与警告
  const report = validateNames(geo.prefix, geo.components.map((c) => c.nodeName));
  if (report.duplicates.length) bad(`[${prefix}] 重复名：${report.duplicates.join(', ')}`);
  if (report.warnings.length) bad(`[${prefix}] 警告 ${report.warnings.length} 条：${report.warnings[0]}`);

  return { geo, sem, componentCount: geo.components.length, problems: problems - problemsBefore };
}

// ── 0. ★ 内置形制清单与产出文件必须对得上 ────────────────────────
//
// **这一条为什么必须在这里**：`runtime/model/builtin.ts` 里的 `file` 是运行时
// fetch 的资产路径，而三链核对读的是**磁盘上的文件名**。两者不一致时，
// 这个脚本会一路通过（它读的是磁盘），而界面会 404（它读的是清单）——
// 一个「全部检查通过但点了没反应」的洞。因此清单的每一项都要拿磁盘核一次。
//
// 清单里的每一项也都必须能在磁盘上找到、且其 prefix 与文件内容一致：
// 只核名字会漏掉「清单写对了、产出脚本写错了」这一半。
console.log('── 内置形制清单 ↔ 产出文件 ──');
{
  const listedPrefixes = new Set(BUILTIN_MODELS.map((m) => m.prefix));
  for (const m of BUILTIN_MODELS) {
    const expected = `models/${m.prefix}.geometry.json`;
    if (m.file !== expected) {
      bad(`内置形制「${m.id}」的 file="${m.file}"，与 prefix 推出的 "${expected}" 不一致`);
    }
    if (m.buttonLabel.trim() === '') bad(`内置形制「${m.id}」没有按钮文字`);
    // 规范 §8.3：程序化生成的形制是**简化示意**，标签必须写清这一点。
    // 标签会进分镜文件、也会出现在答辩屏幕上，不能只剩一个好听的形制名。
    if (!m.formName.includes('简化示意形制')) {
      bad(`内置形制「${m.id}」的 formName="${m.formName}" 未声明「简化示意形制」（§8.3）`);
    }
  }
  if (!listedPrefixes.has(DEFAULT_BUILTIN_ID)) {
    bad(`默认形制「${DEFAULT_BUILTIN_ID}」不在清单里`);
  }
  // 清单里的 prefix 不得重复（重复会让按 prefix 反查形制返回错误的那一个）
  const prefixes = BUILTIN_MODELS.map((m) => m.prefix);
  if (new Set(prefixes).size !== prefixes.length) {
    bad(`内置形制清单里的 prefix 有重复：${prefixes.join(', ')}`);
  }
  console.log(`  ✓ 清单列出 ${BUILTIN_MODELS.length} 个形制（默认 ${DEFAULT_BUILTIN_ID}）`);
}

console.log('── 三链核对（§8.5 第 4 条）──');
const results = new Map<string, ChainResult>();
for (const prefix of PREFIXES) {
  const result = checkChain(prefix);
  if (!result) continue;
  results.set(prefix, result);
  // 这一行**只在真的没事时才说「三链一致，零警告」**。上面那几条 `bad()` 已经把
  // 具体哪一件、哪一个字段写出来了，这里只给结论。
  console.log(
    result.problems === 0
      ? `  ✓ ${prefix}：${result.componentCount} 个构件，三链一致，零警告`
      : `  ✗ ${prefix}：${result.componentCount} 个构件，${result.problems} 处问题（见上）`,
  );
}

// 示例分镜那一节只认厅堂。它不存在时（例如只产出了楼阁）整节跳过，
// 但**不报错**——这一节检查的是「厅堂的示例分镜」，没有厅堂就没有可查的。
const hall = results.get('demohall');

// ── 5. ★ 示例分镜与模型的一致性 ────────────────────────────────
//
// **为什么把这项检查放在这里而不是单元测试里**：`src/__tests__/` 里的测试
// 刻意跑在「无 Node 全局对象」的环境下（tsconfig 的 `types` 只有 vite/client），
// 以此**强制**领域层不依赖 Node。而这项检查天然要读磁盘上的两个文件，
// 属于「交付物自检」的范畴——与这里已有的三链核对是同一类事情。
//
// 检查什么：用户打开程序后第一眼看到的示例分镜，绝不能引用不存在的构件。
// 模型改了而示例忘了重生成，用户的第一印象就是「这个软件坏了」。
//
// ★ 只对**厅堂**做：示例分镜的 `modelRef.prefix` 是 `demohall`，构件 ID 也全是
//   `demohall@1/...`。拿它去核楼阁会全篇报「找不到构件」，而那不是缺陷。
let sampleChecked = false;
if (hall) {
  const geo = hall.geo;
  const exampleFile = join(dir, '..', 'examples', '入口厅堂讲解.storyboard.json');
  try {
    const parsed = parseStoryboard(readFileSync(exampleFile, 'utf8'));
    if (!parsed.ok || !parsed.storyboard) {
      bad(`示例分镜无法解析：${parsed.errors[0] ?? '未知原因'}`);
    } else {
      const ids = new Set(geo.components.map((c) => deriveComponentId(geo.prefix, c.nodeName)));
      const validation = validateStoryboard(parsed.storyboard, ids);
      for (const e of validation.errors) bad(`示例分镜：${e}`);
      for (const w of validation.warnings) bad(`示例分镜警告：${w}`);

      const compatibility = checkModelCompatibility(parsed.storyboard, {
        prefix: geo.prefix,
        componentCount: geo.components.length,
      });
      if (!compatibility.compatible) bad(`示例分镜与模型不兼容：${compatibility.reason}`);

      // 缓存的 semantics 必须与由当前名字解析出的结果一致
      for (const step of parsed.storyboard.steps) {
        const refs = step.target.form === 'single'
          ? [step.target.component]
          : [step.target.from, step.target.to];
        for (const ref of refs) {
          const nodeName = ref.id.slice(ref.id.indexOf('/') + 1);
          const expected = deriveSemantics(nodeName);
          if (ref.semantics.kind !== expected.kind || ref.semantics.part !== expected.part) {
            bad(`示例分镜：${ref.id} 缓存的 semantics 与名字解析结果不一致`);
          }
        }
        if (step.solve === 'solved' && !step.camera) {
          bad(`示例分镜：步骤「${step.title}」标为已求解却没有机位`);
        } else if (step.camera) {
          const finite = [...step.camera.position, ...step.camera.quaternion, step.camera.fovY];
          if (!finite.every((v) => Number.isFinite(v))) {
            bad(`示例分镜：步骤「${step.title}」的机位含非有限值`);
          }
        }
      }
      // ── 6. 示例分镜的**可复现性**：重新生成一遍，除时间戳外应逐字节相同 ──
      //
      // 这条检查的意义：示例分镜里的每一个机位都是求解器算出来的，而不是手编的。
      // 若哪天有人手改了这份 JSON，「重新生成一遍」就会对不上，检查立刻失败——
      // 从而保证「示例 = 当前代码 + 当前模型的真实产出」这个性质不会被悄悄破坏。
      const regenPath = join(dir, '..', 'examples', '__verify_regen.json');
      try {
        execFileSync(
          process.execPath,
          ['--experimental-strip-types', join(here, 'emit-example.ts'), regenPath],
          { cwd: join(here, '..'), stdio: 'pipe' },
        );
        const strip = (t: string) =>
          t.replace(/\r\n/g, '\n').replace(/"updatedAt":\s*"[^"]+"/, '');
        if (strip(readFileSync(regenPath, 'utf8')) !== strip(readFileSync(exampleFile, 'utf8'))) {
          bad('示例分镜与「重新生成一遍」的结果不一致——它可能被手工改过（请运行 npm run gen:example）');
        }
      } finally {
        rmSync(regenPath, { force: true });
      }

      sampleChecked = true;
    }
  } catch (err) {
    bad(`示例分镜读取失败：${(err as Error).message}（请运行 npm run gen:example）`);
  }
}

// ── 汇总 ───────────────────────────────────────────────────────
//
// ★ 清单里的形制若有一个**没被三链核到**，这里要报出来。否则「给清单加了个新形制、
//   但忘了把它加进 `PREFIXES`」的表现是：清单上有它、产出文件也在、检查全绿，
//   而那条链从没被任何人验过。
const unchecked = BUILTIN_MODELS.filter((m) => !results.has(m.prefix)).map((m) => m.id);
if (unchecked.length > 0) {
  bad(`内置形制 ${unchecked.join('、')} 在清单里，但没有被三链核对覆盖（见 PREFIXES）`);
}

// ── 7. 实景 GLB 典藏与本地 Draco 解码器校验 ───────────────────────
const publicDir = join(dir, '..');
for (const model of SHOWCASE_MODELS) {
  const fullPath = join(publicDir, model.file);
  try {
    const stat = statSync(fullPath);
    if (stat.size <= 100 * 1024) {
      bad(`实景模型 ${model.file} 体积异常（${stat.size} bytes）`);
      continue;
    }
    const fd = openSync(fullPath, 'r');
    try {
      const header = Buffer.alloc(12);
      readSync(fd, header, 0, 12, 0);
      const magic = header.readUInt32LE(0);
      const version = header.readUInt32LE(4);
      const totalLength = header.readUInt32LE(8);
      if (magic !== 0x46546c67 || version !== 2 || totalLength !== stat.size) {
        bad(`实景模型 ${model.file} 的 GLB 文件头校验失败（magic=${magic}, version=${version}, totalLength=${totalLength}, size=${stat.size}）`);
      }
    } finally {
      closeSync(fd);
    }
  } catch (err) {
    bad(`实景模型 ${model.file} 读取失败：${(err as Error).message}`);
  }
}
for (const dracoFile of ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js']) {
  const fullPath = join(publicDir, 'draco', dracoFile);
  try {
    const stat = statSync(fullPath);
    if (stat.size <= 1024) bad(`Draco 解码器 ${dracoFile} 体积异常`);
  } catch {
    bad(`缺少本地 Draco 解码器文件 public/draco/${dracoFile}`);
  }
}

console.log(
  problems === 0
    ? `  ✓ 交付物自检通过：${[...results.entries()]
        .map(([prefix, r]) => `${prefix} ${r.componentCount} 个构件`)
        .join(' + ')}，三链一致，零警告${sampleChecked ? '；示例分镜与模型一致' : ''}`
    : `  ✗ 交付物自检失败：${problems} 处问题`,
);
if (problems > 0) process.exitCode = 1;
