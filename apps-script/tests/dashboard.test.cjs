const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture } = require('./helpers/backend-fixture.cjs');

function instrument(f) {
  const reads = [], locks = [], processing = [];
  const ss = f.context.SpreadsheetApp.getActiveSpreadsheet();
  const getSheet = ss.getSheetByName;
  ss.getSheetByName = name => {
    const sheet = getSheet(name);
    if (!sheet) return null;
    const getRange = sheet.getDataRange;
    sheet.getDataRange = () => ({ getValues() {
      reads.push(name);
      return getRange().getValues();
    } });
    return sheet;
  };
  const getLock = f.context.LockService.getScriptLock;
  f.context.LockService.getScriptLock = () => {
    const lock = getLock();
    locks.push(lock);
    return lock;
  };
  for (const name of ['slotList_', 'monthlyLogCompletionData_']) {
    const original = f.context[name];
    f.context[name] = (...args) => {
      processing.push({ name, locked: f.state().locked });
      return original(...args);
    };
  }
  return { reads, locks, processing };
}

const student = { action: 'getSlots', includeTracking: true };
const coach = { action: 'getCoachData', scheduleOnly: true };

test('two learners share one schedule read, with separate orders and no private history', () => {
  const f = fixture();
  for (const slotId of ['monthly', 'group']) assert.equal(f.run({ action: 'bookClass', slotId }).status, 'success');
  const rows = f.rows['預約名單'];
  rows[3][5] = '已完課';
  rows.push([0,'group','other','另一位',900,'預約成功','98765','other-booking','','a']);
  f.rows['訓練日誌'].push([0,'account','王小明','2026-12-01',1,0,0,0,0,0,0,0,0,'private-note','a']);
  f.rows['請假補課'] = [['編號']];
  const expected = f.students.map(s => f.run({ action: 'getStudentStats', studentId: s.id }).bookings);
  const { reads, locks, processing } = instrument(f);
  const start = f.network.length;
  const result = f.run(student);
  assert.equal(result.status, 'success', result.message);
  assert.deepEqual(result.tracking.map(g => g.studentId), ['a','b']);
  assert.deepEqual(result.tracking.map(g => g.bookings), expected);
  assert.deepEqual(result.tracking.map(g => g.bookings.length), [1,2]);
  assert(!JSON.stringify(result).match(/other-booking|private-note|bookingHistory|monthlyLeaves|98765/));
  assert(result.slots.every(slot => !slot.prices && slot.priceQuote));
  assert.equal(reads.length, new Set(reads).size);
  assert.equal(locks.length, 1);
  assert.equal(f.network.length - start, 2);
  assert.equal(processing.length, 2);
  assert(processing.every(item => !item.locked));
});

test('coach schedule includes live slot data, defers revenue and history, and releases the lock before processing', () => {
  const f = fixture();
  assert.equal(f.run({ action: 'bookClass', slotId: 'group' }).status, 'success');
  const expected = f.run({ action: 'getSlots' }, 'coach');
  const { reads, locks, processing } = instrument(f);
  const result = f.run(coach, 'coach');
  assert.equal(result.status, 'success', result.message);
  delete expected.securityVersion;
  assert.deepEqual(result.slotData, expected);
  assert.equal(result.bookings.length, 2);
  assert.equal(result.members.length, 3);
  assert.equal(result.paymentSummary, undefined);
  assert.equal(result.historicalBookings, undefined);
  assert.deepEqual(reads.sort(), ['可用時段','授課教練','會員資料','預約名單'].sort());
  assert.equal(locks.length, 1);
  assert.equal(processing.length, 2);
  assert(processing.every(item => !item.locked));
});

test('dashboard flags cannot change the actor, bypass account boundaries or skip a lock', () => {
  const f = fixture();
  assert.equal(f.run(coach).status, 'error');
  assert.equal(f.run({ ...student, lineId: 'other' }).status, 'error');
  assert.equal(f.run(student, 'expired').status, 'error');
  assert.equal(f.run(student, 'wrong-channel').status, 'error');
  assert.equal(f.state().sheetReads, 0);
  assert.equal(f.run({ ...student, lineId: 'account' }, 'coach').tracking.length, 2);
  assert.equal(f.run(student, 'fresh').status, 'error');
  const busy = fixture({ busy: true });
  assert.equal(busy.run(student).status, 'error');
  assert.equal(busy.run(coach, 'coach').status, 'error');
  assert.equal(busy.state().sheetReads, 0);
});

