import test from 'node:test';import assert from 'node:assert/strict';import worker from '../src/worker.js';import {FakeD1} from './d1.mjs';import {hashPassword,verifyPassword} from '../src/auth.js';import {newWorkspace,guardView,validateWorkspace,applySwitch} from '../src/domain.js';import {addRow,orderedGroups,removeRow,restoreRow,ledger,segmentKey} from '../public/editor-model.js';import {attendanceEvent,generateWeek} from '../public/workspace-model.js';import {payrollSummary} from '../public/payroll.js';
const envFactory=()=>({DB:new FakeD1(),ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'StrongPassword123',ASSETS:{fetch:async()=>new Response('asset')}});
async function call(env,path,{method='GET',data,cookie,origin}={}){const headers={};if(cookie)headers.cookie=cookie;if(origin)headers.origin=origin;if(data)headers['Content-Type']='application/json';const r=await worker.fetch(new Request('https://schedule.test'+path,{method,headers,body:data?JSON.stringify(data):undefined}),env);return {r,status:r.status,data:await r.json(),cookie:r.headers.get('Set-Cookie')?.split(';')[0]};}
async function setup(env){return call(env,'/api/login',{method:'POST',data:{username:'admin',password:env.ADMIN_PASSWORD}});}
const row=(id,guard,p=2,start=420,end=900)=>({id,post:'Post '+id,p,start,end,guards:[guard,'','','','','',''],billable:false});
test('Password hashing and verification',async()=>{const a=await hashPassword('StrongPassword123'),b=await hashPassword('StrongPassword123');assert.notEqual(a.salt,b.salt);assert(await verifyPassword('StrongPassword123',{password_salt:a.salt,password_hash:a.hash}));assert(!await verifyPassword('WrongPassword123',{password_salt:a.salt,password_hash:a.hash}));await assert.rejects(hashPassword('short'));});
test('Setup is one time, login requires auth, cookie security, CSRF, temporary password, guard restrictions',async()=>{const env=envFactory();try{assert.equal((await call(env,'/api/workspace')).status,401);assert.equal((await call(env,'/api/session')).data.firstAdminRequired,true);assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'admin',password:'WrongPassword123'}})).status,401);const s=await setup(env);assert.equal(s.status,201);assert(s.r.headers.get('Set-Cookie').includes('HttpOnly'));assert(s.r.headers.get('Set-Cookie').includes('Secure'));assert.equal((await setup(env)).status,200);assert.equal(env.DB.db.prepare('SELECT COUNT(*) count FROM users').get().count,1);assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'admin',password:'wrong-password'}})).status,401);const login=await call(env,'/api/login',{method:'POST',data:{username:'admin',password:'StrongPassword123'}});assert.equal(login.status,200);const cookie=login.cookie;let {workspace,revision}=(await call(env,'/api/workspace',{cookie})).data;workspace.staff=['Guard A','Guard B'];workspace.master.rows=[row('a','Guard A'),row('b','Guard B')];workspace.weeks[workspace.activeWeek]=structuredClone(workspace.master);assert.equal((await call(env,'/api/workspace',{cookie,method:'PUT',origin:'https://evil.test',data:{workspace,revision}})).status,403);const saved=await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace,revision}});assert.equal(saved.status,200);assert.equal((await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace,revision}})).status,409);assert.equal((await call(env,'/api/backups',{cookie})).data.backups.length,1);const create=await call(env,'/api/users',{cookie,method:'POST',data:{username:'guard-a',name:'Guard A',guardName:'Guard A',role:'GUARD',password:'GuardPassword123'}});assert.equal(create.status,201);const gl=await call(env,'/api/login',{method:'POST',data:{username:'guard-a',password:'GuardPassword123'}});assert.equal((await call(env,'/api/guard',{cookie:gl.cookie})).status,403);const changed=await call(env,'/api/password',{cookie:gl.cookie,method:'POST',data:{currentPassword:'GuardPassword123',password:'NewGuardPassword123'}});assert.equal(changed.status,200);assert.equal((await call(env,'/api/guard',{cookie:gl.cookie})).status,401);assert.equal((await call(env,'/api/workspace',{cookie:changed.cookie})).status,403);assert.equal((await call(env,'/api/users',{cookie:changed.cookie})).status,403);assert.equal((await call(env,'/api/audit',{cookie:changed.cookie})).status,403);const view=(await call(env,'/api/guard',{cookie:changed.cookie})).data;assert.equal(view.weeks[0].shifts.length,1);assert(JSON.stringify(view.weeks[0].schedule).includes('Guard B'));assert(view.weeks[0].shifts.every(s=>s.key&&s.day===0));assert.equal(view.weeks[0].hours.worked,8);assert(!JSON.stringify(view.weeks[0].schedule).includes('billable'));assert(!JSON.stringify(view).includes('master'));const vr=await call(env,'/api/requests',{cookie:changed.cookie,method:'POST',data:{kind:'VACATION',week:workspace.activeWeek,days:[0],note:'Vacation'}});assert.equal(vr.status,201);assert.equal((await call(env,'/api/requests/'+vr.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,200);const after=(await call(env,'/api/workspace',{cookie})).data.workspace;assert.equal(after.weeks[workspace.activeWeek].events[0].type,'Vacation');assert.equal(ledger(after.weeks[workspace.activeWeek]).filter(r=>r.guard==='Guard A').length,0);assert(ledger(after.weeks[workspace.activeWeek]).some(r=>r.role==='open'));assert.equal((await call(env,'/api/users/'+s.data.user.id,{cookie,method:'PATCH',data:{disabled:true}})).status,400);}finally{env.DB.close();}});
test('Manager cannot create or reset Admin accounts',async()=>{const env=envFactory();try{const a=await setup(env);const created=await call(env,'/api/users',{cookie:a.cookie,method:'POST',data:{username:'manager',name:'Manager',role:'MANAGER',password:'ManagerPassword123'}});assert.equal(created.status,201);const ml=await call(env,'/api/login',{method:'POST',data:{username:'manager',password:'ManagerPassword123'}});const changed=await call(env,'/api/password',{cookie:ml.cookie,method:'POST',data:{currentPassword:'ManagerPassword123',password:'NewManagerPassword123'}});assert.equal((await call(env,'/api/users',{cookie:changed.cookie,method:'POST',data:{username:'badadmin',name:'Bad Admin',role:'ADMIN',password:'AdminPassword123'}})).status,403);assert.equal((await call(env,'/api/users/'+a.data.user.id,{cookie:changed.cookie,method:'PATCH',data:{password:'ResetAdminPassword123'}})).status,403);}finally{env.DB.close();}});
test('Master lock, copied weeks, original row order, images and restore, payroll union and Sunday boundary',()=>{let w=newWorkspace();w.master.rows=[row('later','Guard A',2,600,900),row('early','Guard B',2,420,600)];w.staff=['Guard A','Guard B'];w.masterLocked=true;const edited=structuredClone(w);edited.master.rows[0].post='Changed';assert.throws(()=>validateWorkspace(edited,w),/Unlock/);w=generateWeek(w,'2026-10-18',{overwrite:true});w.weeks['2026-10-18']=addRow(w.weeks['2026-10-18'],{post:'New last row',start:480,end:540,day:1,guard:'',status:'blank',billable:false,platoon:2}).state;assert.deepEqual(orderedGroups(w.weeks['2026-10-18']).map(r=>r.post),['Post later','Post early','New last row']);assert.equal(w.master.rows.length,2);const deleted=removeRow(w.weeks['2026-10-18'],'later');const restored=restoreRow(deleted.state,deleted);assert(restored.rows.some(r=>r.id==='later'));const state={version:2,rows:[{...row('sun','Guard A',1,1380,1860),guards:['','','','','','','Guard A']},{...row('overlap','Guard A',1,1380,1500),guards:['','','','','','','Guard A'],billable:true}],plans:{},overrides:{},events:[]};const summary=payrollSummary(state);assert.equal(summary[0].worked,8);assert.equal(summary[0].billable,2);assert.equal(summary[0].overlap,2);assert(summary[0].crossSunday);state.isTest=true;assert.deepEqual(payrollSummary(state),[]);});
test('Partial absence pays only worked hours and coverage is separate',()=>{let s={version:2,rows:[row('shift','Guard A')],plans:{},overrides:{},events:[]};const target=ledger(s)[0];s=attendanceEvent(s,target,{type:'Left early',time:720,cover:'Guard B'});const result=payrollSummary(s);assert.equal(result.find(r=>r.guard==='Guard A').worked,5);assert.equal(result.find(r=>r.guard==='Guard B').worked,3);assert.equal(result.find(r=>r.guard==='Guard A').paidLeave,0);});
test('Switch changes only requested shifts and validation blocks unsafe backups',()=>{const w=newWorkspace();w.master.rows=[row('one','Guard A'),{...row('two','Guard B'),guards:['','Guard B','','','','','']}];w.weeks[w.activeWeek]=structuredClone(w.master);const list=ledger(w.weeks[w.activeWeek]);const result=applySwitch(w,{guard_name:'Guard A'},{guard_name:'Guard B'},{week:w.activeWeek,fromKey:segmentKey(list[0]),toKey:segmentKey(list[1])});assert.equal(result.weeks[w.activeWeek].rows[0].guards[0],'Guard B');assert.equal(result.weeks[w.activeWeek].rows[1].guards[1],'Guard A');assert.equal(w.master.rows[0].guards[0],'Guard A');const invalid=structuredClone(w);invalid.deletedRows=[{row:{id:'a'},image:'<svg><script>alert(1)</script></svg>'}];assert.throws(()=>validateWorkspace(invalid),/image/);const view=guardView(w,'Guard A');assert.equal(view.weeks[0].shifts.length,1);});
test('API switch requires both guards and manager before it updates schedules',async()=>{const env=envFactory();try{const a=await setup(env),cookie=a.cookie;let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Guard A','Guard B'];w.weeks[w.activeWeek].rows=[row('aa','Guard A'),{...row('bb','Guard B'),guards:['','Guard B','','','','','']}];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});const guards=[];for(const name of ['A','B']){const created=await call(env,'/api/users',{cookie,method:'POST',data:{username:'guard'+name.toLowerCase(),name:'Guard '+name,guardName:'Guard '+name,role:'GUARD',password:'TempPassword123'}});const login=await call(env,'/api/login',{method:'POST',data:{username:'guard'+name.toLowerCase(),password:'TempPassword123'}});const changed=await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:'TempPassword123',password:'NewPassword123'}});guards.push({id:created.data.id,cookie:changed.cookie});}const shifts=ledger(w.weeks[w.activeWeek]);const req=await call(env,'/api/requests',{cookie:guards[0].cookie,method:'POST',data:{kind:'SWITCH',week:w.activeWeek,partnerId:guards[1].id,fromKey:segmentKey(shifts[0]),toKey:segmentKey(shifts[1])}});assert.equal(req.status,201);assert.equal((await call(env,'/api/requests/'+req.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,409);assert.equal((await call(env,'/api/requests/'+req.data.id,{cookie:guards[1].cookie,method:'PATCH',data:{action:'APPROVE'}})).status,200);let schedule=(await call(env,'/api/workspace',{cookie})).data.workspace.weeks[w.activeWeek];assert.equal(schedule.rows[0].guards[0],'Guard A');assert.equal((await call(env,'/api/requests/'+req.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,200);schedule=(await call(env,'/api/workspace',{cookie})).data.workspace.weeks[w.activeWeek];assert.equal(schedule.rows[0].guards[0],'Guard B');assert.equal(schedule.rows[1].guards[1],'Guard A');assert.equal((await call(env,'/api/requests/'+req.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,409);}finally{env.DB.close();}});
test('PDF download requires manager login, produces a PDF, and email reports unconfigured relay',async()=>{const env=envFactory();try{const login=await setup(env),w=(await call(env,'/api/workspace',{cookie:login.cookie})).data.workspace;const response=await worker.fetch(new Request('https://schedule.test/api/pdf?week='+w.activeWeek,{headers:{cookie:login.cookie}}),env);assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'application/pdf');assert((await response.text()).startsWith('%PDF-1.4'));assert.equal((await call(env,'/api/pdf?week='+w.activeWeek)).status,401);assert.equal((await call(env,'/api/email',{cookie:login.cookie,method:'POST',data:{week:w.activeWeek,to:'test@example.com'}})).status,503);}finally{env.DB.close();}});

test('Fresh D1 creates its tables automatically and repeat requests preserve saved data',async()=>{const env={DB:new FakeD1(false),ADMIN_USERNAME:'admin',ADMIN_PASSWORD:'StrongPassword123',ASSETS:{fetch:async()=>new Response('asset')}};try{assert.equal((await call(env,'/api/session')).data.firstAdminRequired,true);const admin=await setup(env);assert.equal(admin.status,201);assert.equal((await call(env,'/api/session',{cookie:admin.cookie})).data.user.username,'admin');assert.equal((await call(env,'/api/workspace',{cookie:admin.cookie})).status,200);}finally{env.DB.close();}});

test('First Admin sign-in requires configured password and has no setup-token path',async()=>{const env=envFactory();try{delete env.ADMIN_PASSWORD;assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'admin',password:'SomePassword123'}})).status,503);assert.equal((await call(env,'/api/setup',{method:'POST',data:{username:'admin',password:'SomePassword123'}})).status,410);assert.equal(env.DB.db.prepare('SELECT COUNT(*) count FROM users').get().count,0);env.ADMIN_PASSWORD='StrongPassword123';assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'someoneelse',password:'StrongPassword123'}})).status,401);assert.equal(env.DB.db.prepare('SELECT COUNT(*) count FROM users').get().count,0);assert.equal((await setup(env)).status,201);delete env.ADMIN_PASSWORD;assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'admin',password:'StrongPassword123'}})).status,200);}finally{env.DB.close();}});

