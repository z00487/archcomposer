/**
 * L2 运行时 · 外部模型文件的预检与错误翻译
 *
 * **这个模块为什么存在**：`GLTFLoader` 失败时抛出的东西对作者毫无用处——
 * 它可能是 `Unsupported glTF-Binary header.`，也可能是一个 `ProgressEvent`
 * （字面上没有任何 message）。第一版把这些原样 `console.error` 之后弹一句
 * 「模型加载失败，请检查文件格式」，等于让作者去猜。
 *
 * 作者真正需要知道的是三件事：**文件哪里不对 / 为什么 / 我该做什么**。
 * 本模块就是做这个翻译，并且把「能在加载前就判定的问题」提前判定——
 * 一个用了 Draco 压缩的 30 MB 模型，没必要先解析 20 秒再告诉用户不行。
 *
 * **纯函数、不 import three**：这里只做字节与 JSON 的读取，与渲染无关，
 * 因此可以直接在 Node 下单测（见 `src/__tests__/import.test.ts`）。
 */

/** 预检结论。`ok` 为 false 时 `message` + `hint` 组成给人看的两行说明。 */
export interface ExternalFileCheck {
  ok: boolean;
  /** 一句话说清问题（没有问题时为 null） */
  message: string | null;
  /** 该怎么办（没有建议时为 null） */
  hint: string | null;
  /** `.gltf` 里引用到的外部文件（`.bin` / 贴图），它们是**单独文件**，选一个 .gltf 拿不到 */
  externalResources: string[];
  /** 用到的、本项目没有解码器的 glTF 扩展（如 Draco / KTX2 / meshopt） */
  unsupportedExtensions: string[];
}

/** 本项目内置了哪些扩展的解码器——目前一个都没有，因此这张表就是「不支持清单」。 */
const EXTENSION_NAMES: Record<string, string> = {
  KHR_draco_mesh_compression: 'Draco 几何压缩',
  KHR_texture_basisu: 'KTX2 压缩贴图',
  EXT_meshopt_compression: 'meshopt 压缩',
  EXT_texture_webp: 'WebP 贴图',
  KHR_materials_pbrSpecularGlossiness: '旧的镜面反射工作流（pbrSpecularGlossiness）',
};

/** 取小写扩展名（不含点）。没有扩展名时返回空串。 */
export function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1).toLowerCase();
}

function emptyCheck(): ExternalFileCheck {
  return { ok: false, message: null, hint: null, externalResources: [], unsupportedExtensions: [] };
}

/** 数据内嵌（base64）的 uri 不需要外部文件，因此不算「外部资源」 */
function isEmbedded(uri: unknown): boolean {
  return typeof uri !== 'string' || uri.length === 0 || uri.startsWith('data:');
}

