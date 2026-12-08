/**
 * 결석신고서 양식(HWPX)의 본문 XML 에 입력값을 채워 넣는다.
 *
 * 양식에는 누름틀이 없고 빈칸이 공백 글자로만 되어 있다 ("제     학년     반     번").
 * 그래서 문단마다 글자를 읽어 정규식으로 빈칸 위치를 찾고, 빈칸 폭(굴림체는 고정폭 — 한글 2칸, 영문·숫자 1칸)에
 * 맞춰 값을 넣는다. 값이 빈칸보다 짧으면 남는 만큼 공백을 남겨 (인)·단위 글자의 자리가 움직이지 않게 한다.
 *
 * 이 파일은 브라우저 API 를 쓰지 않는다 — 테스트(Node)에서 그대로 돌린다.
 */

import { fontWidths } from './font-widths.ts';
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
  /** 증명서류 「없음」 — 그런 칸이 있는 양식에서만 쓴다 */
  evidenceNone: boolean;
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
  /** 담임의견 — 그런 칸이 있는 양식에서만 쓴다 */
  teacherOpinion: string;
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
    evidenceDoctor: false, evidencePharmacy: false, evidenceOther: '', evidenceNone: false,
    disposal: '',
    submitDate: '', guardianName: '', schoolName: '', guardianSign: '',
    absenceType: '',
    teacherEvidence: [], teacherEvidenceOther: '',
    confirmMethod: '', confirmOther: '', confirmDate: '', confirmHour: '', confirmPerson: '',
    issueDate: '', issuer: '',
    teacherDate: '', teacherName: '', teacherOpinion: '',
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
  evidenceDoctor: '증명서류 진단서·의견서',
  evidencePharmacy: '증명서류 처방전·약봉투',
  evidenceOther: '증명서류 기타',
  evidenceNone: '증명서류 없음',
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
  teacherOpinion: '담임의견',
};

/** 어느 학교 양식에나 있어야 하는 칸 — 이것을 못 찾으면 양식을 잘못 읽은 것이다. (나머지는 학교마다 있기도 없기도 하다.) */
export const CORE_FIELDS = ['student', 'name', 'start', 'end', 'reason', 'submitDate', 'guardian', 'school'] as const;

/** 양식의 칸은 아니지만 화면에 이름을 보여 줄 것들 */
const OTHER_LABELS: Record<string, string> = { guardianSign: '보호자 서명 그림' };
export const fieldLabel = (key: string): string => FIELD_LABELS[key] ?? OTHER_LABELS[key] ?? key;

/** preview: 미리보기 엔진이 읽을 줄 정보까지 적는다 · file: 한글에서 열 파일 (넘치는 문단의 줄 정보는 한글이 계산) */
export type FillMode = 'preview' | 'file';

export interface FillResult {
  sectionXml: string;
  headerXml: string;
  /** 양식에서 찾은 칸 (FIELD_LABELS 의 키) — 학교마다 있는 칸이 다르다 */
  fields: string[];
  /** 어느 양식에나 있어야 하는데(CORE_FIELDS) 자리를 찾지 못한 칸 */
  missing: string[];
  /** 글이 길어 글자 크기를 줄여 칸에 맞춘 곳 */
  shrunk: FieldNote[];
  /** 글자를 줄여도 줄이 넘쳐 칸(표)이 늘어나는 곳 — 양식이 한 쪽에 꽉 차 있어 다음 쪽으로 밀릴 수 있다 */
  overflow: FieldNote[];
  /** 본문에 넣은 그림(보호자 서명) — HWPX 의 BinData/ 와 목록(content.hpf)에 함께 실어야 한다 */
  images: FillImage[];
  /** 미리보기에서 눌러 고칠 수 있는 자리 — 문서에 나오는 순서대로 */
  spots: FillSpot[];
}

/**
 * 미리보기에서 눌러 고칠 수 있는 자리. 채운 뒤의 문단 글자(text)에서 [start, end) 가 그 자리다.
 * key 는 폼의 칸 이름이고, 여럿 중 하나를 고르는 칸은 「칸:값」(예: timing:before)이다.
 */
export interface FillSpot {
  /** 몇 번째 신고서(0부터)인지 */
  record: number;
  /** 그 신고서에서 자리가 있는 문단의 순번 — 같은 문단의 자리끼리 묶는다 */
  para: number;
  key: string;
  text: string;
  start: number;
  end: number;
  /** 그 신고서의 가장 안쪽 문단 가운데 몇째인지 (문서 순서) */
  leaf: number;
  /** 그 문단의 주소 — 표 밖의 문단이면 null */
  at: SpotAddress | null;
}

