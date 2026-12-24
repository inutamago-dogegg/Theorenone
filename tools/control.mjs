import {readFile} from 'node:fs/promises'
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
const token=process.env.THEORENONE_SESSION
async function call(data){
 if(!token)throw Error('THEORENONE_SESSION を設定してください')
 const r=await fetch('http://127.0.0.1:17846/control/run',{method:'POST',headers:{'X-Theorenone':'1'},body:JSON.stringify({token,data})})
 if(!r.ok)throw Error(await r.text())
 let result=await r.json()
 if(result.error)throw Error(result.error)
 return result
}
const change=z.object({line:z.number().int().positive(),before:z.array(z.string()),after:z.array(z.string()),purpose:z.string(),group:z.string().optional()})
if(process.argv[2]==='--mcp'){
 const server=new McpServer({name:'theorenone',version:'0.1.0'})
 const base=z.string(),changes=z.array(change)
 for(let [method,inputSchema] of Object.entries({inspect:{},export_status:{},export_cancel:{base,id:z.string()},export:{base,rate:z.number().int().optional(),stem:z.number().int().optional(),formats:z.array(z.enum(["wav","flac","mp3","ogg","aiff","aac","m4a"])).optional(),from:z.number().int().optional(),to:z.number().int().optional(),dry:z.boolean().optional(),tail:z.boolean().optional()},validate:{base,changes},propose:{base,changes,preview:z.boolean().optional()},compare:{base,side:z.enum(['A','B'])},transport:{base,play:z.boolean().optional(),tick:z.number().int().optional()},undo:{base},redo:{base}})){
 server.registerTool('theorenone_'+method,{description:'Local editor '+method+'. Use inspect revision as base. Line numbers are one-based in the original source. Never change approval mode.',inputSchema},async data=>{
 try{return {content:[{type:'text',text:JSON.stringify(await call({...data,method}))}]}}
 catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
 })
 }
 await server.connect(new StdioServerTransport())
}else{
 const file=process.argv[2]
 const data=file?JSON.parse(await readFile(file,'utf8')):{method:'inspect'}
 console.log(JSON.stringify(await call(data),null,2))
}
