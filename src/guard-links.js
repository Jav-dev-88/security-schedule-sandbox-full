// Read-only, revocable bearer links for guard schedule access.
// Tokens live only in URL fragments (never sent in request URLs); database stores hashes.
import {sha,rateLimit} from './auth.js';
import {guardView} from './domain.js';
import {ensureSchema} from './schema.js';
const send=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','Pragma':'no-cache','Referrer-Policy':'no-referrer'}});
const error=(status,message)=>send({error:message},status);
const rand=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
export async function guardLinkApi(request,db,url,user,readWorkspace,audit){
 const path=url.pathname,method=request.method;
 if(!path.startsWith('/api/guard-links/'))return null;
 await ensureSchema(db);
 const manager=!!user&&['ADMIN','MANAGER'].includes(user.role)&&!user.must_change;
 if(path==='/api/guard-links/view'&&method==='POST'){
  const ip=request.headers.get('CF-Connecting-IP')||'local';
  if(!await rateLimit(db,'guard-link-view:'+ip,120))return error(429,'Too many requests. Try again later.');
  let input;try{input=await request.json();}catch{return error(400,'Invalid request.');}
  const token=String(input?.token||'');
  if(!/^[0-9a-f]{64}$/.test(token))return error(401,'Invalid or expired schedule link.');
  const row=await db.prepare('SELECT guard_name,expires_at FROM guard_view_links WHERE token_hash=? AND revoked_at IS NULL').bind(await sha(token)).first();
  if(!row||Date.now()>=row.expires_at)return error(401,'Invalid or expired schedule link.');
  const {workspace}=await readWorkspace(db);
  // Do not return leave, attendance, personnel, or other guards' payroll data.
  const view=guardView(workspace,row.guard_name);
  return send({guardName:row.guard_name,activeWeek:view.activeWeek,weeks:view.weeks.map(w=>({
   end:w.end,dates:w.dates,isTest:w.isTest,
   schedule:w.schedule,shifts:w.shifts,
   hours:w.hours
  }))});
 }
 if(!manager)return error(403,'Manager sign-in required.');
 if(path==='/api/guard-links/list'&&method==='GET'){
  const {workspace}=await readWorkspace(db);
  const names=new Set([...(workspace.staff||[]).map(s=>typeof s==='string'?s:s?.name),...Object.keys(workspace.staffProfiles||{})]);
  for(const state of [workspace.master,...Object.values(workspace.weeks||{})]){
   for(const row of state?.rows||[])for(const name of row.guards||[])if(typeof name==='string')names.add(name);
  }
  const links=await db.prepare('SELECT guard_name,created_at,expires_at,revoked_at FROM guard_view_links ORDER BY guard_name').all();
  return send({guards:[...names].filter(n=>typeof n==='string'&&n.trim()&&!/^open$|^blank shift$/i.test(n)).sort(),links:links.results||[]});
 }
 if((path==='/api/guard-links/create'||path==='/api/guard-links/revoke')&&method==='POST'){
  let input;try{input=await request.json();}catch{return error(400,'Invalid request.');}
  const name=String(input?.guardName||'').trim();
  if(!name||name.length>100)return error(400,'Choose a guard.');
  const {workspace}=await readWorkspace(db);
  const known=guardView(workspace,name).weeks.some(w=>w.shifts.length>0)
   ||Object.keys(workspace.staffProfiles||{}).includes(name)
   ||(workspace.staff||[]).some(s=>(typeof s==='string'?s:s?.name)===name)
   ||[workspace.master,...Object.values(workspace.weeks||{})].some(state=>(state?.rows||[]).some(row=>(row.guards||[]).includes(name)));
  if(!known)return error(404,'Guard not found in the schedule or staff list.');
  if(path==='/api/guard-links/revoke'){
   await db.prepare('UPDATE guard_view_links SET revoked_at=? WHERE guard_name=? AND revoked_at IS NULL').bind(new Date().toISOString(),name).run();
   await audit(db,user,'REVOKE_GUARD_LINK',name);
   return send({ok:true});
  }
  const token=rand(),stamp=new Date().toISOString(),expires=Date.now()+180*24*3600*1000;
  // A newly created link replaces the previous one for this guard.
  await db.batch([
   db.prepare('UPDATE guard_view_links SET revoked_at=? WHERE guard_name=? AND revoked_at IS NULL').bind(stamp,name),
   db.prepare('INSERT INTO guard_view_links(id,guard_name,token_hash,created_at,expires_at) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),name,await sha(token),stamp,expires)
  ]);
  await audit(db,user,'CREATE_GUARD_LINK',name);
  return send({ok:true,guardName:name,expiresAt:expires,url:url.origin+'/guard-view.html#'+token});
 }
 return error(404,'Unknown link action.');
}
