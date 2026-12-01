import test from 'node:test';
import assert from 'node:assert/strict';
import {newWorkspace} from '../src/domain.js';
import {historicalSundayPayrollAudit,payrollForWeek,answerSundayContinuation,sundayContinuationCandidates,addPayrollTransfer} from '../public/payroll-transfers.js';
import {ledger} from '../public/editor-model.js';

const row=(id,guard,day=0)=>({id,post:'Overnight Desk',p:1,start:1380,end:1860,guards:Array.from({length:7},(_,i)=>i===day?guard:''),billable:false});
const state=rows=>({version:2,rows,plans:{},overrides:{},events:[]});
function workspace(){
 const w=newWorkspace();
 w.weeks={
  '2026-09-27':state([]),
  '2026-10-04':state([row('overnight-a','Guard A')]),
  '2026-10-11':state([row('overnight-b','Guard B')]),
  '2026-10-18':state([row('overnight-c','Guard C')])
 };
 w.activeWeek='2026-10-18';
 return w;
}
test('Historical saved weeks recalculate overnight hours without modifying stored schedule data',()=>{
 const w=workspace(),original=structuredClone(w);
 const audit=historicalSundayPayrollAudit(w);
 assert.equal(audit.total,3);
 assert.equal(audit.automatic,3);
 assert.equal(audit.review,0);
 assert.deepEqual(audit.items.map(i=>i.previousWeek),['2026-09-27','2026-10-04','2026-10-11']);
 assert.equal(payrollForWeek(w,'2026-09-27').find(g=>g.guard==='Guard A')?.worked,8);
 assert.equal(payrollForWeek(w,'2026-10-04').find(g=>g.guard==='Guard B')?.worked,8);
 assert.equal(payrollForWeek(w,'2026-10-11').find(g=>g.guard==='Guard C')?.worked,8);
 assert.equal(payrollForWeek(w,'2026-10-18').find(g=>g.guard==='Guard C')?.worked||0,0);
 assert.deepEqual(w,original,'Historical audit must not overwrite schedules or transfer history');
});

test('Historical audit flags missing prior week instead of moving payroll hours',()=>{
 const w=workspace();delete w.weeks['2026-10-11'];
 const audit=historicalSundayPayrollAudit(w);
 const last=audit.items.find(i=>i.week==='2026-10-18');
 assert.equal(last.status,'missing-previous-week');
 assert.equal(payrollForWeek(w,'2026-10-18').find(g=>g.guard==='Guard C')?.worked,8);
});

test('Historical audit identifies manager exceptions and explicit historical transfers',()=>{
 let w=workspace();
 const shift=sundayContinuationCandidates(w,'2026-10-04')[0];
 w=answerSundayContinuation(w,'2026-10-04',shift.id,false);
 w=addPayrollTransfer(w,'2026-10-11',ledger(w.weeks['2026-10-11'])[0],'2026-10-04','Approved historical overnight transfer');
 const audit=historicalSundayPayrollAudit(w);
 assert.equal(audit.manual,2);
 assert.equal(audit.items.find(i=>i.week==='2026-10-04').status,'manual-exception');
 assert.equal(audit.items.find(i=>i.week==='2026-10-11').status,'manual-transfer');
 assert.equal(payrollForWeek(w,'2026-10-04').find(g=>g.guard==='Guard A')?.worked,8);
 assert.equal(payrollForWeek(w,'2026-10-04').find(g=>g.guard==='Guard B')?.worked,8);
});

test('Historical audit flags ambiguous guard/post conflicts without silently rewriting records',()=>{
 const w=workspace();
 w.weeks['2026-09-27'].rows.push({...row('competing','Other Guard',6),post:'Overnight Desk'});
 const report=historicalSundayPayrollAudit(w);
 assert.equal(report.review,1);
 assert.equal(report.items.find(i=>i.week==='2026-10-04').status,'needs-review');
 assert.equal(payrollForWeek(w,'2026-10-04').find(g=>g.guard==='Guard A').worked,8);
 assert.equal(payrollForWeek(w,'2026-09-27').find(g=>g.guard==='Other Guard').worked,8);
});
