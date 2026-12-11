/**
 * 손서명 판 — 캔버스에 손가락·펜·마우스로 쓴 획을 모았다가 PNG 로 내놓는다.
 *
 * 획은 메모 앱의 펜처럼 긋는다 (굵기·떨림 고르기·곡선은 ink.ts): 빠르게 그으면 가늘어지고,
 * 누르는 힘을 재는 펜(애플 펜슬·S펜)은 누른 만큼 굵어진다.
 *
 * 내놓는 그림은 투명 바탕에 검은 획만 있고, 획 둘레의 빈 곳은 잘라 낸다 (신고서의 「(인)」 자리에 얹으므로).
 */
import {
  addSample, endStroke, INK_MAX_WIDTH, pushSegment, pushTail, segmentCount, startStroke, strokeLength, strokeStamps,
  type InkPoint, type InkSample, type InkStroke, type InkTool, type Stamp,
} from './ink.ts';

export interface SignaturePad {
  /** 아직 쓴 것이 없다 (톡 찍힌 점 하나는 서명으로 치지 않는다) */
  isEmpty(): boolean;
  clear(): void;
  /** 마지막에 쓴 한 획을 지운다 */
  undo(): void;
  /** 서명 그림 — PNG 를 base64 로. 비었으면 null */
  toPng(): string | null;
}

const INK = '#111827';
/** 내놓는 그림의 최대 크기 (화소) */
const OUT_WIDTH = 600;
const OUT_HEIGHT = 240;
/** 작게 쓴 서명이 신고서에서 지나치게 커지지 않게, 잘라 낼 때 판의 이만큼은 남긴다 */
const MIN_CROP = 0.45;
/** 펜을 뗀 뒤 이만큼은(ms) 손가락을 받지 않는다 — 펜으로 쓰는 손의 손바닥이 닿은 것이다 */
const PALM_QUIET = 600;
/** 브라우저가 내다본 자리는 이만큼만 미리 긋는다 — 멀리 내다본 것일수록 빗나가기 쉽다 */
const PREDICT_REACH = 28;
/** 닿은 채 이만큼도 움직이지 않은 손가락은 쓰는 손이 아니라고 본다 (휴대전화를 쥔 손의 엄지 등) */
const REST_LENGTH = 8;
/** 한 번에 칠하는 원의 수 — 경로 하나가 너무 커지지 않게 나눈다 */
const FILL_BATCH = 500;

interface Stroke {
  ink: InkStroke;
  /** 바탕에 옮겨 그린 마디 수 */
  settled: number;
  /** 손을 뗐다 */
  done: boolean;
}

