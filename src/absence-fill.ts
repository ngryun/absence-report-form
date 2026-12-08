/**
 * 결석신고서 양식(HWPX)의 본문 XML 에 입력값을 채워 넣는다.
 *
 * 양식에는 누름틀이 없고 빈칸이 공백 글자로만 되어 있다 ("제     학년     반     번").
 * 그래서 문단마다 글자를 읽어 정규식으로 빈칸 위치를 찾고, 빈칸 폭(굴림체는 고정폭 — 한글 2칸, 영문·숫자 1칸)에
 * 맞춰 값을 넣는다. 값이 빈칸보다 짧으면 남는 만큼 공백을 남겨 (인)·단위 글자의 자리가 움직이지 않게 한다.
 *
 * 이 파일은 브라우저 API 를 쓰지 않는다 — 테스트(Node)에서 그대로 돌린다.
 */

import { decodeBase64, pngSize } from './png.ts';

export type Timing = '' | 'before' | 'after';
export type Disposal = '' | 'return' | 'shred';
export type AbsenceType = '' | 'illness' | 'unexcused' | 'other' | 'excused';
export type ConfirmMethod = '' | 'phone' | 'visit' | 'other';

export interface AbsenceValues {
  /** 학년 · 반 · 번호 · 학생 성명 */
  grade: string;
  classNo: string;
  number: string;
  studentName: string;
  /** 「결석(하고자, 하였으므로)」 중 표시할 쪽. 비우면 표시하지 않는다. */
  timing: Timing;
  /** 결석 기간 (YYYY-MM-DD) 과 일수 */
  startDate: string;
  endDate: string;
  days: string;
  /** 결석내용 (병명 또는 사유) */
  reason: string;
  /** 증명서류 ㈎ 의사진단서·의견서, ㈏ 처방전·약봉투, ㈐ 기타(글자) */
  evidenceDoctor: boolean;
  evidencePharmacy: boolean;
  evidenceOther: string;
  /** 증명서류 처리방법 */
  disposal: Disposal;
  /** 제출일 · 보호자 성명 · 학교 이름 ("간성초등학교") */
  submitDate: string;
  guardianName: string;
  schoolName: string;
  /** 보호자 손서명 그림 (PNG 를 base64 로 적은 글자). 비면 서명 없음 — 「(인)」 자리에 그림으로 얹는다. */
  guardianSign: string;
  /** 담임교사 확인서 */
  absenceType: AbsenceType;
  teacherEvidence: string[];
  teacherEvidenceOther: string;
  confirmMethod: ConfirmMethod;
  confirmOther: string;
  confirmDate: string;
  confirmHour: string;
  confirmPerson: string;
  issueDate: string;
  issuer: string;
  teacherDate: string;
  teacherName: string;
  /** 괄호 안에 넣는 표시 글자 (기본 ○) */
  mark: string;
}

export const DEFAULT_MARK = '○';

export function emptyValues(): AbsenceValues {
  return {
    grade: '', classNo: '', number: '', studentName: '',
    timing: '',
    startDate: '', endDate: '', days: '',
    reason: '',
    evidenceDoctor: false, evidencePharmacy: false, evidenceOther: '',
    disposal: '',
    submitDate: '', guardianName: '', schoolName: '', guardianSign: '',
    absenceType: '',
    teacherEvidence: [], teacherEvidenceOther: '',
    confirmMethod: '', confirmOther: '', confirmDate: '', confirmHour: '', confirmPerson: '',
    issueDate: '', issuer: '',
    teacherDate: '', teacherName: '',
    mark: DEFAULT_MARK,
  };
}

/** 담임 확인서의 「증명서류」 줄에서 고를 수 있는 낱말 (양식에 적힌 순서). */
export const TEACHER_EVIDENCE_OPTIONS = ['진단서', '의견서', '처방전', '없음'] as const;

/** 양식에서 찾아 채우는 칸. 양식이 바뀌어 못 찾은 칸은 FillResult.missing 으로 알려 준다. */
export const FIELD_LABELS: Record<string, string> = {
  student: '학년·반·번호',
  name: '학생 성명',
  timing: '결석(하고자, 하였으므로)',
  start: '기간 시작일',
  end: '기간 종료일·일수',
  reason: '결석내용',
  evidenceDoctor: '증명서류 ㈎',
  evidencePharmacy: '증명서류 ㈏',
  evidenceOther: '증명서류 ㈐ 기타',
  disposal: '증명서류 처리방법',
  submitDate: '제출일',
  guardian: '보호자 성명',
  school: '학교장 귀하',
  absenceType: '결석종류',
  teacherEvidence: '담임 확인 증명서류',
  confirmMethod: '확인방법',
  confirmDetail: '확인 일시·대화자',
  issue: '증명서류 발행일·발행기관',
  teacherDate: '담임 확인일',
  teacher: '학급 담임 성명',
};

/** 양식의 칸은 아니지만 화면에 이름을 보여 줄 것들 */
const OTHER_LABELS: Record<string, string> = { guardianSign: '보호자 서명 그림' };
export const fieldLabel = (key: string): string => FIELD_LABELS[key] ?? OTHER_LABELS[key] ?? key;

/** preview: 미리보기 엔진이 읽을 줄 정보까지 적는다 · file: 한글에서 열 파일 (넘치는 문단의 줄 정보는 한글이 계산) */
export type FillMode = 'preview' | 'file';

export interface FillResult {
  sectionXml: string;
  headerXml: string;
  /** 양식에서 자리를 찾지 못한 칸 (FIELD_LABELS 의 키) */
  missing: string[];
  /** 글이 길어 글자 크기를 줄여 칸에 맞춘 곳 */
  shrunk: FieldNote[];
  /** 글자를 줄여도 줄이 넘쳐 칸(표)이 늘어나는 곳 — 양식이 한 쪽에 꽉 차 있어 다음 쪽으로 밀릴 수 있다 */
  overflow: FieldNote[];
  /** 본문에 넣은 그림(보호자 서명) — HWPX 의 BinData/ 와 목록(content.hpf)에 함께 실어야 한다 */
  images: FillImage[];
}

export interface FillImage {
  /** 본문이 가리키는 이름 (image1 …) — 파일은 BinData/<id>.png */
  id: string;
  data: Uint8Array;
}

/** 몇 번째 신고서(0부터)의 어느 칸(FIELD_LABELS 의 키)인지 */
export interface FieldNote { record: number; field: string }

// ---------------------------------------------------------------------------
// 글자 폭 · 빈칸 맞추기