test('Quick rows use platoon hours, append separately, save blank posts, and support attendance',async()=>{const {quickAddRow}=await import('../public/editor-model.js');let w=newWorkspace();const original=row('original','Guard A',2,420,900);w.weeks[w.activeWeek].rows.push(original);for(const p of [1,2,3])w.weeks[w.activeWeek]=quickAddRow(w.weeks[w.activeWeek],p).state;const s=w.weeks[w.activeWeek];assert.deepEqual(s.rows.slice(1).map(r=>[r.p,r.start,r.end,r.post]),[[1,1380,1860,''],[2,420,900,''],[3,900,1380,'']]);assert(s.rows.slice(1).every(r=>r.guards.every(n=>!n)));assert.equal(orderedGroups(s).filter(r=>r.p===2).at(-1).quick,true);w.temporaryStaff=['Visiting Guard'];assert.doesNotThrow(()=>validateWorkspace(w));const quick=s.rows.find(r=>r.quick&&r.p===3);quick.guards[0]='Visiting Guard';const target=ledger(s).find(r=>r.source===quick.id);const leave=attendanceEvent(s,target,{type:'Vacation',payment:'PENDING'});w.weeks[w.activeWeek]=leave;assert.doesNotThrow(()=>validateWorkspace(w));assert(ledger(leave).some(r=>r.role==='open'&&r.post===''));assert.throws(()=>validateWorkspace({...w,temporaryStaff:[null]}),/temporary/);});

test('Quick row appears after existing split rows in the same platoon',async()=>{const {quickAddRow,splitCell}=await import('../public/editor-model.js');let s={version:2,rows:[row('base','Guard A')],plans:{},overrides:{},events:[]};s=splitCell(s,ledger(s)[0],{post:'Other post',from:480,to:600,billable:false,needsCover:true}).state;const original=orderedGroups(s).map(r=>[r.post,r.start,r.end]);s=quickAddRow(s,2).state;const shown=orderedGroups(s);assert.deepEqual(shown.slice(0,-1).map(r=>[r.post,r.start,r.end]),original);assert.equal(shown.at(-1).quick,true);});

test('Direct post/time changes preserve guards and row order, recalculate hours, support overnight and reject unsafe changes',async()=>{const {editRowFields,splitCell}=await import('../public/editor-model.js');let s={version:2,rows:[row('edit','Guard A'),{...row('other','Guard B'),guards:['','Guard B','','','','','']}],plans:{},overrides:{},events:[]};let changed=editRowFields(s,'edit',{post:'Lobby updated'}).state;assert.equal(changed.rows[0].guards[0],'Guard A');assert.equal(changed.rows[0].post,'Lobby updated');changed=editRowFields(changed,'edit',{start:480}).state;assert.equal(payrollSummary(changed).find(r=>r.guard==='Guard A').worked,7);assert.deepEqual(changed.rows.map(r=>r.id),['edit','other']);const night={version:2,rows:[{...row('night','Guard A',1,1380,1860),guards:['','','','','','','Guard A']}],plans:{},overrides:{},events:[]};const overnight=editRowFields(night,'night',{end:480}).state;assert.equal(overnight.rows[0].end,1920);assert.equal(payrollSummary(overnight)[0].worked,9);assert(payrollSummary(overnight)[0].crossSunday);assert.throws(()=>editRowFields(s,'edit',{end:420}),/same time/);assert.throws(()=>editRowFields(s,'edit',{start:2000}),/valid military/);const split=splitCell(s,ledger(s)[0],{post:'Other location',from:480,to:600,billable:false,needsCover:true}).state;const before=JSON.stringify(split);assert.throws(()=>editRowFields(split,'edit',{end:1020}),/split or attendance/);assert.equal(JSON.stringify(split),before,'Protected edits do not remove records');const overlap=structuredClone(s);overlap.rows.push({...row('later','Guard A',2,960,1140)});assert.throws(()=>editRowFields(overlap,'edit',{end:1080}),/another shift/);});
test('Temporary names are unique and warnings identify real coverage gaps, missing posts and overlaps',async()=>{const {nextTemporaryGuardName,scheduleWarnings}=await import('../public/editor-model.js');assert.equal(nextTemporaryGuardName([]),'Temp Guard 1');assert.equal(nextTemporaryGuardName(['Temp Guard 1','temp guard 7','Other Guard']),'Temp Guard 8');const s={version:2,rows:[row('one','Guard A'),row('two','Guard A'),{...row('open',''),open:[true,false,false,false,false,false,false]},{...row('empty','Guard B'),post:'',quick:true}],plans:{},overrides:{},events:[]};const warnings=scheduleWarnings(s);for(const type of ['overlap','coverage','post'])assert(warnings.some(w=>w.type===type));s.rows[2].guards[0]='Guard C';assert(!scheduleWarnings(s).some(w=>w.type==='coverage'));});

