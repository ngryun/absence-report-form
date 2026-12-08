/**
 * 학생 명단 — 붙여 넣은 글(엑셀·나이스 명렬표·직접 입력)에서 번호·이름·보호자를 읽는다.
 * 브라우저 API 를 쓰지 않는다 (테스트에서 Node 로 그대로 돌린다).
 */
export interface Student {
  number: string;
  name: string;
  /** 보호자 성명 (명단에 적었을 때만) */
  guardian: string;
}

const HEADER_WORDS = new Set(['번호', '성명', '이름', '학생', '학생명', '학생성명', '보호자', '보호자명', '보호자성명', '연번', '순']);
/** 이름 뒤 칸이 보호자 성명이 아니라 성별·생년월일 같은 다른 열일 때를 거른다. */
const NOT_A_NAME = /^(남|여|남자|여자|남학생|여학생|재학|전입|전출|휴학)$|\d/;

/**
 * 한 줄에 한 명: `번호 이름 [보호자]`. 칸은 탭·쉼표·공백으로 나눈다.
 * 번호가 없는 줄은 앞 번호에 이어서 매긴다. 같은 번호가 두 번 나오면 뒤의 줄이 이긴다.
 */
export function parseRoster(text: string): Student[] {
  const byNumber = new Map<string, Student>();
  let last = 0;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/[\t,;]+|\s+/).map((cell) => cell.trim()).filter(Boolean);
    if (cells.length === 0) continue;
    let number = '';
    const head = /^(\d{1,3})(?:번|\.|\))?$/.exec(cells[0]);
    if (head) {
      number = String(Number(head[1]));
      cells.shift();
    }
    const name = cells.shift() ?? '';
    if (!name || HEADER_WORDS.has(name) || /^\d+$/.test(name)) continue;
    if (!number) number = String(last + 1);
    last = Math.max(last, Number(number));
    const next = cells.shift() ?? '';
    const guardian = next && !NOT_A_NAME.test(next) && !HEADER_WORDS.has(next) ? next : '';
    byNumber.set(number, { number, name, guardian });
  }
  return [...byNumber.values()].sort((a, b) => Number(a.number) - Number(b.number));
}

export function findByNumber(roster: Student[], number: string): Student | undefined {
  const wanted = number.trim().replace(/^0+(?=\d)/, '');
  return wanted ? roster.find((student) => student.number === wanted) : undefined;
}

/** 이름이 같은 학생이 한 명일 때만 돌려준다 (동명이인이면 번호로 골라야 한다). */
export function findByName(roster: Student[], name: string): Student | undefined {
  const wanted = name.trim();
  if (!wanted) return undefined;
  const matches = roster.filter((student) => student.name === wanted);
  return matches.length === 1 ? matches[0] : undefined;
}
