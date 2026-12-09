/**
 * 손서명의 잉크 — 떨림 고르기, 굵기(빠르기·필압), 곡선 위에 찍는 원.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addSample, endStroke, INK_MAX_WIDTH, INK_MIN_WIDTH, pushSegment, pushTail, segmentCount, STAMP_STEP, startStroke, strokeLength, strokeStamps,
  widthForPressure, widthForSpeed,
} from '../src/ink.ts';

/** 한 방향으로 고르게 긋는다 — step 화소씩, interval ms 마다 */
function line({ count, step, interval, tool = 'touch', angle = 0.3, round = false, pressure }) {
  const at = (index) => {
    const x = 20 + Math.cos(angle) * step * index;
    const y = 30 + Math.sin(angle) * step * index;
    return { x: round ? Math.round(x) : x, y: round ? Math.round(y) : y, t: 1000 + interval * index, ...(pressure === undefined ? {} : { pressure }) };
  };
  const stroke = startStroke(at(0), tool);
  const raw = [at(0)];
  for (let index = 1; index <= count; index += 1) {
    raw.push(at(index));
    addSample(stroke, at(index));
  }
  endStroke(stroke);
  return { stroke, raw, angle };
}

/** 점이 곧은 선(각도 angle, (20,30) 을 지남)에서 떨어진 거리 */
const offLine = (point, angle) => Math.abs(-(point.x - 20) * Math.sin(angle) + (point.y - 30) * Math.cos(angle));
const middleWidth = (stroke) => stroke.points[Math.floor(stroke.points.length / 2)].w;

test('굵기: 빠를수록 가늘고, 세게 누를수록 굵다 — 늘 정해 둔 범위 안에서', () => {
  const speeds = [0, 0.1, 0.3, 0.7, 1.3, 2.5, 6, 50];
  const widths = speeds.map((speed) => widthForSpeed(speed));
  for (let i = 1; i < widths.length; i += 1) assert.ok(widths[i] < widths[i - 1], `${speeds[i]} px/ms 가 ${speeds[i - 1]} 보다 가늘다`);
  assert.equal(widths[0], INK_MAX_WIDTH);
  for (const width of [...widths, widthForSpeed(Infinity), widthForSpeed(NaN), widthForSpeed(-3)]) {
    assert.ok(width >= INK_MIN_WIDTH && width <= INK_MAX_WIDTH, `굵기 ${width}`);
  }
  // 마우스는 손가락보다 빨리 움직이므로 같은 빠르기에서 더 굵게 본다.
  assert.ok(widthForSpeed(1.4, 'mouse') > widthForSpeed(1.4, 'touch'));
  const pressures = [0, 0.1, 0.35, 0.6, 1].map(widthForPressure);
  for (let i = 1; i < pressures.length; i += 1) assert.ok(pressures[i] > pressures[i - 1]);
  assert.equal(pressures[0], INK_MIN_WIDTH);
  assert.equal(pressures.at(-1), INK_MAX_WIDTH);
  assert.equal(widthForPressure(7), INK_MAX_WIDTH);
});

test('천천히 그은 획은 굵고 빠르게 그은 획은 가늘다 — 굵기는 조금씩만 바뀐다', () => {
  const slow = line({ count: 60, step: 2, interval: 16 }).stroke; // 0.125 px/ms
  const fast = line({ count: 40, step: 20, interval: 8 }).stroke; // 2.5 px/ms
  assert.ok(middleWidth(slow) > 3.2, `천천히: ${middleWidth(slow)}`);
  assert.ok(middleWidth(fast) < 2.1, `빠르게: ${middleWidth(fast)}`);
  for (const stroke of [slow, fast]) {
    for (let i = 1; i < stroke.points.length; i += 1) {
      const [before, here] = [stroke.points[i - 1], stroke.points[i]];
      const distance = Math.hypot(here.x - before.x, here.y - before.y);
      assert.ok(Math.abs(here.w - before.w) <= 0.085 * distance + 1e-9, '한 화소에 0.085 넘게 바뀌지 않는다');
      assert.ok(here.w >= INK_MIN_WIDTH && here.w <= INK_MAX_WIDTH);
    }
  }
});

