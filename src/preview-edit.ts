/**
 * 미리보기에서 바로 고치기 — 양식의 칸 위에 투명한 단추를 얹어, 누르면 표시를 바꾸거나 작은 입력 창을 연다.
 *
 * 값은 언제나 왼쪽 폼에 있다. 입력 창의 칸은 폼의 칸을 비춘 것이고, 고친 값은 폼의 칸에 되돌려
 * 폼이 하던 대로(일수 다시 세기 · 명단에서 이름 찾기 · 저장 · 다시 그리기) 처리하게 한다.
 *
 * 단추는 미리보기를 다시 그려도 지워지지 않게 쪽 그림(#scroll-content) 밖, 같은 스크롤 상자에 둔다.
 */
import type { CanvasView } from '@/view/canvas-view';
import type { SpotRegion } from './preview-spots.ts';

export interface SpotInfo {
  /** 도움말과 화면 읽기 프로그램에 쓰는 이름 */
  label: string;
  /** input: 누르면 입력 창이 열린다 · choice: 누르면 표시가 바뀐다 */
  kind: 'input' | 'choice';
  /** input 이 아직 비어 있다 */
  empty?: boolean;
  /** choice 가 지금 골라져 있다 */
  on?: boolean;
}

export interface EditField {
  /** 폼의 입력 칸 — 입력 창은 이 칸의 값을 비추고, 고치면 이 칸에 되돌린다 */
  source: HTMLInputElement;
  label: string;
  /** 칸 뒤에 붙이는 말 (일간 · 시) */
  unit?: string;
  size?: 'short' | 'wide';
  /** 날짜 칸: 하루 전(−1)·하루 뒤(+1) 단추가 할 일 */
  step?: (days: number) => void;
}

export interface EditChoice {
  label: string;
  title?: string;
  active?: boolean;
  pick: () => void;
  /** 고른 뒤 입력 창을 닫는다 */
  closes?: boolean;
}

export interface EditSpec {
  title: string;
  fields: EditField[];
  /** 처음 커서를 둘 칸 (폼 칸의 name) */
  focus?: string;
  /** 칸 아래에 보여 줄 한 줄 (바뀔 때마다 다시 읽는다) */
  note?: () => string;
  /** 눌러서 고르는 값들 (바뀔 때마다 다시 읽는다) */
  choices?: () => EditChoice[];
}

export interface PreviewEditHost {
  /** 그 자리가 무엇인지. 누를 수 없는 자리면 null. */
  describe(key: string): SpotInfo | null;
  /** 자리를 눌렀다. 입력 창을 열어야 하면 그 내용을, 바로 처리했으면 null 을 돌려준다. */
  activate(key: string): EditSpec | null;
}

export interface PreviewEdit {
  /** 미리보기를 다시 그린 뒤: 누를 수 있는 자리를 새로 놓는다. */
  setRegions(regions: SpotRegion[], view: CanvasView): void;
  /** 폼이 바뀐 뒤: 자리의 상태와 열린 입력 창을 폼에 맞춘다. */
  refresh(): void;
  close(): void;
  /** 누를 수 있는 칸을 점선으로 늘 보여 줄지 */
  setHints(visible: boolean): void;
}

interface Spot { button: HTMLButtonElement; region: SpotRegion }

interface OpenEdit {
  key: string;
  spec: EditSpec;
  el: HTMLElement;
  mirrors: Array<{ field: EditField; input: HTMLInputElement }>;
  noteEl: HTMLElement;
  choicesEl: HTMLElement;
  choicesLook: string;
}

