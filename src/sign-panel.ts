/**
 * 교사 화면의 「보호자 서명 받기」 칸.
 *
 * 1. 지금 신고서 내용을 링크에 담아 만든다 (내용은 서버로 가지 않는다 — sign-link.ts).
 * 2. 링크를 복사·공유해 학부모에게 보낸다.
 * 3. 학부모가 서명하면 보관소에서 꺼내(sign-server.ts) 링크의 비밀 값으로 풀어 둔다.
 *
 * 보낸 요청은 한 장씩 카드로 늘어놓는다 — 서명 대기 / 서명 완료. 카드의 「결석신고서 확인」을 누르면
 * 그 신고서(서명받은 내용 + 서명)를 폼과 미리보기에 띄운다.
 *
 * 서명은 「서명받은 그 내용」에만 쓴다 — 신고서의 학생·기간·사유 등이 서명받은 내용과 같으면 서명이 저절로
 * 들어가고, 달라지면 빠진다 (넣고 빼는 단추가 따로 없다).
 */
import type { AbsenceValues } from './absence-fill.ts';
import { decodeBase64, pngSize } from './png.ts';
import {
  buildSignLink, contentMark, decodeReport, encodeReport, newSecret, openSignature, pickShared, sameContent, signatureId,
  type ShareOptions, type SharedReport, type SignLink, type SignedRecord,
} from './sign-link.ts';
import {
  KEEP_DAYS, daysLeft, isExpired, normalizeRequests, orderRequests, requestState, requestTitle, serializeRequests,
  signedRequestFor, waitingRequestFor, type SignRequest,
} from './sign-requests.ts';
import { loadSignature, signingConfigured, sweepNowAndThen } from './sign-server.ts';

export interface SignPanelHost {
  /** 지금 폼의 값 */
  values(): AbsenceValues;
  /** 모아 둔 신고서 — 맞는 서명이 있으면 여기에도 넣는다 */
  queue(): AbsenceValues[];
  /** 지금 양식에서 보호자가 적는 칸 (학교마다 다르다) — 학부모에게 보낼 내용을 고르는 데 쓴다 */
  shareOptions?(): ShareOptions;
  /** 폼의 서명 그림을 바꾼다 ('' 이면 뺀다). 이름을 주면 보호자 성명도 바꾼다. 다시 그리지는 않는다. */
  setSign(png: string, name?: string): void;
  /** 요청에 담긴 내용(학생·기간·사유…)을 폼에 불러온다. 받은 서명이 있으면 함께. */
  loadReport(report: SharedReport, signature: SignedRecord | null): void;
  /** 값이 바뀌었으니 저장하고 미리보기를 다시 그린다 */
  changed(): void;
  /** 미리보기에서 그 신고서를 보여 준다 — 모아 둔 신고서의 순번, 없으면 지금 폼의 것 */
  showPreview(queueIndex?: number): void;
  status(message: string, isError?: boolean): void;
}

export interface SignPanel {
  /** 폼이 바뀔 때마다 부른다 — 서명받은 내용과 같으면 서명을 넣고 다르면 빼며, 칸을 다시 그린다. */
  sync(): void;
  /** 학부모가 직접 적어 보낸 신고서(링크)를 받는다 — 목록에 넣고, 서명을 받아 와 폼과 미리보기에 띄운다. */
  accept(link: SignLink): Promise<void>;
  /** 이 브라우저에 둔 요청과 받은 서명을 모두 지운다 */
  clearAll(): void;
}

const STORAGE_KEY = 'absence-report-form:sign:v1';
const CHECK_EVERY_MS = 60_000;
const CHECK_GAP_MS = 10_000;

const STATE_LABEL = { signed: '서명 완료', waiting: '서명 대기', rejected: '사용 불가' } as const;

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  created.className = className;
  if (text) created.textContent = text;
  return created;
}

function button(label: string, onClick: () => void, className = '', title = ''): HTMLButtonElement {
  const created = node('button', className, label);
  created.type = 'button';
  if (title) created.title = title;
  created.addEventListener('click', onClick);
  return created;
}

