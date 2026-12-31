// 連動しているクリップを直した時、一緒に変わった小節を知らせ、触った所だけの変更に直せるようにする。
const LinkedClips = (() => {
  const told = new Set();
  const body = (song,clip) => song.lines.slice(clip.row,clip.end+1);
  function edited(old,ti,place) {
    const track = model.tracks[ti], now = track?.places[pi];
    if (!place || place.implicit || place.section || now?.name!==place.name || now.start!==place.start || now.overrides) return;
    const others = track.places.filter(q=>q.name===now.name && q!==now);
    if (!others.length || old.tracks[ti]?.places.length!==track.places.length) return;
    const before = body(old,place.clip), song = songIdentity;
    if (before.join("\n")===body(model,now.clip).join("\n")) return;
    const key = JSON.stringify([songIdentity,track.name,now.name]);
    if (told.has(key)) return;
    const span = q=>barSpan(Math.floor(model.grid.number(q.start)),Math.ceil(model.grid.number(q.stop)));
    const spans = others.map(span);
    // 一緒に変わったクリップが見えていればその下、画面の外なら、直しているクリップの下に出す。
    const boxes = $("arr").querySelectorAll(".lane")[ti]?.querySelectorAll(".clip"), view = $("timeline").getBoundingClientRect();
    const anchor = [...others,now].map(q=>boxes?.[track.places.indexOf(q)]).find(box=>{
      const r = box?.getBoundingClientRect();
      return r?.width && r.left>=view.left+trackWidth && r.left<view.right-40;
    });
    const shown = callout.show(spans.slice(0,3).join("、")+(spans.length>3 ? "など"+spans.length+"か所" : "")+"も一緒に変わりました",anchor,{
      always:true, // MIDI鍵盤で弾いていて、画面に触れていない時も出す。
      label:span(now)+"だけ変える",
      run() {
        // 知らせが出た後に弾き足した音も、この小節に残す。
        const track = model.tracks[ti], here = track?.places.find(q=>q.name===now.name && q.start===now.start);
        if (songIdentity!==song || !here || here.overrides) return;
        const {clip} = here, name = unique(), after = body(model,clip);
        const head = ["clip "+name+(clip.generated ? " = "+clip.generated : " {"),...after.slice(1)];
        edit(lines=>{
          const place = ()=>{
            lines[here.row] = lines[here.row].replace(/(use\s+)\S+/,(_,use)=>use+name);
            lines.splice(here.row,0,...head);
          };
          const restore = ()=>lines.splice(clip.row,after.length,...before);
          // 後ろの行から直し、前の行の番号を動かさない。
          for (const change of here.row>clip.row ? [place,restore] : [restore,place]) change();
        });
      }
    });
    if (shown) told.add(key);
  }
  return {edited};
})();