test('old clients retain regular response shapes and the member tab counts ID-based and legacy logs once', () => {
  const f = fixture();
  for (const token of ['user','coach']) assert.equal(f.run({ action: 'checkUser' }, token).dashboardVersion, 1);
  assert.equal(f.run({ action: 'getSlots' }).tracking, undefined);
  for (const [account, name, id] of [['account','王小明',''],['account','王小明','b'],['other','另一位','a']]) {
    f.rows['訓練日誌'].push([0,account,name,'2026-11-02',0,0,0,0,0,0,0,0,0,'',id]);
  }
  const expected = f.run({ action: 'getPaymentSummary', month: '2026-11' }, 'coach').paymentSummary;
  const { reads } = instrument(f);
  const full = f.run({ action: 'getCoachData' }, 'coach');
  assert.deepEqual(full.members.map(m => m.totalClasses), [1,1,1]);
  assert.deepEqual(full.paymentSummary, expected);
  assert.equal(full.slotData, undefined);
  assert.equal(new Set(reads).size, reads.length);
});

test('reopening course data reflects payments, capacity and completion without cross-request caching', () => {
  const f = fixture();
  const remaining = () => f.run(student).slots.find(slot => slot.id === 'group').remaining;
  assert.equal(remaining(), 5);
  const { reads } = instrument(f);
  assert.equal(f.run({ action: 'bookClass', slotId: 'group' }).status, 'success');
  for (const name of ['可用時段','預約名單']) assert.equal(reads.filter(key => key === name).length, 1);
  assert.equal(remaining(), 3);
  const order = f.run(student).tracking[0].bookings[0];
  assert.equal(f.run({ action: 'updatePayment', bookingId: order.bookingId, paymentCode: '12345' }).status, 'success');
  assert.equal(f.run(student).tracking[0].bookings[0].paymentCode, '12345');
  assert.equal(f.run({ action: 'bookClass', slotId: 'group' }).status, 'error');
  assert.equal(remaining(), 3);
});

test('schedule and student history agree on monthly progress, and expired empty slots stay hidden without writes', () => {
  const f = fixture();
  assert.equal(f.run({ action: 'bookClass', slotId: 'monthly' }).status, 'success');
  const order = f.rows['預約名單'][1];
  order[5] = '預約成功';
  f.rows['訓練日誌'][0][15] = '預約單號';
  f.rows['訓練日誌'].push([0,'account',order[3],'2026-12-01',1,0,0,0,0,0,0,0,0,'','a',order[7]]);
  f.rows['可用時段'][1][2] = '2026-10-01';
  const before = JSON.stringify(f.rows);
  const a = f.run(student), b = f.run(coach, 'coach');
  for (const data of [a, b.slotData]) assert(!data.slots.some(slot => slot.id === 'group'));
  const completion = a.tracking[0].bookings[0].monthlyCompletion;
  assert.deepEqual(completion.completedDates, ['2026-12-01']);
  assert.deepEqual(completion, b.bookings[0].monthlyCompletion);
  assert.deepEqual(completion, f.run({ action: 'getStudentStats', studentId: 'a' }).bookings[0].monthlyCompletion);
  assert.equal(JSON.stringify(f.rows), before);
});

test('only learners with monthly reservations need the log sheet for tracking', () => {
  const f = fixture();
  assert.equal(f.run({ action: 'bookClass', slotId: 'monthly' }, 'other').status, 'success');
  const { reads } = instrument(f);
  assert.equal(f.run(student).status, 'success');
  assert(!reads.includes('訓練日誌'));
  assert.equal(f.run(student, 'other').status, 'success');
  assert.equal(reads.filter(name => name === '訓練日誌').length, 1);
});

test('the booking lock only cleans the requested expired course, preserving unrelated rows for the trigger', () => {
  const f = fixture();
  f.rows['可用時段'][1][2] = '2026-10-01';
  assert.equal(f.run({ action: 'bookClass', slotId: 'monthly' }).status, 'success');
  assert.equal(f.rows['可用時段'][1][0], 'group');
  assert.equal(f.rows['可用時段'][3][6], 3);
  assert.match(f.run({ action: 'bookClass', slotId: 'group' }).message, /6 小時/);
  assert(!f.rows['可用時段'].some(row => row[0] === 'group'));
  assert.equal(f.rows['預約名單'].length, 3);
});

test('the coach member view keeps the complete totals without returning the booking history again', () => {
  const f = fixture();
  assert.equal(f.run({ action: 'bookClass', slotId: 'monthly' }).status, 'success');
  const bookingId = f.rows['預約名單'][1][7];
  assert.equal(f.run({ action: 'approveBooking', bookingId }, 'coach').status, 'success');
  const full = f.run({ action: 'getCoachData' }, 'coach');
  const view = f.run({ action: 'getCoachData', membersOnly: true }, 'coach');
  assert.equal(view.membersOnly, true);
  assert.deepEqual(view.paymentSummary, full.paymentSummary);
  assert.deepEqual(view.members, full.members);
  assert.equal(view.bookings, undefined);
  assert.equal(view.historicalBookings, undefined);
  assert.equal(f.run({ action: 'getCoachData', membersOnly: true }).status, 'error');
});