/** 고정폭 글꼴(굴림체) 기준 글자 폭 — 영문·숫자·공백은 1칸, 한글·기호는 2칸. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch.codePointAt(0)! < 0x80 ? 1 : 2;
  return width;
}

/**
 * 폭이 `width` 칸인 빈칸에 값을 넣은 글자를 돌려준다. 값이 비면 빈칸 그대로.
 * - center: 가운데에 두고 남는 칸을 양쪽 공백으로 채운다 (홀수면 왼쪽에 한 칸 더).
 * - left: 한 칸 띄고 왼쪽에 붙인다.
 * `pad` 는 값이 빈칸보다 길 때에도 양쪽에 남길 최소 공백 수.
 */
export function fitBlank(value: string, width: number, align: 'center' | 'left' = 'center', pad = 0): string {
  const text = value.trim();
  if (!text) return ' '.repeat(width);
  const w = displayWidth(text);
  if (align === 'left') return ` ${text}${' '.repeat(Math.max(pad, width - w - 1))}`;
  const left = Math.max(pad, Math.ceil((width - w) / 2));
  const right = Math.max(pad, width - w - left);
  return `${' '.repeat(left)}${text}${' '.repeat(right)}`;
}

/** 'YYYY-MM-DD' → 연·월·일 (앞자리 0 없이). 날짜가 아니면 null. */
export function splitDate(value: string): { year: string; month: string; day: string } | null {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value.trim());
  if (!m) return null;
  return { year: m[1], month: String(Number(m[2])), day: String(Number(m[3])) };
}

// ---------------------------------------------------------------------------
// XML 글자 처리

const decodeXml = (s: string): string =>
  s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, name: string) => {
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return String.fromCodePoint(code);
  });

const encodeXml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** 문단 안의 전각 공백 컨트롤(<hp:fwSpace/>)을 글자 하나로 다루기 위한 자리표시 글자. */
const FW_SPACE = '　';

/** 한글 문서에 넣을 수 없는 제어 글자를 지우고 줄바꿈·탭은 공백으로 바꾼다. */
function cleanInput(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f　]/g, '').trim();
}

// ---------------------------------------------------------------------------
// 문단 모델 — 글자마다 글자모양(charPr) 번호를 들고 있다가 다시 run 으로 묶는다.

class Para {
  text = '';
  prs: string[] = [];
  /** 글자마다: 사용자가 적은 글인지 — 줄이 넘칠 때 이 글자들의 크기를 줄여 칸에 맞춘다. */
  fit: boolean[] = [];
  /** 이 문단이 맡은 칸 (FIELD_LABELS 의 키) */
  field = '';
  /** 문단 끝의 빈 run 이 가진 글자모양 — 문단 끝에 덧붙이는 글자는 이 모양을 따른다. */
  endPr: string | null = null;
  changed = false;

  replace(start: number, end: number, value: string, pr?: string, fit = false): void {
    if (this.text.slice(start, end) === value && pr === undefined) return;
    const style = pr ?? this.prs[start] ?? this.endPr ?? this.prs[start - 1] ?? '0';
    this.text = this.text.slice(0, start) + value + this.text.slice(end);
    this.prs.splice(start, end - start, ...Array.from({ length: value.length }, () => style));
    this.fit.splice(start, end - start, ...Array.from({ length: value.length }, () => fit));
    this.changed = true;
  }

  restyle(start: number, end: number, map: (pr: string) => string): void {
    for (let i = start; i < end; i += 1) this.prs[i] = map(this.prs[i]);
    this.changed = true;
  }

  runsXml(): string {
    let out = '';
    let i = 0;
    while (i < this.text.length) {
      let j = i + 1;
      while (j < this.text.length && this.prs[j] === this.prs[i]) j += 1;
      const body = this.text.slice(i, j).split(FW_SPACE).map(encodeXml).join('<hp:fwSpace/>');
      out += `<hp:run charPrIDRef="${this.prs[i]}"><hp:t>${body}</hp:t></hp:run>`;
      i = j;
    }
    const lastPr = this.prs[this.prs.length - 1];
    if (this.endPr !== null && this.endPr !== lastPr) out += `<hp:run charPrIDRef="${this.endPr}"/>`;
    if (!out) out = `<hp:run charPrIDRef="${this.endPr ?? '0'}"/>`;
    return out;
  }
}

/** 표가 들어 있지 않은 가장 안쪽 문단. */
const LEAF_PARA_RE = /<hp:p [^>]*>(?:(?!<hp:p |<hp:tbl )[\s\S])*?<\/hp:p>/g;
const RUN_RE = /<hp:run charPrIDRef="(\d+)"(?:\/>|>([\s\S]*?)<\/hp:run>)/y;
const TEXT_RE = /<hp:t\/>|<hp:t>([\s\S]*?)<\/hp:t>/y;

interface ParsedPara {
  open: string;
  para: Para;
  /** 문단모양 번호 */
  paraPr: string;
  /** 원본의 줄 나눔 정보(<hp:linesegarray>…) — 없으면 빈 글자 */
  lineseg: string;
}

/** 글자와 전각 공백만 든 문단을 읽는다. 다른 컨트롤이 있으면 건드리지 않도록 null. */
function parsePara(xml: string): ParsedPara | null {
  const open = /^<hp:p [^>]*>/.exec(xml)![0];
  const inner = xml.slice(open.length, xml.length - '</hp:p>'.length);
  const para = new Para();
  RUN_RE.lastIndex = 0;
  let pos = 0;
  for (;;) {
    RUN_RE.lastIndex = pos;
    const run = RUN_RE.exec(inner);
    if (!run) break;
    pos = RUN_RE.lastIndex;
    const pr = run[1];
    const body = run[2] ?? '';
    let text = '';
    let p = 0;
    while (p < body.length) {
      TEXT_RE.lastIndex = p;
      const t = TEXT_RE.exec(body);
      if (!t) return null;
      p = TEXT_RE.lastIndex;
      const raw = (t[1] ?? '').split('<hp:fwSpace/>');
      if (raw.some((part) => part.includes('<'))) return null;
      text += raw.map(decodeXml).join(FW_SPACE);
    }
    if (text) {
      para.text += text;
      for (let i = 0; i < text.length; i += 1) {
        para.prs.push(pr);
        para.fit.push(false);
      }
      para.endPr = null;
    } else {
      para.endPr = pr;
    }
  }
  const rest = inner.slice(pos);
  if (rest && !/^<hp:linesegarray>[\s\S]*<\/hp:linesegarray>$/.test(rest)) return null;
  return { open, para, paraPr: /paraPrIDRef="(\d+)"/.exec(open)?.[1] ?? '0', lineseg: rest };
}

// ---------------------------------------------------------------------------
// 글자모양 — 양식 header.xml 의 charPr 를 바탕으로 변형(기울임 없앰 · 선택 표시)을 만들어 쓴다.

