/**
 * 外部模型导入路径的单元测试（L2 · `runtime/model/`）
 *
 * **这个文件为什么存在**：导入这条路径原先只有一个「成功 / 失败」的出口，任何
 * 具体原因都消失在 `console.error` 里。重写之后它有了三层可断言的东西——
 * 文件预检（`external-file.ts`）、尺度归一化与资源释放（`normalize.ts`）、
 * 以及命名报告的一句话说结论（L3 的 `summarizeNameReport`）。
 *
 * **三条都是纯函数**，因此可以在 Node 下直接测，不需要 WebGL、不需要 DOM。
 * `three` 的 `Box3` 只做矩阵与包围盒运算，在 Node 下可用——本项目此前一直把
 * three 挡在 L3 之外，但 L2 的测试本来就可以用它（`vite.config.ts` 默认 node 环境
 * 说的是「领域层不需要 DOM」，不是「不能 import three」）。
 *
 * 测试的重点不是「函数被调用了」，而是**几个具体的、曾经会出错的地方**：
 *  - 预检拦下的必须是「注定失败」的情况，而不是把能用的模型也挡掉；
 *  - 归一化要真的把「33 米的城堡」变成「12 米的城堡」，且**重复导入同一个模型
 *    要得到同一个结果**（不能因为上一次的 scale 还留着而越缩越小）；
 *  - 错误翻译要对得上 `GLTFLoader` 真实会抛的字符串，而不是猜的；
 *  - 释放要真的释放掉几何与材质，而不是只把 mesh 移出场景。
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';

import {
  describeLoadFailure,
  fileExtension,
  inspectGlbBytes,
  inspectGltfJson,
  inspectGltfText,
  inspectObjText,
} from '../runtime/model/external-file.ts';
import {
  mapBuildingNetComponentName,
  parseBuildingNetLabelJson,
} from '../runtime/model/buildingnet.ts';
import {
  hoistObjNormals,
  parseMtlText,
  parseObjModel,
} from '../runtime/model/obj-loader.ts';
import { disposeModelTree, normalizeExternalModel } from '../runtime/model/normalize.ts';
import { summarizeNameReport, validateNames } from '../domain/naming/naming.ts';

// ── 造一个最小的合法 GLB：12 字节头 + JSON chunk ────────────────

function makeGlb(json: Record<string, unknown>): ArrayBuffer {
  const jsonText = JSON.stringify(json);
  const jsonBytes = new TextEncoder().encode(jsonText);
  // chunk 长度必须是 4 的倍数，用空格（0x20）补齐——这是 glTF 规范要求的填充字符
  const padded = new Uint8Array(Math.ceil(jsonBytes.length / 4) * 4).fill(0x20);
  padded.set(jsonBytes);

  const buffer = new ArrayBuffer(20 + padded.length);
  const view = new DataView(buffer);
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version
  view.setUint32(8, buffer.byteLength, true);
  view.setUint32(12, padded.length, true);
  view.setUint32(16, 0x4e4f534a, true); // 'JSON'
  new Uint8Array(buffer, 20).set(padded);
  return buffer;
}

const MINIMAL_GLTF = { asset: { version: '2.0' }, scenes: [{ nodes: [] }], nodes: [] };

// ── 扩展名 ──────────────────────────────────────────────────────

describe('导入：扩展名判定', () => {
  it('取小写扩展名，大小写不敏感', () => {
    expect(fileExtension('castle.glb')).toBe('glb');
    expect(fileExtension('Castle.GLB')).toBe('glb');
    expect(fileExtension('model.gltf')).toBe('gltf');
  });

  it('★ 没有扩展名 / 点在末尾 时返回空串，而不是把整个名字当成扩展名', () => {
    // 这两种情形若处理错，`.obj` 这类检查会拿到 'glb' 而放行一个 obj 文件
    expect(fileExtension('castle')).toBe('');
    expect(fileExtension('castle.')).toBe('');
    expect(fileExtension('.hidden')).toBe('hidden');
  });
});

// ── .gltf 文本预检 ──────────────────────────────────────────────

describe('导入：.gltf 的预检', () => {
  it('自包含的 .gltf（数据内嵌）放行', () => {
    const check = inspectGltfText(
      JSON.stringify({ ...MINIMAL_GLTF, buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }] }),
    );
    expect(check.ok).toBe(true);
  });

  it('★ 引用外部 .bin 的 .gltf 被拦下，并列出是哪些文件', () => {
    // 这是最常见的一次踩坑：作者从 Blender 导出时选了「.gltf + .bin + 贴图」，
    // 而浏览器文件框只给了一个文件。第一版会一路走到「读取失败」，
    // 现在在打开文件之前就说清了缺什么。
    const check = inspectGltfText(
      JSON.stringify({
        ...MINIMAL_GLTF,
        buffers: [{ uri: 'castle.bin' }],
        images: [{ uri: 'wood.png' }],
      }),
    );
    expect(check.ok).toBe(false);
    expect(check.message).toContain('castle.bin');
    expect(check.message).toContain('wood.png');
    // 建议必须指向「导出成 .glb」——只说「不支持」等于没说
    expect(check.hint).toContain('.glb');
    expect(check.externalResources).toEqual(['castle.bin', 'wood.png']);
  });

  it('不是 JSON 的 .gltf 被拦下，且不说「格式错误」这种无用的话', () => {
    const check = inspectGltfText('<html>404</html>');
    expect(check.ok).toBe(false);
    expect(check.message).toContain('JSON');
    expect(check.hint).toBeTruthy();
  });

  it('读不出内容（null）也给一条可读的原因，而不是落到兜底分支', () => {
    const check = inspectGltfText(null);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('读不出');
  });

  it('★ 用了 Draco 压缩的 .gltf 在读取阶段就被拦下（不必等解析器报错）', () => {
    const check = inspectGltfText(
      JSON.stringify({ ...MINIMAL_GLTF, extensionsRequired: ['KHR_draco_mesh_compression'] }),
    );
    expect(check.ok).toBe(false);
    expect(check.message).toContain('Draco');
    expect(check.unsupportedExtensions).toEqual(['KHR_draco_mesh_compression']);
  });
});

// ── .glb 字节预检 ───────────────────────────────────────────────

describe('导入：.glb 的预检', () => {
  it('最小合法 GLB 放行', () => {
    const check = inspectGlbBytes(makeGlb(MINIMAL_GLTF));
    expect(check.ok).toBe(true);
    expect(check.message).toBeNull();
  });

  it('★ 文件头不对的文件被拦下（把 .zip 改名成 .glb 是常见情形）', () => {
    const bytes = new Uint8Array(64);
    bytes.set([0x50, 0x4b, 0x03, 0x04]); // 'PK..' —— zip 的魔数
    const check = inspectGlbBytes(bytes.buffer);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('文件头');
    expect(check.hint).toContain('.glb');
  });

  it('glTF 1.0 的文件被明确说明是版本问题，而不是笼统的「格式错误」', () => {
    const buffer = makeGlb(MINIMAL_GLTF);
    new DataView(buffer).setUint32(4, 1, true);
    const check = inspectGlbBytes(buffer);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('glTF 1 版');
  });

  it('太小的文件被拦下（下载未完成的残留）', () => {
    const check = inspectGlbBytes(new ArrayBuffer(8));
    expect(check.ok).toBe(false);
    expect(check.message).toContain('太小');
  });

  it('chunk 长度越界的文件被拦下，不抛异常', () => {
    const buffer = makeGlb(MINIMAL_GLTF);
    new DataView(buffer).setUint32(12, 0xfffff, true); // 声称的 JSON 段比文件还大
    const check = inspectGlbBytes(buffer);
    expect(check.ok).toBe(false);
    expect(check.message).toContain('JSON');
  });

  it('★ .glb 里引用外部文件的异常文件也被拦下（否则表现是「加载成功、画面空白」）', () => {
    const check = inspectGlbBytes(makeGlb({ ...MINIMAL_GLTF, buffers: [{ uri: 'castle.bin' }] }));
    expect(check.ok).toBe(false);
    expect(check.message).toContain('castle.bin');
  });

  it('KTX2 贴图与 meshopt 压缩都被识别出来，并翻成中文名', () => {
    const ktx2 = inspectGlbBytes(makeGlb({ ...MINIMAL_GLTF, extensionsUsed: ['KHR_texture_basisu'] }));
    expect(ktx2.message).toContain('KTX2');
    const meshopt = inspectGlbBytes(makeGlb({ ...MINIMAL_GLTF, extensionsUsed: ['EXT_meshopt_compression'] }));
    expect(meshopt.message).toContain('meshopt');
  });

  it('inspectGltfJson：内嵌 uri（data:）不算外部资源', () => {
    const result = inspectGltfJson({
      buffers: [{ uri: 'data:application/octet-stream;base64,AAAA' }, { uri: 'real.bin' }],
    });
    expect(result.externalResources).toEqual(['real.bin']);
  });
});

// ── 错误翻译 ────────────────────────────────────────────────────

describe('导入：加载失败原因的中文化', () => {
  it('★ 逐条对得上 GLTFLoader 真的会抛的字符串（不是猜的）', () => {
    // 这些字符串直接抓自 node_modules/three/.../GLTFLoader.js 的 `throw new Error`
    const cases: Array<[string, string]> = [
      ['THREE.GLTFLoader: Unsupported glTF-Binary header.', '文件头'],
      ['THREE.GLTFLoader: Legacy binary file detected.', '第 1 版'],
      ['THREE.GLTFLoader: JSON content not found.', 'JSON'],
      ['THREE.GLTFLoader: setKTX2Loader must be called before loading KTX2 textures', 'KTX2'],
      ['THREE.GLTFLoader: setMeshoptDecoder must be called before loading compressed files', 'meshopt'],
      ['THREE.GLTFLoader: Primitive mode unsupported: 4', '面片类型'],
      ['THREE.GLTFLoader: Unsupported itemSize in sparse BufferAttribute.', '稀疏'],
    ];
    for (const [raw, expected] of cases) {
      const failure = describeLoadFailure('model.glb', new Error(raw), 1024);
      expect(failure.message).toContain(expected);
      // 每一条都必须给出「该怎么办」——只报错不给出路等于没帮上忙
      expect(failure.hint.length).toBeGreaterThan(0);
    }
  });

  it('★ 进度事件（没有 message 的 ProgressEvent）也能翻成人话，而不是空字符串', () => {
    // GLTFLoader 的 onError 在读取失败时给的是 ProgressEvent：`error.message` 是
    // undefined。第一版直接把它 console.error 掉，界面上只剩一句「请检查文件格式」。
    const failure = describeLoadFailure('model.glb', { type: 'error' }, 1024);
    expect(failure.message).toContain('读取失败');
    expect(failure.hint).toBeTruthy();
  });

  it('.gltf 读取失败时指向「缺配套文件」，而不是让作者去猜格式', () => {
    const failure = describeLoadFailure('castle.gltf', { type: 'error' }, 1024);
    expect(failure.message).toContain('配套文件');
    expect(failure.hint).toContain('.glb');
  });

  it('认不出的错误也带上原文与文件大小，而不是把原因吞掉', () => {
    const failure = describeLoadFailure('mystery.glb', new Error('某个没见过的解析错误'), 90 * 1048576);
    expect(failure.message).toContain('某个没见过的解析错误');
    expect(failure.message).toContain('90 MB');
    expect(failure.hint).toContain('glb');
  });
});

// ── 尺度归一化 ──────────────────────────────────────────────────

/** 造一棵「33 米高、底面在 y=0、平面中心在原点」的树，模拟 castle.glb 的尺度。 */
function tallTree(): THREE.Object3D {
  const root = new THREE.Object3D();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(32.2, 33.45, 29.5));
  mesh.position.y = 33.45 / 2; // 底面贴 y=0
  root.add(mesh);
  root.updateMatrixWorld(true);
  return root;
}

