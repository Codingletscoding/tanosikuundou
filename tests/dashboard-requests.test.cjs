const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../script.js'), 'utf8');
const helpers = source.slice(source.indexOf('let supportsDashboard ='), source.indexOf('const StudentBookingPage ='));
function client(combined, respond) {
  const calls = [];
  const ctx = { combined, fetchAPI: async payload => {
    calls.push(payload.action);
    return respond(payload);
  } };
  vm.runInNewContext(helpers + '\nsupportsDashboard = combined; this.load = loadCoachSchedule; this.track = trackingGroups;', ctx);
  return { calls, ...ctx };
}

const students = [{ id: 'a' }, { id: 'b' }];
test('tracking joins by learner ID regardless of group order without requesting full histories', async () => {
  const c = client(true);
  const groups = await c.track('account', students, { status: 'success', tracking: [
    { studentId: 'b', bookings: ['second'] }, { studentId: 'a', bookings: ['first'] }
  ] });
  assert.deepEqual(groups[0].bookings, ['first']);
  assert.deepEqual(groups[1].bookings, ['second']);
  assert.deepEqual(c.calls, []);
});
test('bad or unauthorized tracking responses do not display unrelated orders or retry against a different endpoint', async () => {
  const c = client(true);
  const bad = { status: 'success', tracking: [{ studentId: 'a', bookings: [] }, { studentId: 'c', bookings: [] }] };
  await assert.rejects(c.track('account', students, bad));
  await assert.rejects(c.track('account', students, { status: 'error', message: 'denied' }), /denied/);
  assert.deepEqual(c.calls, []);
});
test('a combined coach response is used without a second request', async () => {
  const slotData = { status: 'success', slots: [] };
  const c = client(true, () => ({ status: 'success', bookings: [], slotData }));
  assert.equal((await c.load())[1], slotData);
  assert.deepEqual(c.calls, ['getCoachData']);
});
test('a legacy deployment or rollback keeps existing schedule and student calls', async () => {
  for (const combined of [false, true]) {
    const c = client(combined, ({ studentId }) => ({ status: 'success', bookings: [studentId], slots: [] }));
    await c.load();
    const groups = await c.track('account', students, combined ? { status: 'success' } : null);
    assert.deepEqual(groups[1].bookings, ['b']);
    assert.deepEqual(c.calls, ['getCoachData','getSlots','getStudentStats','getStudentStats']);
  }
});

test('successful booking refreshes the schedule and tracking once without another login', async () => {
  const start = source.indexOf('const confirmBooking =');
  const end = source.indexOf('const year = currentMonth', start);
  const calls = [];
  const confirm = vm.runInNewContext(source.slice(start, end) + '\nconfirmBooking', {
    profile: { userId: 'account' }, status: 'idle', agreementAccepted: true, paymentCode: '',
    bookingTarget: { slot: { id: 's1', title: '團課' }, myPrice: 600, quote: {} },
    fetchAPI: async ({ action }) => { calls.push(action); return { status: 'success' }; },
    setStatus: status => calls.push(status),
    setBookingTarget: value => assert.equal(value, null),
    refresh: () => calls.push('refresh')
  });
  await confirm();
  assert.deepEqual(calls, ['booking', 'bookClass', 'success', 'refresh']);
  const bookingView = source.slice(end, source.indexOf('const StudentDashboard =', end));
  assert.match(bookingView, /status === 'success'[\s\S]*?onClick=\{\(\) => setStatus\('idle'\)\}/);
  assert.doesNotMatch(bookingView, /location\.reload\(/);
});
