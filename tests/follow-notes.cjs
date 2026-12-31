const assert = require("node:assert/strict");
const {inputScroll} = require("../src/follow-notes.js");
const view = {scrollTop:100, scrollLeft:40, clientWidth:254, clientHeight:125};
const move = (rows, start=40, next=237) => inputScroll(view,rows,10,start,next);
assert.deepEqual(move([10,19]),{top:100,left:40});
assert.deepEqual(move([9],39.75,100),{top:70,left:39});
assert.deepEqual(move([20],41,237.25),{top:130,left:41});
assert.equal(move([0]).top,0);
assert.equal(move([9,18]).top,90);
assert.equal(move([11,20]).top,110);
assert.equal(move([2,25]).top,180);
assert.equal(move([25,2]).top,0);
assert.equal(move([],0,500).left,303);
assert.equal(move([],0,0).left,0);
for (const height of [1,6,14,20,36]) {
  const drums=[81,57,49,42,38,36];
  const rows=[42,36].map(p=>drums.indexOf(p));
  const roll={...view,clientHeight:25+5*height,scrollTop:0};
  for(const group of [rows,[0],[127],[0],rows]) {
    const result=inputScroll(roll,group,height,40,60);
    roll.scrollTop=result.top;
    for(const row of group) {
      assert(row*height>=result.top);
      assert((row+1)*height<=result.top+roll.clientHeight-25);
    }
    assert.deepEqual(inputScroll(roll,group,height,40,60),result);
  }
}
const fs=require("node:fs"), vm=require("node:vm");
const roll={...view,writes:0,scrollTo(left,top){this.writes++;this.scrollTop=top;this.scrollLeft=left}};
const enabled={checked:true};
const env={playing:false,followUntil:0,performance:{now:()=>10},rowHeight:10,zoom:960,
  pitchRow:p=>127-p,$:id=>id==="roll"?roll:enabled};
vm.runInNewContext(fs.readFileSync(require.resolve("../src/follow-notes.js"),"utf8"),env);
env.followInputNotes(240,300,[60]);
assert.equal(roll.writes,1);
assert.equal(roll.scrollTop,600);
env.followInputNotes(240,300,[60,61]);
assert.equal(roll.writes,1);
env.playing=true;
env.followInputNotes(0,10,[120]);
env.playing=false;
enabled.checked=false;
env.followInputNotes(0,10,[120]);
assert.equal(roll.writes,1);
enabled.checked=true;
// A wheel turn just before playing must not hide the note that was played.
env.followUntil=20;
env.followInputNotes(0,10,[120]);
assert.equal(roll.scrollTop,50);
assert.equal(roll.scrollLeft,0);
env.followUntil=0;
roll.scrollTop=600;
vm.runInNewContext("draggingRoll=true",env);
env.followInputNotes(0,10,[120]);
assert.equal(roll.scrollTop,600);
assert.equal(roll.writes,2);
// Exercise the actual step-entry handlers with only the score update and DOM stubbed.
const source=fs.readFileSync(require.resolve("../src/listening.js"),"utf8");
env.document={querySelectorAll:()=>[]};
const box={}, past=[], rest={}, line={style:{}};
const keyboardPlayIn={};
Object.assign(env,{tick:0,step:()=>240,Retake:{active:()=>true,trailing:()=>false},PlayAlong:{active:()=>false,clear(){}},box,past,localStorage:{},alternate:null,expanded:false,original:null,showA:false,
  review:false,listeningRange:null,repeatSelection:{clear(){}},p:{},c:{bars:4,end:0},
  model:{bar:3840,lines:[]},tr:{voice:"Keys",places:[]},chosenVoice:()=>"Keys",onlyHere:false,
  inputLength:()=>120,noteText:()=>"note",src:"initial",selected:-1,
  update(){past.push(env.src);env.src+=".";return true;},
  $:id=>({placePlayed:{},roll,playIn:enabled,keyboardPlayIn,rest,stepHead:line,editor:{open:false},
    undo:{click(){env.src=past.pop();box.undoInput(env.src);box.paintInput();}}})[id]});
