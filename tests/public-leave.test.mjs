import test from 'node:test';import assert from 'node:assert/strict';import {weekBreakdown} from '../src/public-leave.js';
test('public leave splits Monday-to-Sunday weeks at Sunday',()=>{assert.deepEqual(weekBreakdown('2026-12-18','2026-12-23'),[{weekEnding:'2026-12-20',days:3},{weekEnding:'2026-12-27',days:3}]);});
test('same-week seven days ends on Sunday',()=>{assert.deepEqual(weekBreakdown('2026-12-14','2026-12-20'),[{weekEnding:'2026-12-20',days:7}]);});
test('one-day Monday belongs to the following Sunday',()=>{assert.deepEqual(weekBreakdown('2026-12-21','2026-12-21'),[{weekEnding:'2026-12-27',days:1}]);});
