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
 assert.deepEqual(Object.keys(result.weeks[0].rows[0]).sort(),['days','end','platoon','post','start']);
 assert.ok(result.weeks[0].rows[0].days[0].includes('Alice'));
 assert.deepEqual(result.weeks[0].rows[0].days[1],['OPEN']);
 assert.doesNotMatch(JSON.stringify(result),/555-000|secret|payrollTransfers|staffProfiles/);
});

test('public view hides historical weeks and private metadata', () => {
 const result=publicSchedule({settings:{title:'Building'},weeks:{'2020-01-05':{}}});
 assert.deepEqual(result.weeks,[]);
});