interface CharMetric { height: number; ratioHangul: number; ratioLatin: number; spacingHangul: number; spacingLatin: number }
interface ParaMetric { indent: number; left: number; right: number; keepWord: boolean }

class CharStyles {
  private xml: string;
  private cache = new Map<string, string>();

  constructor(headerXml: string) {
    this.xml = headerXml;
  }

  get headerXml(): string {
    return this.xml;
  }

  private all(tag: 'charPr' | 'paraPr' = 'charPr'): Array<{ id: string; xml: string }> {
    return [...this.xml.matchAll(new RegExp(`<hh:${tag} id="(\\d+)"[\\s\\S]*?</hh:${tag}>`, 'g'))].map((m) => ({ id: m[1], xml: m[0] }));
  }

  /**
   * 양식의 모양(baseId)을 조금 바꾼 모양의 번호를 돌려준다. 같은 모양이 이미 있으면 그것을 쓰고,
   * 없으면 header.xml 의 목록 끝에 새로 넣는다.
   */
  private derive(baseId: string, kind: string, transform: (xml: string) => string, tag: 'charPr' | 'paraPr' = 'charPr'): string {
    const key = `${tag}:${kind}:${baseId}`;
    const cached = this.cache.get(key);
    if (cached) return cached;
    const list = this.all(tag);
    const base = list.find((item) => item.id === baseId);
    let id = baseId;
    if (base) {
      const open = `<hh:${tag}`;
      const strip = (xml: string): string => xml.replace(new RegExp(`^${open} id="\\d+"`), open);
      const wanted = strip(transform(base.xml));
      const same = list.find((item) => strip(item.xml) === wanted);
      if (same) {
        id = same.id;
      } else {
        id = String(Math.max(...list.map((item) => Number(item.id))) + 1);
        const group = tag === 'charPr' ? 'charProperties' : 'paraProperties';
        this.xml = this.xml
          .replace(`</hh:${group}>`, `${wanted.replace(open, `${open} id="${id}"`)}</hh:${group}>`)
          .replace(new RegExp(`<hh:${group} itemCnt="(\\d+)"`), (_, n: string) => `<hh:${group} itemCnt="${Number(n) + 1}"`);
      }
    }
    this.cache.set(key, id);
    return id;
  }

  private charMetrics = new Map<string, CharMetric>();
  private paraMetrics = new Map<string, ParaMetric>();

  /** 글자모양의 크기·장평·자간 (줄 나눔 계산용). */
  charMetric(id: string): CharMetric {
    let metric = this.charMetrics.get(id);
    if (!metric) {
      const xml = this.all().find((item) => item.id === id)?.xml ?? '';
      const num = (re: RegExp, fallback: number): number => Number(re.exec(xml)?.[1] ?? fallback);
      metric = {
        height: num(/ height="(\d+)"/, 1000),
        ratioHangul: num(/<hh:ratio hangul="(\d+)"/, 100),
        ratioLatin: num(/<hh:ratio [^>]*latin="(\d+)"/, 100),
        spacingHangul: num(/<hh:spacing hangul="(-?\d+)"/, 0),
        spacingLatin: num(/<hh:spacing [^>]*latin="(-?\d+)"/, 0),
      };
      this.charMetrics.set(id, metric);
    }
    return metric;
  }

  /** 문단모양의 들여쓰기·여백·줄 나눔 기준. */
  paraMetric(id: string): ParaMetric {
    let metric = this.paraMetrics.get(id);
    if (!metric) {
      const xml = new RegExp(`<hh:paraPr id="${id}"[\\s\\S]*?</hh:paraPr>`).exec(this.xml)?.[0] ?? '';
      const num = (name: string): number => Number(new RegExp(`<hc:${name} value="(-?\\d+)"`).exec(xml)?.[1] ?? 0);
      metric = {
        indent: num('intent'),
        left: num('left'),
        right: num('right'),
        keepWord: !/breakNonLatinWord="BREAK_WORD"/.test(xml),
      };
      this.paraMetrics.set(id, metric);
    }
    return metric;
  }

  /** 안내문(기울임)의 글자모양에서 기울임만 뺀 모양 — 실제로 적는 값에 쓴다. */
  plain(baseId: string): string {
    return this.derive(baseId, 'plain', (xml) => xml.replace('<hh:italic/>', ''));
  }

  /**
   * 양쪽 정렬 문단을 왼쪽 정렬로 바꾼 문단모양 — 양식 글자 뒤에 적은 글이 다음 줄로 넘어가면
   * 앞줄이 양쪽으로 당겨져 띄어쓰기가 벌어지기 때문에, 그런 문단에만 쓴다.
   */
  leftAligned(paraPrId: string): string {
    return this.derive(paraPrId, 'left', (xml) => xml.replace(/<hh:align horizontal="(?:JUSTIFY|DISTRIBUTE|DISTRIBUTE_SPACE)"/, '<hh:align horizontal="LEFT"'), 'paraPr');
  }

  /** 글자 크기만 바꾼 모양 (height: 1/100 pt). */
  sized(baseId: string, height: number): string {
    return this.derive(baseId, `size${height}`, (xml) => xml.replace(/ height="\d+"/, ` height="${height}"`));
  }

  /** 여러 낱말 가운데 고른 것을 나타내는 모양 — 진하게 + 밑줄. */
  chosen(baseId: string): string {
    return this.derive(baseId, 'chosen', (xml) => {
      let out = xml.replace(/<hh:underline type="[A-Z_]+"/, '<hh:underline type="BOTTOM"');
      if (!out.includes('<hh:bold/>')) out = out.replace('<hh:underline', '<hh:bold/><hh:underline');
      return out;
    });
  }
}

// ---------------------------------------------------------------------------
// 양식의 칸 찾기 · 채우기

interface FillContext {
  values: AbsenceValues;
  mode: FillMode;
  styles: CharStyles;
  found: Set<string>;
  /** 「2026년   월   일」 한 줄짜리 날짜 문단을 만난 횟수 (첫째 = 제출일, 둘째 = 담임 확인일) */
  dateLines: number;
  /** 글자 크기를 줄인 칸 · 줄여도 넘친 칸 */
  shrunk: Set<string>;
  overflow: Set<string>;
  /** 지금 채우는 문단이 든 표 칸의 남는 높이 */
  budget: CellBudget;
  /** 바깥 표 첫 칸의 글 영역이 종이에서 시작하는 자리 (서명 그림을 종이 기준으로 놓는 데 쓴다) */
  origin: PaperOrigin | null;
  /** 문서 전체에 넣은 그림 (여러 장이 번호를 나눠 쓴다) */
  images: FillImage[];
  /** 이 신고서의 바깥 표 뒤에 덧붙일 그림 XML */
  picture: string;
}

