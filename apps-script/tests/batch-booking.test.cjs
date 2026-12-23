const {test} = require('node:test');
const assert = require('node:assert/strict');
const {fixture} = require('./helpers/backend-fixture.cjs');

function setup(options = {}) {
  const f = fixture(options);
  const slots = f.rows['可用時段'], orders = f.rows['預約名單'];
  slots[2][2] = '2027-01-02';
  slots.push([...slots[1]]);
  slots[4][0] = 'second';
  slots[4][2] = '2026-12-03';
  const ss = f.context.SpreadsheetApp.getActiveSpreadsheet();
  const get = ss.getSheetByName;
  let writes = 0;
  ss.getSheetByName = name => {
    const sheet = get(name);
    if (!sheet) return sheet;
    const range = sheet.getRange;
    if (name === '預約名單') {
      sheet.getMaxRows = () => 1000;
      sheet.getRange = (r, c, height, width) => height == null ? range(r,c) : {
        setValues(values) {
          assert(f.state().locked);
          assert.equal(r, orders.length + 1);
          assert.equal(c, 1);
          assert.equal(values.length, height);
          writes++;
          for (const row of values) {
            assert.equal(row.length, width);
            orders.push([...row]);
            if (options.failRows) throw Error('write');
          }
        },
        clearContent() { assert(f.state().locked); orders.splice(r - 1, height); }
      };
    }
    if (name === '可用時段' && options.failCounter) {
      sheet.getRange = (r, c) => ({setValue(value) {
        range(r,c).setValue(value);
        if (r === 5 && value === 3) throw Error('capacity');
      }});
    }
    return sheet;
  };
  const quote = items => f.run({action:'getBookingBatchQuote',items});
  const prepare = (items = [{slotId:'group'}, {slotId:'second'}]) => {
    const q = quote(items);
    assert.equal(q.status,'success',q.message);
    return { action:'bookClasses',items:items.map((item,i) => ({...item,expectedKey:q.items[i].key})),paymentCode:'12345' };
  };
  const rejected = (request, pattern, token) => {
    const before = JSON.stringify(f.rows);
    const result = f.run(request,token);
    assert.equal(result.status,'error');
    assert.match(result.message,pattern);
    assert.equal(JSON.stringify(f.rows),before);
    assert.equal(f.state().locked,false);
  };
  return {...f,slots,orders,quote,prepare,rejected,writes:()=>writes};
}

const privateItem = {slotId:'private', coachType:'1對2',location:'場地B'};
test('cross-month checkout quotes once and records separate student orders for each course', () => {
  const f = setup();
  assert.equal(f.run({action:'getSlots'}).batchBookingVersion,1);
  const request = f.prepare([{slotId:'group'}, privateItem, {slotId:'second'}]);
  assert.equal(f.writes(),0);
  const start = f.network.length;
  const result = f.run(request);
  assert.equal(result.status,'success',result.message);
  assert.equal(f.network.length - start,2);
  assert(f.network.every(c => !c.locked));
  assert.equal(f.writes(),1);
  assert.equal(result.courseCount,3);
  assert.equal(result.registeredCount,6);
  assert.equal(result.totalPrice,2670);
  assert.deepEqual(f.slots.slice(1).map(r=>r[6]),[3,0,5,3]);
  const rows = f.orders.slice(1);
  assert.deepEqual(rows.map(r=>r[9]),['a','b','a','b','a','b']);
  assert.deepEqual(rows.map(r=>r[6]),['12345','12345','現場現金','現場現金','12345','12345']);
  assert(rows.every(r=>r[5]==='審核中' && r[2]==='account'));
  assert.equal(new Set(rows.map(r=>r[7])).size,6);
  assert.equal(rows[2][10], rows[3][10]);
  assert(rows[2][10]);
  assert.equal(rows.reduce((sum,r)=>sum+r[4],0),2670);
  const dashboard=f.run({action:'getSlots',includeTracking:true});
  assert.deepEqual(dashboard.tracking.map(g=>g.bookings.length),[3,3]);
  f.rejected(request,/預約|已滿/);
});
test('duplicate course, monthly date overlap, cancelled vs active order and adjacent hours', () => {
  const f = setup();
  assert.match(f.quote([{slotId:'monthly'},{slotId:'monthly'}]).message,/重複/);
  assert.match(f.quote([{slotId:'group'},{slotId:'monthly'}]).message,/時間重疊/);
  f.slots[1][3] = '20:00 - 21:00';
  const request = f.prepare([{slotId:'group'},{slotId:'monthly'}]);
  f.orders.push([0,'monthly','account','王小明',300,'審核中','','old','','a']);
  f.rejected(request,/#2 .*預約/);
  f.orders[1][5]='已取消';
  assert.equal(f.run(request).status,'success');
});
test('another student takes last seats, or course is removed, expired, rescheduled or repriced', () => {
  for (const change of [r=>r[6]=1,r=>r[0]='removed',r=>r[2]='2026-10-01',r=>r[3]='19:00 - 21:00',r=>r[12]='newteacher',r=>r[4]='場地B']) {
    const f=setup(), request=f.prepare();
    change(f.slots[4]);
    f.rejected(request,/#2 /);
    assert.equal(f.writes(),0);
  }
  const f = setup(), request=f.prepare([{slotId:'second'},{slotId:'monthly'}]);
  f.slots[3][2]='2026年 12/1, 12/8, 12/15, 12/29';
  f.rejected(request,/變更/);
});
test('batch validation rejects impersonation, missing confirmations, invalid inputs and busy locks', () => {
  const f=setup(), request=f.prepare();
  f.rejected({...request,lineId:'other'},/自己帳號/);
  f.rejected({...request,items:[{...request.items[0],lineId:'other'}]},/全部學員/);
  f.rejected({...request,items:[{slotId:'group'}]},/變更/);
  f.rejected({...request,items:[]},/選擇/);
  f.rejected({...request,paymentCode:'現金已收'},/五碼/);
  f.rejected(request,/LINE/,'expired');
  f.rejected(request,/變更/,'other');
  assert.match(f.quote([{...privateItem,location:'fake'}]).message,/場地/);
  setup({busy:true}).rejected(request,/忙碌/);
});
for (const fault of ['failRows','failCounter','flush']) test('undo only this batch on '+fault, () => {
  const f=setup({[fault]:true});
  f.orders.push([0,'group','other','另一位',300,'審核中','','existing','','a']);
  const request=f.prepare();
  if (fault==='flush') f.failNextFlush();
  f.rejected(request,/預約未完成/);
  assert.equal(f.writes(),1);
});
test('re-check individual prices even when the combined price does not change', () => {
  const f=setup();
  const set=(studentId,hour1) => assert.equal(f.run({action:'setStudentGroupPrices',lineId:'account',studentId,groupPrices:{hour1,hour2:450}},'coach').status,'success');
  set('a',230); set('b',270);
  const request=f.prepare();
  set('a',270); set('b',230);
  f.rejected(request,/變更/);
  assert.equal(f.run(f.prepare()).status,'success');
  assert.deepEqual(f.orders.slice(1).map(row=>row[4]),[270,230,270,230]);
});
