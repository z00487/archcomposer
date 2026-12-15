/**
 * L5 界面层 · 大模型设置面板
 *
 * **key 的存放位置是这个面板最需要解释的一件事。**
 *
 * 推荐用法是**这里什么都不填**：key 放在服务端环境变量（`LLM_API_KEY`）里，
 * 由本地代理（`scripts/llm-proxy.mjs`）在转发时才带上。这样 key 不会出现在
 * 浏览器、本地存储或 DevTools 的网络面板里。
 *
 * 因此输入框默认的提示语就是「留空即用服务端环境变量」，并且保存时会**明确告诉
 * 作者他填的这个 key 存在哪**——存在浏览器本地存储里，只在这台机器上有效。
 * 把这件事说清楚比藏起来好：作者知道自己在做什么，才不会在公用电脑上填 key。
 *
 * **模型名那一栏是自由输入 + 预设提示，不是「可选厂商」下拉框。** 这里必须讲清楚，
 * 否则作者会以为选了别家的模型名就换厂了：
 *   - 模型名是请求体里的一个字符串，由代理原样转发给上游，**本层不校验**；
 *   - 决定请求打到哪家的是代理的 `LLM_UPSTREAM`（服务端环境变量），不是这个框；
 *   - 所以「换厂商」= 改 upstream（服务端）+ 改模型名（这里），少改一个会拿到
 *     「模型不存在」。
 * 探活返回的 upstream 会显示在状态行里，就是为了让作者能当场核对这两者是否对得上。
 */
import type { SettingsStore } from '../../app/stores/stores.ts';
import { MODEL_PRESETS } from '../../app/llm/client.ts';
import { el, fill } from '../components/dom.ts';

export interface SettingsPanelDeps {
  settings: SettingsStore;
  onSave(patch: { endpoint?: string; model?: string; apiKey?: string; temperature?: number; timeoutMs?: number }): void;
  onProbe(): void;
}

export interface SettingsPanel {
  root: HTMLElement;
  render(): void;
}

