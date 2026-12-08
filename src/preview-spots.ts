/**
 * 미리보기에서 눌러 고칠 수 있는 자리(FillSpot)가 쪽의 어디에 그려졌는지 엔진에 물어 구한다.
 *
 * 채우기(absence-fill.ts)는 「어느 문단의 몇 번째 글자부터 몇 번째까지」만 안다. 여기서는 엔진이 연 문서에서
 * 같은 글자의 문단을 찾아, 그 글자 범위의 처음과 끝에 커서를 놓았을 때의 자리로 네모를 만든다.
 *
 * 브라우저 API 를 쓰지 않는다 (테스트에서 Node 로 그대로 돌린다).
 */
import type { FillSpot, SpotAddress } from './absence-fill.ts';

interface PathEntry { controlIndex: number; cellIndex: number; cellParaIndex: number }

interface LayoutCell { cellIdx: number }

interface LayoutControl {
  type: string;
  secIdx?: number;
  /** 표가 든 문단 — 맨 바깥 표는 본문의 문단 번호, 칸 안의 표는 그 칸 안의 문단 번호 */
  paraIdx?: number;
  controlIdx?: number;
  /** 칸 안의 표일 때: 그 칸이 속한 본문 문단 번호와 칸까지의 길 */
  parentParaIdx?: number;
  cellPath?: PathEntry[];
  cells?: LayoutCell[];
}

interface CursorRect {
  pageIndex: number;
  x: number;
  y: number;
  height: number;
  cellBounds?: { x: number; y: number; w: number; h: number };
}

/** 엔진에서 쓰는 기능 — 브라우저의 WasmBridge 가 이 모양이다 (테스트는 HwpDocument 를 감싸 맞춘다). */
export interface SpotEngine {
  readonly pageCount: number;
  getPageControlLayout(page: number): { controls: unknown[] };
  getCellParagraphCountByPath(sec: number, parentPara: number, pathJson: string): number;
  getCellParagraphLengthByPath(sec: number, parentPara: number, pathJson: string): number;
  getTextInCellByPath(sec: number, parentPara: number, pathJson: string, charOffset: number, count: number): string;
  getCursorRectByPath(sec: number, parentPara: number, pathJson: string, charOffset: number): unknown;
}

/** 쪽 위의 네모 (쪽의 왼쪽 위에서 잰 px, 100% 크기 기준) */
export interface SpotRegion {
  key: string;
  pageIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 칸 전체를 누르는 자리로 삼는 것 (글이 짧아도 넓게 누를 수 있게) */
const CELL_WIDE = new Set(['reason']);
/** 칸의 너비만큼 한 줄을 통째로 누르는 자리로 삼는 것 (아직 비어 있는 줄도 이렇게 한다) */
const ROW_WIDE = new Set(['evidenceDoctor', 'evidencePharmacy', 'evidenceOther', 'evidenceNone', 'teacherOpinion']);
const PAD_X = 3;
const PAD_Y = 2;
const MIN_WIDTH = 26;
/** 비어 있으면 이름표(「성 명」·「발행기관:」)만 남아 좁은 자리 — 값이 들어갈 곳까지 넓혀 누르기 쉽게 한다. */
const MIN_WIDTHS: Record<string, number> = { studentName: 118, issuer: 150 };

const squeeze = (text: string): string => text.replace(/[\s　]+/g, '');

/** 글자는 같고 공백만 다른 두 글에서, from 의 offset 에 해당하는 to 의 자리. */
function mapOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset;
  const solid = squeeze(from.slice(0, offset)).length;
  let seen = 0;
  for (let i = 0; i < to.length; i += 1) {
    if (seen === solid) return i;
    if (!/[\s　]/.test(to[i])) seen += 1;
  }
  return to.length;
}

/**
 * 엔진은 글자 자리를 「글자 수」로 센다 — 양식의 ①·② 같은 기호는 JS 문자열에서 두 칸(대리 쌍)을 차지하므로
 * 문자열의 자리를 글자 수로 바꿔 넘긴다.
 */