/** 넷째 값(fit)이 참이면 사용자가 적은 글 — 줄이 넘칠 때 크기를 줄일 수 있다. */
type GroupEdit = [group: number, value: string | null, pr?: string, fit?: boolean];

/**
 * 줄이 넘칠 때 차례로 해 보는 방법 [글자 크기 배율, 줄을 늘려도 되는지].
 * 조금 줄여 한 줄에 넣기 → (칸에 남는 높이가 있으면) 줄을 늘리기 → 더 줄이기 순서.
 */
const FIT_CANDIDATES: Array<[scale: number, wrap: boolean]> = [
  [0.9, false], [0.8, false], [1, true], [0.9, true], [0.8, true], [0.7, false], [0.7, true],
];
const MIN_SCALE = 0.7;

/** 표 칸 하나에 남아 있는 높이 (HWPUNIT) — 이만큼은 줄이 늘어도 칸(표)이 커지지 않는다. */
interface CellBudget { left: number }
/**
 * 칸이 이만큼(약 0.35mm) 늘어나는 것까지는 봐준다. 양식의 쪽 여유(약 1.2mm) 안이고,
 * 남는 높이를 셀 때 마지막 줄의 줄 간격까지 빼는 넉넉한 셈을 하고 있어서다.
 */
const GROW_TOLERANCE = 100;

/** 줄인 글자 크기 — 0.5pt 단위로 맞춘다. */
const scaledHeight = (height: number, scale: number): number => Math.max(100, Math.round(height * scale / 50) * 50);

/** 정규식 그룹이 문단 글자에서 차지하는 자리 [시작, 끝). */
function span(m: RegExpExecArray, group: number): [number, number] {
  const range = m.indices?.[group];
  if (!range) throw new Error(`양식 칸을 찾는 정규식에 그룹 ${group} 이 없습니다.`);
  return range;
}

/** 정규식 그룹 자리에 값을 넣는다. 오른쪽 그룹부터 바꿔 앞쪽 위치가 밀리지 않게 한다. */
function editGroups(para: Para, m: RegExpExecArray, edits: GroupEdit[]): void {
  const sorted = edits
    .filter(([, value]) => value !== null)
    .sort((a, b) => span(m, b[0])[0] - span(m, a[0])[0]);
  for (const [group, value, pr, fit] of sorted) {
    const [start, end] = span(m, group);
    para.replace(start, end, value!, pr, fit);
  }
}

const blankFill = (m: RegExpExecArray, group: number, value: string, align: 'center' | 'left' = 'center', pad = 0): string | null =>
  (value.trim() ? fitBlank(value, m[group].length, align, pad) : null);

const markFill = (m: RegExpExecArray, group: number, on: boolean, mark: string): string | null =>
  (on ? fitBlank(mark, m[group].length) : null);

/** 연도 자리 — 양식에 "2026" 이 적혀 있으면 그 글자를 바꾸고, 빈칸이면 폭에 맞춰 넣는다. */
const yearFill = (m: RegExpExecArray, group: number, year: string): string =>
  (/^\d+$/.test(m[group]) ? year : fitBlank(year, m[group].length));

const YEAR = String.raw`(\d{4}|\s+)`;

/**
 * 이름이 빈칸보다 길어 줄이 늘어난 만큼, 문단 앞의 자리 맞춤용 공백을 덜어 낸다 —
 * 뒤쪽의 「(인)」이 제자리에 있고 줄이 넘어가지 않게 (긴 외국어 이름 등).
 */
function trimLeading(para: Para, extra: number): void {
  const lead = /^ */.exec(para.text)![0].length;
  const cut = Math.min(Math.max(extra, 0), lead);
  if (cut > 0) para.replace(0, cut, '');
}

/** 양식에서 칸을 찾았음을 적어 둔다. */
function hit(ctx: FillContext, para: Para, field: string): void {
  ctx.found.add(field);
  para.field = field;
}

