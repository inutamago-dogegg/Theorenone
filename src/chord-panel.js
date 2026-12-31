const ChordPanel = (() => {
  let rhythm="hold", existing, later;
  // 一つの和音の刻みを変えた直後だけ、後ろの和音にも同じ刻みを付けられる。
  const spread=()=>later?.source===src && !showA ? later.write : ChordTap.rest();
  function buttons(parent,current,press) {
    const row=document.createElement("div");
    row.className="chordRhythm";
    row.setAttribute("role","group");
    row.setAttribute("aria-label","コードの刻み");
    for (const [id,{name}] of Object.entries(ChordRhythm.patterns)) {
      const button=document.createElement("button");
      button.textContent=name;
      button.dataset.rhythm=id;
      button.setAttribute("aria-pressed",String(id===current));
      button.onclick=()=>press(id);
      row.append(button);
    }
    parent.append(row);
  }
  function markRhythm(id) {
    for (const button of panel.querySelectorAll("[data-rhythm]"))
      button.setAttribute("aria-pressed",String(button.dataset.rhythm===id));
  }
  function selectedRhythm(parent,items) {
    if (showA || items.length<2 || drumPart(model,tr)) return;
    const chosen=new Set(items);
    const indices=gridNotes.flatMap((n,i)=>chosen.has(n)?[i]:[]);
    let base;
    const source=src;
    try { base=ChordModel.selection(src,model,ti,pi,indices); }
    catch { return; }
    // 一音ずつの旋律には出さない。分散和音に開いた和音は、刻みを戻せるように出す。
    if (!base.current && new Set(items.map(n=>n.start)).size===items.length) return;
    parent.append("コードの刻み");
    buttons(parent,base.current,id=>{
      try {
        if (showA || source!==src) return;
        const next=base.apply(id);
        if (next.source===src) return;
        if (!update(next.source,true,true)) return;
        noteGroup.clear();
        for (const i of next.indices) noteGroup.add(noteKey(gridNotes[i]));
        selected=[...noteGroup].at(-1);
        draw(true);
        if (base.notice) msg(base.notice);
      } catch (e) { msg(e.code?e.message:"コードを置けません。置く場所を選び直してください"); }
    });
  }
  function changeRhythm(id) {
    ChordTap.end();
    if (active || !existing) {
      rhythm=id;
      markRhythm(id);
      // 刻みを選んだら、前の刻みは残さない。
      if (active) listen(active.choice,active.pick.swap ? {swap:false,replace:true} : {});
      return;
    }
    if (showA || saving || session?.source!==src || session.song!==model) return;
    const from=anchorCell, to=cursor, was=existing.current, end=session.range.b;
    saving=true;
    try {
      const next=existing.apply(id);
      if (next.source!==src && update(next.source,true,false)) {
        const ranges=ChordModel.alike(src,model,ti,end,was);
        later=ranges.length ? {source:src,write:()=>ChordModel.spread(src,ranges,id)} : null;
        choose(from,to);
      }
    } catch (e) { say(e.code?e.message:stale); }
    finally { saving=false; }
  }
  let view, panel, entry, strip, sheet, ghost, selection, session, active, frame, pending, busy;
  let typed, follow, chosenMode, guide = -1, held = [], beat = false, anchorCell, cursor, opening, saving;
  const chosen = () => ti + "/" + pi;
  const available = t => t && !drumTrack(t) && !(t.regions?.length && !t.performance?.length);
  const failed = "音を鳴らせませんでした。もう一度選んでください";
  const stale = "曲が変わりました。場所を選び直してください";
  const wording = text => (text || "").replaceAll("配置","クリップ").replaceAll("曲の文","曲のテキスト");
  function say(text) {
    if (panel) $("chordStatus").title = $("chordStatus").textContent = wording(text);
  }
  function valid(a) {
    return active === a && a.s.source === src && a.s.song === model && a.target === chosen() &&
      a.ticket === generation && !playing && !alternate && !listeningRange && !audition && !showA && !hardware;
  }
  function cancel() {
    const a = active;
    if (!a) return;
    active = pending = null;
    clearInterval(a.watch);
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
    a.node?.stop();
    if (a.s.song === model && a.ticket === generation && !playing && a.target === chosen()) {
      tick = a.tick;
      wakeClock();
      loop = a.loop;
    }
    ghost?.replaceChildren();
    reflect();
  }
  function begin() {
    if (hardware) throw Error("演奏を止めてから試してください");
    const range = selection, notices = [];
    if (showA || alternate) notices.push("聴き比べを終了し、今の曲でコードを試します");
    if (audition || alternate?.reference) notices.push("参考曲を止めて聴きます");
    opening = true;
    try {
      soundPicker.cancelInput();
      soundPreview.cancel();
      FeelPanel.end(false);
      liveEffects.finishComparison();
      if (playing || alternate || listeningRange) stop();
      $("waveform")?.stopReference?.();
      if (audition) { audition.stop(); audition = null; }
      $("listening")?.dismiss?.();
      if (showA && takeRail.active) takeRail.endPreview();
      else if (showA) compare(false);
      if (range.ti !== ti) throw Error(stale);
      selection = locate(range.a,range.b);
      const changed = session.song !== model;
      session = openRange(selection);
      if (changed && panel) {
        showChoices();
        drawStrip(true);
      }
      unlock();
      const a = active = {s:session,target:chosen(),ticket:generation,tick,loop,version:0};
      a.watch = setInterval(()=>{
        if (active === a && (!valid(a) || !panel?.isConnected || !panel.getClientRects().length ||
            document.querySelector("dialog[open]:not(.docked)"))) cancel();
      },40);
      if (notices.length) msg(notices.join("　"));
      return a;
    } finally { opening = false; }
  }
  const modes = value=>({replace:value === "replace" || value === "swap",swap:value === "swap"});
  function listen(choice, changes = {}) {
    ChordTap.end();
    if (!session || saving) return;
    if (active && !valid(active)) cancel();
    let a;
    try { a = active || begin(); }
    catch (e) { cancel(); say(e.code ? e.message : [stale,"演奏を止めてから試してください"].includes(e.message) ? e.message : failed); return; }
    const old = a.pick;
    const same = old && old.root === choice.root && old.kind === choice.kind;
    a.choice = choice;
    const retained = a.s.previousTop ?? a.heard?.result.pitches.at(-1);
    a.pick = {rhythm,root:choice.root,kind:choice.kind,top:old?.top == null ? null : retained,bass:same ? old.bass : null,
      ...modes(old ? (old.swap ? "swap" : old.replace ? "replace" : "add") : session.count ? $("chordMode")?.value : "add"),...changes};
    a.version++;
    pending = null;
    reflect();
    if (frame == null) frame = requestAnimationFrame(flush);
  }
  function flush() {
    frame = null;
    const a = active;
    if (!a || !valid(a)) return cancel();
    const {version,pick,choice} = a;
    const current = () => valid(a) && version === a.version;
    try {
      const result = ChordModel.preview(a.s,pick);
      const plan = liveEffects.plan(result.plan);
      a.result = result;
      if (ghost) revealPitches(result.pitches);
      drawGhost();
      pending = async () => {
        try {
          if (!current()) return;
          const input = await liveEffects.prepare(plan);
          if (!current()) return;
          const {a:from,b:to} = a.s.range;
          const node = await soundPreview.loopClip(input,from,to,current,()=>a.start == null ? 0 : ctx.currentTime-a.start);
          if (!current()) return node?.stop();
          if (!node) throw Error();
          a.start ??= ctx.currentTime;
          a.node?.stop();
          Object.assign(a,{node,ready:version,heard:{pick,choice,result}});
          reflect();
          if (a.place === version) commit();
        } catch { if (current()) { cancel(); say(failed); } }
      };
      drain();
    } catch (e) {
      if (!current()) return;
      if (e.code === "VOICE" && a.heard) {
        rhythm=a.heard.pick.rhythm;
        Object.assign(a,a.heard,{ready:version});
        drawGhost();
        reflect();
      } else cancel();
      say(e.code ? e.message : failed);
    }
  }
  async function drain() {
    if (busy) return;
    busy = true;
    try {
      while (pending) {
        const job = pending;
        pending = null;
        await job();
      }
    } finally { busy = false; }
  }
  function commit() {
    const a = active;
    if (saving || (a && a.ready !== a.version)) return;
    if (!a && (!session || !$("chordMore")?.open)) return;
    if (a ? !valid(a) : session.source!==src || session.song!==model) { cancel(); return say(stale); }
    saving = true;
    try {
      const beside = $("chordMode")?.value === "part";
      const s=a?.s ?? session;
      const pick=a?.pick ?? {root:+$("chordRoot").value,kind:$("chordKind").value,rhythm,...modes($("chordMode").value)};
      const next = beside ? besideMelody(s,pick) : ChordModel.write(s,pick,src);
      if (a && !valid(a)) throw Error();
      cancel();
      const changes = pick.swap ? [ChordFollow.change(model,ti,s.range.a,s.range.b,pick)] :
        ChordFollow.guess(model,ti,[{a:s.range.a,b:s.range.b,pick}]);
      const kept = follow?.source === src ? follow.changes : [];
      slashed(model.tracks[ti],s.range.a,pick);
      if (next !== src && !update(next,true,false)) throw Error();
      remember(kept.concat(changes));
      if (beside) {
        select(ti+1,0);
        lastHeight = null;
        lastScroll = $("timeline").scrollTop;
        revealTrack();
      }
      guide = ti;
      session = null;
      if (sheet) {
        markers();
        const {a:start,b:end} = s.range;
        const length = end-start;
        const at = end+length <= model.plan.end ? end : start;
        choose({...cell(at),a:at},{...cell(at+length-1),b:at+length});
        const warning = session ? "" : "　"+$("chordStatus").textContent;
        say(warning.trim());
      }
    } catch { cancel(); say("コードを置けません。置く場所を選び直してください"); }
    finally { saving = false; }
  }

  // 二度押すと、聴いた和音を置いて次の小節へ進む。
  function place(e) {
    if (!active || !e.target.closest("button")) return;
    active.place = active.version;
    commit();
  }
  // 一音ずつの旋律のパートかどうか。和音を混ぜると、後で別々に直せなくなる。
  function solo(notes) {
    let end = -1, over = 0;
    for (const n of notes.slice().sort((x,y)=>x.start-y.start)) {
      if (n.start < end-120) over++;
      end = Math.max(end,n.start+n.len);
    }
    return notes.length > 2 && over < notes.length*.1;
  }
  // 下の音まで決めて打ったコードの場所。打っていない下の音は、音の並べ方の都合なので名前に出さない。
  const slashes = new Set();
  const spot = (track,at)=>[songIdentity,track.name,at].join("/");
  const slashed = (track,at,pick)=>slashes[pick.bass!=null ? "add" : "delete"](spot(track,at));
  // 低いパートがその区間を同じ音で始めている時も、その響きの名前にする。途中で通るだけの音は名前に出さない。
  function shortName(name,i,c) {
    const [root,low] = name.split("/");
    if (!low || slashes.has(spot(model.tracks[i],c.a))) return name;
    let deep, least = Infinity;
    for (const n of model.plan.notes) {
      if (n.start>=Math.min(c.b,c.a+240) || n.start+n.len<=c.a+120 || !available(model.tracks[n.track])) continue;
      if (n.pitch<least || n.pitch===least && n.len>deep.len) { deep = n; least = n.pitch; }
    }
    return deep && deep.track!==i && pitchClass(low)===deep.pitch%12 ? name : root;
  }
  // 曲の並びに出すコードの名前。変わった所だけに付ける。
  let titled = {};
  function titles(i) {
    if (titled.song!==model || titled.count!==slashes.size) titled = {song:model,count:slashes.size,rows:[]};
    return titled.rows[i] ??= (()=>{
      const t = model.tracks[i], notes = available(t) ? model.plan.notes.filter(n=>n.track===i) : [];
      if (!notes.length || solo(notes)) return [];
      const grid = model.grid, end = Math.max(...notes.map(n=>n.start+n.len)), bars = [];
      for (let bar=Math.floor(grid.number(Math.min(...notes.map(n=>n.start)))); grid.at(bar)<end; bar++)
        bars.push({ti:i,a:grid.at(bar),b:grid.at(bar+1)});
      let last = "";
      return ChordModel.names(model,bars).flatMap((name,k)=>{
        const text = name && name!=="—" ? shortName(name,i,bars[k]) : "";
        const same = text===last;
        last = text;
        return text && !same ? [{at:bars[k].a,text}] : [];
      });
    })();
  }
  // 弾き終えて止まった所からではなく、旋律の頭からコードを付け始める。自分で位置を決めた時と、もうコードがある曲では、その位置から。
  function standing() {
    const range = repeatSelection.range();
    if (range) return model.grid.at(range[0]);
    if (!rested) return tick;
    const by = model.tracks.map(()=>[]);
    for (const n of model.plan.notes) by[n.track].push(n);
    if (by.some((notes,i)=>available(model.tracks[i]) && notes.length>2 && !solo(notes))) return tick;
    const first = Math.min(...by.flatMap((notes,i)=>available(model.tracks[i]) ? notes.map(n=>n.start) : []));
    return Number.isFinite(first) ? model.grid.at(Math.floor(model.grid.number(first))) : tick;
  }
  function melodyPart() {
    const of = i=>model.plan.notes.filter(n=>n.track===i);
    return solo(of(ti)) && !model.tracks.some((t,i)=>{
      const notes = i === ti || !available(t) ? [] : of(i);
      return notes.length > 2 && !solo(notes);
    });
  }
  // 旋律のすぐ下に、同じ小節の和音のパートを足す。
  function addChordPart(range) {
    const place = model.tracks[ti].places[locate(range.a,range.b).pi];
    let name = "コード", i = 2;
    while (model.tracks.some(t=>t.name===name)) name = "コード"+i++;
    const lines = src.split("\n"), row = tr.end+1;
    const bar = model.grid.position(place?.start ?? range.a).bar;
    const last = model.grid.position(Math.max(place?.stop ?? 0,range.b)-1).bar;
    lines.splice(row,0,...trackText(name).replace("bars 4","bars "+(last-bar+1)).replace("at bar 1 use","at bar "+bar+" use").split("\n"));
    return lines.join("\n");
  }
  function besideMelody(base,pick) {
    const source = addChordPart(base.range), song = parse(source);
    const s = ChordModel.open(source,song,{...base.range,ti:ti+1,pi:0});
    return ChordModel.write(s,pick,source);
  }
  function locate(a,b,track = ti,song = model) {
    const list = song.tracks[track].places;
    const selected = track === ti && list[pi]?.start <= a && list[pi].stop >= b;
    const index = selected ? pi : list.findIndex(q=>q.start < b && q.stop > a);
    return {ti:track,pi:index < 0 ? null : index,a,b};
  }
  // 続けて打った和音は一つのクリップに入れる。後で一度に刻みを叩ける。
  function widen(source,song,track,a,stop) {
    const t=song.tracks[track], places=t.places;
    const q=places.find(q=>q.start<=a && q.stop>a) ?? places.find(q=>q.stop===a);
    const clip=q && t.clips.find(c=>c.name===q.name);
    // 前のクリップから離れた空の小節に続けて打った時も、小節ごとに分けず、一つのクリップを作っておく。
    if (!q && stop-a>song.bar && (stop-a)%song.bar===0 && places.length && !places.some(o=>o.implicit || o.start>=a && o.start<stop)) {
      let i=1;
      while (t.clips.some(c=>c.name==="chord"+i)) i++;
      const at=song.grid.position(a), lines=source.split("\n");
      if (a!==song.grid.at(at.bar)) return source;
      const cr=lines[t.end].endsWith("\r") ? "\r" : "";
      lines.splice(t.end,0,...["  clip chord"+i+" {","    bars "+(stop-a)/song.bar,"  }","  at bar "+at.bar+" use chord"+i].map(row=>row+cr));
      return lines.join("\n");
    }
    if (!q || q.stop>=stop || q.implicit || q.overrides || q.section || q.factor!==1 || clip?.size==null || clip.span || clip.generated ||
        places.some(o=>o!==q && (o.name===q.name || o.start>=q.start && o.start<stop))) return source;
    const lines=source.split("\n");
    lines[clip.size]=lines[clip.size].replace(/bars\s+\d+/,"bars "+Math.ceil((stop-q.start)/song.bar));
    return lines.join("\n");
  }
  // 和音を替えた直後だけ、ベースも同じ和音へ動かせる。
  function remember(changes) {
    changes = changes.filter(Boolean);
    const names = ChordFollow.parts(model,changes).map(i=>trackLabel(model.tracks[i],true));
    follow = names.length ? {source:src,changes,name:names[0]+(names[1] ? "ほか" : "")} : null;
  }
  function followBass() {
    if (saving || follow?.source !== src || showA) return;
    const from = anchorCell, to = cursor;
    cancel();
    saving = true;
    try {
      const next = ChordFollow.write(src,model,follow.changes);
      if (next !== src && update(next,true,false) && from) {
        const left = $("roll").scrollLeft;
        choose(from,to,false);
        $("roll").scrollLeft = left;
        drawStrip(false);
      }
      const {changes,name} = follow, bar = x=>model.grid.position(x).bar;
      follow = null;
      tapButton();
      const first = bar(Math.min(...changes.map(c=>c.a))), last = bar(Math.max(...changes.map(c=>c.b))-1);
      say(name+"の"+first+(last>first ? "〜"+last : "")+"小節目を合わせました");
    } catch (e) { say(e.message); }
    finally { saving = false; }
  }
  function writeSequence({bars,groups}) {
    const mode=$("chordMode").value, beside=mode==="part", track=ti+Number(beside);
    const top=active?.pick.top ?? null, sequence={};
    const pattern=(!active && existing?.current) || rhythm;
    let at=selection.a, source=src, song=model;
    const changes=[], placed=[];
    if (bars) at=song.grid.at(song.grid.position(at).bar);
    const next=x=>bars ? song.grid.at(song.grid.position(x).bar+1) : cell(x).b;
    let stop=at;
    for (const _ of groups) stop=next(stop);
    source=beside ? addChordPart({a:at,b:stop}) : widen(source,song,track,at,stop);
    song=parse(source);
    for (const group of groups) {
      const end=next(at);
      const boundary=i=>at+Math.round((end-at)*i/group.length);
      for (const [i,picks] of group.entries()) {
        const left=boundary(i), width=boundary(i+1)-left;
        const split=j=>left+Math.round(width*j/picks.length);
        for (const [j,pick] of picks.entries()) {
          const range=locate(split(j),split(j+1),track,song);
          const s=ChordModel.open(source,song,range);
          // 前の和音がある小節では、その刻みのまま和音だけを替える。
          const swap=mode==="swap" || !beside && !chosenMode && mode==="add" && !!ChordModel.existing(s);
          if (swap) changes.push(ChordFollow.change(song,track,range.a,range.b,pick));
          else placed.push({a:range.a,b:range.b,pick});
          slashed(song.tracks[track],range.a,pick);
          source=ChordModel.write(s,{...pick,rhythm:pattern,top,...modes(swap ? "swap" : mode)},source,sequence);
          song=parse(source);
        }
      }
      at=end;
    }
    return {source,song,at,beside,mode,pattern,changes,fits:placed.length ? ChordFollow.guess(song,track,placed) : []};
  }
  function typeNames(input) {
    if (saving || !input.value.trim()) return;
    try {
      const sequence=ChordModel.readNames(input.value);
      if (!selection) {
        aim();
        choose(cell(standing()),undefined,false);
      }
      if (!session) return;
      if (session.source!==src || session.song!==model) return say(stale);
      saving=true;
      const from=selection.a, fixed=chosenMode;
      const {source,song,at,beside,mode,pattern,changes,fits}=writeSequence(sequence);
      const kept=follow?.source===src ? follow.changes : [];
      cancel();
      if (!update(source,true,false,null,song)) return;
      rhythm=pattern;
      remember(kept.concat(changes,fits));
      if (beside) {
        select(ti+1,0);
        lastHeight=null;
        lastScroll=$("timeline").scrollTop;
        revealTrack();
      }
      typed={source,at:sequence.bars ? model.grid.at(model.grid.position(from).bar) : from,end:at};
      $("bassShortcut").syncRange();
      // 和音が入ったクリップを下に出す。
      const landed=tr.places.findIndex(q=>q.start<=typed.at && typed.at<q.stop);
      if (!beside && landed>=0 && landed!==pi) select(ti,landed,true);
      guide=ti;
      markers();
      input.value="";
      choose(cell(at),undefined,false);
      if (session && !beside && fixed) {
        chosenMode=true;
        $("chordMode").value=mode;
        reflect();
      }
      // 打ち替えた時は、替わった所を頭から見せる。続きの置き場所まで送って音が一つも見えなくなる時も、打った所の頭へ戻す。
      const roll=$("roll");
      if (changes.length || p.stop<=view.origin+roll.scrollLeft/view.unit) {
        roll.scrollLeft=(typed.at-view.origin)*view.unit;
        drawStrip(false);
      }
      // 打った音が上や下に隠れたままなら、見える高さへ。
      followPageNotes();
      panel.scrollTop=$("feelPanel").offsetHeight;
      input.focus();
    } catch (e) {
      if (e.at!=null) input.setSelectionRange(e.at,e.at+e.len);
      say(e.at!=null || e.code ? e.message : "コードを置けません。置く場所を選び直してください");
    } finally { saving=false; }
  }

  function cell(at) {
    const grid = model.grid, pos = grid.position(Math.max(view.origin,Math.floor(at)));
    const start = grid.at(pos.bar), end = grid.at(pos.bar+1);
    const width = beat ? 3840/(model.plan.meters.findLast(m=>m[0]<=start)?.[2] ?? model.plan.denominator) : end-start;
    const a = start + (beat ? pos.beat-1 : 0)*width;
    return {a,b:Math.min(end,a+width),label:pos.bar+"小節目"+(beat ? "・"+pos.beat+"拍目" : "")};
  }
  function openRange(r) {
    // 参考曲で選んだ範囲の頭を、このクリップの頭に合わせる。
    const first = model.grid.position(view?.origin ?? r.a).bar;
    const refs = ($("waveform")?.readHarmony?.() ?? []).map((symbol,i)=>({bar:first+i,symbol}))
      .filter(ref=>{
        if (!ref.symbol || model.grid.at(ref.bar)>=r.b || model.grid.at(ref.bar+1)<=r.a) return false;
        try { return chord(ref.symbol,model.key,"close").length > 0; }
        catch { return false; }
      });
    const s = ChordModel.open(src,model,r,refs);
    if (panel) $("chordRef").textContent = refs.length ? "参考曲から推定したコード　"+refs.map(x=>x.symbol).join(" | ") : "";
    return s;
  }
  function choose(from,to = from,focus = true) {
    ChordTap.end();
    cancel();
    sheet.classList.remove("locked");
    anchorCell = from;
    cursor = to;
    selection = locate(Math.min(from.a,to.a),Math.max(from.b,to.b));
    session = null;
    sheet.hidden = true;
    const roll = $("roll"), x = (to.a-view.origin)*view.unit;
    if (x < roll.scrollLeft || (to.b-to.a)*view.unit >= roll.clientWidth-54) roll.scrollLeft = x;
    else if (x+(to.b-to.a)*view.unit > roll.scrollLeft+roll.clientWidth-54)
      roll.scrollLeft = Math.max(x+(to.b-to.a)*view.unit-roll.clientWidth+54,0);
    drawStrip(focus);
    try {
      if (tr.voice == null && !tr.vst && !tr.zones?.length) return say("楽器を選んでください");
      session = openRange(selection);
      showChoices();
    } catch (e) {
      sheet.hidden=false;
      sheet.classList.add("locked");
      existing=null;
      tapButton(e.message);
      say(e.message);
    }
  }
  function revealPitches(pitches) {
    const roll = $("roll"), room = roll.clientHeight-25;
    const top = Math.min(...pitches.map(pitchRow))*rowHeight, bottom = (Math.max(...pitches.map(pitchRow))+1)*rowHeight;
    if (!pitches.length || room <= 0 || (top >= roll.scrollTop && bottom <= roll.scrollTop+room)) return;
    roll.scrollTop = bottom-top > room ? top : (top+bottom-room)/2;
  }
  function drawGhost() {
    if (!ghost) return;
    ghost.replaceChildren();
    if (!active?.result) return;
    const {a,b} = active.s.range, {unit,origin} = view, roll = $("roll");
    const left = origin+roll.scrollLeft/unit, right = left+(roll.clientWidth-54)/unit;
    function box(start,end,pitch,removed) {
      start = Math.max(start,a,left);
      end = Math.min(end,b,right);
      if (end <= start) return;
      const el = document.createElement("i");
      if (removed) el.className = "cut";
      el.style.cssText = "left:"+(54+(start-origin)*unit)+"px;width:"+((end-start)*unit)+
        "px;top:"+(25+pitchRow(pitch)*rowHeight)+"px";
      ghost.append(el);
    }
    for (const n of active.result.removed) box(n.start,n.start+n.len,n.pitch,true);
    for (const n of active.result.ghost) box(n.start,n.start+n.len,n.pitch,false);
  }
  function markers() {
    const menu = $("chordGuide");
    menu.replaceChildren(new Option("なし",-1));
    model.tracks.forEach((t,i)=>{
      if (i !== ti && available(t)) menu.add(new Option(trackLabel(t),i));
    });
    menu.value = guide === ti ? -1 : guide;
    if (menu.selectedIndex < 0) menu.value = -1;
    $("chordGuideRow").hidden = menu.length < 2;
  }
  function drawStrip(focus = false) {
    if (!panel || panel.hidden) return;
    const {origin,unit} = view, roll = $("roll");
    view.scroll = roll.scrollLeft;
    const left = origin+roll.scrollLeft/unit, right = left+(roll.clientWidth-54)/unit;
    const cells = [];
    for (let c = cell(left); c.a < right && c.b > c.a; c = cell(c.b)) cells.push(c);
    const namesFor = i => cells.length ? ChordModel.names(model,cells.map(c=>locate(c.a,c.b,i))) : [];
    const labels = namesFor(ti), marker = +$("chordGuide").value;
    const other = marker >= 0 ? namesFor(marker) : null;
    strip.classList.toggle("guided",!!other);
    const hadFocus = strip.contains(document.activeElement);
    const at = cursor?.a ?? cells[0]?.a;
    const current = held.length ? ChordModel.held(held,model.key) : "";
    const melody = melodyPart();
    const buttons = cells.map((c,i)=>{
      const el = document.createElement("button");
      const name = melody ? "" : held.length && c.a <= tick && tick < c.b ? current : labels[i];
      const [root,low] = (name===labels[i] ? shortName(name,ti,c) : name).split("/");
      el.textContent = root || ((c.b-c.a)*unit >= 5*12+2 ? "コードを選ぶ" : "＋");
      // 選んだ「F」が「F/A」に化けて見えないように、下の音は小さく添える。
      if (low) { const under = document.createElement("small"); under.textContent = "/"+low; el.append(under); }
      el.title = c.label+"　"+(name || "コードを選ぶ");
      el.setAttribute("aria-label",el.title+(other ? "　目印　"+(other[i] || "なし") : ""));
      el.setAttribute("aria-pressed",String(!!selection && c.a<selection.b && c.b>selection.a));
      el.dataset.at = c.a;
      el.tabIndex = c.a === at ? 0 : -1;
      el.style.left = (c.a-left)*unit+"px";
      el.style.width = (c.b-c.a)*unit+"px";
      if (other) {
        const tag = document.createElement("span");
        const [root,low] = shortName(other[i],marker,cells[i]).split("/");
        tag.textContent = root;
        if (low) { const under = document.createElement("small"); under.textContent = "/"+low; tag.append(under); }
        el.append(tag);
      }
      return el;
    });
    strip.replaceChildren(...buttons);
    const target = buttons.find(b=>b.tabIndex===0) ?? buttons[0];
    if (target) {
      target.tabIndex = 0;
      if (focus || hadFocus) followPressed(target);
    }
    drawGhost();
  }

  function showChoices() {
    const {choices,count,notice} = session;
    const melody = melodyPart();
    existing=count && !melody && !showA ? ChordModel.existing(session) : null;
    sheet.hidden = false;
    const swap = $("chordMode").querySelector('[value="swap"]');
    swap.hidden = swap.disabled = !existing;
    chosenMode = false;
    $("chordMode").value = melody ? "part" : existing ? "swap" : "add";
    $("chordMode").hidden = !count && !melody;
    // 開いた「ほかの和音」と選んだ種類は、次の場所でもそのまま使う。
    const roots = Array.from({length:12},(_,i)=>ChordModel.choice(session,i,""));
    $("chordRoot").replaceChildren(...roots.map((c,i)=>new Option(c.tones[0],i)));
    $("chordChoices").title = "ダブルクリックで置いて次へ。下線は、今鳴っている音と同じ音";
    $("chordChoices").replaceChildren(...choices.slice(0,6).map(c=>{
      const el = document.createElement("button");
      const name = document.createElement("strong");
      name.textContent = c.name;
      el.append(name,"　");
      for (const tone of c.tones) {
        const span = document.createElement(c.common.includes(tone) ? "u" : "span");
        span.textContent = tone;
        el.append(span," ");
      }
      el.setAttribute("aria-label",c.name+"　"+c.tones.join(" ")+"　重なる音　"+(c.common.join(" ") || "なし"));
      el.onclick = ()=>listen(c);
      return el;
    }));
    $("chordNotice").textContent = wording(notice);
    reflect();
    fitChoices(true);
  }
  function fitChoices(reset = false) {
    const start = $("feelPanel").offsetHeight;
    const cards = $("chordChoices"), foot = $("chordFoot");
    const end = cards.offsetTop + cards.offsetHeight + foot.offsetHeight;
    const moved = panel.classList.contains("moveHead");
    const offset = Math.max(start,end-panel.clientHeight+1);
    panel.classList.toggle("moveHead",offset>start && panel.classList.contains("small"));
    if (panel.classList.contains("moveHead")) {
      if (reset || panel.scrollTop>=start && panel.scrollTop<offset) panel.scrollTop = offset;
    } else if (reset || moved) panel.scrollTop = start;
  }
  function tapButton(reason) {
    const button=$("chordTap"), status=ChordTap.state();
    const chords=session?.range.pi!=null && ChordTap.state(session) || justTyped();
    reason=reason || (showA ? "編集するには B を選択してください" :
      !chords ? "コードがある区間を選んでください" :
      active ? "試聴を戻してから叩いてください" :
      hardware ? "演奏を止めてから試してください" : "");
    button.disabled=!status && !!reason;
    button.title=status ? "叩くのをやめる" : wording(reason || "1小節数えてから、鍵盤で刻みを付けます");
    button.setAttribute("aria-pressed",String(!!status));
    $("followBass").hidden=follow?.source!==src;
    if (follow?.source===src) $("followBass").textContent=follow.name+"も合わせる";
    $("chordTapRest").hidden=!!status || !spread();
    if (status) say(status === true ? "" : status);
  }
  // 打った直後は次の空いた小節を選んでいる。叩くのは、打った和音の頭から。
  function justTyped() { return typed?.source===src; }
  function tapRhythm() {
    if (ChordTap.state()) return ChordTap.end();
    if (justTyped() && !(session?.range.pi!=null && ChordTap.state(session))) choose(cell(typed.at),undefined,false);
    if (active || showA || hardware || !session) return;
    try {
      const range=session.range;
      if (range.pi!==pi) select(ti,range.pi,true);
      soundPicker.cancelInput();
      FeelPanel.end(false);
      $("listening").dismiss();
      if (playing || alternate) stop();
      $("waveform")?.stopReference?.();
      if (!session) choose(cell(range.a),cell(range.b-1),false);
      ChordTap.begin(session,(done,same)=>{
        if (done && same && anchorCell) choose(anchorCell,cursor,false);
        else tapButton();
      });
    } catch (e) { say(e.message); }
  }
  function reflect() {
    if (!panel) return;
    const a = active, ready = a && a.ready === a.version;
    markRhythm(!a && existing ? existing.current : rhythm);
    $("chordRhythmTarget").textContent=!a && existing ? "今のコード" : "";
    $("chordAccept").disabled = a ? !ready : !session || !$("chordMore").open;
    const choice = a?.choice;
    const status = ready ? "試聴中" : a ? "準備中…" : "";
    say(choice ? choice.name+"　"+choice.tones.join(" ")+"　"+status : "");
    tapButton();
    const family = $("chordFamily");
    if (!choice) {
      family.replaceChildren();
      delete family.dataset.current;
    } else if (family.dataset.current !== choice.name) {
      family.dataset.current = choice.name;
      const variants = ChordModel.family(session,choice);
      const key = variants.map(c=>c.name).join(" ");
      if (!family.children.length || family.dataset.names !== key) {
        family.dataset.names = key;
        family.replaceChildren(...variants.map(c=>{
          const el = document.createElement("button");
          el.value = c.kind;
          el.textContent = c.name;
          el.onclick = ()=>listen(c);
          return el;
        }));
      }
    }
    for (const el of family.children) el.setAttribute("aria-pressed",String(el.value===choice.kind));
    [...$("chordChoices").children].forEach((el,i)=>{
      const c = session?.choices[i];
      el.setAttribute("aria-pressed",String(!!choice && c?.root === choice.root));
    });
    const bass = $("chordBass"), top = $("chordTop");
    bass.disabled = !a;
    top.disabled = !a || (session.previousTop == null && !a.heard);
    top.value = a?.pick.top == null ? "smooth" : "hold";
    bass.replaceChildren(new Option("自動",""));
    if (choice) {
      const tones = chord(names[choice.root]+choice.kind,model.key,"close");
      choice.tones.forEach((name,i)=>bass.add(new Option(name,tones[i]%12)));
      bass.value = a.pick.bass ?? "";
      $("chordRoot").value = choice.root;
      $("chordKind").value = choice.kind;
    }
    if (a && $("chordMode").value !== "part") $("chordMode").value = a.pick.swap ? "swap" : a.pick.replace ? "replace" : "add";
    $("chordCount").textContent = session?.count && $("chordMode").value === "replace"
      ? "この区間の"+session.count+"音を置き換えます" : "";
  }
  let lastScroll, lastHeight;
  function revealTrack() {
    const timeline = $("timeline"), height = timeline.clientHeight;
    if (height === lastHeight || timeline.scrollTop !== lastScroll) return;
    lastHeight = height;
    const row = $("arr").querySelectorAll(".lane")[ti];
    if (!row) return;
    const box = row.getBoundingClientRect();
    const top = timeline.getBoundingClientRect().top + timeline.clientTop;
    const bottom = $("addParts").getBoundingClientRect().top-5;
    const start = top + ($("arr").querySelector(".ruler")?.offsetHeight ?? 0);
    // 一段が入りきらない高さでは、名前が読める上端を優先する。
    timeline.scrollTop += box.top < start || box.height > bottom-start
      ? box.top-start : Math.max(0,box.bottom-bottom);
    lastScroll = timeline.scrollTop;
  }
  // 選んだ小節か再生位置が、開いているクリップより前にある時は、そこを開く。後ろの小節を書き換えないため。
  // クリップがなければ作っておき、使わずに閉じたら消す。
  let fresh, aimed;
  function aim() {
    const range = repeatSelection.range(), at = standing();
    aimed = range?.join();
    if (showA || at >= p.start && at < p.stop) return;
    const j = tr.places.findLastIndex(q=>q.start<=at && at<q.stop);
    const near = j>=0 || at>=p.start ? j : tr.places.reduce((k,q,i)=>q.start<=at && (k<0 || q.start>tr.places[k].start) ? i : k,-1);
    if (near >= 0) return near!==pi && select(ti,near,true);
    if (at >= p.start) return;
    discard();
    const before = src, from = pi, track = ti, bars = range && [range[0],range[1],range.part];
    clipEdit.make(ti,at,range ? model.grid.at(range[1])-at : undefined);
    if (src === before) return;
    fresh = {before,made:src,from,track};
    if (bars) repeatSelection.choose(...bars,false);
  }
  function discard() {
    const f = fresh;
    fresh = null;
    if (!f || src !== f.made || past.at(-1) !== f.before) return;
    update(past.pop(),false,true);
    if (ti === f.track) select(ti,f.from,true);
  }
  function toggle(open) {
    ChordTap.end();
    cancel();
    sheet.hidden = true;
    session = selection = anchorCell = cursor = null;
    entry.setAttribute("aria-expanded",String(open));
    document.body.classList.toggle("chordOpen",open);
    document.body.classList.remove("chordCompact");
    panel.hidden = !open;
    queueMicrotask(()=>BareBars.sync());
    const feel = $("feelPanel");
    if (!open) {
      entry.closest(".tools").append(feel);
      if (view) $("grid").style.removeProperty("min-width");
      queueMicrotask(discard);
      return;
    }
    aim();
    lastHeight = null;
    lastScroll = $("timeline").scrollTop;
    panel.prepend(feel);
    paint(model,ti,pi,zoom/960);
    say("");
    drawStrip(true);
    revealTrack();
    // 音のない小節で開いたら、すぐ和音を選べる。
    const here = cell(bare ? bare.start : Math.max(p.start,Math.min(standing(),p.stop-1)));
    if (!showA && (melodyPart() || !model.plan.notes.some(n=>n.track===ti && n.start<here.b && n.start+n.len>here.a))) choose(here);
  }
  function paint(song,index,place,unit) {
    if (!entry) return;
    // 作っておいたクリップに音が入ったら、一度のCtrl+Zで両方戻るようにする。
    if (fresh && src !== fresh.made) {
      if (past.at(-1) === fresh.made) past.pop();
      fresh = null;
    }
    const track = song.tracks[index], origin = (index===ti ? bare?.start : null) ?? track.places[place]?.start ?? 0;
    const changed = view?.song !== song || view.index !== index || view.place !== place || view.origin !== origin;
    if (view?.identity !== songIdentity) guide = -1;
    if (changed && !opening && !saving && !$("listening").tap?.writing) {
      ChordTap.end();
      cancel();
      session = selection = anchorCell = cursor = null;
      sheet.hidden = true;
      say("");
    }
    view = {song,index,place,origin,unit,identity:songIdentity};
    entry.hidden = entry.disabled = !available(track);
    if (entry.disabled) tapButton(drumTrack(track) ? "ドラムではコードを叩けません" : "音符のあるパートを選んでください");
    if (entry.hidden && !panel.hidden) toggle(false);
    if (panel.hidden) return;
    $("bassShortcut").syncRange();
    const grid = $("grid");
    if (!ghost.isConnected) grid.append(ghost);
    const end = song.grid.at(song.grid.position(song.plan.end).bar+2);
    grid.style.minWidth = "max(100%, "+(54+(end-origin)*unit)+"px)";
    markers();
    drawStrip();
  }
  function back() {
    if ($("bassShortcut").matches(":popover-open")) return $("bassShortcut").hidePopover();
    if (ChordTap.state()) return ChordTap.end();
    if (active) { cancel(); drawStrip(true); }
    else { toggle(false); followPressed(entry); }
  }
  function keys(e) {
    if (e.isComposing || primaryModifier(e) || e.altKey || e.metaKey || e.target.closest("select,input,textarea")) return;
    const onStrip = strip.contains(e.target);
    if (e.key === "Escape") back();
    else if (e.key === " " && spacePlays(e)) {
      // 試している和音や叩いている刻みがある間は、曲を鳴らす前にそれを止める。
      if (!active && !ChordTap.state()) return;
      if (!e.repeat) {
        if (ChordTap.state()) ChordTap.end();
        else { cancel(); drawStrip(true); }
      }
    }
    else if (onStrip && ["ArrowLeft","ArrowRight"].includes(e.key)) {
      const here = cell(+e.target.dataset.at);
      const next = cell(e.key === "ArrowLeft" ? here.a-1 : here.b);
      choose(e.shiftKey && anchorCell ? anchorCell : next,next);
    } else if (session && ["ArrowUp","ArrowDown"].includes(e.key)) {
      const list = $("chordChoices").children;
      const i = [...list].findIndex(el=>el.getAttribute("aria-pressed")==="true");
      const el = list[Math.max(0,Math.min(list.length-1,i+(e.key==="ArrowDown"?1:-1)))];
      el.focus();
      el.click();
    } else if (e.key === "Enter" && active && (onStrip || e.target.closest("#chordChoices,#chordFamily,#chordHear,#chordAccept"))) {
      if (!e.repeat) commit();
    } else if (onStrip && ["Enter"," "].includes(e.key)) {
      if (!e.repeat) choose(cell(+e.target.dataset.at));
    } else {
      if (e.key === " ") e.stopPropagation();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  function bindBass() {
    const row=$("bassShortcut");
    let lastSong,lastKey;
    function target() {
      const range=repeatSelection.range();
      if (range) return [range[0],range[1]-1];
      // 和音を打った直後は、打った所へ。
      if (justTyped()) return [model.grid.position(typed.at).bar,model.grid.position(typed.end-1).bar];
      // 同じ和音を繰り返してある所なら、繰り返しの初めから終わりまで。
      const {start,stop}=sameBars(tr,p);
      return [model.grid.position(start).bar,model.grid.position(stop-1).bar];
    }
    row.syncRange=()=>{
      if (panel.hidden) return;
      const bars=target(), key=bars.join("-")+showA;
      if (lastSong===model && key===lastKey) return;
      lastSong=model;
      lastKey=key;
      $("bassBars").textContent=(bars[0]===bars[1]?bars[0]:bars.join("〜"))+"小節";
      const {reason:blocked,bass,a,b}=bassInput(model,bars);
      $("bassBars").textContent+="　"+(!bass ? "新しいベース" :
        bass.performance?.some(n=>n.start<b && n.start+n.len>a) ? "ベースを書き換える" : "ベースに入れる");
      const reason=showA?"編集するには B を選択してください":blocked;
      const kick=!!reason || bassInput(model,bars).kicks.length;
      for (const button of row.querySelectorAll("button")) {
        const missing=reason || (button.dataset.bass==="kick" && !kick ? "この範囲にキックを入れると使えます" : "");
        button.disabled=!!missing;
        button.title=missing || "この範囲のベースを「"+button.textContent+"」にします";
      }
    };
    for (const [id,{name}] of Object.entries(BassLine.patterns)) {
      const button=document.createElement("button");
      button.dataset.bass=id;
      button.textContent=name;
      button.onclick=()=>{
        if (showA || saving) return;
        saving=true;
        try {
          const next=bassPart(src,model,{bars:target(),id,track:ti});
          const parsed=parse(next);
          ChordTap.end();
          cancel();
          repeatSelection.keepRange(parsed);
          // 続けて別の弾き方を試しても、同じ小節に入れる。
          if (justTyped()) typed.source=next;
          if (!update(next,true,true,null,parsed)) return;
          if (anchorCell) choose(anchorCell,cursor,false);
          if (playing) start(null,true);
          msg("ベースに入れました");
        } catch (e) { msg(e.message); }
        finally { saving=false; }
      };
      row.append(button);
    }
  }
  function bind() {
    if (entry) return;
    entry = document.createElement("button");
    entry.id = "chordButton";
    entry.textContent = "コード";
    entry.setAttribute("aria-expanded","false");
    entry.setAttribute("aria-controls","chordPanel");
    $("feel").after(entry);
    ghost = document.createElement("div");
    ghost.id = "chordGhost";
    ghost.setAttribute("aria-hidden","true");
    panel = document.createElement("div");
    panel.id = "chordPanel";
    panel.hidden = true;
    panel.innerHTML = `
      <div id="chordHead">
        <div class="chordLine"><select aria-label="コードの区切り" id="chordUnit"><option>小節ごと</option><option>拍ごと</option></select>
          <label id="chordGuideRow">目印 <select id="chordGuide"></select></label>
          <input id="chordType" aria-label="コードを打つ" placeholder="C  F  G7  C" autocomplete="off" spellcheck="false">
          <span id="chordStatus" role="status"></span><span id="chordFocus"></span>
          <button id="followBass" hidden title="低いパートを、刻みを残してこのコードの音へ動かす"></button><button id="bassButton" popovertarget="bassShortcut" aria-haspopup="menu">ベース ▾</button></div>
        <div id="chordStrip" role="group" aria-label="コードを試す場所"></div>
      </div>
      <div id="chordSheet" hidden>
        <div class="chordLine"><span id="chordRef"></span><span id="chordNotice"></span></div>
        <div id="chordBody"><div class="chordCards"><div id="chordChoices"></div>
          <div id="chordFamily" role="group" aria-label="ルート音が同じコード"></div></div>
          <div class="chordLine">
            <details id="chordMore"><summary>ほかのコード</summary><div>
              <label title="ルート音(コードの名前の音)">ルート音 <select id="chordRoot"></select></label>
              <label>種類 <select id="chordKind"></select></label>
              <button id="chordHear">聴く</button>
              <label>一番下の音 <select id="chordBass"></select></label>
              <select id="chordTop" aria-label="積み方"><option value="smooth">前のコードに近く</option><option value="hold">上の音を残す</option></select>
            </div></details>
            <select id="chordMode" aria-label="コードを入れる所"><option value="part">コードのパートを作る</option><option value="swap">刻みを残して替える</option><option value="add">今の音に重ねる</option><option value="replace">置き換える</option></select>
            <span id="chordCount"></span>
          </div>
        </div>
        <div id="chordFoot"><button id="chordAccept" disabled>このコードにする</button><button id="chordBack">戻す</button></div>
      </div>`;
    $("roll").before(panel);
    // 欄を開いたまま別の小節を選んだ時も、打つ所をそこへ移す。
    document.addEventListener("pointerup",()=>setTimeout(()=>{
      const range = repeatSelection.range();
      if (!panel || panel.hidden || !range || range.made || range.join() === aimed || saving) return;
      aim();
      if (model.grid.at(range[0]) >= view.origin) choose(cell(model.grid.at(range[0])),undefined,false);
    }));
    const basses = document.createElement("div");
    basses.id = "bassShortcut";
    basses.className = "menu";
    basses.popover = "auto";
    basses.innerHTML = '<span id="bassBars"></span>';
    document.body.append(basses);
    // 同じ小節で聴き比べられるよう、選んでも閉じない。
    basses.addEventListener("toggle",e=>{
      if (e.newState !== "open") return;
      const at = $("bassButton").getBoundingClientRect(), box = basses.getBoundingClientRect();
      basses.style.left = Math.max(4,Math.min(at.right-box.width,innerWidth-box.width-4))+"px";
      basses.style.top = Math.max(4,Math.min(at.bottom+2,innerHeight-box.height-4))+"px";
      basses.querySelector("button:not(:disabled)")?.focus({focusVisible:false});
      menuOpened(basses,()=>basses.hidePopover());
    });
    bindBass();
    buttons($("chordFoot"),rhythm,changeRhythm);
    const tap=document.createElement("button");
    tap.id="chordTap";
    tap.textContent="● 叩く";
    tap.onclick=tapRhythm;
    const rest=document.createElement("button");
    rest.id="chordTapRest";
    rest.textContent="残りも同じ刻み";
    rest.title="この刻みを、後ろのコードにも付ける";
    rest.hidden=true;
    rest.onclick=()=>{
      const from=anchorCell, to=cursor, next=spread()?.();
      if (next && update(next,true,true) && from) choose(from,to,false);
      else tapButton();
    };
    $("chordFoot").lastChild.append(tap,rest);
    window.addEventListener("keydown",e=>{
      if (e.key==="Escape" && ChordTap.state()) {
        e.preventDefault();
        e.stopImmediatePropagation();
        ChordTap.end();
      }
    },true);
    window.addEventListener("pagehide",ChordTap.end);
    document.addEventListener("visibilitychange",()=>{ if (document.hidden) ChordTap.end(); });
    // 低い窓でも隠れないよう、確定の隣に置く。
    $("chordFoot").prepend($("chordFoot").lastChild);
    const target=document.createElement("span");
    target.id="chordRhythmTarget";
    $("chordFoot").prepend(target);
    strip = $("chordStrip");
    sheet = $("chordSheet");
    const style = document.createElement("style");
    style.textContent = `
      body.chordOpen {--toolsHeight:var(--barHeight,40px)!important}
      body.chordOpen.chordCompact {--songSize:clamp(calc(var(--refHeight,42px) + 68px),calc(100vh - 622px + var(--moreTracks,0px)),calc(200px + var(--moreTracks,0px)))!important}
      /* 和音の欄を開いても、二つのパートと下のボタンがそろって見える高さにする。 */
      body.chordOpen.chordCompact #addParts {margin:4px 0}
      body.chordOpen #rollDesk #listening {max-height:max(46px,calc(100% - 314px))}
      body.chordOpen #feelPanel:not([hidden]) {max-height:none;overflow:visible}
      #chordPanel {flex:none;position:relative;overflow:auto;max-height:var(--chordLimit,30vh);scrollbar-width:thin;
        font-size:12px;line-height:1.35;background:var(--panel);color:var(--ink);scroll-padding-top:82px;scroll-padding-bottom:34px}
      #chordPanel [hidden],#chordButton[hidden],#chordPanel[hidden] {display:none}
      #chordPanel :is(button,select) {font:inherit;color:var(--ink);background:var(--panel);padding:2px 5px;
        min-width:0;max-width:100%;border:1px solid var(--edge)}
      #chordPanel :is(button,select,summary):focus-visible {outline:2px solid var(--ink);outline-offset:-3px}
      #chordPanel button {transition:none}
      #chordStrip button small {font-size:11px;color:var(--muted)}
      #chordStrip button[aria-pressed=true] small {color:inherit}
      #chordPanel:not(.settling) button:hover:not(:disabled) {border-color:var(--accent)}
      #chordPanel button[aria-pressed=true],#chordButton[aria-expanded=true] {
        background:var(--accent);color:var(--on)}
      #chordPanel button[aria-pressed=true] {box-shadow:inset 0 0 0 2px currentColor}
      #chordHead,#chordFoot {position:sticky;background:var(--panel);z-index:2}
      #chordHead {top:0}
      #chordHead .chordLine {flex-wrap:nowrap}
      #chordType {flex:1 1 12ch;min-width:8ch;max-width:32ch;height:22px;box-sizing:border-box;font:inherit;padding:1px 5px}
      :root #chordType:focus-visible {outline-offset:-2px}
      #chordFocus {white-space:nowrap;min-width:0}
      #chordHead #chordGuideRow:not([hidden]) {display:flex;align-items:center;gap:3px}
      #chordPanel.narrow #chordGuide {max-width:10ch}
      #chordFoot {bottom:0;padding:3px;display:flex;align-items:center;border-top:1px solid var(--edge)}
      #chordFoot > button {margin-inline:3px;flex:none}
      .chordLine {display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px;padding:2px 5px;min-width:0}
      .chordLine label {white-space:nowrap}
      #bassBars {padding:3px 12px;font-size:12px}
      #followBass {flex:0 1 auto;min-width:0;max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #bassButton {flex:none;margin-left:auto}
      #chordGuide {max-width:16ch;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
      #chordFocus {margin-left:auto;overflow:hidden;text-overflow:ellipsis}
      #chordHead label {min-width:0;overflow:hidden}
      #chordStrip {height:28px;position:relative;margin-left:54px;overflow:clip;touch-action:none;user-select:none}
      #chordStrip.guided {height:52px}
      #chordStrip button {position:absolute;bottom:0;height:28px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0}
      #chordStrip.guided button {height:52px;display:flex;flex-direction:column-reverse;align-items:stretch;line-height:26px}
      #chordStrip span {display:block;height:24px;line-height:24px;background:var(--panel);color:var(--ink);overflow:hidden}
      #chordStatus {flex:1 1 0;min-width:0;padding-left:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #chordPanel.slim {scroll-padding-top:104px}
      #chordPanel.slim #chordHead .chordLine {flex-wrap:wrap}
      #chordPanel.narrow #chordFocus {max-width:20%}
      #chordPanel.narrow #chordType {flex-basis:8ch}
      /* 知らせが出ても、下の候補の位置を動かさない。 */
      #chordPanel.narrow #chordStatus {flex:0 1 auto}
      #chordPanel.slim #chordStatus {flex:1 0 100%;order:1;min-height:17px}
      #chordBody {display:grid;gap:2px;padding:3px}
      #chordChoices {display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:3px}
      #chordChoices button {height:auto;min-height:44px;white-space:normal;text-align:left;overflow-wrap:anywhere;word-spacing:-3px;letter-spacing:-.03em}
      #chordChoices strong {margin-right:-5px}
      .chordCards {min-width:0}
      .chordRhythm {display:flex;gap:3px;overflow-x:auto;min-width:0}
      #chordFoot .chordRhythm {margin-right:auto}
      #chordSheet.locked > :not(#chordFoot),#chordSheet.locked #chordFoot > :not(.chordRhythm),
      #chordSheet.locked [data-rhythm] {display:none}
      #chordRhythmTarget {white-space:nowrap;font-size:12px;margin-right:3px}
      .noteEditor .chordRhythm {margin-top:3px}
      .chordRhythm button {flex:none;white-space:nowrap;font-size:12px;padding:3px}
      .noteEditor .chordRhythm {flex-wrap:wrap}
      .noteEditor .chordRhythm button[aria-pressed=true] {background:var(--accent);color:var(--on)}
      #chordFamily {display:flex;gap:3px;overflow-x:auto}
      #chordFamily button {flex:none;margin-top:3px;min-height:44px}
      #chordChoices button > * {color:inherit}
      #chordChoices u {text-underline-offset:2px}
      #chordMore summary {cursor:pointer}
      #chordMore[open] {display:contents}
      #chordMore > div {display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px}
      #chordPanel.slim #chordChoices {grid-template-columns:repeat(3,minmax(0,1fr))}
      #chordPanel.short :is(#chordChoices,#chordFamily) button {min-height:28px;padding-block:1px}
      @media (max-height:760px) {
        #chordPanel #chordChoices button {min-height:30px;padding-block:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        #chordPanel #chordChoices strong {font-size:15px;margin-right:-7px}
        #chordPanel #chordFamily button {min-height:30px}
      }
      #chordPanel.short #chordHead .chordLine {flex-wrap:nowrap}
      #chordPanel.short #chordStatus {flex:0 1 auto;order:0;overflow-wrap:anywhere}
      #chordPanel.short .chordLine,#chordPanel.short #chordFoot {padding-block:1px}
      #chordPanel.moveHead #chordHead {position:static}
      #chordPanel.moveHead {scroll-padding-top:0}
      @media (max-width:1000px) {
        body.chordOpen.chordCompact {--songSize:calc(var(--refHeight,42px) + 80px)!important}
        body.chordOpen.chordCompact.railSlim {--songSize:calc(var(--refHeight,42px) + 120px)!important}
      }
      #chordGhost {position:absolute;inset:0;pointer-events:none;z-index:2;overflow:hidden}
      #chordGhost i {position:absolute;height:var(--row);box-sizing:border-box;border:2px dashed var(--ink);
        background:color-mix(in srgb,var(--accent) 36%,transparent)}
      #chordGhost i.cut {border:none;background:repeating-linear-gradient(135deg,var(--ink) 0 2px,transparent 2px 5px)}
    `;
    document.head.append(style);
    const input=$("chordType");
    input.onkeydown=e=>{
      e.stopPropagation();
      if (e.isComposing || e.keyCode===229) return;
      if (e.key==="Escape") {
        e.preventDefault();
        input.blur();
      } else if (primaryModifier(e) && e.code==="KeyZ" && !e.shiftKey && !input.value) {
        e.preventDefault();
        if (!e.repeat) $("undo").click();
      } else if (e.key==="Enter") {
        e.preventDefault();
        if (!e.repeat) typeNames(input);
      }
    };
    for (const k of ChordModel.kinds)
      $("chordKind").add(new Option(k === "m" ? "マイナー" : k || "メジャー",k));
    entry.onclick = e=>{
      toggle(panel.hidden);
      // 低い画面では欄が上へ広がり、押した所に候補が来る。マウスを動かすまで選ばせない。
      if (panel.hidden || !e.detail || e.pointerType === "touch") return;
      panel.classList.add("settling");
      const same = m=>Math.hypot(m.screenX-e.screenX,m.screenY-e.screenY) < 4;
      const moved = m=>{
        if (same(m)) { if (m.type === "click" && panel.contains(m.target)) { m.preventDefault(); m.stopPropagation(); } return; }
        panel.classList.remove("settling");
        for (const type of ["pointermove","click"]) removeEventListener(type,moved,true);
      };
      for (const type of ["pointermove","click"]) addEventListener(type,moved,true);
    };
    $("chordGuide").onchange = e=>{ guide = +e.target.value; drawStrip(); };
    $("chordUnit").onchange = e=>{
      beat = !!e.target.selectedIndex;
      if (selection) choose(cell(selection.a));
      else drawStrip();
    };
    $("chordMore").ontoggle = e=>{
      reflect();
      if (!e.target.open) return;
      $("chordRoot").value = active?.choice.root ?? 0;
      if (active) $("chordKind").value = active.choice.kind;
    };
    $("chordHear").onclick = ()=>{
      try { listen(ChordModel.choice(session,+$("chordRoot").value,$("chordKind").value)); }
      catch (e) { say(e.message); }
    };
    $("chordTop").onchange = e=>listen(active.choice,{top:e.target.value==="hold" ?
      session.previousTop ?? active.heard.result.pitches.at(-1) : null});
    $("chordBass").onchange = e=>listen(active.choice,{bass:e.target.value === "" ? null : +e.target.value});
    $("chordMode").onchange = e=>{
      chosenMode = true;
      if (active) listen(active.choice,modes(e.target.value));
      else reflect();
    };
    $("chordBack").onclick = back;
    $("chordAccept").onclick = commit;
    $("followBass").onclick = followBass;
    let drag;
    strip.onpointerdown = e=>{
      if (e.button || !e.target.closest("button")) return;
      drag = cell(+e.target.closest("button").dataset.at);
      strip.setPointerCapture(e.pointerId);
      e.preventDefault();
      choose(drag);
    };
    strip.onpointermove = e=>{
      if (!drag || !strip.hasPointerCapture(e.pointerId)) return;
      const next = cell(view.origin+($("roll").scrollLeft+e.clientX-strip.getBoundingClientRect().left)/view.unit);
      if (next.a !== cursor?.a) choose(drag,next);
    };
    strip.onlostpointercapture = ()=>drag = null;
    strip.onclick = e=>{
      const button = e.target.closest("button");
      if (!e.detail && button) choose(cell(+button.dataset.at));
    };
    strip.onfocusin = e=>$("chordFocus").textContent = e.target.title;
    strip.onfocusout = ()=>$("chordFocus").textContent = "";
    panel.onkeydown = e=>{ if (!e.target.closest("#feelPanel")) keys(e); };
    panel.addEventListener("focusin",e=>{
      if (e.target.closest("#feelPanel")) return;
      if (e.target.closest("#chordHead") && panel.scrollTop<$("feelPanel").offsetHeight)
        panel.scrollTop = $("feelPanel").offsetHeight;
    });
    const resize = ()=>{
      if (panel.hidden) return;
      const desk = $("rollDesk");
      const body = document.body;
      const roll = $("roll");
      // 参考曲を開いている分だけ、曲の一覧も広げて、今のパートを隠さない。
      body.style.setProperty("--refHeight",($("refLane").classList.contains("expanded") ? 0 : $("refLane").offsetHeight)+"px");
      // Leave one pixel for rounding between flex layout and integer client heights.
      const room = desk.clientHeight-$("listening").offsetHeight-1-(roll.offsetHeight-roll.clientHeight);
      const limit = room-160;
      // パートが3本以上ある曲では、一覧に四段までを回し、その次の端も見せる。
      const more = [0,40,80,92][Math.max(0,Math.min(3,model.tracks.length-2))];
      body.style.setProperty("--moreTracks",more+"px");
      if (limit<285) body.classList.add("chordCompact");
      // 窮屈な時だけ、候補2段が見える分をマス目から譲る。目盛りと音の三行は残す。
      const small = limit<285 && (innerWidth<1440 || innerHeight<900);
      const cards = $("chordChoices");
      const needed = sheet.hidden ? 0 : cards.offsetTop+cards.offsetHeight-$("feelPanel").offsetHeight+$("chordFoot").offsetHeight+2;
      const available = small ? Math.min(room-25-3*rowHeight,Math.max(limit,needed)) : limit;
      panel.classList.toggle("small",small);
      panel.style.setProperty("--chordLimit",Math.max(0,available)+"px");
      panel.classList.toggle("short",small && limit<160);
      panel.classList.toggle("narrow",innerWidth<=980 || panel.clientWidth<760);
      panel.classList.toggle("slim",panel.clientWidth<600);
      revealTrack();
      drawStrip();
      if (!sheet.hidden) fitChoices();
      if (active?.result && small) revealPitches(active.result.pitches);
    };
    $("chordChoices").ondblclick = $("chordFamily").ondblclick = place;
    const observer = new ResizeObserver(resize);
    for (const id of ["rollDesk","roll","listening","timeline","refLane"]) observer.observe($(id));
    const content = new ResizeObserver(()=>{
      if (!panel.hidden && !sheet.hidden && panel.classList.contains("small")) resize();
    });
    content.observe($("chordHead"));
    content.observe(sheet);
    $("timeline").addEventListener("scroll",()=>{
      if (!panel.hidden && $("timeline").scrollTop !== lastScroll) lastScroll = null;
    });
    window.addEventListener("resize",()=>{
      document.body.classList.remove("chordCompact");
      resize();
    });
    $("roll").addEventListener("scroll",()=>{ if (view && !panel.hidden && view.scroll !== $("roll").scrollLeft) drawStrip(); });
    $("feel").addEventListener("click",()=>{ if (!panel.hidden) panel.scrollTop = 0; });
    document.addEventListener("chord-held",e=>{
      held = e.detail;
      if (held.length) cancel();
      drawStrip();
    });
    window.addEventListener("blur",cancel);
    window.addEventListener("pagehide",cancel);
    document.addEventListener("visibilitychange",()=>{ if (document.hidden) cancel(); });
    document.addEventListener("pointerdown",e=>{
      if (active && !panel.contains(e.target) && e.target !== entry && !e.target.closest("#roll")) cancel();
      if (e.target.closest("#grid .key")) cancel();
    },true);
    paint(model,ti,pi,zoom/960);
    // 最初の表示は、この部品より先に済んでいる。曲の並びにコードの名前を足す。
    if (model.tracks.some((_,i)=>titles(i).length)) draw();
  }
  return {bind,paint,cancel,selectedRhythm,titles};
})();
if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded",ChordPanel.bind);
