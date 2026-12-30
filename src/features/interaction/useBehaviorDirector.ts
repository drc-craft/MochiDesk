import { useLayoutEffect, useRef, useState } from 'react';
import { EVT, listen } from '../../services/events';
import { BehaviorDirector, type Signals } from './behaviorDirector';

type Input = Omit<Signals, 'foreground' | 'idleMs'>;

export function useBehaviorDirector(skinId: string | undefined, input: Input) {
  const [pose, setPose] = useState('idle_calm');
  const director = useRef(new BehaviorDirector());
  const context = useRef<Pick<Signals, 'foreground' | 'idleMs'>>({ foreground: 'other', idleMs: 0 });
  const update = useRef(() => {});

  useLayoutEffect(() => {
    if (!skinId) return;
    director.current = new BehaviorDirector();

    context.current = { foreground: 'other', idleMs: 0 };
    let active = true;
    const listener = listen(EVT.behavior_context, ({payload: [foreground, idleMs]}) => {
      if (!active) return;
      context.current = { foreground, idleMs };
      update.current();
    });
    const timer = window.setInterval(() => update.current(), 500);
    return () => {
      active = false;
      window.clearInterval(timer);
      void listener.then(off => off());
    };
  }, [skinId]);

  useLayoutEffect(() => {
    if (!skinId) return;
    update.current = () => {
      const date = new Date();
      setPose(director.current.step(performance.now(), date.getHours() * 60 + date.getMinutes(),
        { ...input, ...context.current }));
    };
    update.current();
  }, [skinId, input.audio, input.busy, input.dragging, input.feedback, input.privacy,
    input.dock, input.deepSleep, input.dizzy, input.quiet, input.thinking]);

  function touch(positive: boolean | number) {
    context.current.idleMs = 0;
    const key = director.current.touch(performance.now(), positive);
    update.current();
    return key;
  }
  return { pose, touch, peeking: pose === 'idle_peek' };
}
