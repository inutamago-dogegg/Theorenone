const path=require("node:path"),fs=require("node:fs");
const tmp=process.env.THEORENONE_TEST_DIR;
const root=path.join(tmp,process.platform==="darwin"?"Library/Application Support":"","Theorenone");
const key="0123456789abcdef0123456789abcdef";
const file=path.join(root,"assets",key+".wav");
function seed(seconds=3) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const wav=Buffer.alloc(44+seconds*88200);
  wav.write("RIFF");wav.writeUInt32LE(wav.length-8,4);
  wav.write("WAVEfmt ",8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(44100,24);wav.writeUInt32LE(88200,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);
  wav.write("data",36);wav.writeUInt32LE(wav.length-44,40);
  for(let i=44;i<wav.length;i+=2) wav.writeInt16LE(Math.round(8000*Math.sin(i/32)),i);
  fs.writeFileSync(file,wav);
  return wav;
}
const row={name:"試作",key,a:44100,b:88200,impression:"広い",rangeName:"頭",
  corrections:{harmony:"C G",offset:1.2},songBeat:{offset:1.1,bpm:100,meter:4,downbeat:0},
  parts:{version:1,corrections:[["44100:88200:parts:0",[]]]},profile:[.1,.2,.3,.4]};
async function call(action,data) {
  const url=require("./app.cjs").url;
  const response=await fetch(url+"/moments/"+action,{method:"POST",headers:{Origin:url,"X-Theorenone":"1"},body:JSON.stringify(data)});
  if(!response.ok) throw Error(await response.text());
  return action==="audio"?Buffer.from(await response.arrayBuffer()):response.json();
}
module.exports={tmp,root,file,row,seed,call};
