import {readFile} from 'node:fs/promises'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
const token=process.env.THEORENONE_SESSION
const port=Number(process.env.THEORENONE_PORT ?? 17846)
if(!Number.isInteger(port)||port<1||port>65535)throw Error("THEORENONE_PORTには1〜65535の整数を指定してください")
async function call(data,status=false){
 if(!token)throw Error('THEORENONE_SESSION を設定してください')
 const {request,time,...operation}=data
 const r=await fetch('http://127.0.0.1:'+port+(status?'/control/status':'/control/run'),{method:'POST',headers:{'X-Theorenone':'1'},body:JSON.stringify({token,request,time,data:status?undefined:operation})})
 if(!r.ok)throw Error(await r.text())
 let result=await r.json()
 if(result.error)throw Error(result.error)
 return result
}
const change=z.object({line:z.number().int().positive(),before:z.array(z.string()),after:z.array(z.string()),purpose:z.string(),group:z.string().optional()})
if(process.argv[2]==='--mcp'){
 const server=new McpServer({name:'theorenone',version:'0.1.0'})
 const clip=z.object({action:z.enum(["split","duplicate","paste","delete","rename"]),track:z.string(),targetTrack:z.string().optional(),placement:z.number().int().positive(),tick:z.number().int().nonnegative().optional(),name:z.string().optional()})
 const bars=z.object({first:z.number().int().positive(),count:z.number().int().positive()})
 const base=z.string(),changes=z.union([z.array(change),clip,bars.extend({action:z.literal("bars_name"),name:z.string().min(1)}),bars.extend({action:z.literal("remove_bar_name")})])
 for(let [method,inputSchema] of Object.entries({inspect:{},freeze_status:{},freeze:{base,track:z.string(),preview:z.boolean().optional()},unfreeze:{base,track:z.string(),preview:z.boolean().optional()},export_status:{},export_cancel:{base,id:z.string()},export:{base,game:z.boolean().optional(),master:z.boolean().optional(),intro:z.boolean().optional(),rate:z.number().int().optional(),stem:z.number().int().optional(),formats:z.array(z.enum(["wav","flac","mp3","ogg","aiff","aac","m4a"])).optional(),from:z.number().int().optional(),to:z.number().int().optional(),dry:z.boolean().optional(),tail:z.boolean().optional()},validate:{base,changes},propose:{base,changes,name:z.string().optional(),alternatives:z.array(z.object({name:z.string(),changes})).max(7).optional(),preview:z.boolean().optional()},compare:{base,side:z.enum(['A','B'])},transport:{base,play:z.boolean().optional(),tick:z.number().int().optional()},undo:{base},redo:{base}})){
 if(['propose','undo','redo','unfreeze'].includes(method))Object.assign(inputSchema,{request:z.string().optional(),time:z.number().int().nonnegative().optional()})
 server.registerTool('theorenone_'+method,{description:'Local editor '+method+'. Use inspect revision as base. Line numbers are one-based in the original source. Never change approval mode.',inputSchema},async data=>{
 try{return {content:[{type:'text',text:JSON.stringify(await call({...data,method}))}]}}
 catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
 })
 }
 await server.connect(new StdioServerTransport())
}else if(process.argv[2]==='--status'){
 const [request,time]=process.argv.slice(3)
 if(!request||time!==undefined&&!Number.isSafeInteger(Number(time)))throw Error('操作番号と時刻を確認してください')
 console.log(JSON.stringify(await call({request,time:time===undefined?undefined:Number(time)},true),null,2))
}else if(['--check-file','--propose-file'].includes(process.argv[2])){
 const [, ,flag,file,base]=process.argv
 if(!file||!base)throw Error('ファイル名と編集元の revision を指定してください')
 const current=await call({method:'inspect'})
 if(current.revision!==base||current.comparing)throw Error('比較を終了し、最新の版から編集し直してください')
 const source=(await readFile(file,'utf8')).replace(/^\uFEFF/,'').replaceAll('\r\n','\n')
 if(source.length>8000000)throw Error('ファイルが大きすぎます')
 const before=current.source.split('\n'),after=source.split('\n')
 let start=0
 while(start<before.length&&before[start]===after[start])start++
 if(start===before.length&&start===after.length)throw Error('変更がありません')
 let a=before.length,b=after.length
 while(a>start&&b>start&&before[a-1]===after[b-1]){a--;b--}
 const changes=[{line:start+1,before:before.slice(start,a),after:after.slice(start,b),purpose:'外部ファイルの変更'}]
 const result=await call({method:'validate',base,changes})
 console.log(JSON.stringify(flag==='--check-file'?result:await call({method:'propose',base,changes}),null,2))
}else{
 const file=process.argv[2]
 const data=file?JSON.parse(await readFile(file,'utf8')):{method:'inspect'}
 console.log(JSON.stringify(await call(data),null,2))
}
