// 音のない小節を選んだら、マス目もその小節を空のまま見せる。前のクリップの音を、選んだ所の音と取り違えないように。
// 曲には何も足さず、最初の音を置いた時に、選んだ小節のクリップを作る。
let bare = null;
const BareBars = (() => {
  let back;
  function find() {
    const range = repeatSelection.range();
    if (!range || showA || alternate || Retake.active() || $("chordPanel")?.hidden===false) return null;
    if (range.part!=null && range.part!==ti) return null;
    const [first,last] = range, start = model.grid.at(first), stop = model.grid.at(last);
    if (tr.places.some(q=>q.start<stop && q.stop>start)) return null;
    const clip = {name:"",bars:Math.ceil((stop-start)/model.bar),notes:[],row:-1,end:-1};
    if (clip.bars*model.bar!==stop-start) clip.span = stop-start;
    return {name:"",clip,start,stop,bar:first,factor:1,song:model,track:ti};
  }
  // 選んだ小節が変わった時だけ描き直す。
  function sync(drawing) {
    const next = find();
    if (next && bare && next.song===bare.song && next.track===bare.track && next.start===bare.start && next.stop===bare.stop) return;
    if (!next && !bare) return;
    const roll = $("roll"), old = bare;
    if (next && !old) back = {place:p,left:roll.scrollLeft};
    bare = next;
    document.body.classList.toggle("bareBars",!!bare);
    if (!drawing) draw(true);
    roll.scrollLeft = bare ? 0 : back?.place===p ? back.left : roll.scrollLeft;
  }
  // 空の小節を見せている間だけ、描く側にはそこをクリップとして渡す。
  function show(work) {
    if (!bare) return work();
    const kept = [p,c,gridClip,gridNotes];
    [p,c,gridClip,gridNotes] = [bare,bare.clip,bare.clip,bare.clip.notes];
    try { return work(); }
    finally { [p,c,gridClip,gridNotes] = kept; }
  }
  // 最初に押した所からクリップを作る。何も置かずに離したら片付ける。どちらも一度の「元に戻す」で戻る。
  function open() {
    const {start,stop} = bare, former = src, home = pi, track = ti, song = songIdentity, left = $("roll").scrollLeft;
    const [first,last] = repeatSelection.range(), part = repeatSelection.range().part;
    clipEdit.make(ti,start,stop-start);
    if (src===former) return false;
    const made = joined = src;
    repeatSelection.choose(first,last,part);
    $("roll").scrollLeft = left;
    const close = ()=>setTimeout(()=>{
      removeEventListener("pointerup",close,true);
      removeEventListener("pointercancel",close,true);
      if (joined===made) joined = null;
      if (src!==made || past.at(-1)!==former || song!==songIdentity) return;
      update(past.pop(),false,true);
      select(track,home,true);
      repeatSelection.choose(first,last,part);
    });
    addEventListener("pointerup",close,true);
    addEventListener("pointercancel",close,true);
    return true;
  }
  return {sync,show,open};
})();
