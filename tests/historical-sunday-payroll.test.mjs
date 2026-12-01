import test from 'node:test';
import assert from 'node:assert/strict';
import {newWorkspace,guardView} from '../src/domain.js';
import {payrollForWeek,historicalSundayOvernightAudit} from '../public/payroll-transfers.js';

const row=(id,guard,post='Desk')=>({id,post,p:1,start:1380,end:1860,
 guards:[guard,'','','','','',''],billable:false});
const empty=()=>({version:2,rows:[],plans:{},overrides:{},events:[],isTest:false});
function savedWeeks(){
 const w=newWorkspace();
 w.weeks={
  '2026-11-29':empty(),
  '2026-12-06':{...empty(),rows:[row('a','Jackie')]},
  '2026-12-13':{...empty(),rows:[row('b','Gobardhan','Building Rover (P1)')]}
 };
 w.activeWeek='2026-12-13';
 return w;
}

test('All older saved weeks are recalculated across their Monday/Sunday boundaries with no data rewrite',()=>{
 const w=savedWeeks(),before=structuredClone(w);
 const rows=historicalSundayOvernightAudit(w);
 assert.equal(rows.length,2);
 assert.deepEqual(rows.map(x=>[x.guard,x.fromWeek,x.toWeek,x.status]),[
  ['Jackie','2026-12-06','2026-11-29','AUTO_TRANSFER'],
  ['Gobardhan','2026-12-13','2026-12-06','AUTO_TRANSFER']]);
 assert.equal(payrollForWeek(w,'2026-11-29').find(r=>r.guard==='Jackie'&&r.day===6).worked,8);
 assert.equal(payrollForWeek(w,'2026-12-06').find(r=>r.guard==='Gobardhan'&&r.day===6).worked,8);
 assert.equal(payrollForWeek(w,'2026-12-13').find(r=>r.guard==='Gobardhan')?.worked||0,0);
 assert.deepEqual(w,before);
});

test('Historical guard view explains credited week while keeping schedules in place',()=>{
 const w=savedWeeks(),view=guardView(w,'Jackie');
 const shift=view.weeks.find(x=>x.end==='2026-12-06').shifts.find(s=>s.source==='a');
 assert.match(shift.note,/W-E 2026-11-29/);
 assert.equal(view.weeks.find(x=>x.end==='2026-11-29').hours.worked,8);
});

test('Historical audit flags missing adjacent week and respects manager exceptions',()=>{
 const w=savedWeeks();delete w.weeks['2026-11-29'];
 const missing=historicalSundayOvernightAudit(w).find(r=>r.guard==='Jackie');
 assert.equal(missing.status,'MISSING_WEEK');assert.equal(missing.needsReview,true);
 w.continuationDecisions=[{id:'2026-12-13::b|0|regular|1380|1860::Gobardhan::2026-12-06',fromWeek:'2026-12-13',guard:'Gobardhan',decision:'NO'}];
 const other=historicalSundayOvernightAudit(w).find(r=>r.guard==='Gobardhan');
 assert.equal(other.status,'EXCEPTION');
 assert.equal(payrollForWeek(w,'2026-12-13').find(r=>r.guard==='Gobardhan').worked,8);
});

test('History marks exact duplicated night as already counted',()=>{
 const w=savedWeeks();
 w.weeks['2026-11-29'].rows.push({...row('copy','Jackie'),guards:['','','','','','','Jackie']});
 const record=historicalSundayOvernightAudit(w).find(r=>r.guard==='Jackie');
 assert.equal(record.status,'ALREADY_COUNTED');
 assert.equal(payrollForWeek(w,'2026-11-29').find(r=>r.guard==='Jackie'&&r.day===6).worked,8);
});