function fillPara(para: Para, ctx: FillContext): void {
  const v = ctx.values;
  const text = para.text;
  const mark = cleanInput(v.mark) || DEFAULT_MARK;
  let m: RegExpExecArray | null;

  // 제     학년     반     번
  if ((m = /^\s*제(\s+)학년(\s+)반(\s+)번\s*$/d.exec(text))) {
    hit(ctx, para, 'student');
    editGroups(para, m, [
      [1, blankFill(m, 1, cleanInput(v.grade))],
      [2, blankFill(m, 2, cleanInput(v.classNo))],
      [3, blankFill(m, 3, cleanInput(v.number))],
    ]);
    return;
  }

  // 성   명  ___
  if ((m = /^\s*성\s*명(\s*)$/d.exec(text))) {
    hit(ctx, para, 'name');
    const name = cleanInput(v.studentName);
    if (name) editGroups(para, m, [[1, `${m[1].length >= 2 ? m[1] : '  '}${name}`, undefined, true]]);
    return;
  }

  // 다음과 같은 사유로 결석(하고자, 하였으므로) 이에 결석계를 제출합니다.
  if ((m = /결석\((하고자),\s*(하였으므로)\)/d.exec(text))) {
    hit(ctx, para, 'timing');
    const group = v.timing === 'before' ? 1 : v.timing === 'after' ? 2 : 0;
    if (group) {
      const [start, end] = span(m, group);
      para.restyle(start, end, (pr) => ctx.styles.chosen(pr));
    }
    return;
  }

  // (시작)      년     월     일부터
  if ((m = new RegExp(String.raw`^${YEAR}년(\s+)월(\s+)일부터\s*$`, 'd').exec(text))) {
    hit(ctx, para, 'start');
    const date = splitDate(v.startDate);
    if (date) editGroups(para, m, [[1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]]);
    return;
  }

  // (종료)      년     월     일까지 (                일간)
  if ((m = new RegExp(String.raw`^${YEAR}년(\s+)월(\s+)일까지\s*\((\s+)일간\)\s*$`, 'd').exec(text))) {
    hit(ctx, para, 'end');
    const date = splitDate(v.endDate);
    const edits: GroupEdit[] = [[4, blankFill(m, 4, cleanInput(v.days))]];
    if (date) edits.push([1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]);
    editGroups(para, m, edits);
    return;
  }

  // (병명 또는 사유)
  if ((m = /^\s*(\(병명 또는 사유\))\s*$/d.exec(text))) {
    hit(ctx, para, 'reason');
    const reason = cleanInput(v.reason);
    if (reason) editGroups(para, m, [[1, reason, ctx.styles.plain(para.prs[span(m, 1)[0]]), true]]);
    return;
  }

  // ㈎ 의사진단서 또는 의견서[…] (     )
  if ((m = /의사진단서.*\((\s+)\)\s*$/d.exec(text))) {
    hit(ctx, para, 'evidenceDoctor');
    editGroups(para, m, [[1, markFill(m, 1, v.evidenceDoctor, mark)]]);
    return;
  }

  // ㈏ 병원처방전 또는 약봉투 (     )
  if ((m = /처방전 또는 약봉투\s*\((\s+)\)\s*$/d.exec(text))) {
    hit(ctx, para, 'evidencePharmacy');
    editGroups(para, m, [[1, markFill(m, 1, v.evidencePharmacy, mark)]]);
    return;
  }

  // ㈐ 기타 (                    )
  if ((m = /^\S?\s*기타\s*\((\s+)\)\s*$/d.exec(text))) {
    hit(ctx, para, 'evidenceOther');
    editGroups(para, m, [[1, blankFill(m, 1, cleanInput(v.evidenceOther), 'left', 1), undefined, true]]);
    return;
  }

  // 회수요청(    ), 파쇄요청(    )
  if ((m = /회수요청\s*\((\s+)\),\s*파쇄요청\s*\((\s+)\)/d.exec(text))) {
    hit(ctx, para, 'disposal');
    editGroups(para, m, [
      [1, markFill(m, 1, v.disposal === 'return', mark)],
      [2, markFill(m, 2, v.disposal === 'shred', mark)],
    ]);
    return;
  }

  // 2026년     월     일  — 첫째는 제출일, 둘째는 담임 확인일
  if ((m = new RegExp(String.raw`^\s*${YEAR}년(\s+)월(\s+)일\s*$`, 'd').exec(text))) {
    ctx.dateLines += 1;
    const key = ctx.dateLines === 1 ? 'submitDate' : ctx.dateLines === 2 ? 'teacherDate' : '';
    if (!key) return;
    hit(ctx, para, key);
    const date = splitDate(key === 'submitDate' ? v.submitDate : v.teacherDate);
    if (date) editGroups(para, m, [[1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]]);
    return;
  }

  // 보호자(법정대리인)                (인)
  if ((m = /보호자\(법정대리인\)(\s+)\(인\)/d.exec(text))) {
    hit(ctx, para, 'guardian');
    // 서명 그림은 「(인)」 위에 얹는다 — 이름이 그림에 가리지 않게 왼쪽으로 붙인다.
    const filled = blankFill(m, 1, cleanInput(v.guardianName), v.guardianSign ? 'left' : 'center', 1);
    editGroups(para, m, [[1, filled, undefined, true]]);
    if (filled) trimLeading(para, displayWidth(filled) - m[1].length);
    return;
  }

  // 간성초등학교장 귀하
  if ((m = /^\s*(\S.*학교장)\s*귀하\s*$/d.exec(text))) {
    hit(ctx, para, 'school');
    const school = cleanInput(v.schoolName).replace(/장$/, '');
    if (school && `${school}장` !== m[1]) editGroups(para, m, [[1, `${school}장`]]);
    return;
  }

  // 결석종류 : 질병(    ), 미인정(    ), 기타(    ), 출석인정(    )
  if ((m = /질병\s*\((\s+)\),\s*미인정\s*\((\s+)\),\s*기타\s*\((\s+)\),\s*출석인정\s*\((\s+)\)/d.exec(text))) {
    hit(ctx, para, 'absenceType');
    editGroups(para, m, [
      [1, markFill(m, 1, v.absenceType === 'illness', mark)],
      [2, markFill(m, 2, v.absenceType === 'unexcused', mark)],
      [3, markFill(m, 3, v.absenceType === 'other', mark)],
      [4, markFill(m, 4, v.absenceType === 'excused', mark)],
    ]);
    return;
  }

  // 증명서류 : 진단서, 의견서, 처방전, 기타(             ), 없음
  if ((m = /증명서류\s*:\s*(진단서),\s*(의견서),\s*(처방전),\s*기타\s*\((\s+)\),\s*(없음)/d.exec(text))) {
    hit(ctx, para, 'teacherEvidence');
    // 낱말 표시(글자모양만 바꿈)는 길이가 그대로라 먼저 하고, 그다음 기타 칸의 글자를 넣는다.
    for (const group of [1, 2, 3, 5]) {
      if (!v.teacherEvidence.includes(m[group])) continue;
      const [start, end] = span(m, group);
      para.restyle(start, end, (pr) => ctx.styles.chosen(pr));
    }
    editGroups(para, m, [[4, blankFill(m, 4, cleanInput(v.teacherEvidenceOther)), undefined, true]]);
    return;
  }

  // 확인방법 : ▪전화 연락 (     )  ▪가정 방문 (     )  ▪ 기타 (       )
  if ((m = /전화 연락\s*\((\s+)\)\s*\S?\s*가정 방문\s*\((\s+)\)\s*\S?\s*기타\s*\((\s+)\)/d.exec(text))) {
    hit(ctx, para, 'confirmMethod');
    const other = cleanInput(v.confirmOther);
    editGroups(para, m, [
      [1, markFill(m, 1, v.confirmMethod === 'phone', mark)],
      [2, markFill(m, 2, v.confirmMethod === 'visit', mark)],
      [3, v.confirmMethod === 'other' ? fitBlank(other || mark, m[3].length) : null, undefined, true],
    ]);
    return;
  }

  // (     월    일    시    대화자(학생과의 관계):                    )
  if ((m = /\((\s+)월(\s+)일(\s+)시\s+대화자\(학생과의 관계\)\s*:(\s+)\)/d.exec(text))) {
    hit(ctx, para, 'confirmDetail');
    const date = splitDate(v.confirmDate);
    const edits: GroupEdit[] = [
      [3, blankFill(m, 3, cleanInput(v.confirmHour))],
      [4, blankFill(m, 4, cleanInput(v.confirmPerson), 'left', 1), undefined, true],
    ];
    if (date) edits.push([1, blankFill(m, 1, date.month)], [2, blankFill(m, 2, date.day)]);
    editGroups(para, m, edits);
    return;
  }

  // ※ 증명서류 발행일: 2026년    월    일   발행기관:
  if ((m = new RegExp(String.raw`증명서류 발행일\s*:\s*${YEAR}년(\s+)월(\s+)일\s*발행기관\s*:\s*()$`, 'd').exec(text))) {
    hit(ctx, para, 'issue');
    const date = splitDate(v.issueDate);
    const issuer = cleanInput(v.issuer);
    const edits: GroupEdit[] = [];
    // 발행기관은 문단 끝의 빈 run(굵지 않은 글자모양)을 따른다.
    if (issuer) edits.push([4, issuer, para.endPr ?? para.prs[span(m, 1)[0]], true]);
    if (date) edits.push([1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]);
    editGroups(para, m, edits);
    return;
  }

  // 학급 담임                (인)
  if ((m = /학급 담임(\s+)\(인\)/d.exec(text))) {
    hit(ctx, para, 'teacher');
    const filled = blankFill(m, 1, cleanInput(v.teacherName), 'center', 1);
    editGroups(para, m, [[1, filled, undefined, true]]);
    if (filled) trimLeading(para, displayWidth(filled) - m[1].length);
  }
}

