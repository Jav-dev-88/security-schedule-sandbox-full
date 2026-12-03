const $=id=>document.getElementById(id);
const escapeHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let data,shown='mine';
const token=location.hash.replace(/^#/,''); // Fragment is never included in HTTP requests; retain for bookmarks.
const t=n=>{const v=((Number(n)||0)%1440+1440)%1440;return String(Math.floor(v/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0')};
async function refresh(){if(!/^[a-f0-9]{64}$/.test(token)){$('status').textContent='This link is invalid. Ask your manager to create a new one.';return}
$('status').textContent='Loading schedule…';try{const response=await fetch('/api/guard-links/view',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token}),cache:'no-store'});const result=await response.json();if(!response.ok)throw Error(result.error||'Unable to open link.');
data=result;$('subtitle').textContent=result.guardName+' · Private, read-only schedule';$('week').replaceChildren(...result.weeks.map(w=>new Option('W-E '+w.end,w.end)));$('week').value=result.activeWeek&&result.weeks.some(w=>w.end===result.activeWeek)?result.activeWeek:result.weeks[0]?.end;$('status').textContent='';render();}catch(e){$('status').textContent=e.message;$('content').replaceChildren()}}
function render(){if(!data)return;const w=data.weeks.find(x=>x.end===$('week').value);if(!w){$('content').innerHTML='<div class="empty">No weeks saved.</div>';return}
if(shown==='mine'){$('content').innerHTML='<h2>My Shifts</h2>'+(!w.shifts.length?'<div class="empty">No shifts assigned this week.</div>':w.shifts.map(s=>'<div class="shift"><div><b>'+escapeHtml(w.dates[s.day]||'')+'</b><div>'+escapeHtml(s.post)+'</div></div><strong>'+t(s.start)+' – '+t(s.end)+'</strong></div>').join(''))+'<p class="muted">My scheduled shifts only. Contact your manager about missing or changed hours.</p>';return}
const days=['MON','TUE','WED','THU','FRI','SAT','SUN'];
let html='<h2>Full Weekly Schedule</h2><div class="scroll"><table><thead><tr><th>Platoon / Post / Hours</th>'+days.map((d,i)=>'<th>'+d+'<br>'+escapeHtml(w.dates[i]||'')+'</th>').join('')+'</tr></thead><tbody>';
for(const r of w.schedule){html+='<tr><th>P'+escapeHtml(r.p)+' · '+escapeHtml(r.post)+'<br>'+t(r.start)+' – '+t(r.end)+'</th>';for(const cell of r.cells){const items=Array.isArray(cell)?cell:[];const isMine=items.some(s=>s.guard===data.guardName);html+='<td'+(isMine?' class="minecell"':'')+'>'+(items.length?items.map(s=>'<div class="slot">'+escapeHtml(s.guard||'OPEN')+'<br>'+t(s.start)+'–'+t(s.end)+'</div>').join(''):'OPEN')+'</td>'}html+='</tr>'}
$('content').innerHTML=html+'</tbody></table></div><p class="muted">View only · Highlighted shifts are yours. No payroll or personal leave information is shown for other guards.</p>'}
$('mine').onclick=()=>{shown='mine';$('mine').classList.add('active');$('full').classList.remove('active');render()};
$('full').onclick=()=>{shown='full';$('full').classList.add('active');$('mine').classList.remove('active');render()};
$('week').onchange=render;$('refresh').onclick=refresh;$('print').onclick=()=>window.print();refresh();
