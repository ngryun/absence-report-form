/**
 * 학부모용 화면 — 선생님이 보낸 링크의 신고서 내용을 보여 주고, 손서명을 받아 보관소에 올린다.
 *
 * 신고서 내용은 주소의 # 뒤에서 읽어 이 화면에만 보여 준다 (서버로 보내지 않는다). 서버로 가는 것은
 * 링크의 비밀 값으로 잠근 서명뿐이다. 휴대전화에서 바로 뜨도록 한글 엔진은 싣지 않는다.
 */
import { parseDateValue } from './date-utils.ts';
import {
  MAX_NAME, contentMark, openSignature, parseSignLink, sealSignature, signatureId, type SharedReport, type SignLink, type SignedRecord,
} from './sign-link.ts';
import { RETENTION_DAYS, loadSignature, saveSignature, signingConfigured, sweepNowAndThen } from './sign-server.ts';
import { signScreen } from './sign-screen.ts';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// ---------------------------------------------------------------------------
// 신고서 내용 보여 주기 — 링크로 받은 글자는 반드시 textContent 로만 넣는다.

const WEEKDAYS = '일월화수목금토';

function longDate(value: string, withYear = true): string {
  const date = parseDateValue(value);
  if (!date) return '';
  return `${withYear ? `${date.getFullYear()}년 ` : ''}${date.getMonth() + 1}월 ${date.getDate()}일(${WEEKDAYS[date.getDay()]})`;
}

/** 기간과 일수 — 좁은 화면에서 어색하게 끊기지 않게 줄을 나눠 준다. */
function describePeriod(report: SharedReport): string[] {
  const from = longDate(report.startDate);
  const sameYear = report.startDate.slice(0, 4) === report.endDate.slice(0, 4);
  const to = report.endDate && report.endDate !== report.startDate ? longDate(report.endDate, !sameYear) : '';
  const period = from && to ? `${from} ~ ${to}` : from || longDate(report.endDate);
  return [period, report.days ? `${report.days}일간` : ''];
}

function describeStudent(report: SharedReport): string {
  return [
    report.grade && `${report.grade}학년`, report.classNo && `${report.classNo}반`, report.number && `${report.number}번`, report.studentName,
  ].filter(Boolean).join(' ');
}

function describeEvidence(report: SharedReport): string[] {
  const checked = [
    report.evidenceDoctor ? '의사진단서 또는 의견서(소견서, 진료 확인서 등)' : '',
    report.evidencePharmacy ? '병원처방전 또는 약봉투' : '',
  ].filter(Boolean);
  // 증명서류 이름만 적는 양식(고르는 칸이 없는 학교)은 적은 그대로 보여 준다.
  const other = report.evidenceOther ? (checked.length > 0 ? `기타: ${report.evidenceOther}` : report.evidenceOther) : '';
  return [...checked, other].filter(Boolean);
}

const ABSENCE_TYPES: Record<string, string> = { illness: '질병', unexcused: '미인정', other: '기타', excused: '출석인정' };

