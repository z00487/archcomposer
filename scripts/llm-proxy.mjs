import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PLACEHOLDER_KEYS = new Set(['sk-在此填入你的key', 'your-api-key']);

/** 解析 `.env` 文本，支持注释、引号与可选 `export ` 前缀。 */
export function parseEnvText(text) {
  const result = {};
  const cleaned = String(text ?? '').replace(/^\uFEFF/, '');
  for (const rawLine of cleaned.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const line = trimmed.replace(/^export\s+/, '');
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const end = value.indexOf(quote, 1);
      if (end > 0 && /^\s*(#.*)?$/.test(value.slice(end + 1))) {
        value = value.slice(1, end);
      }
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    result[key] = value;
  }
  return result;
}

function sanitizeApiKey(raw) {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (!val || PLACEHOLDER_KEYS.has(val.toLowerCase()) || PLACEHOLDER_KEYS.has(val)) return '';
  return val;
}

/** 读取项目根目录下的 `.env` 与 `.env.local`（后者覆盖前者）。 */
export function loadLocalEnv(rootDir = PROJECT_ROOT) {
  const merged = {};
  for (const name of ['.env', '.env.local']) {
    const filePath = join(rootDir, name);
    if (!existsSync(filePath)) continue;
    try {
      Object.assign(merged, parseEnvText(readFileSync(filePath, 'utf8')));
    } catch {
      // 文件不可读时忽略，避免阻断离线演示与其它测试
    }
  }
  return merged;
}

/**
 * 本地 LLM 代理（开发中间件 + 独立服务器，二者共用同一份处理逻辑）
 *
 * **这个文件的唯一职责是「把 API key 挡在浏览器之外」。**
 * 浏览器只跟同源的 `/api/llm` 说话；本进程读环境变量里的 key，转发给上游厂商。
 * 于是：
 *   - key 不出现在前端代码、本地存储、或 DevTools 的网络面板里；
 *   - 不受浏览器 CORS 限制（服务端到服务端没有同源策略）；
 *   - 没配 key 时明确回 501，前端据此走离线回退，而不是让作者等到超时。
 *
 * **两种用法**：
 *   1. `npm run dev` —— `vite.config.ts` 引本文件作为 dev 中间件（推荐，零额外进程）；
 *   2. `node scripts/llm-proxy.mjs` —— 独立起一个服务（供 `npm run preview` 或
 *      纯静态部署时用，端口由 LLM_PROXY_PORT 指定，默认 8787）。
 *
 * **安全立场**：
 *   - key 只从环境变量读，**不写日志、不回显**；
 *   - 只允许 POST（带 body）与 GET（探活），不给它当通用代理用的机会；
 *   - 上游地址由环境变量控制而不是由请求体控制——否则这个代理就成了
 *     「任何人都能用我们的 key 打任意地址」的 SSRF 跳板。
 */

/** 从环境变量读配置。每次调用都重读，便于改 .env 后重启即生效。
 *
 * **这个代理不绑定任何厂商**。它说的是 OpenAI 兼容的 Chat Completions 协议，
 * DeepSeek 只是**默认值**：换厂商只改 `LLM_UPSTREAM`（如 Kimi 的
 * `https://api.moonshot.cn/v1/chat/completions`），代码一行都不用动。
 * 模型名由请求体透传，也不在这里校验。
 */
export function readProxyConfig(env = process.env, rootDir = PROJECT_ROOT) {
  const source = env === process.env ? mergeEnv(loadLocalEnv(rootDir), env) : env;
  const apiKey = sanitizeApiKey(source.LLM_API_KEY) || sanitizeApiKey(source.DEEPSEEK_API_KEY);
  return {
    // LLM_API_KEY 是通用名，优先；DEEPSEEK_API_KEY 作为兼容别名保留。
    // 通用名优先是有意的：若同时存在（如换了厂商却留着旧变量），
    // 应该是作者新配的那个生效，而不是残留的旧 key。
    apiKey,
    upstream: source.LLM_UPSTREAM || 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: source.LLM_MODEL || 'deepseek-flash',
    timeoutMs: Number(source.LLM_TIMEOUT_MS || 150000),
  };
}

function mergeEnv(fileEnv, runtimeEnv) {
  const out = { ...fileEnv };
  for (const [k, v] of Object.entries(runtimeEnv)) {
    if (typeof v === 'string' && v.trim().length > 0) out[k] = v;
  }
  return out;
}

/** 读取请求体（Node 原生 http 的 IncomingMessage 不是流式的便利对象）。 */
function readBody(req, limitBytes = 1024 * 512) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/**
 * 把上游地址脱敏后再回给前端。
 *
 * **为什么不能原样回**：`LLM_UPSTREAM` 允许写成 `https://user:pass@host/v1/...`
 * 这种带凭据的形式（有些自建网关这么用）。原样回就把凭据送到了浏览器，
 * 而探活是个谁都能打的 GET。
 *
 * **为什么不能像之前那样整体替换成 `//***`**：那样把主机名也一起抹掉了，
 * 而主机名恰恰是作者最需要看到的信息——「我把模型名改成了 kimi，可上游还写着
 * api.deepseek.com」这种错配，看得见才能发现。所以这里只摘掉三样：
 * userinfo、query、以及 fragment，主机名与路径保留。
 */
export function maskUpstream(raw) {
  try {
    const u = new URL(raw);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
    }
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    // 不是合法 URL（环境变量写错了）时不做猜测，只截断长度
    return String(raw).slice(0, 120);
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // 同源请求其实用不到 CORS 头；打上是为了让「前端在另一个端口」这种
  // 开发布局也能用（如 vite 在 5173、代理在 8787）
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-llm-api-key');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.end(body);
}

/**
 * 处理一个 `/api/llm` 请求。
 *
 * 返回 `true` 表示「这个请求由我处理了」，`false` 表示「不是我管的路由」——
 * 后者让 vite 中间件可以把请求交回给静态资源服务。
 */
export async function handleLlmRequest(req, res, pathname) {
  if (!pathname.startsWith('/api/llm')) return false;

  if (req.method === 'OPTIONS') {
    sendJson(res, 204, {});
    return true;
  }

  const config = readProxyConfig();

  // ── 探活：界面用它在打开设置面板时显示「代理是否就绪」 ──
  //
  // ★ 只回「有没有配 key」这个布尔值，**绝不回显 key 本身**（哪怕是前缀）。
  //   回显前缀看起来贴心，实际是把凭据泄漏到了浏览器端。
  if (req.method === 'GET') {
    sendJson(res, 200, {
      ok: true,
      hasServerKey: Boolean(config.apiKey),
      upstream: maskUpstream(config.upstream), // 摘掉 userinfo/query，但**保留主机名**
      defaultModel: config.defaultModel,
    });
    return true;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: '只支持 GET（探活）与 POST（补全）' });
    return true;
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (err) {
    sendJson(res, 400, { ok: false, error: `请求体不是合法 JSON：${err.message}` });
    return true;
  }

  // key 的来源有两处，服务端环境变量**优先**（那是推荐路径）。
  // 请求头里的 key 只作为「没有代理配置」时的逃生口，并且不进日志。
  const headerKey = req.headers['x-llm-api-key'];
  const apiKey = config.apiKey || (typeof headerKey === 'string' ? headerKey.trim() : '');

  if (!apiKey) {
    sendJson(res, 501, {
      ok: false,
      error: '服务端没有配置 API key：请设置环境变量 LLM_API_KEY（或 DEEPSEEK_API_KEY，见 .env.example）后重启',
      hasServerKey: false,
    });
    return true;
  }

  // 组装上游请求。OpenAI 兼容格式（DeepSeek 遵循它）。
  const hasTools = Array.isArray(payload.tools) && payload.tools.length > 0;
  const body = {
    model: typeof payload.model === 'string' && payload.model ? payload.model : config.defaultModel,
    temperature: typeof payload.temperature === 'number' ? payload.temperature : 0.4,
    messages: [
      { role: 'system', content: String(payload.system ?? '') },
      { role: 'user', content: String(payload.user ?? '') },
    ],
    stream: false,
    ...(hasTools
      ? {
          tools: payload.tools,
          tool_choice: payload.toolChoice ?? 'auto',
        }
      : payload.jsonMode
        ? { response_format: { type: 'json_object' } }
        : {}),
  };

  const effectiveTimeoutMs =
    typeof payload.timeoutMs === 'number' && Number.isFinite(payload.timeoutMs)
      ? Math.min(300000, Math.max(5000, Math.round(payload.timeoutMs)))
      : config.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  try {
    const response = await fetch(config.upstream, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    const raw = await response.text();
    if (!response.ok) {
      // ★ 上游的错误正文原样透传（它通常写明是 key 无效还是额度不足），
      //   但**不包含我们发出去的 key**——它只在请求头里，不在响应里。
      sendJson(res, response.status, {
        ok: false,
        error: `上游返回 HTTP ${response.status}：${raw.slice(0, 400)}`,
        model: body.model,
      });
      return true;
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      sendJson(res, 502, { ok: false, error: `上游返回的不是 JSON：${raw.slice(0, 200)}` });
      return true;
    }

    const msg = parsed?.choices?.[0]?.message;
    const text = typeof msg?.content === 'string' ? msg.content : '';
    const toolCalls = Array.isArray(msg?.tool_calls)
      ? msg.tool_calls
          .map((tc) => ({
            id: typeof tc?.id === 'string' ? tc.id : undefined,
            name: typeof tc?.function?.name === 'string' ? tc.function.name : '',
            arguments:
              typeof tc?.function?.arguments === 'string'
                ? tc.function.arguments
                : JSON.stringify(tc?.function?.arguments ?? {}),
          }))
          .filter((tc) => tc.name)
      : undefined;

    if (typeof msg?.content !== 'string' && (!toolCalls || toolCalls.length === 0)) {
      sendJson(res, 502, {
        ok: false,
        error: `上游响应里既没有 message.content 也没有 tool_calls，实际结构：${JSON.stringify(parsed).slice(0, 300)}`,
      });
      return true;
    }

    sendJson(res, 200, {
      ok: true,
      text,
      ...(toolCalls && toolCalls.length > 0 ? { toolCalls } : {}),
      model: parsed?.model ?? body.model,
      usage: parsed?.usage ?? null,
    });
    return true;
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    sendJson(res, isAbort ? 504 : 502, {
      ok: false,
      error: isAbort
        ? `上游请求超时（${Math.round(effectiveTimeoutMs / 1000)} 秒）`
        : `请求上游失败：${err?.message ?? String(err)}`,
    });
    return true;
  } finally {
    clearTimeout(timer);
  }
}

/** Vite 插件：把 `/api/llm` 挂到 dev 与 preview server 上。 */
function attachProxy(server) {
  server.middlewares.use((req, res, next) => {
    const pathname = (req.url || '').split('?')[0];
    handleLlmRequest(req, res, pathname)
      .then((handled) => {
        if (!handled) next();
      })
      .catch((err) => {
        sendJson(res, 500, { ok: false, error: `代理内部错误：${err?.message ?? String(err)}` });
      });
  });
}

export function llmProxyPlugin() {
  return {
    name: 'archcomposer-llm-proxy',
    configureServer(server) {
      attachProxy(server);

      // 启动时把「有没有配 key」打出来——**只打布尔值，绝不打 key 本身**。
      const config = readProxyConfig();
      server.config.logger.info(
        config.apiKey
          ? '  ➜  LLM 代理：/api/llm → 已配置 API key（环境变量或 .env.local）'
          : '  ➜  LLM 代理：/api/llm → 未配置 API key，前端将回退到离线生成（在 .env.local 填入 LLM_API_KEY 即可热生效）',
      );
    },
    configurePreviewServer(server) {
      attachProxy(server);
    },
  };
}

// ── 独立运行：`node scripts/llm-proxy.mjs` ─────────────────────
//
// 用 `import.meta.url` 判断是不是被直接执行——被 import 时不启服务器。
if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  const { createServer } = await import('node:http');
  const port = Number(process.env.LLM_PROXY_PORT || 8787);
  const config = readProxyConfig();

  createServer((req, res) => {
    const pathname = (req.url || '').split('?')[0];
    handleLlmRequest(req, res, pathname)
      .then((handled) => {
        if (!handled) sendJson(res, 404, { ok: false, error: '只提供 /api/llm 这一个端点' });
      })
      .catch((err) => sendJson(res, 500, { ok: false, error: String(err) }));
  }).listen(port, () => {
    console.log(`LLM 代理已启动：http://127.0.0.1:${port}/api/llm`);
    console.log(config.apiKey ? '  API key：已配置（来自环境变量）' : '  API key：未配置 —— 请求会得到 501，前端会自动回退到离线生成');
    console.log('  提示：把界面设置里的代理地址改成这个地址即可使用。');
  });
}
