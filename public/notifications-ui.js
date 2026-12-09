import {api} from './api.js';
import {activeGuardNames} from './staff-model.js';

const byId=id=>document.getElementById(id);
const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let currentCount=0;
let config=null;
let options=null;
let notificationList=[];
let onOpenAccounts=()=>{};
let onOpenRequests=()=>{};
const timeLabel=value=>{const d=new Date(value);return Number.isNaN(d.valueOf())?String(value||''):d.toLocaleString();};

function renderBell(){
 const root=byId('notificationMount');if(!root)return;
 root.innerHTML='<details id="notificationMenu" class="notification-menu"><summary class="notification-bell" aria-label="Request notifications">🔔 <span id="notificationCount" class="notification-count">'+currentCount+'</span></summary><div class="notification-tray"><div class="notification-tray-head"><b>Requests requiring review</b><button type="button" id="notificationRefresh">Refresh</button></div><div id="notificationItems"></div><button type="button" id="notificationAll" class="primary">Open Requests &amp; Switches</button></div></details>';
 byId('notificationRefresh').onclick=()=>refreshNotifications();
 byId('notificationAll').onclick=()=>{byId('notificationMenu').open=false;onOpenRequests();};
 renderBellItems();
}
function renderBellItems(){
 const root=byId('notificationItems');if(!root)return;
 root.innerHTML=!notificationList.length?'<p class="muted">No requests are waiting for review.</p>':notificationList.map(r=>'<button type="button" class="notification-item" data-notification-open="'+escapeHtml(r.id)+'"><b>'+escapeHtml(r.label)+'</b><span>'+escapeHtml(r.name)+(r.hours!=null?' · '+escapeHtml(r.hours)+' hours':'')+'</span><small>'+escapeHtml(r.date||'')+' · '+escapeHtml(timeLabel(r.submitted))+'</small></button>').join('');
 root.querySelectorAll('[data-notification-open]').forEach(button=>button.onclick=()=>{byId('notificationMenu').open=false;onOpenRequests();});
}
function renderSettings(){
 const root=byId('staffNotificationCenter');if(!root||!config)return;
 const master=config.master||null,settings=config.settings||{};
 const isAdmin=options?.role==='ADMIN';
 const roster=window.scheduleApp?.getWorkspace?.()||{};
 const rasheedNames=activeGuardNames(roster).filter(name=>/rasheed/i.test(name));
 const canConvert=master?.isCurrentMaster===true;
 const active=master&&!master.disabled;
 root.innerHTML='<div class="notification-dashboard">'+
  '<section class="notification-card notification-master"><div class="notification-title"><span>♛</span><h3>Master Admin Login</h3></div>'+
  (master?'<p><b>Master Admin</b> · '+(active?'Active':'Disabled')+'</p><p>Username: <strong>'+escapeHtml(master.username)+'</strong></p><p class="muted">Separate Master login, independent of every guard or manager account. Passwords are never displayed.</p>'+
  (isAdmin?'<button type="button" id="notificationManageMaster">Manage / reset Master password</button>':''):
  '<p class="muted">No separate Master Admin account has been created. Existing guard, Admin and Manager logins remain unchanged.</p>'+
  (isAdmin?'<form id="createMasterLogin"><label>Master username<input id="newMasterUsername" autocomplete="off" required minlength="3" maxlength="100" placeholder="security.master"></label><label>Temporary Master password<input id="newMasterPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="128" placeholder="At least 10 characters"></label><button type="submit" class="primary">Create separate Master login</button><p class="muted">The Master account is an additional Admin login with no guard schedule assignment. Its password must be changed at first sign-in. Keep credentials private.</p><p id="masterCreateStatus" role="status"></p></form>':'<p class="muted">Only an Admin can create the Master login.</p>'))+'</section>'+
  (canConvert?'<section class="notification-card"><div class="notification-title"><span>🛡️</span><h3>Sgt. Rasheed · Guard Login</h3></div><p class="muted">Keep the username <b>jrasheed</b> and its current password. Change only the account role to Guard, linked to the existing Sgt. Rasheed schedule. Other Admin and Manager logins are unchanged.</p>'+
  (rasheedNames.length?'<form id="convertJrasheed"><label>Existing staff name<select id="jrasheedGuardName" required>'+rasheedNames.map(name=>'<option value="'+escapeHtml(name)+'">'+escapeHtml(name)+'</option>').join('')+'</select></label><button class="primary" type="submit">Make jrasheed a Guard</button><p id="convertJrasheedStatus" role="status" class="muted"></p></form>':'<p class="muted">Add Sgt. Rasheed to the active Staff roster before changing the login.</p>')+'</section>':'')+
  '<section class="notification-card"><div class="notification-title"><span>🔔</span><h3>Notification Settings</h3></div>'+
  '<p class="muted">New missing-hours, vacation and switch requests appear in the review queue.</p>'+
  '<form id="notificationSettingsForm"><label class="notification-switch"><input id="notificationInApp" type="checkbox" '+(settings.inAppEnabled?'checked':'')+' '+(!isAdmin?'disabled':'')+'> In-app request bell and pending count</label>'+
  '<label class="notification-switch"><input id="notificationEmail" type="checkbox" '+(settings.emailEnabled?'checked':'')+' '+(!isAdmin?'disabled':'')+'> Email alerts for newly submitted requests</label>'+
  '<label>Email recipients (Master Admin, Admins and Managers)<textarea id="notificationRecipients" rows="2" placeholder="master@example.com, manager@example.com" '+(!isAdmin?'disabled':'')+'>'+escapeHtml((settings.recipients||[]).join(', '))+'</textarea></label>'+
  '<p class="muted">Email delivery: '+(config.emailRelayConfigured?'Relay connected':'Not configured yet — set MAIL_WEBHOOK_URL and MAIL_RELAY_TOKEN in Cloudflare')+'. In-app requests remain available even without email.</p>'+
  (isAdmin?'<button type="submit" class="primary">Save notification settings</button>':'')+'<p id="notificationSettingsResult" class="muted" role="status"></p></form></section>'+
  '<section class="notification-card"><div class="notification-title"><span>📋</span><h3>Pending Requests</h3></div>'+
  '<div class="notification-big-count">'+currentCount+'</div><p class="muted">Requests waiting for an Admin or Manager to review.</p><button type="button" id="notificationReviewRequests">Review requests</button></section></div>';
 if(isAdmin){
  if(canConvert&&byId('convertJrasheed'))byId('convertJrasheed').onsubmit=async event=>{
   event.preventDefault();
   if(!confirm('Convert jrasheed from Admin to Guard for '+byId('jrasheedGuardName').value+'? The existing password will stay unchanged and Admin sessions will be signed out.'))return;
   const status=byId('convertJrasheedStatus');status.textContent='Checking and updating account…';
   try{
    const result=await api('/api/master-account/convert-guard',{method:'POST',body:JSON.stringify({guardName:byId('jrasheedGuardName').value,confirm:'CONVERT-JRASHEED'})});
    status.textContent=result.username+' is now a Guard linked to '+result.guardName+'.';
    config=await api('/api/notification-settings');
   }catch(e){status.textContent=e.message;status.className='error';}
  };
  if(master)byId('notificationManageMaster').onclick=()=>onOpenAccounts(master.username);
  else byId('createMasterLogin').onsubmit=async event=>{
   event.preventDefault();
   const message=byId('masterCreateStatus');message.className='muted';message.textContent='Creating Master login…';
   try{
    await api('/api/master-account',{method:'POST',body:JSON.stringify({username:byId('newMasterUsername').value,password:byId('newMasterPassword').value})});
    message.textContent='Master login created. Its temporary password must be changed at first sign-in.';
    config=await api('/api/notification-settings');renderSettings();
   }catch(e){message.className='error';message.textContent=e.message;}
  };
  byId('notificationSettingsForm').onsubmit=async event=>{
   event.preventDefault();const message=byId('notificationSettingsResult');message.textContent='Saving…';
   try{
    const r=await api('/api/notification-settings',{method:'PATCH',body:JSON.stringify({inAppEnabled:byId('notificationInApp').checked,emailEnabled:byId('notificationEmail').checked,recipients:byId('notificationRecipients').value})});
    config={...config,...r};message.textContent='Settings saved. Changes apply to new submissions.';
   }catch(e){message.textContent=e.message;message.className='error';}
  };
 }
 byId('notificationReviewRequests').onclick=()=>onOpenRequests();
}
export async function refreshNotifications(){
 try{
  const result=await api('/api/notifications');currentCount=result.count||0;notificationList=result.items||[];if(byId('notificationMount'))byId('notificationMount').hidden=result.enabled===false;
  // The outstanding count is a pending-action count, not an unread-message count.
  const badge=byId('notificationCount');if(badge)badge.textContent=String(currentCount);
  renderBellItems();
  if(byId('staffNotificationCenter')&&config)renderSettings();
 }catch(e){const root=byId('notificationItems');if(root)root.textContent='Could not load requests: '+e.message;}
}
export async function initManagerNotifications({role,openAccounts,openRequests}){
 options={role};onOpenAccounts=openAccounts;onOpenRequests=openRequests;
 renderBell();
 try{config=await api('/api/notification-settings');renderSettings();}catch(e){const target=byId('staffNotificationCenter');if(target)target.textContent='Notification settings unavailable: '+e.message;}
 await refreshNotifications();
 // A slow poll avoids extra calls during schedule edits; manual refresh is always available.
 setInterval(()=>{if(!document.hidden)refreshNotifications();},60000);
}
