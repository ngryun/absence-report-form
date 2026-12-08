/**
 * 날짜 계산 — 결석 일수(수업일 기준: 주말·공휴일 제외)와 날짜 표시.
 * 브라우저 API 를 쓰지 않는다 (테스트에서 Node 로 그대로 돌린다).
 */

/**
 * 평일에 걸리는 공휴일 (대체공휴일·선거일 포함). 주말은 따로 빼므로 평일인 날만 적는다.
 * 2026년부터 노동절(5.1.)·제헌절(7.17.)도 공휴일이다. 2027년은 월력요항(2026.6. 발표) 기준.
 * 표에 없는 해는 주말만 뺀다 — 재량휴업일·방학·임시공휴일도 알 수 없으므로 일수 칸은 언제나 직접 고칠 수 있다.
 */
export const WEEKDAY_HOLIDAYS: Record<string, string> = {
  '2026-01-01': '신정',
  '2026-02-16': '설 연휴', '2026-02-17': '설날', '2026-02-18': '설 연휴',
  '2026-03-02': '삼일절 대체공휴일',
  '2026-05-01': '노동절',
  '2026-05-05': '어린이날',
  '2026-05-25': '부처님오신날 대체공휴일',
  '2026-06-03': '지방선거일',
  '2026-07-17': '제헌절',
  '2026-08-17': '광복절 대체공휴일',
  '2026-09-24': '추석 연휴', '2026-09-25': '추석',
  '2026-10-05': '개천절 대체공휴일',
  '2026-10-09': '한글날',
  '2026-12-25': '성탄절',
  '2027-01-01': '신정',
  // 2027년 설날은 2월 7일(일) — 연휴 2.6.(토)~2.8.(월), 대체공휴일 2.9.(화)
  '2027-02-08': '설 연휴', '2027-02-09': '설 대체공휴일',
  '2027-03-01': '삼일절',
  '2027-05-03': '노동절 대체공휴일',
  '2027-05-05': '어린이날',
  '2027-05-13': '부처님오신날',
  '2027-07-19': '제헌절 대체공휴일',
  '2027-08-16': '광복절 대체공휴일',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴',
  '2027-10-04': '개천절 대체공휴일',
  '2027-10-11': '한글날 대체공휴일',
  '2027-12-27': '성탄절 대체공휴일',
};

const pad2 = (n: number): string => String(n).padStart(2, '0');

export function toDateValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function todayValue(now: Date = new Date()): string {
  return toDateValue(now);
}

/** 'YYYY-MM-DD' → 그날 0시(현지 시각). 날짜가 아니면 null. */
export function parseDateValue(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.getMonth() === Number(m[2]) - 1 && date.getDate() === Number(m[3]) ? date : null;
}

export function shiftDate(value: string, days: number): string {
  const date = parseDateValue(value);
  if (!date) return value;
  date.setDate(date.getDate() + days);
  return toDateValue(date);
}

export interface DayCount {
  /** 수업일 수 (주말·공휴일 제외) */
  days: number;
  /** 기간에 든 달력 날 수 */
  total: number;
  /** 빠진 토·일 수 */
  weekend: number;
  /** 빠진 공휴일 이름 */
  holidays: string[];
}

/** 시작일~종료일의 결석 일수. 날짜가 비었거나 종료일이 앞서면 null. */
export function countSchoolDays(start: string, end: string): DayCount | null {
  const from = parseDateValue(start);
  const to = parseDateValue(end);
  if (!from || !to || to < from) return null;
  const count: DayCount = { days: 0, total: 0, weekend: 0, holidays: [] };
  // 터무니없이 긴 기간(연도를 잘못 고른 경우)에 오래 돌지 않게 한 해까지만 센다.
  for (const day = new Date(from); day <= to && count.total < 366; day.setDate(day.getDate() + 1)) {
    count.total += 1;
    const weekday = day.getDay();
    const holiday = WEEKDAY_HOLIDAYS[toDateValue(day)];
    if (weekday === 0 || weekday === 6) count.weekend += 1;
    else if (holiday) count.holidays.push(holiday);
    else count.days += 1;
  }
  return count;
}

const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

/** '2026-12-07' → '12.7.(월)' */
export function shortDate(value: string): string {
  const date = parseDateValue(value);
  return date ? `${date.getMonth() + 1}.${date.getDate()}.(${WEEKDAY_NAMES[date.getDay()]})` : '';
}

/** 일수 칸 아래에 보여 줄 설명 — 무엇을 뺐는지 적어 사용자가 확인할 수 있게 한다. */
export function describeDayCount(count: DayCount): string {
  const skipped: string[] = [];
  if (count.weekend > 0) skipped.push(`주말 ${count.weekend}일`);
  if (count.holidays.length > 0) skipped.push(`공휴일 ${count.holidays.length}일(${[...new Set(count.holidays)].join('·')})`);
  if (count.days === 0) return `수업일이 없습니다 (${skipped.join(', ')})`;
  return skipped.length > 0 ? `수업일 ${count.days}일 — ${skipped.join(', ')} 제외` : `수업일 ${count.days}일`;
}
