const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const assert = require("node:assert/strict");

function chunk(name, data) {
  const head = Buffer.alloc(8);
  head.write(name);
  head.writeUInt32BE(data.length, 4);
  return Buffer.concat([head, Buffer.from(data)]);
}

function track(events) {
  let last = 0;
  const bytes = [];
  for (const [tick, ...message] of events) {
    let delta = tick - last;
    assert(Number.isInteger(delta) && delta >= 0);
    const digits = [delta & 127];
    while (delta >>= 7) digits.unshift(128 | (delta & 127));
    bytes.push(...digits, ...message);
    last = tick;
  }
  return chunk("MTrk", bytes);
}

function midi(file, short) {
  const ppq = short ? 720 : 480, beats = short ? 576 : 2048;
  // Source beats last half a second. Compress the middle 128 beats to half
  // their tick span and double their duration per quarter in the excerpt.
  const position = b => short ? b - Math.max(0, Math.min(b - 192, 128))/2 + Math.max(0,b-448) : b;
  const changes = short ? [[0,500000],[192,1000000],[320,500000],[448,250000]]
    : [[0,500000],[640,400000],[960,600000],[1536,500000]];
  const time = b => 500000*b - 100000*Math.max(0,Math.min(b-640,320))
    + 100000*Math.max(0,Math.min(b-960,576));
  const tempos = changes.map(([b,us]) => ({tick:position(b)*960,us}));
  const tracks = [[[0,255,88,4,4,2,24,8],...changes.map(([b,us]) => [position(b)*ppq,255,81,3,us>>16,(us>>8)&255,us&255])],[],[]];
  const notes = [], controls = [];
  for (let b=0; b<beats; b++) {
    for (let ch=0; ch<2; ch++) {
      const events = tracks[ch+1];
      for (const [param,value] of [[64,b%2 ? 0 : 127],[11,72+(b+ch)%48]]) {
        events.push([position(b)*ppq,176+ch,param,value]);
        controls.push([position(b)*960,ch,0,param,value]);
      }
      for (let j=0; j<2; j++) {
        const start=b+j/2, end=start+(j ? .5 : .375);
        const pitch=40+24*ch+(7*b+11*j+Math.floor(b/5))%23, vel=48+(13*b+17*j+ch)%70;
        events.push([position(start)*ppq,144+ch,pitch,vel],[position(end)*ppq,128+ch,pitch,127-vel]);
        notes.push([position(start)*960,position(end)*960,ch,pitch,vel,time(start),time(end)]);
      }
    }
  }
  const end = position(beats)*960;
  for (const events of tracks) events.push([position(beats)*ppq,255,47,0]);
  fs.writeFileSync(file, Buffer.concat([chunk("MThd",[0,1,0,tracks.length,ppq>>8,ppq&255]),...tracks.map(track)]));
  return {file,ppq,notes,controls,tempos,end,us:time(beats)};
}

function audio(file) {
  const rate=44100, bpm=120, offset=.1, root=57;
  const chords=["Am","F","C","G","Am","C","F","G"];
  const triads={Am:[57,60,64],F:[53,57,60],C:[48,52,55],G:[55,59,62]};
  const frames=Math.round(rate*(offset+2*chords.length)), wav=Buffer.alloc(44+4*frames);
  wav.write("RIFF"); wav.write("WAVEfmt ",8); wav.write("data",36);
  for (const [at,n] of [[4,wav.length-8],[16,16],[24,rate],[28,4*rate],[40,4*frames]]) wav.writeUInt32LE(n,at);
  for (const [at,n] of [[20,1],[22,2],[32,4],[34,16]]) wav.writeUInt16LE(n,at);
  const freq=Array.from({length:128},(_,n)=>2*Math.PI*440*2**((n-69)/12));
  for (let i=0; i<frames-offset*rate; i++) {
    const t=i/rate, beat=Math.floor(t*2), local=t-beat/2;
    const [a,b,c]=triads[chords[Math.floor(beat/4)]];
    const tone=n=>Math.sin(freq[n]*t);
    const hit=(beat%4 ? .34 : .64)*Math.sin(local*9000)*Math.exp(-local*30);
    const mix=beat===0 && local<.11 ? .88*tone(a) : .13*tone(a)+.085*(tone(b)+tone(c))+hit;
    const lead=.06*tone(12+[a,c,b][beat%3]);
    const at=44+4*(i+offset*rate);
    wav.writeInt16LE(Math.round(32000*(mix+lead)),at);
    wav.writeInt16LE(Math.round(32000*(mix+.4*lead)),at+2);
  }
  fs.writeFileSync(file,wav);
  return {file,rate,bpm,offset,root,chords,frames};
}