test('떨림 고르기: 천천히 그을 때 좌표가 한 칸씩 튀는 것을 눌러 준다', () => {
  // 화소 단위로만 알려 주는 기기에서 비스듬히 천천히 긋기 — 날것은 계단 모양이다.
  const { stroke, raw, angle } = line({ count: 120, step: 1, interval: 8, angle: 0.3, round: true });
  const rawWobble = Math.max(...raw.map((point) => offLine(point, angle)));
  const inner = stroke.points.slice(2, -1);
  const wobble = Math.max(...inner.map((point) => offLine(point, angle)));
  assert.ok(rawWobble > 0.45, `날것의 흔들림 ${rawWobble}`);
  assert.ok(wobble < rawWobble * 0.6, `고른 뒤 ${wobble} < 날것 ${rawWobble} 의 0.6배`);
  // 점을 너무 촘촘히 두지 않는다.
  for (let i = 1; i < inner.length; i += 1) assert.ok(Math.hypot(inner[i].x - inner[i - 1].x, inner[i].y - inner[i - 1].y) >= 2 - 1e-9);
});

test('빠르게 그을 때는 손을 그대로 따라간다 — 잉크가 손보다 처지지 않는다', () => {
  const { stroke, raw } = line({ count: 30, step: 6, interval: 16 });
  assert.equal(stroke.points.length, raw.length);
  stroke.points.forEach((point, index) => {
    assert.ok(Math.hypot(point.x - raw[index].x, point.y - raw[index].y) < 1e-9, `${index}번째 점이 손이 있던 자리다`);
  });
});

test('손을 떼면 획의 끝은 손을 뗀 자리다', () => {
  const stroke = startStroke({ x: 10, y: 10, t: 0 });
  for (let index = 1; index <= 40; index += 1) addSample(stroke, { x: 10 + index, y: 10, t: index * 8 });
  const lag = 50 - stroke.points.at(-1).x;
  assert.ok(lag > 0 && lag < 3.5, `긋는 동안에는 조금(${lag}) 처져 있다`);
  endStroke(stroke);
  assert.deepEqual([stroke.points.at(-1).x, stroke.points.at(-1).y], [50, 10]);
  // 톡 찍기만 한 것은 점 하나로 남는다.
  const tap = startStroke({ x: 5, y: 5, t: 0 });
  addSample(tap, { x: 5.3, y: 5.2, t: 30 });
  endStroke(tap);
  assert.equal(tap.points.length, 1);
  assert.equal(strokeLength(tap.points), 0);
});

test('펜은 빠르기가 아니라 누르는 힘으로 굵기를 정한다 — 힘을 재지 못하는 펜은 빠르기로', () => {
  const light = line({ count: 40, step: 6, interval: 8, tool: 'pen', pressure: 0.12 }).stroke;
  const heavy = line({ count: 40, step: 6, interval: 8, tool: 'pen', pressure: 0.85 }).stroke;
  const heavyFast = line({ count: 40, step: 24, interval: 8, tool: 'pen', pressure: 0.85 }).stroke;
  assert.ok(middleWidth(heavy) - middleWidth(light) > 1, `${middleWidth(light)} → ${middleWidth(heavy)}`);
  assert.ok(Math.abs(middleWidth(heavyFast) - middleWidth(heavy)) < 0.05, '빨리 그어도 굵기가 같다');
  const noForceSlow = line({ count: 40, step: 2, interval: 16, tool: 'pen', pressure: 0 }).stroke;
  const noForceFast = line({ count: 40, step: 20, interval: 8, tool: 'pen', pressure: 0 }).stroke;
  assert.ok(middleWidth(noForceSlow) - middleWidth(noForceFast) > 1);
});

