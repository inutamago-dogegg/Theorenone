// 参考曲の速さを、曲の終わりまで拍がずれない細かさで見つける。
const assert=require("assert"), fs=require("fs"), path=require("path");
function click(bpm,seconds,start=.2) {
  const pcm=new Float32Array(44100*seconds);
  for(let beat=0;;beat++) {
    const at=Math.round((start+beat*60/bpm)*44100);
    if(at+4000>pcm.length) return pcm;
    for(let i=0;i<4000;i++) pcm[at+i]+=(beat%4?.4:.9)*Math.sin(i*.09)*Math.exp(-i/700);
  }
}
const code=fs.readFileSync(path.join(__dirname,"../src/analysis.js"),"utf8");
function analyse(pcm) {
  let result;
  const self={postMessage(x){result=x;}};
  new Function("self",code)(self);
  self.onmessage({data:{left:pcm,right:pcm}});
  return result;
}
for (const bpm of [72,104,128,133,174,97.5]) {
  const seconds=60, found=analyse(click(bpm,seconds)), half=[.5,1,2].find(x=>Math.abs(found.bpm/x-bpm)<bpm*.02);
  assert(half,"BPM "+bpm+" → "+found.bpm);
  // 1分の終わりでも、ずれは30ミリ秒まで。
  assert(Math.abs(found.bpm/half-bpm)/bpm*seconds<=.03,"BPM "+bpm+" → "+found.bpm);
  const beat=60/found.bpm, gap=((found.offset-.2)%beat+beat)%beat;
  assert(Math.min(gap,beat-gap)<=.03,"拍の開始 "+bpm+" → "+found.offset);
}
// キックとスネアが2拍ごとでも、和音が変わる所を小節の頭にする。
for (const shift of [0,1,2,3]) {
  const bpm=104, beat=60/bpm, chords=[[57,60,64],[53,57,60],[48,52,55],[55,59,62]];
  const pcm=new Float32Array(44100*40);
  for (let i=0;i<pcm.length;i++) {
    const t=i/44100-.1, at=Math.floor(t/beat), local=t-at*beat;
    if (t<0) continue;
    for (const note of chords[Math.floor((at+4-shift)/4)%4]) pcm[i]+=.08*Math.sin(2*Math.PI*440*2**((note-69)/12)*t);
    pcm[i]+=((at-shift)%2 ? .3*Math.sin(local*9000) : .5*Math.sin(local*350))*Math.exp(-local*30);
  }
  const found=analyse(pcm);
  assert.deepEqual([found.bpm,found.meter],[104,4]);
  const bar=(found.offset-.1)/beat+found.downbeat-shift;
  assert(Math.abs(bar-Math.round(bar/4)*4)<.1,"小節の頭 "+shift+" → "+found.offset+" "+found.downbeat);
}
// 伸びる和音とベースに、切れ目の細かい刻みが重なった曲。拍の頭でない所が強くても、付点の長さを拍と取り違えない。
for (const bpm of [87,107,131,143]) for (const hits of [[0,3,6,10,12],[0,6,12],[2,6,10,14]]) {
  const step=60/bpm/4, pcm=new Float32Array(Math.round(44100*step*16*8)), chords=[[57,60,64],[53,57,60],[48,52,55],[55,59,62]];
  const add=(at,len,f)=>{ for (let i=Math.round(at*44100);i<Math.min(pcm.length,(at+len)*44100);i++) pcm[i]+=f(i/44100-at); };
  for (let k=0;k<16*8;k++) {
    const chord=chords[Math.floor(k/16)%4], at=k*step;
    if (k%16===0) add(at,step*16,t=>.12*Math.sin(2*Math.PI*440*2**((chord[0]-24-69)/12)*t));
    if (hits.includes(k%16)) for (const n of chord) add(at,step*2,t=>.09*Math.sin(2*Math.PI*440*2**((n-69)/12)*t)*Math.exp(-t*6));
    if (k%2===0) add(at,.05,t=>.07*Math.sin(t*50000)*Math.exp(-t*70));
    if (k%8===4) add(at,.2,t=>.2*Math.sin(t*9000)*Math.exp(-t*25));
    if (k%8===0) add(at,.3,t=>.4*Math.sin(t*350)*Math.exp(-t*20));
  }
  const found=analyse(pcm);
  assert([.5,1,2].some(x=>Math.abs(found.bpm/x-bpm)<.5),"重なった曲 "+bpm+" "+hits+" → "+found.bpm);
}
// 繰り返したい4小節だけを選んだ時も、4拍で数える。
{
  const pcm=new Float32Array(Math.round(44100*9.23));
  for (let i=0;i<pcm.length;i++) {
    const beat=60/104, t=i/44100, at=Math.floor(t/beat), local=t-at*beat;
    for (const note of [[57,60,64],[53,57,60],[48,52,55],[55,59,62]][Math.floor(at/4)%4])
      pcm[i]+=.08*Math.sin(2*Math.PI*440*2**((note-69)/12)*t);
    pcm[i]+=(at%2 ? .3*Math.sin(local*9000) : .5*Math.sin(local*350))*Math.exp(-local*30);
  }
  const found=analyse(pcm);
  // 9秒だけでは、速さは1ほどずれうる。
  assert.equal(found.meter,4);
  assert(Math.abs(found.bpm-104)<=1,"BPM "+found.bpm);
}
const long=click(104,240), before=performance.now();
assert.equal(analyse(long).bpm,104);
console.log("4分の曲 "+Math.round(performance.now()-before)+"ms");
