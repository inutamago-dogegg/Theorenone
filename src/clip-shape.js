const clipShape = (() => {
  // Keep playback notes outside the serializable song. A reparse creates new places.
  const entries = new WeakMap();
  function add(place, note) {
    let entry = entries.get(place);
    if (!entry) entries.set(place, entry = {notes: []});
    entry.notes.push(note);
    entry.style = undefined;
  }

  function style(place, scale, drums, previous) {
    const entry = entries.get(place);
    if (!entry) return "";
    if (entry.style && entry.scale === scale && entry.drums === drums) return entry.style;
    const {notes} = entry;
    const old = entries.get(previous);
    if (old?.style && old.scale === scale && old.drums === drums &&
        previous.stop-previous.start === place.stop-place.start &&
        notes.length === old.notes.length && notes.every((n,i) => {
          const a = old.notes[i];
          return n.pitch === a.pitch && n.len === a.len && n.start-place.start === a.start-previous.start;
        })) {
      entry.scale = scale;
      entry.drums = drums;
      return entry.style = old.style;
    }
    let low = 127, high = 0;
    const rows = drums && new Set();
    for (const n of notes) {
      if (drums) rows.add(n.pitch);
      else {
        if (n.pitch < low) low = n.pitch;
        if (n.pitch > high) high = n.pitch;
      }
    }
    const lanes = drums && [...rows].sort((a,b) => b-a);
    const range = Math.max(12, high-low);
    const width = Math.max(2, (place.stop-place.start)*scale-4);
    let path = "";
    // 頭の一打しかないクリップは、端のつまみに隠れて空に見えない長さで描く。
    const least = notes.every(n => (n.start-place.start)*scale < 5) ? 9 : 2;
    for (const n of notes) {
      const y = drums ? lanes.length === 1 ? 6 : 12*lanes.indexOf(n.pitch)/(lanes.length-1)
        : 6 + 6*(high+low-2*n.pitch)/range;
      const x = Math.min(width-2, Math.round((n.start-place.start)*scale));
      const length = Math.max(least, Math.round(n.len*scale));
      path += "M"+x+" "+(Math.round(y*10)/10)+"h"+length+"v2h-"+length+"z";
    }
    // One alpha mask, scaled vertically by CSS. No pointer targets or per-note elements.
    const svg = "%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 "+width+" 14%22 preserveAspectRatio=%22none%22%3E%3Cpath d=%22"+path+"%22/%3E%3C/svg%3E";
    entry.scale = scale;
    entry.drums = drums;
    return entry.style = ";--shape:url('data:image/svg+xml,"+svg+"')";
  }
  // 自動で付いた名前は、同じクリップを何か所かで使っていて見分けが要る時だけ出す。
  const plain = (name, track) => track && /^(part|chord|clip)\d+$/.test(name) &&
    track.places.filter(q => q.name === name).length === 1;
  function label(box, name, track) {
    // The selection alone can change too; the name is added once.
    if (box.dataset.clipName == null) box.title = box.title ? name + "　" + box.title : name;
    box.dataset.clipName = plain(name, track) ? "" : name;
    if (parseFloat(box.style.width) < 70) box.classList.add("compactName");
  }
  function preview(place,boxes,scale,drums) {
    const copy = {start:place.start,stop:place.stop};
    boxes.forEach((b,i)=>{
      const n=place.clip.notes[i];
      if (b.muted || !n) return;
      const pitch=(place.invert==null ? n.pitch : 2*place.invert-n.pitch)+(place.transpose??0);
      add(copy,{pitch,start:place.start+b.start*place.factor,len:b.len*place.factor});
    });
    return style(copy,scale,drums);
  }
  return {add, style, label, plain, preview};
})();

if (typeof document !== "undefined") {
  const sheet = document.createElement("style");
  sheet.textContent = `
    #arr .clip {
      padding:0; font-size:0;
      text-shadow:0 0 2px var(--panel); color:var(--ink);
    }
    #arr .clip > * { text-shadow:none; }
    #arr .clip::after {
      content:attr(data-clip-name); position:absolute; top:1px; left:16px; right:50%;
      line-height:15px; font-size:12px; overflow:hidden; text-overflow:ellipsis;
      pointer-events:none;
    }
    #arr .clip.short::after { right:34px; text-overflow:clip; }
    #arr .clip.short:not(.narrow,.active,:hover)::after { left:2px; }
    #arr .clip.narrow::after { left:2px; right:2px; }
    #arr .clip.compactName.active::after, #arr .clip.compactName:not(.narrow):hover::after {
      left:calc(100% + 2px); right:auto; max-width:120px; padding:0 3px;
      background:var(--panel); margin-left:max(0px, 30px - 100%);
    }
    #arr .clip[style*="--shape"]::before {
      content:""; position:absolute; inset:17px 0 2px; pointer-events:none;
      background:var(--ink); mask:var(--shape) 0 0 / 100% 100% no-repeat;
    }
    #arr .clip[data-clip-name=""][style*="--shape"]::before { inset:6px 0 5px; }
    #arr .clip:not([data-clip-name=""]) .clipChord { top:auto; bottom:0; }
    #arr .clip.active, #arr .clip:hover { z-index:1; }
    #arr .clip.compactName.active, #arr .clip.compactName:not(.narrow):hover { overflow:visible; }
    #arr .lane .clip:not(.narrow) .intent { max-width:calc(50% - 15px); height:16px; line-height:14px; }
    #arr .lane .clip.short:not(.narrow) .intent { max-width:18px; }

  `;
  document.head.append(sheet);
}
