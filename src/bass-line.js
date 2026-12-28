// 置いてある和音に沿って、ベースの音符を作る。結果はふつうの音符として曲へ入れる。
const BassLine = (() => {
  const beat=960, low=28, high=40;
  const patterns = {
    hold: {name:"伸ばす"},
    drive: {name:"8分"},
    kick: {name:"キックに合わせる"},
    octave: {name:"オクターブ"},
    walk: {name:"次へつなぐ"},
  };
  const pc=n=>(n%12+12)%12;
  // 低いEからその上の1オクターブに収め、前の音に近い方を選ぶ。
  function near(pitch,to) {
    let best;
    for (let n=low;n<=high;n++) if (n%12===pc(pitch) && (best==null || Math.abs(n-to)<Math.abs(best-to))) best=n;
    return best;
  }
  function roots(chords) {
    let last=33;
    return chords.map(c=>last=near(c.bass ?? c.root,last));
  }
  // 和音の5度。含まれていなければルートのままにする。
  function fifth(chord,root) {
    const at=chord.tones.find(t=>[7,6,8].includes(pc(t-chord.root)));
    if (at==null) return root;
    const up=root+pc(at-root);
    return up<=high+3 ? up : up-12;
  }
  // 次のルートへ、曲の音階にある隣の音から入る。遠い側から近づくと、動いて聞こえる。
  function lead(from,to,scale) {
    const side=from<=to ? -1 : 1;
    const steps=[1,2].map(n=>to+side*n), other=[1,2].map(n=>to-side*n);
    const fits=[...steps,...other].filter(n=>n>=low && n!==from);
    return fits.find(n=>scale.has(pc(n))) ?? fits[0] ?? from;
  }
  // input: chords [{start,end,root,bass?,tones}]、kicks と snares [{start,vel}]、grid は小節の位置。
  function notes({chords,kicks=[],snares=[],grid},id) {
    const out=[], pitches=roots(chords), scale=new Set(chords.flatMap(c=>c.tones.map(pc)));
    const add=(start,len,pitch,vel)=>{ if (len>=60) out.push({start,len,pitch,vel}); };
    chords.forEach((chord,i)=>{
      const root=pitches[i], next=pitches[i+1], {start,end}=chord;
      const place=t=>t-grid.at(grid.position(t).bar);
      if (id==="hold") {
        // 小節ごとに弾き直し、次の音の前で息を継ぐ。
        for (let at=start;at<end;) {
          const stop=Math.min(end,grid.at(grid.position(at).bar+1));
          add(at,stop-at-Math.min(120,(stop-at)/8),root,at===start?96:88);
          at=stop;
        }
      } else if (id==="drive") {
        // 表は長く強く、裏は短く弱く。スネアの所は切り、4拍目は休んで裏から次へ入る。
        for (let at=start;at<end;at+=beat/2) {
          const inBar=place(at), off=inBar%beat!==0;
          const bar=grid.at(grid.position(at).bar+1);
          if (bar-at===beat && bar-grid.at(grid.position(at).bar)>=4*beat) continue;
          const snare=snares.some(n=>Math.abs(n.start-at)<60);
          add(at,Math.min(end-at,off?230:snare?300:420),root,(inBar===0?108:off?74:snare?90:98)+(off && inBar>2*beat?6:0));
        }
      } else if (id==="kick") {
        // キックで鳴り、次のキックかスネアの手前で切る。和音の頭にキックがなければ補う。
        const hits=kicks.filter(k=>k.start>=start && k.start<end);
        if (!hits.length || hits[0].start-start>60) hits.unshift({start,vel:92});
        hits.forEach((k,j)=>{
          const stops=[end,hits[j+1]?.start,...snares.map(s=>s.start).filter(s=>s>k.start+60)].filter(Number.isFinite);
          const last=j===hits.length-1 && hits.length>2;
          add(k.start,Math.min(...stops)-k.start-60,last?fifth(chord,root):root,Math.min(112,Math.round(k.vel*(j?0.92:1)+(j?0:6))));
        });
      } else if (id==="octave") {
        // 表で下、裏で上。上は短く軽く。
        for (let at=start;at<end;at+=beat/2) {
          const inBar=place(at), up=inBar%beat!==0;
          add(at,Math.min(end-at,up?190:360),up?root+12:root,up?(inBar%(2*beat)===3*beat/2?88:80):(inBar%(2*beat)===0?106:96));
        }
      } else {
        // 頭のルート、途中の5度、最後に次の和音へ入る音。
        const len=end-start, goal=next ?? pitches[0];
        if (len<2*beat) return add(start,len-60,root,98);
        const turn=end-beat/2, middle=start+Math.floor(len/2/beat)*beat;
        const five=fifth(chord,root);
        add(start,Math.min(middle-start-120,beat*1.5),root,104);
        if (len>=4*beat) {
          add(middle-beat/2,beat/2-90,root,76);
          add(middle,beat-120,five,96);
          add(end-beat,beat/2-60,root+12<=52 && five===root?root+12:root,82);
        } else if (middle<turn) add(middle,turn-middle-60,five,90);
        add(turn,beat/2-20,lead(five,goal,scale),92);
      }
    });
    return out;
  }
  return {patterns,notes};
})();
