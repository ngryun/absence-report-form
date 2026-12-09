/**
 * 손서명의 잉크 — 손가락·펜이 지나간 자리를 굵기가 있는 획으로 바꾼다 (캔버스 없이 셈만 한다).
 *
 * 메모 앱의 펜처럼 보이게 하는 것 세 가지:
 *  - 떨림 고르기: 천천히 움직일 때 좌표가 한 칸씩 튀는 것을 눌러 준다. 빠를 때는 손을 그대로 따라간다.
 *  - 굵기: 손가락·마우스는 빠를수록 가늘게, 펜은 누르는 힘만큼 굵게. 굵기는 조금씩만 바뀐다.
 *  - 둥근 곡선: 점과 점의 가운데를 잇는 곡선 위에 작은 원을 촘촘히 찍는다.
 *
 * 길이의 단위는 화면의 CSS 화소, 시간은 ms 다.
 */

/** 획 위의 한 점과 그 자리의 굵기 */
export interface InkPoint { x: number; y: number; w: number }
/** 브라우저가 알려 준 한 순간 — pressure 는 누르는 힘을 재는 펜일 때만 준다 (0~1) */
export interface InkSample { x: number; y: number; t: number; pressure?: number }
/** 찍을 원 하나 */
export interface Stamp { x: number; y: number; r: number }
export type InkTool = 'touch' | 'pen' | 'mouse';

/** 굵기의 범위 — 아주 빠르게 그을 때와 가만히 누르고 있을 때 */
export const INK_MIN_WIDTH = 1.5;
export const INK_MAX_WIDTH = 3.6;
/** 획을 막 시작할 때와 톡 찍은 점의 굵기 */
export const INK_START_WIDTH = 2.4;
/** 굵기가 범위의 가운데가 되는 빠르기 (px/ms). 마우스는 손가락보다 훨씬 빨리 움직인다. */
const HALF_SPEED: Record<InkTool, number> = { touch: 0.7, pen: 0.7, mouse: 1.4 };
/** 한 화소 가는 동안 굵기가 바뀔 수 있는 양 — 굵기가 갑자기 튀지 않게 */
const WIDTH_SLEW = 0.085;
/** 이보다 크게 움직이면 떨림으로 보지 않고 그대로 따라간다 */
const STEADY_STEP = 5;
/** 가장 세게 고를 때 한 번에 따라가는 비율 — 펜은 좌표가 정밀하니 덜 고른다 */
const MIN_FOLLOW: Record<InkTool, number> = { touch: 0.35, pen: 0.6, mouse: 0.35 };
/** 점과 점 사이의 최소 거리 */
const MIN_STEP = 2;
/** 빠르기를 셀 때 두 점 사이의 최소 시간 — 묶여 온 점들의 시각이 같게 찍혀도 빠르기가 치솟지 않게 */
const MIN_INTERVAL = 4;
/** 원을 찍는 간격 */
export const STAMP_STEP = 0.4;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/** 손가락·마우스: 빠를수록 가늘다. */
export function widthForSpeed(speed: number, tool: InkTool = 'touch'): number {
  const ratio = Math.max(0, Number.isFinite(speed) ? speed : 0) / HALF_SPEED[tool];
  return INK_MIN_WIDTH + (INK_MAX_WIDTH - INK_MIN_WIDTH) / (1 + ratio ** 1.4);
}

/** 펜: 세게 누를수록 굵다. */
export function widthForPressure(pressure: number): number {
  const level = clamp(Number.isFinite(pressure) ? pressure : 0.35, 0, 1);
  return INK_MIN_WIDTH + (INK_MAX_WIDTH - INK_MIN_WIDTH) * level ** 0.75;
}

/** 긋고 있는 획 하나 */
export interface InkStroke {
  tool: InkTool;
  points: InkPoint[];
  /** 떨림을 고른 지금 자리 */
  sx: number;
  sy: number;
  /** 손이 실제로 있는 자리 (고르기 전) */
  rx: number;
  ry: number;
  /** 마지막으로 점을 찍은 시각과 그때의 빠르기 */
  lastT: number;
  speed: number;
}

const usesPressure = (stroke: InkStroke, sample: InkSample): boolean =>
  stroke.tool === 'pen' && typeof sample.pressure === 'number' && sample.pressure > 0;

export function startStroke(sample: InkSample, tool: InkTool = 'touch'): InkStroke {
  const stroke: InkStroke = { tool, points: [], sx: sample.x, sy: sample.y, rx: sample.x, ry: sample.y, lastT: sample.t, speed: -1 };
  const width = usesPressure(stroke, sample) ? widthForPressure(sample.pressure!) * 0.9 : INK_START_WIDTH;
  stroke.points.push({ x: sample.x, y: sample.y, w: width });
  return stroke;
}

