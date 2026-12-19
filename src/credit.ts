// 「문의」 단추 — 만든 사람과 라이선스를 늘 띄워 두지 않고, 마우스를 올리거나 누르면 작은 카드로 보여 준다.
// 교사용·학부모용 화면(index.html)과 소개 화면(about.html)이 같이 쓴다.
//
// - 마우스: 올리면 뜨고, 내리면 잠깐 뒤 닫힌다(단추에서 카드로 옮겨 가는 사이에 닫히지 않게).
// - 누르기(손가락·키보드 포함): 눌러 두면 열린 채로 있고, 다시 누르거나 바깥을 누르거나 Esc 로 닫는다.
// - 카드는 position: fixed 로 단추 바로 위(자리가 없으면 아래)에 띄운다 — 바닥글이 overflow: hidden 이어도 잘리지 않게.
import './credit.css';

const GAP = 8;
const CLOSE_DELAY = 200;

export function setupCredit(root: ParentNode = document): void {
  for (const box of root.querySelectorAll<HTMLElement>('.credit')) wireCredit(box);
}

function wireCredit(box: HTMLElement): void {
  const button = box.querySelector<HTMLButtonElement>('.credit__btn');
  const card = box.querySelector<HTMLElement>('.credit__card');
  if (!button || !card) return;

  let pinned = false;
  let closeTimer = 0;

  const place = (): void => {
    const at = button.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const left = Math.max(GAP, Math.min(at.left, window.innerWidth - width - GAP));
    const above = at.top - height - GAP;
    const top = above >= GAP ? above : Math.max(GAP, Math.min(at.bottom + GAP, window.innerHeight - height - GAP));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  };

  const open = (pin: boolean): void => {
    window.clearTimeout(closeTimer);
    if (pin) pinned = true;
    if (!card.hidden) return;
    card.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    place();
  };

  const close = (): void => {
    window.clearTimeout(closeTimer);
    pinned = false;
    if (card.hidden) return;
    card.hidden = true;
    button.setAttribute('aria-expanded', 'false');
  };

  const closeSoon = (): void => {
    if (pinned) return;
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(close, CLOSE_DELAY);
  };

  // 손가락으로 누를 때도 pointerenter 가 먼저 오므로, 올려 보기는 마우스일 때만.
  box.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') open(false); });
  box.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') closeSoon(); });
  button.addEventListener('click', () => {
    if (!card.hidden && pinned) close();
    else open(true);
  });
  box.addEventListener('focusout', (event) => {
    if (!box.contains(event.relatedTarget as Node | null)) close();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!card.hidden && !box.contains(event.target as Node)) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || card.hidden) return;
    const hadFocus = box.contains(document.activeElement);
    close();
    if (hadFocus) button.focus();
  });
  window.addEventListener('resize', () => { if (!card.hidden) place(); });
  window.addEventListener('scroll', () => { if (!card.hidden) place(); }, { passive: true, capture: true });
}
