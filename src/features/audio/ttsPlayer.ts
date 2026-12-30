import { playSpeech } from './localSpeech';
import type {TtsProfile} from '../../types/pet';
export function localVoices(){
  return window.speechSynthesis?.getVoices().filter(v=>v.localService) ?? [];
}
import { invoke, CMD } from '../../services/commands';

export type TtsSource = 'theatre' | 'watch' | 'chat' | 'preview' | 'touch' | 'chitchat' | 'alarm' | 'passive';

export const EMOTION_PROMPTS = {
  happy: '请用开心甜美、可爱撒娇的少女语气说',
  angry: '请用有点生气、傲娇抗议的语气说',
  sleepy: '请用困倦软糯轻柔的语气说',
  alarm: '请用元气清脆、欢快提醒的语气说',
  chitchat: '请用灵动俏皮、自然随意的少女聊天语气说',
} as const;

export function mapMoodToEmotionPrompt(mood?: string | null): string {
  switch ((mood || '').toLowerCase()) {
    case 'happy':
    case 'star_eyes':
      return EMOTION_PROMPTS.happy;
    case 'angry':
      return EMOTION_PROMPTS.angry;
    case 'sad':
    case 'sleep':
      return EMOTION_PROMPTS.sleepy;
    case 'shy':
      return '请用害羞轻柔、有点小傲娇的少女语气说';
    case 'proud':
      return '请用得意洋洋、俏皮可爱的少女语气说';
    default:
      return '';
  }
}

interface SpeakOptions {
  emotionPrompt?: string;
  source?: TtsSource;
  theatreVoice?: string;
  commentaryProfileId?: string | null;
  ignoreMusic?: boolean;
  // 供控制台试听时临时覆盖参数，不污染全局配置
  override?: {
    profile?: TtsProfile;
    speed?: number;
    volume?: number;
  };
}

/**
 * 全局单例 TTS 语音播放器：
 * - 新语音触发自动打断上一句与在途请求；
 * - 支持音量调节、听歌自动避让静音（仅放行主动聊天与控制台试听）。
 */
class TtsPlayer {
  private audio: HTMLAudioElement | null = null;
  private isSpeaking = false;
  private watchEnd?: (played:boolean)=>void;

  stopTheatre() {
    if (this.source === 'theatre') this.stop();
  }

  async theatre(text: string, voice: string): Promise<void> {
    if (this.busy() || !this.enabled || this.lifeMute || !text.trim() ||
        (this.muteWhenMusic && this.isMusicPlaying)) return;
    await new Promise<void>(resolve => {
      const timer = window.setTimeout(() => this.stopTheatre(), 65000);
      void this.speak(text, { source:'theatre', theatreVoice:voice }, () => {
        window.clearTimeout(timer);
        resolve();
      });
    });
  }

  stopWatch() {
    if (this.source === 'watch' && this.watchEnd) this.stop();
  }

  async commentary(text:string, options:SpeakOptions):Promise<boolean> {
    if (this.lifeMute || !text.trim() || this.inFlight || this.isSpeaking || !this.enabled ||
        (this.muteWhenMusic && this.isMusicPlaying && !options.ignoreMusic)) return false;
    return new Promise(resolve => {
      const timer = window.setTimeout(() => this.stopWatch(), 65000);
      const finish = (played:boolean) => {
        window.clearTimeout(timer);
        resolve(played);
      };
      void this.speak(text, {...options, source:'watch'}, finish);
    });
  }
  private recording = false;

  setRecording(active: boolean) {
    this.recording = active;
    if (active) this.stop();
  }

  private lifeMute = false;
  private source?: TtsSource;

  setLifeMute(value: boolean) {
    this.lifeMute = value;
    if (value) this.stop();
  }

  private ownBridgeSeq?: number;
  ownsBridgeSpeech() {
    return this.ownBridgeSeq === this.playSeq && (this.isSpeaking || this.inFlight);
  }

  // A timed external line must never cancel audio that took over later.
  speakBridge(text: string, relayed = false) {
    if (this.isSpeaking || this.inFlight) return;
    const before = this.playSeq;
    void this.speak(text, { source: 'passive' });
    const owner = this.playSeq;
    if (!relayed && owner !== before) this.ownBridgeSeq = owner;
    if (owner !== before) return () => {
      if (owner === this.playSeq) this.stopPassive();
    };
  }

  stopPassive() {
    if (this.source === 'passive') this.stop();
  }

