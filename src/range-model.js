// A fragment points into an immutable score. Keep consecutive edits in bar
// coordinates so rejoining neighbours restores tails, ramps and source samples.
function rangeEditor() {
  let base, current, currentProject, parts, clipboard;
  function edit(source, op, first, last, at, project) {
    function stop(message) { throw Error(message+"。曲は変更していません"); }
    if (![first,last].every(Number.isSafeInteger) || first<1 || first>=last)
      stop("もう一度小節を選んでください");
    if (source!==current || project!==currentProject) {
      base = current = source;
      currentProject = project;
      parts = [{from:1,size:Infinity}];
    }
    const count = last-first;
    const fragment = takeBars(parts,first,last);
    const saved = {base,project,fragment,count};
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
    } else if (op==="paste") {
      if (!clipboard) stop("先に小節をコピーしてください");
      if (project!==clipboard.project) stop("別の曲ではパートが違うため貼れません。この曲で小節をコピーしてください");
      if (base!==clipboard.base) stop("コピー後に曲の内容が変わりました。もう一度小節をコピーしてください");
      size = clipboard.count;
      next = insertBars(next,at,clipboard.fragment);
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
      if (prev && !prev.empty && !part.empty && prev.from+prev.size===part.from)
        prev.size+=part.size;
      else merged.push({...part});
    }
    const result = merged.length===1 && merged[0].from===1 ? base :
      writeBars(base,first,last,merged);
    if (op==="cut") clipboard = saved;
    parts = merged;
    current = result;
    return {source:result,first:at,last:at+size};
  }
  return edit;
}