function showReport(report: SharedReport): void {
  el('school').textContent = report.schoolName;
  el('lead').textContent = {
    before: '다음과 같은 사유로 결석하고자 결석신고서를 제출합니다. 내용을 확인하고 서명해 주세요.',
    after: '다음과 같은 사유로 결석하였으므로 결석신고서를 제출합니다. 내용을 확인하고 서명해 주세요.',
    '': '다음과 같은 사유로 결석신고서를 제출합니다. 내용을 확인하고 서명해 주세요.',
  }[report.timing];

  const evidence = describeEvidence(report);
  const rows: Array<[string, string[]]> = [
    ['학생', [describeStudent(report)]],
    // 결석 종류는 보호자가 고르는 양식에서만 온다.
    ['결석 종류', [ABSENCE_TYPES[report.absenceType] ?? '']],
    ['결석 기간', describePeriod(report)],
    ['결석 내용', [report.reason]],
    ['증명서류', evidence.length > 0 ? evidence : ['없음']],
    ['증명서류 처리', [{ return: '회수 요청', shred: '파쇄 요청', '': '' }[report.disposal]]],
    ['제출일', [longDate(report.submitDate)]],
  ];
  const list = el('report');
  list.replaceChildren();
  for (const [label, lines] of rows) {
    const texts = lines.filter(Boolean);
    // 처리방법처럼 고르지 않은 칸은 줄을 만들지 않는다. 학생·기간·내용은 비어 있어도 비었다고 보여 준다.
    if (texts.length === 0 && (label === '증명서류 처리' || label === '결석 종류')) continue;
    const term = document.createElement('dt');
    term.textContent = label;
    const detail = document.createElement('dd');
    if (texts.length === 0) {
      detail.textContent = '(적혀 있지 않습니다)';
      detail.classList.add('is-empty');
    }
    for (const text of texts) {
      const line = document.createElement('span');
      line.textContent = text;
      detail.append(line);
    }
    list.append(term, detail);
  }
}

// ---------------------------------------------------------------------------
// 화면 상태

function show(id: string, visible = true): void {
  el(id).hidden = !visible;
}