test('Full-shift attendance replaces the existing cell, preserves the absence and lets coverage update later',async()=>{const {attendanceCoverage}=await import('../public/workspace-model.js');let state={version:2,rows:[row('regular','Guard A')],plans:{},overrides:{},events:[]};const before=structuredClone(state),target=ledger(state)[0];let covered=attendanceEvent(state,target,{type:'Sick',cover:'Guard B',payment:'PAID',paidHours:8});assert.equal(covered.rows.length,1);assert.equal(covered.rows[0].guards[0],'Guard B');assert.equal(covered.events[0].guard,'Guard A');assert.equal(covered.events[0].coverageSource,'regular');assert.equal(covered.events[0].paidHours,8);assert.equal(payrollSummary(covered).find(r=>r.guard==='Guard B').worked,8);assert.deepEqual(state,before);let pending=attendanceEvent(state,target,{type:'Call-out'});assert.equal(pending.rows.length,1);assert.equal(pending.rows[0].open[0],true);const open=ledger(pending)[0];const {assign}=await import('../public/editor-model.js');pending=assign(pending,open,{guard:'Guard B',billable:false,status:'staff'}).state;assert.equal(attendanceCoverage(pending,pending.events[0]),'Guard B');assert.equal(pending.rows.length,1);const busy=structuredClone(state);busy.rows.push(row('elsewhere','Guard B'));assert.throws(()=>attendanceEvent(busy,ledger(busy)[0],{type:'Sick',cover:'Guard B'}),/already has a shift/);});
test('Repair identifies only older full-shift coverage duplicates and keeps log/payroll data',async()=>{const {repairFullShiftCoverage}=await import('../public/workspace-model.js');const old={version:2,rows:[row('regular','Guard A'),{...row('legacy','Guard B'),post:'Post regular',custom:true}],plans:{},overrides:{'regular|0|regular|420|900':{blank:true}},events:[{id:'absence',guard:'Guard A',day:0,post:'Post regular',start:420,end:900,type:'Sick',cover:'Guard B',payment:'PAID',paidHours:8}]};const summary=payrollSummary(old),result=repairFullShiftCoverage(old);assert.equal(result.count,1);assert.equal(result.removedRows[0].guards[0],'Guard B');assert.equal(result.state.rows.length,1);assert.equal(result.state.rows[0].guards[0],'Guard B');assert.equal(result.state.events[0].guard,'Guard A');assert.equal(result.state.events[0].paidHours,8);assert.deepEqual(payrollSummary(result.state).map(r=>[r.guard,r.worked,r.paidLeave]),summary.map(r=>[r.guard,r.worked,r.paidLeave]));assert.equal(repairFullShiftCoverage(result.state).count,0);const changed=structuredClone(old);changed.rows[1].guards[1]='Guard B';assert.equal(repairFullShiftCoverage(changed).count,0,'A row used on another day is not removed');});
test('Temporary passwords are random, usable, and meet account requirements',async()=>{const {generateTemporaryPassword}=await import('../public/passwords.js');const passwords=Array.from({length:100},generateTemporaryPassword);assert.equal(new Set(passwords).size,100);assert(passwords.every(p=>p.length===16&&/[a-z]/.test(p)&&/[A-Z]/.test(p)&&/[2-9]/.test(p)&&/[!@#$%]/.test(p)),'Generated passwords must meet requirements');});

test('Assigning the original cell after deleting legacy sick coverage releases its hidden marker',async()=>{
 const {assign}=await import('../public/editor-model.js');
 const original={...row('regular','Gobardhan'),guards:['Gobardhan','Other Guard','','','','','']};
 const state={version:2,rows:[original,{...row('legacy','Assouman'),post:original.post,custom:true}],plans:{},overrides:{'regular|0|regular|420|900':{blank:true}},events:[{id:'sick',guard:'Gobardhan',day:0,post:original.post,start:420,end:900,type:'Sick',cover:'Assouman',payment:'PAID',paidHours:8}]};
 const deleted=removeRow(state,'legacy').state,before=structuredClone(deleted);
 const target={source:'regular',day:0,role:'regular',start:420,end:900,post:original.post,guard:''};
 assert.equal(ledger(deleted).filter(r=>r.day===0).length,0);
 const updated=assign(deleted,target,{guard:'Assouman',billable:false}).state;
 assert.equal(updated.rows.length,1);
 assert.equal(ledger(updated).find(r=>r.day===0).guard,'Assouman');
 assert.equal(updated.rows[0].guards[1],'Other Guard');
 assert.deepEqual(updated.events,deleted.events);
 assert.deepEqual(deleted,before);
 assert.equal(payrollSummary(updated).find(r=>r.guard==='Assouman').worked,8);
 assert.equal(payrollSummary(updated).find(r=>r.guard==='Gobardhan').paidLeave,8);
 const reopened=assign(deleted,target,{guard:'',billable:false,status:'open'}).state;
 assert.equal(ledger(reopened).find(r=>r.day===0).role,'open');
 const complex=structuredClone(deleted);complex.overrides['regular|0|regular|420|900']={blank:true,end:600};
 assert.deepEqual(assign(complex,target,{guard:'Assouman',billable:false}).state.overrides,complex.overrides);
});

test('Coverage color and payroll notes compare actual assignments with Master and retain attendance reasons',async()=>{
 const {assignmentClassifier}=await import('../public/assignment-status.js');
 const master={rows:[row('regular','Gobardhan')],plans:{},overrides:{},events:[]};
 const weekly=structuredClone(master);weekly.rows[0].guards[0]='Assouman';
 const classify=assignmentClassifier(master,weekly),cover=classify(ledger(weekly)[0]);
 assert.equal(cover.isCoverage,true);assert.match(cover.note,/Covering Gobardhan/);assert(!cover.note.includes('Regular scheduled shift'));
 assert.equal(assignmentClassifier(master,master)(ledger(master)[0]).isCoverage,false);
 weekly.events=[{guard:'Gobardhan',day:0,post:'Post regular',start:420,end:900,type:'Sick',cover:'Assouman',coverageSource:'regular'}];
 assert.match(assignmentClassifier(master,weekly)(ledger(weekly)[0]).note,/Sick/);
 const partial={...ledger(master)[0],start:600,end:720};assert.equal(assignmentClassifier(master,weekly)(partial).isCoverage,false);
 const added={...cover,source:'extra',post:'New post'};assert.match(assignmentClassifier(master,weekly)(added).note,/not assigned here in Master/);
 assert.equal(assignmentClassifier(null,master)(ledger(master)[0]).isCoverage,false);
 const {schedulePdf}=await import('../src/pdf.js');assert.match(new TextDecoder().decode(schedulePdf(weekly,'2026-10-18',master)),/0.93 0.89 1 rg/);
 assert.deepEqual(master.rows[0].guards,['Gobardhan','','','','','','']);
});

test('Renaming a regular post keeps Master guards regular while only the replacement is coverage',async()=>{
 const {assignmentClassifier}=await import('../public/assignment-status.js');
 const master={rows:[{...row('rover','Gobardhan'),guards:['Gobardhan','Koudjoji','Koudjoji','','','',''],post:'Building Rover (P1)'}],plans:{},overrides:{},events:[]};
 const weekly=structuredClone(master);weekly.rows[0].post='Overnight Rover';weekly.rows[0].guards[0]='Assouman';
 const classify=assignmentClassifier(master,weekly),shifts=ledger(weekly).map(classify);
 assert.equal(shifts[0].isCoverage,true);assert.match(shifts[0].note,/Gobardhan/);
 assert.equal(shifts[1].isCoverage,false);assert.equal(shifts[2].isCoverage,false);
 const empty={rows:[],plans:{},overrides:{}};assert.equal(assignmentClassifier(empty,weekly)(shifts[1]).isCoverage,false);
});

test('Paid holiday off retains the guard, credits pay once, excludes work/billing and can return to work',async()=>{
 const {assignmentClassifier}=await import('../public/assignment-status.js');
 const state={rows:[{...row('holiday','Guard A'),billable:true}],plans:{},overrides:{},events:[]};
 const target=ledger(state)[0],off=attendanceEvent(state,target,{type:'Paid holiday — off',paidHours:8});
 assert.equal(off.rows.length,1);assert.equal(off.rows[0].guards[0],'Guard A');
 const displayed=ledger(off)[0];assert.equal(displayed.paidHoliday,true);assert.equal(displayed.billable,false);
 assert.equal(assignmentClassifier(state,off)(displayed).isCoverage,false);
 const summary=payrollSummary(off)[0];assert.equal(summary.worked,0);assert.equal(summary.billable,0);assert.equal(summary.paidLeave,8);assert.equal(summary.payable,8);
 const repeated=attendanceEvent(off,displayed,{type:'Paid holiday — off',paidHours:6});assert.equal(repeated.events.length,1);assert.equal(payrollSummary(repeated)[0].payable,6);
 const restored=attendanceEvent(off,displayed,{type:'Return to work (remove holiday off)'});assert.equal(restored.events.length,0);assert.equal(payrollSummary(restored)[0].worked,8);
 assert.equal(state.events.length,0);assert.throws(()=>attendanceEvent(state,target,{type:'Paid holiday — off',paidHours:9}),/paid holiday hours/);
 const {schedulePdf}=await import('../src/pdf.js');assert.match(new TextDecoder().decode(schedulePdf(off,'2026-10-18',state)),/0.85 0.95 0.87 rg/);
});

test('Removing an incorrect attendance entry preserves shifts and other records, removes its pay credit and excludes self coverage',async()=>{
 const {removeAttendanceRecord,attendanceCoverage}=await import('../public/workspace-model.js');
 const state={rows:[row('original','Gobardhan')],plans:{},overrides:{},events:[{id:'wrong',guard:'Gobardhan',day:0,source:'original',coverageSource:'original',post:'Post original',start:420,end:900,type:'Sick',payment:'PAID',paidHours:8},{id:'keep',guard:'Other Guard',day:1,start:420,end:900,type:'Sick',cover:'Assouman',payment:'UNPAID'}]};
 assert.equal(attendanceCoverage(state,state.events[0]),'');
 const next=removeAttendanceRecord(state,'wrong');assert.deepEqual(next.rows,state.rows);assert.deepEqual(next.plans,state.plans);assert.deepEqual(next.overrides,state.overrides);assert.deepEqual(next.events,[state.events[1]]);assert.equal(state.events.length,2);assert.equal(payrollSummary(next).find(r=>r.guard==='Gobardhan').paidLeave,0);
 assert.throws(()=>removeAttendanceRecord(next,'wrong'),/no longer/);
});

test('Hours-only adjustments add/subtract payable credit, edit without duplication, preserve shifts and validate persisted data',async()=>{
 const {saveAdjustment,removeAdjustment}=await import('../public/pay-adjustments.js');
 const state={rows:[row('normal','Guard A')],plans:{},overrides:{},events:[]};
 let next=saveAdjustment(state,{guard:'Guard A',day:0,type:'Missing worked hours',hours:2,note:'Prior payroll missed 2 hours'});
 next=saveAdjustment(next,{guard:'Guard A',day:0,type:'Sick pay',hours:8,note:'Approved sick credit'});
 next=saveAdjustment(next,{guard:'Guard A',day:0,type:'Other paid hours',hours:-1,note:'Correct overpayment'});
 const summary=payrollSummary(next)[0];assert.equal(summary.worked,8);assert.equal(summary.billable,0);assert.equal(summary.adjustmentHours,9);assert.equal(summary.payable,17);assert.deepEqual(next.rows,state.rows);
 const id=next.adjustments[0].id;next=saveAdjustment(next,{guard:'Guard A',day:0,type:'Missing worked hours',hours:3,note:'Corrected missing hours'},id);assert.equal(next.adjustments.length,3);assert.equal(payrollSummary(next)[0].payable,18);
 next=removeAdjustment(next,id);assert.equal(payrollSummary(next)[0].payable,15);
 assert.throws(()=>saveAdjustment(state,{guard:'Guard A',day:0,type:'Sick pay',hours:0,note:'Reason'}));assert.throws(()=>saveAdjustment(state,{guard:'Guard A',day:0,type:'Sick pay',hours:8,note:''}));
 const w=newWorkspace();w.weeks[w.activeWeek]=next;validateWorkspace(w);const bad=structuredClone(w);bad.weeks[bad.activeWeek].adjustments[0].hours=Infinity;assert.throws(()=>validateWorkspace(bad),/hours/);
 w.master.adjustments=next.adjustments;assert.deepEqual(generateWeek(w,'2026-11-01').weeks['2026-11-01'].adjustments,[]);
 next.isTest=true;assert.deepEqual(payrollSummary(next),[]);
});

test('Full-shift sick records allow self-service post/time edits while preserving absence history and linking current coverage',async()=>{
 const {editRowFields}=await import('../public/editor-model.js');const {attendanceCoverage}=await import('../public/workspace-model.js');
 const state={rows:[row('original','Guard A')],plans:{},overrides:{},events:[]};
 const covered=attendanceEvent(state,ledger(state)[0],{type:'Sick',cover:'Guard B',payment:'PAID',paidHours:8,note:'Original absence'});
 const edited=editRowFields(covered,'original',{post:'Renamed post',start:480,end:960}).state;
 assert.equal(edited.rows[0].guards[0],'Guard B');assert.equal(edited.events[0].guard,'Guard A');assert.equal(edited.events[0].post,'Post original');assert.equal(edited.events[0].start,420);assert.equal(edited.events[0].paidHours,8);assert.equal(edited.events[0].coverageStart,480);assert.equal(attendanceCoverage(edited,edited.events[0]),'Guard B');assert.equal(payrollSummary(edited).find(r=>r.guard==='Guard B').worked,8);assert.equal(covered.rows[0].post,'Post original');
});

test('Generated split removal returns guards to original shifts and incoming split rows can be deleted and restored',async()=>{
 const {splitCell,removeGeneratedSplit,assign}=await import('../public/editor-model.js');
 const state={rows:[row('owner','Guard A'),{...row('destination',''),post:'New post',start:480,end:600}],plans:{},overrides:{},events:[]};
 const split=splitCell(state,ledger(state)[0],{post:'New post',from:480,to:600,billable:true,needsCover:true}).state;
 const transferred=ledger(split).filter(r=>r.role==='transfer');assert.equal(transferred.length,1);
 const removed=removeGeneratedSplit(split,transferred);assert.equal(Object.keys(removed.state.plans).length,0);assert.equal(ledger(removed.state).find(r=>r.guard==='Guard A').end,900);assert.equal(ledger(split).filter(r=>r.role==='transfer').length,1);assert.equal(payrollSummary(removed.state)[0].worked,8);
 const deleted=removeRow(split,'destination');assert.equal(deleted.state.rows.length,1);assert.equal(Object.keys(deleted.state.plans).length,0);assert.equal(ledger(deleted.state).find(r=>r.guard==='Guard A').post,'Post owner');const restored=restoreRow(deleted.state,deleted);assert.equal(ledger(restored).filter(r=>r.role==='transfer').length,1);
});

test('Vacation ranges open both linked shifts, preserve Master, avoid duplicate logs and apply to future weeks',async()=>{
 const {addVacation}=await import('../public/workspace-model.js');
 const w=newWorkspace();w.master.rows=[row('first','Rasheed',2,510,900),row('second','Rasheed',3,900,990),row('other','Other Guard')];w.weeks={'2026-10-18':structuredClone(w.master)};w.activeWeek='2026-10-18';
 const next=addVacation(w,{guard:'Rasheed',from:'2026-10-12',to:'2026-10-20',payment:'PAID',note:'Approved vacation'});
 const week=next.weeks['2026-10-18'];assert.equal(week.events.filter(e=>e.guard==='Rasheed').length,2);assert.equal(ledger(week).filter(r=>r.guard==='Rasheed').length,0);assert.equal(ledger(week).filter(r=>r.source==='first'||r.source==='second').every(r=>r.role==='open'),true);assert.equal(payrollSummary(week).find(r=>r.guard==='Rasheed').paidLeave,8);assert.deepEqual(next.master,w.master);assert.equal(w.vacations,undefined);
 const future=generateWeek(next,'2026-10-25');assert.equal(ledger(future.weeks['2026-10-25']).filter(r=>r.guard==='Rasheed').length,0);assert.equal(future.weeks['2026-10-25'].events.length,2);
 assert.throws(()=>addVacation(next,{guard:'Rasheed',from:'2026-10-13',to:'2026-10-14',payment:'PAID',note:''}),/already has vacation/);validateWorkspace(next);
 const single=attendanceEvent(w.weeks['2026-10-18'],ledger(w.weeks['2026-10-18']).find(r=>r.guard==='Rasheed'),{type:'Vacation',payment:'PENDING'});assert.equal(ledger(single).filter(r=>r.guard==='Rasheed').length,0);assert.equal(single.events.length,2);
});

test('Call-out records absence and coverage without payment review or leave credit',()=>{
 const state={rows:[row('shift','Guard A')],plans:{},overrides:{},events:[]};
 const next=attendanceEvent(state,ledger(state)[0],{type:'Call-out',cover:'Guard B',payment:'PAID',paidHours:8});
 assert.equal(next.events[0].type,'Call-out');assert.equal(next.events[0].payment,'UNPAID');assert.equal(next.events[0].paidHours,0);assert.equal(next.rows[0].guards[0],'Guard B');assert.equal(payrollSummary(next).find(r=>r.guard==='Guard A').paidLeave,0);
});

test('Moving a same-platoon guard to a full blank shift opens the original and explains subsequent coverage without double hours',async()=>{
 const {assign}=await import('../public/editor-model.js');const {assignmentClassifier}=await import('../public/assignment-status.js');
 const state={rows:[{...row('rover','Assouman'),post:'Rover/Relief'},{...row('dock',''),post:'Loading Dock',open:[true,false,false,false,false,false,false]}],plans:{},overrides:{},events:[]};
 const moved=assign(state,ledger(state).find(r=>r.source==='dock'),{guard:'Assouman',billable:true}).state;
 assert.equal(moved.rows[0].guards[0],'');assert.equal(moved.rows[0].open[0],true);assert.equal(moved.rows[1].guards[0],'Assouman');assert.equal(Object.keys(moved.plans).length,0);assert.equal(moved.rows.length,2);assert.equal(payrollSummary(moved).find(r=>r.guard==='Assouman').worked,8);
 assert.match(ledger(moved).find(r=>r.source==='rover').note,/Assouman moved to cover Loading Dock/);
 const covered=assign(moved,ledger(moved).find(r=>r.source==='rover'),{guard:'Lodvil',billable:false}).state;const classify=assignmentClassifier(state,covered);const replacement=ledger(covered).map(classify).find(r=>r.source==='rover');assert.equal(replacement.isCoverage,true);assert.match(replacement.note,/Lodvil covering Assouman.*moved to Loading Dock/);assert.equal(payrollSummary(covered).find(r=>r.guard==='Lodvil').worked,8);assert.equal(state.rows[0].guards[0],'Assouman');
});

test('Payroll transfers count hours once even without a destination schedule and preserve shifts when a destination is generated',async()=>{
 const {addPayrollTransfer,payrollForWeek,removePayrollTransfer}=await import('../public/payroll-transfers.js');
 const w=newWorkspace();w.master.rows=[row('night','Assouman',1,1380,1860)];w.weeks={'2026-10-04':structuredClone(w.master)};w.activeWeek='2026-10-04';
 const original=structuredClone(w),shift=ledger(w.weeks[w.activeWeek])[0];const next=addPayrollTransfer(w,w.activeWeek,shift,'2026-09-27','Continued from Sunday');validateWorkspace(next);
 assert.deepEqual(next.weeks,original.weeks);assert.equal(payrollForWeek(next,'2026-10-04').find(r=>r.guard==='Assouman').worked,0);assert.equal(payrollForWeek(next,'2026-09-27').find(r=>r.guard==='Assouman').worked,8);assert.equal(next.weeks['2026-09-27'],undefined);
 assert.throws(()=>addPayrollTransfer(next,next.activeWeek,shift,'2026-09-27','Again'),/already has/);assert.throws(()=>addPayrollTransfer(w,w.activeWeek,shift,'2026-09-28','Bad date'),/Sunday/);
 const generated=generateWeek(next,'2026-09-27');const expected=payrollSummary(generated.weeks['2026-09-27']).reduce((n,r)=>n+r.worked,0);assert.equal(payrollForWeek(generated,'2026-09-27').reduce((n,r)=>n+r.worked,0),expected+8,'Transfer is added once alongside distinct shifts generated in the destination schedule');
 const removed=removePayrollTransfer(next,next.payrollTransfers[0].id);assert.equal(payrollForWeek(removed,'2026-10-04')[0].worked,8);assert.equal(payrollForWeek(removed,'2026-09-27').length,0);assert.deepEqual(w,original);
 const changed=structuredClone(next);changed.weeks['2026-10-04'].rows[0].guards[0]='Other Guard';assert.throws(()=>validateWorkspace(changed),/Remove the payroll transfer/);
});

test('Removing and restoring guards keeps saved payroll history and opens their shifts only in newly created weeks',async()=>{
 const {activeGuardNames,removeGuard,restoreGuard}=await import('../public/staff-model.js');
 const w=newWorkspace();w.staff=['Guard A','Guard B'];w.temporaryStaff=['Temp Guard 1'];w.master.rows=[row('first','Guard A'),row('temp','Temp Guard 1')];w.weeks[w.activeWeek]=structuredClone(w.master);const before=structuredClone(w),hours=payrollSummary(w.weeks[w.activeWeek]);
 const next=removeGuard(w,'Guard A');assert(!activeGuardNames(next).includes('Guard A'));assert(activeGuardNames(next).includes('Guard B'));assert.deepEqual(next.weeks,w.weeks);assert.deepEqual(payrollSummary(next.weeks[next.activeWeek]),hours);assert.deepEqual(next.master,w.master);validateWorkspace(next);
 const future=generateWeek(next,'2026-11-01');assert.equal(future.weeks['2026-11-01'].rows[0].guards[0],'');assert.equal(future.weeks['2026-11-01'].rows[0].open[0],true);assert.equal(next.master.rows[0].guards[0],'Guard A');
 assert(activeGuardNames(restoreGuard(next,'Guard A')).includes('Guard A'));assert(!activeGuardNames(removeGuard(next,'Temp Guard 1')).includes('Temp Guard 1'));assert.deepEqual(w,before);
});

test('Sunday continuation suggests a confirmed transfer, remembers No, skips duplicates and requires evidence from prior week',async()=>{
 const {sundayContinuationCandidates,answerSundayContinuation,payrollForWeek}=await import('../public/payroll-transfers.js');
 const w=newWorkspace();const early={...row('sunday','Assouman',3,900,1380),guards:['','','','','','','Assouman']};w.weeks={'2026-09-27':{rows:[early],plans:{},overrides:{},events:[]},'2026-10-04':{rows:[row('monday','Assouman',1,1380,1860)],plans:{},overrides:{},events:[]}};w.activeWeek='2026-10-04';
 const candidates=sundayContinuationCandidates(w,w.activeWeek);assert.equal(candidates.length,1);assert.equal(w.payrollTransfers,undefined);assert.equal(candidates[0].toWeek,'2026-09-27');assert.equal(payrollForWeek(w,'2026-09-27')[0].worked,16);assert.equal(payrollForWeek(w,'2026-10-04')[0].worked,0);
 const yes=answerSundayContinuation(w,w.activeWeek,candidates[0].id,true);assert.equal(payrollForWeek(yes,'2026-09-27')[0].worked,16);assert.equal(payrollForWeek(yes,'2026-10-04')[0].worked,0);assert.equal(sundayContinuationCandidates(yes,w.activeWeek).length,0);validateWorkspace(yes);
 const no=answerSundayContinuation(w,w.activeWeek,candidates[0].id,false);assert.equal(sundayContinuationCandidates(no,w.activeWeek).length,0);assert.equal(payrollForWeek(no,'2026-10-04')[0].worked,8);assert.equal(payrollForWeek(no,'2026-09-27')[0].worked,8);validateWorkspace(no);
 const missing=structuredClone(w);delete missing.weeks['2026-09-27'];assert.equal(sundayContinuationCandidates(missing,w.activeWeek).length,0);
 const noSundayAfternoon=structuredClone(w);noSundayAfternoon.weeks['2026-09-27'].rows=[];
 assert.equal(sundayContinuationCandidates(noSundayAfternoon,w.activeWeek).length,1,'No Sunday afternoon assignment is needed');
 assert.equal(payrollForWeek(noSundayAfternoon,'2026-09-27').find(r=>r.guard==='Assouman'&&r.day===6).worked,8);
 assert.equal(payrollForWeek(noSundayAfternoon,'2026-10-04').find(r=>r.guard==='Assouman')?.worked||0,0);
 const separatePlatoon=structuredClone(w);separatePlatoon.weeks['2026-10-04'].rows[0].p=2;
 assert.equal(sundayContinuationCandidates(separatePlatoon,w.activeWeek).length,0,'Not all Monday night shifts belong to Sunday');
 assert.equal(payrollForWeek(separatePlatoon,'2026-10-04').find(r=>r.guard==='Assouman').worked,8);
 const duplicate=structuredClone(w);duplicate.weeks['2026-09-27'].rows.push({...row('overnight','Assouman',1,1380,1860),post:'Post monday',guards:['','','','','','','Assouman']});
 assert.equal(sundayContinuationCandidates(duplicate,w.activeWeek).length,1);
 assert.equal(sundayContinuationCandidates(duplicate,w.activeWeek)[0].alreadyInSunday,true);
 assert.equal(sundayContinuationCandidates(duplicate,w.activeWeek)[0].needsReview,false);
 assert.equal(payrollForWeek(duplicate,'2026-09-27').find(r=>r.guard==='Assouman'&&r.day===6).worked,16,'Sunday afternoon (8h) plus the one recorded overnight (8h), with no duplicate overnight credit');
 assert.equal(payrollForWeek(duplicate,'2026-10-04').find(r=>r.guard==='Assouman')?.worked||0,0);
 const conflict=structuredClone(duplicate);conflict.weeks['2026-09-27'].rows.at(-1).post='Different overnight post';
 assert.equal(sundayContinuationCandidates(conflict,w.activeWeek)[0].needsReview,true);
 assert.equal(sundayContinuationCandidates(conflict,w.activeWeek)[0].alreadyInSunday,false);
 assert.equal(payrollForWeek(conflict,'2026-10-04').find(r=>r.guard==='Assouman').worked,8,'Uncertain assignment must remain until reviewed');
 assert.equal(payrollForWeek(conflict,'2026-09-27').find(r=>r.guard==='Assouman'&&r.day===6).worked,16,'Keep the two actual Sunday rows, without attributing another next-week overnight');
 const multiple=structuredClone(duplicate);
 multiple.weeks['2026-09-27'].rows.push({...multiple.weeks['2026-09-27'].rows.at(-1),id:'another-overnight'});
 assert.equal(sundayContinuationCandidates(multiple,w.activeWeek)[0].needsReview,true);
 const other=structuredClone(w);other.weeks['2026-09-27'].rows[0].guards[6]='Other Guard';
 assert.equal(sundayContinuationCandidates(other,w.activeWeek).length,1,'Prior Sunday guard must not control the overnight guard’s payroll week');
 const otherPrev=payrollForWeek(other,'2026-09-27');
 assert.equal(otherPrev.find(r=>r.guard==='Other Guard'&&r.day===6).worked,8);
 assert.equal(otherPrev.find(r=>r.guard==='Assouman'&&r.day===6).worked,8);
 assert.equal(payrollForWeek(other,'2026-10-04').find(r=>r.guard==='Assouman')?.worked||0,0);
 const otherNo=answerSundayContinuation(other,w.activeWeek,sundayContinuationCandidates(other,w.activeWeek)[0].id,false);
 assert.equal(payrollForWeek(otherNo,'2026-10-04').find(r=>r.guard==='Assouman')?.worked,8);
});

test('08:30–16:30 linked shift updates both parts, supports separate cover and handles early/late boundaries',async()=>{
 const {assign,linkedRows}=await import('../public/editor-model.js');
 const state={rows:[{...row('lobby','Rasheed',2,510,900),post:'Lobby'},{...row('dock','Rasheed',3,900,990),post:'Loading Dock'}],plans:{},overrides:{},events:[]};
 assert.equal(linkedRows(state,ledger(state)[0]).length,2);assert.equal(payrollSummary(state)[0].worked,8);
 let next=assign(state,ledger(state)[0],{guard:'Carson',status:'staff',billable:false}).state;assert.deepEqual(next.rows.map(r=>r.guards[0]),['Carson','Carson']);assert.equal(payrollSummary(next)[0].worked,8);
 next=assign(state,ledger(state)[0],{guard:'',status:'open',billable:false}).state;assert(next.rows.every(r=>r.open[0]));assert.equal(ledger(next).length,2);
 next=assign(next,ledger(next)[0],{guard:'Guard B',status:'staff',billable:false,linked:false}).state;next=assign(next,ledger(next).find(r=>r.source==='dock'),{guard:'Guard C',status:'staff',billable:false,linked:false}).state;assert.deepEqual(next.rows.map(r=>r.guards[0]),['Guard B','Guard C']);
 const sick=attendanceEvent(state,ledger(state)[0],{type:'Sick',cover:'Guard B',payment:'PAID',paidHours:8});assert.equal(sick.events.length,2);assert.deepEqual(sick.rows.map(r=>r.guards[0]),['Guard B','Guard B']);assert.equal(payrollSummary(sick).find(r=>r.guard==='Rasheed').paidLeave,8);assert.equal(payrollSummary(sick).find(r=>r.guard==='Guard B').worked,8);
 const out=attendanceEvent(state,ledger(state)[0],{type:'Call-out'});assert(out.rows.every(r=>r.open[0]));assert.equal(out.events.length,2);
 for(const [type,time,expected]of [['Left early',840,5.5],['Left early',960,7.5],['Came late',570,7],['Came late',930,1]]){const updated=attendanceEvent(state,ledger(state)[0],{type,time});assert.equal(payrollSummary(updated).find(r=>r.guard==='Rasheed').worked,expected,type+' '+time);assert.equal(payrollSummary(updated).find(r=>r.guard==='Rasheed').paidLeave,0);}
 const destination={...row('other','',2,510,900),post:'Another post',open:[true,false,false,false,false,false,false]};const moving={...structuredClone(state),rows:[...structuredClone(state.rows),destination]};const moved=assign(moving,ledger(moving).find(r=>r.source==='other'),{guard:'Rasheed',billable:false}).state;assert(moved.rows.filter(r=>r.id!=='other').every(r=>r.open[0]));assert.equal(moved.rows.find(r=>r.id==='other').guards[0],'Rasheed');assert.match(ledger(moved).find(r=>r.source==='dock').note,/moved/);
});

test('Linked payroll transfer moves and removes both parts together without changing schedule rows',async()=>{
 const {addPayrollTransfer,payrollForWeek,removePayrollTransfer}=await import('../public/payroll-transfers.js');
 const w=newWorkspace();w.weeks={'2026-10-18':{rows:[row('lobby','Rasheed',2,510,900),row('dock','Rasheed',3,900,990)],plans:{},overrides:{},events:[]}};w.activeWeek='2026-10-18';const before=structuredClone(w.weeks);
 const next=addPayrollTransfer(w,w.activeWeek,ledger(w.weeks[w.activeWeek])[0],'2026-10-11','Linked shift payroll correction');assert.equal(next.payrollTransfers.length,2);assert.equal(next.payrollTransfers[0].groupId,next.payrollTransfers[1].groupId);assert.equal(payrollForWeek(next,'2026-10-18')[0].worked,0);assert.equal(payrollForWeek(next,'2026-10-11')[0].worked,8);assert.deepEqual(next.weeks,before);validateWorkspace(next);
 const restored=removePayrollTransfer(next,next.payrollTransfers[0].id);assert.equal(restored.payrollTransfers.length,0);assert.equal(payrollForWeek(restored,'2026-10-18')[0].worked,8);
});

test('Vacation day selection updates only chosen days and all linked parts on each selected day',async()=>{
 const {vacationOnDays}=await import('../public/workspace-model.js');const a={...row('first','Rasheed',2,510,900),guards:['Rasheed','Rasheed','Rasheed','','','','']},b={...row('second','Rasheed',3,900,990),guards:['Rasheed','Rasheed','Rasheed','','','','']};const state={rows:[a,b],plans:{},overrides:{},events:[]};
 const next=vacationOnDays(state,'Rasheed',[0,2],{payment:'PAID',paidHours:8});assert(next.rows.every(r=>r.guards[0]===''&&r.guards[2]===''));assert(next.rows.every(r=>r.guards[1]==='Rasheed'));assert.equal(next.events.length,4);assert.equal(payrollSummary(next).filter(r=>r.guard==='Rasheed').reduce((n,r)=>n+r.paidLeave,0),16);assert.equal(state.events.length,0);assert.throws(()=>vacationOnDays(state,'Rasheed',[],{}),/Choose/);
});

test('Open hours count coverage gaps, exclude ordinary blanks and decrease when gaps are filled',async()=>{
 const {openHoursSummary}=await import('../public/schedule-summary.js');const {splitCell,assign}=await import('../public/editor-model.js');
 const state={rows:[row('staffed','Guard A'),row('blank',''),{...row('open',''),open:[true,false,false,false,false,false,false]}],plans:{},overrides:{},events:[]};
 assert.equal(openHoursSummary(state).total,8);assert.equal(openHoursSummary(state,1).total,0);
 const split=splitCell(state,ledger(state)[0],{post:'Other post',from:600,to:720,billable:false,needsCover:true}).state;assert.equal(openHoursSummary(split).total,10);assert.equal(openHoursSummary(split).byPlatoon[2],10);
 const filled=assign(split,ledger(split).find(r=>r.source==='staffed'&&!r.guard),{guard:'Guard B',billable:false,linked:false}).state;assert.equal(openHoursSummary(filled).total,8);
});

test('Weekly OT is worked hours above 40 per guard, excludes leave/adjustments and follows payroll transfers',async()=>{
 const {withWeeklyOvertime}=await import('../public/payroll.js');const {payrollForWeek,addPayrollTransfer}=await import('../public/payroll-transfers.js');
 const shifts={...row('normal','Guard A'),guards:['Guard A','Guard A','Guard A','Guard A','Guard A','Guard A','']};
 const state={rows:[shifts],plans:{},overrides:{},events:[{guard:'Guard A',day:6,start:420,end:900,payment:'PAID',paidHours:8}],adjustments:[{id:'extra',guard:'Guard A',day:6,type:'Other paid hours',hours:8,note:'Approved credit'}]};
 const summary=withWeeklyOvertime(payrollSummary(state));assert.equal(summary.reduce((n,r)=>n+r.worked,0),48);assert.equal(summary.reduce((n,r)=>n+r.overtime,0),8);assert.equal(summary.find(r=>r.day===5).overtime,8);assert.equal(summary.find(r=>r.day===6).overtime,0);
 const w=newWorkspace();w.weeks={'2026-10-18':state};w.activeWeek='2026-10-18';const shifted=addPayrollTransfer(w,w.activeWeek,ledger(state).find(r=>r.day===5),'2026-10-11','Count in earlier payroll');assert.equal(payrollForWeek(shifted,'2026-10-18').reduce((n,r)=>n+r.worked,0),40);assert.equal(payrollForWeek(shifted,'2026-10-18').reduce((n,r)=>n+r.overtime,0),0);
});

test('Editing vacation dates restores removed uncovered days and updates saved range',async()=>{
 const {addVacation,editVacation}=await import('../public/workspace-model.js');const w=newWorkspace();w.weeks={'2026-11-01':{rows:[{...row('vac','Samuel'),guards:['Samuel','Samuel','','','','','']}],plans:{},overrides:{},events:[]}};w.activeWeek='2026-11-01';const added=addVacation(w,{guard:'Samuel',from:'2026-10-26',to:'2026-11-09',payment:'PAID',note:''});const id=added.vacations[0].id;const edited=editVacation(added,id,{from:'2026-10-26',to:'2026-10-26',payment:'PAID',note:'Corrected'});assert.equal(edited.weeks[w.activeWeek].rows[0].guards[1],'Samuel');assert.equal(edited.weeks[w.activeWeek].events.length,1);assert.equal(added.weeks[w.activeWeek].events.length,2);assert.equal(edited.vacations[0].to,'2026-10-26');
});

test('Phone codes are restricted to managers, bound to unique numbers, hashed, non-expiring and single-use',async()=>{
 const env=envFactory();try{const admin=await setup(env),cookie=admin.cookie;let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Assouman','Lamont'];w.weeks[w.activeWeek].rows=[row('a','Assouman'),{...row('l','Lamont'),guards:['','Lamont','','','','','']}];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});
 const make=async(name)=>call(env,'/api/users',{cookie,method:'POST',data:{username:name.toLowerCase(),name,guardName:name,role:'GUARD',password:'TemporaryPassword123'}});const a=await make('Assouman'),l=await make('Lamont');const endpoint='/api/users/'+a.data.id+'/access';assert.equal((await call(env,endpoint,{method:'POST',data:{phone:'2025550146',generate:true}})).status,401);
 const generated=await call(env,endpoint,{cookie,method:'POST',data:{phone:'(202) 555-0146',guardName:'Assouman',generate:true}});assert.equal(generated.status,200);assert.equal(generated.data.code.length,16);assert(!env.DB.db.prepare('SELECT code_hash FROM phone_access').get().code_hash.includes(generated.data.code));assert.equal((await call(env,'/api/users/'+l.data.id+'/access',{cookie,method:'POST',data:{phone:'2025550146',generate:true}})).status,409);
 const wrong=await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:'0000000000000000'}});assert.equal(wrong.status,401);
 const login=await call(env,'/api/phone-login',{method:'POST',data:{phone:'+12025550146',code:generated.data.code}});assert.equal(login.status,200);assert.equal(login.data.user.mustChange,false);const view=await call(env,'/api/guard',{cookie:login.cookie});assert.equal(view.status,200);assert.equal(view.data.weeks[0].hours.worked,8);assert.equal((await call(env,'/api/guard-preview?guard=Lamont',{cookie:login.cookie})).status,403);const preview=await call(env,'/api/guard-preview?guard=Lamont',{cookie});assert.equal(preview.status,200);assert.equal(preview.data.weeks[0].hours.worked,8);assert(JSON.stringify(view.data.weeks[0].schedule).includes('Lamont'));assert.equal((await call(env,endpoint,{cookie:login.cookie,method:'POST',data:{phone:'2025550146',generate:true}})).status,403);assert.equal((await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:generated.data.code}})).status,401);
 const second=await call(env,endpoint,{cookie,method:'POST',data:{phone:'2025550146',generate:true}}),third=await call(env,endpoint,{cookie,method:'POST',data:{phone:'2025550146',generate:true}});assert.notEqual(second.data.code,third.data.code);assert.equal((await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:second.data.code}})).status,401);assert.equal(third.data.expiresAt,0);env.DB.db.prepare('UPDATE phone_access SET expires_at=1').run();assert.equal((await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:third.data.code}})).status,200);assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'2025550146',password:third.data.code}})).status,401);const fourth=await call(env,endpoint,{cookie,method:'POST',data:{phone:'2025550146',generate:true}});env.DB.db.prepare('UPDATE phone_access SET expires_at=1').run();assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'2025550146',password:fourth.data.code}})).status,200);assert.equal((await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:fourth.data.code}})).status,401);assert(!JSON.stringify((await call(env,'/api/audit',{cookie})).data).includes(third.data.code));
 }finally{env.DB.close();}
});

