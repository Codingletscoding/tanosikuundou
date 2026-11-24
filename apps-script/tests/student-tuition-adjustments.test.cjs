const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture,ADMIN}=require('./helpers/backend-fixture.cjs');
const read=(f,month='2026-11')=>f.run({action:'getPaymentSummary',month},'coach');
const adjust=(f,extra={},token='coach')=>f.run({action:'addStudentTuitionAdjustment',lineId:'account',studentId:'a',month:'2026-11',direction:'increase',amount:100.25,note:'補登',requestId:'tuition-request-001',...extra},token);
const key=(line,id)=>JSON.stringify([line,id]);
function seedPaid(f){
 f.rows['可用時段'][1][2]='2026-11-15';
 f.rows['預約名單'].push(['2026-10-01','group','account','王小明',300,'預約成功','12345','paid-a','','a'],['2026-10-01','group','account','王小美',400,'預約成功','12345','paid-b','','b']);
}
test('only verified coaches may write student adjustments, before reading any sheets',()=>{
 for(const token of ['user','other','expired','wrong-channel','']){
  const f=fixture();assert.equal(adjust(f,{isAdmin:true,actor:ADMIN},token).status,'error');assert.equal(f.state().sheetReads,0);assert.equal(f.rows['學費調整紀錄'],undefined);
 }
});
test('student increases and decreases affect monthly tuition, net and only that student lifetime total in exact cents',()=>{
 const f=fixture();seedPaid(f);const originals=JSON.stringify([f.rows['預約名單'],f.rows['可用時段'],f.rows['訓練日誌'],f.rows['會員資料']]);
 f.run({action:'addVenueExpense',date:'2026-11-15',location:'場地A',amount:150,note:'',requestId:'expense-request-001'},'coach');
 assert.equal(adjust(f,{amount:125.25,name:'偽造姓名',monthlyTotal:900000}).status,'success');
 assert.equal(adjust(f,{direction:'decrease',amount:25.1,requestId:'tuition-request-002'}).status,'success');
 const s=read(f).paymentSummary,totals=new Map(s.studentTotals);
 assert.equal(s.studentTuitionAdjustmentVersion,1);assert.equal(s.monthlyCourseTuitionTotal,700);assert.equal(s.monthlyTuitionAdjustmentTotal,100.15);assert.equal(s.monthlyTuitionTotal,800.15);assert.equal(s.monthlyVenueCostTotal,150);assert.equal(s.monthlyTotal,650.15);
 assert.equal(totals.get(key('account','a')),400.15);assert.equal(totals.get(key('account','b')),400);assert.equal(s.tuitionAdjustments.length,2);
 assert.equal(f.rows['學費調整紀錄'][1][4],'王小明');assert.equal(f.rows['學費調整紀錄'][1][9],ADMIN);
 assert.equal(JSON.stringify([f.rows['預約名單'],f.rows['可用時段'],f.rows['訓練日誌'],f.rows['會員資料']]),originals);
});
test('identical names and shared student IDs across accounts never mix balances',()=>{
 const f=fixture();const students=JSON.parse(f.rows['會員資料'][1][6]);students[1].name=students[0].name;f.rows['會員資料'][1][6]=JSON.stringify(students);
 adjust(f,{studentId:'b'});adjust(f,{lineId:'other',amount:200,requestId:'tuition-request-other'});
 const totals=new Map(read(f).paymentSummary.studentTotals);
 assert.equal(totals.get(key('account','b')),100.25);assert.equal(totals.has(key('account','a')),false);assert.equal(totals.get(key('other','a')),200);
});
test('monthly adjustments only affect their own month while personal lifetime totals span all months',()=>{
 const f=fixture();adjust(f);f.rows['學費調整紀錄'][1][1]='2026-10';
 adjust(f,{direction:'decrease',amount:0.15,requestId:'tuition-request-nov'});
 const oct=read(f,'2026-10').paymentSummary,nov=read(f).paymentSummary,dec=read(f,'2026-12').paymentSummary;
 assert.equal(oct.monthlyTuitionTotal,100.25);assert.equal(nov.monthlyTuitionTotal,-0.15);assert.equal(nov.monthlyTotal,-0.15);assert.equal(dec.monthlyTuitionTotal,0);
 for(const s of [oct,nov,dec])assert.equal(new Map(s.studentTotals).get(key('account','a')),100.1);
 assert.equal(nov.tuitionAdjustments.length,1);assert.equal(dec.tuitionAdjustments.length,0);
});
test('repeated requests are idempotent and changed contents cannot reuse a request ID',()=>{
 const f=fixture(),first=adjust(f);assert.equal(first.status,'success');assert.equal(adjust(f).adjustment.id,first.adjustment.id);assert.equal(f.rows['學費調整紀錄'].length,2);
 for(const extra of [{studentId:'b'},{lineId:'other'},{amount:101},{direction:'decrease'},{month:'2026-10'},{note:'不同'}])assert.equal(adjust(f,extra).status,'error');
 assert.equal(read(f).paymentSummary.monthlyTotal,100.25);
});
test('Taipei month rollover rejects stale forms and accepts only the server current month',()=>{
 const f=fixture({now:'2026-11-30T16:00:00Z'});assert.equal(adjust(f).status,'error');assert.equal(adjust(f,{month:'2026-12'}).status,'success');
 assert.equal(read(f,'2026-12').paymentSummary.monthlyTuitionTotal,100.25);assert.equal(read(f).paymentSummary.monthlyTuitionTotal,0);
});
test('invalid amounts, month, target, direction, note and request IDs never create adjustment rows',()=>{
 const f=fixture();
 for(const extra of [{amount:0},{amount:-1},{amount:1.001},{amount:true},{amount:[1]},{amount:{}},{amount:''},{amount:'NaN'},{amount:'Infinity'},{amount:10000001},{month:'2026-13'},{month:'2026/11'},{month:'2026-10'},{lineId:'missing'},{studentId:'missing'},{studentId:null},{direction:'credit'},{note:'=IMPORTXML("x")'},{note:'\nhello'},{note:'x'.repeat(1001)},{requestId:''}])assert.equal(adjust(f,extra).status,'error',JSON.stringify(extra));
 assert.equal(f.rows['學費調整紀錄'],undefined);
 const ambiguous=fixture();ambiguous.rows['會員資料'].push(ambiguous.rows['會員資料'][1].slice());assert.equal(adjust(ambiguous).status,'error');
});
test('explicit legacy single-student IDs are supported without guessing a multi-student target',()=>{
 const f=fixture();assert.equal(adjust(f,{studentId:''}).status,'error');
 f.rows['會員資料'][1][6]='';assert.equal(adjust(f,{studentId:''}).status,'success');assert.equal(new Map(read(f).paymentSummary.studentTotals).get(key('account','')),100.25);
});
test('write failures roll back new rows, retain existing adjustments and permit safe retries',()=>{
 const f=fixture();f.failNextFlush();assert.equal(adjust(f).status,'error');assert.equal(f.rows['學費調整紀錄'].length,1);
 assert.equal(adjust(f).status,'success');const before=JSON.stringify(f.rows['學費調整紀錄']);f.failNextFlush();assert.equal(adjust(f,{requestId:'tuition-request-002'}).status,'error');assert.equal(JSON.stringify(f.rows['學費調整紀錄']),before);assert.equal(read(f).paymentSummary.monthlyTuitionTotal,100.25);
 assert.equal(f.state().locked,false);assert(f.network.every(call=>!call.locked));
});
test('both coach endpoints agree, repeated reads do not reapply adjustments and empty reads do not create sheets',()=>{
 const f=fixture();assert.equal(read(f).status,'success');assert.equal(f.rows['學費調整紀錄'],undefined);adjust(f);
 const a=read(f).paymentSummary,b=f.run({action:'getCoachData'},'coach').paymentSummary,c=read(f).paymentSummary;
 assert.equal(a.monthlyTotal,b.monthlyTotal);assert.deepEqual(a.studentTotals,b.studentTotals);assert.deepEqual(a,c);assert.equal(f.rows['學費調整紀錄'].length,2);
});
test('duplicate IDs, repeated request IDs, malformed headers and corrupt records stop unreliable totals',()=>{
 for(const mode of ['id','request','header','amount','direction','month','target']){
  const f=fixture();adjust(f);const rows=f.rows['學費調整紀錄'];
  if(mode==='id'||mode==='request'){const row=rows[1].slice();if(mode==='id')row[10]='another-request';else row[0]='another-id';rows.push(row);}
  else if(mode==='header')rows[0][1]='changed';else if(mode==='amount')rows[1][6]=-1;else if(mode==='direction')rows[1][5]='unknown';else if(mode==='month')rows[1][1]='2026-13';else rows[1][2]='';
  assert.equal(read(f).status,'error',mode);
 }
});
