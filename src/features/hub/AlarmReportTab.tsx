import { CardTitle } from './HubIcon';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { invoke, CMD } from '../../services/commands';
import type { DailyStatsPayload, ReminderItem } from '../../types/pet';
import type { FlashFn } from './hubShared';

interface AlarmReportTabProps {
  reminders: ReminderItem[];
  setReminders: Dispatch<SetStateAction<ReminderItem[]>>;
  stats: DailyStatsPayload | null;
  flash: FlashFn;
}

/** 控制台「闹钟与日报」页签：每日专注统计、桌宠日报与定时提醒队列 */
export default function AlarmReportTab({
  reminders,
  setReminders,
  stats,
  flash,
}: AlarmReportTabProps) {
  const [newRemText, setNewRemText] = useState('');
  const [newRemTime, setNewRemTime] = useState('');
  const [quickRemInput, setQuickRemInput] = useState('');
  const [dailyReport, setDailyReport] = useState('');
  const [reportLoading, setReportLoading] = useState(false);

  const handleAddReminder = async () => {
    if (!newRemText.trim() || !newRemTime) return;
    const ts = Math.floor(new Date(newRemTime).getTime() / 1000);
    if (!Number.isFinite(ts) || ts <= Date.now() / 1000) {
      flash('请选择一个未来的时间点');
      return;
    }
    await invoke(CMD.add_reminder_manual, { triggerAtUnix: ts, text: newRemText.trim() });
    setNewRemText('');
    setReminders(await invoke(CMD.get_reminders));
    flash('⏰ 闹钟已添加');
  };

  const handleQuickAddMinutes = async (minutes: number) => {
    const ts = Math.floor(Date.now() / 1000) + minutes * 60;
    await invoke(CMD.add_reminder_manual, {
      triggerAtUnix: ts,
      text: `${minutes} 分钟提醒：记得歇一歇喝口水！`,
    });
    setReminders(await invoke(CMD.get_reminders));
    flash(`⏰ 已设定 ${minutes} 分钟后提醒`);
  };

  const handleQuickNaturalReminder = async () => {
    const raw = quickRemInput.trim();
    if (!raw) return;
    const created = await invoke(CMD.try_add_natural_reminder, { input: raw });
    if (!created) {
      flash('没识别出时间哦，试试“10分钟后提醒喝水”或“16:30开会”');
      return;
    }
    setQuickRemInput('');
    setReminders(await invoke(CMD.get_reminders));
    flash(`⏰ 已添加：${created.text}`);
  };

  const handleGenReport = async () => {
    setReportLoading(true);
    setDailyReport('');
    try {
      const text = await invoke(CMD.generate_daily_report);
      setDailyReport(text);
    } catch (e) {
      setDailyReport(`生成失败：${String(e)}`);
    } finally {
      setReportLoading(false);
    }
  };

  return (
    <>
      {stats && (
        <div className="grid grid-cols-3 gap-2.5">
          {[
            { label: '番茄专注', value: stats.pomodoroCount, unit: '个' },
            { label: '工作活跃', value: stats.codingMins, unit: '分' },
            { label: '摸鱼停留', value: stats.slackingMins, unit: '分' },
          ].map((card) => (
            <div
              key={card.label}
              className="rounded-2xl border hub-border hub-card p-3 text-center"
            >
              <div className="text-[10px] hub-muted">{card.label}</div>
              <div className="mt-1 text-xl font-black hub-link tabular-nums">
                {card.value}
                <span className="text-[10px] font-normal ml-0.5 hub-muted">
                  {card.unit}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border hub-border hub-card p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <CardTitle icon="memory">今日桌面日报</CardTitle>
          <button
            type="button"
            disabled={reportLoading}
            onClick={() => void handleGenReport()}
            className="px-3 py-1 rounded-xl text-xs font-bold hub-primary disabled:opacity-50 cursor-pointer"
          >
            {reportLoading ? '生成中…' : '让桌宠生成今日日报'}
          </button>
        </div>
        <div className="min-h-[54px] rounded-xl hub-card p-3 text-xs leading-relaxed hub-text whitespace-pre-wrap">
          {dailyReport || '点击右上角按钮，让桌宠结合你今天的桌面数据写一份毒舌又暖心的日报吧～'}
        </div>
      </div>

      <div className="rounded-2xl border hub-border hub-card p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <CardTitle icon="alarm">定时提醒队列</CardTitle>
          <div className="flex items-center gap-1.5 text-[10.5px]">
            {[5, 15, 25].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => void handleQuickAddMinutes(m)}
                className="px-2 py-0.5 rounded-lg border hub-border hub-tint hub-hover hub-link cursor-pointer"
              >
                +{m}分钟
              </button>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          <input
            value={quickRemInput}
            onChange={(e) => setQuickRemInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && void handleQuickNaturalReminder()}
            placeholder="快速新建：输入“10分钟后提醒喝水”或“16:30开会”回车"
            className="flex-1 rounded-lg hub-card border hub-border px-2.5 py-1.5 text-xs outline-none hub-focus"
          />
          <button
            type="button"
            onClick={() => void handleQuickNaturalReminder()}
            className="px-3 py-1 rounded-lg text-xs font-bold hub-primary cursor-pointer whitespace-nowrap"
          >
            快速创建
          </button>
        </div>
        <div className="flex gap-2">
          <input
            type="datetime-local"
            value={newRemTime}
            onChange={(e) => setNewRemTime(e.target.value)}
            className="rounded-lg hub-card border hub-border px-2 py-1 text-xs outline-none"
          />
          <input
            value={newRemText}
            onChange={(e) => setNewRemText(e.target.value)}
            placeholder="提醒内容（例如：站起来喝水）"
            className="flex-1 rounded-lg hub-card border hub-border px-2.5 py-1 text-xs outline-none"
          />
          <button
            type="button"
            onClick={() => void handleAddReminder()}
            className="px-3 py-1 rounded-lg text-xs font-bold hub-primary cursor-pointer"
          >
            添加
          </button>
        </div>
        <div className="space-y-1.5 max-h-36 overflow-y-auto thin-scroll">
          {reminders.length === 0 ? (
            <div className="text-[11px] hub-muted py-2 text-center">
              暂无待响闹钟（也可以直接在聊天框输入“20分钟后提醒我喝水”）
            </div>
          ) : (
            reminders.map((r) => (
              <div key={r.id} className="flex items-center gap-2 rounded-lg hub-card px-2.5 py-1.5 text-xs">
                <span className="hub-link tabular-nums shrink-0">
                  {new Date(r.triggerAtUnix * 1000).toLocaleString()}
                </span>
                <span className="flex-1 truncate">{r.text}</span>
                <button
                  type="button"
                  onClick={() =>
                    void invoke(CMD.delete_reminder, { id: r.id }).then(() =>
                      invoke(CMD.get_reminders).then(setReminders)
                    )
                  }
                  className="hub-danger hub-link-hover text-[11px] cursor-pointer"
                >
                  删除
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
