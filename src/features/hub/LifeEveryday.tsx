import { useEffect, useState } from 'react';
import { emit, EVT, listen } from '../../services/events';
import type { Example } from '../interaction/lifeDirector';

export function LifeSummary({ skin }: { skin: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    let active = true;
    setText('');
    const subscription = listen(EVT.life_summary, ({ payload }) => {
      if (active && payload.skin === skin) setText(payload.text);
    });
    void subscription.then(() => active && void emit(EVT.request_life_summary));
    return () => {
      active = false;
      void subscription.then(off => off());
    };
  }, [skin]);
  return <p className="hub-link">此刻　{text || '等桌宠就绪…'}</p>;
}

export function LifeExamples({ pairs, onChange }: { pairs: Example[]; onChange: (value: Example[]) => void }) {
  return <details className="hub-solid rounded-xl p-3 space-y-3">
    <summary>示范对话 · {pairs.length} / 10</summary>
    <p className="hub-muted">每句最多 120 字。仅在你发起聊天时随本轮请求发送，留空列表即可关闭。</p>
    {pairs.map((pair, index) => <div key={index} className="flex items-end gap-2">
      {(['user', 'assistant'] as const).map(role =>
        <label key={role} className="grid gap-1 flex-1 min-w-0">
          {role === 'user' ? '你说' : '角色回答'} · {index + 1}
          <textarea rows={2} value={pair[role]} onChange={e =>
            onChange(pairs.map((item, i) => i === index ? { ...item, [role]: e.target.value } : item))} />
        </label>)}
      <button className="hub-danger" aria-label={'删除第 ' + (index + 1) + ' 组'}
        onClick={() => onChange(pairs.filter((_, i) => i !== index))}>删除</button>
    </div>)}
    <button className="hub-link" disabled={pairs.length >= 10}
      onClick={() => onChange([...pairs, { user: '', assistant: '' }])}>＋ 添加一组</button>
  </details>;
}
