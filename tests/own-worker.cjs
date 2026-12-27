const fs=require("node:fs"),path=require("node:path");
module.exports=function worker(vital) {
  const skip=reason=>{console.log("流していない: "+reason);return false};
  if(process.platform!=="win32") return skip("外部処理はWindows版のみです");
  const env=["target/release/.venv",".venv"].find(dir=>fs.existsSync(path.join(dir,"Scripts/python.exe")));
  if(!env || !fs.existsSync(path.join(env,"Lib/site-packages/pedalboard")))
    return skip("Pedalboard の処理環境がありません");
  if(vital && !fs.existsSync(path.join(process.env.CommonProgramFiles||"C:/Program Files/Common Files","VST3","Vital.vst3")))
    return skip("Vital.vst3 が標準の場所にありません");
  return true;
}