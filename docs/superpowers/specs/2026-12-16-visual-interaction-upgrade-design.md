# ArchComposer 视觉交互与光影渲染升级设计文档

- **日期**：2026-12-16
- **工作规模**：完整项目（跨渲染视口、取景与防闪烁、特效动画、分镜播放与镜头语言四个协同模块）
- **核心目标**：面向演示录屏与交互展示，将 ArchComposer 的整体成片观感提升至「建筑宣传片」质感——贴合现实、光照温暖清晰、实景 GLB 建筑纹理细腻、镜头舒缓自然，并彻底根治高视角下模型底座闪烁问题。

---

## 1. 背景与意图（Intent & Why）

ArchComposer 目前已经具备完整的三维场景装配、三套光照预设（晴日 / 黄昏 / 棚拍）、实景 GLB 典藏与内置古建形制、X 光透视及分镜播放能力。但在实际用于**演示成片**时，存在四类明显拉低质感的短板：

1. **光影材质偏平、反射与天光割裂**：环境贴图（IBL）固定使用中性室内的 `RoomEnvironment`，与晴日/黄昏户外天空脱节；GLB 模型纹理未统一开启高阶各向异性过滤，斜视角发糊；默认未开启环境光遮蔽（GTAO）与柔和日光高光，建筑凹槽、柱廊与砖雕缺乏厚重立体感。
2. **场景背景玩具感较重**：外围存在 24 棵低多边形几何锥/球树与两圈平面远山条带，草坪贴图重复生硬，容易与实景 GLB 典藏（微缩东京、宣礼寺、新天鹅堡、泰姬陵、巴黎圣母院等）产生画风割裂。
3. **高视角下实景 GLB 底座闪烁（Z-fighting）**：
   - `loadShowcaseModel()` 先用 `normalizeExternalModel(..., groundY + item.groundOffset)` 将模型抬高 2cm，但紧接着 `adoptModel()` -> `viewport.frame(root, false)` -> `seatForFraming()` 会把 `box.min.y` 重新压回 `groundY`，直接吞掉 `groundOffset`，导致模型底座与广场地面**完全共面**；
   - 广场地面（`groundY`）、石沿环（`groundY - 0.004`）、草坪（`groundY - 0.025`）、接触阴影（`groundY + 0.008`，甚至高于底座 8mm）四层薄片挤在数厘米内，且广场与草坪均开启 `transparent: true, depthWrite: false`；
   - `solveFraming()` 的 `near/far` 比值高达 `100000:1`（`maxDim/1000` 到 `maxDim*100`），高视角拉远后深度缓冲精度骤降，引发剧烈 Z-fighting 与透明排序翻转。
4. **镜头与构件展示生硬**：
   - 播放时每步先调用 `effects.apply()` -> `restoreAll()` 再瞬时切换高亮与隐藏，步骤衔接处会出现跳闪；
   - 高亮直接刷纯橘色强自发光（`#ff8a24`, `0.85`），盖掉实景 GLB 原本的精美纹理；
   - 遮挡半透明默认叠加青色科幻风 X 光外壳，且外壳网格直接复用原几何体而未设 `polygonOffset`，既容易共面闪烁又破坏温暖写实氛围；
   - 预设视角（南/东/北/西/顶）、重置视角、单步预览全部硬切；播放循环调用 `viewport.setPose()` 时，主渲染循环仍每帧执行 `controls.update()`（且阻尼开启），存在相机姿态抢占风险；整体转场节奏偏急，缺少宣传片式的缓入缓出与舒缓运镜。

---

## 2. 目标、非目标与反目标

### 目标（Goals）
- **G1 温暖清晰的写实光影与细节**：实景 GLB（以及内置模型）在晴日/黄昏/棚拍下呈现与天光一致的自然反射、清晰的材质纹理（含斜视角锐度）、柔和细腻的阴影与建筑接缝立体层次（GTAO + 克制柔光 Bloom）。
- **G2 大气自然地平线背景**：去掉玩具感几何树与生硬山片，打造统一适配所有实景 GLB 风格的「物理散射感天穹 + 精致石材展示台 + 柔和连绵远景山脉轮廓 + 大气地平线雾化」。
- **G3 彻底消除高视角底座及叠层闪烁**：任何实景 GLB（无论自带底座与否）在低/中/高俯视及旋转缩放下，底座与地面、接触阴影、X 光轮廓均无 Z-fighting 或穿模闪烁。
- **G4 柔和电影级构件展示**：高亮保留建筑真实材质纹理（暖金微呼吸边缘光 + 轻微提亮），隐藏/显现与高亮均为平滑淡入淡出，步骤切换无 `restoreAll()` 闪烁；遮挡半透明呈现温润的素白/浅金透视轮廓。
- **G5 宣传片级镜头语言与交互流畅度**：播放期间相机运动丝滑舒缓、无控制权冲突、镜头间衔接流畅；手动切换预设视角、重置视角、单步预览均有平滑飞镜动画。