function rangeLayout(song,parts,slices,gapEnd,stop) {
  const {lines,grid,bar,plan,arrangement} = song;
  const time = timeline(plan);
  function eachBar(start,end,write) {
    for (const part of parts) {
      if (part.empty) continue;
      const a = Math.max(start,part.from), b = Math.min(end,part.from+part.size);
      if (a<b) write(a+part.at-part.from,b-a);
    }
  }
  let destinationGrid, outputBar;
  function score(width) {
    outputBar = width;
    const events = song.controllerRows;
    if (events.length) {
      const output = [];
      const groups = new Map();
      for (const {row,event} of events) {
        lines[row]="";
        const key = event.slice(1,4).join("/");
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push({tick:event[0],value:event[4]});
      }
      for (const [key,list] of groups) {
        const [ch,kind,param] = key.split("/").map(Number);
        const initial = controllerDefault(kind,param);
        steps(list,initial,p=>output.push([p.tick,ch+1,kind,param,p.value]));
      }
      lines[events[0].row] = output.sort((a,b)=>a[0]-b[0]).map(e=>"midi_event "+e.join(" ")).join("\n");
    }
    for (const g of song.progressions) {
      const groups = chordBars(g);
      const result = [];
      for (const [lo,hi,shift] of slices) {
        if (outputBar!==bar || lo%bar || shift%bar || hi!==Infinity && hi%bar)
          stop("コードの小節と拍子が合いません。コードの小節に合わせて選んでください");
        for (let i=lo/bar;i<Math.min(groups.length,hi/bar);i++) {
          while (result.length<i+shift/bar) result.push("N.C.");
          result.push(groups[i]);
        }
      }
      writeChords(lines,g,result.length?result:["N.C."]);
    }
  }
  function steps(list,initial,write) {
    list.sort((a,b)=>a.tick-b.tick);
    let value = initial;
    for (const [lo,hi,shift] of slices) {
      const before = list.findLast(p=>p.tick<=lo);
      const start = before?.value ?? initial;
      if (before?.tick!==lo && start!==value) {
        if (start===undefined) stop("音源のつまみの初期値が分かりません。曲の頭に点を置いてください");
        write({...list[0],tick:lo+shift,value:start,edge:true});
        value = start;
      }
      for (const p of list) if (lo<=p.tick && p.tick<hi) {
        if (!p.edge || value!==p.value) write({...p,tick:p.tick+shift});
        value=p.value;
      }
    }
  }
  function parameters(list,t,extra,mark) {
    for (const p of list) {
      p.edge = isMoveEdge(lines[p.row],p);
      lines[p.row]="";
    }
    const initial = t.vst?.defaults?.find(q=>q.id===list[0].id && q.param===list[0].param)?.value;
    steps(list,initial,p=>extra.push(pointText(p)+mark(p)));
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
    if (sections.length) {
      for (const s of sections) {
        lines[s.row]="";
        eachBar(s.at+1,s.at+1+s.bars,(at,size)=>output.push({at,size,name:s.name}));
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
      lines[sections[0].row]=rows.join("\n  ");
      for (const m of markers) {
        const bar = grid.number(m.tick), rows = [];
        eachBar(bar,bar+1,pos=>{
          const s = output.findLast(q=>q.at<=pos);
          if (s && pos<=cursor) rows.push("marker "+unique(m.name)+" at "+s.name+
            (pos===s.at?"":" + "+(pos-s.at)+"bars"));
        });
        lines[m.row]=rows.join("\n  ");
      }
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
  function audio(r,extra) {
    const frame = tick=>tick===Infinity ? r.length : Math.min(r.length,Math.max(0,
      Math.round((time.seconds(tick)-time.seconds(r.start))*44100*100/r.stretch)));
    const row = lines[r.row];
    lines[r.row]="";
    for (const [lo,hi,shift] of slices) {
      const a = frame(lo), b = frame(hi);
      if (a>=b) continue;
      const start = Math.max(r.start,lo)+shift;
      if (!a && b===r.length) {
        extra.push(row.trim().replace(/^(region\s+\S+\s+)\d+/,(_,prefix)=>prefix+start));
        continue;
      }
      if (r.stretch!==100 || r.shift || a && a<r.fade_in || b<r.length && b>r.length-r.fade_out)
        stop("音声の伸縮やフェードの途中です。音声全体を選んでください");
      extra.push(["region",r.id,start,r.offset+(r.reverse?r.length-b:a),b-a,
        a?0:r.fade_in,b===r.length?r.fade_out:0,+r.reverse,r.clip_gain,r.stretch,r.shift].join(" "));
    }
  }
  let placed, end;
  function track(t,extra,fresh) {
    placed = false;
    end = 0;
    for (const r of t.regions ?? []) audio(r,extra);
    for (const d of t.designs ?? []) {
      lines[d.row]="";
      eachBar(d.from,d.to+1,(a,n)=>extra.push("design "+JSON.stringify([a,a+n-1,...d.values])));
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
      eachBar(+m[1],+m[1]+1,at=>extra.push(block.join("\n").trim().replace(/bar \d+/,"bar "+at)));
    }
    const pattern = song.patterns.find(p=>p.name===t.apply);
    if (pattern?.steps) {
      // A new empty placement must not trigger the pattern.
      let retained = false, splitCycle = false;
      for (const p of t.places) for (const [lo,hi] of slices) {
        if (p.start>=hi || lo>=p.stop) continue;
        retained = true;
        if ((Math.max(p.start,lo)-p.start)%bar || (Math.min(p.stop,hi)-p.start)%bar)
          splitCycle = true;
      }
      if (!retained || splitCycle || gapEnd || outputBar!==bar)
        placed = writeDrums(song,t,pattern,slices,outputBar,extra,fresh);
    }
  }
  function place(p,piece,extra,notes) {
    const original = lines[p.row];
    if (!p.implicit) patch(lines,p.row,"");
    for (const [lo,hi,shift] of slices) {
      const a = Math.max(lo,p.start), b = Math.min(hi,p.stop);
      if (a>=b) continue;
      const whole = outputBar===bar && a===p.start && b===p.stop && !p.section && !p.implicit &&
        !notes.some(n=>n.start+n.len>hi) && !original.includes("{");
      if (whole) {
        const moved = Math.floor(destinationGrid.number(a+shift))-Math.floor(p.bar);
        extra.push(original.trim().replace(/bar\s+(\d+)/,(_,n)=>"bar "+(+n+moved)));
      } else extra.push(piece(a,b,shift,hi));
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
  return {score,parameters,track,place,note,finish,sections};
}