test('Guard can switch with a scheduled Admin, whose acceptance and management approval are separate',async()=>{
 const env=envFactory();try{const admin=await setup(env),cookie=admin.cookie;let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Assouman','Rasheed'];w.weeks[w.activeWeek].rows=[row('aa','Assouman'),{...row('rr','Rasheed'),guards:['','Rasheed','','','','','']}];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});assert.equal((await call(env,'/api/users/'+admin.data.user.id+'/access',{cookie,method:'POST',data:{guardName:'Rasheed'}})).status,200);
 const a=await call(env,'/api/users',{cookie,method:'POST',data:{username:'assouman',name:'Assouman',guardName:'Assouman',role:'GUARD',password:'TemporaryPassword123'}});const code=await call(env,'/api/users/'+a.data.id+'/access',{cookie,method:'POST',data:{phone:'2025550146',generate:true}});const login=await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:code.data.code}});const guardCookie=login.cookie;const partners=(await call(env,'/api/partners',{cookie:guardCookie})).data.partners;assert(partners.some(p=>p.id===admin.data.user.id&&p.role==='ADMIN'));const options=await call(env,'/api/switch-options?week='+w.activeWeek+'&partner='+admin.data.user.id,{cookie:guardCookie});assert.equal(options.data.shifts.length,1);
 const shifts=ledger(w.weeks[w.activeWeek]),request=await call(env,'/api/requests',{cookie:guardCookie,method:'POST',data:{kind:'SWITCH',week:w.activeWeek,partnerId:admin.data.user.id,fromKey:segmentKey(shifts[0]),toKey:segmentKey(shifts[1])}});assert.equal(request.status,201);assert.equal((await call(env,'/api/requests/'+request.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,409);assert.equal((await call(env,'/api/requests/'+request.data.id,{cookie,method:'PATCH',data:{action:'APPROVE',partnerResponse:true}})).status,200);assert.equal((await call(env,'/api/workspace',{cookie})).data.workspace.weeks[w.activeWeek].rows[0].guards[0],'Assouman');assert.equal((await call(env,'/api/requests/'+request.data.id,{cookie:guardCookie,method:'PATCH',data:{action:'APPROVE'}})).status,403);assert.equal((await call(env,'/api/requests/'+request.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,200);assert.equal((await call(env,'/api/workspace',{cookie})).data.workspace.weeks[w.activeWeek].rows[0].guards[0],'Rasheed');
 }finally{env.DB.close();}
});

test('Quick phone account creation needs no username/password and is atomic on duplicate phone',async()=>{const env=envFactory();try{const admin=await setup(env),cookie=admin.cookie;const {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Guard A','Guard B'];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});const created=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',guardName:'Guard A',phone:'2025550146',generate:true}});assert.equal(created.status,201);assert.equal(created.data.code.length,16);const login=await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:created.data.code}});assert.equal(login.status,200);assert.equal(login.data.user.guardName,'Guard A');const before=env.DB.db.prepare('SELECT COUNT(*) count FROM users').get().count;assert.equal((await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',guardName:'Guard B',phone:'2025550146',generate:true}})).status,409);assert.equal(env.DB.db.prepare('SELECT COUNT(*) count FROM users').get().count,before);assert.equal((await call(env,'/api/users',{cookie:login.cookie,method:'POST',data:{role:'GUARD',guardName:'Guard B',phone:'2025550147',generate:true}})).status,403);}finally{env.DB.close();}});

test('Management personal guard view submits own requests; manual switch needs management, current revision and reason',async()=>{const env=envFactory();try{const admin=await setup(env),cookie=admin.cookie;let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Rasheed','Assouman'];w.weeks[w.activeWeek].rows=[row('r','Rasheed'),{...row('a','Assouman'),guards:['','Assouman','','','','','']}];const saved=await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});revision=saved.data.revision;assert.equal((await call(env,'/api/guard',{cookie})).status,400);await call(env,'/api/users/'+admin.data.user.id+'/access',{cookie,method:'POST',data:{guardName:'Rasheed'}});const own=await call(env,'/api/guard',{cookie});assert.equal(own.status,200);assert.equal(own.data.weeks[0].hours.worked,8);
 const guard=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',guardName:'Assouman',phone:'2025550146',generate:true}});const login=await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550146',code:guard.data.code}});const list=ledger(w.weeks[w.activeWeek]),fromKey=segmentKey(list[0]),toKey=segmentKey(list[1]);const req=await call(env,'/api/requests',{cookie,method:'POST',data:{kind:'SWITCH',week:w.activeWeek,partnerId:guard.data.id,fromKey,toKey}});assert.equal(req.status,201);assert.equal((await call(env,'/api/requests/'+req.data.id,{cookie,method:'PATCH',data:{action:'CANCEL'}})).status,200);
 const payload={week:w.activeWeek,fromKey,toKey,revision,note:'Agreed by management'};assert.equal((await call(env,'/api/manual-switch',{cookie:login.cookie,method:'POST',data:payload})).status,403);assert.equal((await call(env,'/api/manual-switch',{cookie,method:'POST',data:{...payload,note:''}})).status,400);assert.equal((await call(env,'/api/manual-switch',{cookie,method:'POST',data:{...payload,revision:0}})).status,409);assert.equal((await call(env,'/api/manual-switch',{cookie,method:'POST',data:payload})).status,200);const after=(await call(env,'/api/workspace',{cookie})).data.workspace;assert.equal(after.weeks[w.activeWeek].rows[0].guards[0],'Assouman');assert.equal(after.weeks[w.activeWeek].rows[1].guards[1],'Rasheed');assert.equal(after.manualSwitches.length,1);assert.equal(after.manualSwitches[0].note,'Agreed by management');assert((await call(env,'/api/backups',{cookie})).data.backups.some(b=>b.reason.includes('Manual switch')));assert.equal((await call(env,'/api/manual-switch',{cookie,method:'POST',data:payload})).status,409);
 }finally{env.DB.close();}});