### 非目标（Non-Goals）
- 不重新建模或替换现有 `public/showcase/*.glb` 资产文件。
- 不改变领域层（L3）分镜 JSON 的向后兼容性，不破坏现有 `npm run verify`（含分层守卫 `check:layering` 与全部 Vitest 单测）。
- 不引入大型外部 `.hdr`/`.exr` 贴图或需要在线下载的资源。

### 反目标（Anti-Goals）
- **过曝或过度滤镜感**：Bloom 泛光过重导致建筑发雾糊成一片，或色彩过饱和失去写实建筑感。
- **遮挡或破坏 GLB 原始纹理**：高亮/特效把精雕砖墙变成纯色发光塑料块。
- **低配机器卡死**：默认开启的后处理无分辨率控制或无法关闭，导致演示录屏掉帧。
- **交互迟钝或失控**：平滑飞镜在用户主动拖动鼠标/滚轮时不立即让出控制权，导致“鼠标跟相机抢手”。

---

## 3. 约束条件（Constraints）

1. **严格遵守 L1–L5 分层规则**（`scripts/check-layering.ts`）：
   - `src/domain/`（L3）严禁引用 `three`、`runtime/`、`app/`、`ui/`。
   - 渲染、着色器、PMREM、后处理、过渡动画循环属于 L2（`src/runtime/`）；播放节奏与分镜调度属于 L4（`src/app/playback/`）。
2. **离线零外部资产依赖**：所有天空、PMREM 环境贴图、石材地面纹理均由程序化生成，离线可秒开。
3. **Node 单测兼容性**：`framing.ts`、`motion.ts`、`effects.ts`、`playback.ts` 的现有单测在 Node / happy-dom 环境无 WebGL 时必须全部通过（对 `document`/WebGL 能力做优雅降级）。
4. **旧分镜与 UI 兼容**：现有分镜 JSON 的 `VisualEffects` 与 `CameraMotion` 结构完全兼容；视口工具栏的「AO」「X 光透视」「晴日/黄昏/棚拍」「南/东/北/西/顶」「重置」「网格」继续可用且状态同步。

---

## 4. 方案比选（Approaches）

我们评估了三条可行路径：

| 方案 | 核心思路 | 权衡（Trade-offs） |
|------|----------|-------------------|
| **方案 A（已选）** | **物理感天光 IBL + 轻量电影后处理（GTAO + 克制柔光 Bloom）+ 单层着色器地面防闪烁重构 + 统一镜头与差量展示动画引擎** | 零外部资产、离线秒开，宣传片厚重感与材质真实度提升最大；默认开启轻量后处理会略微增加 GPU 负载，通过高分屏降采样 + 工具栏一键开关兜底。 |
| 方案 B | 纯前向渲染路线：天光 IBL + 单层防闪烁地面 + 全套镜头/展示升级，但不默认开启 GTAO/Bloom，靠 4096 阴影与三点光撑质感 | 任何核显环境极速满帧、管线更简单；但建筑凹槽、柱廊、砖雕缺少屏幕空间环境光遮蔽与暖光柔晕的电影厚重感。 |
| 方案 C | 引入外部 `.hdr` 环境贴图资产 + 重度电影后处理栈（HDR + GTAO + Bloom + 校色/暗角） | 金属/琉璃高光反射细节最极致；但会新增数 MB 静态资产与首屏/切预设加载延迟。 |

**选择理由**：用户明确面向演示追求“温暖写实、纹理细腻、宣传片质感”，方案 A 无需增加静态资源负担即可获得最接近影视渲染器的立体光影与空间氛围，同时保留一键开关保障不同演示机器的流畅度。

---

## 5. 详细设计（Decided Architecture）

### 5.1 光影、材质与后处理管线（`src/runtime/scene/viewport.ts` & `src/main.ts`）

