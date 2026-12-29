const drumKeys = {
  kick: 36,
  snare: 38,
  clap: 39,
  hat: 42,
  openhat: 46,
  tom: 45,
  crash: 49,
  ride: 51,
  shaker: 82,
};
function patternLine(pattern, line, row, check) {
  let [key, ...values] = line.split(/\s+/);
  if (key === "steps") {
    check(
      values.length === 1 &&
        Number.isInteger(+values[0]) &&
        +values[0] > 0 &&
        +values[0] <= 256,
    );
    pattern.steps = +values[0];
    pattern.stepsRow = row;
  } else if (Object.hasOwn(drumKeys, key)) {
    let text = values.join("");
    check(
      text.length === pattern.steps &&
        /^[.xXo-]+$/.test(text) &&
        !/^-/.test(text) &&
        !/\.-/.test(text),
      "ステップ数・継続位置を確認してください",
    );
    check(!pattern.lanes[key]);
    pattern.lanes[key] = { text, row };
  } else if (key === "unit") {
    pattern.unit = fraction(values[0]);
    check(pattern.unit >= 1);
  } else if (["degrees", "tones", "velocity", "offset", "gate"].includes(key)) {
    let body = values.join(" ");
    check(body.startsWith("[") && body.endsWith("]"));
    let numbers = body
      .slice(1, -1)
      .trim()
      .split(/\s+/)
      .map((v) => Number(v.replace(/(ms|%)$/, "")));
    check(
      numbers.length > 0 &&
        numbers.every(
          (n) =>
            (Number.isInteger(n) && n >= { offset: -1000 }[key]) ||
            (Number.isInteger(n) && n >= 1),
        ),
    );
    check(
      numbers.every(
        (n) =>
          n <=
          { velocity: 127, offset: 1000, gate: 400, tones: 12, degrees: 22 }[
            key
          ],
      ),
    );
    pattern[key] = numbers;
  } else check(false, "パターンの指定を確認してください");
}
function drumNotes(pattern, bar) {
  let notes = [];
  for (let [id, lane] of Object.entries(pattern.lanes)) {
    let last = null;
    for (let [i, ch] of [...lane.text].entries()) {
      let start = Math.round((i * bar) / pattern.steps),
        stop = Math.round(((i + 1) * bar) / pattern.steps);
      if (ch === ".") continue;
      if (ch === "-") {
        last.len = stop - last.start;
        continue;
      }
      last = {
        start,
        len: stop - start,
        vel: { X: 116, x: 88, o: 50 }[ch],
        pitch: drumKeys[id],
      };
      notes.push(last);
    }
  }
  return notes;
}
function* accompaniment(events, pattern, key, octave, tm, check) {
  for (let event of events) {
    if (!pattern) {
      for (let pitch of event.pitches)
        yield { start: event.start, len: event.len, pitch, vel: 80 };
      continue;
    }
    if (!event.pitches.length) continue;
    let list = pattern.degrees ?? pattern.tones;
    check(
      list && pattern.unit,
      "伴奏には unit と degrees または tones が必要です",
    );
    let close = chord(event.symbol.split("/")[0], key, "close");
    for (let j = 0; j * pattern.unit < event.len; j++) {
      let item = list[j % list.length],
        pitch;
      if (pattern.degrees) {
        let degree = (item - 1) % 7;
        let semitones = close.map((n) => n - close[0]);
        let index = { 0: 0, 2: 1, 4: 2, 6: 3 }[degree];
        check(
          index !== undefined && semitones[index] != null,
          "この度数は構成音にありません",
        );
        pitch = close[0] + semitones[index] + 12 * Math.floor((item - 1) / 7);
      } else pitch = event.pitches[item - 1];
      pitch += (octave - 3) * 12;
      check(pitch >= 0 && pitch <= 127, "伴奏の音域または構成音番号が不正です");
      let start = event.start + j * pattern.unit;
      let offset = pattern.offset?.[j % pattern.offset.length] ?? 0;
      if (offset)
        start = tm.tick(Math.max(0, tm.seconds(start) + offset / 1000));
      let len = Math.max(
        1,
        Math.round(
          (pattern.unit * (pattern.gate?.[j % pattern.gate.length] ?? 100)) /
            100,
        ),
      );
      yield {
        start: Math.round(start),
        len,
        pitch,
        vel: pattern.velocity?.[j % pattern.velocity.length] ?? 80,
      };
    }
  }
}
function stepPanel() {
  if(!hasSteps()) {
    document.getElementById("tile-ステップ入力")?.closest("details")?.remove();
    return;
  }
  panel(
    "ステップ入力　/　" + trackLabel(tr),
    '<div class="panel">分割 <input id="divisions" type="number" min="1" max="128" value="16"><button id="clearSteps">クリア</button><button id="putSteps" class="hot">適用</button><button id="dropSteps">解除</button></div><div id="stepRows" title="クリックで通常 → 強 → 弱 → 空白" style="overflow:auto"></div>',
  );
  let current = model.patterns.find((x) => x.name === tr.apply && x.steps);
  let steps = current?.steps ?? 16,
    lanes = {};
  function grid(copy) {
    $("divisions").value = steps;
    $("stepRows").replaceChildren();
    for (let [key, pitch] of Object.entries(drumKeys)) {
      lanes[key] = [
        ...(copy
          ? (current?.lanes[key]?.text ?? ".".repeat(steps))
          : ".".repeat(steps)),
      ];
      let line = document.createElement("div");
      line.style.cssText = "display:flex;margin:4px 0;gap:3px";
      let button = document.createElement("button");
      button.textContent = key + " " + pitch;
      button.style.minWidth = "100px";
      button.onclick = () => preview(pitch);
      line.append(button);
      for (let i = 0; i < steps; i++) {
        let b = document.createElement("button");
        let paint = () => {
          b.textContent = b.dataset.step = lanes[key][i];
          b.title =
            key +
            " " +
            (i + 1) +
            " ・ " +
            { ".": "休符", x: "通常", X: "強", o: "弱", "-": "保持" }[
              b.textContent
            ];
          b.setAttribute("aria-label", b.title);
          b.className =
            b.textContent === "." ? "" : b.textContent === "X" ? "hot" : "dark";
        };
        paint();
        b.style.minWidth = "29px";
        b.onclick = () => {
          lanes[key][i] = { ".": "x", x: "X", X: "o", o: ".", "-": "." }[
            lanes[key][i]
          ];
          paint();
          if (lanes[key][i] !== ".")
            preview(pitch, { X: 116, x: 88, o: 50 }[lanes[key][i]]);
        };
        line.append(b);
      }
      $("stepRows").append(line);
    }
  }
  grid(true);
  click("clearSteps", () => {
    let n = +$("divisions").value;
    if (Number.isInteger(n) && n > 0 && n <= 128) {
      steps = n;
      grid(false);
    }
  });
  $("dropSteps").disabled = !tr.apply;
  click("dropSteps", () => {
    replace(tr.applyRow, "");
    finishPanelEdit();
  });
  click("putSteps", () => {
    let i = 1;
    while (model.patterns.some((x) => x.name === "beat" + i)) i++;
    let name = current?.name ?? "beat" + i;
    let body = [
      "  steps " + steps,
      ...Object.entries(lanes).map(([k, v]) => "  " + k + " " + v.join("")),
    ];
    let changes = [];
    if (current)
      changes.push([current.row + 1, current.end - current.row - 1, ...body]);
    else
      changes.push([
        model.lines.length,
        0,
        "pattern " + name + " {",
        ...body,
        "}",
      ]);
    changes.push([
      tr.applyRow ?? tr.end,
      tr.applyRow == null ? 0 : 1,
      "  apply " + name,
    ]);
    if (
      edit((l) => {
        for (let operation of changes.sort((a, b) => b[0] - a[0]))
          l.splice(...operation);
      })
    )
      finishPanelEdit();
    else notice($("status").textContent);
  });
}

