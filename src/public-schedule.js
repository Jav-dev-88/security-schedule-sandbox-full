import {ledger,orderedGroups} from '../public/editor-model.js';
import {assignmentClassifier} from '../public/assignment-status.js';
import {datesForWeek} from '../public/workspace-model.js';

// Read-only projection of the SAME saved weekly state and shift classification
// that the manager Weekly Schedule renders. Never send raw workspaces, payroll,
// attendance, leave requests, contact details, account data or notes.
const clock=value=>{
 const n=Number(value);
 return Number.isFinite(n)?String(Math.floor(((n%1440)+1440)%1440/60)).padStart(2,'0')+':'+String(((n%60)+60)%60).padStart(2,'0'):'';
};
const safeLabel=value=>String(value??'').slice(0,100);
function publicCell(shifts,row){
 // Same distinction as public/app.js render(): no segments = Blank shift;
 // a visible unstaffed segment = Open — needs coverage.
 if(!shifts.length)return [{label:'Blank shift',status:'blank'}];
 return shifts.map(shift=>({
  label:shift.guard?safeLabel(shift.guard):'Open — needs coverage',
  status:!shift.guard?'open':shift.isCoverage?'coverage':'assigned',
  // Show time only when the assigned segment differs from the row.
  time:shift.start!==row.start||shift.end!==row.end?clock(shift.start)+'–'+clock(shift.end):'',
  holiday:!!shift.paidHoliday
 }));
}
function displayWeek(end,state,master){
 const classify=assignmentClassifier(master||null,state);
 const rows=orderedGroups(state,ledger(state).map(classify)).filter(row=>[1,2,3].includes(row.p)).map(row=>({
  platoon:row.p,
  post:safeLabel(row.post),
  start:clock(row.start),
  end:clock(row.end),
  hours:((row.end-row.start)/60).toFixed(2),
  days:row.cells.map(cells=>publicCell(cells,row))
 }));
 return {end,dates:datesForWeek(end),rows};
}
function localToday(){
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const get=key=>parts.find(p=>p.type===key)?.value;
 return [get('year'),get('month'),get('day')].join('-');
}
export function publicSchedule(workspace,requestedWeek=''){
 // Return the complete archive of saved week-ending dates, but render only the
 // chosen week's read-only assignments to keep old archives fast on iPads.
 const availableWeeks=Object.keys(workspace.weeks||{}).sort((a,b)=>b.localeCompare(a));
 const today=localToday();
 const chosen=availableWeeks.includes(requestedWeek)?requestedWeek:
  availableWeeks.filter(end=>end>=today).sort()[0]||availableWeeks[0]||'';
 return {
  title:safeLabel(workspace.settings?.title||'Security Operations'),
  updated:'latest saved schedule',
  availableWeeks,
  weeks:chosen?[displayWeek(chosen,workspace.weeks[chosen],workspace.master)]:[]
 };
}
