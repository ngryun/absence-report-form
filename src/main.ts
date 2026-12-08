/**
 * 결석신고서 작성 — 엔트리.
 *
 * 왼쪽 폼의 값을 모아(AbsenceValues) 양식 HWPX 에 채워 넣고(absence-fill.ts), 그 파일을 미리보기 엔진(rhwp)에
 * 올려 오른쪽에 그린다. 내려받는 파일도 같은 방법으로 만든 HWPX 이다 — 양식의 글꼴·표·여백은 건드리지 않는다.
 */
import type { WasmBridge } from '@/core/wasm-bridge';
import type { CanvasView } from '@/view/canvas-view';
import { createWasmBridge, fetchTemplateBytes } from './template-loader';
import { mountPreview, redrawPreview } from './preview';
import { preloadFonts, registerFontFaces } from './fonts';
import { printPdf, renderFirstPagePng, type PdfSaveResult } from './print-pdf';
import { buildHwpx, openTemplate, type AbsenceTemplate } from './absence-document.ts';
import { DEFAULT_MARK, emptyValues, fieldLabel, type AbsenceValues } from './absence-fill.ts';
import { countSchoolDays, describeDayCount, shiftDate, shortDate, todayValue } from './date-utils.ts';
import { findByName, findByNumber, parseRoster, type Student } from './roster.ts';
import { setupSignPanel, type SignPanel } from './sign-panel.ts';
import type { SharedReport, SignedRecord } from './sign-link.ts';

// ---------------------------------------------------------------------------
// 화면 요소

const formEl = document.getElementById('absence-form') as HTMLFormElement;
const statusEl = document.getElementById('status') as HTMLElement;
const previewContainer = document.getElementById('scroll-container') as HTMLElement;
const pageWarningEl = document.getElementById('page-warning') as HTMLElement;
const rosterTextEl = document.getElementById('roster-text') as HTMLTextAreaElement;
const rosterChipsEl = document.getElementById('roster-chips') as HTMLElement;
const rosterStatusEl = document.getElementById('roster-status') as HTMLElement;
const rosterEmptyHintEl = document.getElementById('roster-empty-hint') as HTMLElement;
const rosterNamesEl = document.getElementById('roster-names') as HTMLDataListElement;
const reasonChipsEl = document.getElementById('reason-chips') as HTMLElement;
const issuerOptionsEl = document.getElementById('issuer-options') as HTMLDataListElement;
const daysHintEl = document.getElementById('days-hint') as HTMLElement;
const queueEl = document.getElementById('queue') as HTMLElement;
const queueListEl = document.getElementById('queue-list') as HTMLElement;
const queueTitleEl = document.getElementById('queue-title') as HTMLElement;

// ---------------------------------------------------------------------------
// 폼 ↔ 값

const TEXT_FIELDS = [
  'grade', 'classNo', 'number', 'studentName', 'startDate', 'endDate', 'days', 'reason', 'evidenceOther',
  'submitDate', 'guardianName', 'schoolName', 'teacherEvidenceOther', 'confirmOther', 'confirmDate',
  'confirmHour', 'confirmPerson', 'issueDate', 'issuer', 'teacherDate', 'teacherName',
  // 받은 보호자 서명 그림 — 화면에 보이지 않는 칸에 둔다 (sign-panel.ts 가 넣고 뺀다).
  'guardianSign',
] as const;
const RADIO_FIELDS = ['timing', 'disposal', 'absenceType', 'confirmMethod', 'mark'] as const;
const CHECK_FIELDS = ['evidenceDoctor', 'evidencePharmacy'] as const;

/** 「새로 작성」해도 남기는 칸 — 학급·학교는 한 번 적으면 계속 쓴다. */
const STICKY_FIELDS: ReadonlyArray<keyof AbsenceValues> = ['grade', 'classNo', 'schoolName', 'teacherName', 'mark'];
/** 「담고 다음 학생」에서 비우는 칸 — 나머지(기간·사유·확인 내용)는 같은 날 결석한 다음 학생에게 그대로 쓴다. */
const STUDENT_FIELDS: ReadonlyArray<keyof AbsenceValues> = ['number', 'studentName', 'guardianName', 'guardianSign'];

function input(name: string): HTMLInputElement {
  return formEl.elements.namedItem(name) as HTMLInputElement;
}

function radios(name: string): HTMLInputElement[] {
  return [...formEl.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)];
}