const drumPads = [["キック",36],["スネア",38],["ハット",42],["タム",45],["手拍子",39],["ライド",51],["オープンハット",46],["クラッシュ",49]];
const drumNames = new Map([...drumPads,["シェイカー",82],["キック2",35],["リム",37],["スネア2",40],["ペダルハット",44],
  ["ハイタム",50],["ミドルタム",48],["タム2",47],["フロアタム",43],["フロアタム2",41]].map(([name,key])=>[key,name]));
const hasSteps = () => model.patterns.some(x=>x.steps);
const stepPattern = () => model.patterns.find(x=>x.name===tr.apply && x.steps);
const externalKit = () => tr.vst || tr.zones?.length;
const drumName = pitch => (!externalKit() && drumNames.get(pitch)) || label(pitch)+" "+pitch;
// 見出しの幅は決まっているので、長い名前は小さくし、段が高い時は二行に、低い時は横に縮める。
const drumLabel = pitch => {
  const name=drumName(pitch), long=/^[ァ-ー]{5,}$/.test(name);
  return long ? '<span class="long'+(name.length<=5 ? "" : rowHeight<20 ? " thin" : rowHeight>=26 ? " two" : " tight")+'">'+name.replace("ハット","<wbr>ハット")+"</span>" : name;
};
let drumRows;
const pitchRow = pitch => drumRows ? drumRows.indexOf(pitch) : 127-pitch;
const rowPitch = i => drumRows ? drumRows[i] : 127-i;

