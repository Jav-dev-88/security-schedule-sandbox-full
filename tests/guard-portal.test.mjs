import test from 'node:test';import assert from 'node:assert/strict';import {fullScheduleHtml,personalHoursHtml} from '../public/guard-portal.js';import {guardView,newWorkspace} from '../src/domain.js';
test('Full guard schedule highlights only own shifts; My shifts hides other names and personal hours remain private',()=>{const w=newWorkspace(),end=w.activeWeek;w.weeks[end]={rows:[{id:'a',post:'Dock <safe>',p:2,start:420,end:900,guards:['Assouman','','','','','',''],billable:true},{id:'b',post:'Lobby',p:3,start:900,end:1380,guards:['','Other Guard','','','','',''],billable:false}],plans:{},overrides:{},events:[{guard:'Other Guard',day:1,start:900,end:1380,type:'Sick',payment:'PAID',paidHours:8,note:'private attendance detail'}]};const data=guardView(w,'Assouman'),week=data.weeks[0];assert.equal(week.hours.worked,8);assert.equal(week.hours.paidLeave,0);assert(!JSON.stringify(data).includes('private attendance detail'));assert(!JSON.stringify(week.schedule).includes('billable'));const full=fullScheduleHtml(week,'Assouman');assert(full.includes('Other Guard'));assert(full.includes('my-shift'));assert(full.includes('Dock &lt;safe&gt;'));const mine=fullScheduleHtml(week,'Assouman',{mine:true});assert(mine.includes('Assouman'));assert(!mine.includes('Other Guard'));assert(!fullScheduleHtml(week,'Assouman',{highlight:false}).includes('class="my-shift"'));assert(personalHoursHtml(week,'Assouman').includes('8.00 hrs'));assert(!personalHoursHtml(week,'Assouman').includes('Other Guard'));});

test('My hours displays own absence and leave history, payment status, and protects notes',()=>{
 const w=newWorkspace(),end=w.activeWeek;
 w.weeks[end]={rows:[{id:'a',post:'Lobby',p:2,start:510,end:900,guards:['','','','','','',''],billable:true}],plans:{},overrides:{},events:[
  {id:'s1',guard:'Assouman',day:0,post:'Lobby',start:510,end:900,type:'Sick',payment:'PAID',paidHours:6.5,note:'private note'},
  {id:'v1',guard:'Assouman',day:1,post:'Desk',start:900,end:1380,type:'Vacation',payment:'PENDING',paidHours:0,note:'private vacation note'},
  {id:'c1',guard:'Assouman',day:2,post:'Desk',start:900,end:1380,type:'Call-out',payment:'UNPAID',paidHours:0},
  {id:'o1',guard:'Other Guard',day:3,post:'Desk',start:900,end:1380,type:'Personal',payment:'PAID',paidHours:8,note:'other private info'}
 ]};
 const week=guardView(w,'Assouman').weeks[0],html=personalHoursHtml(week,'Assouman');
 assert.match(html,/Absences &amp; leave recorded this week/);
 assert.match(html,/Sick/);assert.match(html,/Vacation/);assert.match(html,/Call-out/);
 assert.match(html,/Pending \/ not yet paid/);assert.match(html,/Unpaid/);assert.match(html,/6\.50/);
 assert.doesNotMatch(html,/Other Guard|other private info|private vacation note|private note/);
});
test('My hours shows a clear empty absence state',()=>{
 const week={end:'2026-12-06',hours:{worked:8},attendance:[]};
 assert.match(personalHoursHtml(week,'Example'),/No sick, vacation, call-out, or other absence records/);
});