function readForm(): AbsenceValues {
  const values = emptyValues() as unknown as Record<string, unknown>;
  for (const name of TEXT_FIELDS) values[name] = input(name).value.trim();
  for (const name of RADIO_FIELDS) values[name] = radios(name).find((el) => el.checked)?.value ?? '';
  for (const name of CHECK_FIELDS) values[name] = input(name).checked;
  values.teacherEvidence = radios('teacherEvidence').filter((el) => el.checked).map((el) => el.value);
  if (!values.mark) values.mark = DEFAULT_MARK;
  return values as unknown as AbsenceValues;
}

function writeForm(values: AbsenceValues): void {
  const record = values as unknown as Record<string, unknown>;
  for (const name of TEXT_FIELDS) input(name).value = String(record[name] ?? '');
  for (const name of RADIO_FIELDS) {
    const wanted = String(record[name] ?? '');
    const options = radios(name);
    const match = options.find((el) => el.value === wanted) ?? options[0];
    for (const el of options) el.checked = el === match;
  }
  for (const name of CHECK_FIELDS) input(name).checked = Boolean(record[name]);
  const evidence = new Set(values.teacherEvidence ?? []);
  for (const el of radios('teacherEvidence')) el.checked = evidence.has(el.value);
}

/** 저장본·옛 버전에서 온 값을 지금 구조에 맞춘다 (모르는 키는 버리고 빠진 키는 기본값). */
function normalizeValues(raw: unknown): AbsenceValues {
  const base = emptyValues() as unknown as Record<string, unknown>;
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(base)) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === typeof base[key] && !Array.isArray(base[key])) base[key] = value;
      else if (Array.isArray(base[key]) && Array.isArray(value)) base[key] = value.filter((item) => typeof item === 'string');
    }
  }
  return base as unknown as AbsenceValues;
}

const hasStudent = (values: AbsenceValues): boolean => Boolean(values.studentName || values.number);

// ---------------------------------------------------------------------------
// 브라우저 저장 (이 컴퓨터에만 — 어디로도 보내지 않는다)

const STORAGE_PREFIX = 'absence-report-form:';
const DRAFT_KEY = `${STORAGE_PREFIX}draft:v1`;
const ROSTER_KEY = `${STORAGE_PREFIX}roster:v1`;
const RECENT_KEY = `${STORAGE_PREFIX}recent:v1`;

function loadJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function saveJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장소를 못 써도(비공개 모드 등) 이번 방문은 그대로 쓴다 */ }
}

interface Draft {
  values: AbsenceValues;
  daysManual: boolean;
  queue: AbsenceValues[];
}

/** 모아 둔 신고서 — 내려받거나 인쇄할 때 한 장씩 쪽을 나눠 함께 나간다. */
let queue: AbsenceValues[] = [];
/** 일수를 손으로 고쳤으면 기간을 바꿔도 덮어쓰지 않는다. */
let daysManual = false;
let roster: Student[] = [];

function saveDraft(): void {
  const draft: Draft = { values: readForm(), daysManual, queue };
  saveJson(DRAFT_KEY, draft);
}

// ---------------------------------------------------------------------------
// 알림

let statusTimer = 0;
function setStatus(message: string, isError = false, sticky = false): void {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
  statusEl.classList.add('is-visible');
  window.clearTimeout(statusTimer);
  if (!sticky) statusTimer = window.setTimeout(() => statusEl.classList.remove('is-visible'), isError ? 7000 : 3500);
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---------------------------------------------------------------------------
// 탭 · 폼 접기

function setupTabs(): void {
  const tabs = [...formEl.querySelectorAll<HTMLButtonElement>('[data-form-tab]')];
  const select = (tab: HTMLButtonElement, focus = false): void => {
    for (const other of tabs) {
      const active = other === tab;
      other.setAttribute('aria-selected', String(active));
      other.tabIndex = active ? 0 : -1;
      const panel = document.getElementById(other.getAttribute('aria-controls')!);
      if (panel) panel.hidden = !active;
    }
    if (focus) tab.focus();
  };
  for (const tab of tabs) {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      event.preventDefault();
      const next = tabs[(tabs.indexOf(tab) + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next, true);
    });
  }
}

/** 미리보기가 보이게 한다 — 휴대폰에서는 입력 폼을 접어야 보인다. (setupPanelToggle 이 채운다) */
let revealPreview: () => void = () => { /* 아직 준비 전 */ };

