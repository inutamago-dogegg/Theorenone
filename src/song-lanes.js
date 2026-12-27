// Slots stay in DOM order. Event handlers resolve their slot in the current score.
function createSongLanes() {
  let rows = [], prefix = [], heading, active;
  function material(t,i,old) {
    const {bar,plan} = model;
    const drums = drumTrack(t), open = visibleVolumes.has(t.name);
    const key = JSON.stringify([t.name,trackLabel(t),t.meta,t.mute,t.solo,
      t.vst?.plugin ?? voices[t.voice],open,trackWidth,barWidth,bar,
      open && [t.combined ?? t.automation,t.clipPoints,t.macroPoints],
      t.regions,(open || t.regions?.length) && [plan.bpm,plan.tempos]]);
    const clips = t.places.map((q,j) => {
      const d = trackIntent(t,q);
      const overlap = t.places.some((x,k)=>k!==j && x.start<q.stop && x.stop>q.start);
      const left = trackWidth + q.start/bar*barWidth;
      const width = Math.max(2,(q.stop-q.start)/bar*barWidth-2);
      const shape = clipShape.style(q,barWidth/bar,drums,old?.clips[j]?.place);
      return {place:q,left,width,shape,d,overlap,
        memo:d && JSON.stringify([d.from,d.to,d.values])};
    });
    return {key,clips,color:trackPaint(i)};
  }
  function same(a,b) {
    return a && a.place.name===b.place.name && a.left===b.left && a.width===b.width &&
      a.shape===b.shape && a.memo===b.memo && a.overlap===b.overlap;
  }
  function reconcile(before,clips,create) {
    clips.forEach((item,j)=>{
      const prev = before[j];
      item.box = same(prev,item) ? prev.box : create(item,j,prev?.box);
    });
  }
  function header(el,t,i) {
    const {plan,bar} = model;
    el.querySelectorAll(".row,svg,.audioBlock").forEach(node=>node.remove());
    el.style.height = "";
    el.insertAdjacentHTML("afterbegin",
      '<div class="row"><small>' +
      String(i + 1).padStart(2, "0") +
      "</small><b>" +
      t.name +
      '</b><div class="spacer"></div><button class="' +
      (t.mute ? "on" : "") +
      '" aria-label="ミュート" aria-pressed="' +
      Boolean(t.mute) +
      '">M</button><button class="' +
      (t.solo ? "on" : "") +
      '" aria-label="ソロ" aria-pressed="' +
      Boolean(t.solo) +
      '">S</button></div>');
    const row = el.firstChild;
    row.querySelector("b").textContent = trackLabel(t);
    if (t.meta) {
      const title = row.querySelector("b");
      title.title = [t.name, t.meta.role, t.meta.memo]
        .filter(Boolean)
        .join("\n");
    }
    row.onclick = (e) => {
      if (e.target.closest("button")) return;
      const t = model.tracks[i];
      const same = t.places.findIndex(q => q.start <= p.start && p.start < q.stop);
      select(i, Math.max(0,same), true);
    };
    row
      .querySelectorAll("button")
      .forEach(
        (btn, k) =>
          (btn.onclick = () => {
            const t = model.tracks[i];
            mix(t, k ? { solo: 1 - t.solo } : { mute: 1 - t.mute }); }),
      );
    const tag = document.createElement("span");
    tag.className = "voiceTag";
    tag.textContent = t.vst?.plugin ?? voices[t.voice];
    tag.title = tag.textContent;
    el.querySelector(".spacer").after(tag);
    volumeLine(el,t,i);
    for (const [k,r] of (t.regions ?? []).entries()) {
      let m = timeline(plan),
        block = document.createElement("div");
      block.className = "audioBlock";
      block.style.left = trackWidth + (r.start / bar) * barWidth + "px";
      block.style.width =
        Math.max(
          3,
          ((m.tick(m.seconds(r.start) + r.length / 44100) - r.start) / bar) *
            barWidth,
        ) + "px";
      block.title = "音声素材 " + r.id.slice(0, 8);
      block.onclick = () => {
        select(i, 0);
        seek(model.tracks[i].regions[k].start);
        soundPage = "2";
        soundPanel();
      };
      el.append(block);
    }
  }
  function makeClip(el,i,j,item) {
    const box = document.createElement("div");
    box.className = "clip";
    box.setAttribute("style","left:"+item.left+"px;width:"+item.width+"px"+item.shape);
    box.textContent = item.place.name;
    clipEdit.decorate(box,model.tracks[i],j);
    clipShape.label(box,item.place.name);
    const clip = box, d = item.d;
    const badge = document.createElement("button");
    badge.className = d ? "intent" : "intent empty";
    badge.textContent = d ? d.values.filter(Boolean).join(" · ") : "＋ メモ";
    badge.title = d ? d.from + "–" + d.to + "小節　" + badge.textContent : "この区間の設計を記録";
    badge.onpointerdown = e => e.stopPropagation();
    badge.onclick = () => {
      select(i,j);
      $("phraseIntent").focus();
    };
    clip.append(badge);
    volumeHandles(el,box,j);
    box.onpointerdown = (e) => {
      if (e.button !== 0) return;
      const t = model.tracks[i], q = t.places[j], bar = model.bar;
      box.setPointerCapture(e.pointerId);
      const hint = document.createElement("span");
      hint.className = "clipDrop";
      hint.style.cssText = "position:absolute;top:0;bottom:0;z-index:6;pointer-events:none;white-space:nowrap";
      const label = document.createElement("b");
      label.style.cssText = "background:#222;color:white;padding:2px 5px";
      hint.append(label);
      const edges = [...new Set(t.places.filter(x => x !== q).flatMap(x => [x.start, x.stop]))];
      let drop;
      box.onpointermove = (ev) => {
        if (showA) return;
        const delta = Math.max(
          1 - Math.floor(q.bar),
          Math.round((ev.clientX - e.clientX) / barWidth),
        );
        const x = ev.clientX - el.getBoundingClientRect().left - trackWidth;
        const under = x / barWidth * bar;
        const over = t.places.find(y => y !== q && y.start <= under && under < y.stop);
        // Anywhere on another clip inserts on its nearer side, so the target is never a thin line.
        const edge = over
          ? under < (over.start + over.stop) / 2 ? over.start : over.stop
          : edges.find(at => Math.abs(at / bar * barWidth - x) <= 6);
        const dest = delta ? model.grid.at(Math.floor(q.bar) + delta) : q.start;
        drop = clipDrop(t.places, q, edge, dest);
        const insert = edge != null;
        box.style.transform = insert ? "" : "translateX(" + (dest - q.start) / bar * barWidth + "px)";
        if (!drop.error && !drop.changes.size) return hint.remove();
        // Keep the line clear of the playhead at the start of the song.
        hint.style.left = trackWidth + (edge ?? dest) / bar * barWidth + (edge === 0 ? 3 : 0) + "px";
        hint.style.borderLeft = insert ? "3px solid #d34b16" : "";
        label.textContent = drop.error || ((insert ? "挿入" : "移動") +
          fixedAutomation(t));
        el.append(hint);
        label.style.position = "absolute";
        label.style.right = hint.getBoundingClientRect().left + label.offsetWidth > $("timeline").getBoundingClientRect().right ? "3px" : "";
      };
      const clear = () => {
        hint.remove();
        box.style.transform = "";
        box.onpointermove = box.onpointerup = box.onpointercancel = box.onlostpointercapture = null;
        cancelClipDrag = null;
        if (box.hasPointerCapture(e.pointerId)) box.releasePointerCapture(e.pointerId);
      };
      cancelClipDrag = box.onpointercancel = box.onlostpointercapture = clear;
      box.onpointerup = () => {
        clear();
        if (model.tracks[i] !== t) return;
        if (drop?.error) return msg(drop.error);
        if (drop?.changes.size && !editPlacement(t, lines => {
          for (const [item, text] of drop.changes) {
            if (item.implicit) lines.splice(item.row, 0, "  " + text);
            else lines[item.row] = lines[item.row].replace(/\S.*/, text);
          }
        })) return;
        select(i, j);
      };
    };
    return box;
  }
  function drawRows(arr,bars,ruler,selectionOnly) {
    const {tracks,bar,plan} = model;
    if (!rows.length || !selectionOnly) {
      if (!arr.querySelector("#newtrack")) {
        arr.innerHTML =
      '<button id="newtrack">＋ トラックを追加</button><div class="head" id="songHead"></div>';
        click("newtrack", () => {
          const tracks = model.tracks;
          let n = tracks.length + 1;
          while (tracks.some((x) => x.name === "Track_" + n)) n++;
          if (update(src + "\n" + trackText("Track_" + n)))
            select(tracks.length, 0);
        });
      }
      const html =
      (plan.meters.length
        ? model.grid.ruler(bars * bar, barWidth / bar, trackWidth)
        : ruler(bars, trackWidth, barWidth, 1)) +
      arrangementLane(model);
      if (html !== heading) {
        heading = html;
        prefix.forEach(node=>node.remove());
        const template = document.createElement("template");
        template.innerHTML = html;
        prefix = [...template.content.children];
        arr.prepend(template.content);
        prefix[0].onclick = (e) =>
          seek(
            Math.round(
              ((e.clientX - arr.getBoundingClientRect().left - trackWidth) / barWidth) *
                model.plan.beats,
            ) *
              (3840 / model.plan.denominator),
          );
      }
      while (rows.length > tracks.length) rows.pop().el.remove();
      tracks.forEach((t,i)=>{
        const old = rows[i], next = material(t,i,old);
        const el = next.el = old?.el ?? document.createElement("div");
        if (!old) {
          el.className = "lane";
          $("newtrack").before(el);
        }
        if (old?.color !== next.color) el.style.setProperty("--color",next.color);
        next.width = arr.style.width;
        if (old?.key !== next.key || old.width !== next.width) header(el,t,i);
        const before = old?.clips ?? [];
        for (let j=next.clips.length;j<before.length;j++) before[j].box.remove();
        reconcile(before,next.clips,(item,j,prev)=>{
          const box = makeClip(el,i,j,item);
          if (prev) prev.replaceWith(box);
          else (j ? next.clips[j-1].box : el.firstChild).after(box);
          return box;
        });
        rows[i] = next;
      });
    }
    const next = [rows[ti].el.firstChild,rows[ti].clips[pi].box];
    next.forEach((node,k)=>{
      if (active?.[k] !== node) {
        active?.[k].classList.remove("active");
        node.classList.add("active");
      }
    });
    active = next;
  }
  function preview({ti,pi},boxes) {
    const item = rows[ti]?.clips[pi];
    if (!item) return;
    const shape = boxes ? clipShape.preview(item.place,boxes,barWidth/model.bar,drumTrack(model.tracks[ti])) : item.shape;
    item.box.style.setProperty("--shape",shape.slice(";--shape:".length));
  }
  return {draw:drawRows,material,reconcile,preview,box:(i,j)=>rows[i]?.clips[j]?.box};
}
const songLanes = createSongLanes();
