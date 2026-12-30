import { companion } from '../../services/windows';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { invoke, CMD } from '../../services/commands';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { EVT, listen } from '../../services/events';
import { parsePerformance } from './lifePrompt';
import { ttsPlayer } from '../audio/ttsPlayer';
import { offlineReply } from './offlineReply';
import { pickDialogue } from '../skin/dialogues';
import type {
  BubbleMessage,
  BubbleTone,
  PetStateKey,
  ShelfItem,
} from '../../types/pet';
import type { ShowBubbleOptions } from './useBubbleController';
import type { RuntimeBridge } from '../stage/usePetRuntime';

const HAPPY_DURATION_MS = 3800;

export function mapAiMoodToSprite(mood: string): PetStateKey | null {
  switch (mood.toLowerCase()) {
    case 'happy':
      return 'touch_happy';
    case 'proud':
      return 'proud_hips';
    case 'angry':
      return 'touch_angry';
    case 'shy':
      return 'sweet_reject';
    case 'star_eyes':
      return 'star_eyes';
    case 'thinking':
      return 'work_notebook';
    case 'sad':
      return 'sad_cry';
    case 'shock':
      return 'mouse_shock';
    default:
      return null;
  }
}

interface UsePetInteractionsOptions {
  isAiStreaming: boolean;
  setIsAiStreaming: (v: boolean) => void;
  setIsAiThinking: (v: boolean) => void;
  setAiMoodSprite: (v: PetStateKey | null) => void;
  setTtsEnabled: (v: boolean) => void;
  setMusicDanceEnabled: (v: boolean) => void;
  audioPlayingRef: MutableRefObject<boolean>;
  bubbleRefVal: MutableRefObject<BubbleMessage | null>;
  activeStreamIdRef: MutableRefObject<string | null>;
  activeStreamSourceRef: MutableRefObject<'chat' | 'chitchat'>;
  activeStreamKeepPoseRef: MutableRefObject<boolean>;
  showBubble: (text: string, tone: BubbleTone, durationMs: number, opts?: ShowBubbleOptions) => void;
  stopTts: () => void;
  stopTypewriter: () => void;
  bridgeRef: MutableRefObject<RuntimeBridge>;
}

/**
 * 桌宠交互业务流 Hook：
 * 集中管理 AI 流式对话/主动搭话、划词/双击复制快捷操作、OS/HTML 文件投喂与桌面小口袋、
 * 图片本地工具、快速提醒及托盘/音乐/语音快捷开关。
 */
