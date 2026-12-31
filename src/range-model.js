// A fragment points into an immutable score. Keep consecutive edits in bar
// coordinates so rejoining neighbours restores tails, ramps and source samples.
function rangeEditor(restoreTake) {
  let base, current, currentProject, parts, clipboard;
  function edit(source, op, first, last, at, project) {
    function stop(message) { throw Error(message+""); }
    if (![first,last].every(Number.isSafeInteger) || first<1 || first>=last)
      stop("もう一度小節を選んでください");
    if (source!==current || project!==currentProject) {
      base = current = source;
      currentProject = project;
      parts = [{from:1,size:Infinity}];
    }
    const count = last-first;
    const fragment = takeBars(parts,first,last);
    const saved = {base,project,fragment,count,source,first,last};
    if (op==="copy") {
      clipboard = saved;
      return {source,first,last};
    }
    let next = parts, size = count;
    if (["move","delete","cut"].includes(op)) next = removeBars(parts,first,last);
    if (op==="move") {
      if (first<=at && at<=last) return {source,first,last};
      if (at>last) at-=count;
      next = insertBars(next,at,fragment);
    } else if (op==="paste" || op==="restore" && restoreTake) {
      if (!clipboard) stop("先に小節をコピーしてください");
      if (project!==clipboard.project) stop("別の曲ではパートが違うため貼れません。この曲で小節をコピーしてください");
      size = clipboard.count;
      // Preserve shared origins for exact joins. After another edit, read
      // the clipboard from the score as it sounded at copy/cut time.
      const copied = base===clipboard.base ? clipboard.fragment :
        takeBars([{from:1,size:Infinity,snapshot:clipboard.source}],clipboard.first,clipboard.last);
      if (op==="restore") {
        next = removeBars(parts,first,last);
        copied[0].restore = restoreTake;
      }
      next = insertBars(next,at,copied);
    } else if (op==="space") {
      if (count>10000) stop("空ける小節数を減らしてください");
      at = first;
      next = insertBars(next,at,[{from:1,size:count,empty:true}]);
    } else if (op==="cut" || op==="delete") {
      at = first;
      size = 0;
    } else stop("操作を選び直してください");
    if (!Number.isSafeInteger(at) || at<1) stop("入れる位置を選び直してください");
    const merged = [];
    for (const part of next) {
      const prev = merged.at(-1);
      if (prev && prev.snapshot===part.snapshot && !prev.empty && !part.empty && prev.from+prev.size===part.from)
        prev.size+=part.size;
      else merged.push({...part});
    }
    const result = merged.length===1 && merged[0].from===1 ? base :
      writeBars(base,first,last,merged);
    if (op==="cut") clipboard = saved;
    parts = merged;
    current = result;
    return {source:result,first:at,last:at+size,
      ...(op==="paste" && merged.left?.length ? {message:"消したパートの「"+merged.left.join("」「")+"」を除いて貼りました"} : {})};
  }
  return edit;
}

function rangeSources(song,parts,stop) {
  const parsed = new Map();
  return parts.map(part=>{
    if (!part.snapshot) return {...part,owner:song};
    if (!parsed.has(part.snapshot)) {
      let copy = part.restore?.before ?? parse(part.snapshot);
      let targets = part.restore ? part.restore.match(song,stop) : matchParts(copy,song);
      let missing = copy.tracks.filter((t,i)=>!targets[i]);
      // コピーした後に消したパートは除いて、残っているパートへ貼る。名前の違うパートがあれば、消したのか変えたのか分からないので止める。
      if (missing.length && !part.restore && song.tracks.every(t=>targets.includes(t))) {
        const lines = copy.lines.slice(), {plan,tracks,grid} = copy, a = grid.at(part.from), b = grid.at(part.from+part.size);
        const sounds = missing.filter(t=>[...plan.notes,...plan.regions].some(n=>n.track===tracks.indexOf(t) && n.start>=a && n.start<b));
        for (const t of missing.toReversed()) lines.splice(t.row,t.end-t.row+1);
        try {
          const rest = parse(lines.join("\n")), found = matchParts(rest,song);
          if (found.every(Boolean)) {
            copy = rest;
            targets = found;
            missing = [];
            parts.left = sounds.map(t=>t.meta?.display_name || t.name);
          }
        } catch {}
      }
      if (missing.length) stop("貼り付け先に「"+missing.map(t=>t.meta?.display_name || t.name).join("」「")+
        "」がありません。パートの名前を戻すか、同じ名前のパートを追加してください");
      copy.tracks.forEach((t,i)=>{ t.name = targets[i].name; });
      parsed.set(part.snapshot,copy);
    }
    return {...part,owner:parsed.get(part.snapshot)};
  });
}