describe('导入：模型尺度归一化', () => {
  it('★ 33 米的模型被缩放到 12 米，且落在与内置厅堂同一量级', () => {
    const root = tallTree();
    const result = normalizeExternalModel(root, { targetMaxDimension: 12, groundY: -0.46 });

    expect(result.originalMaxDimension).toBeCloseTo(33.45, 1);
    expect(result.scale).toBeCloseTo(12 / 33.45, 3);

    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    expect(Math.max(size.x, size.y, size.z)).toBeCloseTo(12, 1);
  });

  it('★ 归一化后底面落在地面高度（模型不会埋进地里，也不会浮在空中）', () => {
    const root = tallTree();
    normalizeExternalModel(root, { targetMaxDimension: 12, groundY: -0.46 });
    const box = new THREE.Box3().setFromObject(root);
    expect(box.min.y).toBeCloseTo(-0.46, 3);
  });

  it('★ 归一化后平面中心回到原点（否则相机会对着一个空处）', () => {
    const root = new THREE.Object3D();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10));
    mesh.position.set(100, 5, -80);
    root.add(mesh);
    root.updateMatrixWorld(true);

    normalizeExternalModel(root, { targetMaxDimension: 12, groundY: -0.46 });
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(0, 3);
    expect(center.z).toBeCloseTo(0, 3);
  });

  it('★ 重复导入同一个模型得到同一结果（不因为上一次的 scale 还留着而越缩越小）', () => {
    // 这个断言锁的是一个真实会发生的 bug：`normalizeExternalModel` 改的是根节点
    // 自身的 scale/position，如果不清零就量尺寸，第二次调用会拿到
    // 「已经被缩放过」的包围盒，算出 1/33 的系数，于是每导入一次缩小一次。
    const first = normalizeExternalModel(tallTree(), { targetMaxDimension: 12 });
    const second = normalizeExternalModel(tallTree(), { targetMaxDimension: 12 });
    expect(second.scale).toBeCloseTo(first.scale, 6);
    expect(second.originalMaxDimension).toBeCloseTo(first.originalMaxDimension, 6);
  });

  it('尺寸本已合适的模型不被缩放（系数 ≈ 1）', () => {
    const root = new THREE.Object3D();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(12, 6, 8)));
    root.updateMatrixWorld(true);
    const result = normalizeExternalModel(root, { targetMaxDimension: 12 });
    expect(result.scale).toBeCloseTo(1, 2);
  });

  it('退化模型（没有几何）不报错、不产生 NaN', () => {
    const result = normalizeExternalModel(new THREE.Object3D(), { targetMaxDimension: 12 });
    expect(result.scale).toBe(1);
    expect(Number.isNaN(result.originalMaxDimension)).toBe(false);
  });
});