1. **天光同步的实时 PMREM 环境反射**
   - 放弃固定的室内 `RoomEnvironment`（仅在 `studio` 棚拍预设保留或使用专门的柔光棚室程序场景）。
   - 在 `day`（晴日）与 `sunset`（黄昏）预设下，利用当前 `skyDome`（含太阳盘、大气散射渐变、地平线暖反光）通过 `PMREMGenerator.fromScene()` 生成专属环境贴图挂入 `scene.environment`，并在切换光照预设时重新烘焙、释放旧 `WebGLRenderTarget`。
   - 调整光照配比使整体更**温暖清晰**：
     - `day`（默认）：温暖清晰的上午/午后日光（微暖阳光主光 `#fff3e0` + 清透天光/暖石地反半球光 + 柔和冷蓝补光），适度提升对比度但不死黑；`toneMappingExposure` 精细校准（约 `1.06–1.12`）。
     - `sunset`：低角度暖金斜阳（`#ffbe73`）+ 晚霞紫蓝天光补光，拉长建筑立面阴影雕塑感。
     - `studio`：干净柔和的建筑展厅三点光 + 柔光棚 PMREM。
   - **阴影质量**：保持 `PCFShadowMap`，主光阴影贴图维持 `2048×2048`（或可由构建者按实测在 `2048`/`4096` 间权衡），配合精细化的 `shadow.bias` 与 `shadow.normalBias` 以及紧贴模型的正交阴影相机范围，消除漏影与阴影粉刺。

2. **实景 GLB 材质与纹理精修（`prepareShowcaseTree` / 抽离至 L2 工具函数）**
   - 遍历 GLB 所有材质贴图（`map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap`, `emissiveMap`），统一设置 `anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())`，解决高视角/斜视角下砖墙、屋瓦、广场纹路发糊的问题。
   - 校准 `MeshStandardMaterial` / `MeshPhysicalMaterial` 的 `envMapIntensity`（合理范围如 `0.9–1.2`），避免暗面发灰或金属面死黑。
   - 排查并规范 GLB 材质的透明与双面属性：对 `alphaTest > 0` 的镂空/植被/雕花材质保持 `depthWrite = true`、`transparent = false`，防止透明排序闪烁。

3. **轻量电影后处理管线（默认开启，可切换，自动降级）**
   - `EffectComposer` 管线顺序：`RenderPass` → `GTAOPass`（环境光遮蔽，柔化建筑转角/柱脚/雕花凹槽立体感，参数克制不脏黑）→ `UnrealBloomPass`（极克制的暖调日光柔晕，高阈值如 `threshold >= 0.92`、低强度如 `strength ≈ 0.14–0.22`、`radius ≈ 0.45`，仅柔化太阳高光与金色琉璃/金属反光，绝不让白墙发糊）→ `OutputPass`（ACES 色调映射与 sRGB 输出）。
   - **默认开启**：视口初始化后尝试开启后处理（同步将工具栏「AO」按钮置为激活态）；若 WebGL 不支持或初始化失败，自动静默回退 `renderer.render()`。
   - **性能保护**：`renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))`，并在用户关闭工具栏开关时直接走原生前向渲染零开销。

---

### 5.2 场景背景与底座防闪烁重构（`src/runtime/scene/viewport.ts`, `src/runtime/scene/framing.ts`, `src/main.ts`）

1. **彻底根治高视角底座闪烁（四重保障）**
   - **保障一：保留 `groundOffset` 不被 `seatForFraming()` 抹除**。
     - `seatForFraming(root, keepOrigin, groundY)` 新增可选 `groundOffset = 0` 参数（或由 `Viewport.frame(root, keepOrigin, options?)` 传入）；对实景 GLB 默认保留安全微距（如 `0.025–0.04m`，随模型尺度微调），确保模型底面严格高于广场石面，不再与地面零距离共面。
   - **保障二：合并多层地面为单层实心石材展示台（消除 `depthWrite: false` 冲突）**。
     - 删除原先重叠在 2.5cm 内的 `plazaCurb`、`meadowGround`、`ground` 多层透明圆片叠放结构。
     - 改为**单张大半径实心建筑石材/砂岩广场平面**（`transparent: false, depthWrite: true`），在 `MeshStandardMaterial` 上通过 `onBeforeCompile`（或自定义兼容阴影的材质扩展）按距中心半径做平滑外观过渡：
       - 内圈：细腻暖灰/米白建筑花岗岩石板铺装（高分辨率程序化纹理 + 凹凸/粗糙度变化，随模型尺度自适应铺装密度）；
       - 外圈：由精致石材自然过渡到柔和暖砂岩/淡雅大地底色，并在远端平滑混入地平线雾色（无生硬圆形边界，且全程实心写入深度缓冲，绝不产生透明排序闪烁）。
   - **保障三：接触阴影安全偏移**。
     - 接触阴影不再放在 `groundY + 0.008`（不再穿进模型底座！），而是放在地面上方极微处且位于模型 `groundOffset` 下方（例如地面在 `groundY`，接触阴影在 `groundY + 0.003` 并开启 `polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1`，而 GLB 底座落在 `groundY + 0.03` 以上），彻底隔离三者深度。
   - **保障四：收紧相机 `near / far` 比值**。
     - 调整 `FRAMING_RATIO`（`src/runtime/scene/framing.ts`）：将 `near` 从 `maxDim / 1000` 提高到合理近裁面（如 `Math.max(0.15, maxDim * 0.01)`，对 18m 模型约 `0.18m`），`far` 收紧至 `maxDim * 35`（约 `630m`，足够容纳天穹与远山），将 `far / near` 比值从 `100,000:1` 压缩至 `~3,500:1`，深度缓冲精度提升近 **30 倍**。

