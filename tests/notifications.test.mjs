import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseNotificationSettings,validateNotificationSettings,requestKinds} from '../src/notifications.js';

test('notification settings are off for email by default and do not expose unexpected data',()=>{
 assert.deepEqual(parseNotificationSettings(''),{inAppEnabled:true,emailEnabled:false,recipients:[]});
 assert.deepEqual(parseNotificationSettings('not-json'),{inAppEnabled:true,emailEnabled:false,recipients:[]});
 assert.equal(requestKinds.MISSING_HOURS,'Missing hours');
});
test('notification recipients are validated, deduplicated and capped',()=>{
 assert.deepEqual(validateNotificationSettings({inAppEnabled:true,emailEnabled:true,recipients:'Admin@Example.com;manager@example.com,admin@example.com'}),{
  inAppEnabled:true,emailEnabled:true,recipients:['admin@example.com','manager@example.com']
 });
 assert.throws(()=>validateNotificationSettings({recipients:'not an email'}),/valid notification email/);
 assert.throws(()=>validateNotificationSettings({recipients:Array.from({length:21},(_,i)=>'a'+i+'@example.com').join(',')}),/20/);
});
test('the manager UI contains a bell, Master Admin card and saveable settings',()=>{
 const page=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const ui=fs.readFileSync(new URL('../public/notifications-ui.js',import.meta.url),'utf8');
 assert.match(page,/id="notificationMount"/);
 assert.match(page,/id="staffNotificationCenter"/);
 assert.match(ui,/Master Admin Login/);
 assert.match(ui,/\/api\/notification-settings/);
 assert.match(ui,/\/api\/notifications/);
});
test('existing request submissions are connected to in-app and email notifications',()=>{
 const worker=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 const submissions=fs.readFileSync(new URL('../src/submissions.js',import.meta.url),'utf8');
 const moves=fs.readFileSync(new URL('../src/vacation-move-api.js',import.meta.url),'utf8');
 const relay=fs.readFileSync(new URL('../integrations/EmailRelay.gs',import.meta.url),'utf8');
 assert.match(worker,/notificationApi\(/);
 assert.match(worker,/await notify\(\{id,kind:b.kind/);
 assert.match(submissions,/await notify\(\{id,kind:b.kind/);
 assert.match(moves,/await notify\(\{id,kind:'VACATION_MOVE'/);
 assert.match(relay,/if\(data.pdfBase64\)options.attachments/);
});
