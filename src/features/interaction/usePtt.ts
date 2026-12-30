import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { CMD, invoke } from '../../services/commands';
import { EVT, listen, type PttEvent } from '../../services/events';

export function usePtt(send: (text:string)=>void, fill:(text:string)=>void, streaming:boolean) {
  const latest = useRef({send,fill,streaming});
  latest.current = {send,fill,streaming};
  const [event,setEvent] = useState<PttEvent>();
  const press = useRef<Promise<void> | null>(null);
  useEffect(() => {
    let live = true;
    const off = listen(EVT.ptt_state, ({payload:p}) => {
      if (!live) return;
      setEvent(p);
      if (p.phase === 'done' && p.text.trim()) {
        if (p.autoSend && !latest.current.streaming) latest.current.send(p.text);
        else {
          latest.current.fill(p.text);
          void invoke(CMD.set_chat_bar_open,{open:true});
        }
      }
    },{target:'main'});
    return () => { live=false; void off.then(fn=>fn()); };
  },[]);
  useEffect(() => {
    if (event?.phase !== 'error') return;
    const timeout = window.setTimeout(()=>setEvent(undefined),5000);
    return ()=>clearTimeout(timeout);
  },[event]);
  const busy = event?.phase === 'recording' || event?.phase === 'transcribing';
  const cancel = () => { void invoke(CMD.ptt_cancel); };
  const onPointerDown = (e:PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0 || busy || press.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const start = invoke(CMD.ptt_start);
    press.current = start;
    void start.catch(err=>setEvent({phase:'error',message:String(err)}));
  };
  const release = (e:PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary) return;
    const pending = press.current;
    press.current = null;
    void pending?.then(()=>invoke(CMD.ptt_stop_and_transcribe)).catch(()=>{});
  };
  return {event,busy,cancel,handlers:{onPointerDown,onPointerUp:release,onPointerCancel:release,onLostPointerCapture:release}};
}
