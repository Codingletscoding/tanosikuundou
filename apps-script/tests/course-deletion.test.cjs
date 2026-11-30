const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture,ADMIN}=require('./helpers/backend-fixture.cjs');
const remove=(f,slotId='group',token='coach')=>f.run({action:'deleteSlot',slotId,isAdmin:true,lineId:ADMIN},token);
const booked=(f,status='預約成功',slot='group')=>f.rows['預約名單'].push(['2026-11-24',slot,'account','王小明',300,status,'12345','booking-one','','a']);
test('only a verified coach may delete courses before any sheet access',()=>{
 for(const token of ['user','other','expired','wrong-channel','']){const f=fixture();assert.equal(remove(f,'group',token).status,'error');assert.equal(f.state().sheetReads,0);assert.equal(f.rows['可用時段'].length,4);}
});
test('empty single, private and monthly courses can be deleted without touching other records',()=>{
 for(const id of ['group','private','monthly']){
  const f=fixture();booked(f,'已完課',id==='group'?'private':'group');
  const untouched=JSON.stringify([f.rows['預約名單'],f.rows['訓練日誌'],f.rows['會員資料'],f.rows['授課教練']]);
  const otherRows=JSON.stringify(f.rows['可用時段'].filter(r=>r[0]!==id));
  const result=remove(f,id);assert.equal(result.status,'success');assert.equal(result.slotDeletionVersion,1);assert.equal(result.deletedSlotId,id);assert.equal(f.rows['可用時段'].some(r=>r[0]===id),false);
  assert.equal(JSON.stringify(f.rows['可用時段']),otherRows);assert.equal(JSON.stringify([f.rows['預約名單'],f.rows['訓練日誌'],f.rows['會員資料'],f.rows['授課教練']]),untouched);
  assert.equal(f.state().locked,false);assert(f.network.every(call=>!call.locked));
 }
});
test('all existing reservations block deletion, including cancelled, completed, pending and legacy states',()=>{
 for(const status of ['審核中','預約成功','已完課','已取消','成功','已完成','','unknown']){
  const f=fixture();booked(f,status);const before=JSON.stringify(f.rows);
  assert.equal(remove(f).status,'error',status);assert.equal(JSON.stringify(f.rows),before);
 }
});
test('monthly courses with partial or full completion remain available for schedule and payment history',()=>{
 const f=fixture();booked(f,'預約成功','monthly');
 const before=f.run({action:'getPaymentSummary',month:'2026-12'},'coach').paymentSummary;
 assert.equal(remove(f,'monthly').status,'error');
 const after=f.run({action:'getPaymentSummary',month:'2026-12'},'coach').paymentSummary;assert.deepEqual(after,before);assert.equal(before.monthlyTuitionTotal,300);
});
test('occupied or malformed seat counters block deletion even when booking rows are missing',()=>{
 for(const [capacity,remaining] of [[5,4],[5,0],[5,6],[0,0],['',5],[5,''],[5,null],[5,1.5],[true,true],['bad',5]]){
  const f=fixture();f.rows['可用時段'][1][5]=capacity;f.rows['可用時段'][1][6]=remaining;const before=JSON.stringify(f.rows['可用時段']);
  assert.equal(remove(f).status,'error');assert.equal(JSON.stringify(f.rows['可用時段']),before);
 }
});
test('both source and replacement course references in leave/makeup records block deletion',()=>{
 for(const column of [5,10]){
  const f=fixture();const row=Array(17).fill('');row[0]='leave';row[column]='group';f.rows['請假補課']=[[],row];const before=JSON.stringify(f.rows);
  assert.equal(remove(f).status,'error');assert.equal(JSON.stringify(f.rows),before);
 }
});
test('unknown, empty or duplicate course IDs and missing booking sheets cannot delete an arbitrary row',()=>{
 for(const id of ['missing','',null,{},1]){const f=fixture();const before=JSON.stringify(f.rows);assert.equal(remove(f,id).status,'error');assert.equal(JSON.stringify(f.rows),before);}
 const duplicate=fixture();duplicate.rows['可用時段'].push(duplicate.rows['可用時段'][1].slice());assert.equal(remove(duplicate).status,'error');assert.equal(duplicate.rows['可用時段'].length,5);
 const missing=fixture();delete missing.rows['預約名單'];assert.equal(remove(missing).status,'error');assert.equal(missing.rows['可用時段'].length,4);
});
test('flush failures restore the exact deleted course row at its original position',()=>{
 for(const id of ['group','private','monthly']){const f=fixture();const before=JSON.stringify(f.rows);f.failNextFlush();assert.equal(remove(f,id).status,'error');assert.equal(JSON.stringify(f.rows),before);assert.equal(f.state().locked,false);assert.equal(remove(f,id).status,'success');}
});
test('a failed or repeated delete never removes the next course and lock contention stops writes',()=>{
 const f=fixture();assert.equal(remove(f).status,'success');const before=JSON.stringify(f.rows);assert.equal(remove(f).status,'error');assert.equal(JSON.stringify(f.rows),before);
 const busy=fixture({busy:true});assert.equal(remove(busy).status,'error');assert.equal(busy.rows['可用時段'].length,4);
});
test('an empty expired monthly course can be explicitly deleted and getSlots advertises the guarded action',()=>{
 const f=fixture();f.rows['可用時段'][3][2]='2026年 1/1, 1/8, 1/15, 1/22';
 const slots=f.run({action:'getSlots'},'coach');assert.equal(slots.slotDeletionVersion,1);assert.equal(slots.slots.some(s=>s.id==='monthly'),true);assert.equal(remove(f,'monthly').status,'success');
});
