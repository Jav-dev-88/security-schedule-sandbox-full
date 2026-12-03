import {holidayOnDate} from './holidays.js';
import {scheduleToday} from './workspace-model.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
const time=n=>String(Math.floor(n%1440/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const num=n=>Number(n||0).toFixed(2);
export function fullScheduleHtml(week,guard,{mine=false,highlight=true}={}){
 const today=scheduleToday(),holiday=day=>holidayOnDate(week.holidays,week.dates[day]);let html='';for(const p of [1,2,3]){const groups=(week.schedule||[]).filter(g=>g.p===p&&(!mine||g.cells.some(items=>items.some(s=>s.guard===guard))));if(!groups.length)continue;
 html+='<h3 class="guard-platoon">'+['FIRST','SECOND','THIRD'][p-1]+' PLATOON</h3><div class="table-wrap"><table class="guard-week-table"><thead><tr><th>Post</th><th>Time</th>'+DAYS.map((d,i)=>'<th class="'+(week.dates[i]===today?'today-column ':'')+(holiday(i)?'federal-holiday-column':'')+'"'+(week.dates[i]===today?' aria-current="date"':'')+'>'+d+'<br>'+week.dates[i].slice(5)+(week.dates[i]===today?'<small class="today-label">Today</small>':'')+(holiday(i)?'<small class="federal-holiday-label">'+esc(holiday(i))+' · Paid holiday</small>':'')+'</th>').join('')+'</tr></thead><tbody>'+groups.map(g=>'<tr><td>'+esc(g.post||'Post not set')+'</td><td>'+time(g.start)+'–'+time(g.end)+'</td>'+g.cells.map((items,day)=>{const visible=mine?items.filter(s=>s.guard===guard):items;return '<td class="'+(holiday(day)?'federal-holiday-column ':'')+(highlight&&visible.some(s=>s.guard===guard)?'my-shift':'')+'">'+(visible.length?visible.map(s=>esc(s.guard||'Blank shift')+(s.off?'<small>Paid holiday — off</small>':'')+(s.start!==g.start||s.end!==g.end?'<small>'+time(s.start)+'–'+time(s.end)+'</small>':'')).join('<hr>'):'<span class="muted">Blank shift</span>')+'</td>';}).join('')+'</tr>').join('')+'</tbody></table></div>';}
 return html||'<p>No shifts to show for this selection.</p>';
}
function absenceDetailsHtml(week){
 const events=(week.attendance||[]).filter(e=>e&&typeof e.type==='string'&&e.type!=='Return to work (remove holiday off)').slice().sort((a,b)=>(a.day??0)-(b.day??0)||(a.start??0)-(b.start??0));
 if(!events.length)return '<p class="muted">No sick, vacation, call-out, or other absence records for this week.</p>';
 const row=e=>{
  const day=Number(e.day),date=Number.isInteger(day)&&day>=0&&day<7?DAYS[day]+' '+week.dates[day].slice(5):'—';
  const original=Number(e.end)-Number(e.start),scheduled=Number.isFinite(original)&&original>=0?num(original/60):'—';
  const paid=Number(e.paidHours)||0;
  const status=e.payment==='PAID'?'Paid':e.payment==='UNPAID'?'Unpaid':e.payment==='PENDING'?'Pending / not yet paid':e.payment==='WORKED_ONLY'?'Worked portion only':String(e.payment||'Not specified');
  return '<tr><td>'+esc(date)+'</td><td>'+esc(e.type)+'</td><td>'+esc(e.post||'—')+'</td><td>'+scheduled+'</td><td>'+num(paid)+'</td><td>'+esc(status)+'</td></tr>';
 };
 return '<div class="table-wrap"><table class="paytable"><thead><tr><th>Date</th><th>Reason</th><th>Post</th><th>Scheduled hrs</th><th>Paid leave hrs</th><th>Status</th></tr></thead><tbody>'+events.map(row).join('')+'</tbody></table></div><p class="muted">Each recorded shift portion is listed. Linked shifts may appear on separate rows. Scheduled absence hours are not additional worked hours. Paid leave is counted only where approved and reflected in payroll totals above.</p>';
}
export function personalHoursHtml(week,name){const h=week.hours||{};return '<h2>My hours · '+esc(name)+'</h2><p class="muted">Payroll week: W-E '+week.end.slice(5,7)+'-'+week.end.slice(8,10)+'-'+week.end.slice(0,4)+(week.isTest?' · TEST — excluded from payroll':'')+'</p><div class="guard-hour-cards">'+[['Worked hours',h.worked],['OT hours',h.overtime],['Paid leave',h.paidLeave],['Adjustments',h.adjustments],['Total paid hours',h.payable]].map(([label,n])=>'<div><span>'+label+'</span><b>'+num(n)+' hrs</b></div>').join('')+'</div>'+((h.transferredIn||h.transferredOut)?'<p class="muted">'+num(h.transferredIn)+' hrs from other weeks · '+num(h.transferredOut)+' hrs counted in other weeks.</p>':'')+'<p class="muted">Paid leave is separate from worked hours and OT. OT is already included in worked hours.</p><h3>Absences &amp; leave recorded this week</h3>'+absenceDetailsHtml(week);}
