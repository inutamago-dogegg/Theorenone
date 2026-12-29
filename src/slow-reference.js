// Both buffers use 44100 Hz. Only the playback node sees stretched time.
function referencePosition(live, cursor, elapsed) {
  const {a,b,rate,loop} = live;
  const offset = cursor - a + elapsed * rate;
  return a + (loop ? offset % (b-a) : Math.min(offset,b-a));
}

// Waveform-similarity overlap-add. Use one offset for all channels so the
// stereo image stays intact. Anchor each search to absolute time to avoid drift.
function* stretchReference(input, output, rate) {
  const hop = 1024, overlap = 512;
  const length = output[0].length, end = input[0].length;
  for (let at = 0; at < length; at += hop) {
    const target = Math.round(at * rate);
    const size = Math.min(hop + overlap, length-at, end);
    const high = Math.min(end-size,target+512);
    const low = Math.max(0,Math.min(target-512,high-512));
    let best = Math.min(target,high), error = Infinity;
    if (at && high > low) {
      const ch = Math.abs(input[1]?.[target] || 0) > Math.abs(input[0][target]) ? 1 : 0;
      const x = input[ch], y = output[ch];
      function search(first,last,step,stride) {
        for (let i=first; i<=last; i+=step) {
          let sum = 1e-12 * Math.abs(i-target);
          for (let j=0; j<Math.min(size,overlap); j+=stride)
            sum += (x[i+j]-y[at+j]) ** 2;
          if (sum < error) { error=sum; best=i; }
        }
      }
      search(low,high,4,8);
      error = Infinity;
      search(Math.max(low,best-4),Math.min(high,best+4),1,2);
    }
    for (let c=0; c<input.length; c++) {
      const x=input[c], y=output[c];
      for (let j=0; j<Math.min(hop+overlap,length-at); j++) {
        const sample=x[best+j%size];
        y[at+j] = at && j<overlap ? y[at+j]+(sample-y[at+j])*j/overlap : sample;
      }
    }
    yield at;
  }
}

function referenceSpeed(readout, change) {
  const speed=document.createElement("select"), cancel=document.createElement("button");
  speed.id="refSpeed";
  speed.setAttribute("aria-label","参考曲の速さ");
  for (const n of [100,75,50]) speed.add(new Option(n+"%",n));
  cancel.id="cancelSpeed";
  cancel.hidden=true;
  cancel.textContent="準備中・中止";
  readout.prepend(speed,cancel);
  let job=0, rate=1, audio;
  function reset() {
    job++;
    cancel.hidden=true;
    speed.value=String(rate*100);
    change(false);
  }
  cancel.onclick=reset;
  speed.onchange=async () => {
    speed.blur();
    const source=change(false), next=+speed.value/100, ticket=++job;
    const previous={rate,audio};
    if (!source || next===rate) return reset();
    cancel.textContent="準備中・中止";
    cancel.hidden=next===1;
    change(false);
    try {
      let result;
      if (next!==1) {
        await new Promise(resolve=>setTimeout(resolve,0));
        if (ticket!==job) return;
        result=new AudioBuffer({length:Math.round(source.length/next),
          numberOfChannels:source.numberOfChannels,sampleRate:source.sampleRate});
        const channels=b=>Array.from({length:b.numberOfChannels},(_,i)=>b.getChannelData(i));
        let start=performance.now();
        // Starting another Web Audio source can detach getChannelData views.
        const input=channels(source).map(channel=>channel.slice());
        for (const frame of stretchReference(input,channels(result),next)) {
          if (performance.now()-start<8) continue;
          cancel.textContent="準備 "+Math.floor(frame/result.length*100)+"%・中止";
          await new Promise(resolve=>setTimeout(resolve,0));
          if (ticket!==job) return;
          start=performance.now();
        }
      }
      rate=next;
      audio=result;
      cancel.hidden=true;
      change(true);
    } catch (e) {
      rate=previous.rate;
      audio=previous.audio;
      reset();
      notice("速さを変えられません。"+(e instanceof RangeError || e.name==="NotSupportedError"
        ? "音声を広げるメモリが足りません。" : "音声の変換に失敗しました。")+"現在の速さを保ちます");
    }
  };
  return {
    get rate(){return rate;},
    get audio(){return audio;},
    // 元の音が作り直された時に、同じ速さで広げ直す。
    refresh(){const next=rate; rate=1; audio=null; speed.value=String(next*100); speed.onchange();},
    reset(){rate=1; audio=null; reset();}
  };
}

function rangeTitle(ref) {
  const stamp=frame=>{
    const s=Math.floor(frame/44100);
    return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
  };
  return ref.rangeName || stamp(ref.a)+"〜"+stamp(ref.b);
}