/** 안에 다른 표가 없는 가장 안쪽 표 칸. */
const LEAF_CELL_SRC = String.raw`<hp:tc [^>]*>(?:(?!<hp:tc |<hp:tbl )[\s\S])*?<\/hp:tc>`;
/** 가장 안쪽 표 칸, 또는 (그런 칸 밖의) 가장 안쪽 문단 — 문서에 나오는 순서대로. */
const CELL_OR_PARA_RE = new RegExp(`${LEAF_CELL_SRC}|${LEAF_PARA_RE.source}`, 'g');

/**
 * 표 칸에 남는 높이 = 칸 높이 − 위·아래 여백 − 지금 내용의 높이.
 * 내용의 높이는 마지막 줄의 줄 간격까지 넣어 넉넉하게 센다 (한글이 마지막 줄 간격을 치는지에 기대지 않으려고).
 */
function cellBudget(cellXml: string): CellBudget {
  const size = /<hp:cellSz width="\d+" height="(\d+)"\/>/.exec(cellXml);
  const margin = /<hp:cellMargin left="\d+" right="\d+" top="(\d+)" bottom="(\d+)"\/>/.exec(cellXml);
  const lines = [...cellXml.matchAll(new RegExp(LINESEG_RE.source, 'g'))];
  const last = lines[lines.length - 1];
  if (!size || !last) return { left: 0 };
  const content = Number(last[1]) + Number(last[2]) + Number(last[5]);
  const usable = Number(size[1]) - Number(margin?.[1] ?? 0) - Number(margin?.[2] ?? 0);
  return { left: Math.max(0, usable - content) + GROW_TOLERANCE };
}

/** 양식 본문 한 벌에 값을 채운다. */
function fillBody(bodyXml: string, ctx: FillContext): string {
  const fillOne = (xml: string): string => {
    const parsed = parsePara(xml);
    if (!parsed) return xml;
    fillPara(parsed.para, ctx);
    if (parsed.para.field === 'guardian' && ctx.values.guardianSign) ctx.picture = signaturePicture(parsed, ctx);
    if (!parsed.para.changed) return xml;
    // 줄 정보를 먼저 만든다 — 줄이 넘치면 여기서 글자 크기(글자모양)가 바뀐다.
    const lineseg = linesegXml(parsed, ctx);
    return `${parsed.open}${parsed.para.runsXml()}${lineseg}</hp:p>`;
  };
  return bodyXml.replace(CELL_OR_PARA_RE, (xml) => {
    if (xml.startsWith('<hp:tc ')) {
      ctx.budget = cellBudget(xml);
      return xml.replace(LEAF_PARA_RE, fillOne);
    }
    // 표 칸 밖(바깥 표의 큰 칸에 바로 놓인 문단) — 그 칸은 내용에 꼭 맞아 남는 높이가 없다.
    ctx.budget = { left: 0 };
    return fillOne(xml);
  });
}

// ---------------------------------------------------------------------------
// 보호자 서명 그림

/** 바깥 표 첫 칸의 글 영역 왼쪽 위 모서리 — 종이 왼쪽 위에서 잰 거리 (HWPUNIT). */
interface PaperOrigin { left: number; top: number }

/**
 * 종이 여백과 바깥 표의 여백으로 글 영역의 시작 자리를 구한다. 이 양식은 쪽 전체가 표 하나이고,
 * 보호자 줄은 그 표의 첫 칸에 바로 놓여 있어 「이 자리 + 줄 위치(lineseg)」가 종이에서의 자리다.
 */
function paperOrigin(sectionXml: string): PaperOrigin | null {
  const page = /<hp:pagePr [^>]*><hp:margin header="(\d+)" footer="\d+" gutter="\d+" left="(\d+)" right="\d+" top="(\d+)"/.exec(sectionXml);
  const table = /<hp:tbl [^>]*>(?:(?!<hp:tr>)[\s\S])*?<hp:outMargin left="\d+" right="\d+" top="(\d+)" bottom="\d+"\/><hp:inMargin left="(\d+)" right="\d+" top="(\d+)"/.exec(sectionXml);
  if (!page || !table) return null;
  return {
    left: Number(page[2]) + Number(table[2]),
    top: Number(page[3]) + Number(page[1]) + Number(table[1]) + Number(table[3]),
  };
}

/** 서명 그림이 들어갈 상자 (약 24.7 × 8.5mm) — 이 안에 비율을 지켜 넣는다. 줄 오른쪽 끝에 맞추면 「(인)」을 덮는다. */
const SIGN_BOX = { width: 7000, height: 2400 };
const SIGN_RIGHT_GAP = 150;
/** 그림 한 화소 = 75 HWPUNIT (96dpi) */
const PX = 75;

/**
 * 보호자 줄 오른쪽(「(인)」 자리)에 얹을 서명 그림의 XML 을 만든다. 넣지 못하면 빈 글자.
 *
 * 그림은 줄 높이를 건드리지 않게 「글 앞으로」 띄워, 바깥 표와 같은 문단에 종이 기준 위치로 놓는다
 * (미리보기 엔진이 표 칸 안의 뜬 그림을 내보낼 때 쓰는 모양과 같다).
 */