// Steps play once per bar of each placement, outside the clip transforms.
const stepScores=new WeakMap();
function stepScore() {
  return stepTrackScore(model,tr);
}
function drumPart(song,t) {
  return drumVoice(t.voice) || !!t.drumGrid ||
    song.patterns.some(x => x.name === t.apply && x.steps);
}
// Changing the instrument renames a part. Its own slot still identifies it, but
// only while no part was removed and the others kept their order.
function matchParts(copy,song) {
  const names = new Set(copy.tracks.map(t => t.name));
  const at = copy.tracks.map(t => song.tracks.findIndex(q => q.name === t.name));
  const inPlace = song.tracks.length >= copy.tracks.length && at.every((n,i) => n < 0 || n === i);
  return copy.tracks.map((t,i) => {
    if (at[i] >= 0) return song.tracks[at[i]];
    const slot = song.tracks[i];
    return inPlace && !names.has(slot.name) && drumPart(song,slot) === drumPart(copy,t) ? slot : null;
  });
}
function stepTrackScore(model,tr) {
  const pattern=model.patterns.find(x=>x.name===tr.apply && x.steps);
  if(!pattern) return model;
  if(stepScores.has(tr)) return stepScores.get(tr);
  const lines=model.lines.slice(), bar=model.bar, hits=drumNotes(pattern,bar);
  const repeat=span=>{
    const notes=[];
    for(let at=0;at<span;at+=bar)
      for(const n of hits) notes.push({...n,start:at+n.start});
    return notes;
  };
  patch(lines,tr.applyRow,drumVoice(tr.voice)?"":"// drum grid");
  const written=new Set(), extra=[];
  for(const [i,q] of tr.places.entries()) {
    const clip=tr.clips.find(x=>x.name===q.name), span=clip.span??clip.bars*bar;
    if(span%bar===0 && q.factor===1 && !q.reverse && !q.transpose && q.invert==null &&
       !q.groove && !q.quantize && !q.swing && !q.timing && !q.duration && !q.strength &&
       (q.velocity??100)===100 && (q.stop-q.start)%bar===0 && !clip.generated && !q.holds) {
      if(written.has(clip)) continue;
      written.add(clip);
      const body=repeat(span).map(n=>"    "+noteText(n));
      if(clip.shared) extra.push(...lines.slice(clip.row,clip.end),...body,"  }");
      else lines[clip.end]=[...body,lines[clip.end]].join("\n");
      continue;
    }
    // Bake transformed notes separately so a shared copy cannot inherit them.
    let name="beatPart"+i;
    while(tr.clips.some(x=>x.name===name)) name+="_";
    const length=q.stop-q.start;
    const notes=Array.from(placedNotes(q,bar,()=>{}),n=>({...n,start:n.start-q.start}));
    notes.push(...repeat(length));
    const size=notes.reduce((end,n)=>Math.max(end,n.start+1),length);
    extra.push(...isolatedText({...clip,notes,bars:Math.ceil(size/bar),span:size},name));
    const at=q.section ? lines[q.row].trim().split(/ use /)[0] : "at bar "+q.bar;
    if(q.implicit) extra.push("  "+at+" use "+name);
    else patch(lines,q.row,at+" use "+name);
  }
  lines.splice(tr.end,0,...extra);
  const result=parse(lines.join("\n"));
  const sound=song=>song.plan.notes.map(n=>[n.track,n.start,n.pitch,n.len,n.vel,n.offsetMs??0,n.cents??0].join("/")).sort().join(" ");
  if(sound(result)!==sound(model)) throw Error("元の演奏を保てないため、刻みを変更しませんでした");
  stepScores.set(tr,result);
  return result;
}

