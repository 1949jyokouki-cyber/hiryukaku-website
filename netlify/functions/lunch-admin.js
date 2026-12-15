const crypto = require('crypto');
const GH='https://api.github.com';
const DEFAULT_OWNER='1949jyokouki-cyber', DEFAULT_REPO='hiryukaku-website';
const owner=()=>process.env.GITHUB_OWNER||DEFAULT_OWNER;
const repo=()=>process.env.GITHUB_REPO||DEFAULT_REPO;
const branchName=()=>process.env.GITHUB_BRANCH||process.env.BRANCH||'main';
const cookieName='hiryukaku_admin';
// Shared, persistent login throttling via Netlify Blobs (not per-instance memory).
// IP addresses are HMAC-hashed before storage; raw addresses are never persisted.
const LOGIN_LIMIT=5;
const LOGIN_WINDOW_MS=15*60*1000;
const LOGIN_STORE_NAME='hiryukaku-admin-login-limits';
// Temporary per-instance fallback keeps legitimate admin access available if Blobs is not initialized.
const localLoginAttempts=new Map();
function localLoginKey(ip){return String(ip||'unknown')}
function localLoginRate(ip){const now=Date.now(),key=localLoginKey(ip);let v=localLoginAttempts.get(key);if(!v||v.until<=now)v={count:0,until:now+LOGIN_WINDOW_MS};return {blocked:v.count>=LOGIN_LIMIT,wait:Math.max(1,Math.ceil((v.until-now)/1000)),key,v}}
function localRecordFailed(ip){const r=localLoginRate(ip);if(r.blocked)return; r.v.count++;localLoginAttempts.set(r.key,r.v)}
function localClearFailures(ip){localLoginAttempts.delete(localLoginKey(ip))}
async function loginStore(){
 const {getStore}=await import('@netlify/blobs');
 return getStore(LOGIN_STORE_NAME,{consistency:'strong'});
}
function loginKey(ip,secret){
 const digest=crypto.createHmac('sha256',secret).update(String(ip||'unknown')).digest('hex');
 return 'login-v1:'+digest;
}
async function loginRate(ip,secret){
 const store=await loginStore();
 const entry=await store.getWithMetadata(loginKey(ip,secret),{type:'json',consistency:'strong'});
 const state=entry?.data;
 const active=state&&Number.isFinite(state.windowStart)&&Date.now()-state.windowStart<LOGIN_WINDOW_MS;
 const count=active?Math.max(0,Number(state.count)||0):0;
 const until=active?state.windowStart+LOGIN_WINDOW_MS:Date.now()+LOGIN_WINDOW_MS;
 return {blocked:count>=LOGIN_LIMIT,wait:Math.max(1,Math.ceil((until-Date.now())/1000))};
}
async function recordFailedLogin(ip,secret){
 const store=await loginStore(),key=loginKey(ip,secret);
 for(let attempt=0;attempt<12;attempt++){
  const entry=await store.getWithMetadata(key,{type:'json',consistency:'strong'});
  const now=Date.now(),state=entry?.data;
  const active=state&&Number.isFinite(state.windowStart)&&now-state.windowStart<LOGIN_WINDOW_MS;
  const count=active?Math.max(0,Number(state.count)||0):0;
  if(count>=LOGIN_LIMIT)return {blocked:true};
  const next={count:count+1,windowStart:active?state.windowStart:now,updatedAt:now};
  const result=entry?.etag
   ? await store.setJSON(key,next,{onlyIfMatch:entry.etag})
   : await store.setJSON(key,next,{onlyIfNew:true});
  if(result.modified)return {blocked:false,count:next.count};
 }
 throw new Error('登录安全服务繁忙，请稍后重试。');
}
async function clearLoginFailures(ip,secret){
 const store=await loginStore(),key=loginKey(ip,secret);
 for(let attempt=0;attempt<12;attempt++){
  const entry=await store.getWithMetadata(key,{type:'json',consistency:'strong'});
  if(!entry?.etag)return;
  const result=await store.setJSON(key,{count:0,windowStart:Date.now(),updatedAt:Date.now()},{onlyIfMatch:entry.etag});
  if(result.modified)return;
 }
 throw new Error('登录状态更新失败，请重试。');
}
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
async function uploadImages(value,module,counter={n:0},entries=[],seen=new Map()){
 if(Array.isArray(value)){for(let i=0;i<value.length;i++)value[i]=await uploadImages(value[i],module,counter,entries,seen);return value}
 if(value&&typeof value==='object'){
  if(typeof value.base64==='string'){
   const raw=Buffer.from(value.base64,'base64');if(!raw.length||raw.length>3_500_000)throw Error('图片文件大小不符合限制');
   const digest=crypto.createHash('sha256').update(raw).digest('hex');if(seen.has(digest))return seen.get(digest);
   counter.n++;if(counter.n>30)throw Error('单次最多上传30张不同图片，请分批发布');
   let ext='';
   if(raw.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))ext='jpg';
   else if(raw.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))ext='png';
   else if(raw.toString('ascii',0,4)==='RIFF'&&raw.toString('ascii',8,12)==='WEBP')ext='webp';
   else throw Error('只允许有效的 JPG、PNG 或 WebP 图片');
   const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:raw.toString('base64'),encoding:'base64'})});
   const path=`assets/admin-managed/${module}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${counter.n}.${ext}`;
   entries.push({path,mode:'100644',type:'blob',sha:blob.sha});seen.set(digest,path);return path;
  }
  for(const k of Object.keys(value)){if(k==='__proto__'||k==='prototype'||k==='constructor')throw Error('数据中包含不允许的字段');value[k]=await uploadImages(value[k],module,counter,entries,seen)}
 }
 return value
}
exports.handler=async(event)=>{
 const method=event.httpMethod;
 if(method==='OPTIONS')return {statusCode:204,headers:{'Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST'}};
 if(method==='POST'){
  if(Buffer.byteLength(event.body||'','utf8')>4_500_000)return reply(413,{error:'请求内容超过4.5 MB安全限制'});
  let body={};try{body=JSON.parse(event.body||'{}')}catch{return reply(400,{error:'请求格式错误'})}
  if(body.action==='login'){
   const pass=process.env.ADMIN_PASSWORD,secret=process.env.SESSION_SECRET;
   if(!pass||!secret)return reply(500,{error:'后台环境变量 ADMIN_PASSWORD / SESSION_SECRET 尚未配置'});
   const ip=event.headers?.['x-nf-client-connection-ip']||event.headers?.['x-forwarded-for']?.split(',')[0]?.trim()||'unknown';
   let limit;try{limit=await loginRate(ip,secret)}catch(e){console.error('Netlify Blobs login limiter unavailable; using per-instance fallback:',e);limit=localLoginRate(ip)}
   if(limit.blocked)return reply(429,{error:'登录尝试次数过多，请15分钟后再试。'},{'Retry-After':String(limit.wait)});
   const supplied=String(body.password||'');
   const a=Buffer.from(supplied),b=Buffer.from(pass);
   if(supplied.length>512||a.length!==b.length||!crypto.timingSafeEqual(a,b)){
    try{await recordFailedLogin(ip,secret)}catch(e){console.error('Netlify Blobs failed-login write unavailable; using per-instance fallback:',e);localRecordFailed(ip)}
    return reply(401,{error:'管理员密码不正确'});
   }
   try{await clearLoginFailures(ip,secret)}catch(e){console.error('Netlify Blobs failed-login reset unavailable; using per-instance fallback:',e);localClearFailures(ip)}
   const p=enc({exp:Date.now()+8*60*60*1000});
   return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=${p}.${sign(p,secret)}; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=28800`});
  }
  if(body.action==='logout')return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=0`});
  if(!validSession(event))return reply(401,{error:'登录已过期，请重新登录'});
  if(body.action==='diagnose'){const report={owner:owner(),repo:repo(),branch:branchName(),tokenConfigured:!!process.env.GITHUB_TOKEN,checks:{branch:{ok:false},files:{}}};try{const ref=await gh(`git/ref/heads/${encodeURIComponent(branchName())}`);report.checks.branch={ok:true,sha:ref.object?.sha}}catch(e){report.checks.branch={ok:false,message:e.message,status:e.status||null}}for(const [m,p] of Object.entries(files)){try{const d=await gh(`contents/${p}?ref=${encodeURIComponent(branchName())}`);report.checks.files[m]={ok:true,size:d.size}}catch(e){report.checks.files[m]={ok:false,message:e.message,status:e.status||null}}}return reply(200,report)}
  if(body.action==='publish'){const module=body.module,data=body.data,path=files[module];if(!path||!data||typeof data!=='object')return reply(400,{error:'模块或数据格式不正确'});try{const branch=branchName();const ref=await gh(`git/ref/heads/${encodeURIComponent(branch)}`);const parent=ref.object.sha;const commit=await gh(`git/commits/${parent}`);const baseTree=commit.tree.sha;const imageEntries=[];const ready=await uploadImages(data,module,{n:0},imageEntries);if(module==='lunch'){delete ready.recommended;if(!Array.isArray(ready.fixedImages)||ready.fixedImages.length!==2||!Array.isArray(ready.daily)||ready.daily.length!==6)return reply(400,{error:'午餐数据必须包含2张固定图片和6道日替菜'});ready.settings=ready.settings&&typeof ready.settings==='object'?ready.settings:{enabled:true,startTime:'11:00',endTime:'14:30',closedDates:[]};ready.settings.startTime=/^([01]\d|2[0-3]):[0-5]\d$/.test(ready.settings.startTime||'')?ready.settings.startTime:'11:00';ready.settings.endTime=/^([01]\d|2[0-3]):[0-5]\d$/.test(ready.settings.endTime||'')?ready.settings.endTime:'14:30';ready.settings.enabled=ready.settings.enabled!==false;ready.settings.closedDates=Array.isArray(ready.settings.closedDates)?ready.settings.closedDates.filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0,200):[];ready.library=Array.isArray(ready.library)?ready.library.slice(0,300):[];ready.scheduleByDate=ready.scheduleByDate&&typeof ready.scheduleByDate==='object'?ready.scheduleByDate:{};for(const [date,items] of Object.entries(ready.scheduleByDate)){if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Array.isArray(items)||items.length!==6)return reply(400,{error:'日替排期必须是有效日期且每个日期正好6道菜'});for(const item of items){if(!item||typeof item!=='object')return reply(400,{error:'日替排期数据格式不正确'});if(!(String(item.nameJa||'').trim()&&typeof item.image==='string'&&item.image.trim()))item.visible=false;}}for(const item of ready.daily){const complete=!!(String(item.nameJa||'').trim()&&typeof item.image==='string'&&item.image.trim());if(!complete)item.visible=false;}for(const item of ready.library){if(!item||typeof item!=='object')return reply(400,{error:'午餐资源库数据格式不正确'});if(String(item.nameJa||'').length>100||String(item.nameZh||'').length>100||String(item.nameEn||'').length>100)return reply(400,{error:'资源库菜名不能超过100个字符'});}}if(module==='menu'&&Object.keys(ready).length<1)return reply(400,{error:'お品書き数据为空'});if(module==='course'&&!Array.isArray(ready.items))return reply(400,{error:'套餐数据格式不正确'});ready.updatedAt=new Date().toISOString();const previous=await readFile(module);const stamp=ready.updatedAt.replace(/[-:]/g,'').replace(/\.\d+Z$/,'Z');const backupPath=`backups/auto/${module}/${stamp}-${parent.slice(0,7)}.json`;const backupBlob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:Buffer.from(JSON.stringify(previous,null,2)).toString('base64'),encoding:'base64'})});const content=Buffer.from(JSON.stringify(ready,null,2)).toString('base64');const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content,encoding:'base64'})});const tree=await gh('git/trees',{method:'POST',body:JSON.stringify({base_tree:baseTree,tree:[...imageEntries,{path:backupPath,mode:'100644',type:'blob',sha:backupBlob.sha},{path,mode:'100644',type:'blob',sha:blob.sha}]})});const next=await gh('git/commits',{method:'POST',body:JSON.stringify({message:`Update ${module} content from unified admin`,tree:tree.sha,parents:[parent]})});await gh(`git/refs/heads/${encodeURIComponent(branch)}`,{method:'PATCH',body:JSON.stringify({sha:next.sha,force:false})});return reply(200,{ok:true,module,commit:next.sha,updatedAt:ready.updatedAt,backupPath,updatedFiles:[path,backupPath,...imageEntries.map(x=>x.path)],updatedFileCount:2+imageEntries.length})}catch(e){return reply(500,{error:'发布失败：'+e.message,githubStatus:e.status||null,path:e.path||null})}}
  return reply(400,{error:'未知操作'});
 }
 if(method==='GET'){if(!validSession(event))return reply(401,{error:'未登录'});const module=event.queryStringParameters?.module||'lunch';try{return reply(200,await readFile(module))}catch(e){return reply(500,{error:e.message,stage:'读取模块数据',githubStatus:e.status||null,githubPath:e.path||null,branch:branchName()})}}
 return reply(405,{error:'Method not allowed'});
};