function setupPanelToggle(): void {
  const body = document.querySelector('.app-body') as HTMLElement;
  const toggle = document.getElementById('btn-toggle-panel') as HTMLButtonElement;
  const label = toggle.querySelector('.panel-toggle__label') as HTMLElement;
  const setCollapsed = (collapsed: boolean): void => {
    body.classList.toggle('panel-collapsed', collapsed);
    toggle.setAttribute('aria-expanded', String(!collapsed));
    label.textContent = collapsed ? '입력 폼 열기' : '입력 폼 접기';
  };
  // 휴대폰에서는 미리보기가 먼저 보이게 접어 둔다.
  setCollapsed(window.matchMedia('(max-width: 800px)').matches);
  toggle.addEventListener('click', () => setCollapsed(!body.classList.contains('panel-collapsed')));
  revealPreview = () => {
    if (window.matchMedia('(max-width: 800px)').matches) setCollapsed(true);
  };
  document.getElementById('btn-show-preview')?.addEventListener('click', () => setCollapsed(true));
  document.getElementById('btn-mobile-edit')?.addEventListener('click', () => setCollapsed(false));
}

// ---------------------------------------------------------------------------
// 학생 명단

function renderRoster(): void {
  const current = readForm();
  const queued = new Set(queue.map((item) => `${item.number}|${item.studentName}`));
  rosterChipsEl.replaceChildren(...roster.map((student) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip';
    chip.dataset.number = student.number;
    const no = document.createElement('b');
    no.textContent = student.number;
    chip.append(no, student.name);
    if (student.number === current.number && student.name === current.studentName) chip.classList.add('is-active');
    else if (queued.has(`${student.number}|${student.name}`)) chip.classList.add('is-queued');
    chip.title = `${student.number}번 ${student.name}${queued.has(`${student.number}|${student.name}`) ? ' — 모아 둔 신고서가 있습니다' : ''}`;
    return chip;
  }));
  rosterEmptyHintEl.hidden = roster.length > 0;
  rosterNamesEl.replaceChildren(...roster.map((student) => {
    const option = document.createElement('option');
    option.value = student.name;
    option.label = `${student.number}번`;
    return option;
  }));
  rosterStatusEl.textContent = roster.length > 0
    ? `학생 ${roster.length}명을 읽었습니다${roster.some((s) => s.guardian) ? ` (보호자 ${roster.filter((s) => s.guardian).length}명 포함)` : ''}.`
    : (rosterTextEl.value.trim() ? '읽을 수 있는 학생이 없습니다. 한 줄에 「번호 이름」 순서로 적어 주세요.' : '');
}

function pickStudent(student: Student): void {
  input('number').value = student.number;
  input('studentName').value = student.name;
  // 보호자 칸은 학생마다 다르므로, 명단에 보호자가 없으면 앞 학생의 이름이 남지 않게 비운다.
  input('guardianName').value = student.guardian;
  onFormChanged();
}

function setupRoster(): void {
  rosterTextEl.value = loadJson<string>(ROSTER_KEY) ?? '';
  roster = parseRoster(rosterTextEl.value);
  rosterTextEl.addEventListener('input', () => {
    roster = parseRoster(rosterTextEl.value);
    saveJson(ROSTER_KEY, rosterTextEl.value);
    renderRoster();
  });
  rosterChipsEl.addEventListener('click', (event) => {
    const chip = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-number]');
    const student = chip && findByNumber(roster, chip.dataset.number ?? '');
    if (student) pickStudent(student);
  });
  // 번호만 치면 이름이, 이름을 고르면 번호가 따라온다.
  input('number').addEventListener('input', () => {
    const student = findByNumber(roster, input('number').value);
    if (!student) return;
    input('studentName').value = student.name;
    input('guardianName').value = student.guardian;
  });
  input('studentName').addEventListener('input', () => {
    const student = findByName(roster, input('studentName').value);
    if (!student) return;
    input('number').value = student.number;
    if (student.guardian) input('guardianName').value = student.guardian;
  });
}

// ---------------------------------------------------------------------------
// 기간 · 일수

