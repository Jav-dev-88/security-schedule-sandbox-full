import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {validateLeaveRequest,leaveTypes} from '../src/leave-requests.js';
test('All requested leave types are available and no kind assumes paid hours',()=>{
 for(const name of ['CLINIC','BEREAVEMENT','JURY_DUTY','PERSONAL','HOLIDAY','VACATION','UNPAID','SICK','LOA','OTHER'])assert.ok(leaveTypes[name],name);
 const r=validateLeaveRequest({kind:'CLINIC',from:'2026-12-14',to:'2026-12-15'});
 assert.equal(r.days,2);assert.equal(r.partial,false);assert.equal(r.note,'');
 assert.equal(Object.hasOwn(r,'paidHours'),false);
});
test('Other requires label; validation rejects dates and invalid partial intervals',()=>{
 assert.throws(()=>validateLeaveRequest({kind:'OTHER',from:'2026-12-12',to:'2026-12-12'}),/Specify/);
 assert.equal(validateLeaveRequest({kind:'OTHER',from:'2026-12-12',to:'2026-12-12',otherReason:'Religious observance'}).otherReason,'Religious observance');
 assert.throws(()=>validateLeaveRequest({kind:'HOLIDAY',from:'2026-12-15',to:'2026-12-14'}),/valid/);
 assert.throws(()=>validateLeaveRequest({kind:'UNPAID',from:'2026-12-01',to:'2027-02-01'}),/31/);
 assert.throws(()=>validateLeaveRequest({kind:'CLINIC',from:'2026-12-12',to:'2026-12-13',partial:true,startTime:'10:00',endTime:'12:00'}),/one date/);
 assert.throws(()=>validateLeaveRequest({kind:'CLINIC',from:'2026-12-12',to:'2026-12-12',partial:true,startTime:'16:00',endTime:'12:00'}),/valid partial-day/);
});
test('Guard requests require authentication and managers review before changes',()=>{
 const backend=fs.readFileSync(new URL('../src/leave-requests.js',import.meta.url),'utf8');
 assert.match(backend,/user.role!=='GUARD'/);
 assert.match(backend,/status='PENDING'/);
 assert.match(backend,/manager\(user\)/);
 assert.match(backend,/coverageNeedsReview/);
 assert.doesNotMatch(backend,/writeWorkspace\(/);
 const worker=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 assert.match(worker,/leaveRequestsApi/);
 const publicPage=fs.readFileSync(new URL('../public/guard-schedule.html',import.meta.url),'utf8');
 assert.match(publicPage,/href="\/public-time-off.html"/);
 const adminUI=fs.readFileSync(new URL('../public/auth-ui.js',import.meta.url),'utf8');
 assert.match(adminUI,/managerLeaveRequestHtml/);
 assert.match(adminUI,/wireManagerLeaveDecisions/);
});
