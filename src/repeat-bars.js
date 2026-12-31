const repeatSelection = (() => {
  const arr = document.getElementById("arr");
  const button = document.getElementById("repeatBars");
  const band = document.createElement("div");
  band.id = "barRange";
  band.style.cssText = "position:absolute;inset-block:0;pointer-events:none;z-index:4;background:#36b99d35;border-inline:2px solid #28ad92";
  const action = button.cloneNode();
  action.id = "repeatRange";
  action.className = "hot";
  let range = null;
  const bars = () => range ?? [Math.floor(model.grid.number(p.start)), Math.ceil(model.grid.number(p.stop))];
  const x = bar => trackWidth + model.grid.at(bar) / model.bar * barWidth;
  button.style.cssText = "position:absolute;z-index:2;top:1px;height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 6px;font-size:12px";
  const actions = rangeActions(arr,band,action,button,()=>range,choose,clear,x,commit);
  function position() {
    button.style.left = $("timeline").scrollLeft + 8 + "px";
    if (!range) {
      button.style.maxWidth = trackWidth - 20 + "px";
      return;
    }
    // 横へ送っても、選んだ色をパートの名前の上へ重ねない。
    const under = $("timeline").scrollLeft + trackWidth - x(range[0]);
    band.style.clipPath = under > 0 ? "inset(0 0 0 " + under + "px)" : "";
    actions.position();
  }
  function draw() {
    if (range && (range.song !== model || selected!==-1 || noteGroup.size)) range = null;
    takeRail.range(range);
    document.getElementById("bassShortcut")?.syncRange();
    $("requestSelection")?.syncTarget();
    syncIdeaBars();
    $("refLane").paintAlternate?.();
    SongTools.mark();
    action.title=commandHint("全パートの小節を直後に複製","duplicate");
    // 一つのパートだけを選んでいる間は、色もそのパートの段だけに付ける。
    const only = range?.part!=null && arr.querySelectorAll(".lane")[range.part];
    if (range && !only) delete range.part;
    band.style.inset = only ? only.offsetTop+"px auto auto" : "0 auto";
    band.style.height = only ? only.offsetHeight+"px" : "";
    actions.sync(arr.querySelector(".ruler"));
    const [first, last] = bars();
    button.textContent = action.textContent = "この" + (last-first) + "小節を複製";
    // 一つのパートだけを後ろへずらすと、ほかのパートと合わなくなる。後ろに音があれば、入れ替えることをボタンに書く。
    action.hidden = !!only && !partHasNotes(model,range.part,first,last);
    action.classList.toggle("hot",!only || !partHasNotes(model,range.part,last,last+last-first));
    if (only) {
      const next = barSpan(last,last+last-first), over = partHasNotes(model,range.part,last,last+last-first);
      if (over) action.textContent = next+"を置き換える";
      action.title = commandHint(trackLabel(tr)+"の"+next+"を、この小節と同じ音に"+(over ? "置き換える" : "する"),"duplicate");
    }
    button.hidden = !!range || !model.plan.notes.length;
    if (!range) {
      band.remove();
      actions.group.remove();
      // The empty corner beside the bar numbers, next to the tracks it repeats.
      const ruler = arr.querySelector(".ruler");
      if (button.parentNode !== ruler) ruler.append(button);
      button.style.maxWidth = trackWidth - 20 + "px";
      if (!button.style.left) button.style.left = "8px";
      return;
    }
    arr.append(band);
    arr.append(actions.group);
    position();
  }
  function choose(first, last, part) {
    clearNoteSelection();
    range = Object.assign([first, last], { song: model, part });
    draw();
    BareBars.sync();
  }
  function clear() {
    if (range) {
      range = null;
      draw();
      BareBars.sync();
    }
  }
  function run() {
    const [first,last] = bars();
    if (range?.part!=null) return commit(()=>{
      const done = partBars(src,range.part,"copy",first,last,last);
      return {...done,message:partMoved(tr,first,last,done,"へ写しました")};
    },"part");
    commit(()=>{
      const done = Pickup.repeat(src,repeatBars(src,first,last),first,last,songIdentity);
      return {source:fillTail(done.source,first,last),first:last,last:last+last-first,
        message:done.count ? "弾き始めの"+done.count+"音も、"+done.bar+"小節目の終わりへ複製しました" : ""};
    },"repeat");
  }
  // 曲の終わりに残っている、何も入っていない小節へ複製した時は、その分を後ろへずらさず使う。
  function fillTail(made,first,last) {
    const {plan,grid,tracks,arrangement:a} = parse(src), end = grid.at(last);
    const spare = Math.min(last-first,Math.ceil(grid.number(plan.end))-last);
    if (spare < 1 || [...plan.notes,...plan.regions].some(n => (n.stop ?? n.start+(n.len ?? Infinity)) > end) ||
      [...plan.tempos.map(t => t.tick),...plan.meters.map(m => m[0]),...a.markers.map(m => m.tick),...a.sections.map(s => s.stop-1),
        ...(a.barNames ?? []).map(n => grid.at(n.last)-1),...tracks.flatMap(t => (t.automation ?? []).map(x => x.tick))].some(at => at >= end)) return made;
    try { return rangeEditor()(made,"delete",2*last-first,2*last-first+spare,null,songIdentity).source; }
    catch { return made; }
  }
  // 直すために選んだ小節は、書き出したい小節ではない。
  function used() { if (range) range.made = true; }
  function commit(change,op) {
    if ($("pinReference")?.getAttribute("aria-pressed") === "true")
      return msg("参考曲の「そろえるのをやめる」を押してから、小節を編集してください");
    if (alternate || listeningRange)
      return msg("聴き比べを終えてから小節を編集してください");
    if (showA) return msg(takeRail.active ? "編集するには「今の曲」を選んでください" : "編集するには B を選択してください");
    const same = op==="shift" || op==="slow" || op==="restore" || op==="part", part = range?.part;
    const bounds = same && loop ? SongTools.loop() : null;
    const phase = tick - p.start;
    let next;
    try { next = change(); }
    catch (e) { return msg(e.message); }
    if (next.source===src || !update(next.source, true, true)) return;
    if (op==="carry") return true;
    const {first,last} = next;
    if (same) {
      SongTools.keepLoop(bounds);
      const at = model.grid.at(first), until = model.grid.at(last), place = tr.places.findIndex(q=>q.stop>at && q.start<until);
      if (op==="part" && place>=0 && place!==pi) select(ti,place,true);
      choose(first,last,next.i ?? part);
      used();
      if (playing) start(null,true);
      msg(next.message);
      return;
    }
    if (op==="name" || op==="fade" || op==="continue") {
      choose(first,last,part);
      return used();
    }
    const at = model.grid.at(first), until = model.grid.at(last);
    let i = ti;
    const copied = q => q.start >= at && q.start < until;
    if (!tr.places.some(copied)) i = model.tracks.findIndex(t => t.places.some(copied));
    if (i >= 0) select(i, model.tracks[i].places.findIndex(copied), true);
    if (op==="cut") seek(at);
    if (op!=="delete") {
      choose(first,Math.max(first+1,last));
      used();
    }
    if (next.message) msg(next.message);
    followUntil = performance.now() + 4500;
    // 見えている間は送らない。隠れる時も、元の小節が残るように必要な分だけ送る。
    const view = $("timeline"), left = x(first)-trackWidth, right = x(Math.max(first+1,last));
    if (left < view.scrollLeft) view.scrollLeft = Math.max(0,left-10);
    else if (right > view.scrollLeft+view.clientWidth) view.scrollLeft = Math.min(left-10,right-view.clientWidth+barWidth);
    position();
    if (playing) {
      // Reuse the A/B crossfade so the previous buffer plays until the new one is ready.
      if (loop) tick = SongTools.loop()[0] + Math.max(0, phase) % (SongTools.loop()[1]-SongTools.loop()[0]);
      wakeClock();
      start(null, true);
    }
  }
  button.onclick = action.onclick = e => {
    e.stopPropagation();
    run();
  };
  document.getElementById("timeline").addEventListener("scroll", position);
  function key(e,id) {
    if (id==="paste" && !selectedNotes().length && CarryBars.ready()) {
      if (!e.repeat) CarryBars.paste();
      return true;
    }
    if (id==="paste" && !selectedNotes().length && PartBars.ready()) {
      if (!e.repeat) actions.pastePart();
      return true;
    }
    if (actions.key(e,id)) return true;
    if (id!=="duplicate" || selectedNotes().length) return false;
    if (!e.repeat) run();
    return true;
  }
  return { draw, key, clear, commit, range:()=>range,
    // 編集した後に選び直す時は、書き出す範囲にしない。
    choose(first,last,part,edited = true) { choose(first,last,part); if (edited) used(); },
    // 参考曲と交互に聴くために選んだ小節も、書き出したい小節ではない。
    compared() { if (range) range.compared = true; },
    keepRange(other,edited = true) { if (range) range.song = other; if (edited) used(); } };
})();