function signaturePicture(parsed: ParsedPara, ctx: FillContext): string {
  const line = LINESEG_RE.exec(parsed.lineseg);
  const data = decodeBase64(ctx.values.guardianSign);
  const natural = data && pngSize(data);
  if (!line || !ctx.origin || !data || !natural) return '';
  const [, vertpos, vertsize, , , , horzpos, horzsize] = line;
  const ratio = Math.min(SIGN_BOX.width / natural.width, SIGN_BOX.height / natural.height);
  const width = Math.max(1, Math.round(natural.width * ratio));
  const height = Math.max(1, Math.round(natural.height * ratio));
  const x = ctx.origin.left + Number(horzpos) + Number(horzsize) - SIGN_RIGHT_GAP - width;
  const y = Math.max(0, ctx.origin.top + Number(vertpos) + Math.round((Number(vertsize) - height) / 2));
  const n = ctx.images.length + 1;
  const id = `image${n}`;
  ctx.images.push({ id, data });
  // 한글이 그림을 저장하는 순서 그대로 적는다 (orgSz = 원본 크기, curSz = 보이는 크기, 그 비율이 scaMatrix).
  const nw = natural.width * PX;
  const nh = natural.height * PX;
  const scale = (shown: number, original: number): string => (shown / original).toFixed(6);
  return `<hp:pic id="${1900000000 + n}" zOrder="${10 + n}" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" href="" groupLevel="0" instid="${900000000 + n}" reverse="0">`
    + `<hp:offset x="0" y="0"/><hp:orgSz width="${nw}" height="${nh}"/><hp:curSz width="${width}" height="${height}"/>`
    + `<hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${Math.round(width / 2)}" centerY="${Math.round(height / 2)}" rotateimage="0"/>`
    + `<hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:scaMatrix e1="${scale(width, nw)}" e2="0" e3="0" e4="0" e5="${scale(height, nh)}" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>`
    + `<hc:img binaryItemIDRef="${id}" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>`
    + `<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="${nw}" y="0"/><hc:pt2 x="${nw}" y="${nh}"/><hc:pt3 x="0" y="${nh}"/></hp:imgRect>`
    + `<hp:imgClip left="0" right="${nw}" top="0" bottom="${nh}"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="${nw}" dimheight="${nh}"/><hp:effects/>`
    + `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>`
    + `<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="0" allowOverlap="1" holdAnchorAndSO="0" vertRelTo="PAPER" horzRelTo="PAPER" vertAlign="TOP" horzAlign="LEFT" vertOffset="${y}" horzOffset="${x}"/>`
    + '<hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:shapeComment>보호자 서명</hp:shapeComment></hp:pic>';
}

// ---------------------------------------------------------------------------
// 줄 나눔 — 값이 길어 한 줄을 넘으면 줄 정보(lineseg)를 다시 적어야 한다.

const LINESEG_RE = /<hp:lineseg textpos="\d+" vertpos="(\d+)" vertsize="(\d+)" textheight="(\d+)" baseline="(\d+)" spacing="(\d+)" horzpos="(\d+)" horzsize="(\d+)" flags="(\d+)"\/>/;
/** lineseg flags: 줄의 첫·마지막 조각(0x60000) + 들여쓰기 적용(0x100000) */
const SEG_LINE = 0x60000;
const SEG_INDENT = 0x100000;

/**
 * 글자가 바뀐 문단의 줄 정보를 만든다. 줄이 넘치면 먼저 사용자가 적은 글의 크기를 줄여 칸에 맞춰 본다.
 *
 * 한글 문서의 lineseg 는 줄 나눔 결과를 저장해 둔 것이고, 미리보기 엔진(rhwp)은 이것을 그대로 믿는다 —
 * 글자가 길어졌는데 줄 정보가 한 줄이면 칸 밖으로 한 줄로 삐져나온다. 그래서
 * - 한 줄에 들어가면 원본 줄 정보를 그대로 두고 (줄 높이·위치가 양식과 똑같이 유지된다),
 * - 넘치면 미리보기용은 줄 나눔을 직접 계산해 적고, 내려받는 파일은 줄 정보를 빼서 한글이 열 때 다시 계산하게 한다.
 *
 * 양식은 한 쪽에 꽉 차 있어 표가 한 줄만큼만 커져도 다음 쪽으로 밀린다. 그래서 줄이 늘어날 것 같으면
 * 글자를 조금 줄여 한 줄에 넣거나, 표 칸에 남는 높이(ctx.budget) 안에서만 줄을 늘린다.
 * 어떻게 해도 안 되면 ctx.overflow 에 적어 화면에서 알린다.
 */
function linesegXml(parsed: ParsedPara, ctx: FillContext): string {
  const { para } = parsed;
  const first = LINESEG_RE.exec(parsed.lineseg);
  if (!first) return '';
  const [raw, vertpos, vertsize, textheight, baseline, spacing, horzpos, horzsize, flags] = first;
  const metric = ctx.styles.paraMetric(parsed.paraPr);
  const measure = (scale: number): number[] => wrapLines(para, (i) => {
    const m = ctx.styles.charMetric(para.prs[i]);
    return scale !== 1 && para.fit[i] ? { ...m, height: scaledHeight(m.height, scale) } : m;
  }, metric, Number(horzsize));

  // 문단 글자가 모두 사용자가 적은 글이면 글자를 줄일 때 줄 높이도 같이 줄어든다.
  // 양식 글자(원래 크기)가 섞여 있으면 줄 높이는 그대로다.
  const canShrink = para.fit.includes(true);
  const whole = canShrink && para.fit.every((fit, i) => fit || para.text[i] === ' ');
  const fitHeight = canShrink ? ctx.styles.charMetric(para.prs[para.fit.indexOf(true)]).height : 0;
  const lineScaleAt = (scale: number): number => (whole && scale !== 1 ? scaledHeight(fitHeight, scale) / fitHeight : 1);
  const pitch = Number(vertsize) + Number(spacing);
  /** 양식(한 줄)보다 늘어나는 높이 */
  const growth = (lines: number, scale: number): number => Math.round(lines * pitch * lineScaleAt(scale)) - pitch;

  let starts = measure(1);
  let scale = 1;
  if (starts.length > 1) {
    let fits = false;
    for (const [candidate, wrap] of canShrink ? FIT_CANDIDATES : [[1, true] as [number, boolean]]) {
      const lines = measure(candidate);
      if (lines.length === 1 || (wrap && growth(lines.length, candidate) <= ctx.budget.left)) {
        scale = candidate;
        starts = lines;
        fits = true;
        break;
      }
    }
    if (!fits) {
      // 어떻게 해도 넘친다 — 표가 가장 덜 늘어나게 가장 작은 글자로 둔다.
      ctx.overflow.add(para.field);
      if (canShrink) {
        scale = MIN_SCALE;
        starts = measure(scale);
      }
    }
    ctx.budget.left -= Math.max(0, growth(starts.length, scale));
  }

  const lineScale = lineScaleAt(scale);
  if (scale !== 1) {
    ctx.shrunk.add(para.field);
    para.prs = para.prs.map((pr, i) => (para.fit[i] ? ctx.styles.sized(pr, scaledHeight(ctx.styles.charMetric(pr).height, scale)) : pr));
  }
  const size = (value: string): number => Math.round(Number(value) * lineScale);

  if (starts.length <= 1 && lineScale === 1) return `<hp:linesegarray>${raw}</hp:linesegarray>`;
  // 양식 글자 뒤에 적은 글이 다음 줄로 넘어갔다 — 앞줄의 띄어쓰기가 벌어지지 않게 왼쪽 정렬로.
  if (starts.length > 1 && !whole) {
    parsed.open = parsed.open.replace(/paraPrIDRef="\d+"/, `paraPrIDRef="${ctx.styles.leftAligned(parsed.paraPr)}"`);
  }
  if (starts.length > 1 && ctx.mode === 'file') return '';
  const linePitch = size(vertsize) + size(spacing);
  const firstFlags = Number(flags);
  const restFlags = metric.indent < 0 ? SEG_LINE | SEG_INDENT : SEG_LINE;
  const segs = starts.map((textpos, line) =>
    `<hp:lineseg textpos="${textpos}" vertpos="${Number(vertpos) + line * linePitch}" vertsize="${size(vertsize)}" textheight="${size(textheight)}"`
    + ` baseline="${size(baseline)}" spacing="${size(spacing)}" horzpos="${horzpos}" horzsize="${horzsize}" flags="${line === 0 ? firstFlags : restFlags}"/>`);
  return `<hp:linesegarray>${segs.join('')}</hp:linesegarray>`;
}

