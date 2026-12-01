import {weeklyHoursBreakdown} from './hours-breakdown.js';
import {historicalSundayPayrollAudit} from './payroll-transfers.js';
import {datesForWeek} from './workspace-model.js';
const $=id=>document.getElementById(id),esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),num=n=>Number(n||0).toFixed(2),signed=n=>(n>0?'+':'')+num(n),time=n=>String(Math.floor(n%1440/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
function table(headers,rows){return '<div class="table-wrap"><table class="paytable"><thead><tr>'+headers.map(h=>'<th>'+h+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';}
function shifts(list){return list.length?list.map(r=>esc(r.post)+' · '+time(r.start)+'–'+time(r.end)+(r.end>=1440?' (+1 day)':'')+(r.isCoverage?'<br>'+esc(r.note):'')).join('<hr>'):'—';}
function renderHistoricalSundayPayroll(){
 const app=window.scheduleApp,host=$('historicalSundayPayrollAudit');
 if(!host)return;
 host.hidden=!['weekly','payroll'].includes(app.getPage());
 if(host.hidden)return;
 const audit=historicalSundayPayrollAudit(app.getWorkspace());
 $('historicalSundayPayrollTitle').textContent='Saved schedule Sunday payroll audit · '+audit.total+' overnight shift(s)';
 const labels={
  'counted-on-sunday':'Counted in Sunday clock-in week',
  'duplicate-excluded':'Already in Sunday — no duplicate pay',
  'manual-transfer':'Previously transferred by manager',
  'manual-exception':'Manager kept shift in following week',
  'missing-previous-week':'Review — previous weekly schedule missing',
  'needs-review':'Review — overnight assignments conflict'
 };
 const summary='<p><b>'+audit.automatic+'</b> automatically attributed · <b>'+audit.duplicates+
  '</b> duplicate(s) excluded · <b>'+audit.manual+'</b> manager decisions · <b>'+
  audit.review+'</b> needing review.</p>';
 const records=audit.items.length
  ?table(['Next schedule (W-E)','Sunday payroll W-E','Guard / Post','Result'],
   audit.items.map(r=>[
    esc(r.week),esc(r.previousWeek),esc(r.guard)+'<br>'+esc(r.post)+' · 23:00–07:00',
    '<b>'+esc(labels[r.status]||r.status)+'</b>'+(r.reason?'<br>'+esc(r.reason):'')
   ]))
  :'<p class="muted">No saved Platoon 1 Monday-column 23:00–07:00 shifts found.</p>';
 $('historicalSundayPayrollBody').innerHTML='<p class="muted">Read-only review of all saved weeks. Payroll is recalculated across saved schedules when displayed or exported. Original assignments, leave, transfers and audit records are not rewritten.</p>'+summary+records;
}
function render(){
 const app=window.scheduleApp,host=$('weeklyHoursBreakdown');renderHistoricalSundayPayroll();host.hidden=app.getPage()!=='weekly';if(host.hidden)return;
 const w=app.getWorkspace(),guard=$('payGuard').value,day=$('payDay').value||'all',b=weeklyHoursBreakdown(w,w.activeWeek,{guard,day}),dates=datesForWeek(w.activeWeek);
 $('weeklyHoursBreakdownTitle').textContent='Why hours differ · Master → Weekly → Payroll';
 $('weeklyHoursBreakdownBody').innerHTML='<p><b>W-E '+esc(w.activeWeek)+' · '+esc(guard||'All guards')+' · '+(day==='all'?'Whole week':dates[Number(day)])+'</b></p>'+(b.isTest?'<p class="notice">Test schedule — preview only; excluded from payroll. Payroll transfers are not applied.</p>':'')+'<p><b>Staffing needed · all guards:</b> Master '+num(b.masterStaffing.total)+' hrs · Weekly '+num(b.weeklyStaffing.total)+' hrs ('+num(b.weeklyStaffing.assigned)+' assigned + '+num(b.weeklyStaffing.open)+' open).</p><div class="breakdown-totals">'+[['Master assigned',b.masterHours],['Weekly changes',b.weeklyDelta],['Schedule assigned',b.scheduledHours],['Payroll difference',b.payrollDelta],['Payroll worked',b.payrollHours]].map(([label,n])=>'<div><span>'+label+'</span><b>'+num(n)+' hrs</b></div>').join('')+'</div><h3>1. Master → Weekly schedule</h3><p>'+num(b.masterHours)+' Master hours '+signed(b.weeklyDelta)+' weekly change = <b>'+num(b.scheduledHours)+' scheduled hours</b>.</p>'+(b.changes.length?table(['Guard / Date','Master assignment','This week','Master hours','Weekly hours','Difference / Reason'],b.changes.map(r=>[esc(r.guard)+'<br>'+dates[r.day],shifts(r.before),shifts(r.after),num(r.masterHours),num(r.scheduledHours),'<b>'+signed(r.delta)+'</b><br>'+esc(r.events.map(e=>e.type+(e.note?' · '+e.note:'')).join(' · ')||(r.after.some(x=>x.isCoverage)?'Coverage / assignment changed':r.delta>0?'Added shift / extended hours':r.delta<0?'Removed shift / reduced hours':'Post or time changed; total hours unchanged'))])):'<p class="muted">No assignment or worked-hour differences from the current Master for this selection.</p>')+'<h3>2. Weekly schedule → Payroll worked</h3><p>'+num(b.scheduledHours)+' scheduled + '+num(b.incoming)+' from other weeks − '+num(b.outgoing)+' counted in other weeks'+(Math.abs(b.reconciliation)>.00001?' '+signed(b.reconciliation)+' overlap / day allocation':'')+' = <b>'+num(b.payrollHours)+' payroll worked hours</b>.</p>'+(b.payrollChanges.length?table(['Guard / Date','Visible shifts','Scheduled','From other weeks','In other weeks','Overlap / day allocation','Payroll worked','Difference'],b.payrollChanges.map(r=>[esc(r.guard)+'<br>'+dates[r.day],shifts(r.shifts),num(r.scheduledHours),num(r.incoming),num(r.outgoing),signed(r.reconciliation),num(r.payrollHours),'<b>'+signed(r.delta)+'</b>'])):'<p class="muted">Schedule assigned hours and payroll worked hours match.</p>')+(b.transfers.length?'<h4>Which shifts were moved between payroll weeks?</h4>'+(b.overnightNotes.length?'<p class="muted">Platoon 1 Sunday 23:00–Monday 07:00 hours are attributed to the Sunday clock-in week automatically. A matching overnight already recorded there is not added twice.</p>':'')+table(['Guard / Actual work date','Post / Time','Shift hours','From payroll week','To payroll week','Reason'],b.transfers.map(t=>[esc(t.guard)+'<br>'+datesForWeek(t.fromWeek)[t.day],esc(t.post)+'<br>'+time(t.start)+'–'+time(t.end)+(t.end>=1440?' (+1 day)':''),num(t.hours),esc(t.fromWeek),esc(t.toWeek),esc(t.note||'Payroll transfer')]))+'<p class="muted">Transfer rows show individual shifts. The totals above count overlapping minutes once. Incoming hours appear on Sunday in the destination payroll week.</p>':'')+'<p class="muted">Overlapping schedule rows count once: '+num(b.masterOverlap)+' hours removed from Master row totals and '+num(b.weeklyOverlap)+' from weekly row totals. Paid leave / holidays ('+num(b.paidLeave)+' hrs) and pay adjustments ('+signed(b.adjustments)+' hrs) are separate from worked hours. Total payable: '+num(b.payable)+' hrs. Overtime is already included in worked hours.</p><p class="muted">Compared with your current saved Master.</p>';
}
export function initHoursBreakdown(){const host=document.createElement('details');host.id='weeklyHoursBreakdown';host.className='panel';host.innerHTML='<summary id="weeklyHoursBreakdownTitle">Why hours differ · Master → Weekly → Payroll</summary><div id="weeklyHoursBreakdownBody"></div>';$('scheduleSummarySlot').append(host);const destination=$('payrollSummarySlot');
 if(destination){const review=document.createElement('details');review.id='historicalSundayPayrollAudit';review.className='panel';
  review.innerHTML='<summary id="historicalSundayPayrollTitle">Saved schedule Sunday payroll audit</summary><div id="historicalSundayPayrollBody"></div>';destination.append(review);}
 window.renderWeeklyHoursBreakdown=render;render();}
