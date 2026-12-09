/**
 * 학부모용 화면(?mode=parent)의 「보호자 서명」과 「선생님께 보내기」.
 *
 * 학부모가 직접 신고서를 적는 화면에서, 서명 칸에 쓴 서명을 신고서의 (인) 자리에 넣고, 선생님께 보낼 링크를 만든다.
 * 신고서 내용은 링크의 # 뒤에만 담고, 서버에는 암호화한 서명만 30일 둔다 — 교사가 서명을 요청해 받을 때와
 * 같은 보관소, 같은 규칙이다 (sign-link.ts). 링크를 만들기 전에는 아무것도 서버로 가지 않는다.
 */
import type { AbsenceValues } from './absence-fill.ts';
import { encodeReport, parseSignLink, pickShared, prepareReport, type ShareOptions } from './sign-link.ts';
import { requestTitle } from './sign-requests.ts';
import { RETENTION_DAYS, saveSignature, signingConfigured } from './sign-server.ts';
import { copyText, isLocalOnly } from './sign-panel.ts';
import { createSignaturePad } from './signature-pad.ts';

export interface ParentPanelHost {
  /** 지금 폼의 값 */
  values(): AbsenceValues;
  /** 지금 양식에서 보호자가 적는 칸 (학교마다 다르다) */
  shareOptions(): ShareOptions;
  /** 지금 고른 학교 — 선생님이 링크를 열 때 같은 양식으로 열리게 링크에 적는다 */
  schoolId(): string;
  /** 폼의 서명 그림을 바꾼다 ('' 이면 뺀다). 다시 그리지는 않는다. */
  setSign(png: string): void;
  /** 값이 바뀌었으니 저장하고 미리보기를 다시 그린다 */
  changed(): void;
  /** 폼의 그 칸으로 간다 (빠뜨린 칸을 알릴 때) */
  focus(name: string): void;
  status(message: string, isError?: boolean): void;
}

export interface ParentPanel {
  /** 폼이 바뀔 때마다 부른다 — 넣은 서명과 만든 링크를 지금 내용에 맞춰 다시 보여 준다. */
  sync(): void;
  /** 이 브라우저에 둔 링크를 지우고 서명 칸을 비운다 */
  clearAll(): void;
}

const SENT_KEY = 'absence-report-form:parent:sent:v1';
/** 서명을 다 쓴 뒤 신고서에 넣기까지 기다리는 시간 — 획과 획 사이에 넣었다 뺐다 하지 않게 */
const APPLY_DELAY_MS = 600;

