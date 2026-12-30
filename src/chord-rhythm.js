const ChordRhythm = (() => {
  const patterns = {
    hold: {name:"伸ばす"},
    quarter: {name:"4分",step:960},
    eighth: {name:"8分",step:480},
    off: {name:"裏拍",step:960,delay:480},
    push: {name:"シンコペ",hits:[[0,1440,0],[1440,1440,8],[2880,960,6]]},
    chop: {name:"カッティング",hits:[[0,240,0],[720,240,14],[1440,240,8],[2400,240,12],[2880,240,6]],
      threes:[[0,240,0],[960,240,14],[1440,240,6],[2400,240,14]]},
    up: {name:"1音ずつ",step:480,single:true},
  };

  // 小節の頭を一番強く、三拍目、ほかの拍、拍の間の順に弱くする。裏拍は拍の代わりに数える。
  // 6/8のように拍が三つずつまとまる拍子では、まとまりの頭を強くする。
  function ease(at,origin,delay,threes) {
    const rel=at-origin-delay;
    if (threes && !delay) return !rel ? 0 : rel%1440 ? 16 : 6;
    return !rel ? 0 : rel%960 ? 18 : rel%1920 ? 12 : 6;
  }

  // 八分音符を三つずつ数える小節か。3/4は同じ長さでも四分音符で数える。
  function byThrees(grid,from,to) {
    const beats=grid.beatsBetween ? [...grid.beatsBetween(from,to)] : [];
    return beats.length>3 && beats.length%3===0 && beats[1][0]-beats[0][0]===480;
  }

  // even は、三つずつまとめずに強弱を付けていた前の曲を読む時だけ使う。
  function notes(start,end,pitches,grid,id,even=false) {
    const {step,delay=0,single,hits:plain,threes:grouped}=patterns[id];
    const order=single ? pitches.slice().sort((a,b)=>a-b) : pitches;
    const result=[];
    for (let bar=Math.floor(grid.number(start));grid.at(bar)<end;bar++) {
      const origin=grid.at(bar), left=Math.max(start,origin), stop=Math.min(end,grid.at(bar+1));
      const slots=[], threes=!even && byThrees(grid,origin,grid.at(bar+1));
      const hits=threes && grouped || plain, round=threes && grouped ? 2880 : 3840;
      if (step) {
        const phase=(left-origin)%step;
        if (phase && phase!==delay)
          slots.push({start:left,len:Math.min(stop-left,(phase<delay?delay:step)-phase)});
        for (let at=origin+delay;at<stop;at+=step)
          if (at>=left) slots.push({start:at,len:Math.min(step-delay,stop-at)});
      }
      if (hits) {
        for (let turn=origin;turn<stop;turn+=round) for (const [at,len,soft] of hits)
          if (turn+at>=left && turn+at<stop) slots.push({start:turn+at,len:Math.min(len,stop-turn-at),soft});
        // 小節の途中で替わる和音も、替わり目で必ず鳴らす。
        if (slots[0]?.start!==left)
          slots.unshift({start:left,len:Math.min(hits[0][1],(slots[0]?.start ?? stop)-left),soft:0});
      }
      // 全音を一度も出せない長さなら、後から高さを復元できるよう同時に残す。
      if (!slots.length || single && slots.length<order.length) {
        for (const pitch of order) result.push({start:left,len:stop-left,pitch});
      } else for (const [i,slot] of slots.entries())
        for (const pitch of single?[order[i%order.length]]:order)
          result.push({...slot,pitch,soft:slot.soft ?? ease(slot.start,origin,delay,threes)});
    }
    return result;
  }

  function analyze(input,grid,minimum=0) {
    const sorted=input.slice().sort((a,b)=>a.start-b.start || a.pitch-b.pitch);
    const attacks=[];
    for (const n of sorted) {
      if (attacks.at(-1)?.start!==n.start)
        attacks.push({start:n.start,bar:grid.position(n.start).bar,group:[]});
      attacks.at(-1).group.push(n);
    }
    const parts=[];
    const alike=(a,b)=>a.pitch===b.pitch && (a.cents??0)===(b.cents??0) &&
      (a.offsetMs??0)===(b.offsetMs??0);
    const same=(a,b)=>alike(a,b) && a.vel===b.vel;
    for (let i=0;i<attacks.length;) {
      const {start,bar,group}=attacks[i], single=group.length===1;
      const bases=new Map(), run=[], origin=grid.at(bar), threes=byThrees(grid,origin,grid.at(bar+1));
      // 裏拍の休みを補えるのは、直前の拍が空いている時だけ。
      const delayed=(start-origin)%960===480 && start-480>=minimum &&
        (!i || attacks[i-1].group.every(n=>n.start+n.len<=start-480));
      let end=start, match;
      for (let j=i;j<attacks.length;j++) {
        const a=attacks[j];
        if (a.bar!==bar || a.group.length!==group.length || a.start>end+720 ||
            j>i && (a.start<end || (a.start-origin)%240) ||
            !single && !group.every((n,k)=>alike(n,a.group[k]))) break;
        for (const n of a.group) {
          if (!bases.has(n.pitch)) bases.set(n.pitch,n);
          run.push(n);
          end=Math.max(end,n.start+n.len);
        }
        if (j===i && !delayed) continue;
        const pitches=[...bases.keys()];
        const candidates=j===i?["off"]:single && pitches.length>1?["up"]:["quarter","eighth","off","push","chop"];
        for (const [id,even] of candidates.flatMap(id=>threes?[[id,false],[id,true]]:[[id,false]])) {
          const left=id==="off" && delayed?start-480:start;
          // 短く切る刻みは、最後の休みまでを和音の長さとして戻す。
          const unit=threes ? 1440 : 960;
          const until=id==="chop" ? Math.max(end,Math.min(origin+Math.ceil((end-origin)/unit)*unit,
            grid.at(bar+1),attacks[j+1]?.start ?? Infinity)) : end;
          const made=notes(left,until,pitches,grid,id,even);
          if (made.length!==run.length || !made.every((n,k)=>n.start===run[k].start &&
              n.len===run[k].len && alike(bases.get(n.pitch),run[k]))) continue;
          // 強弱を付ける前の強さに戻して持つ。同じ強さで並べた前の曲も、同じ刻みとして読む。
          const read=accent=>{
            const full=new Map();
            const vel=(n,k)=>run[k].vel+(accent?n.soft??0:0);
            made.forEach((n,k)=>{ if (!full.has(n.pitch)) full.set(n.pitch,vel(n,k)); });
            return made.every((n,k)=>full.get(n.pitch)===vel(n,k)) && full;
          };
          const full=read(true) || read(false);
          if (full) {
            match={id,next:j+1,group:Array.from(bases.values(),n=>({...n,vel:full.get(n.pitch),start:left,len:until-left}))};
            break;
          }
        }
      }
      parts.push(match??{id:group.every(n=>n.len===group[0].len && n.start+n.len<=grid.at(bar+1))?"hold":null,group});
      i=match?.next??i+1;
    }
    const contiguous=parts.some(({group},i)=>i && group.some(n=>
      parts[i-1].group.some(p=>same(p,n) && p.start+p.len===n.start &&
        grid.position(p.start).bar===grid.position(n.start).bar)));
    const current=parts.every(p=>p.id===parts[0].id) && !(contiguous && parts[0].id==="hold")
      ?parts[0]?.id:null;
    function apply(id) {
      const out=[], tails=new Map();
      for (const {group} of parts) {
        const left=group[0].start, end=left+Math.max(...group.map(n=>n.len));
        const pitches=group.map(n=>n.pitch);
        const uneven=group.some(n=>n.len!==end-left);
        // 長さを個別に直した音は、それぞれの終点までで刻む。
        const slots=uneven ? group.flatMap(base=>notes(left,left+base.len,[base.pitch],grid,
          id==="up"?"hold":id).map(n=>({n,base}))) :
          notes(left,end,pitches,grid,id).map((n,i)=>({n,base:group[i%group.length]}));
        for (const {n,base} of slots) {
          const prev=tails.get(n.pitch);
          if (id==="hold" && !current && prev && same(prev,base) && prev.start+prev.len===n.start &&
              grid.position(n.start).bar===grid.position(prev.start).bar) prev.len+=n.len;
          else {
            const {soft=0,...place}=n;
            const item={...place,vel:Math.max(1,base.vel-soft),cents:base.cents,offsetMs:base.offsetMs??0};
            out.push(item);
            tails.set(n.pitch,item);
          }
        }
      }
      return out;
    }
    return {current,apply};
  }
  return {patterns,notes,analyze};
})();
