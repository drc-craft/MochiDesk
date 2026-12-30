const unavailable = '本机离线语音不可用，请检查 Windows 语音包';

export async function playSpeech(
  result: {text:string;voice:string;speed:number},
  volume: number, current: ()=>boolean, started: ()=>void,
) {
  const engine = window.speechSynthesis;
  if (!engine) throw new Error(unavailable);
  if (!engine.getVoices().length) {
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  const play = (voice:SpeechSynthesisVoice) => new Promise<void>((resolve,reject)=>{
    const line = new SpeechSynthesisUtterance(result.text);
    line.voice = voice;
    line.lang = voice.lang;
    line.rate = result.speed;
    line.volume = volume;
    const timeout = window.setTimeout(()=>{
      if (current()) engine.cancel();
      reject(new Error(unavailable));
    },12000);
    line.onstart = ()=>{ clearTimeout(timeout); if (current()) started(); };
    line.onend = ()=>{ clearTimeout(timeout); resolve(); };
    line.onerror = ()=>{ clearTimeout(timeout); reject(new Error(unavailable)); };
    engine.speak(line);
  });
  if (!current()) return;
  const voices = engine.getVoices().filter(v=>v.localService);
  const voice = voices.find(v=>v.voiceURI===result.voice)
    ?? voices.find(v=>v.lang.startsWith('zh')) ?? voices[0];
  if (!voice) throw new Error('未找到本机离线语音，请安装 Windows 语音包');
  await play(voice);
}
