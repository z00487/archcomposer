# ArchComposer

> 面向**讲解创作者**的建筑三维可视化解说编创工具。
> 核心主张：**视觉意图（Visual Intent）与视觉实现（Visual Realization）分离**——
> 创作者表达「我想强调什么」，系统负责「怎么拍」；换了讲解对象之后，
> 意图原样保留，构图自动重新求解。

计算机图形学课程项目 · 小组「勇闯天涯」（周昱醒 / 周佳俊 / 曾子睿）· 指导老师 周杰辉

---

## 快速开始

**前置条件**：Node.js ≥ 22.12（Vite 8 与 Vitest 5 的要求；实测 v22.23.5 可跑）。

```bash
cd archcomposer
npm install          # 或 npm ci（package-lock.json 已提交，装得更快更确定）
npm run dev          # 启动开发服务器，打开 http://localhost:5173
```

首次 `npm install` 会下载 three 与 vite，**耗时几分钟**；装完之后 `npm run dev`
启动约 3 秒。终端会打印 `VITE v8.3.4 ready in …ms` 与 `➜ Local: http://localhost:5173/`，
以及一行 LLM 代理的状态（见下）。

想验证**构建产物**而不是开发服务器：

```bash
npm run build        # 类型检查 + 生产构建，输出到 dist/
npm run preview      # 用静态服务器托管 dist/，打开 http://localhost:4173
```

> ⚠️ **不要用 `file://` 双击 `dist/index.html`。** 模型（`models/demohall.geometry.json`）
> 与示例分镜是用 `fetch()` 载入的，`file://` 协议下 fetch 会被 CORS 策略拦掉，页面会是空白。
> 必须经由一个静态服务器——`npm run dev`、`npm run preview`，或任意一个 http 服务器都行。

### 大语言模型（可选）

生成端默认就能用：**没有配置任何 API key 时走离线知识表**，功能完整、结果确定。
想接真实大模型，可以通过环境变量传给 `npm run dev`，也可以直接写入仓库根目录的 `.env.local`（已加入 `.gitignore`，支持热加载，无需每次重启服务）：

```bash
# 方式一：环境变量
$env:LLM_API_KEY="sk-..."
$env:LLM_UPSTREAM="https://api.chat.csu.edu.cn/v1/chat/completions"
$env:LLM_MODEL="DeepSeek"
npm run dev

# 方式二：写入 .env.local（推荐）
# LLM_API_KEY=sk-...
# LLM_UPSTREAM=https://api.chat.csu.edu.cn/v1/chat/completions
# LLM_MODEL=DeepSeek
```

启动横幅会相应地打印：

```
➜  LLM 代理：/api/llm → 已配置 API key（服务端环境变量 / .env.local）
➜  LLM 代理：/api/llm → 未配置 API key，前端将回退到离线生成（设置 LLM_API_KEY 可启用大模型）
```

**key 不进浏览器。** 前端只发同源的 `/api/llm` 请求，由 dev / preview server 的中间件
（`scripts/llm-proxy.mjs`）读取环境变量或 `.env.local` 里的 key 转发给上游厂商。因此 key 不出现在
前端代码、本地存储或 DevTools 的网络面板里，也不受 CORS 限制；探活 `/api/llm` 后前端还会自动同步代理侧的默认模型名（当模型输入仍为默认值时）。

（`DEEPSEEK_API_KEY` 也可以，是兼容别名；两个都设了时 `LLM_API_KEY` 优先。）

代理也可独立起进程（供静态托管使用；`npm run dev` 与 `npm run preview` 已内置挂载）：

```bash
npm run llm:proxy    # 默认 http://127.0.0.1:8787/api/llm，端口由 LLM_PROXY_PORT 指定
```

**它不绑定 DeepSeek。** 代理说的是 OpenAI 兼容的 Chat Completions 协议，DeepSeek
只是默认值。换厂商**改一个环境变量或 `.env.local`** 就行，代码一行不用动：

```bash
LLM_UPSTREAM=https://api.moonshot.cn/v1/chat/completions LLM_API_KEY=sk-... LLM_MODEL=kimi-k3.1-pro npm run dev
```