vm.runInNewContext("draggingRoll=false;"+source.slice(source.indexOf("const enabled=$"),source.indexOf("const pads=")),env);
roll.scrollTop=0;
roll.scrollLeft=200;
roll.writes=0;
const firstKey=box.playIn(60,96);
assert.equal(roll.writes,1);
assert.equal(roll.scrollLeft,0);
const secondKey=box.playIn(62,96);
firstKey();
secondKey();
assert.equal(roll.writes,1);
assert.equal(line.style.left,"174px");
roll.scrollLeft=300;
roll.scrollTop=0;
assert(box.backstep());
assert.equal(line.style.left,"54px");
assert.equal(roll.scrollLeft,0);
assert.equal(roll.scrollTop,600);
assert.equal(roll.writes,2);
box.playIn(110,96)();
assert.equal(roll.scrollTop,150);
rest.onclick();
assert.equal(roll.scrollLeft,43);
roll.scrollLeft=300;
assert(box.backstep());
assert.equal(roll.scrollLeft,120);
env.auditioning=false;
env.status={};
const count=past.length;
enabled.checked=false;
enabled.onchange();
assert.equal(keyboardPlayIn.checked,false);

assert.equal(box.playIn(65,90,true),undefined);
enabled.checked=true;
enabled.onchange();
assert.equal(keyboardPlayIn.checked,true);

// While the song before the proposal is showing, played notes stay out.
env.original="before";
env.showA=true;
assert.equal(box.playIn(65,90,true),undefined);
assert.equal(past.length,count);
env.original=null;
env.showA=false;
const draft={value:"サビを直す",selectionStart:2,selectionEnd:3,selectionDirection:"forward"};
const replacement={focus(){env.document.activeElement=this;},
  setSelectionRange(...range){this.range=range;}};
env.document={querySelectorAll:()=>[],activeElement:draft};
const lookup=env.$;
env.$=id=>id==="prompt" ? (past.length===count ? draft : replacement) : lookup(id);
box.playIn(65,90,true)();
assert.equal(past.length,count+1);
assert.equal(env.document.activeElement,replacement);
assert.equal(replacement.value,draft.value);
assert.deepEqual(replacement.range,[2,3,"forward"]);
const workspace=fs.readFileSync(require.resolve("../src/workspace.js"),"utf8");
const mixer={ti:1,pi:3,selected:2,tick:4567,draws:0,
  select(i,j,keep){assert.equal(keep,true);mixer.ti=i;mixer.pi=j;mixer.selected=-1;mixer.draws++;}};
vm.runInNewContext(workspace.slice(workspace.indexOf("function selectMixerPart("),workspace.indexOf("function mixView(")),mixer);
mixer.selectMixerPart(1);
assert.deepEqual([mixer.pi,mixer.selected,mixer.tick,mixer.draws],[3,2,4567,0]);
mixer.selectMixerPart(0);
assert.deepEqual([mixer.ti,mixer.pi,mixer.selected,mixer.tick,mixer.draws],[0,0,-1,4567,1]);
console.log("follow-notes model OK");
if(process.argv.includes("--model-only")) return;

if(require("./app.cjs").standalone(module)) return;
const {chromium}=require("playwright");
(async()=>{
  const browser=await chromium.launch({channel:"msedge",args:["--mute-audio"]});
  try {
    const page=await browser.newPage();
    await page.goto(require("./app.cjs").url);
    for(const width of [980,1366]) for(const theme of ["urban","moon","indigo","fire"]) {
      await page.setViewportSize({width,height:800});
      await page.evaluate(t=>{
        if(t==="urban") delete document.documentElement.dataset.theme;
        else document.documentElement.dataset.theme=t;
        $("roll").scrollTop=0;
        zoomRows(rowHeight>=20?-1:1);
      },theme);
      const visible=async(count=1)=>assert(await page.evaluate(n=>{
        const r=$("roll"), b=r.getBoundingClientRect(), x=b.left+r.clientLeft, y=b.top+r.clientTop;
        const notes=[...$("noteLayer").children].slice(-n);
        const line=$("stepHead").getBoundingClientRect();
        return notes.length===n && line.left>=x+54 && line.right<=x+r.clientWidth+0.5 && notes.every(el=>{
          const a=el.getBoundingClientRect();
          return a.top>=y+25 && a.bottom<=y+r.clientHeight && a.left>=x+54 && a.left<x+r.clientWidth;
        });
      },count));
      await page.locator("#soundPads button").first().click();
      await visible();
      await page.evaluate(()=>{ $("roll").scrollTop=0; document.activeElement.blur(); });
      await page.keyboard.press("a");
      await visible();
      for(const pitches of [[24],[108],[36],[72,74]]) {
        await page.evaluate(ps=>{
          for(const p of ps) midiMessage({data:[144,p,96]});
          for(const p of ps) midiMessage({data:[128,p,0]});
        },pitches);
        await visible(pitches.length);
      }
      await page.evaluate(()=>{ $("roll").scrollTop=0; $("roll").scrollLeft=0; });
      await page.keyboard.press("Backspace");
      await visible();
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