function drumEdit(remove,add,choose=null) {
  if(showA || (!remove.length && !add.length)) return;
  const before=src;
  try {
    const song=stepScore(), place=song.tracks[ti].places[pi];
    const clip=onlyHere && !place.overrides ? localNotes(place,()=>{}) : place.clip;
    const lines=song.lines.slice();
    const drop=new Set(remove.map(n=>clip.notes[gridNotes.indexOf(n)]));
    if(onlyHere || place.overrides) {
      const text=overrideText([...drop],()=>null,add,place);
      if(place.implicit) lines.splice(place.row,0,"  "+text);
      else patch(lines,place.row,text);
    } else if(clip.generated) detachClip(lines,[...clip.notes.filter(n=>!drop.has(n)),...add]);
    else {
      for(const row of new Set([...drop].map(n=>n.row))) {
        const keep=clip.notes.filter(n=>n.row===row && !drop.has(n));
        rewriteNoteRow(lines,clip,row,keep);
      }
      lines.splice(clip.end,0,...add.map(n=>"    "+noteText(n)));
    }
    selected=-1;
    if(!update(lines.join("\n"),true,true)) return;
    lastDrumEdit={before,after:src};
    if(add.length) {
      selected=noteKey(c.notes.at(-1));
      draw();
    }
    if(choose) selectHits(choose);
  } catch(e) { msg(e.message); }
}
// 書き直すと音の行が変わるので、高さと位置で選び直す。
function selectHits(hits) {
  const wanted=new Set(hits.map(n=>n.pitch+"/"+n.start));
  noteGroup.clear();
  for(const n of gridNotes) if(wanted.has(n.pitch+"/"+n.start)) noteGroup.add(noteKey(n));
  selected=[...noteGroup].at(-1)??-1;
  draw();
}
let gridNotes=[], gridClip, lastDrumEdit;
function drumStroke(e,pitch,unit,hit) {
  if(e.button!==0) return;
  const g=$("grid"), size=step(), start=src, target=p;
  const cells=new Map(), erase=!!hit;
  const row=new Map();
  for(const n of gridNotes) if(n.pitch===pitch) row.set(Math.floor(n.start/size),n);
  let last;
  const span=gridClip.span??gridClip.bars*model.bar;
  function paint(ev) {
    const col=Math.floor((ev.clientX-g.getBoundingClientRect().left-54)/unit/size);
    if(col<0 || col*size>=span) return;
    for(let i=Math.min(last??col,col);i<=Math.max(last??col,col);i++) {
      if(cells.has(i)) continue;
      const at=i*size;
      const old=last==null && hit ? hit : row.get(i);
      if(!!old!==erase) continue;
      const n=old??{pitch,start:at,len:Math.min(size,span-at),vel:88};
      cells.set(i,n);
      if(!erase) preview(pitch,n.vel);
      const mark=document.createElement("div");
      mark.className="note stroke";
      Object.assign(mark.style,{left:54+n.start*unit+"px",top:25+pitchRow(pitch)*rowHeight+"px",width:size*unit+"px",background:erase?"var(--panel)":"var(--color)"});
      g.append(mark);
    }
    last=col;
  }
  g.setPointerCapture(e.pointerId);
  paint(e);
  g.onpointermove=paint;
  cancelNoteDrag=g.onpointercancel=g.onlostpointercapture=()=>{
    g.onpointermove=g.onpointerup=g.onpointercancel=g.onlostpointercapture=cancelNoteDrag=null;
    if(g.hasPointerCapture(e.pointerId)) g.releasePointerCapture(e.pointerId);
    g.querySelectorAll(".stroke").forEach(x=>x.remove());
  };
  g.onpointerup=()=>{
    cancelNoteDrag();
    if(start!==src || target!==p) return;
    const notes=[...new Set(cells.values())];
    drumEdit(erase?notes:[],erase?[]:notes);
  };
}
// 選んだ音のある小節。選んでいなければ、音のある最初の小節。
function beatBar() {
  const notes=selectedNotes();
  return Math.floor(Math.min(...(notes.length ? notes : gridNotes).map(n=>n.start))/model.bar);
}
function extendDrums() {
  const span=gridClip.span??gridClip.bars*model.bar, add=[], from=beatBar()*model.bar;
  const key=n=>n.pitch+"/"+Math.floor(n.start/step());
  const used=new Set(gridNotes.map(key));
  const chosen=selectedNotes();
  // 何音か選んでいれば、その音だけを足す。
  for(const n of chosen.length>1 ? chosen : gridNotes) if(n.start>=from && n.start<from+model.bar)
    for(let at=n.start-from;at<span;at+=model.bar) {
      const copy={...n,start:at};
      if(!used.has(key(copy))) add.push(copy);
    }
  if(add.length) drumEdit([],add,chosen.length ? chosen : gridNotes.filter(n=>n.start>=from && n.start<from+model.bar));
  else msg("足せる空きマスがありません");
}
