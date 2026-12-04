const crypto = require('crypto');
const GH = 'https://api.github.com';
const cookieName = 'hiryukaku_admin';
const enc = x => Buffer.from(JSON.stringify(x)).toString('base64url');
const dec = x => JSON.parse(Buffer.from(x,'base64url').toString());
function sign(v, secret){ return crypto.createHmac('sha256',secret).update(v).digest('base64url'); }
function cookie(event){ const raw=event.headers.cookie||event.headers.Cookie||''; const m=raw.match(new RegExp('(?:^|;\\s*)'+cookieName+'=([^;]+)')); return m&&m[1]; }
function validSession(event){
 const secret=process.env.SESSION_SECRET; if(!secret)return false;
 const c=cookie(event); if(!c)return false; const [p,s]=c.split('.'); if(!p||!s)return false;
 const expected=sign(p,secret); if(!crypto.timingSafeEqual(Buffer.from(s),Buffer.from(expected)))return false;
 try{const x=dec(p);return x.exp>Date.now();}catch(e){return false;}
}
const headers={'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const reply=(statusCode,body,extra={})=>({statusCode,headers:{...headers,...extra},body:JSON.stringify(body)});
async function gh(path, options={}){
 const token=process.env.GITHUB_TOKEN; if(!token)throw new Error('GITHUB_TOKEN 未設定');
 const r=await fetch(`${GH}/repos/${process.env.GITHUB_OWNER}/${process.env.GITHUB_REPO}/${path}`,{...options,headers:{'Authorization':`Bearer ${token}`,'Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','Content-Type':'application/json',...(options.headers||{})}});
 const t=await r.text(); let j={};try{j=JSON.parse(t)}catch{}
 if(!r.ok)throw new Error(j.message||`GitHub API ${r.status}`);return j;
}
exports.handler=async(event)=>{
 const method=event.httpMethod;
 if(method==='OPTIONS')return {statusCode:204,headers:{'Access-Control-Allow-Origin':'null','Access-Control-Allow-Headers':'Content-Type','Access-Control-Allow-Methods':'GET,POST'}};
 if(method==='POST'){
  let body={};try{body=JSON.parse(event.body||'{}')}catch{return reply(400,{error:'请求格式错误'});}
  if(body.action==='login'){
   const pass=process.env.ADMIN_PASSWORD,secret=process.env.SESSION_SECRET;
   if(!pass||!secret)return reply(500,{error:'后台环境变量尚未配置'});
   const a=Buffer.from(String(body.password||'')),b=Buffer.from(pass);
   if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return reply(401,{error:'密码不正确'});
   const payload=enc({exp:Date.now()+8*60*60*1000}); const value=payload+'.'+sign(payload,secret);
   return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=28800`});
  }
  if(body.action==='logout')return reply(200,{ok:true},{'Set-Cookie':`${cookieName}=; HttpOnly; Secure; SameSite=Strict; Path=/.netlify/functions; Max-Age=0`});
  if(!validSession(event))return reply(401,{error:'登录已过期，请重新登录'});
  if(body.action==='publish'){
   try{
    const data=body.data;if(!data||!Array.isArray(data.items)||!Array.isArray(data.fixedImages)||data.items.length!==6||data.fixedImages.length!==2) return reply(400,{error:'菜单数据格式不正确'});
    const branch=process.env.GITHUB_BRANCH||'main';
    const ref=await gh(`git/ref/heads/${branch}`);const parent=ref.object.sha;
    const commit=await gh(`git/commits/${parent}`);const baseTree=commit.tree.sha;
    const entries=[];
    for(let i=0;i<2;i++){
     const img=data.fixedImages[i]; if(img&&img.base64){const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:img.base64,encoding:'base64'})});entries.push({path:`assets/lunch-admin/fixed-${i+1}.${img.ext||'jpg'}`,mode:'100644',type:'blob',sha:blob.sha});data.fixedImages[i]=`assets/lunch-admin/fixed-${i+1}.${img.ext||'jpg'}`;}
    }
    for(let i=0;i<6;i++){
     const item=data.items[i]; if(item.image&&item.image.base64){const ext=item.image.ext||'jpg';const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:item.image.base64,encoding:'base64'})});const path=`assets/lunch-admin/dish-${i+1}.${ext}`;entries.push({path,mode:'100644',type:'blob',sha:blob.sha});item.image=path;}
    }
    data.updatedAt=new Date().toISOString();
    const json=Buffer.from(JSON.stringify(data,null,2)).toString('base64');const blob=await gh('git/blobs',{method:'POST',body:JSON.stringify({content:json,encoding:'base64'})});entries.push({path:'lunch-data.json',mode:'100644',type:'blob',sha:blob.sha});
    const tree=await gh('git/trees',{method:'POST',body:JSON.stringify({base_tree:baseTree,tree:entries})});
    const newCommit=await gh('git/commits',{method:'POST',body:JSON.stringify({message:'Update lunch menu from admin',tree:tree.sha,parents:[parent]})});
    await gh(`git/refs/heads/${branch}`,{method:'PATCH',body:JSON.stringify({sha:newCommit.sha,force:false})});
    return reply(200,{ok:true,commit:newCommit.sha,updatedAt:data.updatedAt});
   }catch(e){return reply(500,{error:'发布失败：'+e.message});}
  }
  return reply(400,{error:'未知操作'});
 }
 if(method==='GET'){
  if(!validSession(event))return reply(401,{error:'未登录'});
  try{const d=await gh('contents/lunch-data.json?ref='+(process.env.GITHUB_BRANCH||'main'));return reply(200,JSON.parse(Buffer.from(d.content.replace(/\n/g,''),'base64').toString('utf8')));}catch(e){return reply(500,{error:e.message});}
 }
 return reply(405,{error:'Method not allowed'});
};