export function usePetInteractions({
  isAiStreaming,
  setIsAiStreaming,
  setIsAiThinking,
  setAiMoodSprite,
  setTtsEnabled,
  setMusicDanceEnabled,
  audioPlayingRef,
  bubbleRefVal,
  activeStreamIdRef,
  activeStreamSourceRef,
  activeStreamKeepPoseRef,
  showBubble,
  stopTts,
  stopTypewriter,
  bridgeRef,
}: UsePetInteractionsOptions) {
  const [isFeedHovering, setIsFeedHovering] = useState(false);
  const [imgToolBusy, setImgToolBusy] = useState(false);
  const [doubleCopyPrompt, setDoubleCopyPrompt] = useState<string | null>(null);
  const [shelfItems, setShelfItems] = useState<ShelfItem[]>([]);

  const feedHoverActiveRef = useRef(false);
  const doubleCopyTimerRef = useRef<number | null>(null);
  const mealTriggeredDatesRef = useRef<Set<string>>(new Set());
  const lastLateNightToastRef = useRef(0);

  const refreshShelf = useCallback(() => {
    void invoke(CMD.get_shelf_items)
      .then(setShelfItems)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!companion) refreshShelf();
    if (!bridgeRef.current.director.available) {
      showBubble(pickDialogue('startup_greeting'), 'happy', 3200);
    }
  }, [bridgeRef, refreshShelf, showBubble]);

  // 生物钟彩蛋检查（午/晚餐与深夜催睡提醒）
  const checkBioClock = useCallback(
    (isFullscreenPaused: boolean) => {
      if (bridgeRef.current.director.available || isFullscreenPaused || bubbleRefVal.current?.protected) return;
      const now = new Date();
      const minutes = now.getHours() * 60 + now.getMinutes();
      const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      const isLunch = minutes >= 11 * 60 + 50 && minutes <= 12 * 60 + 30;
      const isDinner = minutes >= 17 * 60 + 50 && minutes <= 18 * 60 + 30;
      if (isLunch || isDinner) {
        const tag = `${dateKey}-${isLunch ? 'lunch' : 'dinner'}`;
        if (!mealTriggeredDatesRef.current.has(tag)) {
          mealTriggeredDatesRef.current.add(tag);
          bridgeRef.current.triggerP4('eat_rice', 6000);
          showBubble(pickDialogue('meal_time'), 'system', 6000);
        }
        return;
      }
      const isLateNight = minutes >= 30 && minutes <= 5 * 60;
      if (isLateNight && Date.now() - lastLateNightToastRef.current >= 30 * 60 * 1000) {
        lastLateNightToastRef.current = Date.now();
        bridgeRef.current.triggerP4('idle_yawn', 6000);
        showBubble(pickDialogue('late_night'), 'sleep', 6000);
      }
    },
    [bridgeRef, bubbleRefVal, showBubble]
  );

  const showDoubleCopyPrompt = useCallback((text: string) => {
    setDoubleCopyPrompt(text);
    if (doubleCopyTimerRef.current) window.clearTimeout(doubleCopyTimerRef.current);
    doubleCopyTimerRef.current = window.setTimeout(() => setDoubleCopyPrompt(null), 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (doubleCopyTimerRef.current) window.clearTimeout(doubleCopyTimerRef.current);
    };
  }, []);

  // 让猫猫搭句话（保持当前姿态不变，结合时段/听歌/随机记忆）
  const lastTurn = useRef<{ owner: RuntimeBridge['director']['brain']; text: string } | undefined>(undefined);
  const generation = useRef(0);
  useEffect(() => {
    const off = listen(EVT.chat_history_cleared, () => { lastTurn.current = undefined; });
    return () => { void off.then(remove => remove()); };
  }, []);
  const cancelChitchat = useCallback((skinChanged = false) => {
    generation.current++;
    if (skinChanged) lastTurn.current = undefined;
    if (!skinChanged && !bridgeRef.current.lifeEnabled && !activeStreamIdRef.current?.startsWith('life-')
        && activeStreamSourceRef.current !== 'chitchat') return;
    setAiMoodSprite(null);
    activeStreamIdRef.current = null;
    activeStreamKeepPoseRef.current = false;
    activeStreamSourceRef.current = 'chat';
    stopTypewriter();
    setIsAiThinking(false);
    setIsAiStreaming(false);
  }, [activeStreamIdRef, activeStreamKeepPoseRef, activeStreamSourceRef, bridgeRef, setAiMoodSprite,
    stopTypewriter, setIsAiThinking, setIsAiStreaming]);

  const triggerChitchat = useCallback(async (gate?: (sent: boolean) => boolean, care?: string) => {
    if (companion) return;
    const token = ++generation.current;
    if (isAiStreaming || (bridgeRef.current.lifeQuiet && !gate)) return;
    bridgeRef.current.lastInteractTsRef.current = Date.now();
    const ready = !!care || await invoke(CMD.ai_chat_ready).catch(() => true);
    if (!ready || token !== generation.current) {
      if (!ready && !gate && token === generation.current)
        showBubble('主动搭话需配置 API 或本地 Ollama。聊天框可以离线聊天。', 'system', 4000);
      return;
    }
    const ctx = care ? { timePeriod: '', randomMemories: [] } : await invoke(CMD.get_chitchat_context).catch(() => ({
      timePeriod: '此刻',
      randomMemories: [] as string[],
    }));
    if (token !== generation.current || activeStreamIdRef.current) return;
    // Automatic requests recheck their gate after IPC. Menu requests are explicit.
    if (gate && !gate(true)) return;
    const musicDesc = audioPlayingRef.current ? '对方正在听歌' : '目前安静没放歌';
    const memDesc =
      ctx.randomMemories.length > 0
        ? `随机想起的记忆：${ctx.randomMemories.join('；')}`
        : '暂时没有特定记忆';
    const prompt = care ?? `请主动跟室友搭一句话（20~45字，俏皮有梗、自然口语，可以是碎碎念或冷知识，不要刻意列举以下信息）：\n- 当前时段：${ctx.timePeriod}\n- 音频状态：${musicDesc}\n- ${memDesc}`;

    if (!care) stopTts();
    stopTypewriter();
    const { director } = bridgeRef.current;
    const lifeContext = director.prompt();
    const reqId = `${care ? 'life-care' : lifeContext ? 'life-chitchat' : 'chitchat'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    activeStreamIdRef.current = reqId;
    activeStreamSourceRef.current = 'chitchat';
    activeStreamKeepPoseRef.current = true;
    setIsAiThinking(false);
    setIsAiStreaming(true);

    try {
      await invoke(CMD.ai_chat_stream, {
        text: prompt,
        requestId: reqId, lifeContext, lifePersona: director.persona, bufferQuiet: true,
        imageDataUrl: null,
        saveToHistory: false,
      });
    } catch (e) {
      if (activeStreamIdRef.current !== reqId) return;
      stopTypewriter();
      setIsAiStreaming(false);
      activeStreamIdRef.current = null;
      activeStreamKeepPoseRef.current = false;
      setIsAiThinking(false);
      if (care) return;
      bridgeRef.current.triggerP1('sad_cry', 8000);
      showBubble(String(e), 'angry', 5200, { protected: true });
    }
  }, [
    activeStreamIdRef,
    activeStreamKeepPoseRef,
    activeStreamSourceRef,
    audioPlayingRef,
    bridgeRef,
    isAiStreaming,
    setIsAiStreaming,
    setIsAiThinking,
    showBubble,
    stopTts,
    stopTypewriter,
  ]);

  // 发送消息至 DeepSeek 流式大脑（先尝试离线正则识别一句话闹钟）
  const sendAiPrompt = useCallback(
    async (userText: string, imageDataUrl?: string | null, manualChat = false, { toolMode = false } = {}) => {
      if (companion) return;
      const token = ++generation.current;
      const trimmed = userText.trim();
      if (!trimmed && !imageDataUrl) return;

      if (!toolMode && !imageDataUrl && trimmed) {
        const created = await invoke(CMD.try_add_natural_reminder, {
          input: trimmed,
        }).catch(() => null);
        if (token !== generation.current) return;
        if (created) {
          bridgeRef.current.triggerP1('work_notebook', 2600);
          const timeStr = new Date(created.triggerAtUnix * 1000).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
          showBubble(
            `⏰ ${pickDialogue('reminder_set')}（${timeStr} · ${created.text}）`,
            'system',
            5000,
            { protected: true }
          );
          return;
        }
      }

      bridgeRef.current.lastInteractTsRef.current = Date.now();
      stopTts();
      stopTypewriter();
      const ready = await invoke(CMD.ai_chat_ready).catch(() => true);
      if (token !== generation.current) return;
      const director = bridgeRef.current.director;
      const owner = director.brain;
      if (!ready) {
        activeStreamIdRef.current = null;
        activeStreamKeepPoseRef.current = false;
        setIsAiStreaming(false);
        setIsAiThinking(false);
        setAiMoodSprite(null);
        if (toolMode || imageDataUrl || !manualChat) {
          showBubble('使用这项工具需先配置当前档位的 API Key 或本地 Ollama。', 'system', 5000, { protected: true });
          return;
        }
        const reply = offlineReply(trimmed, owner?.life.active_preset, director.snapshot()?.mood);
        const spoken = await invoke(CMD.offline_turn, { user: trimmed, reply: reply.text }).catch(() => reply.text);
        if (token !== generation.current || bridgeRef.current.director.brain !== owner) return;
        const intent = reply.intents.find(key => director.life?.intents[key]);
        director.engage();
        if (intent) director.perform('[ACTION:' + intent + ']', false);
        else bridgeRef.current.triggerP1(reply.sprite, HAPPY_DURATION_MS);
        showBubble(spoken, 'happy', 6000, { protected: true, offline: true });
        void ttsPlayer.speak(spoken, { source: 'chat' });
        lastTurn.current = { owner, text: trimmed + '\n' + spoken };
        return;
      }
      const previous = lastTurn.current?.owner === owner ? lastTurn.current?.text : undefined;
      const recent = manualChat && !toolMode ? [previous, trimmed].join('\n') : undefined;
      const lifeContext = director.prompt(manualChat, recent, toolMode);
      const reqId = `${lifeContext ? 'life-' : ''}chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeStreamIdRef.current = reqId;
      activeStreamSourceRef.current = 'chat';
      activeStreamKeepPoseRef.current = false;
      setIsAiStreaming(true);
      setIsAiThinking(true);
      setAiMoodSprite(null);
      showBubble('', 'happy', 0, {
        isAi: true,
        isThinking: true,
        isStreaming: true,
        protected: true,
      });

      try {
        const done = await invoke(CMD.ai_chat_stream, {
          toolMode, text: trimmed || '请帮我解读这张截图的内容。',
          requestId: reqId, lifeContext, lifePersona: director.persona, bufferQuiet: false,
          imageDataUrl: imageDataUrl ?? null,
          saveToHistory: true,
        });
        if (manualChat && !toolMode && token === generation.current && owner) {
          const spoken = parsePerformance(done.fullText, owner.life).text;
          lastTurn.current = { owner, text: trimmed + '\n' + spoken };
        }
      } catch (e) {
        if (activeStreamIdRef.current !== reqId) return;
        stopTypewriter();
        setIsAiStreaming(false);
        setIsAiThinking(false);
        setAiMoodSprite(null);
        activeStreamIdRef.current = null;
        bridgeRef.current.triggerP1('sad_cry', 8000);
        showBubble(String(e), 'angry', 5600, { protected: true });
      }
    },
    [
      activeStreamIdRef,
      activeStreamKeepPoseRef,
      activeStreamSourceRef,
      bridgeRef,
      setAiMoodSprite,
      setIsAiStreaming,
      setIsAiThinking,
      showBubble,
      stopTts,
      stopTypewriter,
    ]
  );

  // 快捷魔法胶囊（基于当前剪贴板）
  const handleQuickAction = useCallback(
    async (action: 'translate' | 'explain' | 'summarize', explicitText?: string) => {
      let content = explicitText?.trim() || '';
      if (!content) {
        const hist = await invoke(CMD.get_clipboard_history).catch(() => []);
        content = hist[0]?.text?.trim() || '';
      }
      if (!content) {
        showBubble('剪贴板里还没有文字呀，先复制一段再点我吧～', 'poke', 3200);
        return;
      }
      const prompt =
        action === 'translate'
          ? `请帮我把下面内容自然准确地翻译（中文翻英文，其他语言翻中文）：\n${content}`
          : action === 'explain'
            ? `请帮我用通俗简练的方式解读下面这段代码/报错，并给出修复建议：\n${content}`
            : `请帮我简洁总结并润色以下内容的核心要点：\n${content}`;
      void sendAiPrompt(prompt, undefined, true, { toolMode: true });
    },
    [sendAiPrompt, showBubble]
  );

  const runImageTool = useCallback(
    async (action: 'compress' | 'remove_bg', path: string) => {
      if (imgToolBusy) return;
      setImgToolBusy(true);
      const cmd = action === 'compress' ? CMD.compress_image_file : CMD.remove_image_solid_bg;
      try {
        const msg = await invoke(cmd, { path });
        bridgeRef.current.triggerStarBurst();
        bridgeRef.current.triggerP1('touch_happy', HAPPY_DURATION_MS);
        showBubble(`✨ ${msg}`, 'happy', 4800, { protected: true });
      } catch (e) {
        showBubble(`❌ 处理失败：${String(e)}`, 'angry', 5200, { protected: true });
      } finally {
        setImgToolBusy(false);
      }
    },
    [bridgeRef, imgToolBusy, showBubble]
  );

  // 处理 OS 文件拖放（支持 Shift 键收入「桌面小口袋」）
  const handleFeedFileDrop = useCallback(
    async (paths: string[]) => {
      if (!paths.length) return;
      const pack = paths.find(path => /\.mochipack$/i.test(path));
      if (pack) {
        try {
          const name = await invoke(CMD.import_mochipack, { path: pack });
          if (name) showBubble('已换上 ' + name, 'happy', 3200);
        } catch (error) { showBubble(String(error), 'system', 6000); }
        return;
      }
      const shiftHeld = await invoke(CMD.is_shift_pressed).catch(() => false);
      bridgeRef.current.replayJelly();
      bridgeRef.current.triggerStarBurst();
      bridgeRef.current.triggerP1(shiftHeld ? 'touch_happy' : 'eat_rice', HAPPY_DURATION_MS);

      if (shiftHeld) {
        const p = paths[0];
        const title = p.split(/[/\\]/).pop() || p;
        await invoke(CMD.add_shelf_item, { kind: 'file', title, content: p }).catch(() => {});
        refreshShelf();
        showBubble(pickDialogue('shelf_saved'), 'system', 3400);
        return;
      }

      try {
        const droppedPath = paths[0];
        void invoke(CMD.observe_main, { moment: 'feed' }).catch(() => {});
        void invoke(CMD.note_event, { kind: 'feed' }).catch(() => {});
        const info = await invoke(CMD.inspect_dropped_file, { path: droppedPath });
        if (info.kind === 'image' && info.width && info.height) {
          showBubble(
            `啊呜！这张图 ${info.width}×${info.height} (${info.sizeText})，需要我帮忙加工吗？`,
            'happy',
            12_000,
            { imageActionsPath: droppedPath, protected: true }
          );
        } else if (info.kind === 'code' && info.lines !== undefined) {
          showBubble(
            `嚼嚼…一共 ${info.lines} 行代码（${info.chars ?? 0} 字符），写得真扎实！`,
            'happy',
            5200,
            { protected: true }
          );
        } else {
          showBubble(
            pickDialogue('feed_drop', { name: info.name, size: info.sizeText }),
            'happy',
            4200
          );
        }
      } catch {
        showBubble('啊呜！这个小零食有点硬，不过谢谢投喂～', 'poke', 3200);
      }
    },
    [bridgeRef, refreshShelf, showBubble]
  );

  const dropDepsRef = useRef({ handleFeedFileDrop, showBubble });
  dropDepsRef.current = { handleFeedFileDrop, showBubble };

  useEffect(() => {
    let cancelled = false;
    if (companion) return;
    let unlistenDrop: (() => void) | undefined;
    getCurrentWindow()
      .onDragDropEvent((event) => {
        const { handleFeedFileDrop: onDropFiles, showBubble: notify } =
          dropDepsRef.current;
        const payload = event.payload;
        if (payload.type === 'enter' || payload.type === 'over') {
          if (!feedHoverActiveRef.current) {
            feedHoverActiveRef.current = true;
            setIsFeedHovering(true);
            if (!bubbleRefVal.current?.protected) {
              notify(pickDialogue('feed_hover'), 'happy', 2600);
            }
          }
        } else if (payload.type === 'leave') {
          feedHoverActiveRef.current = false;
          setIsFeedHovering(false);
        } else if (payload.type === 'drop') {
          feedHoverActiveRef.current = false;
          setIsFeedHovering(false);
          void onDropFiles(payload.paths);
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlistenDrop = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlistenDrop?.();
    };
  }, [bubbleRefVal]);

  const handleHtmlDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      if (!feedHoverActiveRef.current) {
        feedHoverActiveRef.current = true;
        setIsFeedHovering(true);
        if (!bubbleRefVal.current?.protected) {
          showBubble(pickDialogue('feed_hover'), 'happy', 2600);
        }
      }
    },
    [bubbleRefVal, showBubble]
  );

  const handleHtmlDragLeave = useCallback(() => {
    if (feedHoverActiveRef.current) {
      feedHoverActiveRef.current = false;
      setIsFeedHovering(false);
    }
  }, []);

  const handleHtmlDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      feedHoverActiveRef.current = false;
      setIsFeedHovering(false);
      const text = e.dataTransfer?.getData('text/plain');
      if (text && text.trim().length > 0) {
        bridgeRef.current.replayJelly();
        bridgeRef.current.triggerStarBurst();
        bridgeRef.current.triggerP1(e.shiftKey ? 'touch_happy' : 'eat_rice', HAPPY_DURATION_MS);
        if (e.shiftKey) {
          const title = text.trim().slice(0, 18);
          void invoke(CMD.add_shelf_item, { kind: 'text', title, content: text.trim() })
            .then(() => refreshShelf())
            .catch(() => {});
          showBubble(pickDialogue('shelf_saved'), 'system', 3200);
        } else {
          showBubble(`啊呜！一口吞掉 ${text.length} 个字符，有点甜～`, 'happy', 4200);
        }
      }
    },
    [bridgeRef, refreshShelf, showBubble]
  );

  const handleQuickReminder = useCallback(
    (mins: number) => {
      const ts = Math.floor(Date.now() / 1000) + mins * 60;
      void invoke(CMD.add_reminder_manual, {
        triggerAtUnix: ts,
        text: `${mins} 分钟提醒：起来喝口水歇歇眼睛吧～`,
      })
        .then(() => showBubble(`⏰ 已设好 ${mins} 分钟后的提醒啦～`, 'system', 4000))
        .catch(() => {});
    },
    [showBubble]
  );

  const handleToggleMusic = useCallback(() => {
    void invoke(CMD.get_full_settings)
      .then((cfg) => {
        const nextEnabled = !cfg.musicDanceEnabled || cfg.musicMode === 'off';
        setMusicDanceEnabled(nextEnabled);
        return invoke(CMD.update_settings, {
          cfg: {
            ...cfg,
            musicDanceEnabled: nextEnabled,
            musicMode: nextEnabled ? 'auto' : 'off',
          },
        }).then(() => {
          showBubble(nextEnabled ? '已开启听歌联动！' : '已关闭听歌联动', 'system', 2600);
        });
      })
      .catch(() => {});
  }, [setMusicDanceEnabled, showBubble]);

  const handleToggleTtsEnabled = useCallback(() => {
    void invoke(CMD.toggle_tts_enabled)
      .then((enabled) => {
        setTtsEnabled(enabled);
        if (!enabled) stopTts();
      })
      .catch(() => {});
  }, [setTtsEnabled, stopTts]);

  const handleHideToTray = useCallback(() => {
    void invoke(CMD.set_interactive_lock, { locked: false }).catch(() => {});
    void invoke(CMD.hide_actors).catch(() => {});
  }, []);

  const handleDoubleCopyMouseEnter = useCallback(() => {
    if (doubleCopyTimerRef.current) window.clearTimeout(doubleCopyTimerRef.current);
  }, []);

  const handleDoubleCopyMouseLeave = useCallback(() => {
    if (doubleCopyTimerRef.current) window.clearTimeout(doubleCopyTimerRef.current);
    doubleCopyTimerRef.current = window.setTimeout(() => setDoubleCopyPrompt(null), 2200);
  }, []);

  const handleDoubleCopyAction = useCallback(
    (action: 'translate' | 'explain' | 'summarize', text: string) => {
      setDoubleCopyPrompt(null);
      void handleQuickAction(action, text);
    },
    [handleQuickAction]
  );

  return {
    isFeedHovering,
    imgToolBusy,
    doubleCopyPrompt,
    shelfItems,
    refreshShelf,
    cancelChitchat,
    checkBioClock,
    showDoubleCopyPrompt,
    triggerChitchat,
    sendAiPrompt,
    handleQuickAction,
    runImageTool,
    handleHtmlDragOver,
    handleHtmlDragLeave,
    handleHtmlDrop,
    handleDoubleCopyMouseEnter,
    handleDoubleCopyMouseLeave,
    handleDoubleCopyAction,
    handleQuickReminder,
    handleToggleMusic,
    handleToggleTtsEnabled,
    handleHideToTray,
  };
}