function syncPeriod(changed?: 'startDate' | 'endDate'): void {
  const start = input('startDate');
  const end = input('endDate');
  // 종료일이 비었거나 시작일보다 앞서면 하루짜리 결석으로 본다.
  if (start.value && (!end.value || end.value < start.value)) {
    if (changed === 'endDate' && end.value) start.value = end.value;
    else end.value = start.value;
  }
  const count = countSchoolDays(start.value, end.value);
  const auto = count ? String(count.days) : '';
  const days = input('days');
  if (!daysManual) days.value = auto;
  else if (days.value.trim() === '' || days.value.trim() === auto) {
    daysManual = false;
    days.value = auto;
  }
  daysHintEl.classList.toggle('is-manual', daysManual);
  if (!count) {
    daysHintEl.textContent = start.value || end.value ? '' : '날짜를 고르면 일수를 자동으로 셉니다 (주말·공휴일 제외).';
    return;
  }
  const period = start.value === end.value ? shortDate(start.value) : `${shortDate(start.value)}~${shortDate(end.value)}`;
  daysHintEl.textContent = `${period} · ${describeDayCount(count)}`;
  if (daysManual) {
    daysHintEl.append(' · 직접 고침 ');
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.textContent = '자동으로';
    reset.addEventListener('click', () => {
      daysManual = false;
      onFormChanged();
    });
    daysHintEl.append(reset);
  }
}

function setupPeriod(): void {
  // 날짜를 바꾸면 직접 고친 일수는 버리고 다시 센다 — 옛 일수가 새 기간에 남아 있으면 틀린 서류가 된다.
  for (const name of ['startDate', 'endDate'] as const) {
    input(name).addEventListener('input', () => {
      daysManual = false;
      syncPeriod(name);
    });
  }
  input('days').addEventListener('input', () => {
    daysManual = input('days').value.trim() !== '';
    syncPeriod();
  });
  for (const button of formEl.querySelectorAll<HTMLButtonElement>('[data-date-shortcut]')) {
    button.addEventListener('click', () => {
      const start = input('startDate');
      const end = input('endDate');
      const today = todayValue();
      switch (button.dataset.dateShortcut) {
        case 'today': start.value = end.value = today; break;
        case 'yesterday': start.value = end.value = shiftDate(today, -1); break;
        case 'tomorrow': start.value = end.value = shiftDate(today, 1); break;
        case 'single': end.value = start.value; break;
        case 'plus': end.value = shiftDate(end.value || start.value || today, 1); if (!start.value) start.value = end.value; break;
        default: break;
      }
      daysManual = false;
      onFormChanged();
    });
  }
}

// ---------------------------------------------------------------------------
// 빠른 선택 칩 · 최근 값

const REASON_PRESETS = ['감기', '독감', '장염', '발열', '복통', '두통', '병원 진료', '코로나19'];
const RECENT_LIMIT = 6;

interface Recents { reason: string[]; issuer: string[] }
let recents: Recents = { reason: [], issuer: [] };

function renderRecents(): void {
  const current = input('reason').value.trim();
  const custom = recents.reason.filter((value) => !REASON_PRESETS.includes(value));
  reasonChipsEl.replaceChildren(...[...REASON_PRESETS, ...custom].map((value) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `chip${REASON_PRESETS.includes(value) ? '' : ' chip--recent'}${value === current ? ' is-active' : ''}`;
    chip.dataset.reason = value;
    chip.textContent = value;
    if (!REASON_PRESETS.includes(value)) chip.title = '최근에 적은 사유';
    return chip;
  }));
  issuerOptionsEl.replaceChildren(...recents.issuer.map((value) => {
    const option = document.createElement('option');
    option.value = value;
    return option;
  }));
}

/** 내려받기·인쇄·담기 때 사유와 발행기관을 기억해 다음에 칩·자동완성으로 내놓는다. */
function rememberRecents(records: AbsenceValues[]): void {
  const push = (list: string[], value: string): string[] =>
    (value ? [value, ...list.filter((item) => item !== value)].slice(0, RECENT_LIMIT) : list);
  for (const record of records) {
    recents = { reason: push(recents.reason, record.reason), issuer: push(recents.issuer, record.issuer) };
  }
  saveJson(RECENT_KEY, recents);
  renderRecents();
}

function setupChips(): void {
  const saved = loadJson<Partial<Recents>>(RECENT_KEY);
  const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((item): item is string => typeof item === 'string') : []);
  recents = { reason: strings(saved?.reason), issuer: strings(saved?.issuer) };
  reasonChipsEl.addEventListener('click', (event) => {
    const chip = (event.target as HTMLElement).closest<HTMLButtonElement>('button[data-reason]');
    if (!chip) return;
    const reason = input('reason');
    reason.value = reason.value.trim() === chip.dataset.reason ? '' : chip.dataset.reason ?? '';
    onFormChanged();
  });
  for (const button of formEl.querySelectorAll<HTMLButtonElement>('[data-fill]')) {
    button.addEventListener('click', () => {
      input(button.dataset.fill!).value = button.dataset.value ?? '';
      onFormChanged();
    });
  }
  for (const button of formEl.querySelectorAll<HTMLButtonElement>('[data-set-today]')) {
    button.addEventListener('click', () => {
      input(button.dataset.setToday!).value = todayValue();
      onFormChanged();
    });
  }
  document.getElementById('btn-teacher-date-same')?.addEventListener('click', () => {
    input('teacherDate').value = input('submitDate').value;
    onFormChanged();
  });
  // 담임 확인 증명서류: 「없음」은 다른 낱말과 함께 고르지 않는다.
  for (const box of radios('teacherEvidence')) {
    box.addEventListener('change', () => {
      if (!box.checked) return;
      for (const other of radios('teacherEvidence')) {
        if (other !== box && (box.value === '없음' || other.value === '없음')) other.checked = false;
      }
    });
  }
}