test('One login accepts username/password and formatted phone/temporary code without a role selector',async()=>{const env=envFactory();try{const admin=await setup(env),cookie=admin.cookie;assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'admin',password:env.ADMIN_PASSWORD}})).status,200);const {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Guard A'];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});const created=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',guardName:'Guard A',phone:'2025550146',generate:true}});const login=await call(env,'/api/login',{method:'POST',data:{username:'(202) 555-0146',password:created.data.code}});assert.equal(login.status,200);assert.equal(login.data.user.role,'GUARD');assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'+12025550146',password:created.data.code}})).status,401);assert.equal((await call(env,'/api/workspace',{cookie:login.cookie})).status,403);}finally{env.DB.close();}});

async function vacationMoveFixture(){
 const env=envFactory(),admin=await setup(env),cookie=admin.cookie,{workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;
 const {addVacation}=await import('../public/workspace-model.js');const end=w.activeWeek,dates=(await import('../public/workspace-model.js')).datesForWeek(end),next=new Date(end+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+7);const newWeek=next.toISOString().slice(0,10);
 w.staff=['Guard A','Guard B'];w.master.rows=[row('linked-a','Guard A',2,510,900),row('linked-b','Guard A',3,900,990),{...row('other','Guard B'),guards:['','Guard B','','','','','']}];w.weeks[end]=structuredClone(w.master);let changed=addVacation(w,{guard:'Guard A',from:dates[0],to:dates[6],payment:'UNPAID',note:'Original vacation'});changed=generateWeek(changed,newWeek);changed.masterLocked=true;
 assert.equal((await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:changed,revision}})).status,200);
 const guard=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',name:'Guard A',guardName:'Guard A',phone:'2025550144',generate:true}});assert.equal(guard.status,201);const login=await call(env,'/api/phone-login',{method:'POST',data:{phone:'2025550144',code:guard.data.code}});assert.equal(login.status,200);
 return {env,cookie,guardCookie:login.cookie,end,newWeek,newFrom:(await import('../public/workspace-model.js')).datesForWeek(newWeek)[0]};
}

