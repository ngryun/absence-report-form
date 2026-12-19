/**
 * 소개 화면 (about.html) — 쓰는 법과 작동 원리를 보여 주는 홍보 페이지.
 *
 * 체험용 예시는 흉내가 아니라 앱의 코드를 그대로 쓴다: 수업일 계산(date-utils), 명단 읽기(roster), 손서명 판(signature-pad).
 * 한글 엔진은 받지 않는다 — 여기의 「종이」는 양식을 본떠 HTML 로 그린 것이다.
 */
import { countSchoolDays, describeDayCount, parseDateValue, shiftDate, shortDate, todayValue, WEEKDAY_HOLIDAYS } from './date-utils.ts';
import { parseRoster, type Student } from './roster.ts';
import { createSignaturePad, type SignaturePad } from './signature-pad.ts';
import { setupCredit } from './credit.ts';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function $<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(selector);
  if (!el) throw new Error(`about: ${selector} 가 없습니다`);
  return el;
}
const $$ = <T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T[] => [...root.querySelectorAll<T>(selector)];
const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));
const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] ?? ch);

/** 화면에 들어왔을 때 한 번 부른다. */
function whenSeen(target: Element, run: () => void, threshold = 0.35): void {
  if (!('IntersectionObserver' in window)) {
    run();
    return;
  }
  const watcher = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    watcher.disconnect();
    run();
  }, { threshold });
  watcher.observe(target);
}

// ───────────── 날짜 ─────────────

const TODAY = todayValue();

/** 예시에 쓸 날 — 오늘보다 앞선 가장 가까운 수업일. */
const SAMPLE_DAY = ((): string => {
  for (let back = 1; back <= 14; back += 1) {
    const day = shiftDate(TODAY, -back);
    if (countSchoolDays(day, day)?.days === 1) return day;
  }
  return shiftDate(TODAY, -1);
})();

const pad2 = (n: number): string => String(n).padStart(2, ' ');

/** '2026-12-14' → '2026년 12월 14일' (한 자리 수는 앞을 비워 자리를 맞춘다) */
function formDate(value: string): string {
  const date = parseDateValue(value);
  return date ? `${date.getFullYear()}년 ${pad2(date.getMonth() + 1)}월 ${pad2(date.getDate())}일` : '';
}

// ───────────── 종이에 값 넣기 ─────────────

const typing = new WeakMap<HTMLElement, number>();

/** 칸에 값을 넣는다 — 한 글자씩 적히고, 막 바뀐 칸은 잠깐 노랗게 보인다. */
function fill(el: HTMLElement, text: string, instant = false): void {
  const token = (typing.get(el) ?? 0) + 1;
  typing.set(el, token);
  el.classList.toggle('is-empty', text === '');
  if (instant || reduceMotion || text === '') {
    el.textContent = text;
  } else {
    const chars = [...text];
    let shown = 0;
    el.textContent = '';
    const step = (): void => {
      if (typing.get(el) !== token) return;
      shown += 1;
      el.textContent = chars.slice(0, shown).join('');
      if (shown < chars.length) window.setTimeout(step, 24);
    };
    step();
  }
  if (text === '' || instant) return;
  el.classList.remove('is-fresh');
  void el.offsetWidth;
  el.classList.add('is-fresh');
}

function setSpot(spot: HTMLElement, on: boolean): void {
  spot.classList.toggle('is-on', on);
  spot.setAttribute('aria-pressed', String(on));
}

/** 눌러서 표시하는 곳(괄호 · 낱말). `data-pick="one"` 안에서는 하나만 고른다. */
function wireSpots(root: HTMLElement, onChange: () => void = () => {}): void {
  root.addEventListener('click', (event) => {
    const spot = (event.target as Element).closest<HTMLElement>('button.spot');
    if (!spot || !root.contains(spot)) return;
    const on = !spot.classList.contains('is-on');
    const group = spot.closest<HTMLElement>('[data-pick="one"]');
    if (group) for (const other of $$('button.spot', group)) setSpot(other, false);
    setSpot(spot, on);
    onChange();
  });
}

// ───────────── 서명 그림 ─────────────

interface Stroke { d: string; t: number }