function showDone(record: SignedRecord | null, justNow: boolean): void {
  show('sign-form', false);
  show('view-closed', false);
  show('view-done');
  el('done-title').textContent = justNow ? '서명을 제출했습니다' : '이미 서명을 제출한 신고서입니다';
  const when = record ? new Date(record.signedAt) : null;
  const time = when && !Number.isNaN(when.getTime())
    ? `${when.getFullYear()}년 ${when.getMonth() + 1}월 ${when.getDate()}일 ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
    : '';
  el('done-detail').textContent = record
    ? `${record.name ? `${record.name} 님이 ` : ''}${time ? `${time}에 ` : ''}서명했습니다. 선생님께 전달됩니다.`
    : '선생님께 전달됩니다.';
  const image = el<HTMLImageElement>('done-sign');
  image.hidden = !record;
  // 그림은 풀 때 PNG 인지 확인한 것만 온다 (openSignature) — data: 주소의 PNG 는 스크립트를 실행하지 않는다.
  if (record) image.src = `data:image/png;base64,${record.png}`;
}

function showClosed(title: string, detail: string): void {
  show('sign-form', false);
  show('view-done', false);
  show('view-closed');
  el('closed-title').textContent = title;
  el('closed-detail').textContent = detail;
}

function showFormError(message: string): void {
  const box = el('form-error');
  box.textContent = message;
  box.hidden = message === '';
  if (message) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ---------------------------------------------------------------------------
// 서명 내기

function setupForm(link: SignLink, id: string): void {
  const form = el<HTMLFormElement>('sign-form');
  const nameInput = el<HTMLInputElement>('signer-name');
  const submit = el<HTMLButtonElement>('btn-submit');
  const openButton = el<HTMLButtonElement>('btn-open-sign');
  const againButton = el<HTMLButtonElement>('btn-resign');
  nameInput.maxLength = MAX_NAME;
  nameInput.value = link.report.guardianName;
  if (window.matchMedia('(pointer: fine)').matches) el('sign-open-hint').textContent = '누르면 서명 창이 열립니다';

  // 서명은 따로 여는 화면에서만 받고, 끝내면 신고서에 들어갈 모양을 그대로 보여 준다 (sign-screen.ts).
  let png = '';
  const openPad = (): void => {
    const name = nameInput.value.trim();
    signScreen().open(name ? `${name} 님 서명` : '보호자 서명', (signed) => {
      png = signed;
      el<HTMLImageElement>('sign-preview').src = `data:image/png;base64,${signed}`;
      show('btn-open-sign', false);
      show('sign-view');
      show('sign-note');
      show('btn-resign');
      showFormError('');
    });
  };
  openButton.addEventListener('click', openPad);
  againButton.addEventListener('click', openPad);
  nameInput.addEventListener('input', () => showFormError(''));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const name = nameInput.value.trim();
    if (!name) {
      showFormError('보호자 성명을 적어 주세요.');
      nameInput.focus();
      return;
    }
    if (!png) {
      showFormError('「서명하기」를 눌러 서명해 주세요.');
      openButton.focus();
      return;
    }
    submit.disabled = true;
    againButton.disabled = true;
    const label = submit.textContent;
    submit.textContent = '제출하는 중입니다…';
    showFormError('');
    try {
      const record: SignedRecord = { name, png, signedAt: new Date().toISOString(), content: await contentMark(link.payload) };
      const result = await saveSignature(id, await sealSignature(link.secret, record));
      if (result === 'saved') showDone(record, true);
      else await showExisting(link, id);
    } catch (err) {
      console.error('[sign] 제출 실패:', err);
      // 이미 낸 서명이 있어 거절된 것일 수 있다 (보관소는 한 링크에 서명을 한 번만 받는다).
      if (await showExisting(link, id).catch(() => false)) return;
      const offline = !navigator.onLine || err instanceof TypeError;
      showFormError(offline
        ? '인터넷에 연결되지 않아 제출하지 못했습니다. 연결을 확인하고 다시 눌러 주세요.'
        : '제출하지 못했습니다. 휴대전화의 날짜·시각이 맞는지 확인하고 다시 눌러 주세요. 계속 안 되면 선생님께 알려 주세요.');
      submit.disabled = false;
      againButton.disabled = false;
      submit.textContent = label;
    }
  });
}

/** 이미 낸 서명이 있으면 그것을 보여 주고 true. */
async function showExisting(link: SignLink, id: string): Promise<boolean> {
  const found = await loadSignature(id);
  if (found.state === 'none') return false;
  if (found.state === 'expired') {
    showClosed('보관 기간이 지난 링크입니다', `서명은 ${RETENTION_DAYS}일 동안만 보관됩니다. 선생님께 새 링크를 요청해 주세요.`);
    return true;
  }
  showDone(await openSignature(link.secret, found.sealed), false);
  return true;
}

async function initialize(): Promise<void> {
  const link = parseSignLink(window.location.hash);
  show('view-loading', false);
  if (!link) {
    show('view-invalid');
    return;
  }
  showReport(link.report);
  show('view-report');
  if (!signingConfigured() || !window.crypto?.subtle) {
    showClosed('지금은 서명을 받을 수 없습니다', signingConfigured()
      ? '이 브라우저에서는 서명을 암호화할 수 없습니다. 다른 브라우저(크롬·사파리 등)로 링크를 열어 주세요.'
      : '서명 보관소가 아직 준비되지 않았습니다. 선생님께 알려 주세요.');
    return;
  }
  const id = await signatureId(link.secret);
  // 먼저 낸 서명이 있는지 본다. 확인하지 못해도(연결 불안정) 서명은 할 수 있게 둔다 — 낼 때 다시 가린다.
  const existing = await showExisting(link, id).catch((err) => {
    console.warn('[sign] 서명 여부를 확인하지 못했습니다:', err);
    return false;
  });
  if (existing) return;
  show('sign-form');
  setupForm(link, id);
}

// 보관 기간(30일)이 지난 서명이 서버에 남아 있으면 치운다 — 화면이 다 뜬 뒤에, 가끔만.
window.setTimeout(() => {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* 저장소를 못 쓰면 매번 한다 */ }
  void sweepNowAndThen(storage);
}, 5000);

// 같은 탭에서 다른 서명 링크를 열면(주소의 # 만 바뀐다) 새로 읽는다.
window.addEventListener('hashchange', () => window.location.reload());

initialize().catch((err) => {
  console.error('[sign] 초기화 실패:', err);
  show('view-loading', false);
  show('view-invalid');
});