// ── 资源释放 ────────────────────────────────────────────────────

describe('导入：换模型时的资源释放', () => {
  it('★ 几何与材质都真的被 dispose（不只是从场景里摘掉）', () => {
    // 这个断言锁的是显存泄漏：three 的几何活在显存里，不归 JS 垃圾回收管。
    // `scene.remove()` 摘掉之后显存一点没还，换几次模型页面就会崩。
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshStandardMaterial();
    const root = new THREE.Object3D();
    root.add(new THREE.Mesh(geometry, material));

    let geometryDisposed = false;
    let materialDisposed = false;
    geometry.addEventListener('dispose', () => {
      geometryDisposed = true;
    });
    material.addEventListener('dispose', () => {
      materialDisposed = true;
    });

    const count = disposeModelTree(root);
    expect(count).toBe(1);
    expect(geometryDisposed).toBe(true);
    expect(materialDisposed).toBe(true);
  });

  it('材质上挂的贴图也一并释放（一张 4K 贴图比几何大得多）', () => {
    const texture = new THREE.Texture();
    const material = new THREE.MeshStandardMaterial({ map: texture });
    const root = new THREE.Object3D();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));

    let textureDisposed = false;
    texture.addEventListener('dispose', () => {
      textureDisposed = true;
    });

    disposeModelTree(root);
    expect(textureDisposed).toBe(true);
  });

  it('共享同一材质的多个 mesh 只释放一次（重复 dispose 会触发无谓的事件）', () => {
    const material = new THREE.MeshStandardMaterial();
    const root = new THREE.Object3D();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material));

    let events = 0;
    material.addEventListener('dispose', () => {
      events += 1;
    });
    disposeModelTree(root);
    expect(events).toBe(1);
  });

  it('多材质（数组）也全部释放，且返回值等于 mesh 数', () => {
    const a = new THREE.MeshStandardMaterial();
    const b = new THREE.MeshStandardMaterial();
    const root = new THREE.Object3D();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [a, b]);
    root.add(mesh);

    let disposed = 0;
    a.addEventListener('dispose', () => {
      disposed += 1;
    });
    b.addEventListener('dispose', () => {
      disposed += 1;
    });

    expect(disposeModelTree(root)).toBe(1);
    expect(disposed).toBe(2);
  });
});

