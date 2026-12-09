import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
test('Staff dashboard creates a separate Master Admin account',()=>{
 const ui=fs.readFileSync(new URL('../public/notifications-ui.js',import.meta.url),'utf8');
 const api=fs.readFileSync(new URL('../src/notifications.js',import.meta.url),'utf8');
 assert.match(ui,/id="createMasterLogin"/);
 assert.match(ui,/id="newMasterUsername"/);
 assert.match(ui,/id="newMasterPassword"/);
 assert.match(ui,/api\/master-account/);
 assert.match(api,/INSERT INTO master_account/);
 assert.match(api,/INSERT INTO users/);
 assert.match(api,/guard_name,role/);
 assert.match(api,/must_change/);
 assert.match(api,/already exists/);
});