/** "12/8 14:02" */
function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** "12/8" */
function shortDay(ms: number): string {
  const date = new Date(ms);
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

/**
 * 받은 그림을 캔버스에 다시 그려 깨끗한 PNG 로 만든다 — 신고서 파일에는 화소만 들어가고,
 * 보낸 쪽이 PNG 안에 끼워 넣었을지 모르는 다른 것은 따라오지 않는다.
 */
async function cleanPng(png: string): Promise<string | null> {
  const bytes = decodeBase64(png);
  if (!bytes || !pngSize(bytes)) return null;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const scale = Math.min(1, 600 / bitmap.width, 240 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
  } catch {
    return null;
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function safeStorage(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

/** 학부모용 화면의 주소 (이 화면과 같은 자리의 sign.html). */
function signPageUrl(): string {
  const url = new URL('sign.html', window.location.href);
  url.search = '';
  url.hash = '';
  return url.href;
}

/** 이 컴퓨터에서만 열리는 주소인지 — 그렇다면 링크를 보내도 학부모는 열 수 없다. */
export function isLocalOnly(): boolean {
  const { protocol, hostname } = window.location;
  return !/^https?:$/.test(protocol) || ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
}

export function setupSignPanel(host: SignPanelHost): SignPanel {
  const fieldset = el('sign-fieldset');
  if (!signingConfigured()) {
    // 보관소가 설정되지 않았으면 칸을 숨기고, 옛 서명이 남아 있지 않게만 한다.
    fieldset.hidden = true;
    return {
      sync() { /* 할 일 없음 */ },
      clearAll() { /* 할 일 없음 */ },
      async accept(link) {
        host.loadReport(link.report, null);
        host.showPreview();
        host.status(`${requestTitle(link.report)} — 학부모님이 보낸 결석신고서를 열었습니다. 서명 보관소가 설정되지 않아 서명은 받아 오지 못했습니다.`, true);
      },
    };
  }
  fieldset.hidden = false;

  const nowEl = el('sign-now');
  const nowText = el('sign-now-text');
  const againButton = el<HTMLButtonElement>('btn-sign-again');
  const createButton = el<HTMLButtonElement>('btn-sign-create');
  const requestsEl = el('sign-requests');
  const summaryEl = el('sign-requests-summary');
  const listEl = el('sign-request-list');
  const checkButton = el<HTMLButtonElement>('btn-sign-check');

  let requests: SignRequest[] = [];
  /** 링크를 펼쳐 보여 주는 요청 */
  let openId = '';
  let checking = false;
  let lastCheck = 0;
  /** 마지막으로 그린 모습 — 같으면 다시 그리지 않는다 (글자를 칠 때마다 불린다) */
  let drawn = '';
  /** 처음 맞춘 뒤부터 서명이 들어가고 빠지는 것을 알린다 */
  let settled = false;

  try {
    requests = normalizeRequests(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'), Date.now());
  } catch {
    requests = [];
  }

  const save = (): void => {
    try {
      if (requests.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeRequests(requests)));
    } catch { /* 저장소를 못 써도 이번 방문은 그대로 쓴다 */ }
  };

  const linkOf = (request: SignRequest): string => buildSignLink(signPageUrl(), request.secret, request.report);
  const messageOf = (request: SignRequest): string => {
    const school = request.report.schoolName ? `[${request.report.schoolName}] ` : '';
    return `${school}결석신고서 확인·서명을 부탁드립니다.\n아래 링크를 눌러 내용을 확인하시고 서명해 주세요. (${KEEP_DAYS}일 안에)`;
  };
  /** 이 서명 그림이 어느 요청에서 온 것인지 */
  const sourceOf = (png: string): SignRequest | undefined => requests.find((request) => request.signature?.png === png);
  const hasStudent = (values: AbsenceValues): boolean => Boolean(values.studentName || values.number);
  /** 학부모에게 보여 줄 내용 — 지금 양식에서 보호자가 적는 칸만 */
  const pick = (values: AbsenceValues): SharedReport => pickShared(values, host.shareOptions?.());
  /** 이 신고서 내용으로 받은 서명 (없으면 undefined) */
  const signedFor = (values: AbsenceValues): SignRequest | undefined =>
    (hasStudent(values) ? signedRequestFor(requests, pick(values), values.guardianSign) : undefined);

  // -------------------------------------------------------------------------
  // 그리기

  function shareBox(request: SignRequest): HTMLElement {
    const box = node('div', 'sign-card__share');
    const label = node('label', '', '학부모님께 보낼 링크');
    const input = node('input', 'sign-card__link');
    input.type = 'text';
    input.readOnly = true;
    input.spellcheck = false;
    input.value = linkOf(request);
    input.setAttribute('aria-label', `${requestTitle(request.report)} — 학부모님께 보낼 링크`);
    input.addEventListener('focus', () => input.select());
    const actions = node('div', 'sign-card__share-actions');
    actions.append(
      button('안내 문구와 함께 복사', () => void copyLink(request, true, input), 'sign-card__copy'),
      button('링크만 복사', () => void copyLink(request, false, input)),
    );
    if (typeof navigator.share === 'function') actions.append(button('공유…', () => void shareLink(request)));
    box.append(label, input, actions);
    if (isLocalOnly()) {
      box.append(node('p', 'field-hint sign__local-note',
        '지금은 이 컴퓨터에서만 열리는 주소로 쓰고 있어, 이 링크는 학부모님 휴대전화에서 열리지 않습니다. 보낼 링크는 인터넷에 올린 사이트에서 만들어 주세요.'));
    }
    return box;
  }

  function card(request: SignRequest, current: boolean, queued: boolean, now: number): HTMLLIElement {
    const state = requestState(request);
    const title = requestTitle(request.report);
    const item = node('li', `sign-card is-${state}`);
    item.dataset.id = request.id;
    item.classList.toggle('is-current', current);

    const head = node('span', 'sign-card__title', title);
    if (request.fromParent) {
      const from = node('span', 'sign-card__where sign-card__where--parent', '학부모 작성');
      from.title = '학부모님이 직접 적고 서명해서 링크로 보낸 신고서입니다';
      head.append(' ', from);
    }
    if (current || queued) {
      const where = node('span', 'sign-card__where', current ? '보는 중' : '모아 둠');
      where.title = current ? '지금 폼과 미리보기에 있는 신고서입니다' : '모아 둔 신고서에 들어 있습니다';
      head.append(' ', where);
    }
    const chip = node('span', 'sign-card__chip', STATE_LABEL[state]);
    const meta = node('span', 'sign-card__meta');
    /** 좁은 칸에서는 항목 사이에서만 줄이 바뀌게 한다 */
    const describe = (...parts: string[]): void => {
      parts.filter(Boolean).forEach((part, index) => meta.append(index > 0 ? ' · ' : '', node('span', '', part)));
    };
    const actions = node('span', 'sign-card__actions');
    item.append(head, chip, meta);

    const view = (primary: boolean): HTMLButtonElement => button('결석신고서 확인', () => viewReport(request),
      primary ? 'sign-card__view' : '',
      request.signature ? '서명이 들어간 결석신고서를 폼과 미리보기에 띄웁니다' : '보낸 신고서 내용을 폼과 미리보기에 띄웁니다 (아직 서명 없음)');

    if (request.signature) {
      describe(request.signature.name, `${shortTime(request.signature.signedAt)} 서명`, `보관 ${daysLeft(request, now)}일 남음`);
      // 성명은 길 수 있으니 줄이 바뀌어도 된다.
      meta.firstElementChild?.classList.add('is-name');
      const thumb = node('img', 'sign-card__thumb');
      thumb.alt = `${request.signature.name} 님의 서명`;
      // 그림은 받을 때 PNG 인지 확인하고 다시 그린 것이다 (cleanPng).
      thumb.src = `data:image/png;base64,${request.signature.png}`;
      item.append(thumb);
      actions.append(view(true));
    } else if (request.rejected) {
      meta.textContent = '받은 서명을 쓸 수 없습니다. 새 링크로 다시 요청해 주세요.';
      actions.append(button('새 링크 만들기', () => run(renewRequest(request))));
    } else {
      const open = request.id === openId;
      describe(`${shortDay(request.createdAt)} 요청`, `기한 ${daysLeft(request, now)}일 남음`);
      const toggle = button(open ? '링크 접기' : '링크 보기', () => {
        openId = open ? '' : request.id;
        render();
      }, 'sign-card__toggle');
      toggle.setAttribute('aria-expanded', String(open));
      actions.append(toggle, view(false));
    }
    const remove = button('삭제', () => removeRequest(request), 'sign-card__remove');
    remove.setAttribute('aria-label', `${title} 요청 삭제`);
    actions.append(remove);
    item.append(actions);
    if (state === 'waiting' && request.id === openId) item.append(shareBox(request));
    return item;
  }

  function render(): void {
    const values = host.values();
    const filled = hasStudent(values);
    const shared = pick(values);
    const queuedReports = host.queue().map(pick);
    const isCurrent = (request: SignRequest): boolean => filled && sameContent(shared, request.report);
    const isQueued = (request: SignRequest): boolean => queuedReports.some((report) => sameContent(report, request.report));
    const signed = signedFor(values);
    const waiting = filled ? waitingRequestFor(requests, shared) : undefined;
    const now = Date.now();
    const ordered = orderRequests(requests);

    // 글자를 칠 때마다 불리므로, 보이는 것이 그대로면 다시 그리지 않는다.
    const look = JSON.stringify([
      openId, signed?.id ?? '', waiting?.id ?? '', isLocalOnly(),
      ordered.map((request) => [request.id, requestState(request), isCurrent(request), isQueued(request), daysLeft(request, now)]),
    ]);
    if (look === drawn) return;
    drawn = look;

    // 지금 신고서 — 요청할 수 있으면 단추를, 이미 보냈거나 받았으면 그 상태를 보여 준다.
    createButton.hidden = Boolean(signed || waiting);
    nowEl.hidden = !signed && !waiting;
    nowEl.classList.toggle('is-signed', Boolean(signed));
    againButton.hidden = !signed || Boolean(waiting);
    if (signed) {
      nowText.textContent = waiting
        ? '보호자 서명이 들어간 신고서입니다. 다시 요청한 서명을 기다리고 있습니다.'
        : '보호자 서명이 들어간 신고서입니다.';
    } else if (waiting) {
      nowText.textContent = '이 신고서는 서명을 요청해 두었습니다. 학부모님이 서명하면 저절로 들어갑니다.';
    }

    requestsEl.hidden = requests.length === 0;
    const count = (state: 'signed' | 'waiting' | 'rejected'): number => requests.filter((request) => requestState(request) === state).length;
    summaryEl.textContent = [
      count('signed') > 0 ? `완료 ${count('signed')}` : '',
      count('waiting') > 0 ? `대기 ${count('waiting')}` : '',
      count('rejected') > 0 ? `사용 불가 ${count('rejected')}` : '',
    ].filter(Boolean).join(' · ');
    listEl.replaceChildren(...ordered.map((request) => card(request, isCurrent(request), !isCurrent(request) && isQueued(request), now)));
  }

  /** 펼친 링크 칸을 보이게 하고 링크를 골라 둔다. */
  function focusOpenLink(): void {
    const input = listEl.querySelector<HTMLInputElement>('.sign-card__link');
    if (!input) return;
    input.closest('.sign-card')?.scrollIntoView({ block: 'nearest' });
    input.focus({ preventScroll: true });
    input.select();
  }

  function run(work: Promise<void>): void {
    work.catch((err) => {
      console.error('[absence-form] 서명 요청 만들기 실패:', err);
      host.status(`서명 요청 링크를 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, true);
    });
  }

  // -------------------------------------------------------------------------
  // 요청 만들기 · 보내기

  async function newRequest(payload: string): Promise<SignRequest> {
    const report = decodeReport(payload);
    if (!report) throw new Error('신고서 내용을 링크에 담지 못했습니다');
    const secret = newSecret();
    return { id: await signatureId(secret), secret, payload, report, createdAt: Date.now(), signature: null, rejected: false };
  }

  /** 만든(또는 이미 있던) 요청의 링크를 펼치고, 안내 문구와 함께 복사해 둔다. */
  async function present(request: SignRequest, isNew: boolean): Promise<void> {
    openId = request.id;
    render();
    const copied = await copyText(`${messageOf(request)}\n${linkOf(request)}`);
    focusOpenLink();
    host.status(`${isNew ? '서명 요청 링크를 만들었습니다' : '이미 만들어 둔 링크입니다'}${copied ? ' — 안내 문구와 함께 복사했으니 메신저·문자에 붙여 넣어 보내 주세요.' : '. 복사해서 학부모님께 보내 주세요.'}`);
    scheduleCheck();
  }

  async function createRequest(): Promise<void> {
    const values = host.values();
    if (!values.studentName) {
      host.status('학생 성명을 먼저 적어 주세요.', true);
      return;
    }
    if (!values.startDate) {
      host.status('결석 기간을 먼저 골라 주세요.', true);
      return;
    }
    const shared = pick(values);
    const waiting = waitingRequestFor(requests, shared);
    if (waiting) {
      await present(waiting, false);
      return;
    }
    const request = await newRequest(encodeReport(shared));
    requests.unshift(request);
    save();
    await present(request, true);
  }

  /** 쓸 수 없게 된 요청을 같은 내용의 새 링크로 바꾼다. */
  async function renewRequest(old: SignRequest): Promise<void> {
    const request = await newRequest(old.payload);
    requests = [request, ...requests.filter((item) => item !== old)];
    save();
    await present(request, true);
  }

  async function copyLink(request: SignRequest, withMessage: boolean, input: HTMLInputElement): Promise<void> {
    const link = linkOf(request);
    const copied = await copyText(withMessage ? `${messageOf(request)}\n${link}` : link);
    if (!copied) {
      input.focus();
      input.select();
    }
    host.status(copied ? (withMessage ? '안내 문구와 링크를 복사했습니다.' : '링크를 복사했습니다.') : '복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.', !copied);
  }

  async function shareLink(request: SignRequest): Promise<void> {
    try {
      await navigator.share({ title: '결석신고서 확인·서명', text: messageOf(request), url: linkOf(request) });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') host.status('공유하지 못했습니다. 링크를 복사해 보내 주세요.', true);
    }
  }

  function removeRequest(request: SignRequest): void {
    const title = requestTitle(request.report);
    const question = request.signature
      ? `${title} — 받은 서명을 이 브라우저에서 지울까요?\n신고서에 들어 있는 이 서명도 함께 빠집니다.`
      : (request.rejected ? `${title} 요청을 지울까요?` : `${title} 요청을 지울까요?\n지우면 학부모님이 이 링크로 서명해도 받아 볼 수 없습니다.`);
    if (!window.confirm(question)) return;
    requests = requests.filter((item) => item !== request);
    if (openId === request.id) openId = '';
    save();
    host.changed();
  }

  // -------------------------------------------------------------------------
  // 결석신고서 확인 · 받은 서명 쓰기

  /** 받은 서명을 같은 내용의 신고서(지금 폼 또는 모아 둔 것)에 넣는다. 넣은 곳을 알려 준다. */
  function placeSigned(request: SignRequest): 'form' | 'queue' | '' {
    const signature = request.signature;
    if (!signature) return '';
    const values = host.values();
    if (hasStudent(values) && sameContent(pick(values), request.report)) {
      if (values.guardianSign !== signature.png) host.setSign(signature.png, signature.name);
      return 'form';
    }
    const queued = host.queue().find((item) => sameContent(pick(item), request.report));
    if (queued) {
      if (queued.guardianSign !== signature.png) {
        queued.guardianSign = signature.png;
        queued.guardianName = signature.name;
      }
      return 'queue';
    }
    return '';
  }

  /** 카드의 「결석신고서 확인」 — 그 요청의 신고서를 폼과 미리보기에 띄운다. 띄웠으면 true (묻는 창에서 그만두면 false). */
  function viewReport(request: SignRequest): boolean {
    const title = requestTitle(request.report);
    const done = request.signature
      ? `${title} — 보호자 서명이 들어간 결석신고서입니다. 미리보기에서 확인하고 HWPX·인쇄로 내보내세요.`
      : `${title} — 서명을 요청해 둔 결석신고서입니다. 아직 서명은 없습니다.`;
    const values = host.values();
    const shared = pick(values);
    /** 다른 요청의 링크 칸이 펼쳐져 있으면 접고(이제 이 신고서를 본다), 바뀐 것을 그린다. */
    const settle = (): void => {
      if (openId !== request.id) openId = '';
      if (placeSigned(request)) host.changed();
      else render();
    };

    if (hasStudent(values) && sameContent(shared, request.report)) {
      // 지금 폼에 있는 신고서다 (같은 내용으로 받은 다른 서명이 들어 있으면 이 요청의 것으로 바꾼다).
      settle();
      host.showPreview();
      host.status(done);
      return true;
    }
    const queueIndex = host.queue().findIndex((item) => sameContent(pick(item), request.report));
    if (queueIndex >= 0) {
      settle();
      host.showPreview(queueIndex);
      host.status(`${title} — 모아 둔 신고서의 ${queueIndex + 1}번째 장입니다.${request.signature ? ' 보호자 서명이 들어 있습니다.' : ' 아직 서명은 없습니다.'}`);
      return true;
    }
    // 적고 있던 신고서가 사라지지 않게 묻는다 — 이미 요청으로 보낸 내용이면(목록에서 다시 열 수 있다) 묻지 않는다.
    const kept = !hasStudent(values) || requests.some((item) => requestState(item) !== 'rejected' && sameContent(shared, item.report));
    if (!kept && !window.confirm(`지금 적고 있는 신고서(${requestTitle(shared)}) 대신 ${title} 신고서를 엽니다.\n적고 있던 내용은 사라집니다. 계속할까요?`)) return false;
    if (openId !== request.id) openId = '';
    host.loadReport(request.report, request.signature);
    host.showPreview();
    host.status(done);
    return true;
  }

  // -------------------------------------------------------------------------
  // 서명이 왔는지 확인

  async function receive(request: SignRequest): Promise<boolean> {
    const found = await loadSignature(request.id);
    if (found.state !== 'signed') return false;
    const record = await openSignature(request.secret, found.sealed);
    const png = record && record.content === await contentMark(request.payload) ? await cleanPng(record.png) : null;
    if (!record || !png) {
      request.rejected = true;
      return true;
    }
    request.signature = { ...record, png };
    return true;
  }

  async function check(manual: boolean): Promise<void> {
    const pending = requests.filter((request) => requestState(request) === 'waiting');
    if (checking || pending.length === 0) {
      if (manual && !checking) host.status('기다리는 서명 요청이 없습니다.');
      return;
    }
    checking = true;
    lastCheck = Date.now();
    checkButton.disabled = true;
    let failed = false;
    const arrived: SignRequest[] = [];
    await Promise.all(pending.map(async (request) => {
      try {
        if (await receive(request)) arrived.push(request);
      } catch (err) {
        failed = true;
        console.warn('[absence-form] 서명 확인 실패:', err);
      }
    }));
    checking = false;
    checkButton.disabled = false;
    if (arrived.length > 0) {
      save();
      const signed = arrived.filter((request) => request.signature);
      // 새로 받은 서명을 같은 내용의 신고서에 넣는다 (다시 요청해 받은 것이면 먼저 받은 서명 대신).
      const placed = signed.map((request) => placeSigned(request));
      if (arrived.some((request) => request.id === openId)) openId = '';
      host.changed();
      if (signed.length > 0) {
        const where = placed[0] === 'form' ? ' 신고서에 서명이 들어갔습니다.'
          : (placed[0] === 'queue' ? ' 모아 둔 신고서에 서명이 들어갔습니다.' : ' 목록에서 「결석신고서 확인」을 누르면 볼 수 있습니다.');
        host.status(signed.length === 1
          ? `${requestTitle(signed[0].report)} — 보호자 서명을 받았습니다.${where}`
          : `보호자 서명 ${signed.length}건을 받았습니다. 목록에서 「결석신고서 확인」을 누르면 볼 수 있습니다.`);
      } else {
        host.status('받은 서명을 쓸 수 없습니다. 새 링크로 다시 요청해 주세요.', true);
      }
    } else if (manual) {
      host.status(failed ? '서명을 확인하지 못했습니다. 인터넷 연결을 확인해 주세요.' : '아직 새로 받은 서명이 없습니다.', failed);
    }
  }

  /** 화면을 보고 있는 동안에만, 너무 잦지 않게 확인한다. */
  function scheduleCheck(): void {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_GAP_MS) return;
    void check(false);
  }

  createButton.addEventListener('click', () => run(createRequest()));
  againButton.addEventListener('click', () => run(createRequest()));
  checkButton.addEventListener('click', () => void check(true));
  document.addEventListener('visibilitychange', scheduleCheck);
  window.addEventListener('focus', scheduleCheck);
  window.setInterval(scheduleCheck, CHECK_EVERY_MS);
  window.setTimeout(scheduleCheck, 1500);
  // 보관 기간(30일)이 지난 서명이 서버에 남아 있으면 치운다.
  window.setTimeout(() => void sweepNowAndThen(safeStorage()), 4000);

  return {
    sync() {
      // 30일이 지난 요청은 받은 서명과 함께 버린다.
      const now = Date.now();
      if (requests.some((request) => isExpired(request, now))) {
        requests = requests.filter((request) => !isExpired(request, now));
        save();
      }
      // 서명은 서명받은 그 내용에만 쓴다 — 내용이 같으면 넣고, 달라지면 뺀다.
      const values = host.values();
      const had = values.guardianSign;
      const match = signedFor(values);
      if (match?.signature) {
        if (had !== match.signature.png) {
          host.setSign(match.signature.png, match.signature.name);
          if (settled) host.status('서명받은 내용과 같아져 보호자 서명이 다시 들어갔습니다.');
        }
      } else if (had) {
        const source = sourceOf(had);
        const sameStudent = Boolean(source) && source!.report.studentName === values.studentName && source!.report.number === values.number;
        // 다른 학생으로 바뀌었으면 서명과 함께 들어온 보호자 성명도 비운다 — 다른 학부모께 갈 링크에 실리지 않게.
        const dropName = Boolean(source) && !sameStudent && values.guardianName === source!.signature?.name;
        host.setSign('', dropName ? '' : undefined);
        if (settled && sameStudent) {
          host.status('신고 내용이 서명받을 때와 달라져 서명이 빠졌습니다. 내용을 되돌리면 서명이 다시 들어갑니다.', true);
        }
      }
      for (const queued of host.queue()) {
        const signature = signedFor(queued)?.signature;
        if (!signature) {
          queued.guardianSign = '';
        } else if (queued.guardianSign !== signature.png) {
          queued.guardianSign = signature.png;
          queued.guardianName = signature.name;
        }
      }
      settled = true;
      render();
    },
    clearAll() {
      requests = [];
      openId = '';
      save();
      render();
    },
    async accept(link) {
      const id = await signatureId(link.secret);
      let request = requests.find((item) => item.id === id);
      if (!request) {
        request = { id, secret: link.secret, payload: link.payload, report: link.report, createdAt: Date.now(), signature: null, rejected: false, fromParent: true };
        requests.unshift(request);
        save();
      }
      // 서명은 학부모가 링크를 만들 때 이미 올려 두었다 — 바로 받아 온다. 못 받으면 목록에 「서명 대기」로 남아 나중에 다시 확인한다.
      let failed = false;
      if (requestState(request) === 'waiting') {
        try {
          if (await receive(request)) save();
        } catch (err) {
          failed = true;
          console.warn('[absence-form] 받은 신고서의 서명 확인 실패:', err);
        }
      }
      drawn = '';
      const title = requestTitle(request.report);
      if (!viewReport(request)) {
        render();
        host.status(`${title} — 학부모님이 보낸 결석신고서를 목록에 넣어 두었습니다. 목록에서 「결석신고서 확인」을 누르면 엽니다.`);
        return;
      }
      if (request.signature) {
        host.status(`${title} — 학부모님이 보낸 결석신고서를 받았습니다. 보호자 서명이 들어 있습니다. 「담임 확인」 탭을 적고 HWPX·인쇄로 내보내세요.`);
      } else if (request.rejected) {
        host.status(`${title} — 학부모님이 보낸 결석신고서를 열었지만, 함께 온 서명은 쓸 수 없습니다. 학부모님께 링크를 다시 만들어 달라고 해 주세요.`, true);
      } else {
        host.status(failed
          ? `${title} — 학부모님이 보낸 결석신고서를 열었습니다. 서명은 받아 오지 못했습니다 (인터넷 연결 확인). 목록의 「새로 고침」으로 다시 받을 수 있습니다.`
          : `${title} — 학부모님이 보낸 결석신고서를 열었습니다. 서명은 보관 기간(${KEEP_DAYS}일)이 지났거나 아직 올라오지 않았습니다.`, true);
      }
    },
  };
}