function syncConditionalFields(): void {
  const otherMethod = radios('confirmMethod').find((el) => el.checked)?.value === 'other';
  const label = formEl.querySelector<HTMLElement>('[data-confirm-other]');
  if (label) label.hidden = !otherMethod;
}

// ---------------------------------------------------------------------------
// 모아 둔 신고서

function queueLabel(values: AbsenceValues): string {
  const who = [values.number && `${values.number}번`, values.studentName].filter(Boolean).join(' ') || '(이름 없음)';
  const from = shortDate(values.startDate).replace(/\(.\)$/, '');
  const to = shortDate(values.endDate).replace(/\(.\)$/, '');
  const period = from && to && from !== to ? `${from}~${to}` : from;
  return period ? `${who} · ${period}` : who;
}

function renderQueue(): void {
  queueEl.hidden = queue.length === 0;
  queueTitleEl.textContent = `모아 둔 신고서 ${queue.length}장 — 내려받기·인쇄에 함께 나갑니다`;
  queueListEl.replaceChildren(...queue.map((values, index) => {
    const item = document.createElement('span');
    item.className = 'queue__item';
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = queueLabel(values);
    open.title = '다시 꺼내 고치기';
    open.addEventListener('click', () => reopenQueued(index));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'queue__remove';
    remove.textContent = '✕';
    remove.setAttribute('aria-label', `${queueLabel(values)} 빼기`);
    remove.addEventListener('click', () => {
      queue.splice(index, 1);
      onFormChanged();
    });
    item.append(open, remove);
    return item;
  }));
}

function addToQueue(): void {
  const values = readForm();
  if (!hasStudent(values)) {
    setStatus('담을 학생이 없습니다. 번호나 성명을 먼저 적어 주세요.', true);
    input('number').focus();
    return;
  }
  queue.push(values);
  rememberRecents([values]);
  for (const name of STUDENT_FIELDS) input(name).value = '';
  onFormChanged();
  scrollPreviewTo = Infinity;
  setStatus(`${queueLabel(values)} 신고서를 담았습니다. 다음 학생을 고르세요 (기간·사유는 그대로 두었습니다).`);
  input('number').focus();
}

/** 모아 둔 신고서를 폼으로 다시 꺼낸다. 적던 신고서에 학생이 있으면 그 자리에 대신 넣어 둔다. */
function reopenQueued(index: number): void {
  const current = readForm();
  const [picked] = queue.splice(index, 1, ...(hasStudent(current) ? [current] : []));
  // 학급·학교·표시 기호는 지금 설정을 따른다.
  writeForm({ ...picked, schoolName: current.schoolName, mark: current.mark });
  daysManual = picked.days !== String(countSchoolDays(picked.startDate, picked.endDate)?.days ?? '');
  onFormChanged();
}

// ---------------------------------------------------------------------------
// 미리보기

let wasm: WasmBridge | null = null;
let template: AbsenceTemplate | null = null;
let canvasView: CanvasView | null = null;
let renderTimer = 0;
let warnedMissing = false;
/** 다음에 그린 뒤 미리보기를 이 순번의 신고서(쪽)로 옮긴다. 끝 쪽은 Infinity. */
let scrollPreviewTo: number | null = null;

/** 미리보기에 그릴 신고서들 — 모아 둔 것 뒤에 지금 적는 것. */
function previewRecords(): AbsenceValues[] {
  return [...queue, readForm()];
}

/** 내려받거나 인쇄할 신고서들 — 모아 둔 것이 있는데 지금 폼에 학생이 없으면(다음 학생 대기 중) 빈 장은 뺀다. */
function outputRecords(): AbsenceValues[] {
  const current = readForm();
  return queue.length > 0 && !hasStudent(current) ? [...queue] : [...queue, current];
}

