/**
 * 서명 전용 화면 — 「서명하기」를 눌렀을 때만 열리는 서명판.
 *
 * 서명 칸을 글 사이에 그대로 두면, 화면을 밀던 손가락이 그 위에 닿아 뜻하지 않은 줄이 그어진다.
 * 그래서 서명은 따로 연 화면에서만 받고, 「서명 완료」를 눌러야 받아들인다. 휴대전화에서는 화면 전체를,
 * 태블릿·컴퓨터에서는 가운데 창을 쓴다. 획을 긋는 일은 signature-pad.ts 가 한다.
 * 모양은 sign-screen.css (이 화면을 쓰는 쪽의 html 이 같이 싣는다).
 */
import { createSignaturePad } from './signature-pad.ts';

export interface SignScreen {
  /** 빈 서명판을 연다. 「서명 완료」를 누르면 서명 그림(PNG, base64)을 돌려주고 닫는다. 취소하면 아무것도 하지 않는다. */
  open(title: string, onDone: (png: string) => void): void;
}

/** 짧은 쪽이 이보다 좁으면 휴대전화로 보고 화면 전체를 쓴다 */
const PHONE_SHORT_SIDE = 600;
/** 열려 있는 동안 크기를 다시 맞추는 간격 — 브라우저 막대가 늦게 나오거나 크기 바뀜 알림이 빠지는 때가 있다 (아이폰 사파리 가로 화면) */
const REFIT_MS = 400;

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className: string, text: string): HTMLButtonElement {
  const node = make('button', `sign-screen__btn ${className}`.trim(), text);
  node.type = 'button';
  return node;
}

/**
 * 단추를 누르면 할 일을 건다. 손가락으로는 뗄 때(touchend) 바로 한다 — 브라우저가 만들어 주는 click 은
 * 누른 손가락이 조금 미끄러지거나 다른 손가락이 화면에 닿아 있으면 오지 않아, 눌러도 안 닫히는 것처럼 보인다.
 * 그때 뒤따르는 click 은 막는다 (안 그러면 닫힌 화면 아래의 단추가 눌린다). 마우스·자판은 click 으로 받는다.
 */
function onPress(target: HTMLButtonElement, run: () => void): void {
  target.addEventListener('click', run);
  target.addEventListener('touchend', (event) => {
    if (event.cancelable) event.preventDefault();
    const touch = event.changedTouches[0];
    if (!touch || target.disabled) return;
    const box = target.getBoundingClientRect();
    const slack = 10;
    if (touch.clientX < box.left - slack || touch.clientX > box.right + slack || touch.clientY < box.top - slack || touch.clientY > box.bottom + slack) return;
    run();
  }, { passive: false });
}

let shared: SignScreen | null = null;

/** 서명 화면은 한 쪽에 하나만 둔다 — 처음 부를 때 만든다. */
export function signScreen(): SignScreen {
  shared ??= createSignScreen();
  return shared;
}

