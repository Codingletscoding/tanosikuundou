const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../script.js'),'utf8');
const code=source.slice(source.indexOf('const formatTrainingDate ='),source.indexOf('const getDayOfWeek ='))+source.slice(source.indexOf('const coachCalendarDateKey ='),source.indexOf('const CoachCourseCalendar ='))+'\nthis.calendar={coachSlotDates,coachCalendarMonthData,coachCalendarStudentNickname};';
const context={Date,Intl};vm.createContext(context);vm.runInContext(code,context);const {coachSlotDates:dates,coachCalendarMonthData:month,coachCalendarStudentNickname:nickname}=context.calendar;
const slot=(extra={})=>({id:'one',title:'團課',date:'2026-11-04 (週三)',time:'9:00 - 10:00',capacity:5,remaining:5,...extra});
test('single dates, slash dates and sheet UTC timestamps resolve to the actual Taiwan day',()=>{
 for(const value of ['2026-11-04 (週三)','2026/11/4','2026-11-03T16:00:00.000Z'])assert.deepEqual(Array.from(dates(slot({date:value}))),['2026-11-04']);
});
test('monthly dates expand every session in their explicit year without duplicating days',()=>{
 const s=slot({date:'2026年 11/4, 11/11, 11/11, 11/18, 11/25 (週三)'});
 assert.deepEqual(Array.from(dates(s)),['2026-11-04','2026-11-11','2026-11-18','2026-11-25']);assert.equal(month([s],[],'2027-11').days.some(d=>d.courses.length),false);
});
test('the calendar distinguishes opened courses from booked courses and excludes cancelled orders',()=>{
 const result=month([slot(),slot({id:'two'})],[{slotId:'one',status:'審核中'},{slotId:'one',status:'已完課'},{slotId:'two',status:'已取消'},{slotId:'deleted',status:'預約成功'}],'2026-11');
 const day=result.days.find(d=>d.date==='2026-11-04');assert.equal(day.courses.length,2);assert.equal(day.reservedCount,1);assert.equal(day.courses[0].orders.length,2);assert.equal(day.courses[1].orders.length,0);
});
test('capacity occupation also identifies historical reservations with missing order rows',()=>{
 const result=month([slot({remaining:3})],[],'2026-11').days[3];assert.equal(result.reservedCount,1);assert.equal(result.courses[0].occupied,2);
});
test('calendar weekdays, leap years and class ordering are correct',()=>{
 const nov=month([slot(),slot({id:'early',time:'8:30 - 9:30'}),slot({id:'late',time:'10:00 - 11:00'})],[],'2026-11');assert.equal(nov.leading,0);assert.equal(nov.days.length,30);assert.deepEqual(Array.from(nov.days[3].courses,c=>c.slot.id),['early','one','late']);
 assert.equal(month([],[],'2024-02').days.length,29);assert.equal(month([],[],'2025-02').days.length,28);
});
test('unreadable dates are flagged without guessing a year or silently moving invalid dates',()=>{
 const data=month([slot({date:'11/4, 11/11'}),slot({id:'bad',date:'2026-02-30'})],[],'2026-11');assert.equal(data.unparsed,2);assert.equal(data.days.some(d=>d.courses.length),false);assert.throws(()=>month([],[],'2026-13'),/有效月份/);
});
test('calendar carries each assigned coach and lists distinct names for each day',()=>{
 const result=month([slot({teachingCoachId:'a',teachingCoachName:'王教練'}),slot({id:'two',teachingCoachId:'b',teachingCoachName:'佐藤'}),slot({id:'three',teachingCoachId:'a',teachingCoachName:'王教練'})],[],'2026-11');
 const day=result.days[3];assert.deepEqual(Array.from(day.teachingCoachNames),['王教練','佐藤']);
 assert.equal(day.courses[1].slot.teachingCoachId,'b');assert.equal(day.courses[1].slot.teachingCoachName,'佐藤');
 const legacy=month([slot()],[],'2026-11');assert.deepEqual(Array.from(legacy.days[3].teachingCoachNames),[]);
});