test('Vacation move lists saved leave, needs manager approval, restores both linked parts and opens the new dates',async()=>{
 const f=await vacationMoveFixture(),{env,cookie,guardCookie,end,newWeek,newFrom}=f;try{
  const choices=(await call(env,'/api/my-vacations',{cookie:guardCookie})).data.vacations;assert.equal(choices.length,1);assert.equal((await call(env,'/api/my-vacations?guard=Guard%20B',{cookie:guardCookie})).status,403);
  const v=choices[0],before=(await call(env,'/api/workspace',{cookie})).data.workspace,master=JSON.stringify(before.master);
  const req=await call(env,'/api/vacation-moves',{cookie:guardCookie,method:'POST',data:{vacationId:v.id,signature:v.signature,newFrom,note:'Please move my vacation to next week'}});assert.equal(req.status,201);
  assert.equal(JSON.stringify((await call(env,'/api/workspace',{cookie})).data.workspace),JSON.stringify(before),'Submitting leaves vacation dates and shifts untouched');
  assert.equal((await call(env,'/api/vacation-moves/'+req.data.id,{cookie:guardCookie,method:'PATCH',data:{action:'APPROVE'}})).status,403);
  assert.equal((await call(env,'/api/vacation-moves/'+req.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,200);
  const after=(await call(env,'/api/workspace',{cookie})).data.workspace;assert.equal(after.weeks[end].rows[0].guards[0],'Guard A');assert.equal(after.weeks[end].rows[1].guards[0],'Guard A');assert.equal(after.weeks[newWeek].rows[0].guards[0],'');assert.equal(after.weeks[newWeek].rows[1].guards[0],'');assert.equal(after.vacations[0].from,newFrom);assert.equal(JSON.stringify(after.master),master);
  assert.equal((await call(env,'/api/vacation-moves/'+req.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,409);
  assert.equal((await call(env,'/api/vacation-moves',{cookie:guardCookie})).data.moves[0].status,'APPROVED');
 }finally{env.DB.close();}
});

test('Manager can move vacations manually; coverage conflicts prevent partial restoration or replacing the covering guard',async()=>{
 const f=await vacationMoveFixture(),{env,cookie,guardCookie,end,newFrom}=f;try{
  let loaded=(await call(env,'/api/workspace',{cookie})).data;let v=(await call(env,'/api/my-vacations',{cookie:guardCookie})).data.vacations[0];
  const payload={guard:'Guard A',vacationId:v.id,signature:v.signature,newFrom,note:'Manager correction',revision:loaded.revision};
  assert.equal((await call(env,'/api/vacation-moves/manual',{cookie:guardCookie,method:'POST',data:payload})).status,403);
  assert.equal((await call(env,'/api/vacation-moves/manual',{cookie,method:'POST',data:payload})).status,200);
  assert.equal((await call(env,'/api/vacation-moves/manual',{cookie,method:'POST',data:payload})).status,409);
  const {moveVacation,vacationChoices}=await import('../public/vacation-moves.js');loaded=(await call(env,'/api/workspace',{cookie})).data;
  let w=generateWeek(loaded.workspace,end,{overwrite:true});v=vacationChoices(w,'Guard A')[0];
  // The new vacation is still off; cover its first linked part before moving it again.
  const week=Object.keys(w.weeks).find(end=>w.vacations[0].from<end&&w.vacations[0].to===end);w.weeks[week].rows[0].guards[0]='Guard B';w.weeks[week].rows[0].open[0]=false;
  const snapshot=JSON.stringify(w),backFrom=(await import('../public/workspace-model.js')).datesForWeek(end)[0];assert.throws(()=>moveVacation(w,'Guard A',v.id,backFrom,v.signature,'Move back'),/coverage|changed/);assert.equal(JSON.stringify(w),snapshot);
 }finally{env.DB.close();}
});

test('Older weekly vacation entries are listed and can be adopted into a moved saved vacation',async()=>{
 const {vacationChoices,moveVacation}=await import('../public/vacation-moves.js'),{datesForWeek}=await import('../public/workspace-model.js');let w=newWorkspace();w.master.rows=[row('legacy','Guard A')];w.weeks[w.activeWeek]=structuredClone(w.master);const target=ledger(w.weeks[w.activeWeek])[0];w.weeks[w.activeWeek]=attendanceEvent(w.weeks[w.activeWeek],target,{type:'Vacation',payment:'UNPAID',note:'Older approved vacation'});const choices=vacationChoices(w,'Guard A');assert.equal(choices.length,1);assert.equal(choices[0].source,'recorded');const nextDate=new Date(datesForWeek(w.activeWeek)[0]+'T12:00:00Z');nextDate.setUTCDate(nextDate.getUTCDate()+14);const from=nextDate.toISOString().slice(0,10);const moved=moveVacation(w,'Guard A',choices[0].id,from,choices[0].signature,'Move older vacation');assert.equal(moved.vacations[0].from,from);assert.equal(moved.weeks[w.activeWeek].rows[0].guards[0],'Guard A');assert.equal(moved.weeks[w.activeWeek].events.length,0);assert.equal(vacationChoices(moved,'Guard A').length,1);
});

test('08:30–15:00 and 15:00–16:30 appear as one eight-hour choice and both parts switch together',async()=>{
 const {switchShiftOptions,masterShiftOptions}=await import('../public/future-switches.js');const w=newWorkspace(),end=w.activeWeek;w.master.rows=[row('am','Guard A',2,510,900),row('pm','Guard A',3,900,990),{...row('b','Guard B'),guards:['','Guard B','','','','','']}];w.weeks[end]=structuredClone(w.master);
 const own=switchShiftOptions(w.weeks[end],'Guard A');assert.equal(own.length,1);assert.equal(own[0].start,510);assert.equal(own[0].end,990);assert.equal((own[0].end-own[0].start)/60,8);assert(own[0].linked);assert.equal(masterShiftOptions(w.master,'Guard A').length,1);const view=guardView(w,'Guard A').weeks[0];assert.equal(view.shifts.length,1);assert.equal(view.shifts[0].end,990);assert.equal(view.hours.worked,8);assert.equal(view.schedule.length,3,'The weekly platoon rows stay separate');
 const other=switchShiftOptions(w.weeks[end],'Guard B')[0],next=applySwitch(w,{guard_name:'Guard A'},{guard_name:'Guard B'},{week:end,fromKey:own[0].key,toKey:other.key});assert.equal(next.weeks[end].rows[0].guards[0],'Guard B');assert.equal(next.weeks[end].rows[1].guards[0],'Guard B');assert.equal(next.weeks[end].rows[2].guards[1],'Guard A');assert.equal(w.master.rows[0].guards[0],'Guard A');
 const split=structuredClone(w.master);split.rows[1].guards[0]='Guard C';assert.equal(switchShiftOptions(split,'Guard A')[0].end,900,'Different guards are not combined');
});

test('Vacation denial/cancellation keep dates; stale move cannot override a manager correction; linked options are combined in APIs',async()=>{
 const f=await vacationMoveFixture(),{env,cookie,guardCookie,newFrom,newWeek}=f;try{
  const v=(await call(env,'/api/my-vacations',{cookie:guardCookie})).data.vacations[0],payload={vacationId:v.id,signature:v.signature,newFrom,note:'Move my vacation'},original=JSON.stringify((await call(env,'/api/workspace',{cookie})).data.workspace);
  const request=()=>call(env,'/api/vacation-moves',{cookie:guardCookie,method:'POST',data:payload});let r=await request();assert.equal(r.status,201);
  assert.equal((await call(env,'/api/vacation-moves/'+r.data.id,{cookie,method:'PATCH',data:{action:'DENY'}})).status,200);assert.equal(JSON.stringify((await call(env,'/api/workspace',{cookie})).data.workspace),original);
  r=await request();assert.equal(r.status,201);assert.equal((await call(env,'/api/vacation-moves/'+r.data.id,{cookie:guardCookie,method:'PATCH',data:{action:'CANCEL'}})).status,200);assert.equal(JSON.stringify((await call(env,'/api/workspace',{cookie})).data.workspace),original);
  const users=(await call(env,'/api/users',{cookie})).data.users,guard=users.find(u=>u.guardName==='Guard A');const options=(await call(env,'/api/switch-options?week='+newWeek+'&partner='+guard.id,{cookie})).data.shifts;assert.equal(options.length,1);assert.equal(options[0].start,510);assert.equal(options[0].end,990);
  const manual=(await call(env,'/api/manual-switch/options?week='+newWeek,{cookie})).data.shifts;assert.equal(manual.filter(s=>s.guard==='Guard A').length,1);
  const view=(await call(env,'/api/guard',{cookie:guardCookie})).data.weeks.find(w=>w.end===newWeek);assert.equal(view.shifts.length,1);assert.equal(view.shifts[0].end,990);
  r=await request();assert.equal(r.status,201);const loaded=(await call(env,'/api/workspace',{cookie})).data;assert.equal((await call(env,'/api/vacation-moves/manual',{cookie,method:'POST',data:{...payload,guard:'Guard A',revision:loaded.revision}})).status,200);
  assert.equal((await call(env,'/api/vacation-moves/'+r.data.id,{cookie,method:'PATCH',data:{action:'APPROVE'}})).status,409,'A stale move cannot change a corrected vacation');
 }finally{env.DB.close();}
});

test('Vacation recheck endpoint uses saved schedule, is manager-only, and saves only changes',async()=>{
 const env=envFactory();try{
  const {cookie}=await setup(env);let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;
  w.staff=['Guard A','Guard B'];w.weeks[w.activeWeek].rows=[row('later-assignment','Guard A'),row('cover','Guard B')];const {datesForWeek}=await import('../public/workspace-model.js');const dates=datesForWeek(w.activeWeek);
  w.vacations=[{id:'saved-vacation',guard:'Guard A',from:dates[0],to:dates[6],payment:'UNPAID',note:'Booked'}];
  const saved=await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});assert.equal(saved.status,200);
  const result=await call(env,'/api/recheck-vacations',{cookie,method:'POST',data:{week:w.activeWeek}});assert.equal(result.status,200);assert.equal(result.data.openedShifts,1);assert.equal(result.data.revision,saved.data.revision+1);assert(ledger(result.data.workspace.weeks[w.activeWeek]).some(r=>r.guard==='Guard B'));assert(!ledger(result.data.workspace.weeks[w.activeWeek]).some(r=>r.guard==='Guard A'));
  const again=await call(env,'/api/recheck-vacations',{cookie,method:'POST',data:{week:w.activeWeek}});assert.equal(again.status,200);assert.equal(again.data.changed,false);assert.equal(again.data.revision,result.data.revision);
  assert.equal((await call(env,'/api/recheck-vacations',{cookie,method:'POST',data:{week:'missing'}})).status,400);
  await call(env,'/api/users',{cookie,method:'POST',data:{username:'guard-recheck',name:'Guard A',guardName:'Guard A',role:'GUARD',password:'TempPassword123'}});
  const login=await call(env,'/api/login',{method:'POST',data:{username:'guard-recheck',password:'TempPassword123'}});const changed=await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:'TempPassword123',password:'NewGuardPassword123'}});
  assert.equal((await call(env,'/api/recheck-vacations',{cookie:changed.cookie,method:'POST',data:{week:w.activeWeek}})).status,403);
 }finally{env.DB.close();}
});

