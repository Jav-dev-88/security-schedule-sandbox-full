import {validateLeaveRequest} from './leave-requests.js';

export function weekBreakdown(from,to){
 const first=new Date(from+'T12:00:00Z'),last=new Date(to+'T12:00:00Z');
 const weeks=new Map();
 for(let d=new Date(first);d<=last;d.setUTCDate(d.getUTCDate()+1)){
  const sun=new Date(d);sun.setUTCDate(d.getUTCDate()+(7-d.getUTCDay())%7);
  const weekEnding=sun.toISOString().slice(0,10);
  weeks.set(weekEnding,(weeks.get(weekEnding)||0)+1);
 }
 return [...weeks].map(([weekEnding,days])=>({weekEnding,days}));
}
export async function publicLeaveApi(request,db,url,{body,json,fail,now,audit,rateLimit,notify}){
 const path=url.pathname,method=request.method;
 if(path==='/api/public-leave/staff'&&method==='GET'){
  const row=await db.prepare('SELECT data FROM workspace WHERE id=1').first();
  if(!row)return json({guards:[]});
  const w=JSON.parse(row.data),inactive=new Set((w.inactiveStaff||[]).map(x=>String(x).trim().toLowerCase()));
  const guards=[...new Set([...(w.staff||[]),...(w.temporaryStaff||[])].map(x=>String(x).trim()).filter(Boolean))].filter(x=>!inactive.has(x.toLowerCase())).sort((a,b)=>a.localeCompare(b));
  return json({guards});
 }
 if(path==='/api/public-leave'&&method==='POST'){
  const ip=request.headers.get('CF-Connecting-IP')||'unknown';
  if(!await rateLimit(db,'public-leave-ip:'+ip,8))fail(429,'Too many requests. Try again later.');
  const data=await body(request),name=String(data.guard||'').trim();
  const row=await db.prepare('SELECT data FROM workspace WHERE id=1').first();
  if(!row)fail(503,'Schedule not initialized.');
  const w=JSON.parse(row.data);
  const all=[...(w.staff||[]),...(w.temporaryStaff||[])].map(x=>String(x).trim());
  const inactive=new Set((w.inactiveStaff||[]).map(x=>String(x).trim().toLowerCase()));
  const actual=all.find(x=>x.toLowerCase()===name.toLowerCase());
  if(!actual||inactive.has(actual.toLowerCase()))fail(400,'Choose a guard from the active staff list.');
  let payload;try{payload=validateLeaveRequest(data);}catch(e){fail(400,e.message);}
  const existing=await db.prepare("SELECT payload FROM public_leave_requests WHERE guard_name=? AND status IN ('PENDING','APPROVED')").bind(actual).all();
  if(existing.results.some(r=>{const old=JSON.parse(r.payload);return payload.from<=old.to&&payload.to>=old.from;}))fail(409,'An overlapping request already exists for this guard. Ask management to review it.');
  payload.weeks=weekBreakdown(payload.from,payload.to);
  const id=crypto.randomUUID(),created=now();
  await db.prepare("INSERT INTO public_leave_requests(id,guard_name,kind,payload,created_at) VALUES(?,?,?,?,?)").bind(id,actual,payload.kind,JSON.stringify(payload),created).run();
  await audit(db,{username:'public'},'PUBLIC_LEAVE_SUBMITTED',id+' '+actual+' '+payload.kind);
  if(notify)try{await notify({id,kind:payload.kind,name:actual,date:payload.from});}catch(e){console.error('Public leave notification failed',e);}
  return json({id,status:'PENDING',weeks:payload.weeks,days:payload.days},201);
 }
 const match=path.match(/^\/api\/public-leave\/([0-9a-f-]{36})$/i);
 if(match&&method==='GET'){
  const r=await db.prepare('SELECT id,guard_name,kind,payload,status,decision_note,created_at,decided_at FROM public_leave_requests WHERE id=?').bind(match[1]).first();
  if(!r)fail(404,'Request not found. Check your reference number.');
  const payload=JSON.parse(r.payload);
  return json({id:r.id,guard:r.guard_name,kind:r.kind,from:payload.from,to:payload.to,days:payload.days,weeks:payload.weeks||weekBreakdown(payload.from,payload.to),status:r.status,decisionNote:r.decision_note,createdAt:r.created_at,decidedAt:r.decided_at});
 }
 return null;
}