function fillStamps(ctx: CanvasRenderingContext2D, stamps: Stamp[]): void {
  for (let start = 0; start < stamps.length; start += FILL_BATCH) {
    ctx.beginPath();
    for (const stamp of stamps.slice(start, start + FILL_BATCH)) {
      ctx.moveTo(stamp.x + stamp.r, stamp.y);
      ctx.arc(stamp.x, stamp.y, stamp.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

const toolOf = (event: PointerEvent): InkTool => (event.pointerType === 'pen' ? 'pen' : event.pointerType === 'mouse' ? 'mouse' : 'touch');

export function createSignaturePad(canvas: HTMLCanvasElement, onChange: () => void = () => {}): SignaturePad {
  const ctx = canvas.getContext('2d')!;
  // 다 그은 잉크를 모아 두는 바탕. 장면마다 이것을 옮겨 놓고 긋고 있는 획의 끝만 새로 그리므로,
  // 서명이 길어져도 한 장면에 드는 시간이 늘지 않는다.
  const base = document.createElement('canvas');
  const baseCtx = base.getContext('2d')!;
  let strokes: Stroke[] = [];
  let current: Stroke | null = null;
  let activePointer = -1;
  /** 브라우저가 내다본 다음 자리들 — 화면에만 미리 긋는다 */
  let predicted: Array<{ x: number; y: number }> = [];
  let lastPenAt = -Infinity;
  let width = 0;
  let height = 0;
  let ratio = 1;
  let frame = 0;

  /** 더 바뀌지 않는 마디를 바탕에 옮겨 그린다 (다 그은 획은 꼬리까지). */
  const settle = (stroke: Stroke): void => {
    const stamps: Stamp[] = [];
    const count = segmentCount(stroke.ink.points);
    for (; stroke.settled < count; stroke.settled += 1) pushSegment(stamps, stroke.ink.points, stroke.settled);
    if (stroke.done) pushTail(stamps, stroke.ink.points);
    fillStamps(baseCtx, stamps);
  };

  const rebuild = (): void => {
    baseCtx.setTransform(1, 0, 0, 1, 0, 0);
    baseCtx.clearRect(0, 0, base.width, base.height);
    baseCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
    baseCtx.fillStyle = INK;
    for (const stroke of strokes) {
      stroke.settled = 0;
      settle(stroke);
    }
  };

  /** 긋고 있는 획의 끝 — 바탕에 옮긴 데서부터 손이 있는 자리(와 브라우저가 내다본 자리)까지. */
  const liveEnd = (ink: InkStroke): Stamp[] => {
    const last = ink.points[ink.points.length - 1];
    const ahead: InkPoint[] = ink.points.slice(-2);
    let reach = 0;
    [{ x: ink.rx, y: ink.ry }, ...predicted].forEach((spot, index) => {
      const before = ahead[ahead.length - 1];
      const step = Math.hypot(spot.x - before.x, spot.y - before.y);
      if (!Number.isFinite(step) || step < 0.75) return;
      if (index > 0) {
        if (reach + step > PREDICT_REACH) return;
        reach += step;
      }
      ahead.push({ x: spot.x, y: spot.y, w: last.w });
    });
    const stamps: Stamp[] = [];
    // 점이 둘 이상이면 ahead 의 첫 마디(첫 점 → 가운데)는 이미 바탕에 있다.
    for (let index = ink.points.length > 1 ? 1 : 0; index < segmentCount(ahead); index += 1) pushSegment(stamps, ahead, index);
    pushTail(stamps, ahead);
    return stamps;
  };

  const paint = (): void => {
    frame = 0;
    if (current) settle(current);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (base.width > 0 && base.height > 0) ctx.drawImage(base, 0, 0);
    if (!current) return;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.fillStyle = INK;
    fillStamps(ctx, liveEnd(current.ink));
  };
  const schedule = (): void => {
    if (!frame) frame = window.requestAnimationFrame(paint);
  };

  /** 화면 크기에 맞춰 캔버스 화소 수를 다시 잡는다 (휴대전화를 돌리면 폭이 바뀐다). */
  const fit = (): void => {
    const nextWidth = canvas.clientWidth;
    const nextHeight = canvas.clientHeight;
    const nextRatio = window.devicePixelRatio || 1;
    if (nextWidth === 0 || nextHeight === 0 || (nextWidth === width && nextHeight === height && nextRatio === ratio)) return;
    // 이미 쓴 획은 새 크기에 맞춰 옮긴다 — 안 그러면 좁아진 판 밖으로 나가 보이지 않는 채 제출된다.
    if (width > 0 && height > 0 && (nextWidth !== width || nextHeight !== height)) {
      const scale = Math.min(nextWidth / width, nextHeight / height);
      for (const { ink } of strokes) {
        for (const point of ink.points) { point.x *= scale; point.y *= scale; }
        ink.sx *= scale; ink.sy *= scale; ink.rx *= scale; ink.ry *= scale;
      }
    }
    width = nextWidth;
    height = nextHeight;
    ratio = nextRatio;
    canvas.width = base.width = Math.round(width * ratio);
    canvas.height = base.height = Math.round(height * ratio);
    rebuild();
    paint();
  };

  /** 묶여 온 점(each)에는 빠진 값이 있을 수 있어, 없으면 그 점들을 싣고 온 사건(event)의 값을 쓴다. */
  const sampleOf = (each: PointerEvent, box: DOMRect, event: PointerEvent = each): InkSample => ({
    x: each.clientX - box.left,
    y: each.clientY - box.top,
    t: each.timeStamp > 0 ? each.timeStamp : event.timeStamp,
    ...(event.pointerType === 'pen' ? { pressure: Number.isFinite(each.pressure) ? each.pressure : event.pressure } : {}),
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const tool = toolOf(event);
    if (current) {
      // 손바닥이 먼저 닿은 채 펜을 대면, 손바닥이 그은 것은 버리고 펜을 받는다.
      // 가만히 닿아만 있는 손가락(휴대전화를 쥔 엄지 등)이 판을 차지하고 있을 때도, 새로 닿은 손가락에 넘긴다 —
      // 안 그러면 그 손가락을 뗄 때까지 아무것도 써지지 않는다. 그 밖에는 한 번에 한 획만.
      const resting = current.ink.tool === 'touch' && strokeLength(current.ink.points) < REST_LENGTH;
      if (!(current.ink.tool === 'touch' && (tool === 'pen' || resting))) return;
      const palm = current;
      strokes = strokes.filter((stroke) => stroke !== palm);
      current = null;
      rebuild();
    } else if (tool === 'touch' && event.timeStamp - lastPenAt < PALM_QUIET) {
      return;
    }
    event.preventDefault();
    activePointer = event.pointerId;
    try {
      canvas.setPointerCapture?.(event.pointerId);
    } catch {
      // 잡지 못해도 판 안에서는 그을 수 있다
    }
    current = { ink: startStroke(sampleOf(event, canvas.getBoundingClientRect()), tool), settled: 0, done: false };
    strokes.push(current);
    predicted = [];
    if (tool === 'pen') lastPenAt = event.timeStamp;
    schedule();
    onChange();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!current || event.pointerId !== activePointer) return;
    event.preventDefault();
    const box = canvas.getBoundingClientRect();
    // 빠르게 그으면 브라우저가 여러 점을 한 번에 묶어 준다 — 풀어서 다 쓴다.
    const events = event.getCoalescedEvents?.() ?? [];
    for (const each of events.length > 0 ? events : [event]) addSample(current.ink, sampleOf(each, box, event));
    // 브라우저가 내다본 다음 자리 — 손끝과 잉크 사이가 덜 벌어져 보이게 화면에만 미리 긋고, 획에는 넣지 않는다.
    predicted = (event.getPredictedEvents?.() ?? []).map((each) => ({ x: each.clientX - box.left, y: each.clientY - box.top }));
    if (current.ink.tool === 'pen') lastPenAt = event.timeStamp;
    schedule();
  });
  const finish = (event: PointerEvent): void => {
    if (!current || event.pointerId !== activePointer) return;
    if (event.type === 'pointerup') addSample(current.ink, sampleOf(event, canvas.getBoundingClientRect()));
    if (current.ink.tool === 'pen') lastPenAt = event.timeStamp;
    endStroke(current.ink);
    current.done = true;
    settle(current);
    current = null;
    activePointer = -1;
    predicted = [];
    schedule();
    onChange();
  };
  canvas.addEventListener('pointerup', finish);
  canvas.addEventListener('pointercancel', finish);
  canvas.addEventListener('lostpointercapture', finish);
  // 서명하다가 화면이 끌려가거나 글자가 선택되지 않게 한다.
  canvas.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false });
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  new ResizeObserver(fit).observe(canvas);
  fit();

  const isEmpty = (): boolean => strokes.reduce((total, stroke) => total + strokeLength(stroke.ink.points), 0) < 12;

  return {
    isEmpty,
    clear() {
      strokes = [];
      current = null;
      activePointer = -1;
      predicted = [];
      rebuild();
      schedule();
      onChange();
    },
    undo() {
      if (strokes.length === 0) return;
      if (strokes.pop() === current) {
        current = null;
        activePointer = -1;
        predicted = [];
      }
      rebuild();
      schedule();
      onChange();
    },
    toPng() {
      if (isEmpty() || width === 0 || height === 0) return null;
      const margin = INK_MAX_WIDTH / 2 + 1;
      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let bottom = -Infinity;
      for (const { ink } of strokes) {
        for (const point of ink.points) {
          left = Math.min(left, point.x - margin);
          right = Math.max(right, point.x + margin);
          top = Math.min(top, point.y - margin);
          bottom = Math.max(bottom, point.y + margin);
        }
      }
      const widen = Math.max(0, width * MIN_CROP - (right - left)) / 2;
      const heighten = Math.max(0, height * MIN_CROP - (bottom - top)) / 2;
      left -= widen; right += widen; top -= heighten; bottom += heighten;
      const scale = Math.min(OUT_WIDTH / (right - left), OUT_HEIGHT / (bottom - top), 3);
      const out = document.createElement('canvas');
      out.width = Math.max(1, Math.round((right - left) * scale));
      out.height = Math.max(1, Math.round((bottom - top) * scale));
      const outCtx = out.getContext('2d')!;
      outCtx.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
      outCtx.fillStyle = INK;
      for (const { ink } of strokes) fillStamps(outCtx, strokeStamps(ink.points));
      return out.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
    },
  };
}