function loadIntoPreview(records: AbsenceValues[]): void {
  if (!wasm || !template) return;
  const { bytes, missing, shrunk, overflow } = buildHwpx(template, records, { mode: 'preview' });
  wasm.loadDocument(bytes, 'absence-report.hwpx');
  if (missing.length > 0 && !warnedMissing) {
    warnedMissing = true;
    const labels = missing.map(fieldLabel).join(', ');
    console.warn('[absence-form] 양식에서 찾지 못한 칸:', labels);
    setStatus(`양식에서 찾지 못해 채우지 못하는 칸이 있습니다: ${labels}`, true);
  }
  // 양식이 한 쪽에 꽉 차 있어 줄이 하나만 늘어도 표가 다음 쪽으로 밀린다. 길면 글자를 줄여 칸에 맞추고(shrunk),
  // 그래도 넘치면(overflow) 알린다 — 미리보기 엔진은 표가 늘어나는 것을 쪽 수로 알려 주지 않을 때가 있어 직접 센다.
  const describe = (notes: typeof overflow): string => [...new Set(notes.map(({ record, field }) =>
    `${records.length > 1 ? `${record + 1}번째 장 ` : ''}「${fieldLabel(field)}」`))].join(', ');
  const spilled = wasm.pageCount > records.length;
  pageWarningEl.hidden = overflow.length === 0 && !spilled;
  pageWarningEl.classList.toggle('is-note', false);
  if (overflow.length > 0) {
    pageWarningEl.textContent = `${describe(overflow)} 칸의 글이 길어 줄이 넘칩니다. 한글에서 열면 신고서가 다음 쪽으로 밀릴 수 있으니 글을 줄여 주세요.`;
  } else if (spilled) {
    pageWarningEl.textContent = '내용이 길어 신고서가 다음 쪽으로 넘어갑니다. 결석내용·기타 칸의 글을 줄여 주세요.';
  } else if (shrunk.length > 0) {
    pageWarningEl.hidden = false;
    pageWarningEl.classList.add('is-note');
    pageWarningEl.textContent = `${describe(shrunk)} 칸은 글이 길어 글자 크기를 줄여 칸에 맞췄습니다.`;
  }
}

function fitPreviewZoom(): void {
  if (!wasm || !canvasView || wasm.pageCount === 0) return;
  const pageWidth = wasm.getPageInfo(0).width;
  const available = previewContainer.clientWidth - 40;
  if (pageWidth <= 0 || available <= 0) return;
  const zoom = Math.max(0.3, Math.min(1, available / pageWidth));
  const manager = canvasView.getViewportManager();
  if (Math.abs(manager.getZoom() - zoom) > 0.01) manager.setZoom(zoom);
}

function renderNow(): void {
  window.clearTimeout(renderTimer);
  if (!wasm || !template) return;
  try {
    loadIntoPreview(previewRecords());
    if (!canvasView) {
      canvasView = mountPreview(previewContainer, wasm);
      fitPreviewZoom();
    } else {
      redrawPreview();
    }
    if (scrollPreviewTo !== null) {
      const page = Math.max(0, Math.min(scrollPreviewTo, wasm.pageCount - 1));
      scrollPreviewTo = null;
      const offset = canvasView.getVirtualScroll().getPageOffset(page);
      previewContainer.scrollTop = Math.max(0, offset - 10);
    }
  } catch (err) {
    console.error('[absence-form] 미리보기 실패:', err);
    setStatus(`미리보기를 그리지 못했습니다: ${describeError(err)}`, true);
  }
}

/** 폼이 바뀔 때마다: 딸린 칸을 맞추고, 저장하고, 미리보기를 다시 그린다. */
function onFormChanged(): void {
  syncPeriod();
  signPanel?.sync();
  syncConditionalFields();
  renderRoster();
  renderRecents();
  renderQueue();
  saveDraft();
  window.clearTimeout(renderTimer);
  renderTimer = window.setTimeout(renderNow, 120);
}

// ---------------------------------------------------------------------------
// 보호자 서명 받기

let signPanel: SignPanel | null = null;

