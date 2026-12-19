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
import { preloadFonts, registerFontFaces, webFontsFor } from './fonts';
import { templateFontFaces } from './template-fonts.ts';
import { printPdf, renderFirstPagePng, saveFile, savePdfFile, type PdfSaveResult } from './print-pdf';
import { buildHwpx, openTemplate, type AbsenceTemplate } from './absence-document.ts';
import { DEFAULT_MARK, emptyValues, fieldLabel, type AbsenceValues, type FillSpot } from './absence-fill.ts';
import { countSchoolDays, describeDayCount, shiftDate, shortDate, todayValue } from './date-utils.ts';
import { findByName, findByNumber, parseRoster, type Student } from './roster.ts';
import { copyText, setupSignPanel, type SignPanel } from './sign-panel.ts';
import { setupParentPanel, type ParentPanel } from './parent-panel.ts';
import { locateSpots } from './preview-spots.ts';
import { setupPreviewEdit, type EditChoice, type EditSpec, type PreviewEdit, type SpotInfo } from './preview-edit.ts';
import { parseSignLink, type SharedReport, type SignedRecord } from './sign-link.ts';
import { DEFAULT_SCHOOL, SCHOOLS, findSchool, templatePath } from './schools.ts';
import { setupCredit } from './credit.ts';

// ---------------------------------------------------------------------------
// 누가 쓰는 화면인가

/**
 * 학부모용 화면 — 주소에 ?mode=parent.
 * 학부모가 자기 아이의 신고서를 직접 적는다: 담임이 적는 칸·학생 명단·모아 두기는 감추고(값도 비운다),
 * 서명 칸에 직접 서명해서 인쇄하거나, 파일(HWPX·PDF)로 만들어 선생님께 보낸다 (parent-panel.ts).
 * 교사용 화면과 같은 브라우저에서 써도 섞이지 않게 저장도 따로 한다.
 */
const PARENT_MODE = new URLSearchParams(window.location.search).get('mode') === 'parent';
document.documentElement.dataset.mode = PARENT_MODE ? 'parent' : 'teacher';
if (PARENT_MODE) document.title = '결석신고서 작성 (학부모용)';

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
const schoolSelectEl = document.getElementById('school-select') as HTMLSelectElement;
const schoolSavedEl = document.getElementById('school-saved') as HTMLElement;

// ---------------------------------------------------------------------------
// 폼 ↔ 값

const TEXT_FIELDS = [
  'grade', 'classNo', 'number', 'studentName', 'startDate', 'endDate', 'days', 'reason', 'evidenceOther',
  'submitDate', 'guardianName', 'schoolName', 'teacherEvidenceOther', 'confirmOther', 'confirmDate',
  'confirmHour', 'confirmPerson', 'issueDate', 'issuer', 'teacherDate', 'teacherName', 'teacherOpinion',
  // 받은 보호자 서명 그림 — 화면에 보이지 않는 칸에 둔다 (sign-panel.ts 가 넣고 뺀다).
  'guardianSign',
] as const;
const RADIO_FIELDS = ['timing', 'disposal', 'absenceType', 'confirmMethod', 'mark'] as const;
const CHECK_FIELDS = ['evidenceDoctor', 'evidencePharmacy', 'evidenceNone'] as const;

/** 「새로 작성」해도 남기는 칸 — 학급·학교는 한 번 적으면 계속 쓴다. 학부모용 화면에서는 아이와 보호자의 이름도 남긴다. */
const STICKY_FIELDS: ReadonlyArray<keyof AbsenceValues> = PARENT_MODE
  ? ['grade', 'classNo', 'number', 'studentName', 'guardianName', 'schoolName', 'mark']
  : ['grade', 'classNo', 'schoolName', 'teacherName', 'mark'];
/** 담임이 적는 칸 — 학부모용 화면에서는 늘 비워 둔다 (선생님이 받아서 적는다). */
const TEACHER_FIELDS: ReadonlyArray<keyof AbsenceValues> = [
  'teacherEvidenceOther', 'confirmMethod', 'confirmOther', 'confirmDate', 'confirmHour', 'confirmPerson',
  'issueDate', 'issuer', 'teacherDate', 'teacherName', 'teacherOpinion',
];
/** 「담고 다음 학생」에서 비우는 칸 — 나머지(기간·사유·확인 내용)는 같은 날 결석한 다음 학생에게 그대로 쓴다. */
const STUDENT_FIELDS: ReadonlyArray<keyof AbsenceValues> = ['number', 'studentName', 'guardianName', 'guardianSign'];

function input(name: string): HTMLInputElement {
  return formEl.elements.namedItem(name) as HTMLInputElement;
}

function radios(name: string): HTMLInputElement[] {
  return [...formEl.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)];
}

