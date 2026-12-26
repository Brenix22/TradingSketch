import { translate as uiText } from './i18n.ts';
import type { AlertInput, AlertAPI } from './alerts.ts';

export function alertAudio(api:AlertAPI,warn:(s:string)=>void) {
  let context:AudioContext|undefined, sample:AudioBuffer|undefined;
  const audio=()=>context??=new AudioContext();
  async function decode(data:Uint8Array) {
    const buffer=await audio().decodeAudioData(new Uint8Array(data).buffer);
    if (!buffer.duration || buffer.duration>30) throw Error(uiText('Выберите звук длительностью до 30 секунд.'));
    return buffer;
  }
  async function importFile(file:File) {
    if (file.size>5242880) throw Error(uiText('Максимальный размер файла — 5 МБ.'));
    const bytes=new Uint8Array(await file.arrayBuffer());
    const buffer=await decode(bytes);
    const snapshot=await api.run({op:'import',name:file.name,bytes});
    sample=buffer;
    return snapshot;
  }
  let next=0;
  async function play(sound:AlertInput['sound'],volume:number) {
    if (!volume||sound==='off') return;
    try {
      const ctx=audio();
      if (ctx.state!=='running') await ctx.resume();
      if (sound==='custom'&&!sample) {
        try {
          const bytes=await api.audio();
          if (!bytes) throw Error();
          sample=await decode(bytes);
        } catch { warn(uiText('Свой звук недоступен. Использован «Звон».')); }
      }
      const gain=ctx.createGain();
      gain.gain.value=volume/100;
      gain.connect(ctx.destination);
      // Stagger a burst without queuing an entire long file ahead of the next alert.
      const at=Math.max(ctx.currentTime,Math.min(next,ctx.currentTime+1));
      next=at+0.15;
      if (sound==='custom'&&sample) {
        const src=ctx.createBufferSource();
        src.buffer=sample;
        src.connect(gain);
        src.start(at);
      } else {
        const notes=sound==='pulse'?[660,660]:[1046.5,1318.51,1567.98];
        notes.forEach((hz,i)=>{
          const when=at+i*0.115;
          const tone=ctx.createOscillator(), envelope=ctx.createGain();
          tone.frequency.value=hz;
          envelope.gain.setValueAtTime(0,when);
          envelope.gain.linearRampToValueAtTime(0.26,when+0.009);
          envelope.gain.exponentialRampToValueAtTime(0.0001,when+0.55);
          tone.connect(envelope).connect(gain);
          tone.start(when);
          tone.stop(when+0.56);
        });
      }
    } catch { warn(uiText('Не удалось воспроизвести звук. Проверьте устройство вывода.')); }
  }
  return {play,importFile};
}