/** 만들어 둔 링크 — 내용·서명이 그대로면 다시 만들지 않고 이것을 보여 준다 (서명을 또 올리지 않는다). */
interface SentLink { link: string; key: string }

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 이 화면이 있는 자리의 주소 (? 와 # 없이) — 선생님이 여는 교사용 화면도 같은 자리에 있다. */
function appUrl(): string {
  const url = new URL('.', window.location.href);
  url.search = '';
  url.hash = '';
  return url.href;
}

export function setupParentPanel(host: ParentPanelHost): ParentPanel {
  const currentEl = el('parent-sign-current');
  const thumbEl = el<HTMLImageElement>('parent-sign-thumb');
  const hintEl = el('parent-pad-hint');
  const sendFieldset = el('parent-send-fieldset');
  const sendButton = el<HTMLButtonElement>('btn-parent-send');
  const boxEl = el('parent-send-box');
  const linkInput = el<HTMLInputElement>('parent-send-link');
  const shareButton = el<HTMLButtonElement>('btn-parent-send-share');
  const canSend = signingConfigured();

  if (window.matchMedia('(pointer: fine)').matches) hintEl.textContent = '여기에 마우스로 서명해 주세요';

  // -------------------------------------------------------------------------
  // 서명 칸

  let applyTimer = 0;
  const pad = createSignaturePad(el<HTMLCanvasElement>('parent-pad'), () => {
    hintEl.hidden = !pad.isEmpty();
    // 획을 뗄 때마다 불린다 — 잠깐 기다렸다가 신고서에 넣는다.
    window.clearTimeout(applyTimer);
    if (!pad.isEmpty()) applyTimer = window.setTimeout(applySign, APPLY_DELAY_MS);
  });

  function applySign(): void {
    const png = pad.toPng();
    if (!png || png === host.values().guardianSign) return;
    host.setSign(png);
    host.changed();
    host.status('서명을 신고서의 (인) 자리에 넣었습니다. 미리보기에서 확인해 보세요.');
  }

  function removeSign(): void {
    window.clearTimeout(applyTimer);
    pad.clear();
    if (!host.values().guardianSign) return;
    host.setSign('');
    host.changed();
    host.status('서명을 뺐습니다.');
  }
  el('btn-parent-pad-clear').addEventListener('click', removeSign);
  el('btn-parent-sign-remove').addEventListener('click', removeSign);

  // -------------------------------------------------------------------------
  // 선생님께 보내기

  let sent: SentLink | null = null;
  try {
    const raw = JSON.parse(localStorage.getItem(SENT_KEY) ?? 'null') as Partial<SentLink> | null;
    if (raw && typeof raw.link === 'string' && typeof raw.key === 'string' && parseSignLink(new URL(raw.link).hash)) sent = { link: raw.link, key: raw.key };
  } catch {
    sent = null;
  }
  const saveSent = (): void => {
    try {
      if (sent) localStorage.setItem(SENT_KEY, JSON.stringify(sent));
      else localStorage.removeItem(SENT_KEY);
    } catch { /* 저장소를 못 써도 이번 방문은 그대로 쓴다 */ }
  };

  const reportOf = (values: AbsenceValues) => pickShared(values, host.shareOptions());
  /** 이 내용·이 서명·이 학교로 만든 링크인지 가리는 글자 */
  const keyOf = (values: AbsenceValues): string =>
    [host.schoolId(), encodeReport(reportOf(values)), values.guardianSign.length, values.guardianSign.slice(-48)].join('.');

  const messageOf = (values: AbsenceValues): string => {
    const report = reportOf(values);
    const school = report.schoolName ? `[${report.schoolName}] ` : '';
    const room = [report.grade && `${report.grade}학년`, report.classNo && `${report.classNo}반`].filter(Boolean).join(' ');
    return `${school}${room ? `${room} ` : ''}${requestTitle(report)} 결석신고서를 보냅니다.\n`
      + `아래 링크를 열면 내용과 보호자 서명이 들어간 신고서가 열립니다. (서명 보관 ${RETENTION_DAYS}일)`;
  };

  async function copy(withMessage: boolean): Promise<void> {
    if (!sent) return;
    const copied = await copyText(withMessage ? `${messageOf(host.values())}\n${sent.link}` : sent.link);
    if (!copied) {
      linkInput.focus();
      linkInput.select();
    }
    host.status(copied
      ? (withMessage ? '안내 문구와 링크를 복사했습니다. 문자·메신저에 붙여 선생님께 보내 주세요.' : '링크를 복사했습니다.')
      : '복사하지 못했습니다. 링크를 직접 선택해 복사해 주세요.', !copied);
  }

  async function share(): Promise<void> {
    if (!sent) return;
    try {
      await navigator.share({ title: '결석신고서', text: messageOf(host.values()), url: sent.link });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') host.status('공유하지 못했습니다. 링크를 복사해 보내 주세요.', true);
    }
  }

  async function send(): Promise<void> {
    // 쓰던 서명이 아직 신고서에 들어가지 않았으면 먼저 넣는다.
    window.clearTimeout(applyTimer);
    if (!pad.isEmpty()) applySign();
    const values = host.values();
    if (!values.studentName.trim()) {
      host.status('학생 성명을 적어 주세요.', true);
      host.focus('studentName');
      return;
    }
    if (!values.guardianName.trim()) {
      host.status('보호자 성명을 적어 주세요.', true);
      host.focus('guardianName');
      return;
    }
    if (!values.guardianSign) {
      host.status('「보호자 서명」 칸에 서명해 주세요. 서명이 들어간 신고서를 보냅니다.', true);
      el('parent-sign-fieldset').scrollIntoView({ block: 'center' });
      return;
    }
    const key = keyOf(values);
    if (sent?.key !== key) {
      sendButton.disabled = true;
      const label = sendButton.textContent;
      sendButton.textContent = '링크를 만드는 중입니다…';
      try {
        const prepared = await prepareReport(appUrl(), host.schoolId(), reportOf(values), { name: values.guardianName, png: values.guardianSign });
        if (!parseSignLink(new URL(prepared.link).hash)) throw new Error('신고서 내용을 링크에 담지 못했습니다');
        await saveSignature(prepared.id, prepared.sealed);
        sent = { link: prepared.link, key };
        saveSent();
      } catch (err) {
        console.error('[absence-form] 보낼 링크 만들기 실패:', err);
        const offline = !navigator.onLine || err instanceof TypeError;
        host.status(offline
          ? '인터넷에 연결되지 않아 링크를 만들지 못했습니다. 연결을 확인하고 다시 눌러 주세요.'
          : `링크를 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, true);
        return;
      } finally {
        sendButton.disabled = false;
        sendButton.textContent = label;
      }
    }
    render();
    boxEl.scrollIntoView({ block: 'nearest' });
    await copy(true);
  }

  sendButton.addEventListener('click', () => void send());
  el('btn-parent-send-copy').addEventListener('click', () => void copy(true));
  el('btn-parent-send-copy-link').addEventListener('click', () => void copy(false));
  shareButton.addEventListener('click', () => void share());
  shareButton.hidden = typeof navigator.share !== 'function';
  el('parent-send-local').hidden = !isLocalOnly();
  linkInput.addEventListener('focus', () => linkInput.select());

  function render(): void {
    const values = host.values();
    const png = values.guardianSign;
    currentEl.hidden = !png;
    if (png && thumbEl.dataset.png !== png.slice(-48)) {
      thumbEl.src = `data:image/png;base64,${png}`;
      thumbEl.dataset.png = png.slice(-48);
    }
    sendFieldset.hidden = !canSend;
    // 만든 링크는 그때의 내용·서명 그대로일 때만 보여 준다 — 고친 뒤에는 새로 만들어야 한다.
    const current = Boolean(sent) && sent!.key === keyOf(values);
    boxEl.hidden = !current;
    sendButton.hidden = current;
    if (current) linkInput.value = sent!.link;
  }

  return {
    sync: render,
    clearAll() {
      window.clearTimeout(applyTimer);
      pad.clear();
      sent = null;
      saveSent();
      render();
    },
  };
}