/** 손으로 쓴 「김보호」 — 획마다 차례로 긋는다. */
const SIG_KIM_BOHO: Stroke[] = [
  { d: 'M22 20 C32 18 42 18 49 19 C48 30 43 40 34 48', t: 0.2 },
  { d: 'M62 12 C62 26 61 40 60 54', t: 0.14 },
  { d: 'M30 60 C30 66 30 72 31 78', t: 0.1 },
  { d: 'M30 60 C40 58 51 58 60 59 C60 66 60 72 59 78', t: 0.18 },
  { d: 'M31 78 C40 77 50 77 59 78', t: 0.1 },
  { d: 'M100 18 C100 28 100 38 101 47', t: 0.12 },
  { d: 'M128 16 C128 27 128 38 127 47', t: 0.12 },
  { d: 'M100 31 C110 30 120 30 128 30', t: 0.1 },
  { d: 'M101 47 C110 46 120 46 127 47', t: 0.1 },
  { d: 'M114 53 C114 58 114 62 114 67', t: 0.08 },
  { d: 'M92 69 C108 67 126 66 142 67', t: 0.14 },
  { d: 'M188 11 C190 13 191 16 192 19', t: 0.07 },
  { d: 'M172 25 C184 24 196 24 208 25', t: 0.12 },
  { d: 'M190 31 C181 31 177 39 181 45 C186 51 197 49 199 41 C200 35 196 31 190 31', t: 0.24 },
  { d: 'M190 55 C190 60 190 64 190 68', t: 0.08 },
  { d: 'M166 70 C182 68 202 67 218 68', t: 0.14 },
];

/** 이름을 흘려 쓴 서명 (다른 보호자) */
const SIG_SCRIBBLE: Stroke[] = [
  { d: 'M14 58 C22 30 30 16 36 22 C42 28 30 62 34 64 C40 66 52 30 62 34 C70 37 56 60 64 60 C72 60 80 38 90 40 C98 42 88 58 96 58 C106 58 112 22 122 18 C130 15 124 44 118 60 C116 66 130 40 142 42 C152 44 142 60 152 58 C164 55 170 40 182 38 C192 36 186 52 196 50 C206 48 214 40 226 30', t: 1.25 },
  { d: 'M30 76 C80 68 150 70 222 62', t: 0.3 },
];

const STROKE_GAP = 0.05;

function sigSvg(strokes: Stroke[]): string {
  let at = 0;
  const paths = strokes.map(({ d, t }) => {
    const path = `<path d="${d}" pathLength="1" style="animation-duration:${t}s;animation-delay:${at.toFixed(2)}s"/>`;
    at += t + STROKE_GAP;
    return path;
  });
  return `<svg class="sig" viewBox="0 0 240 90" aria-hidden="true"><g transform="rotate(-4 120 45) skewX(-7)">${paths.join('')}</g></svg>`;
}

/** 다 긋는 데 걸리는 시간 (ms) */
const sigTime = (strokes: Stroke[]): number => (reduceMotion ? 0 : strokes.reduce((sum, stroke) => sum + stroke.t + STROKE_GAP, 0) * 1000);

// ───────────── 머리의 체험판 ─────────────

type SignState = 'none' | 'pending' | 'done';
type DateKind = 'today' | 'yesterday' | 'tomorrow';

class Stopped extends Error {}