test('each monthly session carries the instructor for its actual date, including moved cross-year sessions', () => {
 const schedule=slot({title:'[月繳2堂] 團課',date:'2026-12-01, 2027-01-05',teachingCoachName:'預設教練',monthlySessions:[{date:'2026-12-01',teachingCoachId:'one',teachingCoachName:'王教練'},{date:'2027-01-05',teachingCoachId:'two',teachingCoachName:'佐藤'}]});
 assert.deepEqual(Array.from(dates(schedule)),['2026-12-01','2027-01-05']);
 const dec=month([schedule],[],'2026-12').days[0],jan=month([schedule],[],'2027-01').days[4];
 assert.deepEqual(Array.from(dec.teachingCoachNames),['王教練']);assert.deepEqual(Array.from(jan.teachingCoachNames),['佐藤']);
 assert.equal(dec.courses[0].slot,schedule,'editing keeps the original default instructor and complete schedule');
 assert.equal(jan.courses[0].teachingCoachName,'佐藤');
 assert.equal(month([schedule],[],'2027-12').days.some(d=>d.courses.length),false);
});

test('monthly calendar orders use completion for the selected session and leave other days and input records unchanged', () => {
 const s=slot({id:'monthly',title:'[月繳2堂] 團課',date:'2026年 11/4, 11/11'}),order={slotId:'monthly',status:'預約成功',monthlyCompletion:{sessions:[{date:'2026-11-04',status:'已完課'},{date:'2026-11-11',status:'未結課'}]}};
 const data=month([s],[order],'2026-11');assert.equal(data.days[3].courses[0].orders[0].status,'已完課');assert.equal(data.days[10].courses[0].orders[0].status,'預約成功');assert.equal(order.status,'預約成功');
});

const roster = [
 {lineId:'family',studentId:'a',name:'同名',nickname:'小明'},
 {lineId:'family',studentId:'b',name:'同名',nickname:'小美'},
 {lineId:'other',studentId:'a',name:'同名',nickname:'他人'}
];
test('calendar nicknames match account and individual student instead of a shared name', () => {
 assert.equal(nickname({lineId:'family',studentId:'a',name:'同名'},roster),'小明');
 assert.equal(nickname({lineId:'family',studentId:'b',name:'同名'},roster),'小美');
 assert.equal(nickname({lineId:'other',studentId:'a',name:'同名'},roster),'他人');
 assert.equal(nickname({lineId:'family',studentId:'missing',name:'同名'},roster),'同名');
});
test('legacy and private course bookings resolve only unique name matches in the same account', () => {
 const members = [{lineId:'one',studentId:'a',name:'王小明',nickname:' 小明 '}];
 assert.equal(nickname({lineId:'one',name:'王小明 [1對2 - 場地A]'},members),'小明');
 assert.equal(nickname({lineId:'another',name:'王小明'},members),'王小明');
 assert.equal(nickname({lineId:'family',name:'同名'},roster),'同名');
 assert.equal(nickname({name:'同名'},roster),'同名');
});
test('missing nicknames fall back to names, keeping unknown students readable', () => {
 assert.equal(nickname({lineId:'one',studentId:'a',name:'舊姓名 [1對1 - 場地]'},[{lineId:'one',studentId:'a',name:'新姓名',nickname:'  '}]),'新姓名');
 assert.equal(nickname({name:'王小明 [1對1 - 場地]'}),'王小明');
 assert.equal(nickname({}),'未提供暱稱');
});
test('nickname display preserves dated monthly attendance statuses and excludes cancelled students', () => {
 const monthly=slot({id:'monthly',title:'[月繳2堂] 團課',date:'2026年 11/4, 11/11'});
 const bookings=[{slotId:'monthly',lineId:'family',studentId:'a',status:'預約成功',monthlyCompletion:{sessions:[{date:'2026-11-04',status:'已完課'},{date:'2026-11-11',status:'未結課'}]}},{slotId:'monthly',lineId:'family',studentId:'b',status:'已取消'}];
 const original=JSON.stringify(bookings), data=month([monthly],bookings,'2026-11');
 for(const day of [data.days[3],data.days[10]]) {
  assert.equal(day.courses[0].orders.length,1);
  assert.equal(nickname(day.courses[0].orders[0],roster),'小明');
 }
 assert.equal(data.days[3].courses[0].orders[0].status,'已完課');assert.equal(data.days[10].courses[0].orders[0].status,'預約成功');
 assert.equal(JSON.stringify(bookings),original);
});