test('시각이 이상해도(같은 시각·거꾸로·없음) 굵기가 깨지지 않는다', () => {
  for (const time of [() => 500, (index) => 500 - index, () => NaN, () => 0]) {
    const stroke = startStroke({ x: 0, y: 0, t: time(0) });
    for (let index = 1; index <= 30; index += 1) addSample(stroke, { x: index * 5, y: Math.sin(index) * 4, t: time(index) });
    addSample(stroke, { x: NaN, y: 3, t: 1 });
    endStroke(stroke);
    assert.ok(stroke.points.length > 20);
    for (const point of stroke.points) {
      assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
      assert.ok(point.w >= INK_MIN_WIDTH && point.w <= INK_MAX_WIDTH, `굵기 ${point.w}`);
    }
  }
});

test('찍는 원: 획을 따라 빈틈없이 이어지고, 첫 점에서 시작해 끝 점에서 끝난다', () => {
  const stroke = startStroke({ x: 30, y: 40, t: 0 });
  // 꺾이는 획 — 오른쪽으로 갔다가 아래로, 다시 왼쪽 위로
  const path = [];
  for (let i = 1; i <= 12; i += 1) path.push([30 + i * 6, 40]);
  for (let i = 1; i <= 10; i += 1) path.push([102, 40 + i * 5]);
  for (let i = 1; i <= 14; i += 1) path.push([102 - i * 7, 90 - i * 4]);
  path.forEach(([x, y], index) => addSample(stroke, { x, y, t: (index + 1) * 8 }));
  endStroke(stroke);
  const stamps = strokeStamps(stroke.points);
  assert.deepEqual([stamps[0].x, stamps[0].y], [30, 40]);
  assert.ok(Math.hypot(stamps.at(-1).x - 4, stamps.at(-1).y - 34) < 1e-9);
  for (let i = 1; i < stamps.length; i += 1) {
    const gap = Math.hypot(stamps[i].x - stamps[i - 1].x, stamps[i].y - stamps[i - 1].y);
    assert.ok(gap <= STAMP_STEP + 1e-9, `원 사이 ${gap}`);
    assert.ok(Math.abs(stamps[i].r - stamps[i - 1].r) < 0.02, '굵기가 이어진다');
  }
  for (const stamp of stamps) assert.ok(stamp.r >= INK_MIN_WIDTH / 2 && stamp.r <= INK_MAX_WIDTH / 2);
  // 꺾인 곳은 둥글게 돈다 — 원이 모서리 점을 조금 비켜 지나간다.
  const corner = Math.min(...stamps.map((stamp) => Math.hypot(stamp.x - 102, stamp.y - 40)));
  assert.ok(corner > 0.5 && corner < 3, `모서리에서 ${corner}`);
});

test('찍는 원: 긋는 동안 마디마다 그린 것과 다 긋고 한 번에 그린 것이 같다', () => {
  const stroke = startStroke({ x: 0, y: 0, t: 0 });
  const live = [];
  let settled = 0;
  for (let index = 1; index <= 50; index += 1) {
    addSample(stroke, { x: index * 4, y: Math.sin(index / 3) * 20, t: index * 8 });
    for (; settled < segmentCount(stroke.points); settled += 1) pushSegment(live, stroke.points, settled);
  }
  // 마디는 점이 더 와도 바뀌지 않는다 — 그래서 긋는 동안 이미 그린 것을 지우지 않아도 된다.
  const before = live.length;
  endStroke(stroke);
  for (; settled < segmentCount(stroke.points); settled += 1) pushSegment(live, stroke.points, settled);
  pushTail(live, stroke.points);
  assert.ok(live.length > before);
  assert.deepEqual(live, strokeStamps(stroke.points));
});

test('찍는 원: 점 하나는 원 하나, 점이 없으면 아무것도 없다', () => {
  assert.deepEqual(strokeStamps([]), []);
  assert.deepEqual(strokeStamps([{ x: 3, y: 4, w: 2.4 }]), [{ x: 3, y: 4, r: 1.2 }]);
  assert.equal(segmentCount([]), 0);
  const out = [];
  pushSegment(out, [{ x: 0, y: 0, w: 2 }, { x: 4, y: 0, w: 2 }], 1);
  pushSegment(out, [{ x: 0, y: 0, w: 2 }], 0);
  assert.deepEqual(out, []);
});
