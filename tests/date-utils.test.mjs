import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WEEKDAY_HOLIDAYS, countSchoolDays, describeDayCount, parseDateValue, shiftDate, shortDate, todayValue } from '../src/date-utils.ts';

test('수업일 세기: 주말을 뺀다', () => {
  assert.equal(countSchoolDays('2026-12-07', '2026-12-07').days, 1);
  assert.equal(countSchoolDays('2026-12-07', '2026-12-08').days, 2);
  // 금~월: 토·일 빠짐
  const overWeekend = countSchoolDays('2026-12-04', '2026-12-07');
  assert.deepEqual([overWeekend.days, overWeekend.weekend, overWeekend.total], [2, 2, 4]);
  assert.equal(countSchoolDays('2026-12-05', '2026-12-06').days, 0);
});

test('수업일 세기: 공휴일을 뺀다', () => {
  const christmas = countSchoolDays('2026-12-24', '2026-12-28');
  assert.equal(christmas.days, 2);
  assert.deepEqual(christmas.holidays, ['성탄절']);
  assert.equal(countSchoolDays('2026-02-16', '2026-02-18').days, 0);
  // 2026년부터 노동절·제헌절도 쉰다.
  assert.equal(countSchoolDays('2026-05-01', '2026-05-01').days, 0);
  assert.equal(countSchoolDays('2026-07-16', '2026-07-17').days, 1);
  // 2027년 설날은 2월 7일(일): 2.5.(금) 수업, 2.6.~7. 주말, 2.8.(월) 연휴, 2.9.(화) 대체공휴일, 2.10.(수) 수업
  const seol = countSchoolDays('2027-02-05', '2027-02-10');
  assert.deepEqual([seol.days, seol.weekend, seol.holidays.length], [2, 2, 2]);
});

test('수업일 세기: 날짜가 비었거나 거꾸로면 null', () => {
  assert.equal(countSchoolDays('', '2026-12-07'), null);
  assert.equal(countSchoolDays('2026-12-08', '2026-12-07'), null);
  assert.equal(countSchoolDays('2026-02-30', '2026-03-02'), null);
});

test('공휴일 표에는 평일만 있다 (주말은 따로 뺀다)', () => {
  for (const date of Object.keys(WEEKDAY_HOLIDAYS)) {
    const day = parseDateValue(date).getDay();
    assert.ok(day >= 1 && day <= 5, `${date} 는 평일이어야 한다`);
  }
});

test('날짜 옮기기 · 표시', () => {
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDate('2026-03-01', -1), '2026-02-28');
  assert.equal(shortDate('2026-12-07'), '12.7.(월)');
  assert.equal(shortDate(''), '');
  assert.equal(todayValue(new Date(2026, 11, 8)), '2026-12-08');
});

test('일수 설명', () => {
  assert.equal(describeDayCount(countSchoolDays('2026-12-07', '2026-12-08')), '수업일 2일');
  assert.equal(describeDayCount(countSchoolDays('2026-12-04', '2026-12-07')), '수업일 2일 — 주말 2일 제외');
  assert.equal(describeDayCount(countSchoolDays('2026-12-24', '2026-12-28')), '수업일 2일 — 주말 2일, 공휴일 1일(성탄절) 제외');
  assert.match(describeDayCount(countSchoolDays('2026-12-05', '2026-12-06')), /수업일이 없습니다/);
});
