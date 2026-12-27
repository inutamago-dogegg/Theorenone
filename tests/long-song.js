// 長い曲(32パート、200小節、51,200音)での手応えを測る。使い方: docs/tasks/fast-song.md
module.exports = async page => {
  return page.evaluate(async()=>{
 const names=["Keys","Bass","Pad","Strings","Bell","Guitar","Brass","Drums"];let s="tempo 120\nmeter 4/4\n";
 for(let t=0;t<32;t++){s+=`track T${t} {\n  instrument "${names[t%8]}"\n  mix 60 0 0 0\n`;for(let c=0;c<10;c++){s+=`  clip c${c} {\n    bars 4\n`;for(let i=0;i<32;i++)s+=`    at ${i}/8 ${["C","D","E","F","G","A","B"][(i*3+c+t)%7]}${3+t%3}:1/8\n`;s+="  }\n"}for(let b=0;b<50;b++)s+=`  at bar ${1+b*4} use c${b%10}\n`;s+="}\n"}
 const out={};const T=async(n,f)=>{const a=performance.now();let v=f();if(v?.then)await v;const m=performance.now();await new Promise(r=>requestAnimationFrame(()=>setTimeout(r,0)));out[n]=[Math.round(m-a),Math.round(performance.now()-a)]};
 await T("open",()=>{if(!setSong(s,"big"))throw Error("x "+document.querySelector("footer").innerText)});
 await T("parse",()=>parse(src));await T("select far",()=>select(20,30));await T("select back",()=>select(0,0));
 await T("draw",()=>draw());
 await T("vol edit",()=>update(src.replace("mix 60","mix 61")));
 await T("note edit",()=>update(src.replace("at 0/8 C3","at 0/8 E3"),true,true));
 await T("undo",()=>$("undo").click());
 out.notes=model.plan.notes.length;out.kb=Math.round(src.length/1024);out.nodes=document.querySelectorAll("*").length;return out});
};