function setupDemo(): void {
  const demo = $('#demo');
  const preview = $('#demo-preview');
  const doc = $('#demo-doc');
  const cursor = $('#demo-cursor');
  const rosterBox = $('#demo-roster');
  const dateBox = $('#demo-dates');
  const reasonBox = $('#demo-reasons');
  const daysHint = $('#demo-days-hint');
  const signBtn = $<HTMLButtonElement>('#demo-sign');
  const signHint = $('#demo-sign-hint');
  const sigBox = $('#demo-sig');
  const downloadBtn = $<HTMLButtonElement>('#demo-download');
  const printBtn = $<HTMLButtonElement>('#demo-print');
  const resetBtn = $<HTMLButtonElement>('#demo-reset');
  const fileBox = $('#demo-file');
  const fileName = $('#demo-file-name');
  const fileNote = $('#demo-file-note');

  const roster = parseRoster('1 김가은 김은정\n2 김나래 김보호\n3 박다온 박선우');
  const reasons = ['감기', '독감', '장염', '병원 진료'];
  const DAYS_HINT = '날짜를 고르면 일수를 자동으로 셉니다 (주말·공휴일 제외).';
  const SIGN_HINT = '학부모님이 휴대전화에서 손으로 서명합니다.';
  const OFFSETS: Record<DateKind, number> = { yesterday: -1, today: 0, tomorrow: 1 };

  const state = { student: null as Student | null, start: '', end: '', reason: '', sign: 'none' as SignState };
  let signTimer = 0;
  let fileTimer = 0;

  const field = (name: string): HTMLElement => $(`[data-f="${name}"]`, doc);

  /** 종이가 미리보기 칸보다 길면, 방금 바뀐 자리가 보이게 종이를 올린다. */
  const focusDoc = (target: HTMLElement | null): void => {
    const padTop = parseFloat(getComputedStyle(preview).paddingTop) || 0;
    const overflow = doc.offsetHeight + padTop + 30 - preview.clientHeight;
    if (!target || overflow <= 0) {
      doc.style.transform = '';
      return;
    }
    // 종이를 옮긴 만큼은 종이와 칸에 똑같이 들어 있어 빼면 사라진다.
    const center = target.getBoundingClientRect().top - doc.getBoundingClientRect().top + target.offsetHeight / 2;
    const shift = Math.min(overflow, Math.max(0, center + padTop - preview.clientHeight * 0.45));
    doc.style.transform = `translateY(${-Math.round(shift)}px)`;
  };

  for (const student of roster) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.number = student.number;
    chip.textContent = `${student.number} ${student.name}`;
    rosterBox.append(chip);
  }
  for (const reason of reasons) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.reason = reason;
    chip.textContent = reason;
    reasonBox.append(chip);
  }

  const renderSign = (hint = ''): void => {
    signBtn.dataset.state = state.sign;
    signBtn.textContent = state.sign === 'none' ? '서명 요청 링크 만들기' : state.sign === 'pending' ? '링크를 보냈습니다 · 서명 대기' : '서명 완료 ✓';
    signHint.classList.toggle('is-warn', hint !== '' && state.sign === 'none');
    signHint.textContent = hint || (state.sign === 'none' ? SIGN_HINT : state.sign === 'pending' ? '학부모님이 휴대전화에서 서명하는 중입니다…' : '신고서의 (인) 자리에 넣었습니다.');
    if (state.sign !== 'done') sigBox.innerHTML = '';
    downloadBtn.classList.toggle('is-ready', state.sign === 'done');
  };

  /** 서명받은 내용을 고치면 서명이 빠진다 (앱과 같다). */
  const contentChanged = (): void => {
    fileBox.hidden = true;
    if (state.sign === 'none') return;
    const wasDone = state.sign === 'done';
    window.clearTimeout(signTimer);
    state.sign = 'none';
    renderSign(wasDone ? '내용을 고쳐서 서명이 빠졌습니다 — 다시 요청해 주세요.' : '');
  };

  const renderStudent = (instant = false): void => {
    const s = state.student;
    fill(field('grade'), s ? '3' : '', instant);
    fill(field('classNo'), s ? '2' : '', instant);
    fill(field('number'), s?.number ?? '', instant);
    fill(field('name'), s?.name ?? '', instant);
    fill(field('guardian'), s?.guardian ?? '', instant);
    for (const chip of $$('.chip', rosterBox)) chip.classList.toggle('is-on', chip.dataset.number === s?.number);
  };

  const renderPeriod = (instant = false): void => {
    const count = countSchoolDays(state.start, state.end);
    fill(field('from'), formDate(state.start), instant);
    fill(field('to'), formDate(state.end), instant);
    fill(field('days'), count ? String(count.days) : '', instant);
    daysHint.textContent = count
      ? `${shortDate(state.start)}${state.end !== state.start ? ` ~ ${shortDate(state.end)}` : ''} · ${describeDayCount(count)}`
      : DAYS_HINT;
    for (const chip of $$('.chip', dateBox)) {
      const kind = chip.dataset.date as DateKind | 'plus';
      chip.classList.toggle('is-on', kind !== 'plus' && state.start !== '' && state.start === state.end && state.start === shiftDate(TODAY, OFFSETS[kind]));
    }
  };

  const renderReason = (instant = false): void => {
    fill(field('reason'), state.reason, instant);
    for (const chip of $$('.chip', reasonBox)) chip.classList.toggle('is-on', chip.dataset.reason === state.reason);
  };

  const reset = (): void => {
    window.clearTimeout(signTimer);
    window.clearTimeout(fileTimer);
    state.student = null;
    state.start = '';
    state.end = '';
    state.reason = '';
    state.sign = 'none';
    renderStudent(true);
    renderPeriod(true);
    renderReason(true);
    renderSign();
    for (const spot of $$('button.spot', doc)) setSpot(spot, false);
    fileBox.hidden = true;
    focusDoc(null);
  };

  rosterBox.addEventListener('click', (event) => {
    const chip = (event.target as Element).closest<HTMLElement>('.chip');
    const student = roster.find((s) => s.number === chip?.dataset.number);
    if (!student) return;
    state.student = student;
    renderStudent();
    contentChanged();
    focusDoc(field('name'));
  });

  dateBox.addEventListener('click', (event) => {
    const kind = (event.target as Element).closest<HTMLElement>('.chip')?.dataset.date as DateKind | 'plus' | undefined;
    if (!kind) return;
    if (kind === 'plus') {
      if (!state.start) state.start = state.end = TODAY;
      else state.end = shiftDate(state.end, 1);
    } else {
      state.start = state.end = shiftDate(TODAY, OFFSETS[kind]);
    }
    renderPeriod();
    contentChanged();
    focusDoc(field('to'));
  });

  reasonBox.addEventListener('click', (event) => {
    const reason = (event.target as Element).closest<HTMLElement>('.chip')?.dataset.reason;
    if (!reason) return;
    state.reason = reason;
    renderReason();
    contentChanged();
    focusDoc(field('reason'));
  });

  wireSpots(doc, contentChanged);

  signBtn.addEventListener('click', () => {
    if (state.sign !== 'none') return;
    if (!state.student || !state.start || !state.reason) {
      renderSign('학생 · 날짜 · 사유를 먼저 골라 주세요.');
      signBtn.classList.remove('is-shake');
      void signBtn.offsetWidth;
      signBtn.classList.add('is-shake');
      return;
    }
    state.sign = 'pending';
    renderSign();
    focusDoc(sigBox);
    signTimer = window.setTimeout(() => {
      state.sign = 'done';
      renderSign();
      sigBox.innerHTML = sigSvg(state.student?.guardian === '김보호' ? SIG_KIM_BOHO : SIG_SCRIBBLE);
      focusDoc(sigBox);
    }, reduceMotion ? 0 : 1200);
  });

  const showFile = (ext: 'hwpx' | 'pdf'): void => {
    const monthDay = /^\d{4}-(\d{2})-(\d{2})$/.exec(state.start);
    fileName.textContent = `${['결석신고서', state.student?.name ?? '', monthDay ? `${monthDay[1]}${monthDay[2]}` : ''].filter(Boolean).join('_')}.${ext}`;
    fileNote.textContent = ext === 'hwpx' ? '예시입니다 — 실제 화면에서는 한글 파일이 내려받아집니다' : '예시입니다 — 실제 화면에서는 인쇄 창이 열립니다';
    fileBox.hidden = true;
    void fileBox.offsetWidth;
    fileBox.hidden = false;
    window.clearTimeout(fileTimer);
    fileTimer = window.setTimeout(() => { fileBox.hidden = true; }, 4600);
  };
  downloadBtn.addEventListener('click', () => showFile('hwpx'));
  printBtn.addEventListener('click', () => showFile('pdf'));
  resetBtn.addEventListener('click', reset);

  fill(field('submit'), formDate(TODAY), true);
  reset();

  // ── 저절로 보여 주기: 사람이 손대기 전까지 화살표가 차례로 누른다 ──
  let auto = !reduceMotion;
  let runId = 0;
  let visible = true;
  if ('IntersectionObserver' in window) {
    new IntersectionObserver((entries) => { visible = entries.some((entry) => entry.isIntersecting); }, { threshold: 0.25 }).observe(preview);
  }

  /** 화면에 보이는 동안만 흐르는 시간. 사람이 손대면 멈춘다. */
  const wait = async (ms: number, id: number): Promise<void> => {
    let left = ms;
    while (left > 0) {
      await sleep(Math.min(80, left));
      if (!auto || id !== runId) throw new Stopped();
      if (visible && !document.hidden) left -= 80;
    }
  };

  const press = async (target: HTMLElement, id: number): Promise<void> => {
    if (doc.contains(target)) {
      focusDoc(target);
      await wait(520, id);
    }
    const host = demo.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    cursor.style.transform = `translate(${Math.round(box.left - host.left + box.width * 0.55)}px, ${Math.round(box.top - host.top + box.height * 0.6)}px)`;
    cursor.classList.add('is-on');
    await wait(860, id);
    cursor.classList.add('is-down');
    target.classList.add('is-pressed');
    await wait(140, id);
    cursor.classList.remove('is-down');
    target.classList.remove('is-pressed');
    target.click();
  };

  /** 어제 · 오늘 · 내일 가운데 수업일인 날을 누른다 (주말에 열어도 「0일간」이 나오지 않게). */
  const schoolDayKind = (): DateKind => {
    const kinds: DateKind[] = ['yesterday', 'today', 'tomorrow'];
    return kinds.find((kind) => {
      const day = shiftDate(TODAY, OFFSETS[kind]);
      return countSchoolDays(day, day)?.days === 1;
    }) ?? 'yesterday';
  };

  const play = async (): Promise<void> => {
    const id = ++runId;
    const kind = schoolDayKind();
    try {
      for (;;) {
        reset();
        await wait(1300, id);
        await press($('[data-number="2"]', rosterBox), id);
        await wait(520, id);
        await press($(`[data-date="${kind}"]`, dateBox), id);
        await wait(520, id);
        await press($('[data-reason="감기"]', reasonBox), id);
        await wait(480, id);
        await press($(`[data-word="${kind === 'tomorrow' ? 'before' : 'after'}"]`, doc), id);
        await wait(380, id);
        await press($('[data-mark="ev2"]', doc), id);
        await wait(480, id);
        await press(signBtn, id);
        await wait(1200 + sigTime(SIG_KIM_BOHO) + 900, id);
        await press(downloadBtn, id);
        await wait(4200, id);
        cursor.classList.remove('is-on');
        await wait(600, id);
      }
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
    }
  };

  const takeOver = (event: Event): void => {
    if (!auto || !event.isTrusted) return;
    auto = false;
    runId += 1;
    cursor.classList.remove('is-on', 'is-down');
    for (const pressed of $$('.is-pressed', demo)) pressed.classList.remove('is-pressed');
  };
  demo.addEventListener('pointerdown', takeOver);
  demo.addEventListener('keydown', takeOver);

  if (auto) {
    void play();
  } else {
    // 움직임을 줄인 화면에서는 다 채운 모습을 바로 보여 준다.
    const day = shiftDate(TODAY, OFFSETS[schoolDayKind()]);
    state.student = roster[1] ?? null;
    state.start = state.end = day;
    state.reason = '감기';
    state.sign = 'done';
    renderStudent(true);
    renderPeriod(true);
    renderReason(true);
    renderSign();
    sigBox.innerHTML = sigSvg(SIG_KIM_BOHO);
  }
}