/** 손이 옮겨 간 자리를 획에 더한다. 새 점이 생겼으면 true. */
export function addSample(stroke: InkStroke, sample: InkSample): boolean {
  if (!Number.isFinite(sample.x) || !Number.isFinite(sample.y)) return false;
  stroke.rx = sample.x;
  stroke.ry = sample.y;
  // 떨림 고르기 — 조금 움직였을 때만 천천히 따라가고, 크게 움직이면 그대로 간다 (빠른 획이 손보다 처지지 않게).
  const dx = sample.x - stroke.sx;
  const dy = sample.y - stroke.sy;
  const follow = clamp(Math.hypot(dx, dy) / STEADY_STEP, MIN_FOLLOW[stroke.tool], 1);
  stroke.sx += dx * follow;
  stroke.sy += dy * follow;

  const last = stroke.points[stroke.points.length - 1];
  const distance = Math.hypot(stroke.sx - last.x, stroke.sy - last.y);
  if (distance < MIN_STEP) return false;

  let target: number;
  if (usesPressure(stroke, sample)) {
    target = widthForPressure(sample.pressure!);
  } else {
    const interval = Math.max(MIN_INTERVAL, Number.isFinite(sample.t) ? sample.t - stroke.lastT : MIN_INTERVAL);
    const speed = distance / interval;
    stroke.speed = stroke.speed < 0 ? speed : stroke.speed * 0.65 + speed * 0.35;
    target = widthForSpeed(stroke.speed, stroke.tool);
  }
  if (Number.isFinite(sample.t)) stroke.lastT = sample.t;
  const change = clamp(target - last.w, -WIDTH_SLEW * distance, WIDTH_SLEW * distance);
  stroke.points.push({ x: stroke.sx, y: stroke.sy, w: last.w + change });
  return true;
}

/** 손을 뗐다 — 고르느라 조금 처진 끝을 손이 실제로 뗀 자리까지 잇는다. */
export function endStroke(stroke: InkStroke): void {
  const last = stroke.points[stroke.points.length - 1];
  if (stroke.points.length > 1 && Math.hypot(stroke.rx - last.x, stroke.ry - last.y) >= 0.5) {
    stroke.points.push({ x: stroke.rx, y: stroke.ry, w: last.w });
  }
  stroke.sx = stroke.rx;
  stroke.sy = stroke.ry;
}

export function strokeLength(points: ReadonlyArray<{ x: number; y: number }>): number {
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return length;
}

// ---------------------------------------------------------------------------
// 획 → 찍을 원들
//
// 점이 m 개인 획은 마디 m-1 개와 꼬리 하나로 이루어진다.
//   마디 0        : 첫 점 → 첫 두 점의 가운데 (곧은 선)
//   마디 i (1…m-2): 점 i-1·i 의 가운데 → 점 i·i+1 의 가운데, 점 i 쪽으로 휘는 곡선
//   꼬리          : 마지막 두 점의 가운데 → 마지막 점 (곧은 선). 점이 하나뿐이면 그 점에 찍는 원 하나.
// 마디는 점이 더 와도 바뀌지 않으므로 한 번 그리면 그만이고, 꼬리만 다음 점이 올 때마다 새로 그린다.

/** a → b 를 c 쪽으로 휘어 잇는 곡선 위에, 굵기를 고르게 바꿔 가며 원을 찍는다. */
function pushCurve(out: Stamp[], ax: number, ay: number, aw: number, cx: number, cy: number, bx: number, by: number, bw: number): void {
  // 곡선은 t 를 고르게 나눠도 간격이 고르지 않다 — 가장 빨리 지나가는 곳(양 끝)의 빠르기에 맞춰 나눈다.
  const fastest = 2 * Math.max(Math.hypot(cx - ax, cy - ay), Math.hypot(bx - cx, by - cy));
  const steps = Math.max(1, Math.ceil(fastest / STAMP_STEP));
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    const u = 1 - t;
    out.push({
      x: u * u * ax + 2 * u * t * cx + t * t * bx,
      y: u * u * ay + 2 * u * t * cy + t * t * by,
      r: (aw + (bw - aw) * t) / 2,
    });
  }
}

/** 더 바뀌지 않는 마디의 수 */
export function segmentCount(points: ReadonlyArray<InkPoint>): number {
  return Math.max(0, points.length - 1);
}

/** 마디 하나에 찍을 원을 out 에 더한다. */
export function pushSegment(out: Stamp[], points: ReadonlyArray<InkPoint>, index: number): void {
  if (index < 0 || index >= segmentCount(points)) return;
  const here = points[index];
  const next = points[index + 1];
  const endX = (here.x + next.x) / 2;
  const endY = (here.y + next.y) / 2;
  const endW = (here.w + next.w) / 2;
  if (index === 0) {
    pushCurve(out, here.x, here.y, here.w, (here.x + endX) / 2, (here.y + endY) / 2, endX, endY, endW);
    return;
  }
  const before = points[index - 1];
  pushCurve(out, (before.x + here.x) / 2, (before.y + here.y) / 2, (before.w + here.w) / 2, here.x, here.y, endX, endY, endW);
}

/** 꼬리에 찍을 원을 out 에 더한다. */
export function pushTail(out: Stamp[], points: ReadonlyArray<InkPoint>): void {
  if (points.length === 0) return;
  const last = points[points.length - 1];
  if (points.length === 1) {
    out.push({ x: last.x, y: last.y, r: last.w / 2 });
    return;
  }
  const before = points[points.length - 2];
  const startX = (before.x + last.x) / 2;
  const startY = (before.y + last.y) / 2;
  pushCurve(out, startX, startY, (before.w + last.w) / 2, (startX + last.x) / 2, (startY + last.y) / 2, last.x, last.y, last.w);
}

/** 획 하나를 다 그릴 때 찍을 원들 */
export function strokeStamps(points: ReadonlyArray<InkPoint>): Stamp[] {
  const out: Stamp[] = [];
  for (let index = 0; index < segmentCount(points); index += 1) pushSegment(out, points, index);
  pushTail(out, points);
  return out;
}