function referenceMarks(readout,canvas,key,save,recall) {
  const wave=canvas.parentElement;
  const keep=document.createElement("button"), all=document.createElement("button");
  keep.id="keepRange";
  all.id="refMarks";
  all.textContent="残した範囲";
  all.hidden=true;
  $("refTone").before(keep,all);
  const menu=document.createElement("div");
  menu.id="rangeNames";
  menu.setAttribute("popover","auto");
  readout.append(menu);
  let left=0,right=0,busy=false,selected=false;
  function select(value) {
    const label=busy ? "保存中…" : "この範囲を保存";
    if (selected===value && keep.textContent===label) return;
    selected=value;
    keep.disabled=busy || !value;
    keep.textContent=label;
    keep.title=value ? "名前を付けて保存" : "波形をドラッグして範囲を選んでください";
    keep.setAttribute("aria-label",keep.textContent+(value ? "" : "（"+keep.title+"）"));
  }
  select(false);
  const refs=()=>Moments.all().filter(r=>key() && r.key===key());
  function close(){if(menu.matches(":popover-open")) menu.hidePopover();}
  function show(rows,edit=false) {
    close();
    menu.replaceChildren();
    for (let ref of rows) {
      const row=document.createElement("div");
      menu.append(row);
      function button(text,action) {
        const b=document.createElement("button");
        b.textContent=text;
        b.onclick=action;
        row.append(b);
      }
      let saving=false;
      async function update(input) {
        if (saving) return;
        saving=true;
        for (const el of row.children) el.disabled=true;
        try {
          const name=input?.value.trim();
          const result=input ? await Moments.rename(ref,name) : await Moments.remove(ref);
          if ("conflict" in result) {
            ref={...ref,mark:result.mark,rangeName:result.conflict};
            notice("ほかで「"+result.conflict+"」に変わっています。もう一度決定すると「"+name+"」にします");
          } else if (row.isConnected && menu.matches(":popover-open")) close();
          else notice(input ? "名前を変えました" : "範囲を消しました");
        } catch(e) {notice(e.message);}
        finally {
          saving=false;
          for (const el of row.children) el.disabled=false;
        }
      }
      if (edit) {
        const input=document.createElement("input");
        input.setAttribute("aria-label","範囲の名前");
        input.value=rangeTitle(ref);
        row.append(input);
        const done=()=>update(input);
        input.onkeydown=e=>{
          e.stopPropagation();
          if (e.key==="Enter" && !e.isComposing) done();
          if (e.key==="Escape") close();
        };
        button("決定",done);
      } else {
        button(rangeTitle(ref),()=>{close(); recall(ref);});
        button("名前を変える",()=>show([ref],true));
      }
      button("消す",()=>{
        if (confirm("「"+rangeTitle(ref)+"」の区間とメモを消しますか？ 元の音声は残ります。")) update();
      });
    }
    $("refOverflow").hidePopover();
    menu.showPopover();
    const rect=wave.getBoundingClientRect();
    menu.style.left=Math.max(4,Math.min(rect.left,innerWidth-menu.offsetWidth-6))+"px";
    menu.style.top=Math.max(4,Math.min(rect.bottom,innerHeight-menu.offsetHeight-6))+"px";
    menu.querySelector("input")?.select();
  }
  all.onclick=()=>show(refs());
  keep.onclick=async()=>{
    const expanded=$("refLane").classList.contains("expanded");
    busy=true;
    select(selected);
    try {
      const ref=await save(true);
      if (ref) {
        if (canvas.isConnected && wave.getClientRects().length &&
            (!expanded || $("refLane").classList.contains("expanded"))) show([ref],true);
        else notice("範囲を残しました");
      }
    } catch(e) { notice("範囲を残せませんでした。"+e.message); }
    finally {busy=false; select(selected);}
  };
  function draw(a=left,b=right) {
    left=a; right=b;
    wave.querySelectorAll(".refMark").forEach(el=>el.remove());
    const items=refs().sort((x,y)=>x.a-y.a);
    all.hidden=!items.length;
    const width=wave.clientWidth;
    if (!width || b<=a) return;
    const groups=[];
    for (const item of items) {
      if (item.b<=a || item.a>=b) continue;
      const x=Math.max(0,Math.min(width-24,width*(item.a-a)/(b-a)));
      if (!groups.length || x-groups.at(-1).x>=26) groups.push({x,rows:[]});
      groups.at(-1).rows.push(item);
    }
    groups.forEach(({x,rows},i)=>{
      const mark=document.createElement("button");
      mark.className="refMark";
      mark.style.left=x+"px";
      mark.style.width=Math.min(120,(groups[i+1]?.x ?? width)-x-1)+"px";
      mark.title=rows.map(rangeTitle).join(" / ");
      mark.textContent=rows.length===1 ? rangeTitle(rows[0]) : String(rows.length);
      mark.onclick=()=>rows.length===1 ? recall(rows[0]) : show(rows);
      mark.oncontextmenu=e=>{e.preventDefault(); show(rows);};
      wave.append(mark);
    });
  }
  const observer=new ResizeObserver(()=>draw());
  observer.observe(wave);
  return {select,draw,close,dispose(){close();observer.disconnect();}};
}

if (typeof module!=="undefined") module.exports={stretchReference,referencePosition,rangeTitle};
