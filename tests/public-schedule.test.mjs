import test from 'node:test';
import assert from 'node:assert/strict';
import {publicSchedule} from '../src/public-schedule.js';

test('public view exposes only the read-only schedule fields', () => {
 const farFuture='2099-12-27'; // Sunday
 const workspace={
  settings:{title:'Security Operations'},
  staffProfiles:{Alice:{phone:'555-000-0000'}},
  payrollTransfers:[{secret:'private'}],
  vacations:[{private:'leave'}],
  weeks:{[farFuture]:{
   version:2,
   rows:[{id:'post1',p:1,post:'Lobby',start:1380,end:1860,guards:['Alice','','','Bob','','',''],open:[false,true,true,false,true,true,true]}],
   plans:{},overrides:{},events:[],adjustments:[{secret:'pay'}]
  }}
 };
 const result=publicSchedule(workspace);
 assert.deepEqual(Object.keys(result).sort(),['title','updated','weeks']);
 assert.equal(result.weeks.length,1);
 assert.deepEqual(Object.keys(result.weeks[0]).sort(),['dates','end','rows']);
 assert.deepEqual(Object.keys(result.weeks[0].rows[0]).sort(),['days','end','hours','platoon','post','start']);
 assert.deepEqual(result.weeks[0].rows[0].days[0],[{label:'Alice',status:'assigned',time:'',holiday:false}]);
 assert.deepEqual(result.weeks[0].rows[0].days[1],[{label:'Open — needs coverage',status:'open',time:'',holiday:false}]);
 assert.doesNotMatch(JSON.stringify(result),/555-000|secret|payrollTransfers|staffProfiles/);
});

test('public view hides historical weeks and private metadata', () => {
 const result=publicSchedule({settings:{title:'Building'},weeks:{'2020-01-05':{}}});
 assert.deepEqual(result.weeks,[]);
});

test('public schedule matches saved weekly Blank shift versus OPEN',()=>{
 const end='2099-12-27';
 const base={id:'post1',post:'Lobby',p:2,start:510,end:900,guards:['Alice','','','','','',''],open:[false,false,true,false,false,false,false]};
 const workspace={master:{rows:[base],plans:{},overrides:{},events:[]},weeks:{[end]:{rows:[base],plans:{},overrides:{},events:[]}}};
 const row=publicSchedule(workspace).weeks[0].rows[0];
 assert.equal(row.days[0][0].label,'Alice');
 assert.equal(row.days[1][0].label,'Blank shift');
 assert.equal(row.days[1][0].status,'blank');
 assert.equal(row.days[2][0].label,'Open — needs coverage');
 assert.equal(row.days[2][0].status,'open');
});
test('public schedule mirrors saved changes without editing the weekly source',()=>{
 const end='2099-12-27',row={id:'post1',post:'Desk',p:1,start:1380,end:1860,guards:['Alice','','','','','',''],open:Array(7).fill(false)};
 const w={master:{rows:[structuredClone(row)],plans:{},overrides:{},events:[]},weeks:{[end]:{rows:[row],plans:{},overrides:{},events:[]}}};
 assert.equal(publicSchedule(w).weeks[0].rows[0].days[0][0].label,'Alice');
 w.weeks[end].rows[0].guards[0]='Bob';
 assert.equal(publicSchedule(w).weeks[0].rows[0].days[0][0].label,'Bob');
 assert.equal(w.master.rows[0].guards[0],'Alice');
});
