// ドラムの刻みの下地。押すと普通の打音として入り、そのまま手で直せる。
const DrumBeats = (() => {
  const kick = 36, snare = 38, clap = 39, hat = 42, tom = 45, open = 46;
  // 一拍を960として、[位置(拍), 高さ, 強さ] を並べる。拍の数が違う拍子でも、頭と後ろの拍で組み立てる。
  const back = beats => Array.from({length:beats}, (_,b) => b).filter(b => b % 2 === 1 || (beats % 2 && b === beats-1 && beats > 1 && b % 2 === 0 && b > 1));
  const each = (beats, parts, fn) => Array.from({length:beats * parts}, (_,i) => fn(i / parts, i % parts, Math.floor(i / parts))).filter(Boolean);
  const patterns = {
    eight: {name:"8ビート", hits:(beats, part) => [
      [0,kick,104], ...(beats > 2 ? [[2,kick,92],[2.5,kick,100]] : []),
      ...back(beats).map(b => [b,snare,102]),
      ...each(beats, part, (at,i) => [at,hat,i ? 58 : 84,true]),
    ]},
    sixteen: {name:"16ビート", hits:(beats, part) => [
      [0,kick,104], ...(beats > 2 ? [[1.75,kick,82],[2.5,kick,100]] : []),
      ...back(beats).map(b => [b,snare,104]),
      ...(beats > 3 ? [[2.25,snare,34],[3.75,snare,40]] : []),
      ...each(beats, part * 2, (at,i) => [at,hat,i ? i === 1 ? 44 : i % 2 ? 48 : 68 : 88,true]),
    ]},
    four: {name:"四つ打ち", hits:beats => [
      ...each(beats, 1, at => [at,kick,106]),
      ...back(beats).map(b => [b,clap,92]),
      ...each(beats, 4, (at,i) => i === 2 ? [at,open,82] : [at,hat,[62,40,0,46][i]]),
    ]},
    half: {name:"ハーフタイム", hits:(beats, part) => [
      [0,kick,108], ...(beats > 3 ? [[.75,kick,84],[2.5,kick,94]] : []),
      [Math.floor(beats / 2),snare,110],
      ...each(beats, part, (at,i) => [at,hat,i ? 56 : 80,true]),
    ]},
    shuffle: {name:"シャッフル", hits:beats => [
      [0,kick,104], ...(beats > 2 ? [[5/3,kick,78],[2,kick,96]] : []),
      ...back(beats).map(b => [b,snare,102]),
      ...each(beats, 3, (at,i) => i === 1 ? null : [at,hat,i ? 56 : 86]),
    ]},
  };
  // 四小節ごとの終わりは、最後の一拍を次の小節へのつなぎにする。
  function fill(id, hits, beats) {
    if (beats < 3) return hits;
    const last = beats - 1, step = id === "shuffle" ? 1/3 : .25;
    const kept = hits.filter(([at]) => at < last);
    const roll = id === "shuffle" ? [[0,snare,104],[1,tom,78],[2,tom,98]] : [[0,snare,104],[1,snare,60],[2,tom,88],[3,tom,102]];
    return [...kept, ...(id === "four" ? [[last,kick,106]] : []), ...roll.map(([i,pitch,vel]) => [last + i * step,pitch,vel])];
  }
  function notes(id, {beats, beat, first, bars, triple}) {
    const list = [];
    for (let bar = 0; bar < bars; bar++) {
      const base = patterns[id].hits(beats, triple ? 3 : 2);
      const hits = bars >= 4 && bar % 4 === 3 ? fill(id, base, beats) : base, used = new Set();
      for (const [spot,pitch,vel,exact] of hits) {
        // 6/8のように一拍が三つに割れる拍子では、三つ割りの近い所へ寄せる。ハイハットは初めから割り切れる。
        const at = triple && !exact ? Math.round(spot * 3) / 3 : spot, key = pitch + "/" + at;
        if (at >= beats || used.has(key)) continue;
        used.add(key);
        list.push({start:(first + bar) * beats * beat + Math.round(at * beat), pitch, vel, len:240});
      }
    }
    return list.sort((a,b) => a.start - b.start || a.pitch - b.pitch);
  }
  function target() {
    const count = Math.max(1, Math.floor((gridClip.span ?? gridClip.bars * model.bar) / model.bar));
    const range = repeatSelection.range(), top = model.grid.position(p.start).bar;
    if (range) {
      const first = Math.max(0, range[0] - top), last = Math.min(count, range[1] - top);
      if (first < last) return {first, bars:last - first};
    }
    return {first:0, bars:count};
  }
  function put(id) {
    const chosen = repeatSelection.range(), before = src;
    // クリップのない小節を選んでいれば、そこに作ってから入れる。一度のCtrl+Zで両方戻す。
    if (chosen && !showA) {
      clipEdit.cover(chosen[0],chosen[1]);
      if (src!==before) repeatSelection.choose(chosen[0],chosen[1]);
    }
    const made = src!==before && src;
    const {first, bars} = target(), unit = 3840 / model.plan.denominator, count = model.bar / unit;
    const triple = model.plan.denominator >= 8 && count % 3 === 0, beats = triple ? count / 3 : count, beat = model.bar / beats;
    const from = first * model.bar, to = from + bars * model.bar;
    const range = repeatSelection.range();
    drumEdit(gridNotes.filter(n => n.start >= from && n.start < to), notes(id, {beats, beat, first, bars, triple}));
    if (made && src!==made && past.at(-1)===made) past.pop();
    clearNoteSelection();
    // 同じ小節で、ほかの刻みと比べられるように選んだままにする。
    if (range) repeatSelection.choose(range[0], range[1]);
  }
  const box = $("drumBeats");
  for (const [id, {name}] of Object.entries(patterns)) {
    const button = document.createElement("button");
    button.dataset.beat = id;
    button.textContent = name;
    button.onclick = () => put(id);
    box.append(button);
  }
  return {notes, patterns, sync() { for (const b of box.children) b.disabled = showA; }};
})();
