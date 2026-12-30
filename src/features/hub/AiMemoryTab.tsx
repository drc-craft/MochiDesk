import MemoryNotebook from './MemoryNotebook';
import { SaveBar, PersonaPreview } from './HubFeedback';
import { CardTitle } from './HubIcon';
import {changedKeyScope,keyHint,ProfileBar,Endpoint,current,update,button,field} from './Profiles';
import type {AiProfile} from '../../types/pet';
import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { AiConfig, MemoryItem } from '../../types/pet';
import { AI_GROUPS, AI_PRESETS, type FlashFn } from './hubShared';

interface AiMemoryTabProps {
  skinId: string;
  aiCfg: AiConfig;
  setAiCfg: Dispatch<SetStateAction<AiConfig>>;
  memories: MemoryItem[];
  setMemories: Dispatch<SetStateAction<MemoryItem[]>>;
  flash: FlashFn;
}

/** 控制台「AI 与记忆」页签：大模型连接配置与长期记忆库管理 */
export default function AiMemoryTab({
  skinId, aiCfg: saved,
  setAiCfg: commit,
  memories,
  setMemories,
  flash,
}: AiMemoryTabProps) {
  const [aiCfg, setAiCfg] = useState(saved);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [newMemory, setNewMemory] = useState('');
  const [memorySearch, setMemorySearch] = useState('');
  const [selectedMemIds, setSelectedMemIds] = useState<Set<string>>(new Set());
  const [editingMemId, setEditingMemId] = useState<string | null>(null);
  const [editingMemText, setEditingMemText] = useState('');
  const [confirmClearUnpinned, setConfirmClearUnpinned] = useState(false);
  const [dedupLoading, setDedupLoading] = useState(false);
  const [testStatus, setTestStatus] = useState('');

  useEffect(() => {
    setSelectedMemIds(new Set());
    setEditingMemId(null);
    setMemorySearch('');
    setNewMemory('');
    setConfirmClearUnpinned(false);
  }, [skinId]);

  const item = current(aiCfg.profiles);
  const patch = (p:Partial<AiProfile>) => setAiCfg({...aiCfg,profiles:update(aiCfg.profiles,p)});
  const saveAi = async () => {
    if (changedKeyScope(saved.profiles, aiCfg.profiles)) return flash(keyHint);
    try {
      await invoke(CMD.save_ai_config_cmd, { cfg: aiCfg });
      const result = await invoke(CMD.get_ai_config);
      commit(result);
      setAiCfg(prev => prev === aiCfg ? result : prev);
      flash('AI 配置已保存');
    } catch (e) { flash(String(e)); }
  };

  const runTestConn = async () => {
    setTestStatus('连接测试中…');
    try {
      const reply = await invoke(CMD.test_ai_connection, {
        baseUrl: item.baseUrl,
        apiKey: item.apiKey,
        model: item.model,
      });
      setTestStatus(`✅ 成功：${reply}`);
    } catch (e) {
      setTestStatus(`❌ ${String(e)}`);
    }
  };

  const memoryError = (error: unknown) => flash(String(error));
  const handleAddMemory = async () => {
    if (!newMemory.trim()) return;
    await invoke(CMD.add_memory, { content: newMemory.trim() });
    setNewMemory('');
    setMemories(await invoke(CMD.get_memories));
  };

  // 排序：置顶优先 + 最新在前
  const filteredMemories = useMemo(() => {
    const kw = memorySearch.trim().toLowerCase();
    return [...memories]
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return b.createdAt - a.createdAt;
      })
      .filter((m) => !kw || m.content.toLowerCase().includes(kw));
  }, [memories, memorySearch]);

  const allFilteredSelected =
    filteredMemories.length > 0 && filteredMemories.every((m) => selectedMemIds.has(m.id));

  const toggleSelectMem = (id: string) => {
    setSelectedMemIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedMemIds((prev) => {
        const next = new Set(prev);
        for (const m of filteredMemories) next.delete(m.id);
        return next;
      });
    } else {
      setSelectedMemIds((prev) => {
        const next = new Set(prev);
        for (const m of filteredMemories) next.add(m.id);
        return next;
      });
    }
  };

  const handleBatchDeleteMemories = async () => {
    const ids = Array.from(selectedMemIds);
    if (ids.length === 0) return;
    const removed = await invoke(CMD.batch_delete_memories, { ids });
    setSelectedMemIds(new Set());
    setMemories(await invoke(CMD.get_memories));
    flash(`🗑️ 已删除 ${removed} 条选中记忆`);
  };

  const handleClearUnpinned = async () => {
    const removed = await invoke(CMD.clear_unpinned_memories);
    setConfirmClearUnpinned(false);
    setSelectedMemIds(new Set());
    setMemories(await invoke(CMD.get_memories));
    flash(`🧹 已清空 ${removed} 条未置顶记忆`);
  };

  const handleTogglePin = async (id: string) => {
    await invoke(CMD.toggle_memory_pin, { id });
    setMemories(await invoke(CMD.get_memories));
  };

  const commitEditMemory = async () => {
    if (!editingMemId) return;
    const trimmed = editingMemText.trim();
    const id = editingMemId;
    setEditingMemId(null);
    if (!trimmed) return;
    await invoke(CMD.update_memory, { id, content: trimmed });
    setMemories(await invoke(CMD.get_memories));
    flash('✏️ 记忆已更新');
  };

  const handleAiDedupMemories = async () => {
    if (memories.filter(m => !m.pinned).length < 2) {
      flash('未置顶记忆不足 2 条，无需合并去重');
      return;
    }
    setDedupLoading(true);
    try {
      const before = memories.length;
      const cleaned = await invoke(CMD.dedup_memories_with_ai);
      setMemories(cleaned);
      setSelectedMemIds(new Set());
      flash(cleaned.length < before
        ? `AI 智能去重完成：${before} 条 → ${cleaned.length} 条`
        : cleaned.length === before
          ? `AI 已检查全部未置顶记忆，未发现重复项（共 ${before} 条）`
          : `整理期间新增了记忆，已保留（共 ${cleaned.length} 条）`);
    } catch (e) {
      flash(`❌ 去重失败：${String(e).slice(0, 72)}`);
    } finally {
      setDedupLoading(false);
    }
  };

  return (
    <>
      <div className="flex gap-2 text-xs">
        {['模型与连接', '她的小本本'].map((label, i) =>
          <button key={i} aria-pressed={memoryOpen === !!i} onClick={() => setMemoryOpen(!!i)}
            className={memoryOpen === !!i ? 'hub-primary px-3 py-1.5' : button}>{label}</button>)}
      </div>
      <div hidden={memoryOpen} className="rounded-2xl border hub-border hub-card p-4 space-y-3">
        <CardTitle icon="ai">AI 连接与人设</CardTitle>
        <ProfileBar set={aiCfg.profiles} change={profiles=>setAiCfg({...aiCfg,profiles})}
          blank={{id:'',name:'新大脑',baseUrl:'',apiKey:'',model:'',isVisionModel:false}}/>
        <div className="flex flex-wrap gap-3 items-center text-xs hub-tint rounded-xl p-3">
          服务商模板
          <select className={field} aria-label="服务商模板" value={AI_PRESETS.find(p => p.baseUrl === item.baseUrl)?.id ?? 'custom'}
            onChange={e => {
              const id = e.target.value;
              const p = AI_PRESETS.find(t => t.id === id)!;
              setTestStatus('');
              patch({ baseUrl: p.baseUrl, model: p.model, apiKey: '', isVisionModel: false });
            }}>
            {Object.entries(AI_GROUPS).map(([group, presets]) =>
              <optgroup key={group} label={group}>
                {presets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
              </optgroup>)}
          </select>
          <span className="hub-muted">应用模板会清空密钥 · 支持任意 OpenAI 兼容地址</span>
        </div>
        <Endpoint key={item.id} item={item} patch={patch}/>
        <label className="flex items-center gap-2 text-xs hub-text cursor-pointer">
          <input
            type="checkbox"
            checked={item.isVisionModel}
            onChange={(e) => patch({ isVisionModel: e.target.checked })}
          />
          当前模型支持 Vision 多模态（框选截屏直接传图，关闭则走 Windows 原生离线 OCR）
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="hub-muted">全局人设补充 · 适用于所有角色，当前角色的说话风格请到灵魂与性格调整</span>
          <textarea
            rows={2}
            value={aiCfg.customPersona}
            onChange={(e) => setAiCfg({ ...aiCfg, customPersona: e.target.value })}
            placeholder="例如：讲解 Rust 报错时尽量给极简示例…"
            className="rounded-lg hub-card border hub-border px-2.5 py-1.5 outline-none hub-focus resize-none"
          />
        </label>

        <PersonaPreview global={aiCfg.customPersona} />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void runTestConn()}
            className="px-3 py-1.5 rounded-xl text-xs border hub-border hub-card hub-hover cursor-pointer"
          >
            测试连接
          </button>
          <button
            type="button"
            onClick={() => void invoke(CMD.clear_chat_history).then(() => flash('已清空短期对话上下文')).catch(e => flash(String(e)))}
            className="px-3 py-1.5 rounded-xl text-xs border hub-border hub-muted hub-link-hover cursor-pointer"
          >
            清空上下文
          </button>
          {testStatus && <span className="text-[11px] hub-link truncate">{testStatus}</span>}
        </div>
      </div>

      {/* 长期记忆列表（搜索 / 置顶 / 行内编辑 / 批量管理 / AI 智能合并去重） */}
      {memoryOpen && skinId && <MemoryNotebook key={skinId} skin={skinId} flash={flash} />}
      <div hidden={!memoryOpen} className="rounded-2xl border hub-border hub-card p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle icon="memory">长期记忆 · {memories.length} 条</CardTitle>
          <span className="hub-muted text-xs">对话使用全部置顶和最近 25 条记忆</span>
          <button
            type="button"
            disabled={dedupLoading}
            onClick={() => void handleAiDedupMemories()}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold hub-primary hover:brightness-110 disabled:opacity-45 cursor-pointer"
          >
            {dedupLoading ? '整理中…' : 'AI 智能合并去重'}
          </button>
        </div>

        <div className="flex gap-2">
          <input
            value={newMemory}
            onChange={(e) => setNewMemory(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && void handleAddMemory().catch(memoryError)}
            placeholder="手动添加一条记忆，例如：我主要用 Rust + React 开发桌面应用"
            className="flex-1 rounded-lg hub-card border hub-border px-2.5 py-1.5 text-xs outline-none hub-focus"
          />
          <button
            type="button"
            onClick={() => void handleAddMemory().catch(memoryError)}
            className="px-3 py-1.5 rounded-lg text-xs font-bold hub-primary cursor-pointer"
          >
            新增
          </button>
        </div>

        {/* 搜索与批量工具栏 */}
        <div className="flex items-center gap-2 flex-wrap text-[11px]">
          <input
            value={memorySearch}
            onChange={(e) => setMemorySearch(e.target.value)}
            placeholder="搜索记忆关键词…"
            className="w-44 rounded-lg hub-card border hub-border px-2 py-1 text-[11px] outline-none hub-focus"
          />
          <label className="flex items-center gap-1.5 hub-text cursor-pointer">
            <input
              type="checkbox"
              checked={allFilteredSelected}
              onChange={toggleSelectAllFiltered}
            />
            全选
          </label>
          {selectedMemIds.size > 0 && (
            <button
              type="button"
              onClick={() => void handleBatchDeleteMemories().catch(memoryError)}
              className="px-2 py-1 rounded-lg hub-tint border hub-border hub-danger hub-hover cursor-pointer"
            >
              删除选中（{selectedMemIds.size}）
            </button>
          )}
          {!confirmClearUnpinned ? (
            <button
              type="button"
              onClick={() => setConfirmClearUnpinned(true)}
              className="ml-auto px-2 py-1 rounded-lg border hub-border hub-muted hub-link-hover hover:hub-border cursor-pointer"
            >
              清空未置顶
            </button>
          ) : (
            <div className="ml-auto flex items-center gap-1.5 rounded-lg hub-tint border hub-border px-2 py-0.5">
              <span className="hub-danger">确认清空所有未置顶记忆？</span>
              <button
                type="button"
                onClick={() => void handleClearUnpinned().catch(memoryError)}
                className="hub-danger font-bold underline cursor-pointer"
              >
                确认
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearUnpinned(false)}
                className="hub-text hub-link-hover cursor-pointer"
              >
                取消
              </button>
            </div>
          )}
        </div>

        <div className="space-y-1.5 max-h-48 overflow-y-auto thin-scroll">
          {filteredMemories.length === 0 ? (
            <div className="text-[11px] hub-muted py-2 text-center">
              {memorySearch.trim()
                ? '没有匹配关键词的记忆哦～'
                : '暂无记忆，聊天时提到你的习惯或项目，桌宠会自动记住哦～'}
            </div>
          ) : (
            filteredMemories.map((m) => {
              const isEditing = editingMemId === m.id;
              return (
                <div
                  key={m.id}
                  className={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs border ${
                    m.pinned
                      ? 'hub-tint hub-border'
                      : 'hub-card border-transparent'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={selectedMemIds.has(m.id)}
                    onChange={() => toggleSelectMem(m.id)}
                  />
                  <button
                    type="button"
                    onClick={() => void handleTogglePin(m.id).catch(memoryError)}
                    title={m.pinned ? '取消置顶' : '置顶核心记忆'}
                    className={`text-[12px] transition cursor-pointer ${
                      m.pinned ? 'opacity-100 scale-110' : 'opacity-35 hover:opacity-85'
                    }`}
                  >
                    {m.pinned ? '已置顶' : '置顶'}
                  </button>
                  {isEditing ? (
                    <input
                      autoFocus
                      value={editingMemText}
                      onChange={(e) => setEditingMemText(e.target.value)}
                      onBlur={() => void commitEditMemory().catch(memoryError)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) void commitEditMemory().catch(memoryError);
                        if (e.key === 'Escape') setEditingMemId(null);
                      }}
                      className="flex-1 rounded hub-card border hub-border px-1.5 py-0.5 text-xs hub-text outline-none"
                    />
                  ) : (
                    <span
                      onClick={() => {
                        setEditingMemId(m.id);
                        setEditingMemText(m.content);
                      }}
                      title="点击直接行内编辑"
                      className="flex-1 hub-text hub-link-hover cursor-text"
                    >
                      {m.content}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      void invoke(CMD.delete_memory, { id: m.id }).then(() =>
                        invoke(CMD.get_memories).then(setMemories)
                      ).catch(memoryError)
                    }
                    className="hub-danger hub-link-hover text-[11px] shrink-0 cursor-pointer"
                  >
                    删除
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
      <SaveBar dirty={JSON.stringify(saved) !== JSON.stringify(aiCfg)} save={saveAi} discard={() => setAiCfg(saved)} />
    </>
  );
}
