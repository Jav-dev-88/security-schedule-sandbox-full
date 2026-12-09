// Shared manager notification feed and optional email delivery.
// Never includes private request notes in the public schedule API.
import {hashPassword} from './auth.js';
const defaults={inAppEnabled:true,emailEnabled:false,recipients:[]};
export const requestKinds={MISSING_HOURS:'Missing hours',FUTURE_SWITCH:'Future shift switch',VACATION:'Vacation request',SWITCH:'Shift switch',VACATION_MOVE:'Vacation move'};
export function parseNotificationSettings(value){
 let obj={};try{obj=JSON.parse(value||'{}');}catch{}
 return {inAppEnabled:obj.inAppEnabled!==false,emailEnabled:obj.emailEnabled===true,recipients:Array.isArray(obj.recipients)?obj.recipients:[]};
}
export function validateNotificationSettings(b){
 const recipients=String(b.recipients||'').split(/[;,]/).map(x=>x.trim().toLowerCase()).filter(Boolean);
 if(recipients.length>20||recipients.some(x=>x.length>254||!/^[-\w.+%]+@[-\w.]+\.[A-Za-z]{2,}$/.test(x)))throw Object.assign(Error('Enter up to 20 valid notification email addresses.'),{status:400});
 return {inAppEnabled:b.inAppEnabled!==false,emailEnabled:b.emailEnabled===true,recipients:[...new Set(recipients)]};
}
async function settings(db){
 const r=await db.prepare('SELECT data FROM notification_settings WHERE id=1').first();
 return r?parseNotificationSettings(r.data):{...defaults};
}
export async function notificationApi(request,user,db,url,env,{body,json,fail,manager,audit,now}){
 const path=url.pathname,method=request.method;
 if(path==='/api/master-account'&&method==='POST'){
  if(user.role!=='ADMIN')fail(403,'Only an Admin can create the separate Master login.');
  const already=await db.prepare('SELECT user_id FROM master_account WHERE id=1').first();
  if(already)fail(409,'The Master Admin login already exists. Use account management to reset its password.');
  const input=await body(request);
  const username=String(input.username||'').trim().toLowerCase();
  const password=String(input.password||'');
  if(!/^[a-z0-9._@+-]{3,100}$/.test(username))fail(400,'Choose a Master username with 3–100 letters, numbers or permitted symbols.');
  const exists=await db.prepare('SELECT id FROM users WHERE username=?').bind(username).first();
  if(exists)fail(409,'That username belongs to an existing account. Pick a different Master username.');
  let credentials;
  try{credentials=await hashPassword(password);}catch(e){fail(400,e.message);}
  const id=crypto.randomUUID();
  // The Master login is an independent ADMIN user with no guard schedule name.
  // Create it and record the master pointer atomically. Existing accounts remain.
  try{
   await db.batch([
    db.prepare("INSERT INTO users(id,username,name,guard_name,role,password_hash,password_salt,must_change,created_at) VALUES(?,?,?,'','ADMIN',?,?,1,?)").bind(id,username,'Master Admin',credentials.hash,credentials.salt,now()),
    db.prepare('INSERT INTO master_account(id,user_id) VALUES(1,?)').bind(id)
   ]);
  }catch(e){fail(409,'The Master Admin login could not be created. Confirm the username is unique and try again.');}
  await audit(db,user,'CREATE_MASTER_ACCOUNT',username);
  return json({ok:true,id,username},201);
 }
 if(path==='/api/notification-settings'&&method==='GET'){
  manager(user);
  const config=await settings(db);
  const master=await db.prepare("SELECT u.id,u.username,u.name,u.disabled FROM master_account m JOIN users u ON u.id=m.user_id WHERE m.id=1 AND u.role='ADMIN'").first();
  return json({settings:user.role==='ADMIN'?config:{inAppEnabled:config.inAppEnabled,emailEnabled:config.emailEnabled,recipients:[]},
   master:master?{id:master.id,username:master.username,name:master.name,disabled:!!master.disabled}:null,
   emailRelayConfigured:!!(env.MAIL_WEBHOOK_URL&&env.MAIL_RELAY_TOKEN)});
 }
 if(path==='/api/notification-settings'&&method==='PATCH'){
  if(user.role!=='ADMIN')fail(403,'Only Admin can change notification delivery settings.');
  const input=await body(request);let config;
  try{config=validateNotificationSettings(input);}catch(e){fail(e.status||400,e.message);}
  await db.prepare('INSERT INTO notification_settings(id,data) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').bind(JSON.stringify(config)).run();
  await audit(db,user,'NOTIFICATION_SETTINGS','Updated request notification preferences');
  return json({settings:config,emailRelayConfigured:!!(env.MAIL_WEBHOOK_URL&&env.MAIL_RELAY_TOKEN)});
 }
 if(path==='/api/notifications'&&method==='GET'){
  manager(user);
  const config=await settings(db);
  const queries=[
   "SELECT r.id,r.kind,r.payload,r.created_at,u.name AS requester_name FROM requests r JOIN users u ON u.id=r.user_id WHERE r.status='PENDING' ORDER BY r.created_at DESC LIMIT 100",
   "SELECT r.id,r.kind,r.payload,r.created_at,u.name AS requester_name FROM guard_submissions r JOIN users u ON u.id=r.user_id WHERE r.status='PENDING' ORDER BY r.created_at DESC LIMIT 100",
   "SELECT r.id,'VACATION_MOVE' AS kind,r.payload,r.created_at,u.name AS requester_name FROM vacation_move_requests r JOIN users u ON u.id=r.user_id WHERE r.status='PENDING' ORDER BY r.created_at DESC LIMIT 100"
  ];
  const results=await Promise.all(queries.map(async query=>(await db.prepare(query).all()).results));
  const items=results.flat().map(r=>{let p={};try{p=JSON.parse(r.payload);}catch{}
   return {id:r.id,kind:r.kind,label:requestKinds[r.kind]||'Request',name:r.requester_name,date:p.workDate||p.from||p.week||'',hours:r.kind==='MISSING_HOURS'?Number(p.hours)||0:null,submitted:r.created_at};})
   .sort((a,b)=>String(b.submitted).localeCompare(String(a.submitted))).slice(0,40);
  return json({count:results.reduce((n,a)=>n+a.length,0),items,enabled:config.inAppEnabled});
 }
 return null;
}
export async function notifyRequestSubmitted(db,env,ctx,{id,kind,name,date,hours}){
 const config=await settings(db);
 if(!config.emailEnabled||!config.recipients.length||!env.MAIL_WEBHOOK_URL||!env.MAIL_RELAY_TOKEN)return;
 const title=requestKinds[kind]||'Security request';
 const details=[title,'Guard: '+String(name||'').slice(0,80),date?'Date / week: '+String(date).slice(0,20):'',Number.isFinite(hours)?'Hours: '+hours:'','Status: Pending manager review','Open Security Schedule to review the request.'].filter(Boolean).join('\n');
 const send=async()=>{
  const endpoint=new URL(env.MAIL_WEBHOOK_URL);if(endpoint.protocol!=='https:')throw Error('HTTPS email relay required');
  const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:env.MAIL_RELAY_TOKEN,requestId:'notification-'+id,to:config.recipients.join(','),subject:'Security Schedule: New '+title,message:details})});
  const result=await response.json();if(!response.ok||result.ok!==true)throw Error('Notification relay declined request');
 };
 const promise=send().catch(e=>{console.error('Request email failed:',e.message);});
 if(ctx?.waitUntil)ctx.waitUntil(promise);else await promise;
}
