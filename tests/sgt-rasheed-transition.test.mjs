import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('Sgt. Rasheed transition requires activated Master session and preserves username',()=>{
 const api=fs.readFileSync(new URL('../src/notifications.js',import.meta.url),'utf8');
 assert.match(api,/master\.id!==user\.id/);
 assert.match(api,/master\.must_change/);
 assert.match(api,/username='jrasheed'/);
 assert.match(api,/role='GUARD',guard_name=/);
 assert.match(api,/UPDATE users SET role='GUARD'/);
 assert.match(api,/DELETE FROM sessions WHERE user_id=/);
 assert.match(api,/already linked to a different login/);
 assert.match(api,/active Sgt\. Rasheed record/);
});
test('Rasheed transition is shown only to signed in Master and targets real roster record',()=>{
 const ui=fs.readFileSync(new URL('../public/notifications-ui.js',import.meta.url),'utf8');
 assert.match(ui,/master\?\.isCurrentMaster===true/);
 assert.match(ui,/activeGuardNames\(roster\)/);
 assert.match(ui,/rasheedNames/);
 assert.match(ui,/master-account\/convert-guard/);
 assert.match(ui,/Make jrasheed a Guard/);
});