// ───────────── 1 쓰는 법 — 명단 읽기 ─────────────

function setupRoster(): void {
  const input = $<HTMLTextAreaElement>('#roster-input');
  const chips = $('#roster-chips');
  const status = $('#roster-status');
  const MAX = 6;

  const render = (): void => {
    const students = parseRoster(input.value);
    status.textContent = students.length > 0 ? `✓ ${students.length}명을 읽었습니다` : '한 줄에 한 명씩 적어 주세요';
    chips.replaceChildren(...students.slice(0, MAX).map((student, index) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.style.animationDelay = `${index * 45}ms`;
      chip.textContent = `${student.number} ${student.name}`;
      if (student.guardian) {
        const guardian = document.createElement('small');
        guardian.textContent = `보호자 ${student.guardian}`;
        chip.append(guardian);
      }
      return chip;
    }));
    if (students.length > MAX) {
      const more = document.createElement('span');
      more.className = 'chip';
      more.textContent = `… 외 ${students.length - MAX}명`;
      chips.append(more);
    }
  };
  input.addEventListener('input', render);
  render();

  const date = parseDateValue(SAMPLE_DAY);
  if (date) $('#mini-date').textContent = `${date.getFullYear()}. ${date.getMonth() + 1}. ${date.getDate()}.`;
}