/** 문단의 주소: 그 신고서의 몇째 표(0 = 바깥 표, 문서 순서)의 몇째 칸의 몇째 문단인지. */
export interface SpotAddress { table: number; cell: number; para: number }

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
  /** 미리보기에서 눌러 고칠 수 있는 자리 — 글자를 바꿔 넣으면 따라 움직인다 */
  marks: Array<{ key: string; start: number; end: number }> = [];

  mark(key: string, start: number, end: number): void {
    if (start >= 0 && end >= start) this.marks.push({ key, start, end });
  }

  replace(start: number, end: number, value: string, pr?: string, fit = false): void {
    if (this.text.slice(start, end) === value && pr === undefined) return;
    const delta = value.length - (end - start);
    for (const mark of this.marks) {
      // 바꾼 자리 뒤의 점은 밀리고, 바꾼 자리 안의 점은 그 자리의 처음(시작점)·끝(끝점)으로 간다.
      if (mark.start >= end) mark.start += delta;
      else if (mark.start > start) mark.start = start;
      if (mark.end >= end && mark.end > start) mark.end += delta;
      else if (mark.end > start) mark.end = start + value.length;
    }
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

interface CharMetric {
  height: number; ratioHangul: number; ratioLatin: number; spacingHangul: number; spacingLatin: number;
  /** 글꼴의 폭 표 (1em = 1000) — ascii: 영문·숫자·기호, wide: 그 밖의 글자 가운데 1em 이 아닌 것. 모르는 글꼴이면 null. */
  ascii: readonly number[] | null;
  wide: Readonly<Record<string, number>> | null;
}

/** 글자 하나의 폭 (HWPUNIT). 폭 표가 없는 글꼴은 고정폭(영문·숫자 0.5em, 그 밖 1em)으로 본다. */
function charAdvance(cp: number, m: CharMetric): number {
  const wide = cp >= 0x80;
  const em = wide ? (m.wide?.[String.fromCodePoint(cp)] ?? 1000) : (m.ascii?.[cp - 32] ?? 500);
  return m.height * (wide ? m.ratioHangul : m.ratioLatin) / 100 * em / 1000
    + m.height * (wide ? m.spacingHangul : m.spacingLatin) / 100;
}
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
  private faces: Record<string, Map<string, string>> | null = null;

  /** 글꼴 번호의 이름 (언어 묶음별: HANGUL · LATIN …). */
  private face(lang: string, id: string): string {
    if (!this.faces) {
      this.faces = {};
      for (const group of this.xml.matchAll(/<hh:fontface lang="(\w+)"[^>]*>([\s\S]*?)<\/hh:fontface>/g)) {
        this.faces[group[1]] = new Map([...group[2].matchAll(/<hh:font id="(\d+)" face="([^"]*)"/g)].map((font) => [font[1], font[2]] as [string, string]));
      }
    }
    return this.faces[lang]?.get(id) ?? '';
  }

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
        ascii: null,
        wide: null,
      };
      const fonts = /<hh:fontRef hangul="(\d+)" latin="(\d+)"/.exec(xml);
      if (fonts) {
        metric.ascii = fontWidths(this.face('LATIN', fonts[2]))?.ascii ?? null;
        metric.wide = fontWidths(this.face('HANGUL', fonts[1]))?.wide ?? null;
      }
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

  /** 문단의 가로 맞춤 (LEFT · CENTER · RIGHT · JUSTIFY …). */
  paraAlign(id: string): string {
    const xml = new RegExp(`<hh:paraPr id="${id}"[\\s\\S]*?</hh:paraPr>`).exec(this.xml)?.[0] ?? '';
    return /<hh:align horizontal="(\w+)"/.exec(xml)?.[1] ?? 'JUSTIFY';
  }

  /** 가로 맞춤만 왼쪽으로 바꾼 문단모양 — 안내 글자가 오른쪽에 놓인 칸에 글을 적을 때 쓴다. */
  forcedLeft(paraPrId: string): string {
    return this.derive(paraPrId, 'forcedLeft', (xml) => xml.replace(/<hh:align horizontal="\w+"/, '<hh:align horizontal="LEFT"'), 'paraPr');
  }

  /** 안내문(기울임 · 흐린 글자색)의 글자모양에서 기울임을 빼고 글자색을 검정으로 한 모양 — 실제로 적는 값에 쓴다. */
  plain(baseId: string): string {
    return this.derive(baseId, 'plain', (xml) => xml.replace('<hh:italic/>', '').replace(/textColor="#\w+"/, 'textColor="#000000"'));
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
//
// 학교마다 양식의 문구와 틀이 조금씩 다르다. 그래서 「이 학교는 몇째 줄」처럼 자리를 외우지 않고
// 문단의 글자 모양으로 칸을 알아본다 — 같은 뜻의 칸이면 여러 모양을 받는다:
//   · 고르는 칸: 「질병(   )」처럼 뒤 괄호에 표시 / 「[   ] 질병」처럼 앞 대괄호에 표시
//   · 날짜: 「2026년   월   일」 / 「20   년   월   일」 / 「   년   월   일」
//   · 빈칸뿐인 칸(결석내용·증명서류·담임의견): 옆 칸이나 윗줄의 이름표로 알아본다
// 새 학교 양식이 여기서 못 알아보는 모양을 쓰면 tools/add-template.mjs 가 「못 찾은 칸」으로 알려 준다.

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
  /** 몇 번째 신고서인지 · 눌러 고칠 자리 모음 · 이 신고서에서 자리가 있는 문단을 센 수 */
  record: number;
  spots: FillSpot[];
  spotParas: number;
  /** 이 신고서의 바깥 표 뒤에 덧붙일 그림 XML */
  picture: string;
  /** 지금 읽는 곳 — 보호자가 적는 위쪽인지, 「○○학교장 귀하」 아래의 담임교사 확인서인지 */
  part: 'guardian' | 'teacher';
  /** 바로 앞에서 알아본 칸 — 홀로 있는 「기타(   )」가 어느 묶음의 것인지 가린다 */
  lastField: string;
  /** 바로 앞 표 칸의 글자 (공백 없이) — 이름표 옆의 빈칸을 알아보는 데 쓴다 */
  label: string;
  /** 확인방법이 줄마다 칸으로 나뉜 양식에서 지금 읽는 줄 */
  confirmRow: '' | 'visit' | 'phone' | 'other';
  /** 칸의 모양으로 정한 이 문단의 쓰임 — 빈 문단은 글자로 알아볼 수 없다 */
  role: string;
  /** 그 쓰임을 정해 준 이름표의 글자모양 (없으면 빈 글자) — 이름표 아랫줄에 적는 글은 이름표의 크기를 따른다 */
  rolePr: string;
  /** 이 신고서에서 지금까지 지나온 가장 안쪽 문단의 수 (자리의 주소를 찾는 데 쓴다) */
  leaf: number;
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

/**
 * 표 칸 하나에 남아 있는 높이 (HWPUNIT) — 이만큼은 줄이 늘어도 칸(표)이 커지지 않는다.
 *
 * 쪽 아래에 여백이 남는 양식이라도 표를 늘려 가며 적지는 않는다. 미리보기 엔진은 바깥 칸에 놓인 문단의 자리를
 * 양식에 적힌 줄 정보 그대로 쓰기 때문에, 안쪽 표가 늘어나도 그 아래 줄(보호자 줄 등)을 밀어 내리지 않는다 —
 * 한글은 밀어 내리므로 미리보기와 파일이 달라지고, 종이 기준으로 놓는 서명 그림도 어긋난다.
 */
interface CellBudget { left: number }
/** 칸이 이만큼(약 0.1mm) 늘어나는 것까지는 봐준다 — 줄 높이를 반올림하며 생기는 차이다. */
const GROW_TOLERANCE = 30;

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

/**
 * 연도 자리 — 양식에 "2026" 이 적혀 있으면 그 글자를 바꾸고, "20    " 이면 뒤 두 자리를 이어 적고,
 * 빈칸이면 폭에 맞춰 넣는다.
 */
function yearFill(m: RegExpExecArray, group: number, year: string): string {
  const blank = m[group];
  if (/^\d+$/.test(blank)) return year;
  if (blank.startsWith('20')) return `${year}${blank.length > 5 ? ' ' : ''}`;
  return fitBlank(year, blank.length);
}

const YEAR = String.raw`(\d{4}|20\s+|\s+)`;

/**
 * 이름이 빈칸보다 길어 줄이 늘어난 만큼, 문단 앞의 자리 맞춤용 공백을 덜어 낸다 —
 * 뒤쪽의 「(인)」이 제자리에 있고 줄이 넘어가지 않게 (긴 외국어 이름 등).
 */
function trimLeading(para: Para, extra: number): void {
  const lead = /^ */.exec(para.text)![0].length;
  const cut = Math.min(Math.max(extra, 0), lead);
  if (cut > 0) para.replace(0, cut, '');
}

/** 「이름( 빈칸 )」 한 덩이의 자리 — 이름의 첫 글자부터 닫는 괄호까지. */
function itemSpan(text: string, label: string, blank: [number, number]): [number, number] {
  const start = text.lastIndexOf(label, blank[0]);
  const close = text.indexOf(')', blank[1]);
  return [start < 0 ? blank[0] : start, close < 0 ? blank[1] : close + 1];
}

/** 앞뒤 공백을 뺀 문단 전체의 자리. */
function wholeSpan(text: string): [number, number] {
  const lead = /^\s*/.exec(text)![0].length;
  return [lead, Math.max(lead, text.trimEnd().length)];
}

/** 양식에서 칸을 찾았음을 적어 둔다. */
function hit(ctx: FillContext, para: Para, field: string): void {
  ctx.found.add(field);
  ctx.lastField = field;
  para.field = field;
}

const squeeze = (text: string): string => text.replace(/[\s　]+/g, '');

/** 고르는 칸 하나 — 이름과, 표시를 넣을 빈칸의 자리, 누를 자리(이름과 빈칸 전체). */
interface CheckItem { name: string; blank: [number, number]; item: [number, number] }

/** 「이름( 빈칸 )」 또는 「[ 빈칸 ] 이름」 꼴의 고르는 칸을 문단에서 모두 찾는다 (names: 이름들의 정규식). */
function checkItems(text: string, names: string): CheckItem[] {
  const items: CheckItem[] = [];
  for (const m of text.matchAll(new RegExp(String.raw`(${names})\s*\((\s+)\)`, 'gd'))) {
    items.push({ name: squeeze(m[1]), blank: m.indices![2] as [number, number], item: [m.index, m.index + m[0].length] });
  }
  for (const m of text.matchAll(new RegExp(String.raw`\[(\s+)\]\s*(${names})`, 'gd'))) {
    items.push({ name: squeeze(m[2]), blank: m.indices![1] as [number, number], item: [m.index, m.index + m[0].length] });
  }
  return items.sort((a, b) => a.blank[0] - b.blank[0]);
}

/** 고른 칸의 빈칸에 표시 글자를 넣는다 — 뒤쪽 칸부터 바꿔 앞쪽 자리가 밀리지 않게. */
function markItems(para: Para, items: CheckItem[], on: (item: CheckItem) => boolean, mark: string): void {
  for (const item of [...items].sort((a, b) => b.blank[0] - a.blank[0])) {
    if (on(item)) para.replace(item.blank[0], item.blank[1], fitBlank(mark, item.blank[1] - item.blank[0]));
  }
}

/** 줄 끝 괄호나 줄 앞 대괄호의 빈칸 — 「… (   )」 / 「[   ] …」 */
const lineBlank = (text: string): RegExpExecArray | null => /\((\s+)\)\s*$/d.exec(text) ?? /^\s*\[(\s+)\]/d.exec(text);

const TYPE_NAMES = String.raw`질병|미인정|출석\s*인정|인정|기\s*타`;
const TYPE_KEYS: Record<string, AbsenceType> = { 질병: 'illness', 미인정: 'unexcused', 출석인정: 'excused', 인정: 'excused', 기타: 'other' };
const CONFIRM_ROWS: Record<string, 'visit' | 'phone' | 'other'> = { 가정방문: 'visit', 전화연락: 'phone', 기타: 'other' };

/** 확인방법이 줄마다 나뉜 양식에서, 확인한 때·대화자를 적을 줄 — 가정 방문을 골랐으면 그 줄, 아니면 전화 연락 줄. */
const confirmTargetRow = (values: AbsenceValues): 'visit' | 'phone' => (values.confirmMethod === 'visit' ? 'visit' : 'phone');

/** 이름과 그 뒤 「(서명 또는 인)」 사이의 틈 */
const SIGN_GAP = '   ';

function fillPara(parsed: ParsedPara, ctx: FillContext): void {
  const { para } = parsed;
  const v = ctx.values;
  const text = para.text;
  const mark = cleanInput(v.mark) || DEFAULT_MARK;
  let m: RegExpExecArray | null;

  // ── 아랫줄에 값을 적는 이름표 — 이 줄에는 아무것도 적지 않는다 ─────────────
  if (ctx.role === 'caption') return;

  // ── 「학급담임」 이름표 아랫줄에 따로 있는 「(서명 또는 인)」 — 이름을 그 앞에 적는다 ──
  if (ctx.role === 'teacherSign') {
    hit(ctx, para, 'teacher');
    const name = cleanInput(v.teacherName);
    const at = Math.max(0, text.search(/\S/));
    if (name) {
      // 이름은 이름표(「학급담임」)의 글자 크기로 적는다. 이 줄의 글자보다 크면 줄이 그만큼 높아지므로,
      // 칸에 그럴 높이가 남아 있을 때만 그렇게 한다.
      const own = para.prs[at] ?? para.endPr ?? '0';
      const rise = ctx.rolePr ? ctx.styles.charMetric(ctx.rolePr).height - ctx.styles.charMetric(own).height : -1;
      const pr = rise >= 0 && rise <= ctx.budget.left ? ctx.styles.plain(ctx.rolePr) : own;
      para.replace(at, at, `${name}${SIGN_GAP}`, pr, true);
    }
    para.mark('teacherName', ...wholeSpan(para.text));
    return;
  }

  // ── 빈칸뿐이라 칸의 모양으로 알아본 문단 ──────────────────────────────
  if (ctx.role === 'reason' || ctx.role === 'evidenceFree' || ctx.role === 'teacherOpinion' || ctx.role === 'confirmPerson') {
    const [field, key, value] = ({
      reason: ['reason', 'reason', v.reason],
      evidenceFree: ['evidenceOther', 'evidenceOther', v.evidenceOther],
      teacherOpinion: ['teacherOpinion', 'teacherOpinion', v.teacherOpinion],
      confirmPerson: ['confirmDetail', 'confirmPerson', v.confirmPerson],
    } as Record<string, [string, string, string]>)[ctx.role];
    hit(ctx, para, field);
    const filled = cleanInput(value);
    // 빈칸에 걸려 있던 안내문 글자모양(기울임)은 적는 글에 쓰지 않는다.
    const base = para.prs[0] ?? para.endPr;
    if (filled) para.replace(0, text.length, filled, base ? ctx.styles.plain(base) : undefined, true);
    para.mark(key, ...wholeSpan(para.text));
    return;
  }

  // 담임교사 확인서 — 여기부터는 담임이 적는 부분
  if (/^\s*담임\s*교사\s*확인서\s*$/.test(text)) {
    ctx.part = 'teacher';
    return;
  }

  // 제     학년     반     번   (반이 없는 학교, 성명이 같은 줄에 있는 학교도 있다)
  if ((m = /^\s*제(\s+)학년(?:(\s+)반)?(\s+)번(?:(\s+)성\s*명(?:\s*:)?(\s*))?\s*$/d.exec(text))) {
    hit(ctx, para, 'student');
    para.mark('grade', text.indexOf('제'), span(m, 1)[1] + 2);
    if (m[2] !== undefined) para.mark('classNo', span(m, 2)[0], span(m, 2)[1] + 1);
    para.mark('number', span(m, 3)[0], span(m, 3)[1] + 1);
    const edits: GroupEdit[] = [
      [1, blankFill(m, 1, cleanInput(v.grade))],
      [3, blankFill(m, 3, cleanInput(v.number))],
    ];
    if (m[2] !== undefined) edits.push([2, blankFill(m, 2, cleanInput(v.classNo))]);
    if (m[5] !== undefined) {
      ctx.found.add('name');
      para.mark('studentName', span(m, 4)[1], Math.max(span(m, 5)[1], span(m, 4)[1] + 1));
      const name = cleanInput(v.studentName);
      if (name) edits.push([5, `${m[5].length >= 2 ? m[5] : '  '}${name}`, undefined, true]);
    }
    editGroups(para, m, edits);
    return;
  }

  // 성   명  ___   (담임 확인서의 표에 있는 「성명」 이름표는 학생 성명 칸이 아니다)
  if (ctx.part === 'guardian' && (m = /^\s*성\s*명(?:\s*:)?(\s*)$/d.exec(text))) {
    hit(ctx, para, 'name');
    const name = cleanInput(v.studentName);
    if (name) editGroups(para, m, [[1, `${m[1].length >= 2 ? m[1] : '  '}${name}`, undefined, true]]);
    para.mark('studentName', ...wholeSpan(para.text));
    return;
  }

  // 다음과 같은 사유로 결석(하고자, 하였으므로) 이에 결석계를 제출합니다.
  if ((m = /결석\((하고자),\s*(하였으므로)\)/d.exec(text))) {
    hit(ctx, para, 'timing');
    para.mark('timing:before', ...span(m, 1));
    para.mark('timing:after', ...span(m, 2));
    const group = v.timing === 'before' ? 1 : v.timing === 'after' ? 2 : 0;
    if (group) {
      const [start, end] = span(m, group);
      para.restyle(start, end, (pr) => ctx.styles.chosen(pr));
    }
    return;
  }

  // (기간이 한 줄인 양식)   년   월   일부터    년   월   일까지 (   일간)
  if ((m = new RegExp(String.raw`^\s*?${YEAR}년(\s+)월(\s+)일부터\s+${YEAR}년(\s+)월(\s+)일까지\s*\((\s+)일간\)\s*$`, 'd').exec(text))) {
    hit(ctx, para, 'start');
    ctx.found.add('end');
    para.mark('startDate', span(m, 1)[0], text.indexOf('부터', span(m, 3)[1]) + 2);
    para.mark('endDate', span(m, 4)[0], text.indexOf('까지', span(m, 6)[1]) + 2);
    para.mark('days', text.lastIndexOf('(', span(m, 7)[0]), text.indexOf(')', span(m, 7)[1]) + 1);
    const from = splitDate(v.startDate);
    const to = splitDate(v.endDate);
    const edits: GroupEdit[] = [[7, blankFill(m, 7, cleanInput(v.days))]];
    if (from) edits.push([1, yearFill(m, 1, from.year)], [2, blankFill(m, 2, from.month)], [3, blankFill(m, 3, from.day)]);
    if (to) edits.push([4, yearFill(m, 4, to.year)], [5, blankFill(m, 5, to.month)], [6, blankFill(m, 6, to.day)]);
    editGroups(para, m, edits);
    return;
  }

  // (시작)      년     월     일부터
  if ((m = new RegExp(String.raw`^\s*?${YEAR}년(\s+)월(\s+)일부터\s*$`, 'd').exec(text))) {
    hit(ctx, para, 'start');
    const date = splitDate(v.startDate);
    if (date) editGroups(para, m, [[1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]]);
    para.mark('startDate', ...wholeSpan(para.text));
    return;
  }

  // (종료)      년     월     일까지 (                일간)
  if ((m = new RegExp(String.raw`^\s*?${YEAR}년(\s+)월(\s+)일까지\s*\((\s+)일간\)\s*$`, 'd').exec(text))) {
    hit(ctx, para, 'end');
    para.mark('endDate', span(m, 1)[0], text.indexOf('까지', span(m, 3)[1]) + 2);
    para.mark('days', text.lastIndexOf('(', span(m, 4)[0]), text.indexOf(')', span(m, 4)[1]) + 1);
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
    if (reason) {
      editGroups(para, m, [[1, reason, ctx.styles.plain(para.prs[span(m, 1)[0]]), true]]);
      // 안내 글자가 오른쪽·가운데에 놓인 양식 — 적은 글은 왼쪽부터 쓴다.
      const align = ctx.styles.paraAlign(parsed.paraPr);
      if (align === 'RIGHT' || align === 'CENTER') {
        const left = ctx.styles.forcedLeft(parsed.paraPr);
        parsed.open = parsed.open.replace(/paraPrIDRef="\d+"/, `paraPrIDRef="${left}"`);
        parsed.paraPr = left;
      }
    }
    para.mark('reason', ...wholeSpan(para.text));
    return;
  }

  // 결석종류 : 질병(   ), 미인정(   ), 기타(   ), 출석인정(   )  /  [  ] 질병  [  ] 미인정 …  /  칸마다 하나씩
  const types = checkItems(text, TYPE_NAMES);
  if (types.length > 0) {
    const alone = types.length === 1 && text.trim() === text.slice(types[0].item[0], types[0].item[1]).trim();
    const isType = types.some((item) => item.name === '질병')
      || (alone && (types[0].name !== '기타' || ctx.lastField === 'absenceType'));
    if (isType) {
      hit(ctx, para, 'absenceType');
      for (const item of types) para.mark(`absenceType:${TYPE_KEYS[item.name]}`, ...item.item);
      markItems(para, types, (item) => v.absenceType !== '' && TYPE_KEYS[item.name] === v.absenceType, mark);
      return;
    }
  }

  // ㈎ 의사진단서 또는 의견서[…] (     )   /   [   ] 의사진단서 또는 의견서[…]
  // 담임 확인서에 같은 줄이 또 있는 양식에서는 그쪽은 담임 확인 증명서류다.
  for (const [pattern, guardianKey, word] of [
    [/의사\s*진단서/, 'evidenceDoctor', '진단서'],
    [/처방전 또는 약봉투/, 'evidencePharmacy', '처방전'],
    [/^\s*\[\s+\]\s*없음\s*$/, 'evidenceNone', '없음'],
  ] as Array<[RegExp, 'evidenceDoctor' | 'evidencePharmacy' | 'evidenceNone', string]>) {
    if (!pattern.test(text) || !(m = lineBlank(text))) continue;
    if (ctx.part === 'teacher') {
      hit(ctx, para, 'teacherEvidence');
      const on = word === '진단서' ? v.teacherEvidence.includes('진단서') || v.teacherEvidence.includes('의견서') : v.teacherEvidence.includes(word);
      editGroups(para, m, [[1, markFill(m, 1, on, mark)]]);
      para.mark(`teacherEvidence:${word}`, ...wholeSpan(para.text));
    } else {
      hit(ctx, para, guardianKey);
      editGroups(para, m, [[1, markFill(m, 1, v[guardianKey], mark)]]);
      para.mark(guardianKey, ...wholeSpan(para.text));
    }
    return;
  }

  // [   ] 기타(               )  — 대괄호에 표시하고 괄호에 글을 적는다
  if ((m = /^\s*\[(\s+)\]\s*기타\s*\((\s+)\)\s*$/d.exec(text))) {
    const teacher = ctx.part === 'teacher';
    const other = cleanInput(teacher ? v.teacherEvidenceOther : v.evidenceOther);
    hit(ctx, para, teacher ? 'teacherEvidence' : 'evidenceOther');
    editGroups(para, m, [[1, markFill(m, 1, other !== '', mark)], [2, blankFill(m, 2, other, 'left', 1), undefined, true]]);
    para.mark(teacher ? 'teacherEvidenceOther' : 'evidenceOther', ...wholeSpan(para.text));
    return;
  }

  // ㈐ 기타 (                    )  — 확인방법 줄 아래에 홀로 있으면 확인방법의 기타다
  if ((m = /^\S?\s*기타\s*\((\s+)\)\s*$/d.exec(text))) {
    if (ctx.lastField === 'confirmMethod' || ctx.lastField === 'confirmDetail') {
      hit(ctx, para, 'confirmMethod');
      const other = cleanInput(v.confirmOther);
      editGroups(para, m, [[1, v.confirmMethod === 'other' ? fitBlank(other || mark, m[1].length) : null, undefined, true]]);
      para.mark('confirmMethod:other', ...wholeSpan(para.text));
    } else if (ctx.part === 'guardian') {
      hit(ctx, para, 'evidenceOther');
      editGroups(para, m, [[1, blankFill(m, 1, cleanInput(v.evidenceOther), 'left', 1), undefined, true]]);
      para.mark('evidenceOther', ...wholeSpan(para.text));
    }
    return;
  }

  // 회수요청(    ), 파쇄요청(    )
  if ((m = /회수요청\s*\((\s+)\),\s*파쇄요청\s*\((\s+)\)/d.exec(text))) {
    hit(ctx, para, 'disposal');
    para.mark('disposal:return', ...itemSpan(text, '회수요청', span(m, 1)));
    para.mark('disposal:shred', ...itemSpan(text, '파쇄요청', span(m, 2)));
    editGroups(para, m, [
      [1, markFill(m, 1, v.disposal === 'return', mark)],
      [2, markFill(m, 2, v.disposal === 'shred', mark)],
    ]);
    return;
  }

  // 2026년     월     일  — 첫째는 제출일, 둘째는 담임 확인일
  if ((m = new RegExp(String.raw`^\s*?${YEAR}년(\s+)월(\s+)일\s*$`, 'd').exec(text))) {
    ctx.dateLines += 1;
    const key = ctx.dateLines === 1 ? 'submitDate' : ctx.dateLines === 2 ? 'teacherDate' : '';
    if (!key) return;
    hit(ctx, para, key);
    const date = splitDate(key === 'submitDate' ? v.submitDate : v.teacherDate);
    if (date) editGroups(para, m, [[1, yearFill(m, 1, date.year)], [2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]]);
    para.mark(key, ...wholeSpan(para.text));
    return;
  }

  // 보호자(법정대리인)                (인)   /   (서명 또는 인)
  if ((m = /보호자\(법정대리인\)(\s+)\((?:서명 또는 )?인\)/d.exec(text))) {
    hit(ctx, para, 'guardian');
    para.mark('guardianName', m.index, span(m, 1)[1]);
    // 서명 그림은 「(인)」 위에 얹는다 — 이름이 그림에 가리지 않게 왼쪽으로 붙인다.
    const filled = blankFill(m, 1, cleanInput(v.guardianName), v.guardianSign ? 'left' : 'center', 1);
    editGroups(para, m, [[1, filled, undefined, true]]);
    if (filled) trimLeading(para, displayWidth(filled) - m[1].length);
    return;
  }

  // 간성초등학교장 귀하 — 이 아래는 담임교사 확인서
  if ((m = /^\s*(\S.*학교장)\s*귀하\s*$/d.exec(text))) {
    hit(ctx, para, 'school');
    const school = cleanInput(v.schoolName).replace(/장$/, '');
    if (school && `${school}장` !== m[1]) editGroups(para, m, [[1, `${school}장`]]);
    para.mark('schoolName', ...wholeSpan(para.text));
    ctx.part = 'teacher';
    return;
  }

  // 증명서류 : 진단서, 의견서, 처방전, 기타(             ), 없음
  if ((m = /증명서류\s*:\s*(진단서),\s*(의견서),\s*(처방전),\s*기타\s*\((\s+)\),\s*(없음)/d.exec(text))) {
    hit(ctx, para, 'teacherEvidence');
    for (const group of [1, 2, 3, 5]) para.mark(`teacherEvidence:${m[group]}`, ...span(m, group));
    para.mark('teacherEvidenceOther', ...itemSpan(text, '기타', span(m, 4)));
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
    para.mark('confirmMethod:phone', ...itemSpan(text, '전화 연락', span(m, 1)));
    para.mark('confirmMethod:visit', ...itemSpan(text, '가정 방문', span(m, 2)));
    para.mark('confirmMethod:other', ...itemSpan(text, '기타', span(m, 3)));
    const other = cleanInput(v.confirmOther);
    editGroups(para, m, [
      [1, markFill(m, 1, v.confirmMethod === 'phone', mark)],
      [2, markFill(m, 2, v.confirmMethod === 'visit', mark)],
      [3, v.confirmMethod === 'other' ? fitBlank(other || mark, m[3].length) : null, undefined, true],
    ]);
    return;
  }

  // [  ] 가정방문 / [  ] 전화연락 / [  ] 기    타  — 확인방법이 줄마다 칸으로 나뉜 양식
  if (ctx.part === 'teacher' && (m = /^\s*\[(\s+)\]\s*(가정\s*방문|전화\s*연락|기\s*타)\s*$/d.exec(text))) {
    const row = CONFIRM_ROWS[squeeze(m[2])];
    hit(ctx, para, 'confirmMethod');
    ctx.confirmRow = row;
    editGroups(para, m, [[1, markFill(m, 1, v.confirmMethod === row, mark)]]);
    para.mark(`confirmMethod:${row}`, ...wholeSpan(para.text));
    return;
  }

  // (그 줄의)        월      일     시  — 고른 확인방법의 줄에만 적는다
  if ((ctx.confirmRow === 'visit' || ctx.confirmRow === 'phone') && (m = /^(\s+)월(\s+)일(\s+)시\s*$/d.exec(text))) {
    ctx.found.add('confirmDetail');
    if (ctx.confirmRow !== confirmTargetRow(v)) return;
    para.field = 'confirmDetail';
    para.mark('confirmDate', span(m, 1)[0], span(m, 2)[1] + 1);
    para.mark('confirmHour', span(m, 3)[0], span(m, 3)[1] + 1);
    const date = splitDate(v.confirmDate);
    const edits: GroupEdit[] = [[3, blankFill(m, 3, cleanInput(v.confirmHour))]];
    if (date) edits.push([1, blankFill(m, 1, date.month)], [2, blankFill(m, 2, date.day)]);
    editGroups(para, m, edits);
    return;
  }

  // (기타 줄의) 내용 ___
  if (ctx.confirmRow === 'other' && (m = /^\s*내용(\s*)$/d.exec(text))) {
    hit(ctx, para, 'confirmMethod');
    const other = cleanInput(v.confirmOther);
    if (v.confirmMethod === 'other' && other) editGroups(para, m, [[1, `  ${other}`, undefined, true]]);
    para.mark('confirmOther', ...wholeSpan(para.text));
    ctx.confirmRow = '';
    return;
  }

  // (     월    일    시    대화자(학생과의 관계):                    )
  // 「▪ 전화 연락(   월   일   시  대화자…: )」처럼 전화 연락과 한 줄인 양식도 있다 — 그때는 「전화 연락」 글자에 표시한다.
  if ((m = /\((\s+)월(\s+)일(\s+)시\s+대화자\(학생과의 관계\)\s*:(\s+)\)/d.exec(text))) {
    hit(ctx, para, 'confirmDetail');
    const phone = /전화\s*연락\s*$/.exec(text.slice(0, m.index));
    if (phone) {
      ctx.found.add('confirmMethod');
      const end = phone.index + phone[0].trimEnd().length;
      para.mark('confirmMethod:phone', phone.index, end);
      if (v.confirmMethod === 'phone') para.restyle(phone.index, end, (pr) => ctx.styles.chosen(pr));
    }
    para.mark('confirmDate', span(m, 1)[0], span(m, 2)[1] + 1);
    para.mark('confirmHour', span(m, 3)[0], span(m, 3)[1] + 1);
    para.mark('confirmPerson', text.indexOf('대화자', span(m, 3)[1]), span(m, 4)[1]);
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
  // 「월 일」 없이 「2026년     발행기관:」뿐인 양식, 이름표가 옆 칸에 있어 「   년   월   일   발행기관 :」뿐인 양식도 있다.
  if ((m = new RegExp(String.raw`(?:증명서류\s*발행일\s*:\s*|^\s*?)${YEAR}년(?:(\s+)월(\s+)일)?(\s+)발행기관\s*:\s*()$`, 'd').exec(text))) {
    hit(ctx, para, 'issue');
    const labelAt = text.indexOf('증명서류');
    para.mark('issueDate', labelAt >= 0 && labelAt < span(m, 1)[0] ? labelAt : span(m, 1)[0], span(m, 4)[0]);
    const date = splitDate(v.issueDate);
    const issuer = cleanInput(v.issuer);
    const edits: GroupEdit[] = [];
    // 발행기관은 문단 끝의 빈 run(굵지 않은 글자모양)을 따른다.
    if (issuer) edits.push([5, `${/\s$/.test(text) ? '' : ' '}${issuer}`, para.endPr ?? para.prs[span(m, 1)[0]], true]);
    if (date) {
      edits.push([1, yearFill(m, 1, date.year)]);
      if (m[2] !== undefined) edits.push([2, blankFill(m, 2, date.month)], [3, blankFill(m, 3, date.day)]);
      // 「월 일」 자리가 없으면 연도 뒤 빈칸에 적는다.
      else edits.push([4, ` ${date.month}월 ${date.day}일${' '.repeat(Math.max(2, m[4].length - displayWidth(`${date.month}월 ${date.day}일`) - 1))}`]);
    }
    editGroups(para, m, edits);
    // 발행기관은 문단 끝에 덧붙으므로 넣은 뒤에 자리를 잡는다.
    para.mark('issuer', para.text.lastIndexOf('발행기관'), para.text.length);
    return;
  }

  // 학급 담임                (인)   /   담임   (인)   /   학급 담임   (서명 또는 인)
  if ((m = /(?:학급\s*)?담임(\s+)\((?:서명 또는 )?인\)/d.exec(text))) {
    hit(ctx, para, 'teacher');
    para.mark('teacherName', m.index, span(m, 1)[1]);
    const filled = blankFill(m, 1, cleanInput(v.teacherName), 'center', 1);
    editGroups(para, m, [[1, filled, undefined, true]]);
    if (filled) trimLeading(para, displayWidth(filled) - m[1].length);
    return;
  }

  // 학급담임 ___      (이름표만 홀로 있는 칸 — 아랫줄에 「(서명 또는 인)」이 있으면 fillCell 이 그 줄에 적게 한다)
  if (ctx.part === 'teacher' && (m = /^\s*학급\s*담임(\s*)$/d.exec(text))) {
    hit(ctx, para, 'teacher');
    const name = cleanInput(v.teacherName);
    if (name) editGroups(para, m, [[1, `   ${name}`, undefined, true]]);
    para.mark('teacherName', ...wholeSpan(para.text));
  }
}

/** 안에 다른 표가 없는 가장 안쪽 표 칸. */
const LEAF_CELL_SRC = String.raw`<hp:tc [^>]*>(?:(?!<hp:tc |<hp:tbl )[\s\S])*?<\/hp:tc>`;
/** 가장 안쪽 표 칸, 또는 (그런 칸 밖의) 가장 안쪽 문단 — 문서에 나오는 순서대로. */
const CELL_OR_PARA_RE = new RegExp(`${LEAF_CELL_SRC}|${LEAF_PARA_RE.source}`, 'g');
/** 각주·미주 — 그 안의 문단은 양식의 칸이 아니다. */
const NOTE_RE = /<hp:(footNote|endNote)\b[\s\S]*?<\/hp:\1>/g;

function noteRanges(xml: string): Array<[number, number]> {
  return [...xml.matchAll(NOTE_RE)].map((m) => [m.index, m.index + m[0].length]);
}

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
  // 한글은 칸의 내용 높이를 마지막 줄의 끝까지만 센다 (그 줄 아래의 줄 간격은 넣지 않는다).
  const content = Number(last[1]) + Number(last[2]);
  const usable = Number(size[1]) - Number(margin?.[1] ?? 0) - Number(margin?.[2] ?? 0);
  return { left: Math.max(0, usable - content) + GROW_TOLERANCE };
}

/** 이름표 칸 옆의 빈칸이 결석내용 칸인지 — 「결석내용」「③ 내용」 */
const REASON_LABEL_RE = /결석내용$|(?:^|[^가-힣])내용$/;

/** 글이 든 문단을 빈 문단으로 베낀다 (같은 모양, 한 줄 아래) — 이름표만 있고 적을 줄이 없는 칸에 줄을 더할 때 쓴다. */
function blankCopy(paraXml: string): string | null {
  const parsed = parsePara(paraXml);
  const line = parsed && LINESEG_RE.exec(parsed.lineseg);
  if (!parsed || !line) return null;
  const pr = parsed.para.prs[parsed.para.prs.length - 1] ?? parsed.para.endPr ?? '0';
  const seg = line[0].replace(/vertpos="\d+"/, `vertpos="${Number(line[1]) + Number(line[2]) + Number(line[5])}"`);
  return `${parsed.open}<hp:run charPrIDRef="${pr}"/><hp:linesegarray>${seg}</hp:linesegarray></hp:p>`;
}

/**
 * 표 칸 하나를 채운다. 문단마다 fillPara 가 글자로 칸을 알아보지만, 빈 문단은 글자가 없으므로
 * 여기서 칸의 모양(옆 칸의 이름표, 윗줄의 이름표)을 보고 쓰임을 정해 준다.
 */
function fillCell(cellXml: string, ctx: FillContext, fillOne: (xml: string) => string): string {
  const notes = noteRanges(cellXml);
  const pieces = [...cellXml.matchAll(LEAF_PARA_RE)]
    .filter((m) => !notes.some(([start, end]) => m.index > start && m.index < end))
    .map((m) => ({ start: m.index, xml: m[0], text: parsePara(m[0])?.para.text ?? null, role: '', pr: '', drop: false, after: '' }));
  const blank = (index: number): boolean => pieces[index] !== undefined && pieces[index].text !== null && squeeze(pieces[index].text!) === '';
  const v = ctx.values;

  if (pieces.length > 0 && pieces.every((_, index) => blank(index))) {
    // 빈칸뿐인 칸 — 바로 앞 칸의 이름표로 알아본다.
    if (REASON_LABEL_RE.test(ctx.label)) pieces[0].role = 'reason';
    else if (ctx.part === 'guardian' && /증명서류$/.test(ctx.label)) pieces[0].role = 'evidenceFree';
  } else {
    pieces.forEach((piece, index) => {
      const text = squeeze(piece.text ?? '');
      // 담임의견(필요시 작성) 아래의 빈 줄
      if (/^담임의견/.test(text) && blank(index + 1)) pieces[index + 1].role = 'teacherOpinion';
      // 「학급담임」 이름표 아랫줄에 「(서명 또는 인)」이 따로 있다 — 이름은 이름표 옆이 아니라 서명 자리 앞에 적는다.
      if (text === '학급담임' && ctx.part === 'teacher' && /^\((?:서명또는)?인\)$/.test(squeeze(pieces[index + 1]?.text ?? ''))) {
        piece.role = 'caption';
        pieces[index + 1].role = 'teacherSign';
        pieces[index + 1].pr = parsePara(piece.xml)?.para.prs[0] ?? '';
      }
      // 확인자(학생과의 관계) 아래의 빈 줄 — 고른 확인방법의 줄에만 적는다. 적을 줄이 없으면 한 줄 더한다.
      if (text === '확인자(학생과의관계)' && ctx.part === 'teacher' && ctx.confirmRow === confirmTargetRow(v)) {
        if (blank(index + 1)) pieces[index + 1].role = 'confirmPerson';
        else if (index === pieces.length - 1 && cleanInput(v.confirmPerson)) piece.after = blankCopy(piece.xml) ?? '';
      }
    });
  }
  // 글을 적는 칸에 남아 있는 빈 줄은, 적을 글이 있으면 걷어 낸다 — 글이 두 줄이 되어도 칸이 늘어나지 않게.
  pieces.forEach((piece, index) => {
    const value = piece.role === 'reason' || /^\s*\(병명 또는 사유\)\s*$/.test(piece.text ?? '') ? v.reason
      : piece.role === 'evidenceFree' ? v.evidenceOther : '';
    if (!cleanInput(value)) return;
    for (let next = index + 1; next < pieces.length && blank(next) && !pieces[next].role; next += 1) pieces[next].drop = true;
  });

  // 걷어 내고 더한 대로 칸을 다시 짜서 남는 높이를 잰 다음, 문단을 하나씩 채운다.
  const parts: Array<{ xml: string; role: string | null; pr?: string }> = [];
  let pos = 0;
  for (const piece of pieces) {
    parts.push({ xml: cellXml.slice(pos, piece.start), role: null });
    if (!piece.drop) parts.push({ xml: piece.xml, role: piece.role, pr: piece.pr });
    if (piece.after) parts.push({ xml: piece.after, role: 'confirmPerson' });
    pos = piece.start + piece.xml.length;
  }
  parts.push({ xml: cellXml.slice(pos), role: null });
  ctx.budget = cellBudget(parts.map((part) => part.xml).join(''));
  const out = parts.map((part) => {
    if (part.role === null) return part.xml;
    ctx.role = part.role;
    ctx.rolePr = part.pr ?? '';
    return fillOne(part.xml);
  }).join('');
  ctx.role = '';
  ctx.rolePr = '';
  // 다음 칸이 이 칸을 이름표로 볼 수 있게 글자를 적어 둔다 (각주 안의 글은 뺀다).
  ctx.label = squeeze([...cellXml.replace(NOTE_RE, '').matchAll(/<hp:t>([\s\S]*?)<\/hp:t>/g)].map((m) => decodeXml(m[1].replace(/<[^>]+>/g, ''))).join(''));
  return out;
}

/** 양식 본문 한 벌에 값을 채운다. */
function fillBody(bodyXml: string, ctx: FillContext): string {
  const notes = noteRanges(bodyXml);
  const fillOne = (xml: string): string => {
    const leaf = ctx.leaf;
    ctx.leaf += 1;
    const parsed = parsePara(xml);
    if (!parsed) return xml;
    fillPara(parsed, ctx);
    if (parsed.para.field === 'guardian' && ctx.values.guardianSign) ctx.picture = signaturePicture(parsed, ctx);
    if (parsed.para.marks.length > 0) {
      const { text, marks } = parsed.para;
      for (const { key, start, end } of marks) ctx.spots.push({ record: ctx.record, para: ctx.spotParas, key, text, start, end, leaf, at: null });
      ctx.spotParas += 1;
    }
    if (!parsed.para.changed) return xml;
    // 줄 정보를 먼저 만든다 — 줄이 넘치면 여기서 글자 크기(글자모양)가 바뀐다.
    const lineseg = linesegXml(parsed, ctx);
    return `${parsed.open}${parsed.para.runsXml()}${lineseg}</hp:p>`;
  };
  return bodyXml.replace(CELL_OR_PARA_RE, (xml, offset: number) => {
    // 각주 안의 문단은 건드리지 않는다.
    if (notes.some(([start, end]) => offset > start && offset < end)) return xml;
    if (xml.startsWith('<hp:tc ')) return fillCell(xml, ctx, fillOne);
    // 표 칸 밖(바깥 표의 큰 칸에 바로 놓인 문단) — 그 칸은 내용에 꼭 맞아 남는 높이가 없다.
    ctx.budget = { left: 0 };
    ctx.role = '';
    return fillOne(xml);
  });
}

/**
 * 채운 본문에서 가장 안쪽 문단마다 주소(몇째 표의 몇째 칸의 몇째 문단)를 구한다 — fillBody 가 센 순서 그대로.
 * 표 밖의 문단(제목·안내문)은 null. 미리보기 엔진에게 「이 문단이 화면의 어디냐」를 물을 때 쓴다.
 */
function leafAddresses(bodyXml: string): Array<SpotAddress | null> {
  const out: Array<SpotAddress | null> = [];
  const token = /<hp:(footNote|endNote)\b[\s\S]*?<\/hp:\1>|<hp:tbl |<\/hp:tbl>|<hp:tc |<\/hp:tc>|<hp:p |<\/hp:p>/g;
  const tables: Array<{ ordinal: number; cell: number }> = [];
  const lists: Array<{ para: number }> = [{ para: -1 }];
  const paras: Array<{ leaf: boolean; address: SpotAddress | null }> = [];
  let ordinal = -1;
  for (let m = token.exec(bodyXml); m; m = token.exec(bodyXml)) {
    const current = paras[paras.length - 1];
    if (m[1]) {
      if (current) current.leaf = false;
    } else if (m[0] === '<hp:tbl ') {
      if (current) current.leaf = false;
      ordinal += 1;
      tables.push({ ordinal, cell: -1 });
    } else if (m[0] === '</hp:tbl>') {
      tables.pop();
    } else if (m[0] === '<hp:tc ') {
      const table = tables[tables.length - 1];
      if (table) table.cell += 1;
      lists.push({ para: -1 });
    } else if (m[0] === '</hp:tc>') {
      lists.pop();
    } else if (m[0] === '<hp:p ') {
      const list = lists[lists.length - 1];
      list.para += 1;
      const table = tables[tables.length - 1];
      paras.push({ leaf: true, address: table ? { table: table.ordinal, cell: table.cell, para: list.para } : null });
    } else {
      const done = paras.pop();
      if (done?.leaf) out.push(done.address);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 보호자 서명 그림

/** 바깥 표 첫 칸의 글 영역 왼쪽 위 모서리 — 종이 왼쪽 위에서 잰 거리 (HWPUNIT). */
interface PaperOrigin { left: number; top: number }

/** 문단 자신의 줄 정보 (표 안 문단의 것은 그 앞에 있으므로 맨 끝의 것을 본다). */
function ownLineseg(paraXml: string): RegExpExecArray | null {
  const at = paraXml.lastIndexOf('<hp:linesegarray>');
  return at < 0 ? null : LINESEG_RE.exec(paraXml.slice(at));
}

/** 본문의 가장 바깥 문단들. */
function topLevelParagraphs(bodyXml: string): string[] {
  const out: string[] = [];
  const token = /<hp:p [^>]*>|<\/hp:p>/g;
  let depth = 0;
  let start = 0;
  for (let m = token.exec(bodyXml); m; m = token.exec(bodyXml)) {
    if (m[0] === '</hp:p>') {
      depth -= 1;
      if (depth === 0) out.push(bodyXml.slice(start, token.lastIndex));
    } else {
      if (depth === 0) start = m.index;
      depth += 1;
    }
  }
  return out;
}

/**
 * 종이 여백과 바깥 표의 여백으로 글 영역의 시작 자리를 구한다. 양식은 쪽 전체가 표 하나이고,
 * 보호자 줄은 그 표의 첫 칸에 바로 놓여 있어 「이 자리 + 줄 위치(lineseg)」가 종이에서의 자리다.
 * 표 위에 제목 문단이 있는 양식은 표가 든 문단의 높이만큼, 첫 칸의 내용이 칸보다 낮아 세로 가운데로
 * 내려와 있는 양식은 그만큼 더한다.
 */
function paperOrigin(sectionXml: string): PaperOrigin | null {
  const page = /<hp:pagePr [^>]*><hp:margin header="(\d+)" footer="\d+" gutter="\d+" left="(\d+)" right="\d+" top="(\d+)"/.exec(sectionXml);
  const body = SECTION_RE.exec(sectionXml)?.[2] ?? '';
  const holder = topLevelParagraphs(body).find((para) => para.includes('<hp:tbl '));
  const table = holder && /<hp:tbl [^>]*>(?:(?!<hp:tr>)[\s\S])*?<hp:outMargin left="\d+" right="\d+" top="(\d+)" bottom="\d+"\/><hp:inMargin left="(\d+)" right="\d+" top="(\d+)" bottom="(\d+)"/.exec(holder);
  if (!page || !holder || !table) return null;
  // 첫 칸: 내용의 높이와 칸 높이를 견줘 남는 높이를 구한다 (세로 맞춤에 따라 그 절반 또는 전부만큼 내려와 있다).
  let spare = 0;
  let align = 'TOP';
  const cellAt = holder.indexOf('<hp:tc ');
  const listOpen = /<hp:subList [^>]*>/.exec(holder.slice(cellAt));
  if (cellAt >= 0 && listOpen) {
    const from = cellAt + listOpen.index + listOpen[0].length;
    let depth = 1;
    const token = /<hp:subList [^>]*>|<\/hp:subList>/g;
    token.lastIndex = from;
    let end = -1;
    for (let m = token.exec(holder); m; m = token.exec(holder)) {
      depth += m[0] === '</hp:subList>' ? -1 : 1;
      if (depth === 0) { end = m.index; break; }
    }
    const size = end < 0 ? null : /<hp:cellSz width="\d+" height="(\d+)"\/>/.exec(holder.slice(end));
    const paras = end < 0 ? [] : topLevelParagraphs(holder.slice(from, end));
    const last = paras.length > 0 ? ownLineseg(paras[paras.length - 1]) : null;
    align = /vertAlign="(\w+)"/.exec(listOpen[0])?.[1] ?? 'TOP';
    if (size && last) spare = Math.max(0, Number(size[1]) - Number(table[3]) - Number(table[4]) - (Number(last[1]) + Number(last[2])));
  }
  const line = ownLineseg(holder);
  return {
    left: Number(page[2]) + Number(table[2]),
    top: Number(page[3]) + Number(page[1]) + Number(line?.[1] ?? 0) + Number(table[1]) + Number(table[3])
      + (align === 'TOP' ? 0 : align === 'BOTTOM' ? spare : Math.round(spare / 2)),
  };
}

/** 서명 그림이 들어갈 상자 (약 24.7 × 8.5mm) — 이 안에 비율을 지켜 넣는다. */
const SIGN_BOX = { width: 7000, height: 2400 };
const SIGN_RIGHT_GAP = 150;
/** 그림 한 화소 = 75 HWPUNIT (96dpi) */
const PX = 75;

/** 문단의 글자마다 폭 (HWPUNIT) — 글꼴의 폭 표와 장평·자간으로 셈한다. */
function charWidths(para: Para, styles: CharStyles): number[] {
  const widths = new Array<number>(para.text.length).fill(0);
  for (let i = 0; i < para.text.length; ) {
    const cp = para.text.codePointAt(i)!;
    widths[i] = charAdvance(cp, styles.charMetric(para.prs[i]));
    i += cp > 0xffff ? 2 : 1;
  }
  return widths;
}

/** 문단(한 줄)의 index 번째 글자가 줄 상자의 왼쪽에서 얼마나 떨어져 시작하는지 (HWPUNIT). */
function lineOffset(parsed: ParsedPara, ctx: FillContext, index: number, lineWidth: number): number {
  const widths = charWidths(parsed.para, ctx.styles);
  const sum = (from: number, to: number): number => widths.slice(from, to).reduce((a, b) => a + b, 0);
  const align = ctx.styles.paraAlign(parsed.paraPr);
  const used = sum(0, parsed.para.text.trimEnd().length);
  const start = align === 'CENTER' ? (lineWidth - used) / 2 : align === 'RIGHT' ? lineWidth - used : Math.max(ctx.styles.paraMetric(parsed.paraPr).indent, 0);
  return start + sum(0, index);
}

/**
 * 보호자 줄의 「(인)」 자리에 얹을 서명 그림의 XML 을 만든다. 넣지 못하면 빈 글자.
 * 그림의 가운데를 「(인)」의 가운데에 맞추되, 줄의 오른쪽 끝은 넘지 않게 한다.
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
  const rightmost = Number(horzsize) - SIGN_RIGHT_GAP - width;
  let left = rightmost;
  const seal = /\((?:서명 또는 )?인\)/.exec(parsed.para.text);
  if (seal) {
    const from = lineOffset(parsed, ctx, seal.index, Number(horzsize));
    const to = lineOffset(parsed, ctx, seal.index + seal[0].length, Number(horzsize));
    left = Math.min(rightmost, Math.max(0, Math.round((from + to - width) / 2)));
  }
  const x = ctx.origin.left + Number(horzpos) + left;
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

const LINESEG_RE = /<hp:lineseg textpos="\d+" vertpos="(\d+)" vertsize="(\d+)" textheight="(\d+)" baseline="(\d+)" spacing="(-?\d+)" horzpos="(\d+)" horzsize="(\d+)" flags="(\d+)"\/>/;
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
  /**
   * 양식(한 줄)보다 늘어나는 높이 — 칸의 내용 높이는 마지막 줄의 끝까지다 (그 아래의 줄 간격은 세지 않는다).
   * 그래서 「줄 수 × 줄 높이 − 마지막 줄 간격」에서 원래 한 줄의 높이를 뺀다.
   */
  const growth = (lines: number, scale: number): number =>
    Math.round(lines * pitch * lineScaleAt(scale)) - Math.round(Number(spacing) * lineScaleAt(scale)) - Number(vertsize);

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

  // 적은 글이 이 줄의 글자보다 크면 줄도 그만큼 높아진다 (한글은 줄에서 가장 큰 글자에 줄 높이를 맞춘다).
  const tallest = Math.max(0, ...para.prs.filter((_, i) => para.fit[i]).map((pr) => ctx.styles.charMetric(pr).height));
  const rise = starts.length <= 1 && scale === 1 && tallest > Number(textheight) ? tallest / Number(textheight) : 1;
  if (rise !== 1) ctx.budget.left -= Math.round(Number(vertsize) * rise) - Number(vertsize);

  const lineScale = rise !== 1 ? rise : lineScaleAt(scale);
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

/**
 * 줄마다 첫 글자의 위치를 돌려준다 (한 줄이면 [0]). 글자 폭은 글꼴의 폭 표로 잰다.
 * lineWidth 는 줄 정보의 horzsize — 문단의 왼쪽·오른쪽 여백은 이미 빠져 있다.
 */
function wrapLines(para: Para, metricAt: (index: number) => CharMetric, metric: ParaMetric, lineWidth: number): number[] {
  const text = para.text;
  const body = lineWidth;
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
    const wide = cp >= 0x80;
    const w = charAdvance(cp, metricAt(i));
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
  const spots: FillSpot[] = [];
  let unplacedSign = false;
  const pages = list.map((values, index) => {
    const ctx: FillContext = {
      values, mode, styles, found, dateLines: 0, shrunk: new Set(), overflow: new Set(), budget: { left: 0 }, origin, images, picture: '',
      record: index, spots, spotParas: 0,
      part: 'guardian', lastField: '', label: '', confirmRow: '', role: '', rolePr: '', leaf: 0,
    };
    const firstSpot = spots.length;
    let filled = fillBody(body, ctx);
    // 자리마다 문단의 주소를 붙인다 — 걷어 내거나 더한 문단까지 반영된, 채운 뒤의 본문에서 센다.
    const addresses = leafAddresses(filled);
    for (let i = firstSpot; i < spots.length; i += 1) spots[i].at = addresses[spots[i].leaf] ?? null;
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
    fields: Object.keys(FIELD_LABELS).filter((key) => found.has(key)),
    missing: [...CORE_FIELDS.filter((key) => !found.has(key)), ...(unplacedSign ? ['guardianSign'] : [])],
    shrunk,
    overflow,
    images,
    spots,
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