// ── 命名报告的一句话说结论 ──────────────────────────────────────

describe('命名报告摘要：把「语义告警 26」压成一句话', () => {
  it('★ 五个 castle_* 构件得到「都不在词表内」，而不是「告警 26 条」', () => {
    // 这一条对着用户截图里的真实数据：castle.glb 在界面上显示「5 个构件 ·
    // 语义告警 26」。26 这个数字对作者毫无用处——它既不是 26 种问题，
    // 也没说该怎么办。摘要给出的类型词清单才是可行动的。
    const names = [
      'castle_body',
      'castle_gate_leaf_left',
      'castle_gate_leaf_left_1',
      'castle_gate_leaf_right',
      'castle_gate_leaf_right_1',
    ];
    const report = validateNames('castle', names);
    expect(names.length).toBe(5);

    const summary = summarizeNameReport(report);
    expect(summary.headline).toBe('5 个构件名都不在词表内');
    expect(summary.unknownKindWords).toEqual(['castle']);
    // 原始告警条数远大于「问题种类数」——这正是界面不该直接显示它的理由
    expect(report.warnings.length).toBeGreaterThan(summary.distinctWarnings.length);
  });

  it('全部合规时说合规，且不给类型词清单', () => {
    const report = validateNames('demohall', ['column_e__01', 'dougong_se__01']);
    const summary = summarizeNameReport(report);
    expect(report.warnings).toEqual([]);
    expect(summary.headline).toBe('2 个构件名全部符合命名规范');
    expect(summary.unknownKindWords).toEqual([]);
  });

  it('语法就不合的名字被单独计数（与「类型词不在词表内」是两回事）', () => {
    const report = validateNames('外部模型', ['Castle_Body', 'castle_body']);
    const summary = summarizeNameReport(report);
    // 首字母大写 → 不符合 §3.1 语法；castle_body 语法合规但类型词表外
    expect(summary.malformedCount).toBe(1);
    expect(summary.headline).toContain('1 个名字不符合命名规范');
    expect(summary.unknownKindWords).toEqual(['castle']);
  });

  it('多个不同类型的表外词全部列出，且不重复', () => {
    const report = validateNames('m', ['castle_body', 'tower_top', 'castle_gate']);
    const summary = summarizeNameReport(report);
    expect(summary.unknownKindWords).toEqual(['castle', 'tower']);
  });

  it('摘要不改动原报告（报告是 L3 的纯数据，下游还要按构件名去查）', () => {
    const report = validateNames('castle', ['castle_body']);
    const before = JSON.stringify(report);
    summarizeNameReport(report);
    expect(JSON.stringify(report)).toBe(before);
  });
});