2. **大气自然地平线背景**
   - **移除玩具感元素**：删除 24 棵低多边形 `ConeGeometry`/`IcosahedronGeometry` 树和粗糙像素感草坪圆片。
   - **物理散射感天穹**：升级 `skyDome` 片元着色器——增加更自然的瑞利/米氏散射太阳光晕、地平线暖雾过渡带、多层柔和卷云/积云（极缓慢漂移或静态柔云，视觉重心完全留给建筑）。
   - **柔和远景山脉轮廓**：保留远景大气透视层次，但改为多层次、低对比度、底部自然溶入地平线雾色的柔和起伏山脊剪影（带垂直高度雾化渐变，消除底部生硬切割线），且半径与 `far`、雾效范围联动适配；在 `studio` 棚拍模式下自动隐藏，呈现纯净展厅渐变背景。

---

### 5.3 柔和电影级构件展示引擎（`src/runtime/effects/effects.ts`）

1. **差量状态管理 + 帧驱动平滑补间（告别 `restoreAll()` 硬切）**
   - `EffectManager` 新增 `tick(dtSeconds: number)`（在 `main.ts` 主 `animate()` 循环中每帧驱动），以及平滑施加接口（`apply(effects, { durationMs })`，兼容不传参数或 `durationMs = 0` 时的立即生效，确保现有单测零破坏）。
   - 切换步骤时不再先 `restoreAll()` 再重设，而是计算**每个构件的目标视觉状态**（`highlightWeight ∈ [0,1]`、`opacity ∈ [0,1]`、`visibilityOpacity ∈ [0,1]`），让退出的效果平滑淡出、进入的效果平滑淡入（典型过渡时长 `450–700ms`，使用缓入缓出曲线）。

2. **暖金微呼吸边缘高亮（保留建筑真实纹理）**
   - 取代原有的强橘色全表面 `emissive`（`#ff8a24`, `0.85`）。
   - 为高亮构件叠加轻量 **暖金 Fresnel 边缘轮廓光壳**（`#ffd27d` / `#f5b855`，`AdditiveBlending`，开启 `polygonOffset` 防止与原网格 Z-fighting），配合缓慢的呼吸律动（周期约 `2.8–3.5s` 的微幅明暗呼吸），同时对本体材质仅施加极克制的暖白提亮（如微弱 `emissiveIntensity ≈ 0.12–0.18`），完整保留砖雕、木构、琉璃的原始纹理细节。

3. **平滑隐藏 / 显现**
   - 构件进入 `hidden` 时先平滑将透明度降至 `0` 再置 `object.visible = false`；重新显现时先置 `object.visible = true` 再从 `0` 平滑淡入至目标透明度（解决构件突然“凭空消失/闪现”的生硬感）。

4. **温润透视轮廓（X 光模式升级 + 防闪烁）**
   - 当遮挡构件半透明（`opacity < 0.5`）且开启 X 光透视时，将原先刺眼的青色（`#48d1ff`）升级为**温润的暖白/浅金半透明磨砂透视轮廓**（柔和 Fresnel 边光 + 极细浅暖灰结构棱线），融入温暖写实宣传片色调。
   - **修复 X 光叠层闪烁**：为 Fresnel 壳材质与 `EdgesGeometry` 线框材质统一启用 `polygonOffset: true`（负偏移），彻底杜绝透明壳与原网格共面闪烁。

