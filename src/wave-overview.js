// 参考曲の全体を、波形の上にいつも細く出す。拡大している時も、曲のどこを聴いているかが分かり、別の所へ移れる。
function waveOverview(canvas,api) {
  const g = canvas.getContext("2d"), cursor = document.createElement("i");
  cursor.className = "waveNow";
  canvas.after(cursor);
  let drawn, peaks, down;
  const place = e => {
    const r = canvas.getBoundingClientRect();
    return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*api.length();
  };
  function measure(buffer) {
    const samples = buffer.getChannelData(0), n = canvas.width;
    peaks = Array.from({length:n},(_,i)=>{
      const from = Math.floor(i*samples.length/n), to = Math.max(from+1,Math.floor((i+1)*samples.length/n));
      let peak = 0;
      for (let k=from;k<to;k+=Math.max(1,Math.floor((to-from)/64))) peak = Math.max(peak,Math.abs(samples[k]));
      return peak;
    });
    drawn = buffer;
  }
  function draw([a,b] = api.range()) {
    const buffer = api.buffer();
    if (!buffer) return;
    if (drawn!==buffer) measure(buffer);
    const {width,height} = canvas, x = v=>v*width/buffer.length;
    g.clearRect(0,0,width,height);
    peaks.forEach((peak,i)=>{
      g.fillStyle = i+1>x(a) && i<x(b) ? "#68d9c7" : "#3c6f78";
      const h = Math.max(1,peak*(height-4));
      g.fillRect(i,(height-h)/2,1,h);
    });
    if (a>0 || b<buffer.length) {
      g.strokeStyle = "#fff";
      g.lineWidth = 2;
      g.strokeRect(x(a)+1,1,Math.max(3,x(b)-x(a)-2),height-2);
    }
  }
  // 端を引くと範囲が伸び縮みし、中を引くと同じ長さのまま動く。外を引くと選び直し、押すと同じ長さでそこへ移る。
  function next(e) {
    const {a,b,at,mode} = down, now = place(e), length = api.length();
    const moved = Math.abs(e.clientX-down.x)>3;
    if (mode==="left") return api.snap(now,b,e.altKey);
    if (mode==="right") return api.snap(a,now,e.altKey);
    if (!moved || mode==="move") {
      const size = b-a, by = moved ? now-at : at-(a+b)/2;
      const [start] = api.snap(Math.max(0,Math.min(length-size,a+by)),length,e.altKey);
      const from = Math.max(0,Math.min(length-size,start));
      return [from,from+size];
    }
    return api.snap(at,now,e.altKey);
  }
  canvas.onpointerdown = e=>{
    if (e.button!==0 || !api.buffer()) return;
    const [a,b] = api.range(), whole = a<=0 && b>=api.length(), at = place(e);
    const near = 7*api.length()/canvas.getBoundingClientRect().width;
    const mode = whole ? "new" : Math.abs(at-a)<near ? "left" : Math.abs(at-b)<near ? "right" : at>a && at<b ? "move" : "new";
    down = {a,b,at,mode,whole,x:e.clientX};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = e=>{
    if (down) return Math.abs(e.clientX-down.x)>3 && draw(next(e));
    if (!api.buffer()) return;
    const [a,b] = api.range(), at = place(e), near = 7*api.length()/canvas.getBoundingClientRect().width;
    const part = a>0 || b<api.length();
    canvas.style.cursor = part && Math.min(Math.abs(at-a),Math.abs(at-b))<near ? "ew-resize" : part && at>a && at<b ? "grab" : "crosshair";
  };
  canvas.onpointercancel = ()=>{ down = null; draw(); };
  canvas.onpointerup = e=>{
    if (!down) return;
    const moved = Math.abs(e.clientX-down.x)>3, {whole,at,a,b} = down;
    const inside = !whole && at>=a && at<b, bounds = !moved && (whole || inside) ? null : next(e);
    down = null;
    if (!bounds) return api.seek(at);
    if (bounds[1]-bounds[0]<=441) return draw();
    api.pick(...bounds);
  };
  return {draw,now:at=>{ cursor.style.left = 100*Math.max(0,Math.min(1,at*44100/(api.length()||1)))+"%"; }};
}