describe('OBJ 预检与 BuildingNet 语义映射', () => {
  it('inspectObjText 放行包含顶点与面的合法 OBJ，拦下空文本与无面片文件', () => {
    expect(inspectObjText(null).ok).toBe(false);
    expect(inspectObjText('mtllib foo.mtl\n').ok).toBe(false);
    expect(inspectObjText('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n').ok).toBe(true);
  });

  it('parseBuildingNetLabelJson 只接受 0..31 整型标签字典', () => {
    expect(parseBuildingNetLabelJson('{"0": 1, "1": 12, "2": 4}')).toEqual({ '0': 1, '1': 12, '2': 4 });
    expect(parseBuildingNetLabelJson('[1,2,3]')).toBeNull();
    expect(parseBuildingNetLabelJson('{"0": 99}')).toBeNull();
  });

  it('mapBuildingNetComponentName 把 column/window/roof 等映射为合规 ArchComposer 节点名', () => {
    const labels = { '0': 1, '1': 12, '2': 2, '3': 4 };
    expect(mapBuildingNetComponentName('1', labels, 1)).toBe('column__01');
    expect(mapBuildingNetComponentName('2', labels, 12)).toBe('window__12');
    expect(mapBuildingNetComponentName('3', labels, 105)).toBe('roof_g1__05');
    expect(mapBuildingNetComponentName('0', labels)).toBe('bn_wall_0');
  });

  it('hoistObjNormals 与 parseObjModel 修复 vn 位于 f 之后的法线顺序并生成有限法线', () => {
    const objText = [
      'g wall_a',
      'v 0 0 0',
      'v 2 0 0',
      'v 2 2 0',
      'vt 0 0',
      'vt 1 0',
      'vt 1 1',
      'f 1/1/1 2/2/1 3/3/1',
      'vn 0 0 1',
    ].join('\n');

    const hoisted = hoistObjNormals(objText);
    expect(hoisted.indexOf('vn 0 0 1')).toBeLessThan(hoisted.indexOf('f 1/1/1'));

    const group = parseObjModel(objText);
    let meshCount = 0;
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      meshCount += 1;
      const normalAttr = obj.geometry.getAttribute('normal');
      expect(normalAttr).toBeDefined();
      for (let i = 0; i < normalAttr.count; i += 1) {
        const nx = normalAttr.getX(i);
        const ny = normalAttr.getY(i);
        const nz = normalAttr.getZ(i);
        expect(Number.isFinite(nx)).toBe(true);
        expect(Number.isFinite(ny)).toBe(true);
        expect(Number.isFinite(nz)).toBe(true);
        const len = Math.hypot(nx, ny, nz);
        expect(len).toBeCloseTo(1, 3);
      }
    });
    expect(meshCount).toBe(1);
  });

  it('parseMtlText 与 parseObjModel 保留多材质与漫反射贴图配置', () => {
    const loadedUrls: string[] = [];
    const fakeTextureLoader = {
      load(url: string) {
        loadedUrls.push(url);
        return new THREE.Texture();
      },
    } as unknown as THREE.TextureLoader;

    const mtlText = [
      'newmtl brick',
      'Kd 0.8 0.4 0.3 1.0',
      'd 1.0',
      'map_Kd ModelA/brick.jpg',
      'newmtl glass',
      'Kd 0.6 0.8 0.9 1.0',
      'd 0.35',
    ].join('\n');

    const mats = parseMtlText(
      mtlText,
      (p) => `/api/buildingnet/asset/${p}`,
      fakeTextureLoader,
    );
    expect(loadedUrls).toEqual(['/api/buildingnet/asset/ModelA/brick.jpg']);
    const brick = mats.get('brick')!;
    const glass = mats.get('glass')!;
    expect(brick).toBeDefined();
    expect(brick.side).toBe(THREE.DoubleSide);
    expect(brick.map).toBeInstanceOf(THREE.Texture);
    expect(brick.color.getHex()).toBe(0xffffff);
    expect(glass.transparent).toBe(true);
    expect(glass.opacity).toBeCloseTo(0.35, 3);

    const objText = [
      'g facade',
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'vt 0 0',
      'vt 1 0',
      'vt 1 1',
      'vt 0 1',
      'vn 0 0 1',
      'usemtl brick',
      'f 1/1/1 2/2/1 3/3/1',
      'usemtl glass',
      'f 1/1/1 3/3/1 4/4/1',
    ].join('\n');

    const group = parseObjModel(objText, {
      mtlText,
      resolveTextureUrl: (p) => `/api/buildingnet/asset/${p}`,
      textureLoader: fakeTextureLoader,
    });

    let foundMaterials: THREE.Material[] = [];
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh && Array.isArray(obj.material)) {
        foundMaterials = obj.material;
      }
    });
    expect(foundMaterials).toHaveLength(2);
    expect((foundMaterials[0] as THREE.MeshStandardMaterial).name).toBe('brick');
    expect((foundMaterials[1] as THREE.MeshStandardMaterial).name).toBe('glass');
  });
});
