import {ledger,segmentKey,linkedParts} from './editor-model.js';
import {datesForWeek} from './workspace-model.js';
import {payrollSummary,withWeeklyOvertime,workedTotalsByDay} from './payroll.js';
export function validateTransfer(t){if(!t||typeof t.id!=='string'||!t.id||typeof t.guard!=='string'||!t.guard||typeof t.segment!=='string'||!Number.isInteger(t.day)||t.day<0||t.day>6||!Number.isFinite(t.hours)||t.hours<=0||t.hours>24||typeof t.note!=='string'||!t.note.trim()||t.note.length>300||typeof t.post!=='string'||typeof t.billable!=='boolean'||!Number.isInteger(t.start)||!Number.isInteger(t.end)||t.end<=t.start)throw Error('Invalid payroll transfer.');datesForWeek(t.fromWeek);datesForWeek(t.toWeek);if(t.fromWeek===t.toWeek)throw Error('Choose a different payroll week.');return t;}
export function addPayrollTransfer(workspace,fromWeek,target,toWeek,note){const state=workspace.weeks[fromWeek],parts=state?linkedParts(state,target):[];if(parts.length<2)return addTransferSingle(workspace,fromWeek,target,toWeek,note);let next=structuredClone(workspace);const groupId=crypto.randomUUID();for(const part of parts){next=addTransferSingle(next,fromWeek,part,toWeek,note);next.payrollTransfers.at(-1).groupId=groupId;}return next;}
function addTransferSingle(workspace,fromWeek,target,toWeek,note){const next=structuredClone(workspace),state=next.weeks[fromWeek];if(!state||state.isTest||next.weeks[toWeek]?.isTest)throw Error('Payroll transfers require regular schedules, not test schedules.');const shift=ledger(state).find(r=>segmentKey(r)===segmentKey(target)&&r.guard===target.guard);if(!shift||!shift.guard||shift.paidHoliday)throw Error('Choose an existing worked shift.');next.payrollTransfers??=[];if(next.payrollTransfers.some(t=>t.fromWeek===fromWeek&&t.segment===segmentKey(shift)))throw Error('This shift already has a payroll transfer. Remove it from the transfer log before changing it.');if(next.payrollTransfers.some(t=>t.fromWeek===fromWeek&&t.guard===shift.guard&&t.toWeek!==toWeek&&Math.max(t.day*1440+t.start,shift.day*1440+shift.start)<Math.min(t.day*1440+t.end,shift.day*1440+shift.end)))throw Error('Overlapping hours are already transferred to another week. Remove that transfer first.');const t=validateTransfer({id:crypto.randomUUID(),guard:shift.guard,fromWeek,toWeek,segment:segmentKey(shift),day:shift.day,hours:(shift.end-shift.start)/60,post:shift.post,start:shift.start,end:shift.end,billable:!!shift.billable,note:note.trim(),created:new Date().toISOString()});next.payrollTransfers.push(t);return next;}
export function removePayrollTransfer(workspace,id){const next=structuredClone(workspace);const record=(next.payrollTransfers||[]).find(t=>t.id===id);next.payrollTransfers=(next.payrollTransfers||[]).filter(t=>t.id!==id&&(!record?.groupId||t.groupId!==record.groupId));return next;}
export function transferForShift(workspace,week,shift){return (workspace.payrollTransfers||[]).find(t=>t.fromWeek===week&&t.segment===segmentKey(shift)&&t.guard===shift.guard);}
// Keep billable minutes from overlapping source posts when the work moves weeks.
function incomingShiftRecords(workspace,records){
 const sources=new Map();return records.flatMap(t=>{
  if(!sources.has(t.fromWeek))sources.set(t.fromWeek,workspace.weeks[t.fromWeek]?ledger(workspace.weeks[t.fromWeek]).filter(r=>r.guard&&!r.paidHoliday):[]);
  const offset=t.day*1440,billing=sources.get(t.fromWeek).filter(r=>r.guard===t.guard&&r.billable).map(r=>[Math.max(t.start,r.day*1440+r.start-offset),Math.min(t.end,r.day*1440+r.end-offset)]).filter(([a,b])=>a<b);
  const bounds=[...new Set([t.start,t.end,...billing.flat()])].sort((a,b)=>a-b);
  return bounds.slice(0,-1).map((start,i)=>({...t,start,end:bounds[i+1],billable:t.billable||billing.some(([a,b])=>a<=start&&b>=bounds[i+1])}));
 });
}
// In this building's schedule, Platoon 1's Monday-column 23:00–07:00
// is the shift clocked into on the PRECEDING Sunday at 23:00.
// Derive payroll ownership from the clock-in week across two saved schedules.
// The preceding afternoon assignment is irrelevant, including its guard.
export function automaticSundayOvernightTransfers(workspace,week){
 return sundayContinuationCandidates(workspace,week).filter(c=>!c.needsReview).map(c=>({
  id:'automatic-sunday:'+c.id,guard:c.guard,fromWeek:c.fromWeek,toWeek:c.toWeek,
  segment:segmentKey(c.shift),day:c.shift.day,hours:c.hours,
  post:c.shift.post,start:c.shift.start,end:c.shift.end,
  billable:!!c.shift.billable,automatic:true,deduplicated:!!c.alreadyInSunday,
  note:c.alreadyInSunday?'Already recorded in prior Sunday schedule; exclude next-week copy.':'Automatically attributed to Sunday clock-in workweek.'
 }));
}
// Review every saved schedule pair without changing the stored schedules.
// The payroll calculations themselves already apply to every pair of weeks;
// this inventory makes historical corrections and exceptions visible.
export function historicalSundayOvernightAudit(workspace){
 const weeks=Object.keys(workspace.weeks||{}).sort(),records=[];
 for(const fromWeek of weeks){
  const state=workspace.weeks[fromWeek];
  if(!state||state.isTest)continue;
  const priorDate=new Date(fromWeek+'T12:00:00Z');
  priorDate.setUTCDate(priorDate.getUTCDate()-7);
  const toWeek=priorDate.toISOString().slice(0,10);
  const previous=workspace.weeks[toWeek];
  const candidates=new Map(sundayContinuationCandidates(workspace,fromWeek)
   .map(c=>[segmentKey(c.shift),c]));
  const shifts=ledger(state).filter(r=>r.guard&&!r.paidHoliday&&r.p===1&&r.day===0&&r.start===1380&&r.end===1860);
  for(const shift of shifts){
   const k=segmentKey(shift),c=candidates.get(k);
   const manual=transferForShift(workspace,fromWeek,shift);
   const exception=(workspace.continuationDecisions||[]).some(d=>d.decision==='NO'&&d.fromWeek===fromWeek
    &&d.guard===shift.guard&&d.id?.includes(k));
   let status,note;
   if(manual){status='MANUAL_TRANSFER';note='Saved manual transfer: '+manual.fromWeek+' to '+manual.toWeek+'.';}
   else if(exception){status='EXCEPTION';note='Manager chose to leave this overnight in its listed payroll week.';}
   else if(!previous||previous.isTest){status='MISSING_WEEK';note='Previous Sunday schedule is missing or a test week; cross-week hours cannot be credited automatically.';}
   else if(c?.needsReview){status='REVIEW';note=c.reason;}
   else if(c?.alreadyInSunday){status='ALREADY_COUNTED';note='The overnight is already credited in the earlier Sunday schedule.';}
   else if(c){status='AUTO_TRANSFER';note='All overnight hours are credited to the earlier Sunday payroll week.';}
   else {status='REVIEW';note='Could not reconcile this overnight automatically.';}
   records.push({fromWeek,toWeek,guard:shift.guard,post:shift.post,start:shift.start,end:shift.end,
    hours:(shift.end-shift.start)/60,status,needsReview:['REVIEW','MISSING_WEEK'].includes(status),
    duplicate:status==='ALREADY_COUNTED',note});
  }
 }
 return records;
}
export function payrollForWeek(workspace,week,stateOverride=null){const state=stateOverride||workspace.weeks[week]||{rows:[],plans:{},overrides:{},events:[]};if(state.isTest)return [];const nextEnd=new Date(week+'T12:00:00Z');nextEnd.setUTCDate(nextEnd.getUTCDate()+7);
 const followingWeek=nextEnd.toISOString().slice(0,10);
 const automaticOut=automaticSundayOvernightTransfers(workspace,week);
 const automaticIn=automaticSundayOvernightTransfers(workspace,followingWeek).filter(t=>t.toWeek===week&&!t.deduplicated);
 const out=[...(workspace.payrollTransfers||[]).filter(t=>t.fromWeek===week),...automaticOut];
 const incoming=[...(workspace.payrollTransfers||[]).filter(t=>t.toWeek===week&&!workspace.weeks[t.fromWeek]?.isTest),...automaticIn];const result=payrollSummary(state,8,out.map(t=>t.segment)),groups=new Map(result.map(g=>[g.guard+'|'+g.day,g]));
 const group=(guard,day)=>{const k=guard+'|'+day;if(!groups.has(k))groups.set(k,{guard,day,shifts:[],worked:0,billable:0,nonBillable:0,regular:0,extraWorked:0,paidLeave:0,adjustmentHours:0,payable:0,overlap:0,crossSunday:false});return groups.get(k);};
 for(const [key,h]of workedTotalsByDay(out)){const split=key.lastIndexOf('|');group(key.slice(0,split),+key.slice(split+1)).transferredOut=h.worked;}
 // A transfer changes the payroll week, not the actual date worked. Deduplicate
 // within each source week, then add distinct source dates to destination Sunday.
 const incomingShifts=incomingShiftRecords(workspace,incoming);
 for(const fromWeek of new Set(incoming.map(t=>t.fromWeek)))for(const [key,h]of workedTotalsByDay(incomingShifts.filter(t=>t.fromWeek===fromWeek))){const split=key.lastIndexOf('|'),g=group(key.slice(0,split),6);g.worked+=h.worked;g.billable+=h.billable;g.transferredIn=(g.transferredIn||0)+h.worked;}
 for(const g of groups.values()){g.nonBillable=g.worked-g.billable;g.regular=Math.min(8,g.worked);g.extraWorked=Math.max(0,g.worked-8);g.payable=g.worked+g.paidLeave+g.adjustmentHours;}
 return withWeeklyOvertime([...groups.values()],workspace.settings?.overtimeHours??40);
}

