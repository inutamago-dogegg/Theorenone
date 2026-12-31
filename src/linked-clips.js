// 連動しているクリップを直した時、一緒に変わった小節を知らせ、触った所だけの変更に直せるようにする。
const LinkedClips = (() => {
  const told = new Set();
  const body = (song,clip) => song.lines.slice(clip.row,clip.end+1);
  function edited(old,ti,place) {
    const track = model.tracks[ti], now = track?.places[pi];
    if (!place || place.implicit || place.section || now?.name!==place.name || now.start!==place.start || now.overrides) return;
    const others = track.places.filter(q=>q.name===now.name && q!==now);
    if (!others.length || old.tracks[ti]?.places.length!==track.places.length) return;
    const before = body(old,place.clip), after = body(model,now.clip);
    if (before.join("\n")===after.join("\n")) return;
    const key = JSON.stringify([songIdentity,track.name,now.name]);
    if (told.has(key)) return;
    told.add(key);
    const span = q=>barSpan(Math.floor(model.grid.number(q.start)),Math.ceil(model.grid.number(q.stop)));
    const spans = others.map(span);
    const text = src;
    // 一緒に変わったクリップが見えていれば、その下に出す。
    const boxes = $("arr").querySelectorAll(".lane")[ti]?.querySelectorAll(".clip"), view = $("timeline").getBoundingClientRect();
    const anchor = others.map(q=>boxes?.[track.places.indexOf(q)]).find(box=>{
      const r = box?.getBoundingClientRect();
      return r?.width && r.left>=view.left+trackWidth && r.left<view.right-40;
    });
    callout.show(spans.slice(0,3).join("、")+(spans.length>3 ? "など"+spans.length+"か所" : "")+"も一緒に変わりました",anchor,{
      label:span(now)+"だけ変える",
      run() {
        if (src!==text) return;
        const name = unique(), head = ["clip "+name+(now.clip.generated ? " = "+now.clip.generated : " {"),...after.slice(1)];
        edit(lines=>{
          const place = ()=>{
            lines[now.row] = lines[now.row].replace(/(use\s+)\S+/,(_,use)=>use+name);
            lines.splice(now.row,0,...head);
          };
          const restore = ()=>lines.splice(now.clip.row,after.length,...before);
          // 後ろの行から直し、前の行の番号を動かさない。
          for (const change of now.row>now.clip.row ? [place,restore] : [restore,place]) change();
        });
      }
    });
  }
  return {edited};
})();
