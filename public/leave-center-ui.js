import {api} from './api.js';
const byId=id=>document.getElementById(id);
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const leaveTypes=[
 ['VACATION','Vacation','calendar-days'],['CLINIC','Clinic Day','stethoscope'],
 ['BEREAVEMENT','Bereavement','heart'],['JURY_DUTY','Jury Duty','landmark'],
 ['PERSONAL','Personal','user'],['HOLIDAY','Holiday','sun'],
 ['UNPAID','Unpaid','calendar-x'],['SICK','Sick Leave','heart-pulse'],
 ['LOA','Leave of Absence','briefcase'],['EMERGENCY','Emergency','alert-circle'],
 ['COMP_DAY','Compensatory Day','calendar-check'],['OTHER','Other','ellipsis']
];
const labelFor=kind=>leaveTypes.find(x=>x[0]===kind)?.[1]||kind;
let guardInitialized=false;
export function initGuardLeaveCenter(){
 const root=byId('guardLeaveCenter');if(!root||guardInitialized)return;
 guardInitialized=true;
 root.innerHTML='<header class="request-center-heading"><div><h2>Guard Request Center</h2><p>Request time off, clinic days, jury duty, personal days, and more.</p></div><a href="#guardRequestsPanel">My requests & status</a></header>'+
 '<div class="request-center-tiles" role="group" aria-label="Time off request type">'+leaveTypes.map(([value,label])=>'<button type="button" class="request-center-tile" data-kind="'+value+'" aria-pressed="'+(value==='VACATION'?'true':'false')+'">'+esc(label)+'</button>').join('')+'</div>'+
 '<div class="request-center-grid"><form id="newLeaveRequest" class="request-center-form"><h3 id="leaveRequestHeading">Request Vacation</h3>'+
 '<label>First day<input id="leaveStart" type="date" required></label><label>Last day<input id="leaveEnd" type="date" required></label>'+
 '<label class="request-center-check"><input type="checkbox" id="leavePartial"> Partial day (single date)</label>'+
 '<div id="leavePartTimes" class="request-center-time" hidden><label>Start<input id="leaveStartTime" type="time"></label><label>End<input id="leaveEndTime" type="time"></label></div>'+
 '<label id="leaveOtherLabel" hidden>Specify other leave type<input id="leaveOtherReason" maxlength="80"></label>'+
 '<label>Additional information (optional)<textarea id="leaveNote" rows="3" maxlength="500" placeholder="Add details for your manager"></textarea></label>'+
 '<p class="request-center-explain">Submitting does not change your schedule or guarantee paid leave. Admin/Manager approval is required. Approved requests also require schedule and coverage review.</p>'+
 '<button type="submit" class="primary">Submit request</button><p id="leaveRequestFeedback" role="status"></p></form>'+
 '<aside class="request-center-history"><div class="request-center-heading"><h3>My Time-Off Requests</h3><button type="button" id="leaveRefresh">Refresh</button></div><div id="leaveHistory">Loading…</div></aside></div>';
 let selected='VACATION';
 const selectKind=kind=>{
  selected=kind;
  root.querySelectorAll('[data-kind]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.kind===kind)));
  byId('leaveRequestHeading').textContent='Request '+labelFor(kind);
  byId('leaveOtherLabel').hidden=kind!=='OTHER';
  byId('leaveOtherReason').required=kind==='OTHER';
 };
 root.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>selectKind(b.dataset.kind));
 const partial=()=>{
  const checked=byId('leavePartial').checked;
  byId('leavePartTimes').hidden=!checked;
  byId('leaveStartTime').required=checked;
  byId('leaveEndTime').required=checked;
  if(checked&&byId('leaveStart').value)byId('leaveEnd').value=byId('leaveStart').value;
 };
 byId('leavePartial').onchange=partial;
 byId('leaveStart').onchange=()=>{byId('leaveEnd').min=byId('leaveStart').value;if(byId('leavePartial').checked)byId('leaveEnd').value=byId('leaveStart').value;};
 byId('leaveRefresh').onclick=()=>loadGuardLeaveRequests();
 byId('newLeaveRequest').onsubmit=async event=>{
  event.preventDefault();const feedback=byId('leaveRequestFeedback');feedback.textContent='Submitting…';
  try{
   const payload={kind:selected,from:byId('leaveStart').value,to:byId('leaveEnd').value,partial:byId('leavePartial').checked,startTime:byId('leaveStartTime').value,endTime:byId('leaveEndTime').value,note:byId('leaveNote').value,otherReason:byId('leaveOtherReason').value};
   await api('/api/leave-requests',{method:'POST',body:JSON.stringify(payload)});
   feedback.textContent='Request submitted. Your manager will review it.';
   byId('leaveNote').value='';
   await loadGuardLeaveRequests();
  }catch(e){feedback.textContent=e.message;feedback.className='error';}
 };
}
export async function loadGuardLeaveRequests(){
 if(!byId('leaveHistory'))return;
 try{
  const {requests=[]}=await api('/api/leave-requests');
  byId('leaveHistory').innerHTML=requests.length?requests.map(r=>{
   const p=r.payload||{};
   return '<div class="request-center-history-item"><strong>'+esc(labelFor(r.kind))+(p.otherReason?' · '+esc(p.otherReason):'')+'</strong>'+
   '<span>'+esc(p.from)+(p.to!==p.from?' to '+esc(p.to):'')+(p.partial?' · '+esc(p.startTime)+'–'+esc(p.endTime):'')+'</span>'+
   '<span class="request-center-status" data-status="'+esc(r.status)+'">'+esc(r.status)+'</span>'+
   (r.decision_note?'<small>Manager note: '+esc(r.decision_note)+'</small>':'')+
   (r.status==='APPROVED'?'<small>Approved — coverage and payroll handled separately by management.</small>':'')+
   (r.status==='PENDING'?'<button type="button" data-cancel-leave="'+esc(r.id)+'">Cancel request</button>':'')+'</div>';
  }).join(''):'<p class="muted">You have not submitted any time-off requests yet.</p>';
  byId('leaveHistory').querySelectorAll('[data-cancel-leave]').forEach(button=>button.onclick=async()=>{
   if(!confirm('Cancel this pending request?'))return;
   try{await api('/api/leave-requests/'+button.dataset.cancelLeave,{method:'PATCH',body:JSON.stringify({action:'CANCEL'})});await loadGuardLeaveRequests();}
   catch(e){byId('leaveRequestFeedback').textContent=e.message;}
  });
 }catch(e){byId('leaveHistory').textContent='Unable to load requests: '+e.message;}
}
export function managerLeaveRequestHtml(requests){
 if(!requests.length)return '<p class="muted">No time-off requests in this category.</p>';
 return requests.map(r=>{
  const p=r.payload||{};
  return '<div class="manage-card request-center-manager-card"><div><b>'+esc(r.requester_name)+'</b> · '+esc(labelFor(r.kind))+(p.otherReason?' ('+esc(p.otherReason)+')':'')+'</div>'+
  '<p>'+esc(p.from)+' to '+esc(p.to)+(p.partial?' · '+esc(p.startTime)+'–'+esc(p.endTime):'')+' · '+esc(p.days)+' day(s)</p>'+
  ((p.weeks||[]).length?'<p>Schedule weeks: '+p.weeks.map(w=>'W-E '+esc(w.weekEnding)+' ('+esc(w.days)+' days)').join(' · ')+'</p>':'')+
  (r.source==='PUBLIC'?'<p class="muted">Submitted without guard sign-in</p>':'')+
  (p.note?'<p>Guard note: '+esc(p.note)+'</p>':'')+
  '<p class="request-status">Status: '+esc(r.status)+(r.decision_note?' · Manager note: '+esc(r.decision_note):'')+'</p>'+
  (r.status==='PENDING'?'<p class="muted">Review staffing and coverage before approving. Approval does not automatically pay hours or edit the weekly schedule.</p>'+
   '<div class="toolbar"><button class="primary" type="button" data-leave-decision="APPROVE" data-id="'+esc(r.id)+'">Approve</button><button type="button" data-leave-decision="DENY" data-id="'+esc(r.id)+'">Deny</button></div>':'')+'</div>';
 }).join('');
}
export function wireManagerLeaveDecisions(container,onComplete,onError){
 container.querySelectorAll('[data-leave-decision]').forEach(button=>button.onclick=async()=>{
  const action=button.dataset.leaveDecision;
  const note=prompt(action==='APPROVE'?'Decision / coverage note (optional):':'Reason for denial (optional):');
  if(note===null)return;
  button.disabled=true;
  try{
   await api('/api/leave-requests/'+button.dataset.id,{method:'PATCH',body:JSON.stringify({action,note})});
   await onComplete();
  }catch(e){button.disabled=false;onError(e);}
 });
}