interface GltfJsonShape {
  asset?: { version?: string };
  buffers?: Array<{ uri?: string }>;
  images?: Array<{ uri?: string }>;
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

/**
 * 从 glTF JSON 里读出「外部资源」与「不支持的扩展」。
 *
 * 抽出来单独一个函数，是因为 `.gltf`（文本）与 `.glb`（二进制，JSON 段在内）两条
 * 路径都要用它——`.glb` 的预检不该只有一半。
 */
export function inspectGltfJson(json: GltfJsonShape): {
  externalResources: string[];
  unsupportedExtensions: string[];
} {
  const externalResources: string[] = [];
  for (const list of [json.buffers, json.images]) {
    for (const item of list ?? []) {
      if (!isEmbedded(item?.uri)) externalResources.push(String(item.uri));
    }
  }

  // `extensionsRequired` 与 `extensionsUsed` 都要看：前者是「加载器必须支持，否则
  // 数据无意义」，后者是「用到了」。只在 used 里出现（非 required）时仍然会出问题
  // ——例如 KTX2 贴图，加载器不一定扔错，但贴图会静默变成空白。
  const used = new Set([...(json.extensionsRequired ?? []), ...(json.extensionsUsed ?? [])]);
  const unsupportedExtensions = [...used].filter((name) => name in EXTENSION_NAMES);
  return { externalResources, unsupportedExtensions };
}

/** 把不支持扩展的清单翻成一句人话。 */
function describeExtensions(extensions: string[]): string {
  const names = extensions.map((e) => EXTENSION_NAMES[e] ?? e);
  return `${names.join('、')}（${extensions.join(' / ')}）`;
}

/**
 * 检查一个 `.gltf` 文本。
 *
 * `text` 传 null 表示读文件失败（例如文件被占用），此时也给一条能看懂的原因，
 * 而不是让它落到「未知错误」那个兜底分支。
 */
export function inspectGltfText(text: string | null): ExternalFileCheck {
  if (text === null) {
    return {
      ok: false,
      message: '读不出这个文件的内容。',
      hint: '文件可能正被其它程序占用，或已被移动/删除。换一份文件再试。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  let json: GltfJsonShape;
  try {
    json = JSON.parse(text) as GltfJsonShape;
  } catch {
    return {
      ok: false,
      message: '这个 .gltf 不是合法的 JSON。',
      hint: '文件可能已损坏或被截断。若它来自导出工具，请重新导出一次；也可以改导出为 .glb（单文件）。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  const { externalResources, unsupportedExtensions } = inspectGltfJson(json);

  if (unsupportedExtensions.length > 0) {
    return {
      ok: false,
      message: `这个模型用了本项目没有解码器的格式：${describeExtensions(unsupportedExtensions)}。`,
      hint: '在 Blender / 导出插件里关掉对应的压缩或贴图格式（Draco 压缩、KTX2 贴图），重新导出后即可加载。',
      externalResources,
      unsupportedExtensions,
    };
  }

  if (externalResources.length > 0) {
    // 这是最常踩的坑：.gltf 是**文本 + 一堆单独文件**，而浏览器的文件选择框
    // 只给了一个文件。即使加载器去 fetch，也只会拿到一个不存在的地址。
    const shown = externalResources.slice(0, 4).join('、');
    const more = externalResources.length > 4 ? ` 等 ${externalResources.length} 个` : '';
    return {
      ok: false,
      message: `这个 .gltf 还要另外几个文件才能显示：${shown}${more}。`,
      hint: '选文件时只能选一个，拿不到那些配套文件。请在导出工具里改选「导出为 .glb（单文件）」，或把 .gltf 与配套文件一起打成 zip 后改用 .glb。',
      externalResources,
      unsupportedExtensions,
    };
  }

  return { ...emptyCheck(), ok: true };
}

/**
 * 检查一个 `.glb` 的字节。
 *
 * 只读文件头与 JSON 段，不解析几何——目的是**在真正加载之前**把
 * 「Draco 压缩」「KTX2 贴图」这类注定失败或静默变空白的模型拦下来。
 */
export function inspectGlbBytes(buffer: ArrayBuffer | null): ExternalFileCheck {
  if (buffer === null) {
    return {
      ok: false,
      message: '读不出这个文件的内容。',
      hint: '文件可能正被其它程序占用，或已被移动/删除。换一份文件再试。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  if (buffer.byteLength < 20) {
    return {
      ok: false,
      message: '这个文件太小，不可能是 GLB。',
      hint: '它可能只是一个改名为 .glb 的其它文件（例如占位文件或下载未完成的残留）。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  const view = new DataView(buffer);
  // magic: 0x46546C67 = 'glTF'
  if (view.getUint32(0, true) !== 0x46546c67) {
    return {
      ok: false,
      message: '文件头不是 glTF 的标记。',
      hint: '这不是 GLB 文件（常见于把 .zip 或 .obj 改了扩展名）。请确认导出格式是 glTF 2.0 二进制（.glb）。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  const version = view.getUint32(4, true);
  if (version !== 2) {
    return {
      ok: false,
      message: `这是 glTF ${version} 版的文件，本项目只支持 glTF 2.0。`,
      hint: '请用较新的导出工具（如 Blender 3.x 以上）重新导出为 glTF 2.0 / .glb。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  // 第一个 chunk 必须是 JSON
  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== 0x4e4f534a /* 'JSON' */ || chunkLength <= 0 || 20 + chunkLength > buffer.byteLength) {
    return {
      ok: false,
      message: '文件里的 JSON 段读不出来。',
      hint: '文件可能已损坏或没下载完整。请重新导出或重新复制一份。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  let json: GltfJsonShape;
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, chunkLength))) as GltfJsonShape;
  } catch {
    return {
      ok: false,
      message: '文件里的 JSON 段不是合法 JSON。',
      hint: '文件可能已损坏。请重新导出一次。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  const { externalResources, unsupportedExtensions } = inspectGltfJson(json);
  if (unsupportedExtensions.length > 0) {
    return {
      ok: false,
      message: `这个模型用了本项目没有解码器的格式：${describeExtensions(unsupportedExtensions)}。`,
      hint: '在 Blender / 导出插件里关掉对应的压缩或贴图格式（Draco 压缩、KTX2 贴图），重新导出后即可加载。',
      externalResources,
      unsupportedExtensions,
    };
  }

  // 一个 .glb 里还有「外部资源」是罕见的（那就是把 .gltf 硬改成了 .glb），
  // 但真遇上时同样要拦，否则表现是「加载成功、画面空白」。
  if (externalResources.length > 0) {
    const shown = externalResources.slice(0, 4).join('、');
    return {
      ok: false,
      message: `这个 .glb 里还引用着外部文件：${shown}。`,
      hint: 'GLB 应当是自包含的单文件。请在导出工具里改选「导出为 .glb（单文件）」重新导出。',
      externalResources,
      unsupportedExtensions,
    };
  }

  return { ...emptyCheck(), ok: true };
}

/** 加载失败时给作者的说明。`message` 一行结论，`hint` 一行该怎么做。 */
export interface LoadFailure {
  message: string;
  hint: string;
}

/**
 * 一次成功导入后留在界面上的报告。
 *
 * **为什么要有它**：导入模型之后作者最常问的三个问题是「它有多大」「为什么构件名
 * 都显示 unknown」「我下次要不要改导出设置」。这三件事在导入的**那一刻**全都知道，
 * 但第一版什么都不说——报告一过就没了，作者只能靠猜。这份结构就是把那一刻的
 * 事实留下来。字段全部是纯数据（约束 C-4）。
 */
export interface ImportReport {
  fileName: string;
  /** 文件字节数 */
  fileSize: number;
  /** 归一化前的最长边（米）。0 表示模型退化（无有效几何） */
  originalMaxDimension: number;
  /** 施加到根节点的均匀缩放（1 表示尺寸本来就在合适量级） */
  scale: number;
  /** 归一化后最长边的目标值（米） */
  targetMaxDimension: number;
  /** 命名报告摘要的一句话结论，如「5 个构件名都不在词表内」 */
  nameHeadline: string;
  /** 词表外的类型词（去重） */
  unknownKindWords: string[];
  /** 去重后的语义告警条数（原始条数 = 构件数 × 每构件告警数，界面上不该直接显示） */
  distinctWarningCount: number;
  /** 加载耗时（毫秒） */
  elapsedMs: number;
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object') {
    const maybe = error as { message?: unknown; type?: unknown; target?: unknown };
    if (typeof maybe.message === 'string' && maybe.message.length > 0) return maybe.message;
    // XHR / FileLoader 抛 ProgressEvent 时没有 message，只有 type（如 'error'）
    if (typeof maybe.type === 'string') return maybe.type;
  }
  return '';
}

/**
 * 把加载器的原始错误翻成「哪里不对 + 该怎么办」。
 *
 * 逐条对照的是 `GLTFLoader` 真实会抛出的字符串（`grep "throw new Error" node_modules/three/examples/jsm/loaders/GLTFLoader.js`），
 * 而不是凭空想象——否则翻译表会在第一次真跑时全部落空。
 */
export function describeLoadFailure(fileName: string, error: unknown, fileSize = 0): LoadFailure {
  const raw = errorText(error);
  const lower = raw.toLowerCase();
  const ext = fileExtension(fileName);

  if (lower.includes('unsupported gltf-binary header')) {
    return {
      message: '这不是有效的 GLB 文件（文件头不对）。',
      hint: '常见原因是把别的格式改了扩展名。请确认导出的是 glTF 2.0 二进制（.glb）。',
    };
  }
  if (lower.includes('legacy binary file')) {
    return {
      message: '这是旧版 glTF 二进制格式（第 1 版）。',
      hint: '请用较新的导出工具重新导出为 glTF 2.0。',
    };
  }
  if (lower.includes('json content not found')) {
    return {
      message: '文件里找不到 glTF 的 JSON 段。',
      hint: '文件可能已损坏或没下载完整。请重新导出或重新复制一份。',
    };
  }
  if (lower.includes('dracoloader')) {
    return {
      message: '这个模型用了 Draco 几何压缩，本项目没有内置解码器。',
      hint: '请在导出工具里关闭 Draco 压缩后重新导出。',
    };
  }
  if (lower.includes('ktx2loader')) {
    return {
      message: '这个模型的贴图是 KTX2 压缩格式，本项目不支持。',
      hint: '请在导出工具里把贴图改回 PNG / JPEG 后重新导出。',
    };
  }
  if (lower.includes('meshoptdecoder')) {
    return {
      message: '这个模型用了 meshopt 压缩，本项目没有内置解码器。',
      hint: '请在导出工具里关闭 meshopt 压缩后重新导出。',
    };
  }
  if (lower.includes('primitive mode unsupported')) {
    return {
      message: '模型里有不支持的面片类型（可能是点云、线段或特殊拓扑）。',
      hint: '请在建模工具里只保留三角面 / 四边形面，重新导出。',
    };
  }
  if (lower.includes('unsupported item size in sparse') || lower.includes('sparse bufferattribute')) {
    return {
      message: '模型的顶点数据用了不支持的稀疏存储方式。',
      hint: '请在导出工具里关闭「稀疏访问器（sparse accessor）」优化后重新导出。',
    };
  }
  if (lower.includes('texture_webp')) {
    return {
      message: '模型的贴图是 WebP 格式，本项目不支持。',
      hint: '请在导出工具里把贴图改回 PNG / JPEG 后重新导出。',
    };
  }
  if (
    lower.includes('fetch') ||
    lower.includes('networkerror') ||
    lower.includes('failed to load resource') ||
    lower.includes('404') ||
    lower === 'error'
  ) {
    return {
      message:
        ext === 'gltf'
          ? '读取失败：这个 .gltf 需要的配套文件（.bin / 贴图）取不到。'
          : '读取失败，没能把文件读进内存。',
      hint:
        ext === 'gltf'
          ? '选文件时只能选一个，拿不到配套文件。请改导出为 .glb（单文件）。'
          : '若文件很大或位于移动硬盘/网络盘上，请先复制到本地再试。',
    };
  }

  const sizeNote = fileSize > 80 * 1024 * 1024 ? `（文件 ${(fileSize / 1048576).toFixed(0)} MB，偏大）` : '';
  return {
    message: raw.length > 0 ? `解析失败：${raw}${sizeNote}` : `解析失败，加载器没有给出原因${sizeNote}。`,
    hint: '可以先用在线 glTF 校验工具（如 gltf-validator）检查这份文件；导出时选「glTF 2.0 二进制（.glb）」通常最省事。',
  };
}

/**
 * 预检 `.obj` 文本（用于 BuildingNet 等外部建筑网格模型）。
 *
 * 检查文件中是否至少包含顶点行（`v `）与面片行（`f `），避免把空文件或 HTML 误传给 OBJLoader。
 */
export function inspectObjText(text: string | null): ExternalFileCheck {
  if (text === null) {
    return {
      ok: false,
      message: '读不出这个 .obj 文件的内容。',
      hint: '文件可能正被其它程序占用，或已被移动/删除。换一份文件再试。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  const hasVertex = /^\s*v\s+[-+\d.]/m.test(text);
  const hasFace = /^\s*f\s+\d+/m.test(text);
  if (!hasVertex || !hasFace) {
    return {
      ok: false,
      message: !hasVertex ? '这个 .obj 文件里没有找到顶点坐标（v）。' : '这个 .obj 文件里没有找到面片定义（f）。',
      hint: '请确认导入的是包含三角/多边形网格的 Wavefront .obj 文件，而不是纯材质（.mtl）或点云文件。',
      externalResources: [],
      unsupportedExtensions: [],
    };
  }

  return { ...emptyCheck(), ok: true };
}