/** 폼에 적힌 그대로 — 지금 양식에 없는 칸의 값도 들어 있다 (학교를 바꿔도 적어 둔 것이 남게, 저장할 때 쓴다). */
function readRawForm(): AbsenceValues {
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
// 학교마다 다른 칸 — 양식에 없는 칸은 화면에서 감추고 값도 쓰지 않는다

/** 칸 이름 → 그 칸이 양식에 있는지 알려 주는 자리 이름. 여기 없는 칸은 어느 양식에나 있다. */
const FIELD_NEEDS: Record<string, string> = {
  classNo: 'classNo', evidenceDoctor: 'evidenceDoctor', evidencePharmacy: 'evidencePharmacy', evidenceNone: 'evidenceNone',
  evidenceOther: 'evidenceOther', teacherEvidenceOther: 'teacherEvidenceOther', confirmOther: 'confirmMethod:other',
  confirmDate: 'confirmDate', confirmHour: 'confirmHour', confirmPerson: 'confirmPerson',
  issueDate: 'issueDate', issuer: 'issuer', teacherOpinion: 'teacherOpinion',
};
/** 고르는 칸 — 「이름:값」 자리가 양식에 있어야 그 값을 쓸 수 있다. */
const CHOICE_FIELDS = ['timing', 'disposal', 'absenceType', 'confirmMethod'] as const;

/** 지금 양식에 그 자리가 있는지. 양식을 아직 못 받았으면 있다고 본다. */
function formHas(key: string): boolean {
  return !template || template.keys.has(key);
}

/** 지금 양식에서 두 자리가 한 줄(같은 문단)에 있는지 — 한 줄에 몰린 양식은 칸이 좁다. */
function onSameLine(a: string, b: string): boolean {
  const leafOf = (key: string): number | undefined => template?.spots.find((spot) => spot.key === key)?.leaf;
  return leafOf(a) !== undefined && leafOf(a) === leafOf(b);
}

/** 결석 종류를 보호자가 고르는 양식인지 (고성중 등). 아니면 담임이 적는 칸이다. */
function guardianPicksType(): boolean {
  return Boolean(template?.guardianKeys.has('absenceType:illness'));
}

/** 지금 양식에 없는 칸의 값을 비운다 — 감춘 칸에 남아 있던 값이 신고서·서명 요청 링크에 실려 나가지 않게. */
function forTemplate(values: AbsenceValues): AbsenceValues {
  if (!template) return values;
  const record = { ...values } as unknown as Record<string, unknown>;
  for (const [name, key] of Object.entries(FIELD_NEEDS)) {
    if (!formHas(key)) record[name] = typeof record[name] === 'boolean' ? false : '';
  }
  for (const name of CHOICE_FIELDS) {
    if (record[name] && !formHas(`${name}:${String(record[name])}`)) record[name] = '';
  }
  record.teacherEvidence = values.teacherEvidence.filter((word) => formHas(`teacherEvidence:${word}`));
  return record as unknown as AbsenceValues;
}

/** 학부모용 화면에서는 담임이 적는 칸을 비운다 (결석 종류는 보호자가 고르는 양식에서만 남긴다). */
function forMode(values: AbsenceValues): AbsenceValues {
  if (!PARENT_MODE) return values;
  const record = { ...values } as unknown as Record<string, unknown>;
  for (const name of TEACHER_FIELDS) record[name] = '';
  record.teacherEvidence = [];
  if (!guardianPicksType()) record.absenceType = '';
  return record as unknown as AbsenceValues;
}

/** 신고서에 넣을 값 — 폼에 적힌 것 가운데 지금 양식에 있는 칸만. */
function readForm(): AbsenceValues {
  return forMode(forTemplate(readRawForm()));
}

/** 양식에 없는 칸을 화면에서 감추고, 양식에 따라 달라지는 이름표·자리를 맞춘다. */
function applyTemplateFeatures(): void {
  if (!template) return;
  // data-needs: 적힌 자리 가운데 하나라도 양식에 있으면 보인다.
  for (const el of formEl.querySelectorAll<HTMLElement>('[data-needs]')) {
    el.hidden = !el.dataset.needs!.split(/\s+/).some((key) => template!.keys.has(key));
  }
  // data-form-text: 양식에 그 글자(㈎ ㈏ ㈐)가 있을 때만 이름표에도 보인다.
  for (const el of formEl.querySelectorAll<HTMLElement>('[data-form-text]')) {
    el.hidden = !template.sectionXml.includes(el.dataset.formText!);
  }
  document.getElementById('student-grid')?.classList.toggle('is-no-class', !formHas('classNo'));

  // 결석 종류: 보호자가 고르는 양식은 「신고 내용」 탭(기간 위)에, 담임이 적는 양식은 「담임 확인」 탭 맨 위에 둔다.
  const typeFieldset = document.getElementById('absence-type-fieldset');
  if (typeFieldset) {
    if (guardianPicksType()) document.getElementById('period-fieldset')?.before(typeFieldset);
    else document.getElementById('form-panel-teacher')?.prepend(typeFieldset);
  }

  // 증명서류를 고르는 칸 없이 이름만 적는 양식(고성중)은 「기타」가 아니라 그 칸 자체다.
  const listed = formHas('evidenceDoctor') || formHas('evidencePharmacy');
  const otherLabel = document.getElementById('evidence-other-label');
  if (otherLabel) {
    const mark = otherLabel.querySelector('[data-form-text]');
    otherLabel.replaceChildren(...(mark ? [mark] : []), listed ? '기타' : '제출하는 서류');
  }
  input('evidenceOther').placeholder = listed ? '예: 진료비 영수증' : '예: 진료 확인서';

  // 담임 확인 증명서류: 한 줄에 낱말이 늘어선 양식(굵은 밑줄로 표시)과 [ ] 칸에 표시하는 양식이 있다.
  const wordList = onSameLine('teacherEvidence:진단서', 'teacherEvidence:처방전');
  const hint = document.getElementById('teacher-evidence-hint');
  if (hint) hint.hidden = !wordList;
  const doctor = document.getElementById('teacher-evidence-doctor-label');
  if (doctor) doctor.textContent = wordList || formHas('teacherEvidence:의견서') ? '진단서' : '진단서 · 의견서';
  const pharmacy = document.getElementById('teacher-evidence-pharmacy-label');
  if (pharmacy) pharmacy.textContent = wordList ? '처방전' : '처방전 · 약봉투';

  // 확인방법 「기타」: 한 줄에 몰린 양식은 괄호가 좁아 몇 글자만 들어간다.
  input('confirmOther').maxLength = onSameLine('confirmMethod:other', 'confirmMethod:phone') ? 6 : 30;

  const school = findSchool(schoolId);
  const footer = document.getElementById('footer-form');
  if (footer && school) footer.textContent = `결석신고서 양식: ${school.name}`;
  const parentUrl = document.getElementById('parent-url') as HTMLInputElement | null;
  if (parentUrl) parentUrl.value = parentPageUrl();
  syncConditionalFields();
}

// ---------------------------------------------------------------------------
// 브라우저 저장 (이 컴퓨터에만 — 어디로도 보내지 않는다)

const STORAGE_PREFIX = PARENT_MODE ? 'absence-report-form:parent:' : 'absence-report-form:';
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
  const draft: Draft = { values: readRawForm(), daysManual, queue };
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
  // 학부모용 화면에는 「담임 확인」 탭이 없다.
  const tabs = [...formEl.querySelectorAll<HTMLButtonElement>('[data-form-tab]')]
    .filter((tab) => !(PARENT_MODE && tab.hasAttribute('data-teacher-only')));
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
  // 휴대폰에서는 미리보기가 먼저 보이게 접어 둔다. 학부모용은 적는 것이 먼저이므로 입력 폼부터 보인다.
  setCollapsed(window.matchMedia('(max-width: 800px)').matches && !PARENT_MODE);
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

/** 기간과 일수를 풀어 쓴 한 줄 (예: 12.7.(월)~12.8.(화) · 2일) — 일수 칸 옆과 미리보기 입력 창에 보여 준다. */
let periodNote = '';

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
    periodNote = start.value || end.value ? '' : '날짜를 고르면 일수를 자동으로 셉니다 (주말·공휴일 제외).';
    daysHintEl.textContent = periodNote;
    return;
  }
  const period = start.value === end.value ? shortDate(start.value) : `${shortDate(start.value)}~${shortDate(end.value)}`;
  periodNote = `${period} · ${describeDayCount(count)}${daysManual ? ' · 일수는 직접 고침' : ''}`;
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

