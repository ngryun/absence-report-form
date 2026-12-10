/**
 * 학부모용 화면(?mode=parent)의 「보호자 서명」과 「선생님께 보내기」.
 *
 * 서명은 서명 전용 화면(sign-screen.ts)에서 받아 신고서의 (인) 자리에 넣는다.
 * 선생님께는 신고서를 파일(HWPX·PDF)로 만들어 문자·메신저로 보낸다 — 서명도 파일 안에 들어가므로
 * 이 화면은 서버로 아무것도 보내지 않는다.
 *
 * (예전에는 내용과 서명을 담은 링크를 만들어 보냈고, 그때는 암호화한 서명을 서버에 30일 두었다.
 *  이미 보낸 링크는 교사 화면에서 아직 열린다 — main.ts 의 openIncomingReport.)
 */
import type { AbsenceValues } from './absence-fill.ts';
import type { PdfSaveResult } from './print-pdf.ts';
import { signScreen } from './sign-screen.ts';

export type ReportFileKind = 'hwpx' | 'pdf';

export interface ParentPanelHost {
  /** 지금 폼의 값 */
  values(): AbsenceValues;
  /** 폼의 서명 그림을 바꾼다 ('' 이면 뺀다). 다시 그리지는 않는다. */
  setSign(png: string): void;
  /**
   * 신고서를 파일로 만든다 — 휴대전화는 공유 창, 컴퓨터는 내려받기.
   * 만들 수 없으면(한글 엔진을 아직 받는 중 …) 그 까닭을 알리고 null.
   */
  saveFile(kind: ReportFileKind): Promise<{ result: PdfSaveResult; fileName: string } | null>;
  /** 값이 바뀌었으니 저장하고 미리보기를 다시 그린다 */
  changed(): void;
  /** 폼의 그 칸으로 간다 (빠뜨린 칸을 알릴 때) */
  focus(name: string): void;
  status(message: string, isError?: boolean): void;
}

export interface ParentPanel {
  /** 폼이 바뀔 때마다 부른다 — 넣은 서명을 지금 내용에 맞춰 다시 보여 준다. */
  sync(): void;
  /** 「모두 지우기」 뒤에 부른다 */
  clearAll(): void;
}

/** 예전에 만든 링크를 두던 자리 — 링크로 보내지 않게 되었으니 남은 것을 지운다 (링크 안에 신고서 내용이 있다). */
const OLD_SENT_KEY = 'absence-report-form:parent:sent:v1';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** 파일을 넘긴 뒤 학부모께 드리는 안내 */
function sentMessage(result: PdfSaveResult, fileName: string): string {
  switch (result) {
    case 'shared': return `${fileName} 을(를) 공유했습니다. 담임 선생님께 잘 보내졌는지 확인해 주세요.`;
    case 'opened': return `${fileName} 을(를) 새 탭에서 열었습니다. 저장한 뒤 문자·메신저에 첨부해 담임 선생님께 보내 주세요.`;
    case 'cancelled': return '보내기를 취소했습니다.';
    default: return `${fileName} 을(를) 저장했습니다(「다운로드」 폴더). 문자·메신저에서 이 파일을 첨부해 담임 선생님께 보내 주세요.`;
  }
}

export function setupParentPanel(host: ParentPanelHost): ParentPanel {
  const openButton = el<HTMLButtonElement>('btn-parent-sign-open');
  const footEl = el('parent-sign-foot');
  const thumbEl = el<HTMLImageElement>('parent-sign-thumb');
  const sendButtons: Record<ReportFileKind, HTMLButtonElement> = {
    hwpx: el<HTMLButtonElement>('btn-parent-send-hwpx'),
    pdf: el<HTMLButtonElement>('btn-parent-send-pdf'),
  };

  try { localStorage.removeItem(OLD_SENT_KEY); } catch { /* 저장소를 못 써도 상관없다 */ }

  if (window.matchMedia('(pointer: fine)').matches) el('parent-sign-open-hint').textContent = '누르면 서명 창이 열립니다';

  // -------------------------------------------------------------------------
  // 서명 칸 — 서명은 따로 여는 화면에서만 받는다 (sign-screen.ts). 「서명 완료」를 눌러야 신고서에 들어간다.

  function openPad(): void {
    const name = host.values().guardianName.trim();
    signScreen().open(name ? `${name} 님 서명` : '보호자 서명', (png) => {
      if (png === host.values().guardianSign) return;
      host.setSign(png);
      host.changed();
      host.status('서명을 신고서의 (인) 자리에 넣었습니다. 미리보기에서 확인해 보세요.');
    });
  }
  openButton.addEventListener('click', openPad);
  el('btn-parent-sign-again').addEventListener('click', openPad);

  function removeSign(): void {
    if (!host.values().guardianSign) return;
    host.setSign('');
    host.changed();
    host.status('서명을 뺐습니다.');
  }
  el('btn-parent-pad-clear').addEventListener('click', removeSign);

  // -------------------------------------------------------------------------
  // 선생님께 보내기 — 파일로

  async function send(kind: ReportFileKind): Promise<void> {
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
      host.status('「보호자 서명」의 「서명하기」를 눌러 서명해 주세요. 종이에 직접 서명하실 거면 「PDF / 인쇄」로 인쇄해 내 주세요.', true);
      el('parent-sign-fieldset').scrollIntoView({ block: 'center' });
      return;
    }
    const button = sendButtons[kind];
    const label = button.textContent;
    for (const each of Object.values(sendButtons)) each.disabled = true;
    button.textContent = '파일을 만드는 중…';
    try {
      const saved = await host.saveFile(kind);
      if (saved) host.status(sentMessage(saved.result, saved.fileName), saved.result === 'cancelled');
    } catch (err) {
      console.error('[absence-form] 보낼 파일 만들기 실패:', err);
      host.status(`파일을 만들지 못했습니다: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      for (const each of Object.values(sendButtons)) each.disabled = false;
      button.textContent = label;
    }
  }
  sendButtons.hwpx.addEventListener('click', () => void send('hwpx'));
  sendButtons.pdf.addEventListener('click', () => void send('pdf'));

  function render(): void {
    const png = host.values().guardianSign;
    openButton.hidden = Boolean(png);
    footEl.hidden = !png;
    if (png && thumbEl.dataset.png !== png.slice(-48)) {
      thumbEl.src = `data:image/png;base64,${png}`;
      thumbEl.dataset.png = png.slice(-48);
    }
  }

  return { sync: render, clearAll: render };
}
