/**
 * 교사 화면의 「보호자 서명 받기」 칸.
 *
 * 1. 지금 신고서 내용을 링크에 담아 만든다 (내용은 서버로 가지 않는다 — sign-link.ts).
 * 2. 링크를 복사·공유해 학부모에게 보낸다.
 * 3. 학부모가 서명하면 보관소에서 꺼내(sign-server.ts) 링크의 비밀 값으로 풀어, 신고서의 「(인)」 자리에 넣는다.
 *
 * 서명은 「서명받은 그 내용」에만 쓴다 — 학생·기간·사유 등이 서명받을 때와 달라지면 신고서에서 서명을 뺀다.
 */
import type { AbsenceValues } from './absence-fill.ts';
import { decodeBase64, pngSize } from './png.ts';
import {
  buildSignLink, contentMark, decodeReport, encodeReport, newSecret, openSignature, pickShared, sameContent, signatureId,
  type SharedReport, type SignedRecord,
} from './sign-link.ts';
import { KEEP_DAYS, daysLeft, isExpired, normalizeRequests, requestTitle, serializeRequests, type SignRequest } from './sign-requests.ts';
import { loadSignature, signingConfigured, sweepNowAndThen } from './sign-server.ts';

export interface SignPanelHost {
  /** 지금 폼의 값 */
  values(): AbsenceValues;
  /** 모아 둔 신고서 — 맞는 서명이 오면 여기에도 바로 넣는다 */
  queue(): AbsenceValues[];
  /** 폼의 서명 그림을 바꾼다 ('' 이면 뺀다). 이름을 주면 보호자 성명도 바꾼다. 다시 그리지는 않는다. */
  setSign(png: string, name?: string): void;
  /** 서명받은 내용(학생·기간·사유…)과 서명을 폼에 불러온다 */
  loadSigned(report: SharedReport, signature: SignedRecord): void;
  /** 값이 바뀌었으니 저장하고 미리보기를 다시 그린다 */
  changed(): void;
  status(message: string, isError?: boolean): void;
}

export interface SignPanel {
  /** 폼이 바뀔 때마다 부른다 — 서명받은 내용과 달라졌으면 서명을 빼고, 칸을 다시 그린다. */
  sync(): void;
  /** 이 브라우저에 둔 요청과 받은 서명을 모두 지운다 */
  clearAll(): void;
}

const STORAGE_KEY = 'absence-report-form:sign:v1';
const CHECK_EVERY_MS = 60_000;
const CHECK_GAP_MS = 10_000;

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function button(label: string, onClick: () => void, title = ''): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  if (title) node.title = title;
  node.addEventListener('click', onClick);
  return node;
}

/** "12/8 14:02" */
function shortTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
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