test('Simple guard temporary passwords require first-login change, reset sessions, and preserve Admin/Manager requirements',async()=>{
 const env=envFactory();try{
  const admin=await setup(env),cookie=admin.cookie;let {workspace:w,revision}=(await call(env,'/api/workspace',{cookie})).data;w.staff=['Bart','Rasheed'];await call(env,'/api/workspace',{cookie,method:'PUT',data:{workspace:w,revision}});
  const created=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',name:'Bart',guardName:'Bart',username:'bart',password:'Bart1'}});assert.equal(created.status,201);
  const login=await call(env,'/api/login',{method:'POST',data:{username:'bart',password:'Bart1'}});assert.equal(login.status,200);assert.equal(login.data.user.mustChange,true);assert.equal((await call(env,'/api/guard',{cookie:login.cookie})).status,403);
  const changed=await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:'Bart1',password:'MyOwnPassword22'}});assert.equal(changed.status,200);assert.equal((await call(env,'/api/guard',{cookie:changed.cookie})).status,200);assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'bart',password:'Bart1'}})).status,401);
  assert.equal((await call(env,'/api/users/'+created.data.id,{cookie,method:'PATCH',data:{password:'Bart2'}})).status,200);assert.equal((await call(env,'/api/guard',{cookie:changed.cookie})).status,401);const reset=await call(env,'/api/login',{method:'POST',data:{username:'bart',password:'Bart2'}});assert(reset.data.user.mustChange);
  assert.equal((await call(env,'/api/users/'+created.data.id,{cookie,method:'PATCH',data:{password:'bart'}})).status,400);
  const phone=await call(env,'/api/users',{cookie,method:'POST',data:{role:'GUARD',name:'Rasheed',guardName:'Rasheed',username:'rasheed',phone:'2025550161',password:'Rasheed1'}});assert.equal(phone.status,201);assert.equal((await call(env,'/api/login',{method:'POST',data:{username:'rasheed',password:'Rasheed1'}})).data.user.mustChange,true);
  const manager=await call(env,'/api/users',{cookie,method:'POST',data:{role:'MANAGER',name:'Manager',username:'manager-short',password:'Name1'}});assert.notEqual(manager.status,201);
  assert.equal((await call(env,'/api/users/'+created.data.id+'/access',{cookie,method:'POST',data:{guardName:'Bart'}})).status,200);
 }finally{env.DB.close();}
});