// ───────────── 2 알아서 해 주는 것 ─────────────

function setupCalendar(): void {
  const grid = $('#cal-grid');
  const hint = $('.cal__hint');
  const rangeText = $('#cal-range');
  const daysText = $('#cal-days');
  const whyText = $('#cal-why');

  const todayDate = parseDateValue(TODAY) ?? new Date();
  const monday = shiftDate(TODAY, -((todayDate.getDay() + 6) % 7));
  const days = Array.from({ length: 21 }, (_, index) => shiftDate(monday, index));
  // 처음에는 주말을 낀 기간(목 ~ 다음 주 화)을 골라 둔다.
  let start = days[3];
  let end = days[8];
  let picking = false;

  grid.innerHTML = ['월', '화', '수', '목', '금', '토', '일'].map((name) => `<span class="cal__w" aria-hidden="true">${name}</span>`).join('')
    + days.map((value, index) => {
      const date = parseDateValue(value) ?? new Date();
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      const holiday = WEEKDAY_HOLIDAYS[value] ?? '';
      const label = index === 0 || date.getDate() === 1 ? `${date.getMonth() + 1}/${date.getDate()}` : String(date.getDate());
      const classes = ['cal__d', label.length > 2 ? 'is-long' : '', weekend || holiday ? 'is-off' : '', holiday ? 'is-holiday' : '', value === TODAY ? 'is-today' : ''].filter(Boolean).join(' ');
      const name = `${shortDate(value)}${holiday ? ` ${holiday}` : ''}${value === TODAY ? ' 오늘' : ''}`;
      return `<button type="button" class="${classes}" data-date="${value}" aria-label="${escapeHtml(name)}" title="${escapeHtml(name)}">${label}${holiday ? `<small>${escapeHtml(holiday.replace(' 대체공휴일', ' 대체'))}</small>` : ''}</button>`;
    }).join('');

  const render = (): void => {
    for (const cell of $$('.cal__d', grid)) {
      const value = cell.dataset.date ?? '';
      const inside = value >= start && value <= end;
      cell.classList.toggle('is-in', inside);
      cell.setAttribute('aria-pressed', String(inside));
    }
    const count = countSchoolDays(start, end);
    rangeText.textContent = start === end ? `${shortDate(start)} 하루` : `${shortDate(start)} ~ ${shortDate(end)}`;
    daysText.textContent = String(count?.days ?? 0);
    whyText.textContent = count ? describeDayCount(count) : '';
    hint.textContent = picking ? '이제 종료일을 눌러 주세요' : '날짜를 두 번 눌러 기간을 바꿔 보세요';
  };

  grid.addEventListener('click', (event) => {
    const value = (event.target as Element).closest<HTMLElement>('.cal__d')?.dataset.date;
    if (!value) return;
    if (!picking) {
      start = end = value;
    } else if (value < start) {
      end = start;
      start = value;
    } else {
      end = value;
    }
    picking = !picking;
    render();
  });
  render();
}