/**
 * 날짜 칸을 하루씩 옮긴다 (날짜 옆 −/+ 단추 · 미리보기 입력 창). 비어 있으면 오늘을 넣는다.
 * 폼에 손으로 넣은 것과 똑같이 처리되도록 input 이벤트를 낸다.
 */
function stepDate(name: string, days: number): void {
  const el = input(name);
  const before = el.value;
  el.value = before ? shiftDate(before, days) : todayValue();
  // 하루짜리 결석이면 시작일을 옮길 때 종료일도 따라간다 — 「12월 7일 하루」를 「12월 8일 하루」로 옮기는 일이 가장 흔하다.
  if (name === 'startDate' && before && input('endDate').value === before) input('endDate').value = el.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 날짜 칸마다 하루 전(−)·하루 뒤(+) 단추를 붙인다. */
function setupDateSteps(): void {
  for (const el of formEl.querySelectorAll<HTMLInputElement>('input[type="date"]')) {
    const label = el.closest('label');
    const what = (label?.firstChild?.textContent ?? '').trim() || '날짜';
    // 라벨 글자를 누르면 단추가 아니라 날짜 칸으로 가게 한다.
    el.id ||= `field-${el.name}`;
    if (label) label.htmlFor = el.id;
    const wrap = document.createElement('span');
    wrap.className = 'date-step';
    el.replaceWith(wrap);
    const button = (days: number, text: string, hint: string): HTMLButtonElement => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'date-step__button';
      btn.textContent = text;
      btn.title = el.name === 'startDate' ? `${hint} (하루짜리 결석이면 종료일도 함께)` : hint;
      btn.setAttribute('aria-label', `${what} ${hint}`);
      btn.addEventListener('click', () => stepDate(el.name, days));
      return btn;
    };
    wrap.append(button(-1, '−', '하루 전'), el, button(1, '+', '하루 뒤'));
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
  // 보호자 쪽 증명서류도 마찬가지다 (「없음」 칸이 있는 양식).
  for (const name of CHECK_FIELDS) {
    input(name).addEventListener('change', () => {
      if (!input(name).checked) return;
      for (const other of CHECK_FIELDS) {
        if (other !== name && (name === 'evidenceNone' || other === 'evidenceNone')) input(other).checked = false;
      }
    });
  }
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
  if (label) label.hidden = !otherMethod || !formHas('confirmMethod:other');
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

/** 한글 엔진 — 미리보기·인쇄·내려받기에 쓴다. 크기가 커서(받는 양 약 11MB) 입력 폼을 연 뒤에 온다. */
let wasm: WasmBridge | null = null;
/** 엔진을 얼마나 받았나 (0~100) · 받지 못했나 */
let enginePercent = 0;
let engineFailed = false;
/** 지금 양식이 쓰는 글꼴을 다 받았나 — 글자 폭을 재서 자리를 잡으므로 그리기 전에 와 있어야 한다 */
let fontsReady: Promise<void> = Promise.resolve();
let template: AbsenceTemplate | null = null;
let canvasView: CanvasView | null = null;
let renderTimer = 0;
let warnedMissing = false;
/** 지금 쓰는 양식의 학교 (schools.ts 의 id) */
let schoolId = DEFAULT_SCHOOL;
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

/** 신고서들을 엔진에 올린다. 돌려주는 것은 눌러 고칠 수 있는 자리(미리보기에서 바로 고치기에 쓴다). */
function loadIntoPreview(records: AbsenceValues[]): FillSpot[] {
  if (!wasm || !template) return [];
  const { bytes, missing, shrunk, overflow, spots } = buildHwpx(template, records, { mode: 'preview' });
  wasm.loadDocument(bytes, `${schoolId}.hwpx`);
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
  return spots;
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
    const records = previewRecords();
    const spots = loadIntoPreview(records);
    if (!canvasView) {
      canvasView = mountPreview(previewContainer, wasm);
      fitPreviewZoom();
    } else {
      redrawPreview();
    }
    placeSpots(spots, records.length - 1);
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
  parentPanel?.sync();
  syncConditionalFields();
  renderRoster();
  renderRecents();
  renderQueue();
  saveDraft();
  previewEdit?.refresh();
  window.clearTimeout(renderTimer);
  renderTimer = window.setTimeout(renderNow, 120);
}

// ---------------------------------------------------------------------------
// 미리보기에서 바로 고치기 — 양식의 칸을 누르면 표시를 바꾸거나 작은 입력 창을 연다. 값은 언제나 폼에 있다.

let previewEdit: PreviewEdit | null = null;
const HINTS_KEY = `${STORAGE_PREFIX}spot-hints:v1`;

interface EditGroup {
  /** 양식에 따라 이름이 달라지는 칸은 함수로 준다 */
  title: string | (() => string);
  fields: Array<{ name: string; label: string; unit?: string; size?: 'short' | 'wide' }>;
  note?: () => string;
  choices?: () => EditChoice[];
}

/** 폼에 있는 단추들을 입력 창의 고르기 단추로 비춘다 — 누르면 폼의 그 단추를 누른 것과 같다. */
function mirrorButtons(buttons: Iterable<HTMLButtonElement>): EditChoice[] {
  return [...buttons].map((button) => ({
    // 명단 칩은 번호와 이름이 따로 들어 있다 — 붙지 않게 띄어 잇는다.
    label: [...button.childNodes].map((node) => (node.textContent ?? '').trim()).filter(Boolean).join(' '),
    title: button.title || undefined,
    active: button.classList.contains('is-active'),
    pick: () => button.click(),
  }));
}

const formButtons = (selector: string): EditChoice[] => mirrorButtons(formEl.querySelectorAll<HTMLButtonElement>(selector));

/** 입력 창 하나에 함께 여는 칸들. */
const EDIT_GROUPS: Record<string, EditGroup> = {
  student: {
    title: '학생',
    fields: [
      { name: 'grade', label: '학년', size: 'short' }, { name: 'classNo', label: '반', size: 'short' },
      { name: 'number', label: '번호', size: 'short' }, { name: 'studentName', label: '성명' },
    ],
    note: () => (roster.length > 0 ? '' : '「명단 · 설정」 탭에 명단을 넣어 두면 여기서 학생을 눌러 고릅니다.'),
    choices: () => mirrorButtons(rosterChipsEl.querySelectorAll<HTMLButtonElement>('button')),
  },
  period: {
    title: '결석 기간',
    fields: [
      { name: 'startDate', label: '시작일' }, { name: 'endDate', label: '종료일' },
      { name: 'days', label: '일수', unit: '일간', size: 'short' },
    ],
    note: () => periodNote,
    choices: () => formButtons('[data-date-shortcut]'),
  },
  reason: {
    title: '결석내용 (병명 또는 사유)',
    fields: [{ name: 'reason', label: '결석내용', size: 'wide' }],
    choices: () => mirrorButtons(reasonChipsEl.querySelectorAll<HTMLButtonElement>('button')),
  },
  evidenceOther: {
    title: () => (formHas('evidenceDoctor') || formHas('evidencePharmacy') ? '증명서류 — 기타' : '증명서류'),
    fields: [{ name: 'evidenceOther', label: '증명서류', size: 'wide' }],
  },
  submitDate: {
    title: '제출일',
    fields: [{ name: 'submitDate', label: '제출일' }],
    choices: () => formButtons('[data-set-today="submitDate"]'),
  },
  guardianName: {
    title: '보호자(법정대리인) 성명',
    fields: [{ name: 'guardianName', label: '성명', size: 'wide' }],
    note: () => '비워 두면 인쇄한 뒤 손으로 적습니다.',
  },
  schoolName: { title: '학교 이름', fields: [{ name: 'schoolName', label: '학교 이름', size: 'wide' }] },
  teacherEvidenceOther: {
    title: '담임 확인 증명서류 — 기타',
    fields: [{ name: 'teacherEvidenceOther', label: '기타 증명서류', size: 'wide' }],
  },
  confirmOther: {
    title: '확인방법 — 기타',
    fields: [{ name: 'confirmOther', label: '기타 방법', size: 'wide' }],
    choices: () => [{ label: '표시 지우기', title: '확인방법 표시를 지웁니다', closes: true, pick: () => pickRadio('confirmMethod', '') }],
  },
  confirm: {
    title: '확인한 때 · 대화자',
    fields: [
      { name: 'confirmDate', label: '확인한 날' }, { name: 'confirmHour', label: '시각', unit: '시', size: 'short' },
      { name: 'confirmPerson', label: '대화자 (학생과의 관계)' },
    ],
    choices: () => formButtons('[data-fill="confirmPerson"]'),
  },
  issue: {
    title: '증명서류 발행',
    fields: [{ name: 'issueDate', label: '발행일' }, { name: 'issuer', label: '발행기관' }],
  },
  teacherDate: {
    title: '확인일',
    fields: [{ name: 'teacherDate', label: '확인일' }],
    choices: () => [...formButtons('[data-set-today="teacherDate"]'), ...formButtons('#btn-teacher-date-same')],
  },
  teacherName: { title: '학급 담임 성명', fields: [{ name: 'teacherName', label: '성명', size: 'wide' }] },
  teacherOpinion: {
    title: '담임의견',
    fields: [{ name: 'teacherOpinion', label: '담임의견', size: 'wide' }],
    note: () => '필요할 때만 적습니다.',
  },
};

const groupTitle = (group: EditGroup): string => (typeof group.title === 'function' ? group.title() : group.title);

/** 양식의 자리(채우기 코드가 붙인 이름) → 여는 입력 창과 처음 커서를 둘 칸. */
const SPOT_EDITS: Record<string, [group: string, focus: string]> = {
  grade: ['student', 'grade'], classNo: ['student', 'classNo'], number: ['student', 'number'], studentName: ['student', 'studentName'],
  startDate: ['period', 'startDate'], endDate: ['period', 'endDate'], days: ['period', 'days'],
  reason: ['reason', 'reason'], evidenceOther: ['evidenceOther', 'evidenceOther'],
  submitDate: ['submitDate', 'submitDate'], guardianName: ['guardianName', 'guardianName'], schoolName: ['schoolName', 'schoolName'],
  teacherEvidenceOther: ['teacherEvidenceOther', 'teacherEvidenceOther'],
  'confirmMethod:other': ['confirmOther', 'confirmOther'], confirmOther: ['confirmOther', 'confirmOther'],
  teacherOpinion: ['teacherOpinion', 'teacherOpinion'],
  confirmDate: ['confirm', 'confirmDate'], confirmHour: ['confirm', 'confirmHour'], confirmPerson: ['confirm', 'confirmPerson'],
  issueDate: ['issue', 'issueDate'], issuer: ['issue', 'issuer'],
  teacherDate: ['teacherDate', 'teacherDate'], teacherName: ['teacherName', 'teacherName'],
};

/** 폼에 손으로 넣은 것과 똑같이 처리되게 알린다. */
function announce(el: HTMLElement): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

function pickRadio(name: string, value: string): void {
  const options = radios(name);
  const match = options.find((el) => el.value === value) ?? options[0];
  for (const el of options) el.checked = el === match;
  announce(match);
}

/** 자리가 가리키는 폼의 고르기 칸 (라디오·체크). 입력 칸이면 null. */
function choiceControl(key: string): HTMLInputElement | null {
  const [name, value] = key.split(':');
  if (value !== undefined) return radios(name).find((el) => el.value === value) ?? null;
  return (CHECK_FIELDS as readonly string[]).includes(name) ? input(name) : null;
}

function describeSpot(key: string): SpotInfo | null {
  const control = choiceControl(key);
  if (control) {
    const option = (control.closest('label')?.textContent ?? control.value).trim();
    const group = control.closest('[role="radiogroup"]')?.getAttribute('aria-label')
      ?? (control.closest('fieldset')?.querySelector('legend')?.textContent ?? '').trim();
    return { label: group ? `${group}: ${option}` : option, kind: 'choice', on: control.checked };
  }
  const edit = SPOT_EDITS[key];
  const field = edit && EDIT_GROUPS[edit[0]].fields.find((item) => item.name === edit[1]);
  if (!field) return null;
  const group = EDIT_GROUPS[edit[0]];
  return {
    label: group.fields.length > 1 ? `${groupTitle(group)} — ${field.label}` : groupTitle(group),
    kind: 'input',
    empty: input(field.name).value.trim() === '',
  };
}

/** 그 칸이 든 탭을 연다 — 미리보기에서 고친 것이 폼의 어디인지 보이게. */
function revealField(el: HTMLElement): void {
  const panel = el.closest<HTMLElement>('.form-tab-panel');
  if (!panel?.hidden) return;
  formEl.querySelector<HTMLButtonElement>(`[data-form-tab][aria-controls="${panel.id}"]`)?.click();
}

function activateSpot(key: string): EditSpec | null {
  const control = choiceControl(key);
  const edit = SPOT_EDITS[key];
  if (control) {
    revealField(control);
    if (control.type === 'radio') {
      // 고른 것을 다시 누르면 표시를 지운다. 「기타 ( )」는 적을 것이 있어 입력 창을 연다.
      if (!control.checked) pickRadio(control.name, control.value);
      else if (!edit) pickRadio(control.name, '');
    } else {
      control.checked = !control.checked;
      // 「없음」은 다른 낱말과 함께 고르지 않는다 — 폼의 change 처리가 맡는다.
      control.dispatchEvent(new Event('change', { bubbles: true }));
      announce(control);
    }
  }
  if (!edit) return null;
  const group = EDIT_GROUPS[edit[0]];
  revealField(input(edit[1]));
  return {
    title: groupTitle(group),
    focus: edit[1],
    note: group.note,
    choices: group.choices,
    fields: group.fields.map((field) => {
      const source = input(field.name);
      return { ...field, source, step: source.type === 'date' ? (days: number) => stepDate(field.name, days) : undefined };
    }),
  };
}

/** 미리보기를 그린 뒤: 지금 적는 신고서(record 번째 장)의 칸 자리를 엔진에 물어 누를 수 있게 놓는다. */
function placeSpots(spots: FillSpot[], record: number): void {
  if (!wasm || !canvasView || !previewEdit) return;
  try {
    // 학부모용 화면에서는 보호자가 적는 칸만 누를 수 있다.
    const shown = PARENT_MODE && template ? spots.filter((spot) => template!.guardianKeys.has(spot.key)) : spots;
    previewEdit.setRegions(locateSpots(wasm, shown, record), canvasView);
  } catch (err) {
    // 자리를 못 구해도 폼으로는 그대로 쓸 수 있다.
    console.warn('[absence-form] 미리보기의 누르는 자리를 놓지 못했습니다:', err);
    previewEdit.setRegions([], canvasView);
  }
}

function setupPreviewEditing(): void {
  previewEdit = setupPreviewEdit(previewContainer, { describe: describeSpot, activate: activateSpot });
  const toggle = document.getElementById('btn-spot-hints') as HTMLButtonElement | null;
  const apply = (visible: boolean): void => {
    previewEdit?.setHints(visible);
    toggle?.setAttribute('aria-pressed', String(visible));
  };
  apply(loadJson<boolean>(HINTS_KEY) !== false);
  toggle?.addEventListener('click', () => {
    const visible = toggle.getAttribute('aria-pressed') !== 'true';
    apply(visible);
    saveJson(HINTS_KEY, visible);
  });
}

// ---------------------------------------------------------------------------
// 보호자 서명 받기

let signPanel: SignPanel | null = null;
let parentPanel: ParentPanel | null = null;

/** 학부모용 화면: 직접 서명하고, 신고서를 파일로 만들어 선생님께 보낸다. */
function setupParentSigning(): void {
  parentPanel = setupParentPanel({
    values: readForm,
    setSign(png) { input('guardianSign').value = png; },
    saveFile: (kind) => (kind === 'hwpx' ? saveHwpxFile() : savePdfReportFile()),
    changed: onFormChanged,
    focus(name) {
      const el = input(name);
      revealField(el);
      el.focus();
    },
    status: setStatus,
  });
}

function setupSigning(): void {
  if (PARENT_MODE) {
    setupParentSigning();
    return;
  }
  signPanel = setupSignPanel({
    values: readForm,
    queue: () => queue,
    shareOptions: () => ({ absenceType: guardianPicksType() }),
    setSign(png, name) {
      input('guardianSign').value = png;
      if (name !== undefined) input('guardianName').value = name;
    },
    loadReport(report: SharedReport, signature: SignedRecord | null) {
      const current = readRawForm();
      // 학교 이름은 지금 설정을 따르고, 담임 확인 칸은 그대로 둔다 (결석 종류는 보호자가 고르는 양식에서만 요청에 들어 있다).
      const { absenceType, ...shared } = report;
      writeForm({
        ...current, ...shared, ...(guardianPicksType() ? { absenceType } : {}), schoolName: current.schoolName,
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

/** 내려받기·인쇄는 엔진이 있어야 한다 — 아직 받는 중이면 그렇다고 알린다. */
function engineOrExplain(): boolean {
  if (wasm) return true;
  setStatus(engineFailed
    ? FAILED_MESSAGE
    : `한글 엔진을 받는 중입니다 (${enginePercent}%). 미리보기가 뜨면 내려받기·인쇄를 할 수 있습니다.`, engineFailed);
  return false;
}

/** 만든 파일 — 어떻게 넘겼는지(공유·내려받기…)와 이름 */
interface SavedFile { result: PdfSaveResult; fileName: string; records: AbsenceValues[] }

/** 신고서를 HWPX 파일로 — 휴대전화는 공유 창(카카오톡 등으로 바로 보내기), 컴퓨터는 내려받기. */
async function saveHwpxFile(): Promise<SavedFile | null> {
  if (!template || !engineOrExplain()) return null;
  const records = outputRecords();
  const fileName = `${fileBaseName(records)}.hwpx`;
  const result = await withOutputDocument(records, async () => {
    // 파일 탐색기 미리보기 그림을 채운 내용으로 바꾼다 — 못 만들면 빈 양식 그림이 남지 않게 뺀다.
    const previewPng = await renderFirstPagePng(wasm!).catch(() => null);
    const { bytes } = buildHwpx(template!, records, { mode: 'file', previewPng });
    return saveFile(new Blob([bytes as BlobPart], { type: 'application/hwp+zip' }), fileName);
  });
  rememberRecents(records);
  return { result, fileName, records };
}

/** 신고서를 PDF 파일로 — 인쇄 창을 거치지 않고 파일을 바로 만든다 (학부모가 선생님께 보낼 때). */
async function savePdfReportFile(): Promise<SavedFile | null> {
  if (!template || !engineOrExplain()) return null;
  const records = outputRecords();
  const fileName = `${fileBaseName(records)}.pdf`;
  const result = await withOutputDocument(records, () => savePdfFile(wasm!, fileName));
  rememberRecents(records);
  return { result, fileName, records };
}

async function downloadHwpx(): Promise<void> {
  const saved = await saveHwpxFile();
  if (!saved) return;
  const { result, fileName, records } = saved;
  setStatus(result === 'downloaded' && records.length > 1
    ? `${fileName} — 신고서 ${records.length}장을 한 파일로 내려받았습니다.`
    : describeSaveResult(result, fileName));
}

function describeSaveResult(result: PdfSaveResult, fileName: string): string {
  switch (result) {
    case 'shared': return `${fileName} 을(를) 공유했습니다.`;
    case 'downloaded': return `${fileName} 을(를) 내려받았습니다.`;
    case 'opened': return `${fileName} 을(를) 새 탭에서 열었습니다.`;
    case 'cancelled': return '파일 저장을 취소했습니다.';
    default: return '인쇄 창을 열었습니다. 「PDF로 저장」을 고르면 PDF 파일이 됩니다.';
  }
}

async function printReport(): Promise<void> {
  if (!template || !engineOrExplain()) return;
  const records = outputRecords();
  const fileName = `${fileBaseName(records)}.pdf`;
  const result = await withOutputDocument(records, () => printPdf(wasm!, fileName));
  rememberRecents(records);
  setStatus(describeSaveResult(result, fileName));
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
    setStatus(PARENT_MODE ? '새 신고서입니다. 학생·보호자 이름과 학교는 그대로 두었습니다.' : '새 신고서입니다. 학년·반·담임·학교 이름은 그대로 두었습니다.');
    input(PARENT_MODE ? 'startDate' : 'number').focus();
  });

  document.getElementById('btn-clear-all')?.addEventListener('click', () => {
    if (!window.confirm(PARENT_MODE
      ? '이 브라우저에 저장된 신고서 내용, 서명, 최근 사유를 모두 지울까요?'
      : '이 브라우저에 저장된 학생 명단, 입력값, 모아 둔 신고서, 최근 사유, 서명 요청과 받은 서명을 모두 지울까요?')) return;
    try {
      for (const key of [DRAFT_KEY, ROSTER_KEY, RECENT_KEY]) localStorage.removeItem(key);
    } catch { /* 저장소를 못 쓰면 지울 것도 없다 */ }
    signPanel?.clearAll();
    parentPanel?.clearAll();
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
// 학부모용 작성 화면의 주소 (교사용 화면의 「명단 · 설정」 탭에서 복사해 학부모께 보낸다)

/** 지금 고른 학교의 양식으로 열리는 학부모용 화면 주소. */
function parentPageUrl(): string {
  const url = new URL('.', window.location.href);
  url.hash = '';
  url.search = '';
  url.searchParams.set('mode', 'parent');
  url.searchParams.set('school', schoolId);
  return url.href;
}

function setupParentUrl(): void {
  const field = document.getElementById('parent-url') as HTMLInputElement | null;
  if (!field) return;
  field.addEventListener('focus', () => field.select());
  const copy = async (withMessage: boolean): Promise<void> => {
    const url = parentPageUrl();
    const school = findSchool(schoolId)?.name ?? '';
    const message = `${school ? `[${school}] ` : ''}결석신고서를 직접 작성하실 수 있는 화면입니다.\n`
      + '학생 정보와 결석 내용을 적고 서명하신 뒤, 인쇄해서 내시거나 파일(HWPX·PDF)로 저장해 보내 주세요.';
    const copied = await copyText(withMessage ? `${message}\n${url}` : url);
    if (!copied) {
      field.focus();
      field.select();
    }
    setStatus(copied
      ? (withMessage ? '안내 문구와 학부모용 주소를 복사했습니다.' : '학부모용 주소를 복사했습니다.')
      : '복사하지 못했습니다. 주소를 직접 선택해 복사해 주세요.', !copied);
  };
  document.getElementById('btn-parent-url-copy')?.addEventListener('click', () => void copy(true));
  document.getElementById('btn-parent-url-copy-link')?.addEventListener('click', () => void copy(false));
}

// ---------------------------------------------------------------------------
// 학교 양식 고르기

const SCHOOL_KEY = `${STORAGE_PREFIX}school:v1`;
/** 한 번 받은 양식 파일 — 학교를 오가도 다시 받지 않는다 */
const templateFiles = new Map<string, Uint8Array>();

async function fetchSchoolTemplate(id: string): Promise<Uint8Array> {
  let bytes = templateFiles.get(id);
  if (!bytes) {
    bytes = await fetchTemplateBytes(`${import.meta.env.BASE_URL}${templatePath(id)}`);
    templateFiles.set(id, bytes);
  }
  return bytes;
}

/** 주소에 ?school=… 로 학교를 정해 두었으면 그 학교 (학교 누리집에 걸어 두는 링크용). */
function askedSchool(): string | null {
  try {
    return findSchool(new URLSearchParams(window.location.search).get('school'))?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * 주소에 ?school= 이 붙어 있으면 방금 고른 학교로 고쳐 둔다 —
 * 그대로 두면 새로 고칠 때 주소가 앞 학교로 되돌려 놓아, 고른 학교가 저장되지 않은 것처럼 보인다.
 */
function followAskedSchool(id: string): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('school') || url.searchParams.get('school') === id) return;
    url.searchParams.set('school', id);
    window.history.replaceState(window.history.state, '', url);
  } catch { /* 주소를 못 고쳐도 쓰는 데는 지장이 없다 */ }
}

/**
 * 그 학교의 양식을 연다 — 화면의 칸을 양식에 맞추고, 엔진이 그 양식의 글꼴을 받게 한다.
 * rename: 학교 이름 칸도 그 학교로 바꾼다 (학교를 바꿀 때). 아니면 비어 있을 때만 채운다.
 */
async function openSchool(id: string, bytes: Uint8Array, rename: boolean): Promise<void> {
  const opened = openTemplate(bytes);
  // 이 양식이 쓰는 글꼴만 받는다 (양식에 이름만 적혀 있고 쓰지 않는 글꼴까지 받으면 수 MB 가 더 든다).
  // 엔진이 이미 와 있으면(학교 바꾸기) 글꼴까지 받고 나서 그린다 — 글자 폭을 재서 자리를 잡기 때문이다.
  fontsReady = preloadFonts(webFontsFor(templateFontFaces(opened.headerXml, opened.sectionXml)));
  if (wasm) await fontsReady;
  const before = template?.schoolName ?? '';
  template = opened;
  schoolId = id;
  warnedMissing = false;
  schoolSelectEl.value = id;
  saveJson(SCHOOL_KEY, id);
  // 정말 저장됐는지 되읽어 보고 알린다 (비공개 창처럼 저장소를 못 쓰는 브라우저에서는 다음에 다시 골라야 한다).
  const saved = loadJson<string>(SCHOOL_KEY) === id;
  schoolSavedEl.textContent = saved ? '✓ 이 브라우저에 저장됨' : '저장 안 됨';
  schoolSavedEl.title = saved
    ? '고른 학교를 이 브라우저가 기억합니다. 다음에 열어도 이 학교 양식으로 엽니다.'
    : '이 브라우저는 저장소를 쓸 수 없어(비공개 창 등) 고른 학교를 기억하지 못합니다. 다음에 열 때 다시 골라 주세요.';
  schoolSavedEl.classList.toggle('is-unsaved', !saved);
  const name = opened.schoolName || findSchool(id)?.name || '';
  if (rename || !input('schoolName').value.trim()) input('schoolName').value = name;
  // 「√표를 합니다」라고 적힌 양식은 표시 기호도 √ 로 맞춘다 (설정 탭에서 바꿀 수 있다).
  if (rename) {
    const mark = opened.sectionXml.includes('√표') ? '√' : DEFAULT_MARK;
    for (const el of radios('mark')) el.checked = el.value === mark;
  }
  // 모아 둔 신고서도 앞 학교 이름 그대로면 따라 바꾼다 — 새 양식에 옛 학교 이름이 찍히지 않게.
  if (rename && before && before !== name) {
    queue = queue.map((record) => (record.schoolName === before ? { ...record, schoolName: name } : record));
  }
  applyTemplateFeatures();
}

async function switchSchool(id: string): Promise<void> {
  const school = findSchool(id);
  if (!school || school.id === schoolId) return;
  setStatus(`${school.name} 양식을 불러오는 중...`, false, true);
  await openSchool(school.id, await fetchSchoolTemplate(school.id), true);
  followAskedSchool(school.id);
  previewEdit?.close();
  scrollPreviewTo = Infinity;
  onFormChanged();
  const kept = loadJson<string>(SCHOOL_KEY) === school.id;
  setStatus(`${school.name} 양식으로 바꿨습니다.${kept ? ' 이 브라우저에 저장해서 다음에도 이 양식으로 엽니다.' : ''} 이 양식에 없는 칸은 입력 폼에서 감췄습니다.`);
}

function setupSchoolSelect(): void {
  schoolSelectEl.replaceChildren(...SCHOOLS.map((school) => new Option(school.name, school.id)));
  schoolSelectEl.value = schoolId;
  // 양식을 다 받기 전에는 바꾸지 못하게 둔다 (initialize 가 푼다).
  schoolSelectEl.disabled = true;
  schoolSelectEl.addEventListener('change', () => {
    schoolSelectEl.disabled = true;
    switchSchool(schoolSelectEl.value)
      .catch((err) => {
        console.error('[absence-form] 양식 바꾸기 실패:', err);
        setStatus(`양식을 바꾸지 못했습니다: ${describeError(err)}`, true);
      })
      .finally(() => {
        schoolSelectEl.value = schoolId;
        schoolSelectEl.disabled = false;
      });
  });
}

// ---------------------------------------------------------------------------
// 시작

function restoreDraft(): void {
  const draft = loadJson<Partial<Draft>>(DRAFT_KEY);
  const values = normalizeValues(draft?.values);
  // 제출일·확인일은 대개 적는 날이다 — 비어 있으면 오늘로 둔다.
  if (!values.submitDate) values.submitDate = todayValue();
  if (!values.teacherDate && !PARENT_MODE) values.teacherDate = todayValue();
  writeForm(values);
  daysManual = draft?.daysManual === true;
  queue = Array.isArray(draft?.queue) ? draft!.queue!.map(normalizeValues) : [];
}

async function initialize(): Promise<void> {
  setStatus('양식을 불러오는 중...', false, true);
  registerFontFaces();
  // 처음 쓸 학교: 주소의 ?school= → 지난번에 고른 학교 → 기본 학교.
  const remembered = findSchool(loadJson<string>(SCHOOL_KEY))?.id ?? null;
  const asked = askedSchool();
  schoolId = asked ?? remembered ?? DEFAULT_SCHOOL;
  setupSchoolSelect();
  setupTabs();
  setupPanelToggle();
  setupRoster();
  setupChips();
  restoreDraft();
  setupPeriod();
  setupDateSteps();
  setupActions();
  setupSigning();
  setupParentUrl();
  setupPreviewEditing();
  // 폼 어디든 값이 바뀌면 미리보기를 다시 그린다 (명단 글상자는 폼 값이 아니다).
  formEl.addEventListener('input', (event) => {
    if (event.target !== rosterTextEl && event.target !== schoolSelectEl) onFormChanged();
  });
  formEl.addEventListener('submit', (event) => event.preventDefault());
  syncPeriod();
  signPanel?.sync();
  parentPanel?.sync();
  syncConditionalFields();
  renderRoster();
  renderRecents();
  renderQueue();

  // 엔진(받는 양 약 11MB)은 미리보기·인쇄·내려받기에만 쓴다 — 기다리지 않고 뒤에서 받는다.
  const engine = loadEngine();
  // 입력 폼은 양식 파일(100KB 안팎)만 있으면 쓸 수 있다.
  const templateBytes = await fetchSchoolTemplate(schoolId);
  // 주소로 다른 학교를 정해 들어왔으면 학교를 바꾼 것으로 본다 (학교 이름 칸도 그 학교로).
  await openSchool(schoolId, templateBytes, asked !== null && asked !== (remembered ?? DEFAULT_SCHOOL));
  schoolSelectEl.disabled = false;
  signPanel?.sync();
  parentPanel?.sync();
  saveDraft();
  renderNow(); // 엔진이 먼저 와 있었으면 여기서 그린다. 아니면 엔진이 오는 대로 그린다.
  // 그린 뒤에야 받기 시작한 글꼴(엔진이 대신 쓰는 글꼴)이 오면 다시 그린다 — 처음에는 다른 글꼴의 폭으로 잰 것이다.
  document.fonts?.addEventListener?.('loadingdone', () => {
    if (!wasm || !canvasView) return;
    window.clearTimeout(renderTimer);
    renderTimer = window.setTimeout(renderNow, 80);
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(fitPreviewZoom, 150);
  });
  // 엔진이 이미 왔으면 준비 끝, 받지 못했으면 그 알림을 그대로 둔다(덮어쓰지 않는다).
  if (wasm) setStatus(READY_MESSAGE);
  else if (engineFailed) setStatus(FAILED_MESSAGE, true);
  else setStatus(WAITING_MESSAGE);
  await openIncomingReport();
  // 이 화면을 열어 둔 탭에서 받은 링크를 열면 주소의 # 뒤만 바뀌고 새로 불러오지 않는다 — 그때도 연다.
  window.addEventListener('hashchange', () => void openIncomingReport());
  await engine;
}

const READY_MESSAGE = PARENT_MODE
  ? '준비되었습니다. 학생 정보와 결석 내용을 적고 서명한 뒤, 인쇄하거나 파일로 만들어 선생님께 보내세요.'
  : '준비되었습니다. 입력 폼에 적거나, 양식의 칸을 눌러 바로 고칠 수 있습니다.';
/** 입력 폼은 열렸는데 엔진이 아직 오지 않았을 때 */
const WAITING_MESSAGE = '바로 적으셔도 됩니다. 미리보기는 준비되는 대로 뜹니다.';
/** 엔진을 받지 못했을 때 — 적는 것은 되지만 미리보기·인쇄·내려받기가 안 된다 */
const FAILED_MESSAGE = '한글 엔진을 받지 못해 미리보기·인쇄·내려받기를 할 수 없습니다. 인터넷 연결을 확인하고 새로 고쳐 주세요.';

/** 미리보기 자리에 엔진을 얼마나 받았는지 보여 준다. */
function showEngineProgress(fraction: number): void {
  enginePercent = Math.max(enginePercent, Math.min(100, Math.round(fraction * 100)));
  const bar = document.getElementById('engine-progress') as HTMLProgressElement | null;
  if (bar) bar.value = enginePercent;
  const text = document.getElementById('engine-loading-text');
  if (text) text.textContent = enginePercent >= 100 ? '다 받았습니다. 미리보기를 그리는 중…' : `한글 엔진을 받는 중… ${enginePercent}%`;
}

/**
 * 엔진을 받아 미리보기를 띄운다. 입력 폼은 이것을 기다리지 않는다 —
 * 적기·서명은 엔진 없이도 되고, 미리보기·인쇄·파일 만들기만 엔진이 온 뒤에 된다.
 */
async function loadEngine(): Promise<void> {
  const box = document.getElementById('engine-loading');
  const started = performance.now();
  try {
    const bridge = await createWasmBridge(showEngineProgress);
    // 양식이 쓰는 글꼴까지 받은 뒤에 그린다. 그 사이에 학교를 바꿨으면 그 양식의 글꼴을 기다린다.
    for (let waited: Promise<void> | null = null; waited !== fontsReady;) {
      waited = fontsReady;
      await waited;
    }
    wasm = bridge;
    renderNow();
    if (box) box.hidden = true;
    // 오래 걸렸으면 왔다고 알린다. 금방 왔으면(브라우저가 기억해 둔 엔진) 「기다리는 중」 알림만 바꿔 둔다.
    if (template && performance.now() - started > 2500) setStatus('미리보기가 준비되었습니다.');
    else if (statusEl.textContent === WAITING_MESSAGE) setStatus(READY_MESSAGE);
  } catch (err) {
    engineFailed = true;
    console.error('[absence-form] 엔진 받기 실패:', err);
    box?.classList.add('is-failed');
    const text = document.getElementById('engine-loading-text');
    if (text) text.textContent = `한글 엔진을 받지 못했습니다. 인터넷 연결을 확인하고 새로 고쳐 주세요. 적어 둔 내용은 남아 있습니다. (${describeError(err)})`;
    setStatus(FAILED_MESSAGE, true);
  }
}

/**
 * 학부모가 보낸 링크(…/?school=…#1.<비밀 값>.<신고서 내용>)로 들어왔으면 그 신고서를 연다 (교사용 화면에서만).
 * 학부모용 화면은 이제 링크를 만들지 않고 파일로 보낸다 — 이것은 그 전에 보낸 링크(서명 보관 30일)를 열기 위해 남겨 둔다.
 * 주소의 # 뒤는 곧바로 지운다 — 새로 고칠 때 또 열리지 않고, 학생 정보가 주소 표시줄과 방문 기록에 남지 않게.
 */
async function openIncomingReport(): Promise<void> {
  if (PARENT_MODE) return;
  const incoming = parseSignLink(window.location.hash);
  if (!incoming) return;
  try {
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
  } catch { /* 주소를 못 고쳐도 여는 데는 지장이 없다 */ }
  try {
    await signPanel?.accept(incoming);
  } catch (err) {
    console.error('[absence-form] 받은 신고서 열기 실패:', err);
    setStatus(`받은 결석신고서를 열지 못했습니다: ${describeError(err)}`, true);
  }
}

setupCredit();

initialize().catch((err) => {
  console.error('[absence-form] 초기화 실패:', err);
  setStatus(`초기화에 실패했습니다: ${describeError(err)}`, true, true);
});
