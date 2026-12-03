import test from 'node:test';
import assert from 'node:assert/strict';
import {guardAllowed} from '../src/worker.js';
import {activeGuardNames,removeGuard,restoreGuard} from '../public/staff-model.js';

const schedule={rows:[{id:'x',p:2,post:'Lobby',start:510,end:900,guards:['Former Guard','Active Guard','','','','','']}],plans:{},overrides:{},events:[]};
const workspace=()=>({staff:['Active Guard'],temporaryStaff:['Floater'],inactiveStaff:['Former Guard'],master:schedule,weeks:{'2026-12-06':schedule}});
test('historical schedule does not authorize removed guard login',()=>{
 const w=workspace();
 assert.equal(guardAllowed(w,'Former Guard'),false);
 assert.equal(guardAllowed(w,'former guard'),false);
 assert.equal(guardAllowed(w,'Active Guard'),true);
 assert.equal(guardAllowed(w,'Floater'),true);
 assert.equal(guardAllowed(w,'Unknown Guard'),false);
 assert.ok(!activeGuardNames(w).includes('Former Guard'));
});
test('removal blocks login eligibility without deleting saved schedules, restoration allows it',()=>{
 let w=workspace();w.inactiveStaff=[];
 w=removeGuard(w,'Active Guard');
 assert.equal(guardAllowed(w,'Active Guard'),false);
 assert.equal(w.weeks['2026-12-06'].rows[0].guards[1],'Active Guard');
 w=restoreGuard(w,'Active Guard');
 assert.equal(guardAllowed(w,'Active Guard'),true);
});