function rangeLayout(song,parts,slices,gapEnd,stop) {
  const {lines,bar,arrangement} = song;
  const sources = [...new Set([song,...parts.map(p=>p.owner)])];
  const mixed = sources.length>1;
  const restore = parts.some(p=>p.restore) && restoreGrid(song,parts,stop);
  const inputs = sources.map(owner=>({owner,own:slices.filter(s=>s[3]===owner)}));
  function eachBar(owner,start,end,write) {
    for (const part of parts) {
      if (part.empty || part.owner!==owner) continue;
      const a = Math.max(start,part.from), b = Math.min(end,part.from+part.size);
      if (a<b) write(a+part.at-part.from,b-a);
    }
  }
  let destinationGrid, outputBar;
  function score(width) {
    outputBar = width;
    const events = new Map();
    for (const owner of sources) {
      if (owner.plan.original && owner.plan.controls==null)
        stop("録った演奏のペダルや音色の変化が元のファイルにしかありません");
      for (const {row,event} of owner.controllerRows) {
        owner.lines[row]="";
        collect(events,event.slice(1,4).join("/"),owner,{tick:event[0],value:event[4]});
      }
    }
    if (events.size) {
      const output = [];
      for (const [key,lists] of events) {
        const [ch,kind,param] = key.split("/").map(Number);
        steps(lists,controllerDefault(kind,param),p=>output.push([p.tick,ch+1,kind,param,p.value]));
      }
      lines[song.controllerRows[0]?.row ?? lines.length] =
        output.sort((a,b)=>a[0]-b[0]).map(e=>"midi_event "+e.join(" ")).join("\n");
    }
    for (const name of new Set(sources.flatMap(s=>s.progressions.map(g=>g.name)))) {
      const result = [];
      for (const [lo,hi,shift,owner] of slices) {
        const g = owner.progressions.find(q=>q.name===name);
        if (!g) continue;
        const groups = chordBars(g), width = owner.bar;
        if (outputBar!==width || lo%width || shift%width || hi!==Infinity && hi%width)
          stop("コードの小節と拍子が合いません。コードの小節に合わせて選んでください");
        for (let i=lo/width;i<Math.min(groups.length,hi/width);i++) {
          while (result.length<i+shift/width) result.push("N.C.");
          result.push(groups[i]);
        }
      }
      const g = song.progressions.find(q=>q.name===name) ?? {name,row:lines.length,end:lines.length};
      writeChords(lines,g,result.length?result:["N.C."]);
    }
  }
  function collect(groups,key,owner,p) {
    if (!groups.has(key)) groups.set(key,new Map());
    const lists = groups.get(key);
    if (!lists.has(owner)) lists.set(owner,[]);
    lists.get(owner).push(p);
  }
  function steps(lists,initial,write) {
    for (const list of lists.values()) list.sort((a,b)=>a.tick-b.tick);
    let value = initial;
    for (const [lo,hi,shift,owner] of slices) {
      const list = lists.get(owner) ?? [];
      const before = list.findLast(p=>p.tick<=lo);
      const start = before?.value ?? initial;
      if (before?.tick!==lo && start!==value) {
        if (start===undefined) stop("音源のつまみの初期値が分かりません。曲の頭に点を置いてください");
        write({...lists.values().next().value[0],tick:lo+shift,value:start,edge:true});
        value = start;
      }
      for (const p of list) if (lo<=p.tick && p.tick<hi) {
        if (!p.edge || value!==p.value) write({...p,tick:p.tick+shift});
        value=p.value;
      }
    }
  }
  let tracks, lanesUsed, changes;
  function controls(track,output,fades,slices) {
    for (const point of output) changes.points.push(point);
    for (const tag of fades.values()) changes.edges.push({tag,slices});
    return track===tracks.at(-1).t ? changes : null;
  }
  function trackInputs(target) {
    placed = false;
    end = 0;
    tracks = inputs.map(({owner,own})=>({owner,own,t:owner.tracks.find(t=>t.name===target.name)}))
      .filter(item=>item.t);
    changes = {points:[],edges:[]};
    lanesUsed = new Set();
    if (mixed) for (const {owner,t} of tracks)
      for (const p of t.combined ?? t.automation ?? [])
        if (!fadeTag.test(owner.lines[p.row])) lanesUsed.add(p.lane);
    return tracks;
  }
  function completeLanes(t,groups) {
    const defaults = [1,(t.fx?.send??0)/100,(t.fx?.delay??0)/100,(t.fx?.drive??0)/100,t.fx?.lowpass??22000,t.pan/100];
    for (const lane of lanesUsed) if (!groups.has(lane)) {
      const value = t.macroPoints?.find(p=>p.lane===lane)?.value ?? defaults[lane];
      groups.set(lane,[{lane,tick:0,value,curve:1,edge:true}]);
    }
  }
  function parameters(extra,mark) {
    const target = tracks[0].t;
    const params = new Map();
    for (const {owner,t} of tracks) for (const p of t.parameters ?? []) {
      p.edge = isMoveEdge(owner.lines[p.row],p);
      owner.lines[p.row]="";
      collect(params,JSON.stringify([p.id,p.param]),owner,p);
    }
    for (const [key,lists] of params) {
      const [id,param] = JSON.parse(key);
      const initial = target.vst?.defaults?.find(q=>q.id===id && q.param===param)?.value;
      steps(lists,initial,p=>extra.push(pointText(p)+mark(p)));
    }
  }
  function sections(nextGrid,fresh) {
    destinationGrid = nextGrid;
    const {sections,markers} = arrangement;
    const names = new Set(), output = [];
    function unique(name) {
      if (names.has(name)) return fresh(name+"_");
      names.add(name);
      return name;
    }
    if (!restore?.keepSections && sources.some(s=>s.arrangement.sections.length)) {
      for (const owner of sources) for (const s of owner.arrangement.sections) {
        if (owner===song) lines[s.row]="";
        eachBar(owner,s.at+1,s.at+1+s.bars,(at,size)=>output.push({at,size,name:s.name}));
      }
      output.sort((a,b)=>a.at-b.at);
      const rows = [];
      let cursor = 1;
      function add(name,size) {
        rows.push("section "+name+" "+size+"bars");
        cursor+=size;
      }
      for (const part of output) {
        if (part.at>cursor) add(fresh("space"),part.at-cursor);
        part.name = unique(part.name);
        add(part.name,part.size);
      }
      if (!rows.length || cursor<nextGrid.number(gapEnd))
        add(fresh("space"),Math.max(1,nextGrid.number(gapEnd)-cursor));
      for (const m of markers) lines[m.row]="";
      names.clear();
      for (const owner of sources) for (const m of owner.arrangement.markers) {
        const bar = owner.grid.number(m.tick);
        eachBar(owner,bar,bar+1,pos=>{
          const s = output.findLast(q=>q.at<=pos);
          if (s && pos<=cursor) rows.push("marker "+unique(m.name)+" at "+s.name+
            (pos===s.at?"":" + "+(pos-s.at)+"bars"));
        });
      }
      if (sections.length) lines[sections[0].row]=rows.join("\n  ");
      else lines.push("arrangement {\n  "+rows.join("\n  ")+"\n}");
    }
    return (p,a,shift)=>{
      const tick = a+shift, number = nextGrid.number(tick);
      if (Number.isInteger(number)) return "bar "+number;
      const s = output.find(q=>nextGrid.at(q.at+q.size)>tick);
      if (!s) return null;
      const offset = tick-nextGrid.at(s.at);
      return s.name+" "+(offset<0?"-":"+")+" "+Math.abs(offset)+"/3840";
    };
  }

  let placed, end;
  let owner, own;
  function track(source,t,slices,extra,fresh) {
    owner = source;
    own = slices;
    const {lines,bar} = owner;
    if (t.regions) {
      const time = timeline(owner.plan);
      for (const r of t.regions) writeAudioSlices(r,extra,lines,time,slices,stop);
    }
    for (const d of t.designs ?? []) {
      lines[d.row]="";
      eachBar(owner,d.from,d.to+1,(a,n)=>extra.push("design "+JSON.stringify([a,a+n-1,...d.values])));
    }
    if (t.manual) for (let i=t.row+1;i<t.end;i++) {
      const m=lines[i].match(/^\s*override bar (\d+) \{/);
      if (!m) continue;
      const block = [lines[i]];
      lines[i]="";
      do {
        if (++i>=t.end) stop("伴奏の小節を分けられません。伴奏の指定を確認してください");
        block.push(lines[i]);
        lines[i]="";
      } while (!/^\s*}/.test(block.at(-1)));
      eachBar(owner,+m[1],+m[1]+1,at=>extra.push(block.join("\n").trim().replace(/bar \d+/,"bar "+at)));
    }
    const pattern = owner.patterns.find(p=>p.name===t.apply);
    if (pattern?.steps) {
      // A new empty placement must not trigger the pattern.
      let retained = false, splitCycle = false;
      for (const p of t.places) for (const [lo,hi] of slices) {
        if (p.start>=hi || lo>=p.stop) continue;
        retained = true;
        if ((Math.max(p.start,lo)-p.start)%bar || (Math.min(p.stop,hi)-p.start)%bar)
          splitCycle = true;
      }
      if (mixed || !retained || splitCycle || gapEnd || outputBar!==bar)
        placed = writeDrums(owner,t,pattern,slices,outputBar,extra,fresh) || placed;
    }
  }
  function place(p,piece,extra,notes) {
    if (restore && owner===song && restore.keep(p,notes)) {
      placed = true;
      end = Math.max(end,p.stop);
      return;
    }
    const original = owner.lines[p.row];
    let used = false;
    if (owner===song && !p.implicit) patch(lines,p.row,"");
    for (const [lo,hi,shift] of own) {
      const a = Math.max(lo,p.start), b = Math.min(hi,restore ? restore.end(p,notes,lo) : p.stop);
      if (a>=b) continue;
      // 写した先は別のクリップにする。片方を直した時に、もう片方の音まで変えない。
      const whole = !used && owner===song && outputBar===bar && a===p.start && b===p.stop && !p.section && !p.implicit &&
        !notes.some(n=>n.start+n.len>hi) && !original.includes("{");
      if (whole) {
        const moved = Math.floor(destinationGrid.number(a+shift))-Math.floor(p.bar);
        extra.push(original.trim().replace(/bar\s+(\d+)/,(_,n)=>"bar "+(+n+moved)));
        used = true;
      } else extra.push(piece(a,b,shift,hi,restore && owner!==song ? restore.name(tracks[0].t,p) : undefined));
      placed = true;
      end = Math.max(end,b+shift);
    }
  }
  function note(n,a,shift,limit) {
    return noteText({...n,start:n.start-a,len:Math.min(n.len,limit-n.start)});
  }
  function finish(extra,fresh) {
    if (placed && end>=gapEnd) return;
    const name = fresh("part");
    const at = Math.max(1,Math.ceil(destinationGrid.number(gapEnd))-1);
    const length = destinationGrid.at(at+1)-destinationGrid.at(at);
    extra.push("clip "+name+" {","  bars "+Math.ceil(length/outputBar),"  span "+length,"}","at bar "+at+" use "+name);
  }
  return {restore,mixed,inputs:trackInputs,controls,completeLanes,score,parameters,track,place,note,finish,sections};
}
