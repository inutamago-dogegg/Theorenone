// 選んだクリップと、すぐ前後に続く同じ音の繰り返しをまとめた範囲。頭の前の弾き始めの音だけの違いは、同じとみなす。
function sameBars(t,place) {
  const key = q => new Set([...placedNotes(q,model.bar,()=>{})].map(n=>n.start-q.start+"/"+n.pitch));
  const home = key(place), size = place.stop-place.start;
  const same = q => {
    if (q.stop-q.start!==size) return false;
    const other = key(q), [few,many] = other.size<home.size ? [other,home] : [home,other];
    return few.size>0 && many.size-few.size<=4 && many.size<few.size*2 && [...few].every(k=>many.has(k));
  };
  let {start,stop} = place, q;
  while ((q = t.places.find(o=>o.stop===start && same(o)))) start = q.start;
  while ((q = t.places.find(o=>o.start===stop && same(o)))) stop = q.stop;
  return {start,stop};
}
// Slots stay in DOM order. Event handlers resolve their slot in the current score.
function createSongLanes() {
  let rows = [], prefix = [], heading, active;
  function material(t,i,old) {
    const {bar,plan} = model;
    const drums = drumTrack(t), open = visibleVolumes.has(t.name);
    const key = JSON.stringify([t.name,trackLabel(t),t.meta,t.mute,t.solo,
      t.vst?.plugin ?? voiceLabel(t.voice),open,trackWidth,barWidth,bar,
      [t.combined ?? t.automation,open && [t.clipPoints,t.macroPoints]],
      t.regions,t.regions?.map(r=>AudioLanes.name(r)),(open || t.regions?.length || (t.combined ?? t.automation)?.length) && [plan.bpm,plan.tempos]]);
    const clips = t.places.map((q,j) => {
      const d = trackIntent(t,q);
      const overlap = t.places.some((x,k)=>k!==j && x.start<q.stop && x.stop>q.start);
      const left = trackWidth + q.start/bar*barWidth;
      const width = Math.max(2,(q.stop-q.start)/bar*barWidth-2);
      const shape = clipShape.style(q,barWidth/bar,drums,old?.clips[j]?.place);
      // コードの名前は、隣と重ならない広さの時だけ出す。
      const names = drums || typeof ChordPanel === "undefined" ? [] : ChordPanel.titles(i).filter(n=>n.at>=q.start && n.at<q.stop)
        .map(n=>[Math.round((n.at-q.start)/bar*barWidth),n.text]);
      const roomy = names.every(([x],k)=>(names[k+1]?.[0] ?? width)-x>=names[k][1].length*7+6);
      return {place:q,left,width,shape,d,overlap,names:roomy ? names : [],
        memo:d && JSON.stringify([d.from,d.to,d.values])};
    });
    return {key,clips,color:trackPaint(i)};
  }
  function same(a,b) {
    return a && a.place.name===b.place.name && a.left===b.left && a.width===b.width &&
      a.shape===b.shape && a.memo===b.memo && a.overlap===b.overlap && a.names.join()===b.names.join();
  }
  function reconcile(before,clips,create) {
    clips.forEach((item,j)=>{
      const prev = before[j];
      item.box = same(prev,item) ? prev.box : create(item,j,prev?.box);
    });
  }
  function header(el,t,i) {
    const {plan,bar} = model;
    el.querySelectorAll(".row,svg,.audioBlock,.lineGlance").forEach(node=>node.remove());
    el.style.height = "";
    delete el.dataset.audioHeight;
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
    SongTools.header(row,i);
    const title = row.querySelector("b");
    title.textContent = trackLabel(t);
    // 半角は半分の幅として数える。
    title.classList.toggle("long",title.textContent.replace(/[ -~]/g,"").length*2+(title.textContent.match(/[ -~]/g)?.length ?? 0) > 12);
    if (t.meta) {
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
    tag.textContent = t.vst?.plugin ?? voiceLabel(t.voice);
    tag.title = tag.textContent;
    // 名前が楽器のままの間は、同じ言葉を二度出さない。
    tag.hidden = trackLabel(t).startsWith(tag.textContent);
    el.querySelector(".spacer").after(tag);
    volumeLine(el,t,i);
    AudioLanes.draw(el,t,i);
  }
  function makeClip(el,i,j,item) {
    const box = document.createElement("div");
    box.className = "clip";
    box.setAttribute("style","left:"+item.left+"px;width:"+item.width+"px"+item.shape);
    box.textContent = item.place.name;
    clipEdit.decorate(box,model.tracks[i],j);
    clipShape.label(box,item.place.name,model.tracks[i]);
    const clip = box, d = item.d;
    for (const [x,text] of item.names) {
      const name = document.createElement("span");
      name.className = "clipChord";
      name.style.left = Math.max(14,x)+"px"; // 左上の角のつまみをよける
      name.textContent = text;
      box.append(name);
    }
    const badge = document.createElement("button");
    badge.className = d ? "intent" : "intent empty";
    badge.textContent = d ? d.values.filter(Boolean).join(" · ") : "＋ メモ";
    badge.title = d ? d.from + "–" + d.to + "小節　" + badge.textContent : "この区間の設計を記録";
    badge.onpointerdown = e => e.stopPropagation();
    badge.onclick = () => {
      select(i,j);
      $("partMore").open = true;
      $("phraseIntent").focus();
    };
    clip.append(badge);
    volumeHandles(el,box,j);
    SongTools.edges(box,i,j);
    box.onpointerdown = (e) => {
      if (macContextClick(e)) return;
      if (e.button !== 0) return;
      const t = model.tracks[i], q = t.places[j], bar = model.bar;
      const hint = document.createElement("span");
      hint.className = "clipDrop";
      hint.style.cssText = "position:absolute;top:0;bottom:0;z-index:6;pointer-events:none;white-space:nowrap";
      const label = document.createElement("b");
      label.style.cssText = "background:#222;color:white;padding:2px 5px";
      hint.append(label);
      const edges = [...new Set(t.places.filter(x => x !== q).flatMap(x => [x.start, x.stop]))];
      let drop;
      const move = (ev) => {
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
      };
      const finish = () => {
        if (model.tracks[i] !== t) return;
        if (drop?.error) return msg(drop.error);
        if (drop?.changes.size && !editPlacement(t, lines => {
          for (const [item, text] of drop.changes) {
            if (item.implicit) lines.splice(item.row, 0, "  " + text);
            else lines[item.row] = lines[item.row].replace(/\S.*/, text);
          }
        })) return;
        if (drop?.changes.size || !q.clip.notes.length) return select(i, j, playing && SongTools.pinned());
        // 押した小節から直せるように、再生位置もマス目もその小節へ。長いクリップでも、頭へ戻らない。まだ何もないクリップは、頭から入れる。
        const x = e.clientX - $("arr").getBoundingClientRect().left - trackWidth;
        select(i, j, true);
        const at = Math.max(p.start, model.grid.at(Math.floor(model.grid.number(Math.max(0, x*model.bar/barWidth)))));
        if (!alternate && !(playing && (SongTools.pinned() || liveEffects.visible()))) seek(Math.min(at, p.stop-1), false);
        showBar(at);
      };
      SongTools.drag(box,e,i,j,el,hint,label,move,finish,clear);
    };
    return box;
  }
  function drawRows(arr,bars,ruler,selectionOnly) {
    const {tracks,bar,plan} = model;
    if (!rows.length || !selectionOnly) {
      if (!arr.querySelector("#newtrack")) {
        arr.innerHTML =
      '<div id="addParts"><button id="newtrack">＋ トラック</button><button id="addAudio">＋ 音声</button><button id="addReference">＋ 参考曲</button><button id="addBeside" title="残した絵や動画を横に出す">絵・動画</button></div><div class="head" id="songHead"></div>';
        click("addAudio", () => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "audio/*";
          input.multiple = true;
          input.onchange = () => { if (input.files.length) useAudioFiles([...input.files]).catch(e=>msg(e.message)); };
          input.click();
        });
        click("addReference", () => {
          // 先頭は見出しなので、選べる曲が無ければ、すぐファイルを選ぶ。開けるまで画面は変えない。
          if ($("refList").options.length <= 1 && !ReferenceScore.list().length) return $("refFile").click();
          ViewMenu.showReference();
          $("refManager").showPopover();
        });
        click("addBeside", () => beside.choose());
        click("newtrack", () => {
          const tracks = model.tracks;
          let n = tracks.length + 1;
          while (tracks.some((x) => x.name === "Track_" + n)) n++;
          // 選んだ小節があればそこへ。なければ、選んでいたクリップと同じ所から、名前を付けた区間かクリップの終わりまで。
          // 同じ小節を繰り返してある所なら、繰り返しの初めから終わりまで。
          const grid = model.grid, range = repeatSelection.range(), near = !range && tr?.places[pi] ? sameBars(tr,tr.places[pi]) : null;
          const first = range ? range[0] : near ? Math.floor(grid.number(near.start)) : 1, begin = grid.at(first);
          const section = model.arrangement?.sections.find(s=>s.begin === begin);
          const stop = range ? grid.at(range[1]) : near?.start === begin ? Math.max(near.stop,section?.stop ?? 0) : begin;
          const size = stop-begin;
          const count = Math.max(4,Math.ceil(size/model.bar));
          const text = trackText("Track_" + n).replace("bars 4","bars "+count+(count*model.bar > size && size > 3*model.bar ? "\n    span "+size : "")).replace("at bar 1 ","at bar "+first+" ");
          if (update(src + "\n" + text)) {
            select(tracks.length, 0);
            // 次の「＋ トラック」まで見えるように、一番下へ送る。
            $("timeline").scrollTop = $("timeline").scrollHeight;
            // 足した後は、たいてい楽器を選ぶ。鍵盤はそのまま弾けるように、入力欄へは移らない。
            // 参考曲を聴きながら足した時は、参考曲を開いたままにする。
            if (!$("refLane").classList.contains("expanded")) soundPicker.open(false, true);
            // Enterでもう一つ足さないように、押したボタンから離れる。
            document.activeElement?.blur();
          }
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
          $("addParts").before(el);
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
      SongTools.layout(rows);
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