function setupSigning(): void {
  signPanel = setupSignPanel({
    values: readForm,
    queue: () => queue,
    setSign(png, name) {
      input('guardianSign').value = png;
      if (name !== undefined) input('guardianName').value = name;
    },
    loadReport(report: SharedReport, signature: SignedRecord | null) {
      const current = readForm();
      // 학교 이름은 지금 설정을 따르고, 담임 확인 칸은 그대로 둔다.
      writeForm({
        ...current, ...report, schoolName: current.schoolName,
        guardianName: signature?.name ?? report.guardianName, guardianSign: signature?.png ?? '',
      });
      daysManual = report.days !== String(countSchoolDays(report.startDate, report.endDate)?.days ?? '');
      onFormChanged();
    },
    changed: onFormChanged,
    showPreview(queueIndex) {
      // 모아 둔 신고서 뒤에 지금 폼의 신고서가 온다 (previewRecords).
      scrollPreviewTo = queueIndex ?? queue.length;
      revealPreview();
      window.clearTimeout(renderTimer);
      renderTimer = window.setTimeout(renderNow, 120);
    },
    status: setStatus,
  });
}

// ---------------------------------------------------------------------------
// 내려받기 · 인쇄

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim();
}

function fileBaseName(records: AbsenceValues[]): string {
  if (records.length === 1) {
    const [v] = records;
    const who = v.studentName || (v.number ? `${v.number}번` : '');
    const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(v.startDate);
    return safeFileName(['결석신고서', who, date ? `${date[1]}${date[2]}` : ''].filter(Boolean).join('_'));
  }
  const first = records[0];
  const klass = first.grade && first.classNo ? `${first.grade}-${first.classNo}` : '';
  return safeFileName(['결석신고서', klass, `${records.length}명`].filter(Boolean).join('_'));
}

