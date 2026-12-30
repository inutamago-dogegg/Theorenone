// 参考曲にしたMIDI。音符を見せ、鳴らす音を用意し、選んだ小節を自分の曲へ渡す。
// 音は小節のまとまりごとに作り、出来た所から参考曲の再生に使う。
const ReferenceScore = (() => {
  const colors = ["#1565a0","#b3541e","#6a4ca3","#2c7a4b","#a8326b","#6b6420","#23727d","#7a4a34"];
  const rate = 44100;
  const list = () => personalRecords.read("scoreReferences");

  // 消したパート、単独にしたパート、移調を譜面に反映する。ドラムは移調しない。
  function heard(source,song,muted,solo,shift = 0) {
    const lines = source.split("\n");
    song.tracks.forEach((t,i) => {
      const row = lines.findIndex((s,k) => k > t.row && k < t.end && /^\s*mix\s/.test(s));
      if (row >= 0) lines[row] = lines[row].replace(/^(\s*mix\s+\S+\s+\S+)\s+\S+\s+\S+/,"$1 "+(+muted.has(i))+" "+(+solo.has(i)));
      if (shift && !drumTrack(t))
        for (let k=t.row+1;k<t.end;k++) if (/^\s*at bar \d+ use /.test(lines[k])) lines[k] += " transpose="+shift;
    });
    return lines.join("\n");
  }

  // host: range() position() live() seek(秒) choose(開始,終了) changed() replay() notice(文)
  function setup(root,host) {
    root.innerHTML = `
      <div class="scoreRoll"><canvas tabindex="0" aria-label="参考曲の音符・左右キーで1小節移動・ドラッグで小節を選択"></canvas><i class="scoreNow"></i><i class="scoreDrag" hidden></i></div>
      <button class="scoreCopy"></button>
      <div class="scoreMarks" hidden><div class="scoreKept"></div></div>
      <progress hidden aria-label="音を用意しています"></progress>
      <div class="scoreParts"></div>`;
    const canvas = root.querySelector("canvas"), now = root.querySelector(".scoreNow"), drag = root.querySelector(".scoreDrag");
    const kept = root.querySelector(".scoreKept"), star = document.createElement("button");
    star.className = "scoreKeep";
    star.title = "この小節を残す";
    star.setAttribute("aria-label",star.title);
    const copy = root.querySelector(".scoreCopy"), size = document.createElement("span");
    size.className = "zoom";
    size.setAttribute("role","group");
    size.setAttribute("aria-label","参考曲の見える小節の数");
    size.innerHTML = '<button title="見える小節を増やす">−</button><i>↔</i><button title="見える小節を減らす">+</button>';
    root.querySelector(".scoreRoll").append(size);
    const [less,more] = size.querySelectorAll("button");
    size.prepend(star);
    const progress = root.querySelector("progress"), parts = root.querySelector(".scoreParts");
    const g = canvas.getContext("2d");
    const key = document.createElement("select");
    key.id = "refKey";
    key.title = "移調(半音)";
    key.setAttribute("aria-label","参考曲の移調");
    for (let n=12;n>=-12;n--) key.add(new Option("移調 "+(n > 0 ? "+" : "")+n,n));
    $("refSpeed").after(key);
    key.hidden = true;
    key.onchange = () => {
      const before = score.shift;
      try { transpose(score,+key.value); }
      catch (e) { transpose(score,before); key.value = before; return host.notice(e.message); }
      const rows = list();
      personalRecords.save("scoreReferences",rows.map(r => r.id === score.id ? {...r,shift:score.shift} : r),rows);
      paint(true);
      host.changed();
      void render();
    };
    function transpose(own,shift) {
      const {notes} = parse(heard(own.source,own.song,new Set(),new Set(),shift)).plan, pitches = notes.map(n => n.pitch);
      Object.assign(own,{shift,notes,low:pitches.reduce((a,b) => Math.min(a,b))-1,high:pitches.reduce((a,b) => Math.max(a,b))+1});
    }
    let score, keys = 32, bars = 2, first = 1, painted = "", ticket = 0;

    const seconds = bar => score.time.seconds(score.song.grid.at(bar));
    const barAt = s => Math.max(1,Math.min(score.bars,Math.floor(score.song.grid.number(score.time.tick(s)+1e-6))));
    // 選んだ小節。何も選んでいなければ null。
    function chosen() {
      const [a,b] = host.range();
      if (a <= 0 && b >= score.buffer.length) return null;
      const from = barAt(a/rate+.002), to = Math.max(from+1,barAt(b/rate-.002)+1);
      return [from,to];
    }
    // 押そうとしている間は譜面をめくらない。書いてある小節と、押して入る小節を同じにする。
    // 押した後や、載せたまま聴いている時は、また曲に付いていく。
    let aimed = 0;
    const aiming = () => host.live() && performance.now() < aimed;
    for (const b of [copy,star]) {
      b.onpointermove = b.onpointerdown = () => { aimed = performance.now()+2000; };
      b.onpointerleave = () => { aimed = 0; };
      b.addEventListener("click",() => { aimed = 0; });
    }
    const target = () => chosen() ?? [first,Math.min(score.bars+1,first+bars)];

    function view() {
      const pick = chosen();
      const at = barAt(host.position());
      if (pick && pick[1]-pick[0] === bars) return pick;
      if (!aiming() && (at < first || at >= first+bars)) first = at-(at-1)%bars;
      return [first,first+bars];
    }
    function paint(force) {
      if (!score || !canvas.clientWidth) return;
      const [a,b] = view(), grid = score.song.grid, left = grid.at(a), right = grid.at(b);
      const width = canvas.clientWidth, height = canvas.clientHeight, scale = devicePixelRatio || 1;
      const audible = i => score.solo.size ? score.solo.has(i) : !score.muted.has(i);
      const drums = score.song.tracks.every((t,i) => !audible(i) || drumTrack(t));
      keys = drums ? 58 : 32;
      const head = 18, x = tick => keys+(tick-left)/(right-left)*(width-keys);
      const tick = score.time.tick(host.position());
      now.hidden = tick < left || tick > right;
      now.style.left = x(tick)+"px";
      const id = [a,b,width,height,scale,[...score.muted],"/",[...score.solo],model.grid.number(tickNow())].join();
      if (id === painted && !force) return;
      painted = id;
      canvas.width = width*scale; canvas.height = height*scale;
      g.setTransform(scale,0,0,scale,0,0);
      const css = getComputedStyle(document.body), color = name => css.getPropertyValue(name).trim();
      // 聴いているパートの高さに合わせる。曲の途中で縦の目盛りが動かないよう、曲全体の音域から決める。
      let low = 128, high = -1;
      for (const n of score.notes) if (audible(n.track)) { low = Math.min(low,n.pitch-1); high = Math.max(high,n.pitch+1); }
      if (high < 0) ({low,high} = score);
      for (let k=0;high-low < 13;k++) k%2 ? low-- : high++;
      const row = (height-head)/(high-low+1), y = pitch => head+(high-pitch)*row;
      g.fillStyle = color("--raised") || "#fff";
      g.fillRect(0,0,width,height);
      g.font = "10px sans-serif";
      for (let p=low;p<=high;p++) {
        if ([1,3,6,8,10].includes(p%12)) { g.globalAlpha=.08; g.fillStyle=color("--ink"); g.fillRect(keys,y(p),width,row); g.globalAlpha=1; }
        const name = drums ? drumNames.get(p) : row >= 9 || p%12 === 0 ? label(p) : "";
        if (name) { g.fillStyle=color(p%12 || drums ? "--muted" : "--ink"); g.fillText(name,4,y(p)+Math.min(row-1,row/2+4,row >= 9 ? 99 : 10),keys-6); }
      }
      for (let bar=a;bar<b;bar++) {
        const from = grid.at(bar), step = 3840/(grid.meter?.(bar)?.[1] ?? score.song.plan.denominator);
        for (let t=from;t<grid.at(bar+1)-1;t+=step) {
          g.globalAlpha = t === from ? .55 : .16;
          g.fillStyle = color("--ink");
          g.fillRect(x(t),t === from ? 0 : head,1,height);
        }
        g.globalAlpha = 1;
        if (bar <= score.bars && (b-a <= 8 || (bar-a)%4 === 0)) g.fillText(bar,x(from)+4,13);
      }
      for (const n of score.notes) {
        if (n.start >= right || n.start+n.len <= left || n.pitch < low || n.pitch > high || drums && !audible(n.track)) continue;
        g.globalAlpha = audible(n.track) ? 1 : .18;
        g.fillStyle = colors[n.track%colors.length];
        const from = Math.max(keys,x(n.start)), wide = Math.max(2,x(Math.min(right,n.start+n.len))-from-1);
        g.fillRect(from,y(n.pitch),wide,Math.max(1.5,row-.6));
        if (row >= 9 && wide > 22) { g.fillStyle="#fff"; if (!drums) g.fillText(label(n.pitch),from+2,y(n.pitch)+row-1.5); }
      }
      g.globalAlpha = 1;
      // 選んだ小節の外は薄くする。
      const pick = chosen();
      if (pick) {
        g.fillStyle = "rgba(225,231,235,.72)";
        for (const [p,q] of [[left,grid.at(pick[0])],[grid.at(pick[1]),right]])
          if (q > p) g.fillRect(x(Math.max(left,p)),head,x(Math.min(right,q))-x(Math.max(left,p)),height-head);
      }
      const [from,to] = target(), at = Math.floor(model.grid.number(tickNow()));
      markKept(from,to);
      copy.textContent = (to-from > 1 ? from+"〜"+(to-1) : from)+"小節を、自分の曲の"+at+"小節目へ入れる";
    }
    // 全体の帯。選んだ小節を囲む。
    function overview(ctx,width,height) {
      const {low,high} = score, end = score.song.plan.end;
      ctx.clearRect(0,0,width,height);
      ctx.fillStyle = "#89dfcf";
      const audible = i => score.solo.size ? score.solo.has(i) : !score.muted.has(i);
      const total = score.time.seconds(end);
      for (const n of score.notes) {
        ctx.globalAlpha = audible(n.track) ? .9 : .2;
        const a = score.time.seconds(n.start)/total*width, b = score.time.seconds(n.start+n.len)/total*width;
        ctx.fillRect(a,height-4-(n.pitch-low)/(high-low+1)*(height-10),Math.max(2,b-a-1),4);
      }
      ctx.globalAlpha = 1;
    }

    const barFrom = e => {
      const [a,b] = view(), r = canvas.getBoundingClientRect(), grid = score.song.grid;
      const t = grid.at(a)+Math.max(0,Math.min(.9999,(e.clientX-r.left-keys)/(r.width-keys)))*(grid.at(b)-grid.at(a));
      return {tick:t,bar:Math.min(score.bars,Math.floor(grid.number(t)))};
    };
    let held;
    canvas.onpointerdown = e => {
      if (e.button || !score) return;
      held = {x:e.clientX,...barFrom(e)};
      canvas.setPointerCapture(e.pointerId);
    };
    const place = bar => {
      const [a,b] = view(), grid = score.song.grid;
      return keys+(grid.at(bar)-grid.at(a))/(grid.at(b)-grid.at(a))*(canvas.clientWidth-keys);
    };
    canvas.onpointermove = e => {
      if (!held || Math.abs(e.clientX-held.x) < 5) return;
      const at = barFrom(e).bar, from = Math.min(at,held.bar), to = Math.max(at,held.bar)+1;
      drag.hidden = false;
      drag.style.left = place(from)+"px";
      drag.style.width = place(to)-place(from)+"px";
      held.pick = [from,to];
    };
    canvas.onpointercancel = () => { held = null; drag.hidden = true; };
    canvas.onpointerup = () => {
      const done = held;
      held = null;
      drag.hidden = true;
      if (!done) return;
      if (done.pick) choose(...done.pick);
      else host.seek(score.time.seconds(done.tick));
    };
    canvas.onkeydown = e => {
      if (e.code === "Space" && score) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) $("listen").click();
        return;
      }
      if (!["ArrowLeft","ArrowRight"].includes(e.key) || !score) return;
      e.preventDefault();
      e.stopPropagation();
      host.seek(seconds(Math.max(1,Math.min(score.bars,barAt(host.position())+(e.key === "ArrowLeft" ? -1 : 1)))));
    };
    function choose(from,to) {
      const pick = chosen();
      bars = Math.max(1,Math.min(8,to-from));
      first = from;
      // 同じ小節をもう一度選んだら、選択を外す。
      if (pick && pick[0] === from && pick[1] === to) return host.choose(0,score.buffer.length);
      host.choose(Math.round(seconds(from)*rate),to > score.bars ? score.buffer.length : Math.round(seconds(to)*rate));
    }
    // 全体の帯で囲んだ秒数を、小節に合わせる。
    function snap(x,y) {
      const lo = Math.min(x,y)/rate, hi = Math.max(x,y)/rate;
      const from = barAt(lo), to = Math.max(from+1,barAt(hi)+1);
      bars = Math.max(1,Math.min(8,to-from));
      first = from;
      return [Math.round(seconds(from)*rate),to > score.bars ? score.buffer.length : Math.round(seconds(to)*rate)];
    }
    const zoom = n => {
      const pick = chosen(), at = barAt(host.position());
      bars = Math.max(1,Math.min(16,n));
      first = pick && bars > pick[1]-pick[0] ? Math.max(1,pick[0]-Math.floor((bars-pick[1]+pick[0])/2)) : at-(at-1)%bars;
      paint(true);
    };
    less.onclick = () => zoom(bars*2);
    more.onclick = () => zoom(Math.ceil(bars/2));
    copy.onclick = () => CarryBars.insert(heard(score.source,score.song,score.muted,score.solo,score.shift),...target());

    // 気に入った小節を、参考曲ごとに残す。押すとそこへ戻る。
    const span = (from,to) => (to-from > 1 ? from+"〜"+(to-1) : from)+"小節";
    const spots = () => list().find(r => r.id === score.id)?.spots ?? [];
    function saveSpots(next) {
      const rows = list();
      personalRecords.save("scoreReferences",rows.map(r => r.id === score.id ? {...r,spots:next} : r),rows);
      drawKept();
    }
    function drawKept() {
      const scrolled = kept.scrollLeft;
      kept.replaceChildren(...spots().map(({from,to,note}) => {
        const b = document.createElement("button");
        b.textContent = note ? span(from,to)+" "+note : span(from,to);
        b.title = b.textContent;
        b.dataset.from = from;
        b.dataset.to = to;
        b.onclick = () => { writing = String([from,to]); go(from,to); canvas.focus({preventScroll:true}); };
        return b;
      }));
      kept.scrollLeft = scrolled;
      kept.parentElement.hidden = !spots().length;
      paint(true);
      // 欄の幅を超えた時も、今残した小節が見えている。
      const mine = [...kept.children].find(b => writing === String([b.dataset.from,b.dataset.to]));
      if (mine) kept.scrollLeft = Math.max(Math.min(kept.scrollLeft,mine.offsetLeft),mine.offsetLeft+mine.offsetWidth-kept.clientWidth);
    }
    // メモの欄は、残すか選ぶかした小節の物だけを出す。曲が進んでも入れ替わらず、下の並びも動かない。
    let writing = "";
    const memo = document.createElement("input");
    memo.className = "scoreMemo";
    memo.hidden = true;
    kept.after(memo);
    kept.onwheel = e => {
      if (e.deltaX || kept.scrollWidth <= kept.clientWidth) return;
      e.preventDefault();
      kept.scrollLeft += e.deltaY;
    };
    memo.onchange = () => saveSpots(spots().map(s => String([s.from,s.to]) === writing ? {...s,note:memo.value.trim()} : s));
    function markKept(from,to) {
      const same = s => s.from === from && s.to === to, own = spots().some(same);
      star.textContent = own ? "★" : "☆";
      star.setAttribute("aria-pressed",String(own));
      for (const b of kept.querySelectorAll("button")) b.setAttribute("aria-pressed",String(+b.dataset.from === from && +b.dataset.to === to));
      const open = spots().find(s => String([s.from,s.to]) === writing);
      memo.hidden = !open;
      if (!open || memo === document.activeElement) return;
      memo.value = open.note ?? "";
      memo.placeholder = span(open.from,open.to)+"のメモ";
      memo.setAttribute("aria-label",memo.placeholder);
    }
    function go(from,to) {
      const pick = chosen();
      if (!pick || pick[0] !== from || pick[1] !== to) choose(from,to);
    }
    // 何も選んでいなければ、見えている小節を選ぶ。
    const pick = () => { if (!chosen()) choose(...target()); };
    star.onclick = () => {
      const [from,to] = target(), rest = spots().filter(s => s.from !== from || s.to !== to);
      // 鳴らしながら印を付けても、そのまま先へ進む。選ぶのは、残した小節を押した時だけ。
      const added = rest.length === spots().length;
      writing = added ? String([from,to]) : "";
      saveSpots(!added ? rest : [...rest,{from,to}].sort((a,b) => a.from-b.from || a.to-b.to));
    };

    function drawParts() {
      const scrolled = parts.scrollTop;
      parts.replaceChildren(...score.song.tracks.flatMap((t,i) => {
        const dot = document.createElement("i"), name = document.createElement("span");
        dot.style.background = colors[i%colors.length];
        name.textContent = name.title = trackLabel(t,false);
        name.classList.toggle("quiet",score.solo.size ? !score.solo.has(i) : score.muted.has(i));
        const button = (text,set,label) => {
          const b = document.createElement("button");
          b.textContent = text;
          b.title = label;
          b.setAttribute("aria-label",name.textContent+"の"+label);
          b.setAttribute("aria-pressed",String(set.has(i)));
          b.onclick = () => {
            set.has(i) ? set.delete(i) : set.add(i);
            drawParts();
            parts.querySelectorAll("button")[i*2+(set === score.solo)]?.focus();
            render();
          };
          return b;
        };
        return [dot,name,button("M",score.muted,"ミュート"),button("S",score.solo,"ソロ")];
      }));
      parts.scrollTop = scrolled;
      paint(true);
      host.changed();
    }
    let rendering = null;
    function render() {
      // 続けて押した時は、頼み済みの一つが済んでから、最後の形だけを作る。
      const job = ++ticket, prior = rendering;
      progress.hidden = false;
      return rendering = (async() => {
        await prior;
        if (job === ticket) await make(job);
      })();
    }
    async function make(job) {
      const own = score, {song,time,buffer} = own;
      const plan = parse(heard(own.source,song,own.muted,own.solo,own.shift)).plan;
      const size = 8, blocks = [];
      for (let bar=1;bar<=own.bars;bar+=size) blocks.push(bar);
      // 今聴いている所から先に作る。
      const start = blocks.findLastIndex(bar => bar <= barAt(host.position()));
      const order = [...blocks.slice(start),...blocks.slice(0,start)];
      progress.hidden = false;
      progress.max = order.length;
      progress.value = 0;
      try {
        for (const [k,bar] of order.entries()) {
          const a = song.grid.at(bar), b = Math.min(song.plan.end,song.grid.at(bar+size));
          const wav = new Int16Array(await request("audio/"+a+"/"+b,plan),44);
          if (job !== ticket || own !== score) return;
          const at = Math.round(time.seconds(a)*rate), stop = Math.min(buffer.length,Math.round(time.seconds(b)*rate));
          for (const side of [0,1]) {
            const out = new Float32Array(stop-at);
            for (let n=0;n<out.length;n++) out[n] = (wav[2*n+side] ?? 0)/32768;
            buffer.copyToChannel(out,side,at);
          }
          progress.value = k+1;
          own.ready = true;
          // 鳴っている間に出来た分は、途切れないよう同じ所から差し替える。
          if ([0,1,3,7].includes(k) || k === order.length-1) host.replay(k === order.length-1);
        }
      } catch (e) {
        if (job === ticket && own === score) host.notice("参考曲の音を用意できません。"+e.message);
      } finally { if (job === ticket) progress.hidden = true; }
    }
    new ResizeObserver(() => paint(true)).observe(canvas);
    return {
      open(ref) {
        const song = parse(ref.source), time = timeline(song.plan);
        if (!song.plan.notes.length) throw Error("音符がありません");
        const length = Math.ceil(time.seconds(song.plan.end)*rate);
        if (length > 900*rate) throw Error("15分を超える曲には未対応です");
        const next = {...ref,song,time,muted:new Set(),solo:new Set(),
          bars:Math.max(1,Math.ceil(song.grid.number(song.plan.end))-1),
          buffer:new AudioBuffer({length,numberOfChannels:2,sampleRate:rate})};
        transpose(next,list().find(r => r.id === ref.id)?.shift ?? 0);
        return {buffer:next.buffer,
          beat:{bpm:song.plan.bpm,offset:0,meter:song.plan.beats,downbeat:0},
          show() {
            score = next; writing = ""; ticket++; bars = 2; first = 1; painted = "";
            root.hidden = key.hidden = false;
            key.value = score.shift;
            drawParts();
            drawKept();
            void render();
          }};
      },
      close() { score = null; ticket++; root.hidden = key.hidden = true; progress.hidden = true; },
      get active() { return !!score; }, pick,
      meter:s => CarryBars.meterAt(score.song.plan,score.time.tick(s)),
      get ready() { return !!score?.ready; },
      paint,overview,snap,go,
      // 帯の上で、選んだ小節の場所。
      selection() { const pick = chosen(); return pick && pick.map(bar => bar > score.bars ? 1 : seconds(bar)*rate/score.buffer.length); }
    };
  }
  const tickNow = () => tick;
  async function read(file) {
    const data = await importMidiFile(file);
    return data && midiImport.build(data).source;
  }
  const midi = file => /\.midi?$/i.test(file.name);
  const originalOf = text => /^midi_original (\S+)/m.exec(text)?.[1];
  // 入れたMIDIは、押さなくても残す。同じ中身は増やさない。
  async function keep(name,source) {
    const rows = list(), id = "score-"+[...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(source)))].slice(0,12).map(b => b.toString(16).padStart(2,"0")).join("");
    if (rows.some(r => r.id === id)) return id;
    // 前の版で入れた同じMIDIは、読み取った形が違っても一つにまとめる。
    const file = originalOf(source);
    for (const row of file ? rows : [])
      if (originalOf((await personalRecords.getScore(row.id))?.text ?? "") === file) return row.id;
    await personalRecords.putScore({id,text:source,start:0});
    const {plan} = parse(source);
    personalRecords.save("scoreReferences",[{id,name,bpm:plan.bpm,length:timeline(plan).seconds(plan.end)},...rows],rows);
    return id;
  }
  // 前の版で入れたMIDIは、残してある元のファイルから、途中の音量と左右の動きを読み直す。
  async function renew(text) {
    const original = !/^midi_level /m.test(text) && originalOf(text);
    if (!original) return text;
    try {
      const bytes = Uint8Array.from(atob(original.replaceAll("-","+").replaceAll("_","/")),c => c.charCodeAt(0));
      const response = await fetch("/import",{method:"POST",body:bytes}), data = response.ok && await response.json();
      return data?.tracks ? midiImport.build(data).source : text;
    } catch { return text; }
  }
  async function load(id) {
    const row = list().find(r => r.id === id), saved = await personalRecords.getScore(id);
    if (!row || !saved) throw Error("この参考曲の譜面が見つかりません");
    return {id,name:row.name,source:await renew(saved.text)};
  }
  async function remove(id) {
    const rows = list();
    personalRecords.save("scoreReferences",rows.filter(r => r.id !== id),rows);
    await personalRecords.deleteScore(id);
  }
  return {setup,read,midi,list,keep,load,remove,heard};
})();
