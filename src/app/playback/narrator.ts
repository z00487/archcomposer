/**
 * L4 应用层 · 创作者语音讲解合成器（Web Speech API 轻量封装）
 *
 * 在 Node / happy-dom / 无语音合成环境里自动安全退化为空操作；
 * 在桌面浏览器中优先选择中文语音（`zh-CN` / `zh`），随分镜播放同步朗读旁白。
 */
export interface Narrator {
  isSupported(): boolean;
  isEnabled(): boolean;
  setEnabled(enabled: boolean): void;
  isSpeaking(): boolean;
  speak(text: string, onEnd?: () => void): void;
  pause(): void;
  resume(): void;
  cancel(): void;
}

export function createSpeechNarrator(initialEnabled = true): Narrator {
  let enabled = initialEnabled;
  let speaking = false;
  let token = 0;

  const synth = (): SpeechSynthesis | null => {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
      return window.speechSynthesis ?? null;
    } catch {
      return null;
    }
  };

  function pickChineseVoice(s: SpeechSynthesis): SpeechSynthesisVoice | null {
    try {
      const voices = s.getVoices();
      return (
        voices.find((v) => v.lang.toLowerCase().startsWith('zh-cn')) ??
        voices.find((v) => v.lang.toLowerCase().startsWith('zh')) ??
        null
      );
    } catch {
      return null;
    }
  }

  return {
    isSupported(): boolean {
      return synth() !== null && typeof SpeechSynthesisUtterance !== 'undefined';
    },
    isEnabled(): boolean {
      return enabled;
    },
    setEnabled(next: boolean): void {
      enabled = next;
      if (!enabled) this.cancel();
    },
    isSpeaking(): boolean {
      const s = synth();
      return speaking && Boolean(s?.speaking);
    },
    speak(text: string, onEnd?: () => void): void {
      this.cancel();
      const clean = text.trim();
      const s = synth();
      if (!enabled || !clean || !s || typeof SpeechSynthesisUtterance === 'undefined') {
        onEnd?.();
        return;
      }
      const myToken = ++token;
      try {
        const utt = new SpeechSynthesisUtterance(clean);
        utt.lang = 'zh-CN';
        utt.rate = 1.04;
        const voice = pickChineseVoice(s);
        if (voice) utt.voice = voice;
        speaking = true;
        const finish = () => {
          if (myToken !== token) return;
          speaking = false;
          onEnd?.();
        };
        utt.onend = finish;
        utt.onerror = finish;
        s.speak(utt);
      } catch {
        speaking = false;
        onEnd?.();
      }
    },
    pause(): void {
      const s = synth();
      try {
        if (s?.speaking && !s.paused) s.pause();
      } catch {
        /* 忽略宿主语音合成异常 */
      }
    },
    resume(): void {
      const s = synth();
      try {
        if (s?.paused) s.resume();
      } catch {
        /* 忽略宿主语音合成异常 */
      }
    },
    cancel(): void {
      token += 1;
      speaking = false;
      const s = synth();
      try {
        if (s && (s.speaking || s.pending)) s.cancel();
      } catch {
        /* 忽略宿主语音合成异常 */
      }
    },
  };
}