function create() {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"theo-songs-"));
  process.once("exit",()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:3}));
  return {dir,full:midi(path.join(dir,"full.mid"),false),short:midi(path.join(dir,"short.mid"),true),
    wave:audio(path.join(dir,"reference.wav"))};
}
exports.create=create;

// Read only the SMF event types in these fixtures, including running status.
exports.verifyMidi=function verifyMidi(file,song,expectedPPQ=song.ppq) {
  const data=fs.readFileSync(file), tempos=[], events=[], notes=[], controls=[], held=new Map();
  assert.equal(data.toString("ascii",0,4),"MThd");
  const ppq=data.readUInt16BE(12);
  assert.equal(ppq,expectedPPQ);
  let pos=14,end=0;
  function variable() {
    let n=0,b;
    do { b=data.readUInt8(pos++); n=n*128+(b&127); } while (b&128);
    return n;
  }
  for(let i=0;i<data.readUInt16BE(10);i++) {
    assert.equal(data.toString("ascii",pos,pos+4),"MTrk");
    const stop=pos+8+data.readUInt32BE(pos+4);
    pos+=8;
    let tick=0,status;
    while(pos<stop) {
      tick+=variable();
      const at=Math.round(tick*960/ppq);
      end=Math.max(end,at);
      if(data[pos]>=128) status=data[pos++];
      if(status===255) {
        const kind=data[pos++],size=variable();
        if(kind===81) {
          assert.equal(size,3);
          tempos.push({tick:at,us:data.readUIntBE(pos,3)});
        } else if(kind===88) events.push([at,255,...data.subarray(pos,pos+size)]);
        else assert.deepEqual([kind,size],[47,0]);
        pos+=size;
      } else {
        assert([8,9,11].includes(status>>4));
        const key=data[pos++],value=data[pos++];
        const code=status>>4, ch=status&15, id=ch*128+key;
        events.push([at,code===9 && !value ? status-16 : status,key,value]);
        if(code===11) controls.push([at,ch,0,key,value]);
        else if(code===9 && value) held.set(id,{start:at,pitch:key,vel:value,ch});
        else {
          const note=held.get(id);
          notes.push({...note,len:at-note.start});
          held.delete(id);
        }
      }
    }
    assert.equal(pos,stop);
  }
  assert.equal(pos,data.length);
  const expected=[[0,255,4,2,24,8]];
  for(const [a,b,ch,key,v] of song.notes) expected.push([a,144+ch,key,v],[b,128+ch,key,127-v]);
  for(const [t,ch,,k,v] of song.controls) expected.push([t,176+ch,k,v]);
  assert.deepEqual(events.sort(),expected.sort());
  assert.deepEqual(tempos,song.tempos);
  assert.equal(end,song.end);
  return {tempos,end,notes,controls};
};

exports.open=async function open(p,song,file=song.file) {
  await p.setInputFiles("#file",file);
  await p.waitForFunction(n=>model.plan.notes.length===n,song.notes.length);
  const actual=await p.evaluate(()=>{
    const plan=model.plan,clock=timeline(plan);
    const time=t=>Math.round(clock.seconds(t)*1e6);
    return {end:plan.end,us:time(plan.end),controls:plan.controls,
      tempos:plan.tempos.map(({tick,us})=>({tick,us})),
      notes:plan.notes.map(n=>[n.start,n.start+n.len,plan.midi_channels[n.track],n.pitch,n.vel,time(n.start),time(n.start+n.len)])};
  });
  assert.deepEqual(actual.notes.sort(),song.notes.slice().sort());
  assert.deepEqual(actual.controls.sort(),song.controls.slice().sort());
  assert.deepEqual(actual.tempos,song.tempos);
  assert.equal(actual.end,song.end);
  assert.equal(actual.us,song.us);
};

exports.ffmpeg=formats=>{
  const check=require("node:child_process").spawnSync("ffmpeg",["-version"],{windowsHide:true});
  if(check.error?.code==="ENOENT") {
    console.log("流していない: "+formats+" には FFmpeg が必要です");
    return false;
  }
  if(check.error) throw check.error;
  assert.equal(check.status,0);
  return true;
};
if(require.main===module && process.argv[2]==="--native") {
  const {short,wave}=create();
  const [,,ch,pitch,vel]=short.notes[0];
  process.stdout.write(Buffer.from([144+ch,pitch,vel]));
  process.stdout.write(fs.readFileSync(wave.file));
}