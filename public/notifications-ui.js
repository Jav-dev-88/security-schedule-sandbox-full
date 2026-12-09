import {api} from './api.js';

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
 const active=master&&!master.disabled;
 root.innerHTML='<div class="notification-dashboard">'+
  '<section class="notification-card notification-master"><div class="notification-title"><span>♛</span><h3>Master Admin Login</h3></div>'+
  (master?'<p><b>'+escapeHtml(master.name)+'</b> · '+(active?'Active':'Disabled')+'</p><p>Username: <strong>'+escapeHtml(master.username)+'</strong></p><p class="muted">Primary Admin account · full administrative access. Passwords are never displayed.</p>':'<p class="muted">No primary Admin account has been created yet.</p>')+
  (isAdmin?'<button type="button" id="notificationManageMaster">Manage account / reset password</button>':'<p class="muted">Only an Admin can change account details.</p>')+'</section>'+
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
  byId('notificationManageMaster').onclick=()=>onOpenAccounts(master?.username||'');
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