function setupMarks(): void {
  const box = $('#marks');
  wireSpots(box);
  const picks = $$<HTMLButtonElement>('[data-markchar]');
  for (const pick of picks) {
    pick.addEventListener('click', () => {
      for (const other of picks) {
        other.classList.toggle('is-on', other === pick);
        other.setAttribute('aria-checked', String(other === pick));
      }
      box.style.setProperty('--mark', `"${pick.dataset.markchar ?? '○'}"`);
    });
  }
}

/** 긴 글 — 칸에 맞을 때까지 글자 크기를 줄여 본다 (실제 칸은 글꼴의 글자 폭으로 셈하고, 여기서는 그려서 잰다). */
function setupFit(): void {
  const cell = $('#fit-cell');
  const text = $('#fit-text');
  const badge = $('#fit-badge');
  const input = $<HTMLInputElement>('#fit-input');
  const presetChips = $$<HTMLButtonElement>('[data-fit]');
  const presets = [
    '감기',
    '감기 몸살로 병원 진료 후 가정에서 휴식',
    '독감 확진으로 의사 소견에 따라 해열 후 24시간이 지날 때까지 등교하지 않고 가정에서 요양함',
  ];
  const tries = [
    { px: 16, lines: 1, label: '10pt · 한 줄', shrunk: false },
    { px: 16, lines: 2, label: '10pt · 두 줄로 넘김', shrunk: false },
    { px: 12, lines: 2, label: '7.5pt 로 줄여 두 줄', shrunk: true },
  ];

  const fit = (): void => {
    const value = input.value.trim();
    text.textContent = value || '(병명 또는 사유)';
    let chosen: (typeof tries)[number] | null = null;
    for (const attempt of tries) {
      text.style.fontSize = `${attempt.px}px`;
      if (Math.round(text.getBoundingClientRect().height / (attempt.px * 1.5)) <= attempt.lines) {
        chosen = attempt;
        break;
      }
    }
    cell.classList.toggle('is-over', !chosen);
    badge.classList.toggle('is-shrunk', chosen?.shrunk === true);
    badge.classList.toggle('is-over', !chosen);
    badge.textContent = chosen ? chosen.label : '그래도 넘칩니다 → 미리보기 위에 경고가 뜹니다';
  };

  let auto = !reduceMotion;
  let at = 1;
  const choose = (index: number): void => {
    at = index;
    input.value = presets[index] ?? '';
    for (const chip of presetChips) chip.classList.toggle('is-on', chip.dataset.fit === String(index));
    fit();
  };
  for (const chip of presetChips) {
    chip.addEventListener('click', () => {
      auto = false;
      choose(Number(chip.dataset.fit));
    });
  }
  input.addEventListener('focus', () => { auto = false; });
  input.addEventListener('input', () => {
    for (const chip of presetChips) chip.classList.remove('is-on');
    fit();
  });
  window.addEventListener('resize', fit);
  void document.fonts?.ready.then(fit);
  choose(at);

  // 손대기 전까지는 짧은 글 → 긴 글 → 아주 긴 글을 번갈아 보여 준다.
  whenSeen(cell, () => {
    const timer = window.setInterval(() => {
      if (!auto) {
        window.clearInterval(timer);
        return;
      }
      if (!document.hidden) choose((at + 1) % presets.length);
    }, 2600);
  });
}