const charCount = (text: string, offset: number): number => Array.from(text.slice(0, offset)).length;

interface EnginePara { sec: number; parent: number; path: string; nested: boolean; text: string }

interface RecordTables {
  sec: number;
  /** 바깥 표가 든 본문 문단 */
  parent: number;
  /** 그 신고서의 표들 — 문서에 나오는 순서대로 (0 = 바깥 표) */
  tables: LayoutControl[];
}

/** 표가 문서의 어디쯤에 있는지 — 칸까지의 길을 숫자로 늘어놓은 것. 앞에서부터 견주면 문서 순서가 된다. */
function documentOrder(table: LayoutControl): number[] {
  const path = table.cellPath ?? [];
  return path.flatMap((entry, index) => [entry.cellIndex, entry.cellParaIndex, path[index + 1]?.controlIndex ?? table.controlIdx!]);
}

function compareOrder(a: number[], b: number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

/** 그 신고서(record 번째 바깥 표)와 그 안에 든 표를 엔진에서 읽는다. */
function readTables(engine: SpotEngine, record: number): RecordTables | null {
  const tables: LayoutControl[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < engine.pageCount; page += 1) {
    for (const item of engine.getPageControlLayout(page).controls as LayoutControl[]) {
      if (item.type !== 'table' || item.controlIdx === undefined || item.paraIdx === undefined) continue;
      // 쪽을 넘어가는 표는 쪽마다 한 번씩 나온다.
      const id = JSON.stringify([item.secIdx, item.parentParaIdx ?? item.paraIdx, item.cellPath ?? [], item.controlIdx]);
      if (seen.has(id)) continue;
      seen.add(id);
      tables.push(item);
    }
  }
  const outers = tables
    .filter((table) => !table.cellPath?.length)
    .sort((a, b) => (a.secIdx ?? 0) - (b.secIdx ?? 0) || a.paraIdx! - b.paraIdx!);
  const outer = outers[record];
  if (!outer) return null;
  const sec = outer.secIdx ?? 0;
  const parent = outer.paraIdx!;
  const inner = tables
    .filter((table) => table.cellPath?.length && (table.secIdx ?? 0) === sec && table.parentParaIdx === parent)
    .sort((a, b) => compareOrder(documentOrder(a), documentOrder(b)));
  return { sec, parent, tables: [outer, ...inner] };
}

/** 주소(몇째 표 · 몇째 칸 · 몇째 문단)의 문단을 엔진에서 읽는다. 빈 문단도 읽는다. */
function readAt(engine: SpotEngine, found: RecordTables, at: SpotAddress): EnginePara | null {
  const table = found.tables[at.table];
  const cells = [...(table?.cells ?? [])].map((cell) => cell.cellIdx).sort((a, b) => a - b);
  if (!table || cells[at.cell] === undefined) return null;
  const base = table.cellPath ?? [];
  const path = JSON.stringify([...base, { controlIndex: table.controlIdx!, cellIndex: cells[at.cell], cellParaIndex: at.para }]);
  try {
    if (at.para >= engine.getCellParagraphCountByPath(found.sec, found.parent, path)) return null;
    const length = engine.getCellParagraphLengthByPath(found.sec, found.parent, path);
    const text = length > 0 ? engine.getTextInCellByPath(found.sec, found.parent, path, 0, length) : '';
    return { sec: found.sec, parent: found.parent, path, nested: base.length > 0, text };
  } catch {
    return null;
  }
}

/** 그 신고서의 글이 든 문단을 모두 읽는다 — 주소로 못 찾은 자리를 글자로 찾을 때 쓴다. */
function readParagraphs(engine: SpotEngine, found: RecordTables): EnginePara[] {
  const paragraphs: EnginePara[] = [];
  for (const table of found.tables) {
    const base = table.cellPath ?? [];
    for (const cell of table.cells ?? []) {
      const at = (cellParaIndex: number): string => JSON.stringify([...base, { controlIndex: table.controlIdx!, cellIndex: cell.cellIdx, cellParaIndex }]);
      const count = engine.getCellParagraphCountByPath(found.sec, found.parent, at(0));
      for (let index = 0; index < count; index += 1) {
        const path = at(index);
        const length = engine.getCellParagraphLengthByPath(found.sec, found.parent, path);
        if (length <= 0) continue;
        paragraphs.push({ sec: found.sec, parent: found.parent, path, nested: base.length > 0, text: engine.getTextInCellByPath(found.sec, found.parent, path, 0, length) });
      }
    }
  }
  return paragraphs;
}

/**
 * record 번째 신고서의 자리들이 쪽의 어디에 있는지 구한다. 찾지 못한 자리는 뺀다.
 */
export function locateSpots(engine: SpotEngine, spots: FillSpot[], record: number): SpotRegion[] {
  const mine = spots.filter((spot) => spot.record === record);
  if (mine.length === 0) return [];
  const tables = readTables(engine, record);
  if (!tables) return [];
  let paragraphs: EnginePara[] | null = null;
  const used = new Set<string>();
  const byPara = new Map<number, EnginePara | null>();
  const regions: SpotRegion[] = [];

  for (const spot of mine) {
    if (!byPara.has(spot.para)) {
      const wanted = squeeze(spot.text);
      // 채울 때 적어 둔 주소로 문단을 찾는다. 글자가 다르면(엔진이 표를 다르게 읽었으면) 같은 글자의 문단을 문서 순서대로 짝짓는다.
      let found = spot.at ? readAt(engine, tables, spot.at) : null;
      if (!found || squeeze(found.text) !== wanted || used.has(found.path)) {
        paragraphs ??= readParagraphs(engine, tables);
        found = wanted ? paragraphs.find((para) => !used.has(para.path) && squeeze(para.text) === wanted) ?? null : null;
      }
      if (found) used.add(found.path);
      byPara.set(spot.para, found);
    }
    const para = byPara.get(spot.para);
    if (!para) continue;
    try {
      const cursor = (offset: number): CursorRect =>
        engine.getCursorRectByPath(para.sec, para.parent, para.path, charCount(para.text, mapOffset(spot.text, para.text, offset))) as CursorRect;
      const from = cursor(spot.start);
      const to = cursor(spot.end);
      const cell = para.nested ? from.cellBounds : undefined;
      let x = from.x;
      let y = from.y;
      let right = to.x;
      let bottom = from.y + from.height;
      if (Math.abs(to.y - from.y) > 1) {
        // 줄이 넘어갔다 — 칸 안이면 칸 너비로, 아니면 첫 줄부터 끝 줄까지 감싼다.
        x = cell ? cell.x + PAD_X : Math.min(from.x, to.x);
        right = cell ? cell.x + cell.w - PAD_X : Math.max(from.x, to.x);
        bottom = to.y + to.height;
      }
      if (cell && CELL_WIDE.has(spot.key)) {
        x = cell.x + PAD_X * 2;
        y = cell.y + PAD_Y * 2;
        right = cell.x + cell.w - PAD_X * 2;
        bottom = cell.y + cell.h - PAD_Y * 2;
      } else if (cell && (ROW_WIDE.has(spot.key) || spot.start === spot.end)) {
        x = cell.x + PAD_X * 2;
        right = cell.x + cell.w - PAD_X * 2;
      }
      const width = Math.max(right - x, (MIN_WIDTHS[spot.key] ?? MIN_WIDTH) - PAD_X * 2);
      regions.push({
        key: spot.key,
        pageIndex: from.pageIndex,
        x: x - PAD_X,
        y: y - PAD_Y,
        width: width + PAD_X * 2,
        height: bottom - y + PAD_Y * 2,
      });
    } catch {
      // 엔진이 그 자리를 알려 주지 못하면 그 자리만 누를 수 없을 뿐이다.
    }
  }
  return regions;
}