function downloadBytes(bytes: Uint8Array, fileName: string): void {
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/hwp+zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 일부 브라우저는 '다운로드할까요?' 확인 뒤에야 파일을 읽으므로 넉넉히 둔다.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** 내려받기·인쇄할 신고서를 엔진에 올려 놓고 일을 한 뒤, 미리보기를 원래대로 돌려놓는다. */
async function withOutputDocument<T>(records: AbsenceValues[], work: () => Promise<T>): Promise<T> {
  window.clearTimeout(renderTimer);
  loadIntoPreview(records);
  try {
    return await work();
  } finally {
    renderNow();
  }
}

async function downloadHwpx(): Promise<void> {
  if (!wasm || !template) return;
  const records = outputRecords();
  const fileName = `${fileBaseName(records)}.hwpx`;
  await withOutputDocument(records, async () => {
    // 파일 탐색기 미리보기 그림을 채운 내용으로 바꾼다 — 못 만들면 빈 양식 그림이 남지 않게 뺀다.
    const previewPng = await renderFirstPagePng(wasm!).catch(() => null);
    const { bytes } = buildHwpx(template!, records, { mode: 'file', previewPng });
    downloadBytes(bytes, fileName);
  });
  rememberRecents(records);
  setStatus(records.length > 1 ? `${fileName} — 신고서 ${records.length}장을 한 파일로 내려받았습니다.` : `${fileName} 을(를) 내려받았습니다.`);
}

function describePdfResult(result: PdfSaveResult, fileName: string): string {
  switch (result) {
    case 'shared': return `${fileName} 을(를) 공유했습니다.`;
    case 'downloaded': return `${fileName} 을(를) 내려받았습니다.`;
    case 'opened': return 'PDF 를 새 탭에서 열었습니다.';
    case 'cancelled': return 'PDF 저장을 취소했습니다.';
    default: return '인쇄 창을 열었습니다. 「PDF로 저장」을 고르면 PDF 파일이 됩니다.';
  }
}

async function printReport(): Promise<void> {
  if (!wasm || !template) return;
  const records = outputRecords();
  const fileName = `${fileBaseName(records)}.pdf`;
  const result = await withOutputDocument(records, () => printPdf(wasm!, fileName));
  rememberRecents(records);
  setStatus(describePdfResult(result, fileName));
}

function setupActions(): void {
  const run = (button: HTMLElement | null, label: string, work: () => Promise<void>): void => {
    button?.addEventListener('click', async () => {
      const el = button as HTMLButtonElement;
      if (el.disabled) return;
      el.disabled = true;
      try {
        await work();
      } catch (err) {
        console.error(`[absence-form] ${label} 실패:`, err);
        setStatus(`${label}에 실패했습니다: ${describeError(err)}`, true);
      } finally {
        el.disabled = false;
      }
    });
  };
  run(document.getElementById('btn-download'), 'HWPX 내려받기', downloadHwpx);
  run(document.getElementById('btn-mobile-download'), 'HWPX 내려받기', downloadHwpx);
  run(document.getElementById('btn-print'), 'PDF / 인쇄', printReport);
  run(document.getElementById('btn-mobile-print'), 'PDF / 인쇄', printReport);

  document.getElementById('btn-queue-add')?.addEventListener('click', addToQueue);
  document.getElementById('btn-queue-clear')?.addEventListener('click', () => {
    if (queue.length > 1 && !window.confirm(`모아 둔 신고서 ${queue.length}장을 모두 뺄까요?`)) return;
    queue = [];
    onFormChanged();
  });

  document.getElementById('btn-new')?.addEventListener('click', () => {
    const current = readForm();
    const fresh = emptyValues();
    const record = fresh as unknown as Record<string, unknown>;
    for (const key of STICKY_FIELDS) record[key] = (current as unknown as Record<string, unknown>)[key];
    fresh.submitDate = fresh.teacherDate = todayValue();
    writeForm(fresh);
    daysManual = false;
    onFormChanged();
    setStatus('새 신고서입니다. 학년·반·담임·학교 이름은 그대로 두었습니다.');
    input('number').focus();
  });

  document.getElementById('btn-clear-all')?.addEventListener('click', () => {
    if (!window.confirm('이 브라우저에 저장된 학생 명단, 입력값, 모아 둔 신고서, 최근 사유, 서명 요청과 받은 서명을 모두 지울까요?')) return;
    try {
      for (const key of [DRAFT_KEY, ROSTER_KEY, RECENT_KEY]) localStorage.removeItem(key);
    } catch { /* 저장소를 못 쓰면 지울 것도 없다 */ }
    signPanel?.clearAll();
    queue = [];
    roster = [];
    recents = { reason: [], issuer: [] };
    rosterTextEl.value = '';
    daysManual = false;
    const fresh = emptyValues();
    fresh.schoolName = template?.schoolName ?? '';
    fresh.submitDate = fresh.teacherDate = todayValue();
    writeForm(fresh);
    onFormChanged();
    setStatus('저장된 내용을 모두 지웠습니다.');
  });
}

// ---------------------------------------------------------------------------
// 시작

function restoreDraft(): void {
  const draft = loadJson<Partial<Draft>>(DRAFT_KEY);
  const values = normalizeValues(draft?.values);
  // 제출일·확인일은 대개 적는 날이다 — 비어 있으면 오늘로 둔다.
  if (!values.submitDate) values.submitDate = todayValue();
  if (!values.teacherDate) values.teacherDate = todayValue();
  writeForm(values);
  daysManual = draft?.daysManual === true;
  queue = Array.isArray(draft?.queue) ? draft!.queue!.map(normalizeValues) : [];
}

async function initialize(): Promise<void> {
  setStatus('양식을 불러오는 중...', false, true);
  registerFontFaces();
  setupTabs();
  setupPanelToggle();
  setupRoster();
  setupChips();
  restoreDraft();
  setupPeriod();
  setupActions();
  setupSigning();
  // 폼 어디든 값이 바뀌면 미리보기를 다시 그린다 (명단 글상자는 폼 값이 아니다).
  formEl.addEventListener('input', (event) => {
    if (event.target !== rosterTextEl) onFormChanged();
  });
  formEl.addEventListener('submit', (event) => event.preventDefault());
  syncPeriod();
  signPanel?.sync();
  syncConditionalFields();
  renderRoster();
  renderRecents();
  renderQueue();

  // 글꼴·엔진·양식을 한꺼번에 받는다 — 차례로 받으면 그 합만큼 첫 화면이 늦다.
  const templateUrl = `${import.meta.env.BASE_URL}templates/absence-report.hwpx`;
  const [bridge, templateBytes] = await Promise.all([
    createWasmBridge(),
    fetchTemplateBytes(templateUrl),
    preloadFonts(),
  ]);
  wasm = bridge;
  template = openTemplate(templateBytes);
  if (!input('schoolName').value && template.schoolName) {
    input('schoolName').value = template.schoolName;
    saveDraft();
  }

  // 양식이 쓰는 글꼴을 마저 받은 뒤 그린다 (글자 폭을 재서 자리를 잡으므로 글꼴이 먼저 와 있어야 한다).
  const info = wasm.loadDocument(templateBytes, 'absence-report.hwpx');
  await preloadFonts(info.fontsUsed ?? []);
  renderNow();

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(fitPreviewZoom, 150);
  });
  setStatus('준비되었습니다. 학생·기간·사유를 넣으면 양식에 바로 채워집니다.');
}

initialize().catch((err) => {
  console.error('[absence-form] 초기화 실패:', err);
  setStatus(`초기화에 실패했습니다: ${describeError(err)}`, true, true);
});
