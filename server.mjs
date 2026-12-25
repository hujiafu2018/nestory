import {createServer} from 'node:http'
import {randomBytes,scryptSync,timingSafeEqual} from 'node:crypto'
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {ledger,check} from './ledger.mjs'
const token=()=>randomBytes(32).toString('hex')
const dir=process.env.NESTORY_DIR||'data'
mkdirSync(dir,{recursive:true,mode:0o700})
const file=dir+'/owner.json'
const port=Number(process.env.PORT||4173)
const origin=process.env.NESTORY_ORIGIN||'http://127.0.0.1:'+port
const secure=origin.startsWith('https://')
if(!existsSync(file)){
 const salt=token(),password=process.env.NESTORY_PASSWORD
 check(password?.length>=10,'首次启动请设置至少 10 位的 NESTORY_PASSWORD')
 writeFileSync(file,JSON.stringify({salt,hash:scryptSync(password,salt,64).toString('hex')}),{mode:0o600,flag:'wx'})
}
const {salt,hash}=JSON.parse(readFileSync(file))
const store=ledger(dir+'/nestory.db'), sessions=new Map()
let failures=[]
createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'")
 const json=o=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(o))}
 try{
 const url=req.url.split('?')[0]
 if(!url.startsWith('/api/v1/')){
 const path=url==='/'?'/index.html':url
 check(/^\/(index.html|home.png|assets\/[\w.-]+\.(js|css))$/.test(path)&&existsSync('dist'+path),'未找到',404)
 res.setHeader('Content-Type',({html:'text/html;charset=utf-8',js:'application/javascript',css:'text/css',png:'image/png'})[path.split('.').pop()])
 return res.end(readFileSync('dist'+path))
 }
 const path=url.slice(8),method=req.method
 const sid=req.headers.cookie?.match(/(?:^|; )nest=([a-f0-9]+)/)?.[1],session=sessions.get(sid)
 let b={}
 if(method!=='GET'){
 check(req.headers.origin===origin&&req.headers['content-type']==='application/json','来源无效',403)
 let data='';req.setEncoding('utf8')
 for await(const chunk of req){data+=chunk;check(data.length<6000000,'请求文件过大',413)}
 try{b=JSON.parse(data)}catch{check(false)}
 if(path==='login'){
 failures=failures.filter(t=>Date.now()-t<60000)
 check(failures.length<10,'请稍后再试',429)
 failures.push(Date.now())
 check(typeof b?.password==='string'&&timingSafeEqual(scryptSync(b.password,salt,64),Buffer.from(hash,'hex')),'口令不正确',401)
 failures.pop()
 const key=token(),csrf=token()
 sessions.set(key,{csrf,until:Date.now()+86400000})
 res.setHeader('Set-Cookie','nest='+key+'; HttpOnly; Path=/; SameSite=Strict'+(secure?'; Secure':''))
 return json({csrf})
 }
 check(session&&session.csrf===req.headers['x-csrf'],'请重新登录',401)
 }
 check(session?.until>Date.now(),'请登录',401)
 const actor='owner'
 if(path==='session')return json({csrf:session.csrf})
 if(path==='logout'&&method==='POST'){sessions.delete(sid);return json({})}
 check(/^projects(\/[\w-]+)*$/.test(path),'未找到',404)
 if(method==='GET'){
 if(path==='projects')return json(store.list(actor))
 const [,p,t,id]=path.split('/')
 if(t==='proofs'){const f=store.proof(actor,p,id);res.setHeader('Content-Type',f.mime);return res.end(Buffer.from(f.data))}
 if(t==='construction-photos'){const f=store.constructionPhoto(actor,p,id);res.setHeader('Content-Type',f.mime);return res.end(Buffer.from(f.data))}
 const s=store.snapshot(actor,p)
 return json(t==='expenses'?s.expenses:t==='batches'?s.entries:s)
 }
 check(method==='POST'||method==='PUT','操作不支持',405)
 return json(store.write(actor,path,b,req.headers['idempotency-key'],req.headers['if-match'],method))
 }catch(e){res.statusCode=e.status||500;json({code:res.statusCode,message:e.status?e.message:'操作失败，请检查数据后重试'})}
}).listen(port,'127.0.0.1',()=>console.log('Nestory · '+origin))