/** 줄마다 첫 글자의 위치를 돌려준다 (한 줄이면 [0]). 글꼴은 고정폭(굴림체)으로 보고 폭을 잰다. */
function wrapLines(para: Para, metricAt: (index: number) => CharMetric, metric: ParaMetric, lineWidth: number): number[] {
  const text = para.text;
  const body = lineWidth - metric.left - metric.right;
  const firstWidth = body - Math.max(metric.indent, 0);
  const restWidth = body - Math.max(-metric.indent, 0);
  const starts = [0];
  let avail = firstWidth;
  let x = 0;
  /** 이 줄에서 다음 줄로 넘길 수 있는 가장 가까운 자리 (낱말의 첫 글자) 와 거기서부터의 폭 */
  let wordStart = 0;
  let wordWidth = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    const size = ch.length;
    const m = metricAt(i);
    const wide = cp >= 0x80;
    const w = m.height * (wide ? m.ratioHangul : m.ratioLatin) / 100 * (wide ? 1 : 0.5)
      + m.height * (wide ? m.spacingHangul : m.spacingLatin) / 100;
    const space = ch === ' ' || ch === FW_SPACE;
    if (space) {
      // 줄 끝의 공백은 줄 밖으로 나가도 된다.
      x += w;
      wordStart = i + size;
      wordWidth = 0;
      i += size;
      continue;
    }
    // 한글은 낱말(어절) 단위로 넘기거나 글자 단위로 넘긴다 — 영문·숫자는 늘 낱말 단위.
    const breakable = !metric.keepWord && wide;
    if (breakable) {
      wordStart = i;
      wordWidth = 0;
    }
    if (x + w > avail + 0.5 && i > starts[starts.length - 1]) {
      const lineStart = starts[starts.length - 1];
      if (wordStart > lineStart) {
        starts.push(wordStart);
        x = wordWidth;
      } else {
        // 한 낱말이 한 줄보다 길면 글자에서 끊는다.
        starts.push(i);
        x = 0;
        wordStart = i;
        wordWidth = 0;
      }
      avail = restWidth;
    }
    x += w;
    wordWidth += w;
    i += size;
  }
  return starts;
}

const SECTION_RE = /^([\s\S]*?<hs:sec [^>]*>)([\s\S]*)(<\/hs:sec>\s*)$/;
/** 구역 설정(쪽 크기·단)이 든 run — 문서의 첫 문단에만 있어야 한다. */
const SEC_PR_RUN_RE = /<hp:run charPrIDRef="\d+"><hp:secPr[\s\S]*?<\/hp:secPr>(?:<hp:ctrl><hp:colPr[^>]*\/><\/hp:ctrl>)?<\/hp:run>/;

/**
 * 양식에 값을 채운 본문·머리 XML 을 만든다. 신고서가 여러 장이면 한 장씩 쪽을 나눠 이어 붙인다.
 */
export function fillAbsenceReport(
  sectionXml: string, headerXml: string, records: AbsenceValues[], mode: FillMode = 'file',
): FillResult {
  const parts = SECTION_RE.exec(sectionXml);
  if (!parts) throw new Error('결석신고서 양식의 본문(section0.xml)을 읽지 못했습니다.');
  const [, head, body, tail] = parts;
  const styles = new CharStyles(headerXml);
  const found = new Set<string>();
  const shrunk: FieldNote[] = [];
  const overflow: FieldNote[] = [];
  const list = records.length > 0 ? records : [emptyValues()];
  const origin = paperOrigin(sectionXml);
  const images: FillImage[] = [];
  let unplacedSign = false;
  const pages = list.map((values, index) => {
    const ctx: FillContext = {
      values, mode, styles, found, dateLines: 0, shrunk: new Set(), overflow: new Set(), budget: { left: 0 }, origin, images, picture: '',
    };
    let filled = fillBody(body, ctx);
    for (const field of ctx.shrunk) shrunk.push({ record: index, field });
    for (const field of ctx.overflow) overflow.push({ record: index, field });
    // 서명 그림은 바깥 표 바로 뒤(같은 문단)에 둔다.
    const tableEnd = filled.lastIndexOf('</hp:tbl>');
    if (ctx.picture && tableEnd >= 0) {
      const at = tableEnd + '</hp:tbl>'.length;
      filled = filled.slice(0, at) + ctx.picture + filled.slice(at);
    } else if (values.guardianSign) {
      unplacedSign = true;
    }
    if (index === 0) return filled;
    // 둘째 장부터: 구역 설정은 빼고, 쪽을 나누고, 표 id 가 겹치지 않게 한다.
    return filled
      .replace(SEC_PR_RUN_RE, '')
      .replace(/^(<hp:p [^>]*?)pageBreak="0"/, '$1pageBreak="1"')
      .replace(/<hp:tbl id="(\d+)"/g, (_, id: string) => `<hp:tbl id="${Number(id) + index * 16}"`);
  });
  return {
    sectionXml: `${head}${pages.join('')}${tail}`,
    headerXml: styles.headerXml,
    missing: [...Object.keys(FIELD_LABELS).filter((key) => !found.has(key)), ...(unplacedSign ? ['guardianSign'] : [])],
    shrunk,
    overflow,
    images,
  };
}

/** 양식에 적힌 학교 이름 ("간성초등학교장 귀하" → "간성초등학교"). 못 찾으면 빈 글자. */
export function templateSchoolName(sectionXml: string): string {
  for (const match of sectionXml.matchAll(LEAF_PARA_RE)) {
    const parsed = parsePara(match[0]);
    const m = parsed && /^\s*(\S.*학교)장\s*귀하\s*$/.exec(parsed.para.text);
    if (m) return m[1];
  }
  return '';
}

/** 채운 본문의 글자만 뽑는다 (HWPX 의 Preview/PrvText.txt 와 테스트용). */
export function sectionPlainText(sectionXml: string): string {
  const lines: string[] = [];
  for (const match of sectionXml.matchAll(LEAF_PARA_RE)) {
    const parsed = parsePara(match[0]);
    if (parsed) lines.push(parsed.para.text.replace(/　/g, ' '));
  }
  return lines.join('\n');
}