---

### 5.4 宣传片级镜头语言与交互平滑过渡（`src/runtime/scene/viewport.ts`, `src/app/playback/playback.ts`, `src/domain/motion/motion.ts`）

1. **修复播放期间 `OrbitControls` 姿态抢占与用户接管规则**
   - `Viewport` 增加 `setExternalCameraControl(active: boolean)`（或在 `Viewport` 内部管理相机控制权）：分镜播放进行中暂停 `OrbitControls.update()` 对 `camera` 的阻尼覆盖，防止每帧 `controls.update()` 与 `playback` 的 `setPose()` 打架造成镜头微抖或视角拉偏；
   - **用户拖拽/缩放自动暂停**：监听 `OrbitControls` 的 `start` 交互事件（或指针/滚轮接管回调），一旦在播放过程中用户主动拖动或缩放视口，立即调用 `playback.pause()` 暂停播放（停止计时、旁白与自动运镜），同步当前 `controls.target` 并将镜头控制权无缝交还鼠标，后续按空格可继续播放。

2. **交互式平滑飞镜（手动操作同样具有宣传片质感）**
   - `Viewport` 内置轻量 `flyTo(pose, target, durationMs)` 过渡器（在主循环 `viewport.tick(dt)` 驱动）：
     - 点击视口工具栏 **南 / 东 / 北 / 西 / 顶** 预设视角 → `~700ms` 弧线平滑飞镜（不再瞬移）；
     - 点击 **重置视角（R）** → `~750ms` 平滑归位；
     - 在分镜列表点击 **单步预览（`previewStep`）** → 平滑飞镜到该步机位 + 构件特效平滑过渡；
     - **交互优先原则**：一旦用户在飞镜途中按下鼠标拖动或滚动滚轮（监听 `controls` 的 `start` 事件），立即取消当前飞镜动画，丝毫不与用户抢手。

3. **宣传片式分镜节奏与运镜升级**
   - **更舒缓的转场与驻留节奏**（`playback.ts`）：
     - 放缓并拉长两段式转场窗口（从原本急促的 `750–1400ms` 调整为更从容的 `1100–2200ms`，按镜头距离自适应且上限不超过步骤时长的 `45%`）；
     - 优化弧线插值（`interpolatePoseArc`）：不仅沿 Y 轴微抬防穿模，对大角度绕建筑转场采用**绕目标中心的球面/极坐标弧线插值**（避免直线穿模穿过建筑主体，视角始终优雅扫过建筑立面）；
     - **平滑驻留呼吸**：静止镜头（无显式 `motion`）的默认微运镜保持极慢、极稳的纪录片推轨/微绕感（如 `3.5°–4.5°` 缓慢滑移，配合平滑缓入缓出，消除 Phase 1 转场结束到 Phase 2 起步时的速度顿挫）。
   - **丰富的电影运镜类型**（可选扩展 `src/domain/types/motion.ts` & `motion.ts`，完全向后兼容）：
     - 保持现有 `orbit`、`dolly`、`drift` 语义与全部测试不变，优化其曲线平滑度；
     - 新增符合建筑宣传片语汇的运镜预设（例如 `crane` 缓升仰拍/俯瞰揭示——从低视角随高度缓升并微调视角展开建筑全貌），同步注册到 `MOTION_PRESETS` 供编创与分镜使用。

---

## 6. 留给实现者决定的细节（Left to the Builder）

以下实现细节可在计划与编码阶段结合浏览器实测直接定夺，无需再次打断确认：
- 天穹着色器、远山轮廓噪波参数、单层石材广场 shader 纹理尺寸与配色微调（以晴日/黄昏/棚拍三种预设实拍观感为准）。
- GTAO 与 Bloom 的具体数值参数（radius、samples、threshold、strength）以及高分屏下的动态分辨率策略。
- `groundOffset` 具体毫米值、`polygonOffsetFactor/Units` 及 `shadow.bias`/`normalBias` 在 8 个实景 GLB（尤其是微缩东京、泰姬陵、宣礼寺、新天鹅堡）上实测无闪烁、无浮空感的最终校准值。
- 构件高亮呼吸周期、暖金色值与淡入淡出精确毫秒数。
- 现有单测（`framing.test.ts`、`effects.test.ts`、`motion.test.ts`、`playback` 相关测试）的预期值同步更新及新增回归测试用例。