export function createSettingsPanel(deps: SettingsPanelDeps): SettingsPanel {
  const endpointInput = el('input', { id: 'set-endpoint', class: 'studio-input', type: 'text', 'aria-label': '代理地址' }) as HTMLInputElement;

  // ★ 模型名用 `<datalist>` 而不是 `<select>`：这是「输入提示」不是「枚举」。
  //   用 select 会隐含一个错误承诺——「只能选这些」，而实际上任意 OpenAI 兼容
  //   模型名都能用（包括表里没有的、明天才发布的）。datalist 让下拉可用、
  //   同时保留自由输入。
  const modelListId = 'set-model-presets';
  const modelList = el('datalist', { id: modelListId });
  const modelInput = el('input', {
    id: 'set-model',
    class: 'studio-input',
    type: 'text',
    list: modelListId,
    autocomplete: 'off',
    placeholder: 'deepseek-flash',
    'aria-label': '模型名',
  }) as HTMLInputElement;
  const keyInput = el('input', {
    id: 'set-key',
    class: 'studio-input',
    type: 'password',
    placeholder: '留空 = 用服务端环境变量里的 key（推荐）',
    'aria-label': 'API key',
  }) as HTMLInputElement;
  const tempInput = el('input', {
    id: 'set-temp',
    class: 'studio-minutes',
    type: 'number',
    min: '0',
    max: '1.5',
    step: '0.1',
    'aria-label': '采样温度',
  }) as HTMLInputElement;
  const timeoutInput = el('input', {
    id: 'set-timeout',
    class: 'studio-minutes',
    type: 'number',
    min: '10',
    max: '300',
    step: '10',
    'aria-label': '请求超时（秒）',
  }) as HTMLInputElement;

  const saveButton = el('button', { id: 'set-save', class: 'apply-button', type: 'button', text: '保存设置' });
  const probeButton = el('button', { id: 'set-probe', class: 'quiet-button', type: 'button', text: '检测代理' });
  const statusHost = el('div', { id: 'set-status', class: 'set-status', role: 'status', 'aria-live': 'polite' });

  const root = el('section', { class: 'side-section studio-section' }, [
    el('div', { class: 'section-title' }, [
      el('strong', { text: '大模型设置' }),
      el('span', { class: 'live-label', text: 'LLM' }),
    ]),
    el('p', {
      class: 'muted small',
      text: '大模型用于生成解说草稿。没有配置时，生成会自动改用离线建筑知识表——功能照旧，只是内容更模板化。',
    }),
    el('label', { class: 'studio-field', for: 'set-endpoint' }, [el('span', { text: '代理地址' }), endpointInput]),
    el('p', { class: 'field-hint muted small', text: '默认 /api/llm，由 dev 服务器转发到上游。key 在服务端，不经浏览器。' }),
    modelList,
    el('label', { class: 'studio-field', for: 'set-model' }, [el('span', { text: '模型' }), modelInput]),
    el('p', {
      class: 'field-hint muted small',
      text: '可自由填写，下拉里是常用预设。不限于表里的名字——换厂商时改模型名之外，还要在服务端把 LLM_UPSTREAM 改成对应端点，否则请求仍打到原来那家。',
    }),
    el('label', { class: 'studio-field', for: 'set-key' }, [el('span', { text: 'API key' }), keyInput]),
    el('div', { class: 'studio-row' }, [
      el('label', { class: 'studio-inline', for: 'set-temp' }, [
        el('span', { text: '采样温度' }),
        tempInput,
      ]),
      el('label', { class: 'studio-inline', for: 'set-timeout' }, [
        el('span', { text: '超时（秒）' }),
        timeoutInput,
      ]),
    ]),
    el('p', {
      class: 'field-hint muted small',
      text: '填了 key 的话，它只保存在这台机器的浏览器本地存储里，不会写进任何工程文件。',
    }),
    el('div', { class: 'draft-actions' }, [saveButton, probeButton]),
    statusHost,
  ]);

  saveButton.addEventListener('click', () => {
    const temperature = Number(tempInput.value);
    const timeoutSec = Number(timeoutInput.value);
    deps.onSave({
      endpoint: endpointInput.value.trim() || '/api/llm',
      model: modelInput.value.trim() || 'deepseek-flash',
      apiKey: keyInput.value.trim(),
      temperature: Number.isFinite(temperature) ? Math.min(1.5, Math.max(0, temperature)) : 0.4,
      timeoutMs: Number.isFinite(timeoutSec)
        ? Math.round(Math.min(300, Math.max(10, timeoutSec)) * 1000)
        : 150000,
    });
  });

  probeButton.addEventListener('click', () => deps.onProbe());

  // ★ 预设**平铺**塞进 datalist，厂商名写在 option 的 label 里。
  //
  //   这里本来用的是 `<optgroup>`（分组更清楚），但 `<datalist>` 的内容模型
  //   只允许 option / 短语内容，**不含 optgroup**——规范不允许，Chrome 直接忽略，
  //   happy-dom 却照单全收。于是单元测试全绿、真实浏览器里分组没了。
  //   这与本项目前几个缺陷同性质：单看每层都对，错在规范与测试替身之间的差。
  //   平铺是规范允许的做法，两个环境行为一致。
  fill(
    modelList,
    MODEL_PRESETS.flatMap((preset) =>
      preset.models.map((name) => el('option', { value: name, label: `${name} · ${preset.provider}` })),
    ),
  );

  function render(): void {
    const state = deps.settings.get();
    // ★ 只在**未聚焦**时回写输入框。否则订阅触发的重绘会把作者正在输入的
    //   光标打断（关掉每一个键就重置一次），这是这类面板最常见的体验缺陷。
    if (document.activeElement !== endpointInput) endpointInput.value = state.llm.endpoint;
    if (document.activeElement !== modelInput) modelInput.value = state.llm.model;
    if (document.activeElement !== keyInput) keyInput.value = state.llm.apiKey;
    if (document.activeElement !== tempInput) tempInput.value = String(state.llm.temperature);
    if (document.activeElement !== timeoutInput) {
      timeoutInput.value = String(Math.round(state.llm.timeoutMs / 1000));
    }

    const tone = state.proxyReachable === null ? '' : state.proxyReachable && state.proxyHasKey ? 'ok' : 'warn';
    const notes = [el('p', { class: `set-note set-note-${tone || 'idle'}`, text: state.proxyNote })];

    // 探活成功时把「上游是谁、代理侧默认模型是谁」摆出来。
    // ★ 这一行是**给「换模型」这件事兜底**的：作者改了模型名却没改 LLM_UPSTREAM，
    //   界面会显示「上游：api.deepseek.com」而模型名写着 kimi-k3.1-pro——
    //   两行字摆在一起，错配当场就能看出来，不用等到调用失败去猜。
    if (state.proxyReachable && state.proxyUpstream) {
      notes.push(
        el('p', {
          class: 'set-note set-note-idle',
          text: `上游：${state.proxyUpstream}${state.proxyDefaultModel ? `　·　代理默认模型：${state.proxyDefaultModel}` : ''}`,
        }),
      );
    }

    fill(statusHost, notes);
  }

  return { root, render };
}