export function sundayContinuationCandidates(workspace,week){
 const state=workspace.weeks[week];
 if(!state||state.isTest)return [];
 const previousEnd=new Date(week+'T12:00:00Z');
 previousEnd.setUTCDate(previousEnd.getUTCDate()-7);
 const previousWeek=previousEnd.toISOString().slice(0,10);
 const previous=workspace.weeks[previousWeek];
 // The previous saved schedule owns this Sunday workweek. Never claim a
 // transfer into a deleted or test week, or move anything inside the Master.
 if(!previous||previous.isTest)return [];
 const prior=ledger(previous).filter(r=>r.guard&&!r.paidHoliday);
 // Only Platoon 1's Monday-column 23:00–07:00 is Sunday-start at this site.
 // This does NOT pick up ordinary Monday nights or other platoons.
 const current=ledger(state).filter(r=>r.guard&&!r.paidHoliday&&r.p===1&&r.day===0&&r.start===1380&&r.end===1860);
 const candidates=[];
 for(const shift of current){
  if(transferForShift(workspace,week,shift))continue;
  const segment=segmentKey(shift);
  const id=[week,segment,shift.guard,previousWeek,'platoon1-sunday-clock-in'].join('::');
  if((workspace.continuationDecisions||[]).some(d=>d.decision==='NO'&&d.fromWeek===week&&d.guard===shift.guard&&(d.id===id||d.id?.includes(segment))))continue;
  // Older schedules may already contain the very same overnight in the
  // preceding Sunday's own column. Exclude the next-week copy from payroll
  // without adding a second 8-hour credit to the preceding week.
  const sameTime=prior.filter(r=>r.day===6&&r.p===1&&r.start===shift.start&&r.end===shift.end);
  // A duplicate needs guard AND post to agree. A shift at another post is
  // not proof of a duplicate; defer conflicting records to manager review.
  const exact=sameTime.filter(r=>r.guard===shift.guard&&r.post===shift.post);
  const conflict=sameTime.filter(r=>(r.guard===shift.guard&&r.post!==shift.post)
    ||(r.post===shift.post&&r.guard!==shift.guard));
  const alreadyInSunday=exact.length===1&&!conflict.length;
  const needsReview=!!conflict.length||exact.length>1;
  candidates.push({id,guard:shift.guard,shift,fromWeek:week,toWeek:previousWeek,hours:8,
   alreadyInSunday,needsReview,reason:needsReview
    ?'An overlapping Sunday overnight already exists with a different post or guard, or more than one identical record. Review the two schedules before assigning these hours to a payroll week.'
    :''});
 }
 return candidates;
}
export function answerSundayContinuation(workspace,week,id,accept){const candidate=sundayContinuationCandidates(workspace,week).find(c=>c.id===id);if(!candidate)throw Error('These shifts changed. Refresh and review them again.');if(accept)return addPayrollTransfer(workspace,week,candidate.shift,candidate.toWeek,'Sunday 23:00–07:00 overnight: count on Sunday clock-in week');const next=structuredClone(workspace);next.continuationDecisions??=[];next.continuationDecisions.push({id,guard:candidate.guard,fromWeek:week,toWeek:candidate.toWeek,decision:'NO',created:new Date().toISOString()});return next;}