function createSignScreen(): SignScreen {
  const fine = window.matchMedia('(pointer: fine)').matches;
  const canvas = make('canvas', 'sign-screen__canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '서명 쓰는 칸');
  const hint = make('div', 'sign-screen__hint');
  hint.setAttribute('aria-hidden', 'true');
  hint.append(make('b', '', '여기에 서명해 주세요'), make('span', '', fine ? '마우스를 누른 채 움직여 쓰시면 됩니다' : '손가락으로 크게 쓰시면 됩니다'));
  const titleEl = make('b', 'sign-screen__title');
  const cancelBtn = button('', '취소');
  const undoBtn = button('', '한 획 지우기');
  const clearBtn = button('', '모두 지우기');
  const okBtn = button('sign-screen__btn--ok', '서명 완료');

  const top = make('div', 'sign-screen__top');
  top.append(titleEl, make('span', 'sign-screen__turn', '휴대전화를 가로로 돌리면 더 넓게 쓸 수 있습니다'));
  const area = make('div', 'sign-screen__pad');
  area.append(canvas, hint);
  const bar = make('div', 'sign-screen__bar');
  bar.append(cancelBtn, make('span', 'sign-screen__gap'), undoBtn, clearBtn, okBtn);
  const stage = make('div', 'sign-screen__stage');
  stage.append(top, area, bar);
  const overlay = make('div', 'sign-screen');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', '서명');
  overlay.tabIndex = -1;
  overlay.hidden = true;
  overlay.append(stage);
  document.body.append(overlay);

  const pad = createSignaturePad(canvas, () => sync());
  let onDone: ((png: string) => void) | null = null;
  let opener: HTMLElement | null = null;
  let timer = 0;

  function sync(): void {
    const empty = pad.isEmpty();
    hint.hidden = !empty;
    okBtn.disabled = empty;
    // 톡 찍힌 점 하나도 지울 수 있게, 지우기 단추는 늘 누를 수 있게 둔다.
  }

  /** 보이는 영역에 맞춘다 — 자판이나 브라우저 막대에 가리지 않게 눈에 보이는 부분만 쓴다. */
  const fit = (): void => {
    if (overlay.hidden) return;
    const view = window.visualViewport;
    const width = Math.round(view ? view.width : window.innerWidth);
    const height = Math.round(view ? view.height : window.innerHeight);
    if (!width || !height) return;
    overlay.style.left = `${Math.round(view ? view.offsetLeft : 0)}px`;
    overlay.style.top = `${Math.round(view ? view.offsetTop : 0)}px`;
    overlay.style.width = `${width}px`;
    overlay.style.height = `${height}px`;
    const phone = Math.min(width, height) < PHONE_SHORT_SIDE;
    overlay.classList.toggle('is-box', !phone);
    overlay.classList.toggle('is-tall', phone && height > width);
    overlay.classList.toggle('is-wide', phone && height <= width);
  };

  const close = (): void => {
    if (overlay.hidden) return;
    window.clearInterval(timer);
    overlay.hidden = true;
    document.documentElement.classList.remove('sign-screen-open');
    onDone = null;
    // 글 칸으로는 돌아가지 않는다 — 자판이 다시 올라온다.
    if (opener instanceof HTMLButtonElement && !opener.hidden) opener.focus({ preventScroll: true });
    opener = null;
  };

  const open = (title: string, done: (png: string) => void): void => {
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    opener?.blur(); // 자판을 내린다
    onDone = done;
    titleEl.textContent = title;
    pad.clear();
    overlay.hidden = false;
    document.documentElement.classList.add('sign-screen-open');
    // 뒤로 가기(휴대전화의 뒤로 단추·화면 가장자리 쓸기)가 이 쪽을 떠나지 않고 서명판만 닫게 한다.
    try {
      if (!(window.history.state as { signScreen?: boolean } | null)?.signScreen) {
        window.history.pushState({ ...(window.history.state as object | null), signScreen: true }, '');
      }
    } catch {
      // 기록을 쓸 수 없는 환경 — 뒤로 가기만 못 쓴다
    }
    fit();
    sync();
    overlay.focus({ preventScroll: true });
    window.clearInterval(timer);
    timer = window.setInterval(fit, REFIT_MS);
  };

  onPress(cancelBtn, close);
  onPress(undoBtn, () => pad.undo());
  onPress(clearBtn, () => pad.clear());
  onPress(okBtn, () => {
    if (overlay.hidden) return;
    const png = pad.toPng();
    if (!png) return;
    const done = onDone;
    close();
    // 화면이 닫힌 것이 먼저 보이게 한 장면 쉬었다가 넘긴다 — 받는 쪽이 미리보기를 다시 그리느라 바쁘면 닫힘이 늦어 보인다.
    if (done) window.requestAnimationFrame(() => window.setTimeout(() => done(png), 0));
  });

  // 서명 화면에서는 화면 밀기·당겨서 새로 고침·확대·길게 눌러 고르기를 모두 막는다.
  overlay.addEventListener('touchmove', (event) => event.preventDefault(), { passive: false });
  for (const type of ['gesturestart', 'contextmenu', 'selectstart', 'dragstart']) overlay.addEventListener(type, (event) => event.preventDefault());

  window.addEventListener('popstate', close);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !overlay.hidden) close();
  });
  window.addEventListener('resize', fit);
  window.addEventListener('orientationchange', () => window.setTimeout(fit, 250));
  for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, fit);

  return { open };
}
