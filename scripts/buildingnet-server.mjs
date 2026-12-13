/**
 * 本地 BuildingNet 数据集静态桥接中间件（供 Vite dev server 使用）
 *
 * 读取本地 `D:\Study\datasets\buildingnet`（可通过 `BUILDINGNET_DIR` 覆盖）：
 *   - GET /api/buildingnet/list?q=...&limit=40  → 列出可用建筑模型与大小
 *   - GET /api/buildingnet/asset/<relPath>     → 安全读取 OBJ / MTL / 贴图文件
 *   - GET /api/buildingnet/labels/<modelName>  → 从 component_labels.zip 按需解压标签 JSON
 */
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { inflateRawSync } from 'node:zlib';

const DEFAULT_DATASET_DIR = 'D:\\Study\\datasets\\buildingnet';

const FEATURED_MODELS = [
  'COMMERCIALcity_hall_mesh0527',
  'RELIGIOUSchurch_mesh0606',
  'COMMERCIALoffice_building_mesh0781',
  'COMMERCIALchurch_mesh3158',
  'COMMERCIALcastle_mesh0365',
  'COMMERCIALcastle_mesh2985',
  'RESIDENTIALoffice_building_mesh0391',
];

const MIME_BY_EXT = {
  '.obj': 'text/plain; charset=utf-8',
  '.mtl': 'text/plain; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function datasetPaths() {
  const root = process.env.BUILDINGNET_DIR || DEFAULT_DATASET_DIR;
  return {
    root,
    objDir: join(root, 'OBJ_MODELS'),
    labelZip: join(
      root,
      'BuildingNet_dataset_v1-20261009T064642Z-1-003',
      'BuildingNet_dataset_v1',
      'model_data',
      'obj',
      'component_labels.zip',
    ),
  };
}

let cachedCatalog = null;
let cachedZip = null;

function getCatalog(objDir) {
  if (cachedCatalog && cachedCatalog.dir === objDir) return cachedCatalog.items;
  if (!existsSync(objDir)) return null;

  const entries = readdirSync(objDir);
  const fileSet = new Set(entries);
  const items = [];
  for (const name of entries) {
    if (!name.toLowerCase().endsWith('.obj')) continue;
    const base = name.slice(0, -4);
    const full = join(objDir, name);
    let sizeBytes = 0;
    try {
      sizeBytes = statSync(full).size;
    } catch {
      continue;
    }
    items.push({
      name: base,
      sizeBytes,
      hasMtl: fileSet.has(`${base}.mtl`),
    });
  }

  const featuredOrder = new Map(FEATURED_MODELS.map((m, idx) => [m, idx]));
  items.sort((a, b) => {
    const fa = featuredOrder.get(a.name) ?? 9999;
    const fb = featuredOrder.get(b.name) ?? 9999;
    if (fa !== fb) return fa - fb;
    return a.sizeBytes - b.sizeBytes;
  });

  cachedCatalog = { dir: objDir, items };
  return items;
}

function getZipIndex(zipPath) {
  if (cachedZip && cachedZip.path === zipPath) return cachedZip;
  if (!existsSync(zipPath)) return null;

  const buf = readFileSync(zipPath);
  const minOffset = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const totalEntries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString('utf8');
    entries.set(name, { method, compressedSize, localOffset });
    offset += 46 + nameLen + extraLen + commentLen;
  }

  cachedZip = { path: zipPath, buf, entries };
  return cachedZip;
}

function readLabelFromZip(zipPath, modelName) {
  const zip = getZipIndex(zipPath);
  if (!zip) return null;
  const entry = zip.entries.get(`component_labels/${modelName}_label.json`);
  if (!entry) return null;

  const h = entry.localOffset;
  if (zip.buf.readUInt32LE(h) !== 0x04034b50) return null;
  const nameLen = zip.buf.readUInt16LE(h + 26);
  const extraLen = zip.buf.readUInt16LE(h + 28);
  const dataStart = h + 30 + nameLen + extraLen;
  const slice = zip.buf.subarray(dataStart, dataStart + entry.compressedSize);
  if (entry.method === 0) return slice.toString('utf8');
  if (entry.method === 8) return inflateRawSync(slice).toString('utf8');
  return null;
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function handleBuildingNetRequest(req, res, rawUrl) {
  const url = new URL(rawUrl || '/', 'http://127.0.0.1');
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/buildingnet')) return false;

  if (req.method !== 'GET') {
    sendJson(res, 405, { ok: false, error: '只支持 GET 请求' });
    return true;
  }

  const { objDir, labelZip } = datasetPaths();

  if (pathname === '/api/buildingnet/list') {
    const items = getCatalog(objDir);
    if (!items) {
      sendJson(res, 200, { ok: true, available: false, total: 0, models: [] });
      return true;
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const limit = Math.min(120, Math.max(1, Number(url.searchParams.get('limit') || 36)));
    const filtered = q ? items.filter((m) => m.name.toLowerCase().includes(q)) : items;
    sendJson(res, 200, {
      ok: true,
      available: true,
      total: items.length,
      models: filtered.slice(0, limit),
    });
    return true;
  }

  if (pathname.startsWith('/api/buildingnet/labels/')) {
    const modelName = decodeURIComponent(pathname.slice('/api/buildingnet/labels/'.length)).replace(/[^a-zA-Z0-9_.-]/g, '');
    if (!modelName) {
      sendJson(res, 400, { ok: false, error: '缺少模型名' });
      return true;
    }
    const jsonText = readLabelFromZip(labelZip, modelName);
    if (!jsonText) {
      sendJson(res, 404, { ok: false, error: '未找到该模型的标签 JSON' });
      return true;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(jsonText);
    return true;
  }

  if (pathname.startsWith('/api/buildingnet/asset/')) {
    const rel = decodeURIComponent(pathname.slice('/api/buildingnet/asset/'.length)).replace(/\\/g, '/');
    if (!rel || rel.includes('..')) {
      sendJson(res, 400, { ok: false, error: '非法路径' });
      return true;
    }
    const baseResolved = resolve(objDir);
    const target = resolve(baseResolved, rel);
    const basePrefix = baseResolved.endsWith(sep) ? baseResolved : baseResolved + sep;
    if (!target.toLowerCase().startsWith(basePrefix.toLowerCase())) {
      sendJson(res, 403, { ok: false, error: '路径越界' });
      return true;
    }

    const ext = extname(target).toLowerCase();
    const mime = MIME_BY_EXT[ext];
    if (!mime) {
      sendJson(res, 403, { ok: false, error: '不支持的文件扩展名' });
      return true;
    }
    if (!existsSync(target)) {
      sendJson(res, 404, { ok: false, error: '文件不存在' });
      return true;
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', mime);
    createReadStream(target).pipe(res);
    return true;
  }

  sendJson(res, 404, { ok: false, error: '未知端点' });
  return true;
}

export function buildingNetPlugin() {
  return {
    name: 'archcomposer-buildingnet-bridge',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        try {
          if (!handleBuildingNetRequest(req, res, req.url || '/')) next();
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err?.message ?? String(err) });
        }
      });

      const { objDir } = datasetPaths();
      server.config.logger.info(
        existsSync(objDir)
          ? `  ➜  BuildingNet 本地数据集：/api/buildingnet → 已挂载（${objDir}）`
          : '  ➜  BuildingNet 本地数据集：未检测到本地 OBJ_MODELS 目录（仅保留内置与文件导入）',
      );
    },
  };
}