| 厂商               | `LLM_UPSTREAM`                                                       | 常用模型名                                |
| ---------------- | -------------------------------------------------------------------- | ------------------------------------ |
| 中南大学大模型平台（CSU）   | `https://api.chat.csu.edu.cn/v1/chat/completions`                    | `DeepSeek` / `Qwen` / `GLM`          |
| DeepSeek（官方）     | `https://api.deepseek.com/v1/chat/completions`                       | `deepseek-flash` / `deepseek-v4-pro` |
| 月之暗面 Kimi        | `https://api.moonshot.cn/v1/chat/completions`                        | `kimi-k3.1-pro` / `kimi-k3`          |
| 智谱 GLM           | `https://open.bigmodel.cn/api/paas/v4/chat/completions`              | `glm-5.3` / `glm-5.2`                |
| 阿里云百炼 · 千问       | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen4-max` / `qwen3.7-plus`         |

表里没列出的厂商不等于不支持：任何提供 `POST /chat/completions`、响应里带
`choices[0].message.content` 的服务都能接，填进 `LLM_UPSTREAM` 即可。

⚠️ **模型名和上游地址是两件事，必须对得上。** 模型名只是请求体里的一个字符串，
由代理原样转发；决定请求打到哪家的是 `LLM_UPSTREAM`。只改了模型名没改上游，
请求会带着别家的模型名打到 DeepSeek，拿到的是「模型不存在」——**这不是降级**，
它是一次成功的 HTTP 请求，只是上游不认这个名字。

界面「编创台」底部的 **AI 生成引擎配置（可选）** 面板支持：代理地址、预设切换（含中南大学 CSU 预设）、自由模型名输入与探活按钮。模型名一栏为**自由输入框 + 预设提示**，不是只能选的枚举——预设表会随厂商改版过期，自由输入不会。探活之后状态行会显示
**当前上游是谁**，模型名与上游错配时两行字摆在一起就能看出来。

温度会被夹到 `[0, 1.5]`；坏 JSON 静默退回默认值；
**代码里不存在任何硬编码凭据**（有断言 `normalizeLlmSettings({}).apiKey === ''`）。

### 首屏与场景库：三类模型来源

右侧工作区共四个页签：**编创台 / 分镜 / 构件 / 场景库**。首屏默认加载 **微缩东京街区木构角楼（`littlest-tokyo.glb`）** 实景模型，也可在 **场景库** 页签随时切换以下三类建筑来源：

1. **8 座世界实景建筑 `.glb`（`public/showcase/` + 本地 Draco 解码器 `public/draco/`）**
   包含：`德沃纳博伊宣礼寺`、`微缩东京街区木构角楼`（默认首屏）、`德国新天鹅堡`、`伦敦圣保罗大教堂`、`巴黎圣母院主座教堂`、`巴塞罗那圣家堂`、`罗马斗兽场`、`阿格拉泰姬陵`。加载后自动经过 `src/runtime/model/semantic-mapper.ts`（`applyShowcaseSemantics`）映射为符合命名规范的节点 ID 与中文建筑标签，全量无命名告警。
2. **7 个程序化内置形制（`BUILTIN_MODELS`，`public/models/*.json`）**

| 形制             | 构件  | 说明                                                               |
| -------------- | --- | ---------------------------------------------------------------- |
| 重檐庑殿大殿（太和殿式）   | 145 | 东方宫殿地标：三层汉白玉浮雕须弥座、排水螭首、丹陛御路、朱红大漆廊柱、和玺彩画额枋与黄琉璃重檐庑殿顶                       |
| 三重檐攒尖圆殿（祈年殿式）  | 83  | 东方祭坛地标：三层浮雕圆坛与完整三环汉白玉栏杆、四向御路踏道、朱漆柱廊与和玺彩画箍梁、深蓝琉璃径向瓦垄三重攒尖顶                           |
| 多层飞檐名楼（黄鹤楼式）   | 91  | 东方名楼地标：高台城座、三层八角递进挑台平座、环楼汉白玉栏杆与反宇飞檐塔刹                            |
| 古典穹顶神殿（万神殿式）   | 32  | 西方古典地标：八柱科林斯柱廊、三角山花与青铜大门、巨型鼓座、阶梯半球穹顶及顶部天窗                        |
| 双塔玫瑰窗主座教堂（哥特式） | 38  | 西方哥特地标：对称双钟楼、三重尖券拱门、彩绘玫瑰花窗、外侧飞扶壁与交叉尖塔                            |
| 简化厅堂（悬山）       | 86  | 基础教学形制：单檐悬山顶、10 个构件类型，适合讲「斗拱—梁—檩—椽」传力顺序                          |
| 重檐歇山楼阁         | 220 | 基础教学形制：两层屋檐、18 个构件类型，带举折与翼角起翘                                    |

3. **BuildingNet 本地数据集与外部 GLB/GLTF/OBJ 导入**
   dev / preview 服务器挂载 `scripts/buildingnet-server.mjs` 提供 `/api/buildingnet` 接口，直接浏览并加载本地 BuildingNet 数据集（支持 OBJ/MTL 贴图修复）；外部拖入或上传的 `.glb` / `.gltf` 模型会经过 `applyExternalSemantics` 容错语义归类，尽最大可能将英文网格名转换为可参与分镜编排的构件。

两处如实说明，写在界面上也写在这里：

- 上述 7 个程序化形制仍严格标注为**「简化示意形制」**——它们是按规范程序化生成的示意几何，
  尺寸取自常见量级，**不是对任何一处真实古建的测绘成果**；
- 切换模型会重新载入场景。若当前分镜引用的是另一个模型的构件，系统会提示
  「当前分镜与模型不匹配」——分镜是按构件 ID 记的，换了模型那些 ID 就不存在了。
  已经存过档的分镜仍然可以随时打开（切回对应模型即可）。

载入实景 GLB 或外部模型之后，内置示意形制卡片不再保持误亮，当前生效来源会在「场景库」对应分区如实高亮。

---

## 路径 A：从一句话生成一套分镜

这是本项目「生成端」的入口。在 **创作** 页签的生成区：

1. 在目标框里写一句话，例如「给第一次参观的游客做一个 3 分钟讲解，重点介绍整体结构、屋顶和斗拱」（「观众」与「时长」有单独的输入框，时长默认 3 分钟）；
2. 点「生成讲解草稿」——出一份**草稿**，不是直接写进分镜；
3. 看草稿：标题、来源（`离线知识表` 或 `llm:deepseek-flash`）、每一步的目标与意图、时长、运镜，以及底部的 notes 与 warnings；
4. 点「采纳这 N 步」——**追加**到分镜末尾（不会覆盖你已有的步骤）；
5. 切到 **分镜** 页签，看到 `3 步 · 已求解 3 · 待重算 0 · 失败 0`；
   底部的播放条一直在（不属于任何页签），点「▶ 播放」听一遍，旁白与时钟会跟着走。

勾上「用大模型」会走真实模型。**它失败时的行为是设计过的，不是兜底了事**：

| 情形            | 行为                                                               |
| ------------- | ---------------------------------------------------------------- |
| 网络失败 / 没配 key | **回退到离线知识表**，并在 notes 里说明原因（实测文本含「大语言模型不可用」）。宁可给次优但可用的结果，也不给空白面板 |
| 模型返回了编造的构件 ID | 那一步被**丢弃**并计数，notes 里如实写明是哪个不存在的构件                               |
| 模型**全部**编造    | **不回退**，显式报「无可用结果」。这和上一条性质不同：那是「没答上来」，这是「答非所问」，后者需要你知道           |
| 模型名留空         | 退回 `deepseek-flash`（代理侧默认值，见 `LLM_MODEL`）                        |

有一条硬约束：**幽灵步骤绝不进分镜**。一条指向不存在构件的步骤会以 `solve: 'failed'`
的形式留在分镜里，你看到的是一个红点而不知道原因——不如根本不让它进来，然后明确告诉你跳过了几条。

### 用一句话改：自然语言编辑指令

生成之后（或任何时候），在创作页签的「用一句话改」里写：

```
把斗拱放到第二步介绍 / 不要隐藏柱子 / 这一步环绕一周
```

点「解析这条指令」先出**预览**：每条识别出的指令列出类型、置信度百分比，以及**为什么这么判定**。
实测「这一步环绕一周」解析为「设置运镜 / 置信度 86%」。没能解析的片段会单独列出来，
不会被悄悄丢掉。确认无误再点「执行这 N 条」，结果逐条回报（如「✓ 第 3 步已设置环绕 360°」）。

支持 12 种指令：调整位置 / 删除步骤 / 复制步骤 / 设置视觉意图 / 改写旁白 / 调整时长 /
设置运镜 / 隐藏构件 / 保留构件 / 高亮构件 / 换目标构件 / 重算机位。

几个容易被做错的地方，都有针对性测试：**否定语气**（「不要把柱子隐藏掉」执行后该步
`effects.hidden` 长度为 0）、**目标是构件而非文字**（「把屋顶放到第一步」落到的是屋顶的
**构件 ID**，不是把标题文字改掉）、**越界删除不执行也不崩**、**一次说三件事时部分失败不影响其余**。

### 用一句话说问题：反馈驱动的局部调整

在「反馈」框里写你看到的问题，例如「这个视角看不清屋顶」。系统归因到 **观察视点**
层面，给出一条可执行建议；点「按这个调一下」，即按原意图重新求解该步骤的机位。
「柱子应该一直保留」则归因到 **效果** 层面。

**内容类反馈会被明确拒绝。** 输入「这一段讲得太复杂了」时归因结果是 `content`，
建议列表为空，旁白一字不改：

> 这类问题系统不替你改：讲什么由你决定，没有可以自动执行的动作。建议直接改那一步的旁白。

这是刻意划的边界。工具能算「这个机位被柱子挡住了」，算不了「这一段讲得好不好」。
把不能算的东西假装能算，是这类工具最容易走偏的地方。

---

## 路径 B：手工从零搭一套分镜

不生成也行。左侧构件列表选一个构件，右侧分镜面板跟上这五步：

1. 左侧构件列表选一个构件（例如「东侧柱」）；
2. 点「＋ 用选中构件新建步骤」；
3. 在步骤行里用下拉框选一个意图类型（或先录一段示范，让系统推断）；
4. 点「▷ 按意图求解机位」——得到机位，保真度与逐条约束的满足度会显示出来；
5. 点「⇄ 换目标并重解」——**换成同类构件的另一个，意图一个字段都没变，机位自动重解**。

第 5 步就是本项目的核心。想看得更清楚：记下第 4 步解出来的机位，
执行第 5 步后对比——相机换了位置，但「怎么讲」这件事（意图）原封不动。

### 360° 环绕运镜

步骤行上还有一个运镜下拉框，预设「全景环绕一周 · 360°」「环绕半周 · 180°」
「向右环绕 90°」「反向环绕半周 · -180°」。也可以用路径 A 里那句话设置。

运镜只描述**相对起始机位做什么运动**，不描述绝对轨迹——`camera` 仍然是这一步的锚点
（也就是重定向时被重解的那个量），运镜只是在锚点上叠加的相对运动。因此**重定向与运镜
不冲突**：换了目标之后 `camera` 重解，环绕仍然是「绕新目标转一圈」。

还有一条不变量：**设运镜之后 `solve` 仍然是 `solved`**，不会被标成 `stale`。
运镜不改变机位，也就不该让已求出的机位作废。走查里专门核对了这一点。

### 这五步是被机器验证过的

路径 B 的**语义**已被 `npm run walkthrough` 在真实 86 构件模型上自动走查过
（见「验证链」第 ⑦ 步），所以第 1~5 步一定会得出正确结果。

它**不能**替代浏览器里的人工走查：DOM 事件绑定、store 订阅的渲染时机、WebGL 上下文创建
都测不到。走查覆盖不到的是**界面本身**——按钮有没有接上、面板有没有刷新。
那部分已经由一次真实浏览器走查补上了（见「验证链」里的「浏览器内人工走查」）。

---

## 全部命令

| 命令                                                   | 作用                                               |
| ---------------------------------------------------- | ------------------------------------------------ |
| `npm run dev`                                        | 开发服务器（默认 http://localhost:5173），含 `/api/llm` 与 `/api/buildingnet` 代理 |
| `npm run build`                                      | 类型检查 + 生产构建（输出到 `dist/`）                         |
| `npm run preview`                                    | 静态服务器托管 `dist/`（默认 http://localhost:4173），同步挂载代理中间件 |
| `npm run verify`                                     | **一条命令跑完全部校验**（见下）                               |
| `npm run test` / `test:watch`                        | 单元测试                                             |
| `npm run llm:proxy`                                  | 单独起 LLM 代理进程（默认端口 8787）                          |
| `npm run gen:model` / `gen:pavilion` / `gen:landmarks` | 重新生成厅堂 / 楼阁 / 五座东西方地标模型资产（确定性）              |
| `npm run gen:example`                                | 重新生成内置示例分镜                                       |
| `npm run gen:promos`                                 | 为前两座精细实景典藏（德沃纳博伊宣礼寺、微缩东京）生成配套宣传片分镜（确定性） |
| `npm run demo:redirect`                              | **端到端演示**：在真实 86 构件模型上跑六组重定向，打印 A（意图重解）与 B1（参数复制）保真度表格 |
| `npm run eval:redirect`                              | **E1 基线对照实验**：全量自动枚举可替换构件 × 4 类意图，对比 A / B1 / B2 并输出 JSON/MD 报告 |
| `npm run test:buildingnet`                           | **BuildingNet 数据集基准**：在 7 个本地建筑模型上批量测试导入与求解     |
| `npm run walkthrough`                                | **文档走查**：把路径 B 的五步在真实模型上跑一遍并断言（防止 README 悄悄过期）   |
| `npm run smoke:generate`                             | 生成器自检：知识表完整性、离线生成、确定性、LLM 输出的校验与两条降级路径、提示词       |
| `npm run check` / `check:layering` / `verify:output` | 单独跑验证链里的某一步（调试时用）                                |
| `npm run smoke:naming` / `smoke:model` / `smoke:pavilion` | 命名规范 / 厅堂生成器 / 楼阁生成器的冒烟断言                    |

**注意 `npm run verify` 包含全量生成与测试**：完整验证链内含 **7 个程序化形制**的再生成与 506 项测试。
只想快速确认代码没坏时，`npm run check`（类型，约 10 秒）或 `npm run test` 就够。

---

## 验证链

`npm run verify` 依次执行以下八个阶段，任一阶段失败即中止：

| 步骤      | 命令                             | 检查什么                                              |
| ------- | ------------------------------ | ------------------------------------------------- |
| ① 类型    | `tsc --noEmit`                 | 类型正确性；`erasableSyntaxOnly` 禁用 `enum`；无未使用变量       |
| ② 分层    | `check-layering.ts`            | **41 个领域层文件零越界引用**（L3 不许碰 three，也不许反向依赖上层）        |
| ③ 生成    | `gen:model` + `gen:pavilion` + `gen:landmarks` | 重新生成 **7 个程序化形制** 模型（确定性生成）              |
| ④ 交付物   | `verify-output.ts`             | 内置形制清单 ↔ 磁盘文件；7 个形制 **三链一致**（命名链 / 几何链 / 语义链）、零警告；示例分镜与模型一致且可复现 |
| ⑤ 冒烟    | `smoke:naming` + `smoke:model` + `smoke:pavilion` | 37 + 38 + 77 项手写断言                                |
| ⑥ 生成器自检 | `smoke:generate`               | 知识表、离线生成、确定性、LLM 输出校验、降级路径、提示词                   |
| ⑦ 文档走查  | `walkthrough`                  | 路径 B 的五步在真实模型上跑通（含「意图逐字段未变」的断言）                   |
| ⑧ 测试    | `vitest run`                   | **506 项单元测试**（22 个文件，Vitest 实际报告值）                  |

当前状态：**全绿通过**。`npm run build` 生产构建约 900 ms，主包 `1,017.74 kB`（`284.18 kB gzip`），随附本地 Draco WASM/JS 解码资产。

### 测试分布

| 文件                         | 项数  | 覆盖                                          |
| -------------------------- | --- | ------------------------------------------- |
| `motion.test.ts`           | 25  | 运镜（orbit / dolly / drift / crane）与播放控制权锁   |
| `predicates.test.ts`       | 22  | 谓词求值                                        |
| `pavilion-naming.test.ts`  | 38  | 楼阁词表与命名规则                                   |
| `language.test.ts`         | 45  | 指令解析、小数时长、方位限定（A-2/A-4）与反馈归因               |
| `builtin-models.test.ts`   | 18  | 内置形制清单（L2）、资产路径、按钮种数与装配顺序                   |
| `storyboard.test.ts`       | 29  | 分镜完整性与不变量                                   |
| `analyze.test.ts`          | 24  | 示范意图推断                                      |
| `io.test.ts`               | 23  | 存取往返、运镜字段兼容（含 crane）、畸形目标与高版本拒读（A-1/A-3）    |
| `import.test.ts`           | 39  | **外部模型导入**（预检 / 归一化 / 命名报告）                 |
| `framing.test.ts`          | 16  | **取景、落地 `groundOffset` 与 `near/far` 防闪烁**  |
| `environment.test.ts`      | 3   | 单层实心石材地面、负 `polygonOffset` 接触阴影与远景主题         |
| `material-calibrate.test.ts` | 3 | 实景 GLB 各向异性过滤、IBL 强度校准与 `alphaTest` 防闪烁    |
| `showcase-models.test.ts`  | 8   | 8 个实景 `.glb` 资产清单、Draco 依赖与语义映射              |
| `redirect.test.ts`         | 19  | 意图保持重定向                                     |
| `generate.test.ts`         | 44  | **生成端的接缝**、语气/规划对齐、超时配置与提示词上限                |
| `retrieval.test.ts`        | 9   | 本地知识库语料覆盖与确定性 BM25 检索（RAG）                  |
| `llm-editor.test.ts`       | 5   | Structured Tool Calling 编排解析、ID 白名单校验与规则回退 |
| `solver.test.ts`           | 35  | 采样求解器（含遮挡射线、关系采样与边界条件）                      |
| `landmarks.test.ts`        | 7   | 五座东西方地标形制生成与语义校验                            |
| `commands.test.ts`         | 42  | 命令层（唯一写入口、撤销/重做历史栈与一步新增重解）                  |
| `effects.test.ts`          | 7   | 暖金呼吸高亮、防闪烁 X 光透视叠加层、差量淡入淡出与天然半透明材质保护        |
| `ui.test.ts`               | 45  | L5 界面（`happy-dom`）                          |

`generate.test.ts` 刻意补的是**接缝**而不是单元，文件头注释写明了理由：
`smoke:generate` 已经把「生成器本身」测透了，但真正会出事的地方在**接缝处**——
生成器输出与命令层输入之间、命令层与 store 之间、UI 与命令层之间。
本轮修掉的三个接线缺陷全部落在这些缝上，所以这批测试是照着缝写的。

### 想直接看界面而跳过命令行

构建产物已经在 `dist/` 里了，用任意静态服务器托管即可：

```bash
cd archcomposer/dist && python3 -m http.server 8080
# 打开 http://localhost:8080
```

（`npm run preview` 做的是同一件事，只是端口默认 4173。）

**静态托管时看不到的那一件事**：`/api/llm` 是 **dev 服务器的中间件**（见
`scripts/llm-proxy.mjs`），静态服务器上没有它。应用启动时会自动探一次代理，于是控制台
会出现一条 `GET /api/llm → 404`。**这是预期的**——它的含义正是「当前这份产物背后没有
大模型代理，请走离线生成」，设置面板里显示的也是同一句结论（HTTP 404 的译文即
「代理地址不存在」）。要用大模型，就跑 `npm run dev` 或先起 `node scripts/llm-proxy.mjs`。

### `npm run demo:redirect` 的实测输出

这是**论文 E1 评估的最小可复现证据生成器**，跑在纯 Node 里——脚本的存在本身就在证明
「重定向的核心逻辑不需要浏览器」。

```
模型：demohall，86 个构件
求解器：sampling-v1

目标替换                        意图                通过  保真度   B1复制  一致性   耗时  冲突
----------------------------------------------------------------------------------------------------
柱 e → 柱 e                   EMPHASIZE          ✓  100.0%    31.5%   100.0%      8ms   0
柱（对称换）                      EMPHASIZE          ✓  100.0%     0.0%   100.0%      5ms   0
斗拱 se → 斗拱 sw               EMPHASIZE          ✓   88.2%     0.0%   100.0%      6ms   0
檩 e-front-1 → 檩 e-front-2   EMPHASIZE          ✓  100.0%    43.1%   100.0%      6ms   0
檩（俯瞰）                       SHOW_OVERVIEW      ✓  100.0%    85.4%   100.0%      4ms   0
柱 + 檩（揭示关系）                 REVEAL_RELATION    ✓  100.0%   100.0%   100.0%      5ms   0
```

> ⚠️ **六组用例仍为人工选定示例**，主要用于烟雾演示「B1 参数复制在跨目标场景失效」；全模型穷举的正式对照实验请运行 `npm run eval:redirect`（见下文「与开题报告的对照」及 `experiments/results/`）。

### 浏览器与基准测试实测（阶段四与复核更新）

1. **BuildingNet 数据集基准（`npm run test:buildingnet`）**：
   - 测试 `7` 个建筑模型（构件数 `106–1965`），累计 `49` 次分镜求解：**48/49 通过**，地下相机数 **0**，平均求解耗时 **20.2 ms**（P95 **45.7 ms**）。
2. **真实大模型联调状态说明**：
   - 代理通路 `/api/llm` 已具备服务端密钥转发与错误回退能力；早期日志中曾记录过的「巴黎圣母院 10 步 / 10/10 求解 / 保真度 94%–100%」浏览器体验记录**目前在仓库内未有可复现记录（独立观测证据不足）**，因此不再作为已验证量化指标引用。
   - 响应式布局：桌面端 `1440x900` 下 3D 画布 `1003x699`、右侧边栏 `400x818`；窄屏 `800x900` 下视口（`766x468`）与面板正常上下堆叠，控制台与页面报错均为 **0**。

---

## 目录结构

```
archcomposer/
├─ src/
│  ├─ core/            L1 基础设施：向量/四元数/投影、ID、Store、稳定序列化（零依赖）
│  ├─ runtime/         L2 运行时：**唯一碰 three 的地方**；大气环境与天光 PMREM（scene/environment.ts）、
│  │                   实景 GLB 材质校准（model/material-calibrate.ts）、地标形制清单（showcase.ts / builtin.ts）、
│  │                   语义映射（semantic-mapper.ts）、BuildingNet 与 OBJ 加载、拾取、平滑特效、示范录制
│  ├─ domain/          L3 领域：命名与语义、意图谓词、求解器（solver/ + spatial.ts）、保真度、
│  │                   程序化形制生成（generate-*.ts / landmark-parts.ts）、生成器（generator/）、
│  │                   语言（language/：指令解析 + 反馈归因）、运镜（motion/）（**不 import three**）
│  ├─ app/             L4 应用：命令层（唯一写入口）、Store 装配、播放、存取、
│  │                   LLM 客户端与设置（llm/）、生成编排（generate/）
│  ├─ ui/              L5 界面：面板（编创台/分镜/构件/场景库/设置）、时间轴、意图对话框
│  └─ __tests__/       506 项测试（22 个文件）
├─ scripts/            生成器（emit-landmarks.ts / emit-showcase-promos.ts 等）、分层守卫、交付物自检、
│                      BuildingNet 服务与基准、E1 对照实验（eval-redirect-baseline.ts）、文档走查、生成器自检、LLM 代理
├─ experiments/        E1 跨目标重定向基线对照实验产出（e1-redirect-{demohall,pavilion}.{json,md}）
└─ public/
   ├─ showcase/        8 座世界实景建筑 .glb（东京街区 / 宣礼寺 / 新天鹅堡 / 圣保罗 / 圣母院 / 圣家堂 / 斗兽场 / 泰姬陵）
   ├─ draco/           本地 Three.js Draco 解码器（WASM/JS）
   ├─ models/          7 个程序化形制几何与语义文件（palace/rotunda/tower/pantheon/cathedral/demohall/pavilion）
   └─ examples/        入口厅堂讲解 / 德沃纳博伊宣礼寺宣传片 / 微缩东京街区宣传片（`.storyboard.json`）
```

**依赖方向是单向的**：`L5 → L4 → L3 → L2 → L1`。这条规则不是靠自觉，而是由
`scripts/check-layering.ts` 在每次 `npm run verify` 时强制检查。

**为什么 L3 不许 import three**：求解器、保真度、意图谓词必须能在 Node 下跑。
否则论文的批量评估就得启动浏览器，而且算法测试会依赖 WebGL 上下文。
代价是 L3 手里只有 AABB 没有三角形——这个取舍的记录见任务三文档 §10.4 的 L-3。

顺带说：**生成、解析、归因这三件事全部落在 L3**，因为它们都是纯计算。
副作用（网络请求）在 L4，渲染在 L2，界面措辞在 L5。分层守卫因此把新增代码也一并管住了。

---

## 四份交付文档

全部在 `../docs/`（仓库根的 `docs/`），合计约 4000 行：

| 文件                  | 内容                                                           | 行数   |
| ------------------- | ------------------------------------------------------------ | ---- |
| `01-调研与需求文档.md`     | 市场与论文调研、创新点、需求 FR-1~FR-20 / NFR-1~NFR-8、评测方案 E1/E2/E3、风险、决策点 | 548  |
| `02-项目概要设计文档.md`    | 技术栈、五层架构、模块 M1~M14、数据结构、关键流程、里程碑 P0~P5、需求覆盖表                 | 981  |
| `03-命名与语义标注规范.md`   | **输入规格**：节点名语法、ID 派生、语义解析、同类判定与候选排序、四条自检                     | 833  |
| `04-数据格式与接口规格文档.md` | **任务三的主交付**：`.storyboard.json` 格式、不变量、模块契约、度量精确定义、偏差记录       | 1660 |

任务三的交付物是**两份**：`03` 约束模型产出的内容，`04` 约束程序读写的格式与接口。

> 📌 **已知脱节**：`01` §5.6 与 `02` §10.3 的范围裁剪至今仍写着 LLM / RAG 不在范围内。
> 那在当时是**有意**做的裁剪（决策点 D4），但生成端现在已经落地，两处口径与实现矛盾了。
> 按 `04` 的维护规则，实现变了文档就该跟着改——这是待回填项。

---

## 核心概念速查

**视觉意图是一等数据。** 一个分镜步骤里，`target`（讲什么）与 `intent`（怎么讲）是分开的两个字段：

```json
{
  "target":  { "form": "single", "component": { "id": "demohall@1/column_e__01", ... } },
  "intent":  { "kind": "EMPHASIZE", "predicates": [
                 { "measure": "screenCoverage", "subjects": [], "test": { "op": ">=", "value": 0.12 }, "weight": 1 },
                 { "measure": "unoccluded",    "subjects": [], "test": { "op": "==", "value": 1    }, "weight": 1 }
               ] },
  "camera":  { "position": [...], "quaternion": [...], "fovY": 0.785 },
  "motion":  { "kind": "orbit", "degrees": 360, "pivot": null },
  "solve":   "solved"
}
```

**`solve` 的四种状态**是本项目最关键的一个数据表示：

| 状态       | 含义                                     |
| -------- | -------------------------------------- |
| `none`   | 从未求解过                                  |
| `solved` | 当前 `camera` 与当前 `target` + `intent` 一致 |
| `stale`  | **意图或目标被改过，机位是旧的**——这就是「意图可迁移」在数据层的体现  |
| `failed` | 求解失败，`camera` 保留旧值（**不允许静默写入劣质机位**）    |

**`solve === 'stale'` 是本项目的核心不变量 I-ST-5**：改 `target` 或 `intent` 会让 `solve`
变成 `'stale'`，除非它原本是 `'none'`（从未求解的步骤不该被说成「待重算」）。
Navisworks 这类现有工具的视点**没有等价物**——它们的视点存的是「最终机位」，
所以改讲另一个构件就得重新摆一遍。本项目的视点存的是「意图」，因此可以自动重解。

**`camera` 与 `motion` 是两个量。** `camera` 描述这一步**停在哪**（静态位姿，也是重定向时
被重解的那个量）；`motion` 描述在锚点上**做什么相对运动**。因此改运镜不动 `solve`
（仍为 `solved`），换目标后 `motion` 也不用改——环绕枢轴默认取目标包围盒中心，换目标后
自动跟着换。

**谓词用统一形状，不需要 `switch (intent.kind)`**（NFR-7）：

```ts
{ measure: 'screenCoverage', subjects: ['demohall@1/column_e__01'], test: { op: '>=', value: 0.12 }, weight: 1 }
```

五类意图（`EMPHASIZE` / `REDUCE_OCCLUSION` / `KEEP_CONTEXT` / `REVEAL_RELATION` /
`SHOW_OVERVIEW`）共享这套形状，求解器按 `measure` 查表求值，不判别 `kind`。

**生成草稿与分镜是两个东西。** 生成产出的是 `GenerationDraft`（还没有 ID、没有求解），
作者确认后由命令层 `adoptDraft` 落成分镜步骤。中间态存在的理由很实际：模型会编造构件名，
而你是唯一知道「这栋建筑到底有没有垂花柱」的人。

**指令通道与反馈通道的结果分开存。** 两个通道各有自己的结果槽（`outcomes` 与
`feedbackOutcomes`）。分开的理由是界面上它们隔着一个输入框——混在一起的话，你点完反馈框
里的按钮，结果会出现在上方「用一句话改」那一段里，看着像没反应。

---

## 技术栈

| 层   | 选型                 | 版本         | 为什么                                                                                              |
| --- | ------------------ | ---------- | ------------------------------------------------------------------------------------------------ |
| 语言  | TypeScript         | `~6.0.2`   | `erasableSyntaxOnly` 禁 `enum`（用 `const` 对象 + 联合类型），`noUnusedLocals` 强制                           |
| 渲染  | Three.js           | `^0.186.1` | 只出现在 L2                                                                                          |
| 构建  | Vite               | `^8.3.0`   | `base: './'` 让产物可放在任意子路径下；**不能**用 `file://` 直接打开（模型靠 `fetch` 载入，会被 CORS 拦），预览用 `npm run preview` |
| 测试  | Vitest             | `^5.1.1`   | 默认环境 `node`；只有 `ui.test.ts` 用 `happy-dom`                                                        |
| 模型  | 实景 GLB + 程序化形制 + BuildingNet | —          | 内置 8 座实景 GLB（含本地 Draco 解码）与 7 个程序化示意形制，并支持本地 BuildingNet OBJ/MTL 与外部 GLB/GLTF 上传               |
| 大模型 | 任意 OpenAI 兼容服务（可选） | —          | 默认接入环境变量 / `.env.local` 配置（已实测 DeepSeek 与中南大学 CSU 平台）；只经服务端代理访问，key 不进浏览器；不配也能跑 |

**测试环境为什么默认 `node`**：这是「L3 不碰 three」这条架构约束的直接体现。
如果哪天有算法测试必须用 DOM 才能跑，那说明有渲染依赖漏进了领域层——
`check-layering.ts` 会先一步报出来。

**为什么是 `happy-dom` 而不是 `jsdom`**：本沙箱里 `jsdom` 的模块加载耗时约 95 秒，
超过了 Vitest 的 worker 启动超时（60 秒），测试跑不起来；`happy-dom` 约 40 秒，能跑通。
这个选择是**环境所迫而非偏好**，在有正常网络的开发机上两者都可以。

**为什么代理只允许 POST 与 GET（探活）**：上游地址由环境变量控制而不是由请求体控制。
否则这个代理就成了「任何人都能用我们的 key 打任意地址」的 SSRF 跳板。

---

## 已知限制

如实列出，不掩饰：

| 项                       | 说明                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| 可见性判断基于 AABB            | 对薄壳构件可能漏判。取舍记录见任务三文档 §10.4 L-3。                                                                |
| 兼容性校验用构件数粗判             | 抓不到「一个构件被换成另一个但数量不变」。见 L-1。                                                                    |
| E1 全模型对比实验 | 已补齐自动化基线对照脚本 `npm run eval:redirect`（`demohall` N=336、`pavilion` N=852，对比 A / B1 参数复制 / B2 无意图重解，非人工挑选用例）。 |
| 没有做过创作者用户研究（E2 / E3） | 课程周期内未招募目标创作者做真人计时/问卷研究，创作效率与主观可控性两栏目前仍无真人数据。 |
| 内容类反馈不做自动处理             | 这是**设计边界**而非缺口。理由见上文「反馈驱动的局部调整」。                                                               |
| 生成质量未做量化评估              | `smoke:generate` 与 `retrieval.test.ts` 保证格式合法、构件引用有效、知识检索确定性；真实 LLM 文本质量尚未做人工量化评测。 |
| 模型预设表会过期                | 表里那份模型名是 2026-11-23 的取值，厂商改版后就会陈旧。**但这不影响功能**：模型名是自由输入框、代理也不校验，填表里没有的名字照样能用。表只是省去「不知道该填什么」这一步。 |
| 只在 DeepSeek 上做过真实调用     | 换厂商的路径是设计成通用的（OpenAI 兼容协议 + 环境变量），代码里没有任何 DeepSeek 专有逻辑；但除 DeepSeek 外的厂商，仓库里没有真实调用过的记录。        |
| Word 版本                 | **不做**（用户明确指示）。全部交付物为 Markdown。                                                                |

**早先那条「没有做过浏览器内人工走查」的缺口已经补上了**——见上文
「浏览器内人工走查（已补）」。本轮按开题报告书复核补齐了自动化 E1 方法对照实验、A-1~A-4 缺陷、导演转场与收束、轻量化 RAG 与 X 光透视渲染；目前真正剩下的缺口主要是**创作者用户研究（E2/E3）**、**Structured Tool Calling** 与 **LLM 生成质量量化评估**。

---

## 与开题报告的对照（2026-12-14 复核后处理）

对照课程开题报告书（§2 目标、§3.1~§3.6 研发内容、§4 技术路线），本轮完成了以下缺口收口与明确交代：

### 1. 已在本轮修复与补齐的项

1. **四个 A 级缺陷全部修复并附回归测试**：
   - **A-1（畸形分镜崩溃与 Promise 永不 settle）**：`src/app/io/io.ts` 的 `normalizeStep` 校验 `target.form`（`single` / `relation`），`parseStoryboard` 与 `readStoryboardFile` 增加 `try/catch` 保护。
   - **A-2（小数时长被切碎）**：`src/domain/language/instructions.ts` 的分句正则使用 `(?<!\d)\.|\.(?!\d)` 保留小数点，「时长改成 2.5 秒」精确解析为 `2500 ms`。
   - **A-3（高版本分镜不阻断）**：`src/app/io/io.ts` 对 `schemaVersion > STORYBOARD_SCHEMA_VERSION` 的分镜直接拒绝解析并返回明确中文报错。
   - **A-4（方位限定大面积失效与沉默失败）**：`src/domain/naming/naming.ts` 新增 `decomposePart` 分解连字符与转角词（`se/sw/ne/nw`），`instructions.ts` 增加转角词表并在先剥离转角词后匹配单侧/单檐（解决「东侧斗拱 → {se,ne}」与「东南转角斗拱 → se」）；指定类型与方位但模型无匹配构件时，置信度降至 `0.3`（低于阈值）并在 `evidence` 中显式报错。
2. **§3.5 AI 导演模式：自动转场编排与收束回顾**：
   - `DraftStep` 增加 `transition?: 'cut' | 'smooth'`，新增纯函数 `planTransitions()`（首步 `cut`、进出 `SHOW_OVERVIEW` 或层级差 `|Δorder| <= 2` 用 `smooth`、大跨度 `cut`），并在 `adoptDraft` 透传至 `StoryboardStep`。
   - 规则生成器在步骤数 `>= 3` 且末步非概览时自动追加「整体回顾」收束步（`SHOW_OVERVIEW`、`180°` 环绕、`smooth`）；LLM 系统提示词同步纳入转场与收束规范并在 `normalizeDraft` 中自动补全缺省转场。
3. **§3.5 X 光式透视渲染模式**：
   - `src/runtime/effects/effects.ts` 的 `EffectManager` 新增 `xrayMode`（默认开启）：当构件透明度 `< 0.5` 时，幂等挂载共享 Fresnel 边光 `ShaderMaterial` 壳体与 `EdgesGeometry` 轮廓线（强度随 `1 - opacity` 随播放插值平滑过渡），禁用 overlay 的 `raycast` 且保持底层材质透明度与 `capture()` 不变；视口工具栏新增「X 光透视」开关并持久化至 `archcomposer.xray`。
4. **E1 跨目标重定向方法对照实验（纯计算、全量自动枚举）**：
   - 新增 `scripts/eval-redirect-baseline.ts`（`npm run eval:redirect`），遍历模型中所有可替换构件与最近邻候选 × 4 类单目标意图（非人工挑选），对比 **A 意图重解（Ours）**、**B1 参数复制** 与 **B2 无意图重解（固定以 EMPHASIZE 求解）**：
     - **`demohall`（86 构件，N=336 有效样本）**：A 均值保真度 **97.7%**（通过率 97.6%，平均 6.9 ms） vs B1 **37.0%**（A vs B1：278 胜 / 58 平 / 0 负，`p = 4.12e-84`） vs B2 **79.0%**（A vs B2：171 胜 / 165 平 / 0 负，`p = 6.68e-52`）。
     - **`pavilion`（220 构件，N=852 有效样本）**：A 均值保真度 **96.2%**（通过率 98.6%，平均 10.8 ms） vs B1 **32.4%**（A vs B1：739 胜 / 108 平 / 5 负，`p = 4.08e-212`） vs B2 **80.3%**（A vs B2：434 胜 / 418 平 / 0 负，`p = 4.51e-131`）。

### 2. 是否应该完善 RAG 知识库？（设计与取舍）

**结论：应该完善，但应实现为「轻量化、本地化、可审计的确定性检索」，而不应引入外接向量数据库。**

- **为什么值得做**：开题报告 §4 明确承诺了「通过 RAG 和大语言模型生成建筑讲解内容」。此前仅有 `knowledge.ts` 中 12 条面向单层厅堂的硬编码小表，且 **LLM 通道完全拿不到这份知识表**，其余 6 种内置形制与 8 座实景 GLB 也缺乏对应建筑学知识支撑。
- **为什么不用向量数据库 / 在线 Embedding**：当前领域语料处于数十条教材级条目量级（`src/domain/generator/corpus.ts` 共 **44 条**，覆盖 `KIND_LABELS` 全部 20 种构件类型、7 个内置形制与 4 条叙事规范）。外接 Embedding 需要网络与额外 API 密钥，且具有非确定性与黑盒性，会破坏生成器「同输入同输出、可进 `verify` 回归链」的设计纪律。
- **当前实现**：`src/domain/generator/retrieval.ts` 实现零依赖、确定性的 **中文二字词组（bigram）+ 实词 BM25 检索**（结合形制过滤与当前模型构件类型加权），在 `buildUserPrompt` 中同时注入「离线知识表命中建议」与「检索到的 `[K-xx]` 参考条目」，并在 `normalizeDraft` 中校验保留合法引用编号写入 `reason`。
- **局限**：语料仍由人工编写且规模有限，尚未对真实大模型生成的最终旁白与分镜质量进行人工盲评量化。

### 3. 仍未实现或偏离的技术路线项（如实说明）

- **创作者用户研究（E2 / E3）**：未进行真人对比实验，创作效率与主观可控性两栏暂无真人被试数据。
- **Structured Tool Calling**：自然语言分镜编辑通道已接入 OpenAI `tools`/`tool_choice` Structured Tool Calling（`src/domain/language/llm-editor.ts` + `scripts/llm-proxy.mjs` 透传），草案生成通道沿用 `response_format: json_object` + `normalizeDraft` 白名单校验。
- **React / WebGPU / Gaussian Splatting**：UI 沿用原型继承的无框架 DOM + 自研 Observable Store；渲染采用 `WebGLRenderer`（性能瓶颈在相机重定向求解而非光栅化渲染）；Gaussian Splatting 在开题中属「根据进展探索」，本轮未实现。
- **LLM 在线生成质量**：`/api/llm` 代理链路已打通，但完整提示词下的生成分镜质量尚未建立自动化或人工评测集。

---

## 项目内发现并修正的真实缺陷

这些是**只有在真实 86 构件模型上跑真实用例才会暴露**的问题，已全部修正并写进文档：

1. **求解器成功时丢弃冲突清单**（违反「不许静默降级」）。注释写「不管成败都如实汇报」，
   实现却是 `const conflicts = ok ? [] : winner.conflicts`。后果：一条**物理上不可能满足**的
   约束会被其它约束的高分抬过接受阈值，判为「成功」而系统一声不吭。
   修正：加**最差约束惩罚** `overall = mean - 0.5 × (1 - worst)`，并先对每条谓词的分数开平方。
2. **AABB 邻接被误判成遮挡**。柱础（y 0~0.16）包含柱子底角（y=0），屋面包含柱顶角（y=4.0），
   于是「从相机到柱顶」的射线一出相机就撞在柱础上——六组重定向用例**保真度全部 0%**。
   修正：采样点落在对方包围盒内（1e-3 容差）时视为「贴着的邻居」。9/27 → 27/27 条射线畅通。
3. **采样最小距离过大**。采样距离以构件**最长边**为基准，柱子高 4.0 m 而横向只有 0.36 m，
   最小因子 2.6 意味着相机至少退到 10.4 m，柱子只占画面 **0.3%**，
   `EMPHASIZE` 的 12% 占比约束**永远不可能被满足**——「换一根柱子」这个最基本的用例直接不可用。
   修正：距离因子向下延伸到 `1.1`。
4. **`-0` 破坏存盘往返契约**。`quatLookAt` 内部用叉积，输出常含 `-0`；
   而 `JSON.stringify(-0)` 输出 `"0"`，导致「存盘再读回」的位姿与内存里的**不严格相等**。
   修正：`canonicalizePose()` 在数据离开 L3 前把所有 `-0` 规范成 `0`。
5. **「换同类构件」会把当前目标列为候选**。用户点了按钮却什么都没变，观感上就是功能坏了。
   修正：候选列表排除自身。
6. **失败区的候选 chip，点哪一个都换到排序第一的那个**。chip 只把自己的
   `step.id` 传出去，命令层于是按排序推荐挑了第一个——界面标签写着「西侧柱」，
   实际换成了「东侧柱」。**每个单元单独看都「对」，错在它们之间的接线**：
   chip 知道自己代表哪一个构件，却没把这个信息传下去。修正：
   `onRedirectStep(id, candidateId?)` 增加第二个参数。
   已做**负向验证**：退回缺陷版，新加的 ui 测试确实失败（1 failed / 23 passed）。
7. **打开页面没有模型**。根因在 `src/runtime/scene/viewport.ts` 的 `frame()`：模型组被构建、
   注册、可拾取、可加特效，**但从未 `scene.add` 进场景**。注册/拾取/特效三层都只持有对象引用，
   谁都不负责挂进 scene；而渲染只认 scene 子树，所以界面显示「86 个构件」而画面空无一物。
   证据：修复前 `renderer.info.render.calls === 2`（只有两盏灯），修复后 **88**（2506 三角面）。
   修正 = `Viewport` 加 `framedRoot` 字段 + `frame()` 开头三行。
8. **反馈区的执行结果渲染到了指令区**。`onApplyDiagnosis` 把结果写进 `language.outcomes`，
   而界面上 `outcomes` 只渲染在「用一句话改」那个区块，反馈区块拿不到它。你点完反馈框里的
   按钮，结果出现在隔着两段的面板上方，看着像没反应。修正：`LanguageState` 增加独立结果槽
   `feedbackOutcomes`，反馈区渲染它。
9. **采纳草稿时的跳过提示报在远处**。同上性质：`onAdoptDraft` 把「有几条被跳过」写进了
   指令区。修正：改写到 generation store 的 `error`，渲染在**草稿原来的位置**——刚点完
   「采纳」的目光就在那里。

**第 1 条与第 2、3 条有因果关系**：正是「失败必须如实报告」这条设计决策，让第 2 条这个更根本的
bug 现了形——如果求解器按缺陷版的逻辑运行，那六组用例会「静默成功」，AABB 邻接的误判就被掩盖了。

**第 6、7、8、9 条是同一类问题**：每个单元单独看都「对」，错在它们之间的**接线**。
chip 知道自己是哪个构件、模型组知道自己的几何、结果槽知道自己存了什么——但信息没有传下去。
`check-layering.ts` 抓不到这类错，类型检查也抓不到（类型全对），**只有真的在浏览器里点一遍
才会暴露**。第 6 条与第 8 条都补了针对性的测试。

另有一个属于**验证工具自身**的缺陷（第 10 个）：走查脚本的辅助函数 `text()` 收的是 ID，
而调用点传的是 `.draft-title` 这类 CSS 选择器，于是走查日志里这些字段全是 `null`。
改成 `document.querySelector` 后全部有值。它不属于产品缺陷，但值得记一笔：
**验证脚本本身也需要被验证**——第一版走查打印出一屏 `null`，不细看会以为是功能没生效。

---

## 阶段四（Stage 4）功能增强与问题修复记录

在阶段四开发与真机联调过程中，围绕**实景展示表现力、模型语义互通、真实大模型分镜质量、求解稳定性及工作室界面排版**完成了以下重点升级：

1. **BuildingNet 数据集与贴图渲染修复**：
   - 新增 `scripts/buildingnet-server.mjs` 与 `src/runtime/model/buildingnet.ts` / `obj-loader.ts`，支持加载本地 BuildingNet OBJ/MTL 资产并修复早期模型全黑无贴图的问题；新增 `npm run test:buildingnet` 自动化基准。
2. **景致地标、8 座实景 GLB 与本地 Draco 解码器**：
   - 新增东西方五座程序化地标形制（`emit-landmarks.ts`）以及 8 座实景 `.glb` 建筑资产（`public/showcase/`），并引入本地 Draco 解码资产（`public/draco/`）确保离线环境秒级解码。
   - 优化户外日照与草地环境材质着色（含高俯角下草坪地面连续可见性），重构面向创作者的 Studio 顶栏、拖拽分栏与工具抽屉交互（`编创台 / 分镜 / 构件 / 场景库`）。
3. **跨模型构件语义映射（解决实景模型命名告警与无法入镜）**：
   - 新增 `src/runtime/model/semantic-mapper.ts`，对 8 座实景 `.glb` 与外部上传 `.glb/.gltf` 模型自动生成规范节点名及中文建筑构件标签（`userData.archDisplayName`），接入 `registerModel` 与模型加载链路，实景模型实现「命名规范 ✓」零告警。
4. **大模型代理与分镜意图理解增强**：
   - `scripts/llm-proxy.mjs` 支持 `.env.local` 热加载与占位符过滤；`src/app/llm/client.ts` 与 `src/main.ts` 接入中南大学大模型平台预设并自动同步代理默认模型名。
   - 增强 `GenerationComponent` 的空间尺度上下文（`modelLabel` / `scale` / `heightRatio`）、重塑系统提示词与目录排序（`llm-generator.ts`）、增加自关系与单目标 `REVEAL_RELATION` 校验护栏，并扩充自然语言同义词表（`instructions.ts`）。
5. **相机求解器防遮挡与关系镜头稳定性升级**：
   - `src/domain/solver/spatial.ts` 与 `src/domain/intent/predicates.ts` 改进射线遮挡判定（跳过包裹目标中心的外壳盒，并对 `unoccluded` 采用连续评分、满足阈值 `>= 0.65`）。
   - `src/domain/solver/sampling.ts` 改进遮挡剔除与关系取景尺度；`src/app/commands/commands.ts` 在 `adoptDraft` 中为同心关系放宽画面间距下限，对单目标 `REVEAL_RELATION` 自动规范为 `KEEP_CONTEXT`，并对遮挡失败步自动切换 `REDUCE_OCCLUSION` 重解，显著提升实景复杂模型求解成功率。
6. **响应式网格与顶栏防挤压修复**：
   - 修复 `src/style.css` 中 `@media (max-width:980px)` 选择器权重低于桌面端 `.workspace > .side-panel` 导致窄屏视口被压缩、`快捷键` 按钮折行的问题，确保桌面宽屏与窄屏双端排版稳健。

---

## 组合一专项升级记录（编辑体验、大模型控制、电影感运镜配音与模型精细度）

围绕真实手工测试反馈的 4 项核心痛点，按 **1A + 2A + 3A + 4C** 完成系统升级：

1. **1A 分镜编辑效率重构（`commands.ts`、`step-panel.ts`、`main.ts`）**：
   - 分镜表支持 **秒级浮点时长输入**、**按旁白字数估算时长（220 字/分）**、**转场方式（平滑过渡 / 硬切）下拉选择**、**从当前视口采集机位（📹）**、**HTML5 拖拽排序**、**无弹窗一键删除**与**一步「＋ 添加并求解」**。
   - 命令层新增每分镜历史栈撤销/重做（`undoStoryboard` / `redoStoryboard` + `Ctrl/Cmd+Z` / `Ctrl/Cmd+Y`）。
2. **2A 大模型指令识别与生成对齐（`llm-editor.ts`、`llm-generator.ts`、`llm-proxy.mjs`、`studio-panel.ts`）**：
   - 代理健康检查通过时默认开启「使用大模型」开关；编创台新增「讲解风格（科普导览 / 建筑专业 / 故事娓娓）」选项，展示规划摘要（`planSummary`），传递 `existingSteps` 上下文避免重复并按 `25%` 误差自动校准分镜时长。
   - 「用一句话改」优先调用 8 工具 **Structured Tool Calling**（`parseEditWithLlm`，经真实构件 ID 白名单校验），网络或代理不可用时静默回退本地规则解析（`parseInstructions`）；命令层同步支持 `AddStep` 与 `SetTransition`。
3. **3A 电影感叙事播放、语音配音与字幕 HUD（`playback.ts`、`narrator.ts`、`motion.ts`、`solver.ts`、`timeline.ts`）**：
   - 新增 `dolly`（景别推拉）与 `drift`（轻柔漂移）运镜原语；播放引擎升级为**两阶段圆弧插值**：先用 28%–35% 时长以球面大圆弧从上一步平滑衔接至目标机位，再于驻留期叠加 `orbit`/`dolly`/`drift` 或 `±5°` 轻柔呼吸漂移。
   - 接入浏览器原生 **Web Speech API**（`narrator.ts`）随播放逐句中文配音，并在三维视口底部叠加浮空电影感字幕 HUD 与分段进度条（支持时间轴一键开关配音）；求解器为连续机位增加柔和连续性加权（不改变意图保真度评分）。
4. **4C 程序化材质与地标细节升级（`generated-model.ts`、`generate-palace.ts`、`generate-rotunda.ts`）**：
   - 新增 `paintedArchitrave`（和玺彩画）、`carvedMarble`（汉白玉浮雕云纹）、`vermilionLacquer`（宫廷朱红大漆）与 512px 琉璃瓦当滴水纹理。
   - 重建 `palace`（太和殿式 145 构件：三层浮雕须弥座 + 排水螭首 + 丹陛御路 + 日晷铜鼎 + 彩画额枋匾额 + 九脊兽）与 `rotunda`（祈年殿式 83 构件：三环汉白玉栏杆 + 三层排水螭首 + 彩画箍梁 + 径向瓦垄脊条与檐口金珠）。
5. **推理模型超时适配与单体实景模型替换（`llm-proxy.mjs`、`settings-panel.ts`、`showcase.ts`、`semantic-mapper.ts`）**：
   - 针对推理模型（如 `DeepSeek`）生成耗时较长的问题，将前后端与代理默认超时提升至 **150 秒**（支持在设置面板 `#set-timeout` 配置 10~300 秒并透传代理），将生成/编辑构件清单分别精简为均衡抽样 50 / 56 项，并为剥离原生 `tools` 的网关补充纯 JSON `toolCalls` 回退约定。
   - 移除原建筑群体块 `temple-of-heaven.glb` 与 `forbidden-city.glb`，替换为两座华丽单体实测建筑 **德国新天鹅堡（`neuschwanstein.glb`）** 与 **伦敦圣保罗大教堂（`st-pauls.glb`）**，并在 `semantic-mapper.ts` 补齐精确中文语义映射。

---

## 阶段六（Stage 6）视觉交互、光影渲染与答辩级宣传片专项升级记录

面向答辩演示的「建筑宣传片」质感需求，围绕**写实光影材质、大气地平线背景、高视角底座防闪烁、柔和构件展示、顺滑镜头语言及实景导览宣传片**完成了系统级升级（设计文档见 `docs/superpowers/specs/2026-12-16-visual-interaction-upgrade-design.md`）：

1. **天光同步 PMREM、GLB 材质校准与轻量电影后处理（`environment.ts`、`viewport.ts`、`material-calibrate.ts`）**：
   - 晴日与黄昏预设由当前天穹与暖地面反弹实时烘焙 **PMREM 环境反射贴图**（切换预设时自动释放旧 RenderTarget），棚拍模式采用校准后的 `RoomEnvironment`。
   - 新增 `calibrateModelMaterials()`：对所有实景与外部导入 GLB 统一开启最高 8× 各向异性过滤、校准 `envMapIntensity`，并将 `alphaTest > 0` 的镂空材质规范为 `transparent: false, depthWrite: true`，防止斜视角模糊与透明排序闪烁。
   - 默认开启轻量电影后处理管线（`RenderPass` → `GTAOPass` → 户外克制 `UnrealBloomPass` → `OutputPass`，支持工具栏「AO」一键开关与异常自动降级）；`棚拍` 模式自动关闭 Bloom 并压低柔光箱强度，画面锐利无泛白。
2. **大气自然地平线背景与高视角底座防闪烁四重根治（`framing.ts`、`environment.ts`、`viewport.ts`、`main.ts`）**：
   - 去掉原低多边形几何树与重叠的多层透明地面圆片，重构为**单层不透明石材展示台**（`transparent: false, depthWrite: true`），通过 `onBeforeCompile` 着色器实现内圈花岗岩石板铺装向暖调大地与地平线雾色的无缝过渡，搭配物理散射感柔云天穹与两层底部雾化远山轮廓。
   - 四重机制彻底消除高视角 GLB 底座 Z-fighting：① `seatForFraming()` 保留实景模型的 `groundOffset` 且幂等；② 单层实心写深度地面；③ 接触阴影下沉至 `groundY + 0.003` 并启用负 `polygonOffset`；④ 相机 `near / far` 比值从 `100000:1` 收紧至 `3500:1`。
3. **柔和电影级构件展示引擎（`effects.ts`）**：
   - 替换原有的纯橘色大块自发光，改为**暖金微呼吸 Fresnel 边缘光壳 + 克制低强度提亮**，完整保留实景 GLB 砖雕、木构与彩绘纹理；X 光透视升级为温润素白/浅金轮廓，并为高亮壳体与 X 光线框统一开启负 `polygonOffset` 防共面闪烁。
   - 新增差量平滑施加接口 `apply(effects, { durationMs })` 与每帧 `tick(dt)` 驱动（消除步骤切换 `restoreAll()` 硬切），自动保护 GLB 原生半透明材质（如玻璃/水体）并在隐藏/显现淡入淡出期间抑制 X 光误闪。
4. **宣传片镜头语言与交互平滑过渡（`motion.ts`、`playback.ts`、`viewport.ts`、`io.ts`）**：
   - 领域层新增 `crane`（缓升揭示）运镜原语并同步支持 `.storyboard.json` 存取往返；视口新增平滑 `flyTo()`（南/东/北/西/顶预设视角、重置与单步预览全线丝滑飞镜），播放期间锁定外部相机控制防止与 `OrbitControls` 抢帧，用户一旦拖拽/滚轮立即自动暂停播放并将控制权交还鼠标。
   - 优化播放平滑衔接：取消低空游客步行与大殿内部转场时的垂直弧线弹跳，拉长转场窗口至 `1.6s–3.0s`，驻留运镜改用柔和余弦缓动消除“急刹再起步”顿挫。
5. **答辩旗舰宣传片程序化生成与自动导入（`emit-showcase-promos.ts`、`showcase.ts`、`semantic-mapper.ts`、`public/examples/`）**：
   - 新增 `npm run gen:promos`，直接解析 GLB JSON 节点与包围盒并复用真实归一化与语义映射管线，为前两座精细实景典藏生成配套分镜并配置**加载模型时自动导入**（`德沃纳博伊宣礼寺宣传片.storyboard.json` 与 `微缩东京街区宣传片.storyboard.json`）。
   - 重点打磨 **《安集延 · 德沃纳博伊宣礼寺建筑导览宣传片》（11 镜 · 约 1 分 42 秒）**：补全 69 个构件的精细中文建筑语义，以真实人眼高度（`y ≈ 0.14–0.42`）沿游客游览主线串联广场入庭、伊万拱门、潘贾拉花窗、双塔穹顶、实心入殿漫游（柱墩吉里赫纹饰/鎏金柱头/水晶吊灯/彩绘穹窿/米哈拉布穆卡纳斯蜂窝拱与宣讲台）及“方→八角→圆”局部透视力学揭秘，全部关键镜头均经浏览器实拍核验无穿模、零报错。
