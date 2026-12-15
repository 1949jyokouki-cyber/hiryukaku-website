const crypto = require('crypto');
const GH='https://api.github.com';
const DEFAULT_OWNER='1949jyokouki-cyber', DEFAULT_REPO='hiryukaku-website';
const owner=()=>process.env.GITHUB_OWNER||DEFAULT_OWNER;
const repo=()=>process.env.GITHUB_REPO||DEFAULT_REPO;
const branchName=()=>process.env.GITHUB_BRANCH||process.env.BRANCH||'main';
const cookieName='hiryukaku_admin';
const files={lunch:'lunch-data.json',menu:'menu-data.json',course:'course-data.json'};
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const dec=x=>JSON.parse(Buffer.from(x,'base64url').toString());
function sign(v,s){return crypto.createHmac('sha256',s).update(v).digest('base64url')}
function cookie(event){const raw=event.headers?.cookie||event.headers?.Cookie||'';const m=raw.match(new RegExp('(?:^|;\\s*)'+cookieName+'=([^;]+)'));return m&&m[1]}
function validSession(event){const secret=process.env.SESSION_SECRET,c=cookie(event);if(!secret||!c)return false;const [p,s]=c.split('.');if(!p||!s)return false;const a=Buffer.from(s),b=Buffer.from(sign(p,secret));if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return false;try{return dec(p).exp>Date.now()}catch{return false}}
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const reply=(statusCode,body,extra={})=>({statusCode,headers:{...headers,...extra},body:JSON.stringify(body)});
async function gh(path,options={}){const token=process.env.GITHUB_TOKEN;if(!token)throw Error('GITHUB_TOKEN 未设置');const r=await fetch(`${GH}/repos/${owner()}/${repo()}/${path}`,{...options,headers:{Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',...(options.headers||{})}});const t=await r.text();let j={};try{j=JSON.parse(t)}catch{}if(!r.ok){const e=Error(j.message||`GitHub API ${r.status}`);e.status=r.status;e.path=path;throw e}return j}
async function readFile(module){const path=files[module];if(!path)throw Error('未知管理模块');const d=await gh(`contents/${path}?ref=${encodeURIComponent(branchName())}`);return JSON.parse(Buffer.from(d.content.replace(/\n/g,''),'base64').toString('utf8'))}
async function uploadImages(value,module,counter={n:0},entries=[]){
 if(Array.isArray(value)){for(let i=0;i<value.length;i++)value[i]=await uploadImages(value[i],module,counter,entries);return value}
 if(value&&typeof value==='object'){
  if(typeof value.base64==='string'){
   counter.n++;if(counter.n>30)throw Error('单次最多上传30张图片，请分批发布');
   const raw=Buffer.from(value.base64,'base64');if(!raw.length||raw.length>3_500_000)throw Error('图片文件大小不符合限制');
   let ext='';
   if(raw.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))ext='jpg';
   else if(raw.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))ext='png';
   else if(raw.toString('ascii',0,4)==='RIFF'&&raw.toString('ascii',8,12)==='WEBP')ext='webp';
   else throw Error('只允许有效的 JPG、PNG 或 WebP 图片');
   const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:raw.toString('base64'),encoding:'base64'})});
   const path=`assets/admin-managed/${module}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${counter.n}.${ext}`;
   entries.push({path,mode:'100644',type:'blob',sha:blob.sha});return path;
  }
  for(const k of Object.keys(value))value[k]=await uploadImages(value[k],module,counter,entries)
 }
 return value
}
exports.handler=async(event)=>{
 const method=event.httpMethod;
 if(method==='OPTIONS')return {statusCode:204,headers:{'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST'}};
 if(method==='POST'){
  let body={};try{body=JSON.parse(event.body||'{}')}catch{return reply(400,{error:'请求格式错误'})}
  if(body.action==='login'){const pass=process.env.ADMIN_PASSWORD,secret=process.env.SESSION_SECRET;if(!pass||!secret)return reply(500,{error:'后台环境变量 ADMIN_PASSWORD / SESSION_SECRET 尚未配置'});const a=Buffer.from(String(body.password||'')),b=Buffer.from(pass);if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return reply(401,{error:'管理员密码不正确'});const p=enc({exp:Date.now()+8*60*60*1000});return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=${p}.${sign(p,secret)}; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=28800`})}
  if(body.action==='logout')return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=0`});
  if(!validSession(event))return reply(401,{error:'登录已过期，请重新登录'});
  if(body.action==='diagnose'){const report={owner:owner(),repo:repo(),branch:branchName(),tokenConfigured:!!process.env.GITHUB_TOKEN,checks:{branch:{ok:false},files:{}}};try{const ref=await gh(`git/ref/heads/${encodeURIComponent(branchName())}`);report.checks.branch={ok:true,sha:ref.object?.sha}}catch(e){report.checks.branch={ok:false,message:e.message,status:e.status||null}}for(const [m,p] of Object.entries(files)){try{const d=await gh(`contents/${p}?ref=${encodeURIComponent(branchName())}`);report.checks.files[m]={ok:true,size:d.size}}catch(e){report.checks.files[m]={ok:false,message:e.message,status:e.status||null}}}return reply(200,report)}
  if(body.action==='publish'){const module=body.module,data=body.data,path=files[module];if(!path||!data||typeof data!=='object')return reply(400,{error:'模块或数据格式不正确'});if(Buffer.byteLength(event.body||'','utf8')>4_500_000)return reply(413,{error:'本次上传内容超过4.5 MB安全限制，请压缩图片后重试'});try{const branch=branchName();const ref=await gh(`git/ref/heads/${encodeURIComponent(branch)}`);const parent=ref.object.sha;const commit=await gh(`git/commits/${parent}`);const baseTree=commit.tree.sha;const imageEntries=[];const ready=await uploadImages(data,module,{n:0},imageEntries);if(module==='lunch'){delete ready.recommended;if(!Array.isArray(ready.fixedImages)||ready.fixedImages.length!==2||!Array.isArray(ready.daily)||ready.daily.length!==6)return reply(400,{error:'午餐数据必须包含2张固定图片和6道日替菜'});for(const item of ready.daily){const complete=!!(String(item.nameJa||'').trim()&&typeof item.image==='string'&&item.image.trim());if(!complete)item.visible=false;}}if(module==='menu'&&Object.keys(ready).length<1)return reply(400,{error:'お品書き数据为空'});if(module==='course'&&!Array.isArray(ready.items))return reply(400,{error:'套餐数据格式不正确'});ready.updatedAt=new Date().toISOString();const content=Buffer.from(JSON.stringify(ready,null,2)).toString('base64');const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content,encoding:'base64'})});const tree=await gh('git/trees',{method:'POST',body:JSON.stringify({base_tree:baseTree,tree:[...imageEntries,{path,mode:'100644',type:'blob',sha:blob.sha}]})});const next=await gh('git/commits',{method:'POST',body:JSON.stringify({message:`Update ${module} content from unified admin`,tree:tree.sha,parents:[parent]})});await gh(`git/refs/heads/${encodeURIComponent(branch)}`,{method:'PATCH',body:JSON.stringify({sha:next.sha,force:false})});return reply(200,{ok:true,module,commit:next.sha,updatedAt:ready.updatedAt,updatedFiles:[path,...imageEntries.map(x=>x.path)],updatedFileCount:1+imageEntries.length})}catch(e){return reply(500,{error:'发布失败：'+e.message,githubStatus:e.status||null,path:e.path||null})}}
  return reply(400,{error:'未知操作'});
 }
 if(method==='GET'){if(!validSession(event))return reply(401,{error:'未登录'});const module=event.queryStringParameters?.module||'lunch';try{return reply(200,await readFile(module))}catch(e){return reply(500,{error:e.message,stage:'读取模块数据',githubStatus:e.status||null,githubPath:e.path||null,branch:branchName()})}}
 return reply(405,{error:'Method not allowed'});
};