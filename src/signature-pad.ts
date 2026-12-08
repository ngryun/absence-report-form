/**
 * 손서명 판 — 캔버스에 손가락·펜·마우스로 쓴 획을 모았다가 PNG 로 내놓는다.
 *
 * 내놓는 그림은 투명 바탕에 검은 획만 있고, 획 둘레의 빈 곳은 잘라 낸다 (신고서의 「(인)」 자리에 얹으므로).
 */

interface Point { x: number; y: number }

export interface SignaturePad {
  /** 아직 쓴 것이 없다 (톡 찍힌 점 하나는 서명으로 치지 않는다) */
  isEmpty(): boolean;
  clear(): void;
  /** 서명 그림 — PNG 를 base64 로. 비었으면 null */
  toPng(): string | null;
}

const INK = '#111827';
const LINE_WIDTH = 2.6;
/** 내놓는 그림의 최대 크기 (화소) */
const OUT_WIDTH = 600;
const OUT_HEIGHT = 240;
/** 작게 쓴 서명이 신고서에서 지나치게 커지지 않게, 잘라 낼 때 판의 이만큼은 남긴다 */
const MIN_CROP = 0.45;

function strokeLength(stroke: Point[]): number {
  let length = 0;
  for (let i = 1; i < stroke.length; i += 1) length += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
  return length;
}

/** 획 하나를 부드럽게 긋는다 — 점과 점의 가운데를 이어 모서리를 둥글린다. */
function drawStroke(ctx: CanvasRenderingContext2D, stroke: Point[]): void {
  if (stroke.length === 0) return;
  ctx.beginPath();
  if (strokeLength(stroke) < 0.5) {
    ctx.arc(stroke[0].x, stroke[0].y, LINE_WIDTH / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(stroke[0].x, stroke[0].y);
  for (let i = 1; i < stroke.length - 1; i += 1) {
    const mid = { x: (stroke[i].x + stroke[i + 1].x) / 2, y: (stroke[i].y + stroke[i + 1].y) / 2 };
    ctx.quadraticCurveTo(stroke[i].x, stroke[i].y, mid.x, mid.y);
  }
  const last = stroke[stroke.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}

function prepare(ctx: CanvasRenderingContext2D): void {
  ctx.strokeStyle = INK;
  ctx.fillStyle = INK;
  ctx.lineWidth = LINE_WIDTH;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
}

export function createSignaturePad(canvas: HTMLCanvasElement, onChange: () => void = () => {}): SignaturePad {
  const ctx = canvas.getContext('2d')!;
  let strokes: Point[][] = [];
  let current: Point[] | null = null;
  let activePointer = -1;
  let width = 0;
  let height = 0;
  let frame = 0;

  const redraw = (): void => {
    frame = 0;
    const ratio = window.devicePixelRatio || 1;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    prepare(ctx);
    for (const stroke of strokes) drawStroke(ctx, stroke);
  };
  const schedule = (): void => {
    if (!frame) frame = window.requestAnimationFrame(redraw);
  };

  /** 화면 크기에 맞춰 캔버스 화소 수를 다시 잡는다 (휴대전화를 돌리면 폭이 바뀐다). */
  const fit = (): void => {
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    if (nextWidth === 0 || nextHeight === 0 || (nextWidth === width && nextHeight === height)) return;
    // 이미 쓴 획은 새 크기에 맞춰 옮긴다 — 안 그러면 좁아진 판 밖으로 나가 보이지 않는 채 제출된다.
    if (width > 0 && height > 0) {
      const scale = Math.min(nextWidth / width, nextHeight / height);
      for (const stroke of strokes) for (const point of stroke) { point.x *= scale; point.y *= scale; }
    }
    width = nextWidth;
    height = nextHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    redraw();
  };

  const pointOf = (event: PointerEvent): Point => {
    const box = canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };

  canvas.addEventListener('pointerdown', (event) => {
    if (current || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    activePointer = event.pointerId;
    canvas.setPointerCapture?.(event.pointerId);
    current = [pointOf(event)];
    strokes.push(current);
    schedule();
    onChange();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!current || event.pointerId !== activePointer) return;
    event.preventDefault();
    // 빠르게 그으면 브라우저가 여러 점을 한 번에 묶어 준다 — 풀어서 다 쓴다.
    const events = event.getCoalescedEvents?.() ?? [];
    for (const each of events.length > 0 ? events : [event]) current.push(pointOf(each));
    schedule();
  });
  const finish = (event: PointerEvent): void => {
    if (!current || event.pointerId !== activePointer) return;
    current = null;
    activePointer = -1;
    schedule();
    onChange();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  // 서명하다가 화면이 끌려가거나 글자가 선택되지 않게 한다.
  canvas.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  new ResizeObserver(fit).observe(canvas);
  fit();

  const isEmpty = (): boolean => strokes.reduce((total, stroke) => total + strokeLength(stroke), 0) < 12;

  return {
    isEmpty,
    clear() {
      strokes = [];
      current = null;
      activePointer = -1;
      schedule();
      onChange();
    },
    toPng() {
      if (isEmpty() || width === 0 || height === 0) return null;
      const points = strokes.flat();
      const margin = LINE_WIDTH;
      let left = Math.min(...points.map((p) => p.x)) - margin;
      let right = Math.max(...points.map((p) => p.x)) + margin;
      let top = Math.min(...points.map((p) => p.y)) - margin;
      let bottom = Math.max(...points.map((p) => p.y)) + margin;
      const widen = Math.max(0, width * MIN_CROP - (right - left)) / 2;
      const heighten = Math.max(0, height * MIN_CROP - (bottom - top)) / 2;
      left -= widen; right += widen; top -= heighten; bottom += heighten;
      const scale = Math.min(OUT_WIDTH / (right - left), OUT_HEIGHT / (bottom - top), 3);
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round((right - left) * scale));
      out.height = Math.max(1, Math.round((bottom - top) * scale));
      const outCtx = out.getContext('2d')!;
      outCtx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
      prepare(outCtx);
      for (const stroke of strokes) drawStroke(outCtx, stroke);
      return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    },
  };
}