async function copyText(text: string): Promise<boolean> {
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
function isLocalOnly(): boolean {
  const { protocol, hostname } = window.location;
  return !/^https?:$/.test(protocol) || ['localhost', '127.0.0.1', '[::1]'].includes(hostname) || hostname.endsWith('.localhost');
}

export function setupSignPanel(host: SignPanelHost): SignPanel {
  const fieldset = el('sign-fieldset');
  if (!signingConfigured()) {
    // 보관소가 설정되지 않았으면 칸을 숨기고, 옛 서명이 남아 있지 않게만 한다.
    fieldset.hidden = true;
    return { sync() { /* 할 일 없음 */ }, clearAll() { /* 할 일 없음 */ } };
  }
  fieldset.hidden = false;

  const currentEl = el('sign-current');
  const currentImage = el<HTMLImageElement>('sign-current-image');
  const currentText = el('sign-current-text');
  const createButton = el<HTMLButtonElement>('btn-sign-create');
  const shareEl = el('sign-share');
  const shareTitle = el('sign-share-title');
  const linkInput = el<HTMLInputElement>('sign-link');
  const shareButton = el<HTMLButtonElement>('btn-sign-share');
  const localNote = el('sign-local-note');
  const requestsEl = el('sign-requests');
  const listEl = el('sign-request-list');
  const checkButton = el<HTMLButtonElement>('btn-sign-check');

  let requests: SignRequest[] = [];
  /** 링크를 펼쳐 보여 주는 요청 */
  let openId = '';
  let checking = false;
  let lastCheck = 0;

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

  // -------------------------------------------------------------------------
  // 그리기

  function render(): void {
    const values = host.values();
    const shared = pickShared(values);
    const source = values.guardianSign ? sourceOf(values.guardianSign) : undefined;

    currentEl.hidden = !source?.signature;
    if (source?.signature) {
      currentImage.src = `data:image/png;base64,${source.signature.png}`;
      currentText.textContent = `${source.signature.name} 님 서명 (${shortTime(source.signature.signedAt)}) — 신고서에 넣었습니다.`;
    }

    const payload = encodeReport(shared);
    const waiting = requests.find((request) => !request.signature && !request.rejected && request.payload === payload);
    createButton.textContent = waiting ? '보낸 링크 다시 보기' : (source ? '서명 다시 요청하기' : '서명 요청 링크 만들기');

    const open = requests.find((request) => request.id === openId && !request.signature && !request.rejected);
    shareEl.hidden = !open;
    if (open) {
      shareTitle.textContent = `${requestTitle(open.report)} — 학부모님께 보낼 링크`;
      linkInput.value = linkOf(open);
      shareButton.hidden = typeof navigator.share !== 'function';
      localNote.hidden = !isLocalOnly();
    }

    requestsEl.hidden = requests.length === 0;
    const now = Date.now();
    listEl.replaceChildren(...requests.map((request) => {
      const item = document.createElement('li');
      item.className = 'sign-request';
      const title = document.createElement('span');
      title.className = 'sign-request__title';
      title.textContent = requestTitle(request.report);
      const state = document.createElement('span');
      state.className = 'sign-request__state';
      const actions = document.createElement('span');
      actions.className = 'sign-request__actions';

      if (request.signature) {
        const inForm = values.guardianSign === request.signature.png;
        const inQueue = host.queue().some((queued) => queued.guardianSign === request.signature!.png);
        item.classList.add('is-signed');
        state.textContent = `서명 완료 · ${shortTime(request.signature.signedAt)} · ${request.signature.name}`
          + (inForm ? ' · 지금 신고서에 넣음' : (inQueue ? ' · 모아 둔 신고서에 넣음' : ''));
        if (!inForm && !inQueue) {
          actions.append(button('신고서에 넣기', () => applySigned(request), '서명받은 내용(학생·기간·사유)과 서명을 폼에 불러옵니다'));
        }
      } else if (request.rejected) {
        item.classList.add('is-rejected');
        state.textContent = '받은 서명을 쓸 수 없습니다 — 새 링크로 다시 요청해 주세요';
      } else {
        state.textContent = `서명 기다리는 중 · ${daysLeft(request, now)}일 남음`;
        actions.append(button(request.id === openId ? '링크 접기' : '링크 보기', () => {
          openId = request.id === openId ? '' : request.id;
          render();
        }));
      }
      const remove = button('✕', () => removeRequest(request));
      remove.className = 'sign-request__remove';
      remove.setAttribute('aria-label', `${requestTitle(request.report)} 요청 지우기`);
      actions.append(remove);
      item.append(title, state, actions);
      return item;
    }));
  }

  // -------------------------------------------------------------------------
  // 요청 만들기 · 보내기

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
    const payload = encodeReport(pickShared(values));
    let request = requests.find((item) => !item.signature && !item.rejected && item.payload === payload);
    const isNew = !request;
    if (!request) {
      const report = decodeReport(payload);
      if (!report) throw new Error('신고서 내용을 링크에 담지 못했습니다');
      const secret = newSecret();
      request = { id: await signatureId(secret), secret, payload, report, createdAt: Date.now(), signature: null, rejected: false };
      requests.unshift(request);
      save();
    }
    openId = request.id;
    render();
    const copied = await copyText(`${messageOf(request)}\n${linkOf(request)}`);
    linkInput.focus();
    linkInput.select();
    host.status(`${isNew ? '서명 요청 링크를 만들었습니다' : '보낸 링크입니다'}${copied ? ' — 안내 문구와 함께 복사했으니 메신저·문자에 붙여 넣어 보내 주세요.' : '. 복사해서 학부모님께 보내 주세요.'}`);
    scheduleCheck();
  }

  function openRequest(): SignRequest | undefined {
    return requests.find((request) => request.id === openId);
  }

  async function copyOpen(withMessage: boolean): Promise<void> {
    const request = openRequest();
    if (!request) return;
    const link = linkOf(request);
    const copied = await copyText(withMessage ? `${messageOf(request)}\n${link}` : link);
    if (!copied) {
      linkInput.focus();
      linkInput.select();
    }
    host.status(copied ? (withMessage ? '안내 문구와 링크를 복사했습니다.' : '링크를 복사했습니다.') : '복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.', !copied);
  }

  async function shareOpen(): Promise<void> {
    const request = openRequest();
    if (!request) return;
    try {
      await navigator.share({ title: '결석신고서 확인·서명', text: messageOf(request), url: linkOf(request) });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') host.status('공유하지 못했습니다. 링크를 복사해 보내 주세요.', true);
    }
  }

  function removeRequest(request: SignRequest): void {
    const title = requestTitle(request.report);
    const question = request.signature
      ? `${title} — 받은 서명을 이 브라우저에서 지울까요?\n신고서에 넣어 둔 이 서명도 함께 빠집니다.`
      : (request.rejected ? `${title} 요청을 지울까요?` : `${title} 요청을 지울까요?\n지우면 학부모님이 이 링크로 서명해도 받아 볼 수 없습니다.`);
    if (!window.confirm(question)) return;
    requests = requests.filter((item) => item !== request);
    if (openId === request.id) openId = '';
    save();
    host.changed();
  }

  // -------------------------------------------------------------------------
  // 받은 서명 쓰기

  /** 받은 서명을 맞는 신고서(지금 폼 또는 모아 둔 것)에 넣는다. 넣은 곳을 알려 준다. */
  function placeSigned(request: SignRequest): 'form' | 'queue' | '' {
    const signature = request.signature;
    if (!signature) return '';
    const values = host.values();
    if (hasStudent(values) && sameContent(pickShared(values), request.report)) {
      host.setSign(signature.png, signature.name);
      return 'form';
    }
    const queued = host.queue().find((item) => sameContent(pickShared(item), request.report));
    if (queued) {
      queued.guardianSign = signature.png;
      queued.guardianName = signature.name;
      return 'queue';
    }
    return '';
  }

  /** 목록의 「신고서에 넣기」 — 맞는 신고서가 없으면 서명받은 내용을 폼에 불러온다. */
  function applySigned(request: SignRequest): void {
    if (!request.signature) return;
    if (!placeSigned(request)) {
      const values = host.values();
      if (hasStudent(values) && !window.confirm(`지금 적고 있는 신고서의 학생·기간·사유가 서명받은 내용(${requestTitle(request.report)})으로 바뀝니다. 계속할까요?`)) return;
      host.loadSigned(request.report, request.signature);
      host.status(`${requestTitle(request.report)} — 서명받은 내용과 서명을 불러왔습니다.`);
      return;
    }
    host.changed();
    host.status(`${requestTitle(request.report)} — 서명을 신고서에 넣었습니다.`);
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
    const pending = requests.filter((request) => !request.signature && !request.rejected);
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
      const placed = signed.map((request) => placeSigned(request));
      if (signed.some((request) => request.id === openId)) openId = '';
      host.changed();
      if (signed.length > 0) {
        const where = placed[0] === 'form' ? ' 신고서에 넣었습니다.' : (placed[0] === 'queue' ? ' 모아 둔 신고서에 넣었습니다.' : ' 아래 목록에서 「신고서에 넣기」를 누르세요.');
        host.status(signed.length === 1
          ? `${requestTitle(signed[0].report)} — 보호자 서명을 받았습니다.${where}`
          : `보호자 서명 ${signed.length}건을 받았습니다.`);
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

  createButton.addEventListener('click', () => {
    createRequest().catch((err) => {
      console.error('[absence-form] 서명 요청 만들기 실패:', err);
      host.status(`서명 요청 링크를 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, true);
    });
  });
  el('btn-sign-copy').addEventListener('click', () => void copyOpen(false));
  el('btn-sign-copy-message').addEventListener('click', () => void copyOpen(true));
  shareButton.addEventListener('click', () => void shareOpen());
  linkInput.addEventListener('focus', () => linkInput.select());
  checkButton.addEventListener('click', () => void check(true));
  el('btn-sign-remove').addEventListener('click', () => {
    host.setSign('');
    host.changed();
    host.status('신고서에서 서명을 뺐습니다. 받은 서명은 아래 목록에 남아 있습니다.');
  });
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
      // 서명은 서명받은 그 내용에만 쓴다.
      const values = host.values();
      if (values.guardianSign) {
        const source = sourceOf(values.guardianSign);
        if (!source || !sameContent(pickShared(values), source.report)) {
          host.setSign('');
          if (source && source.report.studentName === values.studentName && source.report.number === values.number) {
            host.status('신고 내용이 서명받을 때와 달라져 서명을 뺐습니다. 되돌리려면 아래 목록에서 「신고서에 넣기」를 누르세요.', true);
          }
        }
      }
      for (const queued of host.queue()) {
        if (!queued.guardianSign) continue;
        const source = sourceOf(queued.guardianSign);
        if (!source || !sameContent(pickShared(queued), source.report)) queued.guardianSign = '';
      }
      render();
    },
    clearAll() {
      requests = [];
      openId = '';
      save();
      render();
    },
  };
}