test('Every account role can reset to username plus 1 repeatedly, while permanent passwords and permissions stay enforced',async()=>{
 const env=envFactory();try{const admin=await setup(env);for(const [role,username] of [['MANAGER','mgr'],['ADMIN','adm']]){
  const created=await call(env,'/api/users',{cookie:admin.cookie,method:'POST',data:{username,name:role,role,password:'OriginalPassword123'}});assert.equal(created.status,201);
  for(let attempt=0;attempt<2;attempt++){
   const reset=await call(env,'/api/users/'+created.data.id,{cookie:admin.cookie,method:'PATCH',data:{password:username+'1'}});assert.equal(reset.status,200);const login=await call(env,'/api/login',{method:'POST',data:{username,password:username+'1'}});assert.equal(login.status,200);assert.equal(login.data.user.mustChange,true);assert.equal((await call(env,'/api/workspace',{cookie:login.cookie})).status,403);
   assert.equal((await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:username+'1',password:username+'1'}})).status,400);
   assert.equal((await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:username+'1',password:'short1'}})).status,400);
   const changed=await call(env,'/api/password',{cookie:login.cookie,method:'POST',data:{currentPassword:username+'1',password:'PersonalPassword123'}});assert.equal(changed.status,200);assert.equal((await call(env,'/api/login',{method:'POST',data:{username,password:username+'1'}})).status,401);
  }
 }}finally{env.DB.close();}
});