// ───────────── 빈칸 ↔ 채운 줄 (2 · 6) ─────────────

/** 글자 그대로인 곳은 문자열, 빈칸은 [칸 수, 넣을 값] — 넣을 값의 폭은 빈칸과 같다 (한글은 두 칸). */
type SlotPart = string | [blank: number, value: string];
interface SlotLine { note: string; parts: SlotPart[] }

function slotLines(): SlotLine[] {
  const date = parseDateValue(SAMPLE_DAY) ?? new Date();
  const three = (n: number): string => String(n).padStart(3, ' ');
  return [
    { note: '「제 학년 반 번」', parts: ['제', [3, ' 3 '], '학년', [3, ' 2 '], '반', [3, ' 2 '], '번'] },
    { note: '「년 월 일부터」', parts: [[4, String(date.getFullYear())], '년', [3, three(date.getMonth() + 1)], '월', [3, three(date.getDate())], '일부터'] },
    { note: '「보호자(법정대리인) … (인)」', parts: ['보호자(법정대리인)', [10, '  김보호  '], '(인)'] },
  ];
}

const withDots = (text: string): string => escapeHtml(text).replace(/ /g, '<span class="dot">·</span>');

function slotLineHtml(line: SlotLine, filled: boolean): string {
  return line.parts.map((part) => (typeof part === 'string'
    ? withDots(part)
    : `<span class="slot${filled ? ' is-filled' : ''}" data-blank="${part[0]}" data-value="${escapeHtml(part[1])}">${withDots(filled ? part[1] : ' '.repeat(part[0]))}</span>`)).join('');
}

function setupSlots(): void {
  const lines = slotLines();

  // 2 의 작은 그림: 양식 줄과 채운 줄을 눈금자 사이에 두고 나란히.
  $('#slots-mini').innerHTML = [lines[0], lines[2]].map((line) => `<p>${slotLineHtml(line, false)}</p><p>${slotLineHtml(line, true)}</p><div class="ruler"></div>`).join('');

  // 6 의 큰 그림: 눌러서 채우고 비운다.
  const main = $('#slots-main');
  const toggle = $<HTMLButtonElement>('#slots-toggle');
  main.innerHTML = lines.map((line) => `<p class="slots__c">// ${escapeHtml(line.note)}</p><p>${slotLineHtml(line, false)}</p>`).join('');
  const slots = $$('.slot', main);
  let filled = false;
  let run = 0;

  const set = async (next: boolean): Promise<void> => {
    const id = ++run;
    filled = next;
    toggle.textContent = next ? '비우기 ↺' : '채우기 ▶';
    toggle.setAttribute('aria-pressed', String(next));
    for (const slot of slots) {
      if (id !== run) return;
      slot.classList.toggle('is-filled', next);
      slot.innerHTML = withDots(next ? slot.dataset.value ?? '' : ' '.repeat(Number(slot.dataset.blank)));
      if (next && !reduceMotion) await sleep(170);
    }
  };
  toggle.addEventListener('click', () => { void set(!filled); });
  whenSeen(main, () => { window.setTimeout(() => { if (!filled) void set(true); }, 700); }, 0.6);
}

// ───────────── 3 보호자 서명 ─────────────