let nextId = 0;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function setupPreviewEdit(container: HTMLElement, host: PreviewEditHost): PreviewEdit {
  const content = container.querySelector<HTMLElement>('#scroll-content')!;
  const layer = element('div', 'spot-layer has-hints');
  container.appendChild(layer);

  let view: CanvasView | null = null;
  const spots = new Map<string, Spot>();
  let open: OpenEdit | null = null;

  // ---- 자리 단추 ----

  function describe(spot: Spot, key: string): void {
    const info = host.describe(key);
    const { button } = spot;
    button.hidden = !info;
    if (!info) return;
    button.className = `spot spot--${info.kind}`;
    button.classList.toggle('is-empty', info.kind === 'input' && info.empty === true);
    button.classList.toggle('is-on', info.kind === 'choice' && info.on === true);
    button.classList.toggle('is-open', open?.key === key);
    const how = info.kind === 'input' ? '눌러서 고치기' : (info.on ? '눌러서 표시 지우기' : '눌러서 표시하기');
    button.title = `${info.label} — ${how}`;
    button.setAttribute('aria-label', `${info.label} ${how}`);
    if (info.kind === 'choice') button.setAttribute('aria-pressed', String(info.on === true));
    else button.removeAttribute('aria-pressed');
  }

  /** 자리 단추를 쪽 그림 위 제자리에 놓는다. */
  function placeSpots(): void {
    if (!view) return;
    const zoom = view.getViewportManager().getZoom();
    const scroll = view.getVirtualScroll();
    for (const { button, region } of spots.values()) {
      const left = content.offsetLeft + scroll.getPageLeftResolved(region.pageIndex, content.clientWidth);
      const top = content.offsetTop + scroll.getPageOffset(region.pageIndex);
      button.style.left = `${left + region.x * zoom}px`;
      button.style.top = `${top + region.y * zoom}px`;
      button.style.width = `${region.width * zoom}px`;
      button.style.height = `${region.height * zoom}px`;
    }
  }

  function press(key: string): void {
    const spec = host.activate(key);
    if (spec) openEdit(key, spec);
    else close();
  }

  function setRegions(regions: SpotRegion[], canvasView: CanvasView): void {
    view = canvasView;
    const wanted = new Set(regions.map((region) => region.key));
    for (const [key, spot] of spots) {
      if (wanted.has(key)) continue;
      spot.button.remove();
      spots.delete(key);
    }
    for (const region of regions) {
      let spot = spots.get(region.key);
      if (!spot) {
        const button = element('button', 'spot');
        button.type = 'button';
        // 같은 칸이 왼쪽 폼에 있어 자판으로는 폼을 쓴다 — Tab 이 이 단추들을 하나하나 거치지 않게 한다.
        button.tabIndex = -1;
        button.addEventListener('click', () => press(region.key));
        spot = { button, region };
        spots.set(region.key, spot);
        layer.insertBefore(button, open?.el ?? null);
      }
      spot.region = region;
      describe(spot, region.key);
    }
    // 열린 입력 창은 옮기지 않는다 — 값을 넣는 동안 글자가 늘어 자리가 조금씩 움직여도 창은 제자리에 있어야 한다.
    placeSpots();
  }

  // ---- 입력 창 ----

  function syncEdit(): void {
    if (!open) return;
    for (const { field, input } of open.mirrors) {
      if (input.value !== field.source.value) input.value = field.source.value;
    }
    const note = open.spec.note?.() ?? '';
    open.noteEl.textContent = note;
    open.noteEl.hidden = note === '';
    const choices = open.spec.choices?.() ?? [];
    const look = JSON.stringify(choices.map((choice) => [choice.label, choice.active === true]));
    if (look !== open.choicesLook) {
      open.choicesLook = look;
      open.choicesEl.hidden = choices.length === 0;
      open.choicesEl.replaceChildren(...choices.map((choice) => {
        const chip = element('button', `chip${choice.active ? ' is-active' : ''}`, choice.label);
        chip.type = 'button';
        if (choice.title) chip.title = choice.title;
        chip.addEventListener('click', () => {
          choice.pick();
          if (choice.closes) close();
          else syncEdit();
        });
        return chip;
      }));
    }
  }

  /** 입력 창을 누른 자리 바로 아래(자리가 없으면 위)에, 보이는 화면 안에 놓는다. */
  function placeEdit(): void {
    if (!open) return;
    const anchor = spots.get(open.key)?.button;
    if (!anchor || anchor.hidden) return;
    const { el } = open;
    const gap = 6;
    const edge = 8;
    const viewLeft = container.scrollLeft;
    const viewTop = container.scrollTop;
    const maxLeft = viewLeft + container.clientWidth - el.offsetWidth - edge;
    const left = Math.max(viewLeft + edge, Math.min(anchor.offsetLeft, maxLeft));
    let top = anchor.offsetTop + anchor.offsetHeight + gap;
    const above = anchor.offsetTop - el.offsetHeight - gap;
    if (top + el.offsetHeight > viewTop + container.clientHeight - edge && above >= viewTop + edge) top = above;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
  }

  function openEdit(key: string, spec: EditSpec): void {
    close();
    const el = element('div', 'spot-pop');
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', spec.title);

    const head = element('div', 'spot-pop__head');
    const done = element('button', 'spot-pop__done', '완료');
    done.type = 'button';
    done.addEventListener('click', close);
    head.append(element('span', 'spot-pop__title', spec.title), done);

    const fieldsEl = element('div', 'spot-pop__fields');
    const mirrors: OpenEdit['mirrors'] = [];
    for (const field of spec.fields) {
      const { source } = field;
      const id = `spot-edit-${nextId += 1}`;
      const row = element('div', `spot-pop__field${field.size ? ` is-${field.size}` : ''}${source.type === 'date' ? ' is-date' : ''}`);
      const caption = element('label', 'spot-pop__label', field.label);
      caption.htmlFor = id;
      const control = element('span', 'spot-pop__control');
      const input = document.createElement('input');
      input.id = id;
      input.type = source.type === 'date' ? 'date' : 'text';
      input.value = source.value;
      input.autocomplete = 'off';
      for (const name of ['inputmode', 'maxlength', 'placeholder', 'list']) {
        const value = source.getAttribute(name);
        if (value !== null) input.setAttribute(name, value);
      }
      input.addEventListener('input', () => {
        source.value = input.value;
        // 폼이 하던 일(명단 찾기 · 일수 세기 · 저장 · 다시 그리기)을 그대로 하게 한다.
        source.dispatchEvent(new Event('input', { bubbles: true }));
        syncEdit();
      });
      const stepButton = (days: number, text: string, hint: string): HTMLButtonElement => {
        const button = element('button', 'date-step__button', text);
        button.type = 'button';
        button.title = hint;
        button.setAttribute('aria-label', `${field.label} ${hint}`);
        button.addEventListener('click', () => {
          field.step?.(days);
          syncEdit();
        });
        return button;
      };
      if (field.step) control.classList.add('date-step');
      if (field.step) control.append(stepButton(-1, '−', '하루 전'));
      control.append(input);
      if (field.step) control.append(stepButton(1, '+', '하루 뒤'));
      if (field.unit) control.append(element('span', 'spot-pop__unit', field.unit));
      row.append(caption, control);
      fieldsEl.append(row);
      mirrors.push({ field, input });
    }

    const noteEl = element('p', 'spot-pop__note');
    const choicesEl = element('div', 'spot-pop__choices');
    el.append(head, fieldsEl, noteEl, choicesEl);
    el.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape' || (event.key === 'Enter' && event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        close();
      }
    });

    open = { key, spec, el, mirrors, noteEl, choicesEl, choicesLook: '' };
    layer.append(el);
    spots.get(key)?.button.classList.add('is-open');
    syncEdit();
    placeEdit();

    const first = mirrors.find(({ field }) => field.source.name === spec.focus) ?? mirrors[0];
    if (first) {
      first.input.focus({ preventScroll: true });
      if (first.input.type === 'text') first.input.select();
    }
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function close(): void {
    if (!open) return;
    spots.get(open.key)?.button.classList.remove('is-open');
    open.el.remove();
    open = null;
  }

  function refresh(): void {
    for (const [key, spot] of spots) describe(spot, key);
    syncEdit();
  }

  // 입력 창 밖을 누르면 닫는다 (다른 자리를 눌렀으면 그 자리의 click 이 이어서 처리한다).
  document.addEventListener('pointerdown', (event) => {
    if (open && !(event.target instanceof Node && open.el.contains(event.target))) close();
  }, true);

  // 확대 비율·창 크기가 바뀌면 쪽의 자리가 달라진다.
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      placeSpots();
      placeEdit();
    });
    observer.observe(container);
    observer.observe(content);
  }

  return {
    setRegions,
    refresh,
    close,
    setHints(visible) { layer.classList.toggle('has-hints', visible); },
  };
}