  private playSeq = 0;
  private inFlight = false;
  private lastNetRequestAt = 0;
  private enabled = false;
  private volume = 0.85;
  private muteWhenMusic = true;
  private isMusicPlaying = false;
  private speakingListeners = new Set<(speaking: boolean) => void>();

  private emitSpeaking(val: boolean): void {
    this.isSpeaking = val;
    if (!val) {
      this.watchEnd?.(false);
      this.watchEnd = undefined;
    }
    for (const fn of this.speakingListeners) fn(val);
  }

  busy() { return this.recording || this.inFlight || this.isSpeaking || !!this.watchEnd; }

  getIsSpeaking(): boolean {
    return this.isSpeaking;
  }

  subscribeSpeaking(fn: (speaking: boolean) => void): () => void {
    this.speakingListeners.add(fn);
    return () => {
      this.speakingListeners.delete(fn);
    };
  }

  configure(cfg: { enabled?: boolean; volume?: number; muteWhenMusic?: boolean }): void {
    if (cfg.enabled !== undefined) this.enabled = cfg.enabled;
    if (cfg.volume !== undefined && Number.isFinite(cfg.volume)) {
      this.volume = Math.max(0, Math.min(1, cfg.volume));
      if (this.audio) this.audio.volume = this.volume;
    }
    if (cfg.muteWhenMusic !== undefined) this.muteWhenMusic = cfg.muteWhenMusic;
  }

  setMusicPlaying(playing: boolean): void {
    this.isMusicPlaying = playing;
  }

  stop(): void {
    this.playSeq += 1;
    this.inFlight = false;
    window.speechSynthesis?.cancel();
    if (this.audio) {
      this.audio.pause();
      this.audio.currentTime = 0;
      this.audio.onplay = null;
      this.audio.onended = null;
      this.audio.onerror = null;
    }
    this.emitSpeaking(false);
  }

  async speak(text: string, opts: SpeakOptions = {}, onEnd?: (played:boolean)=>void): Promise<void> {
    const source: TtsSource = opts.source ?? 'passive';
    const isPreview = source === 'preview';
    const priority = isPreview || source === 'chat' || source === 'alarm'
      || (source === 'touch' && opts.emotionPrompt === EMOTION_PROMPTS.angry);

    if (!isPreview && (this.recording || this.lifeMute || !this.enabled)) return;
    if (!isPreview && source !== "chat" && source !== "alarm" && !(source==='watch' && opts.ignoreMusic) && this.muteWhenMusic && this.isMusicPlaying) return;
    if (!text.trim()) return;

    const now = Date.now();
    if (!priority && (this.inFlight || this.watchEnd ||
        (source !== 'watch' && source !== 'theatre' && now - this.lastNetRequestAt < 300))) return;

    // 自动打断上一句并锁定当前序号
    this.stop();
    this.source = source;
    this.watchEnd = onEnd;
    const mySeq = this.playSeq;
    const ended = () => {
      if (mySeq !== this.playSeq) return;
      this.watchEnd?.(true);
      this.watchEnd = undefined;
      this.emitSpeaking(false);
    };
    this.inFlight = true;
    this.lastNetRequestAt = now;

    try {
      const result = await invoke(CMD.synthesize_speech, {
        text,
        emotionPrompt: opts.emotionPrompt ?? null,
        profile:opts.override?.profile,
        theatreVoice:opts.theatreVoice,
        commentaryProfileId:opts.commentaryProfileId,
        speed: opts.override?.speed ?? null,
        isPreview, priority,
      });

      if (mySeq !== this.playSeq) return;

      if ('text' in result) {
        if (!result.text.trim()) { this.emitSpeaking(false); return; }
        await playSpeech(result, opts.override?.volume ?? this.volume,
          () => mySeq === this.playSeq, () => this.emitSpeaking(true));
        ended();
        return;
      }
      if (!this.audio) {
        this.audio = new Audio();
      }
      const audio = this.audio;
      const targetVol = opts.override?.volume ?? this.volume;
      audio.volume = Math.max(0, Math.min(1, targetVol));
      audio.src = `data:${result.mime};base64,${result.audio}`;
      audio.onplay = () => {
        if (mySeq === this.playSeq) this.emitSpeaking(true);
      };
      audio.onended = ended;
      audio.onerror = () => {
        if (mySeq === this.playSeq) this.emitSpeaking(false);
      };
      await audio.play();
    } catch (err) {
      if (mySeq === this.playSeq) this.emitSpeaking(false);
      if (isPreview) throw err;
    } finally {
      if (mySeq === this.playSeq) this.inFlight = false;
    }
  }
}

export const ttsPlayer = new TtsPlayer();
