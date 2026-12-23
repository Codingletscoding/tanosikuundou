const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fixture } = require('../apps-script/tests/helpers/backend-fixture.cjs');

const source = fs.readFileSync(path.join(__dirname, '../script.js'), 'utf8');
const code = source.slice(source.indexOf('const changeBookingSelection ='), source.indexOf('const BookingLines ='));
const { changeBookingSelection: toggle, bookingTotals, batchItem, confirmedLines } =
  vm.runInNewContext(code + '\n({changeBookingSelection, bookingTotals, batchItem, confirmedLines})');

function setup() {
  const f = fixture();
  f.rows['可用時段'][2][2] = '2027-01-02';
  const { slots } = f.run({action:'getSlots'});
  const group = { slot:slots[0], type:null, selectedLoc:null, myPrice:600 };
  const privateLesson = { slot:slots[1], type:'1對2', selectedLoc:'場地B', myPrice:1470 };
  const monthly = { slot:slots[2], type:null, selectedLoc:null, myPrice:2000 };
  const quote = items => f.run({action:'getBookingBatchQuote',items:items.map(batchItem)});
  return {f,group,privateLesson,monthly,quote};
}

test('cross-month selection retains other courses, changes coach plan, and removes the same course', () => {
  const {group,privateLesson,monthly} = setup();
  const first = toggle([], group);
  const both = toggle(first, privateLesson);
  const updated = toggle(both,{...privateLesson,type:'1對1',myPrice:980});
  assert.equal(first.length,1);
  assert.equal(updated.length,2);
  assert.equal(updated[1].type,'1對1');
  assert.equal(bookingTotals(updated).total,1580);
  assert.equal(toggle(both,group)[0],privateLesson);
  assert.equal(toggle([monthly],{...monthly}).length,0);
});
test('review preserves location, each price and the correct split for mixed payments', () => {
  const {group,privateLesson,quote} = setup();
  const items = [group,privateLesson];
  const lines = confirmedLines(items,quote(items),2);
  const { total, transfer, cash } = bookingTotals(lines);
  assert.equal(total,2070);
  assert.equal(transfer,600);
  assert.equal(cash,1470);
  assert.equal(batchItem(lines[1]).location,'場地B');
  assert(lines.every(item=>batchItem(item).expectedKey));
  assert.equal(bookingTotals([lines[1]]).hasTransfer,false);
  assert.equal(bookingTotals([lines[0]]).hasCash,false);
});
test('partial, reordered, repriced totals or stale schedule responses cannot silently proceed', () => {
  const {group,privateLesson,quote} = setup();
  const items = [group,privateLesson];
  const result = quote(items);
  assert.throws(()=>confirmedLines(items,{...result,items:result.items.slice(1)},2));
  assert.throws(()=>confirmedLines(items,{...result,items:result.items.slice().reverse()},2));
  assert.throws(()=>confirmedLines(items,{...result,totalPrice:1},2));
  assert.throws(()=>confirmedLines(items,result,3));
  result.items[1].slot.date='2027-01-03';
  assert.throws(()=>confirmedLines(items,result,2),/#2/);
});
test('monthly and single course quote shapes are both supported for a one-item basket', () => {
  const {group,monthly,quote} = setup();
  for (const item of [group,monthly]) {
    const response=quote([item]);
    const [line]=confirmedLines([item],response,2);
    assert.equal(line.slot.id,item.slot.id);
    assert.equal(line.myPrice,response.totalPrice);
  }
});
