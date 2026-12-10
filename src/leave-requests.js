// Guard leave requests are decisions and coverage-review records.
// They deliberately do not write payable hours or alter the schedule on approval.
export const leaveTypes=Object.freeze({
 VACATION:'Vacation',CLINIC:'Clinic Day',BEREAVEMENT:'Bereavement',
 JURY_DUTY:'Jury Duty',PERSONAL:'Personal',HOLIDAY:'Holiday',UNPAID:'Unpaid',
 SICK:'Sick Leave',LOA:'Leave of Absence',EMERGENCY:'Emergency',
 COMP_DAY:'Compensatory Day',OTHER:'Other'
});
const dateIsValid=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
export function validateLeaveRequest(data){
 const kind=String(data.kind||''),from=String(data.from||''),to=String(data.to||'');
 if(!Object.hasOwn(leaveTypes,kind))throw Error('Choose a supported time-off type.');
 if(!dateIsValid(from)||!dateIsValid(to)||to<from)throw Error('Choose valid first and last dates.');
 const days=Math.round((Date.parse(to+'T12:00:00Z')-Date.parse(from+'T12:00:00Z'))/86400000)+1;
 if(days<1||days>31)throw Error('Request up to 31 consecutive days at a time.');
 const partial=data.partial===true;
 let startTime='',endTime='';
 if(partial){
  if(from!==to)throw Error('Partial-day requests must use one date.');
  startTime=String(data.startTime||'');endTime=String(data.endTime||'');
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(endTime)||endTime<=startTime)throw Error('Enter valid partial-day start and end times.');
 }
 const note=String(data.note||'').trim().slice(0,500);
 const otherReason=kind==='OTHER'?String(data.otherReason||'').trim().slice(0,80):'';
 if(kind==='OTHER'&&!otherReason)throw Error('Specify the type of Other leave.');
 return {kind,from,to,days,partial,startTime,endTime,note,otherReason};
}
export async function leaveRequestsApi(request,user,db,url,{body,json,fail,manager,canManage,audit,now,notify}){
 const path=url.pathname,method=request.method;
 if(path==='/api/leave-requests'&&method==='GET'){
  const query="SELECT r.*,u.name AS requester_name,u.guard_name AS requester_guard,d.name AS reviewer_name FROM leave_requests r JOIN users u ON u.id=r.user_id LEFT JOIN users d ON d.id=r.decided_by";
  const rows=canManage(user)?await db.prepare(query+' ORDER BY r.created_at DESC LIMIT 300').all():await db.prepare(query+' WHERE r.user_id=? ORDER BY r.created_at DESC LIMIT 100').bind(user.id).all();
  const personal=rows.results.map(r=>({...r,payload:JSON.parse(r.payload)}));
  if(!canManage(user))return json({requests:personal});
  const publicRows=await db.prepare('SELECT r.*,d.name AS reviewer_name FROM public_leave_requests r LEFT JOIN users d ON d.id=r.decided_by ORDER BY r.created_at DESC LIMIT 300').all();
  const combined=[...personal,...publicRows.results.map(r=>({...r,requester_name:r.guard_name,requester_guard:r.guard_name,source:'PUBLIC',payload:JSON.parse(r.payload)}))].sort((a,b)=>b.created_at.localeCompare(a.created_at));
  return json({requests:combined});
 }
 if(path==='/api/leave-requests'&&method==='POST'){
  if(user.role!=='GUARD'||!user.guard_name)fail(403,'Only an active Guard account can submit personal leave requests.');
  let payload;try{payload=validateLeaveRequest(await body(request));}catch(e){fail(400,e.message);}
  const existing=await db.prepare("SELECT payload FROM leave_requests WHERE user_id=? AND status IN ('PENDING','APPROVED')").bind(user.id).all();
  if(existing.results.some(r=>{const old=JSON.parse(r.payload);return payload.from<=old.to&&payload.to>=old.from;}))fail(409,'You already have a pending or approved request overlapping these dates. Review My Requests first.');
  const id=crypto.randomUUID();
  await db.prepare('INSERT INTO leave_requests(id,user_id,kind,payload,created_at) VALUES(?,?,?,?,?)').bind(id,user.id,payload.kind,JSON.stringify(payload),now()).run();
  await audit(db,user,'LEAVE_REQUEST',payload.kind+' '+payload.from+' '+payload.to);
  await notify({id,kind:payload.kind,name:user.name,date:payload.from});
  return json({id,status:'PENDING'},201);
 }
 const match=path.match(/^\/api\/leave-requests\/([^/]+)$/);
 if(match&&method==='PATCH'){
  const r=await db.prepare('SELECT * FROM leave_requests WHERE id=?').bind(match[1]).first();
  if(!r){
   manager(user);
   const pub=await db.prepare('SELECT * FROM public_leave_requests WHERE id=?').bind(match[1]).first();
   if(!pub)fail(404,'Time-off request not found.');
   if(pub.status!=='PENDING')fail(409,'This request has already been decided.');
   const input=await body(request),action=String(input.action||'');
   if(!['APPROVE','DENY'].includes(action))fail(400,'Choose approve or deny.');
   const note=String(input.note||'').trim().slice(0,500),status=action==='APPROVE'?'APPROVED':'DENIED';
   const result=await db.prepare("UPDATE public_leave_requests SET status=?,decision_note=?,decided_by=?,decided_at=? WHERE id=? AND status='PENDING'").bind(status,note,user.id,now(),pub.id).run();
   if(!result.meta.changes)fail(409,'This request was already decided.');
   await audit(db,user,'DECIDE_PUBLIC_LEAVE',pub.id+' '+status);
   return json({ok:true,status,coverageNeedsReview:status==='APPROVED'});
  }
  if(r.status!=='PENDING')fail(409,'This request has already been decided.');
  const input=await body(request),action=String(input.action||'');
  if(action==='CANCEL'&&r.user_id===user.id){
   const result=await db.prepare("UPDATE leave_requests SET status='CANCELLED' WHERE id=? AND status='PENDING'").bind(r.id).run();
   if(!result.meta.changes)fail(409,'Request already updated.');
   await audit(db,user,'CANCEL_LEAVE',r.id);
   return json({ok:true,status:'CANCELLED'});
  }
  manager(user);
  if(!['APPROVE','DENY'].includes(action))fail(400,'Choose approve or deny.');
  const note=String(input.note||'').trim().slice(0,500);
  const status=action==='APPROVE'?'APPROVED':'DENIED';
  const result=await db.prepare("UPDATE leave_requests SET status=?,decision_note=?,decided_by=?,decided_at=? WHERE id=? AND status='PENDING'").bind(status,note,user.id,now(),r.id).run();
  if(!result.meta.changes)fail(409,'This request was already decided.');
  await audit(db,user,'DECIDE_LEAVE',r.id+' '+status);
  return json({ok:true,status,coverageNeedsReview:status==='APPROVED'});
 }
 return null;
}