function setupSign(): void {
  const stage = $('#signstage');
  const pad = $('#ph-pad');
  const view = $('#ph-view');
  const canvas = $<HTMLCanvasElement>('#ph-canvas');
  const clearBtn = $<HTMLButtonElement>('#ph-clear');
  const guide = $('#ph-guide');
  const submit = $<HTMLButtonElement>('#ph-submit');
  const wire = $('.wire', stage);
  const card = $('#signcard');
  const cardState = $('#signcard-state');
  const sigBox = $('#sign-sig');
  const tryBtn = $<HTMLButtonElement>('#sign-try');
  let signature: SignaturePad | null = null;
  let run = 0;

  fill($('[data-f="submit2"]', stage), formDate(TODAY), true);
  $('#ph-period').textContent = `${shortDate(SAMPLE_DAY)} 하루`;
  const monthDay = /^\d{4}-(\d{2})-(\d{2})$/.exec(SAMPLE_DAY);
  if (monthDay) $('#chat-file').textContent = `결석신고서_김나래_${monthDay[1]}${monthDay[2]}.hwpx`;

  const setCard = (done: boolean): void => {
    card.dataset.state = done ? 'done' : 'wait';
    cardState.textContent = done ? '서명 완료' : '서명 대기';
    if (!done) return;
    card.classList.remove('is-bump');
    void card.offsetWidth;
    card.classList.add('is-bump');
  };

  /** 제출 → 암호화된 서명이 건너가고 → 신고서의 (인) 자리에 놓인다. */
  const deliver = async (signatureHtml: string, id: number): Promise<void> => {
    submit.classList.add('is-pressed');
    await sleep(200);
    submit.classList.remove('is-pressed');
    wire.classList.remove('is-sending');
    void wire.offsetWidth;
    wire.classList.add('is-sending');
    await sleep(reduceMotion ? 0 : 900);
    if (id !== run) return;
    sigBox.innerHTML = signatureHtml;
    setCard(true);
  };

  const leaveDrawing = (): void => {
    clearBtn.hidden = true;
    guide.hidden = true;
    submit.classList.remove('is-live');
    submit.disabled = false;
    submit.tabIndex = -1;
  };

  const playExample = async (): Promise<void> => {
    const id = ++run;
    leaveDrawing();
    pad.dataset.state = 'demo';
    view.innerHTML = '';
    sigBox.innerHTML = '';
    setCard(false);
    tryBtn.textContent = '✍️ 직접 서명해 보기';
    await sleep(reduceMotion ? 0 : 700);
    if (id !== run) return;
    view.innerHTML = sigSvg(SIG_KIM_BOHO);
    await sleep(sigTime(SIG_KIM_BOHO) + (reduceMotion ? 0 : 500));
    if (id !== run) return;
    await deliver(sigSvg(SIG_KIM_BOHO), id);
  };

  const startDrawing = (): void => {
    run += 1;
    pad.dataset.state = 'draw';
    sigBox.innerHTML = '';
    setCard(false);
    clearBtn.hidden = false;
    guide.hidden = false;
    submit.classList.add('is-live');
    submit.tabIndex = 0;
    submit.disabled = true;
    signature ??= createSignaturePad(canvas, () => { submit.disabled = !signature || signature.isEmpty(); });
    signature.clear();
    tryBtn.textContent = '↺ 예시로 돌아가기';
    canvas.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
  };

  clearBtn.addEventListener('click', () => signature?.clear());
  submit.addEventListener('click', () => {
    if (pad.dataset.state !== 'draw' || !signature || signature.isEmpty()) return;
    const png = signature.toPng();
    if (!png) return;
    const id = ++run;
    const src = `data:image/png;base64,${png}`;
    leaveDrawing();
    pad.dataset.state = 'done';
    view.innerHTML = `<img alt="쓴 서명" src="${src}" />`;
    tryBtn.textContent = '✍️ 다시 서명해 보기';
    void deliver(`<img alt="" src="${src}" />`, id);
  });
  tryBtn.addEventListener('click', () => {
    if (pad.dataset.state === 'draw') void playExample();
    else startDrawing();
  });

  whenSeen(stage, () => { void playExample(); }, 0.4);
}

// ───────────── 시작 ─────────────

function setupPage(): void {
  const root = document.documentElement;
  root.classList.add('js-ready');

  const nav = $('#nav');
  const onScroll = (): void => { nav.classList.toggle('is-scrolled', window.scrollY > 8); };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const items = $$('[data-reveal]');
  if (reduceMotion || !('IntersectionObserver' in window)) {
    for (const item of items) item.classList.add('is-in');
    return;
  }
  const watcher = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-in');
      watcher.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -7% 0px', threshold: 0.08 });
  for (const item of items) watcher.observe(item);
}

setupPage();
setupDemo();
setupRoster();
setupCalendar();
setupMarks();
setupFit();
setupSlots();
setupSign();
setupCredit();
