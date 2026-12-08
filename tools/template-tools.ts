/**
 * 학교에서 받은 한글 파일(HWPX)을 이 앱의 양식으로 다듬는다.
 *
 * 학교 홈페이지의 파일은 결석신고서 말고도 다른 서식(체험학습 신청서, 가정통신문 …)이 한 파일에 함께 들어 있는
 * 일이 많다. 여기서는
 *   1. 결석신고서가 든 쪽만 남기고 (그 쪽의 제목·표·아래 안내문),
 *   2. 문서 속성의 지은이·마지막 저장한 사람을 비우고 (파일을 저장한 컴퓨터의 계정 이름이 들어 있다),
 *   3. 남지 않은 그림·구역과 맞지 않는 미리보기 그림을 걷어 낸다.
 *
 * 브라우저 API 를 쓰지 않는다 — 명령줄 도구(tools/add-template.mjs)와 테스트에서 쓴다.
 */
import { FIELD_LABELS, emptyValues, fillAbsenceReport, sectionPlainText, templateSchoolName } from '../src/absence-fill.ts';
import { bytesToText, readZip, textToBytes, writeZip } from '../src/hwpx-zip.ts';
import type { ZipEntry } from '../src/hwpx-zip.ts';

const SECTION_FILE_RE = /^Contents\/section(\d+)\.xml$/;
const SECTION_RE = /^([\s\S]*?<hs:sec [^>]*>)([\s\S]*)(<\/hs:sec>\s*)$/;
const MANIFEST_PATH = 'Contents/content.hpf';
const HEADER_PATH = 'Contents/header.xml';

/** 구역 본문을 가장 바깥 문단들로 나눈다 (표·각주 안의 문단은 그 문단에 딸려 간다). */
export function topLevelParagraphs(bodyXml: string): string[] {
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

const decode = (text: string): string => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

/** 문단에 든 글자 (표 안 글자 포함). */
const textOf = (xml: string): string =>
  decode([...xml.matchAll(/<hp:t>([\s\S]*?)<\/hp:t>/g)].map((m) => m[1].replace(/<[^>]+>/g, ' ')).join(' '));

/** 문단 자신의 글자 (표·각주 안은 빼고) — 무엇을 남겼는지 보여 줄 때 쓴다. */
const ownText = (xml: string): string =>
  textOf(xml.replace(/<hp:tbl [\s\S]*<\/hp:tbl>/, '<hp:t>[표]</hp:t>').replace(/<hp:(footNote|endNote)\b[\s\S]*?<\/hp:\1>/g, '')).replace(/\s+/g, ' ').trim();

/** 문단이 쪽에서 놓인 높이 — 문단 자신의 줄 정보는 맨 끝에 있다 (표 안 문단의 것은 그 앞에 있다). */
function vertPos(xml: string): number {
  const at = xml.lastIndexOf('<hp:linesegarray>');
  const m = at < 0 ? null : /<hp:lineseg [^>]*vertpos="(\d+)"/.exec(xml.slice(at));
  return m ? Number(m[1]) : 0;
}

const hasTable = (xml: string): boolean => xml.includes('<hp:tbl ');
const startsPage = (xml: string): boolean => /^<hp:p [^>]*pageBreak="1"/.test(xml);

/** 결석신고서 표가 든 문단인지 — 「결석신고서」「보호자」「○○학교장 귀하」가 모두 있는 표. */
function isReportTable(xml: string): boolean {
  if (!hasTable(xml)) return false;
  const text = textOf(xml).replace(/\s+/g, '');
  return text.includes('결석신고서') && text.includes('보호자') && /학교장귀하/.test(text);
}

export interface PrepareOptions {
  /** 몇 번째 구역(0부터)에서 찾을지 — 안 주면 결석신고서 표가 처음 나오는 구역 */
  section?: number;
  /** 남길 문단의 범위 (그 구역의 바깥 문단 번호, 0부터). 안 주면 결석신고서 표가 든 쪽을 스스로 찾는다. */
  from?: number;
  to?: number;
}

export interface PrepareReport {
  /** 원본에서 고른 구역과 문단 범위 */
  section: number;
  sections: number;
  from: number;
  to: number;
  paragraphs: number;
  /** 남긴 문단의 글 (확인용) */
  kept: string[];
  /** 잘라 낸 것이 있는지 */
  trimmed: boolean;
  /** 비운 문서 속성 [이름, 원래 값] */
  scrubbed: Array<[string, string]>;
  /** 걷어 낸 파일 */
  removed: string[];
  schoolName: string;
  /** 양식에서 찾은, 눌러 고칠 자리의 이름 */
  keys: string[];
  /** 이 양식에 없는 칸 (학교마다 다를 수 있다) · 어느 양식에나 있어야 하는데 못 찾은 칸 */
  absent: string[];
  missing: string[];
}

export interface Prepared {
  bytes: Uint8Array;
  report: PrepareReport;
}

function pickRange(paras: string[], options: PrepareOptions): [number, number] | null {
  if (options.from !== undefined || options.to !== undefined) {
    const from = options.from ?? 0;
    return [from, options.to ?? paras.length - 1];
  }
  const table = paras.findIndex(isReportTable);
  if (table < 0) return null;
  // 위로: 같은 쪽에서 표 위에 놓인 제목 문단까지.
  let from = table;
  while (from > 0 && !startsPage(paras[from]) && !hasTable(paras[from - 1]) && vertPos(paras[from - 1]) < vertPos(paras[from])) from -= 1;
  // 아래로: 같은 쪽에서 표 아래에 놓인 안내문까지 (다음 표가 나오거나 쪽이 바뀌면 멈춘다).
  let to = table;
  while (to + 1 < paras.length && !startsPage(paras[to + 1]) && !hasTable(paras[to + 1]) && vertPos(paras[to + 1]) > vertPos(paras[to])) to += 1;
  // 끝의 빈 문단은 뺀다 — 쪽 끝에 남아 다음 쪽으로 밀리는 일이 없게.
  while (to > table && ownText(paras[to]) === '') to -= 1;
  return [from, to];
}

const SEC_PR_RE = /<hp:secPr[\s\S]*?<\/hp:secPr>(?:<hp:ctrl><hp:colPr[^>]*\/><\/hp:ctrl>)?/;

/** 첫 문단이 「구역 설정만 든 run」으로 시작하게 한다 — 여러 장을 이어 붙일 때 둘째 장부터 이 run 만 뺀다. */
function withSectionSetup(first: string, sectionBody: string): string {
  const setup = SEC_PR_RE.exec(sectionBody)?.[0];
  if (!setup) throw new Error('구역 설정(쪽 크기·여백)을 찾지 못했습니다.');
  let para = first.replace(/^(<hp:p [^>]*?)pageBreak="1"/, '$1pageBreak="0"');
  const open = /^<hp:p [^>]*>/.exec(para)![0];
  const pr = /<hp:run charPrIDRef="(\d+)"/.exec(para)?.[1] ?? '0';
  if (!para.includes('<hp:secPr')) return `${open}<hp:run charPrIDRef="${pr}">${setup}</hp:run>${para.slice(open.length)}`;
  // 구역 설정 뒤에 다른 것이 같은 run 에 이어지면 run 을 나눈다.
  const at = para.indexOf(setup) + setup.length;
  if (!para.startsWith('</hp:run>', at)) {
    const runPr = /<hp:run charPrIDRef="(\d+)">$/.exec(para.slice(0, para.indexOf(setup)))?.[1] ?? pr;
    para = `${para.slice(0, at)}</hp:run><hp:run charPrIDRef="${runPr}">${para.slice(at)}`;
  }
  return para;
}

const SCRUB_META = ['creator', 'lastsaveby'];

/** 문서 속성에서 사람을 알 수 있는 값을 비운다. */
function scrubMetadata(hpf: string, scrubbed: Array<[string, string]>): string {
  let out = hpf;
  for (const name of SCRUB_META) {
    out = out.replace(new RegExp(`<opf:meta name="${name}" content="text">([^<]*)</opf:meta>`), (_, value: string) => {
      if (value) scrubbed.push([name, value]);
      return `<opf:meta name="${name}" content="text"/>`;
    });
  }
  return out.replace(/<opf:title>[^<]*<\/opf:title>|<opf:title\/>/, '<opf:title>결석신고서</opf:title>');
}

/** 학교에서 받은 HWPX 를 결석신고서 한 쪽짜리 양식으로 다듬는다. */
export function prepareTemplate(source: Uint8Array, options: PrepareOptions = {}): Prepared {
  const entries = readZip(source);
  const sections = entries
    .filter((entry) => SECTION_FILE_RE.test(entry.name))
    .sort((a, b) => Number(SECTION_FILE_RE.exec(a.name)![1]) - Number(SECTION_FILE_RE.exec(b.name)![1]));
  if (sections.length === 0) throw new Error('본문(Contents/section0.xml)이 없습니다. HWPX 파일이 맞는지 확인하세요.');

  let chosen = -1;
  let parts: RegExpExecArray | null = null;
  let paras: string[] = [];
  let range: [number, number] | null = null;
  for (const [index, entry] of sections.entries()) {
    if (options.section !== undefined && options.section !== index) continue;
    parts = SECTION_RE.exec(bytesToText(entry.data));
    if (!parts) continue;
    paras = topLevelParagraphs(parts[2]);
    range = pickRange(paras, options);
    if (range) {
      chosen = index;
      break;
    }
  }
  if (!parts || !range || chosen < 0) throw new Error('결석신고서 표(「보호자」「○○학교장 귀하」가 든 표)를 찾지 못했습니다.');
  const [from, to] = range;
  if (from < 0 || to >= paras.length || from > to) throw new Error(`문단 범위가 맞지 않습니다: ${from}~${to} (문단 ${paras.length}개)`);

  const kept = paras.slice(from, to + 1);
  kept[0] = withSectionSetup(kept[0], parts[2]);
  const sectionXml = `${parts[1]}${kept.join('')}${parts[3]}`;
  const trimmed = sections.length > 1 || from > 0 || to < paras.length - 1;

  const headerEntry = entries.find((entry) => entry.name === HEADER_PATH);
  if (!headerEntry) throw new Error('Contents/header.xml 이 없습니다.');
  const headerXml = bytesToText(headerEntry.data).replace(/secCnt="\d+"/, 'secCnt="1"');

  // 남은 본문이 쓰지 않는 그림은 뺀다.
  const manifest = entries.find((entry) => entry.name === MANIFEST_PATH);
  const removed: string[] = [];
  const scrubbed: Array<[string, string]> = [];
  let hpf = manifest ? bytesToText(manifest.data) : '';
  const unused = new Set<string>();
  hpf = hpf.replace(/<opf:item id="([^"]+)" href="(BinData\/[^"]+)"[^>]*\/>/g, (item, id: string, href: string) => {
    if (sectionXml.includes(`binaryItemIDRef="${id}"`) || headerXml.includes(`binaryItemIDRef="${id}"`)) return item;
    unused.add(href);
    return '';
  });
  hpf = hpf
    .replace(/<opf:item id="section([1-9]\d*)"[^>]*\/>/g, '')
    .replace(/<opf:itemref idref="section([1-9]\d*)"[^>]*\/>/g, '');
  hpf = scrubMetadata(hpf, scrubbed);

  // 원본의 첫 쪽이 결석신고서가 아니면 파일에 든 미리보기 그림은 다른 서식의 것이다.
  const keepPreviewImage = chosen === 0 && from === 0;
  const out: ZipEntry[] = [];
  for (const entry of entries) {
    if (SECTION_FILE_RE.test(entry.name)) {
      if (entry === sections[0]) out.push({ ...entry, name: 'Contents/section0.xml', data: textToBytes(sectionXml) });
      else removed.push(entry.name);
    } else if (entry.name === HEADER_PATH) out.push({ ...entry, data: textToBytes(headerXml) });
    else if (entry.name === MANIFEST_PATH) out.push({ ...entry, data: textToBytes(hpf) });
    else if (unused.has(entry.name)) removed.push(entry.name);
    else if (entry.name === 'Preview/PrvText.txt') out.push({ ...entry, data: textToBytes(sectionPlainText(sectionXml)) });
    else if (entry.name === 'Preview/PrvImage.png' && !keepPreviewImage) removed.push(entry.name);
    else if (entry.name === 'META-INF/container.rdf') {
      const rdf = bytesToText(entry.data)
        .replace(/<rdf:Description rdf:about="">\s*<ns0:hasPart [^>]*rdf:resource="Contents\/section[1-9]\d*\.xml"\/>\s*<\/rdf:Description>/g, '')
        .replace(/<rdf:Description rdf:about="Contents\/section[1-9]\d*\.xml">[\s\S]*?<\/rdf:Description>/g, '');
      out.push({ ...entry, data: textToBytes(rdf) });
    } else if (entry.name === 'settings.xml') {
      // 커서 위치가 잘라 낸 문단을 가리키지 않게.
      out.push({ ...entry, data: textToBytes(bytesToText(entry.data).replace(/<ha:CaretPosition [^>]*\/>/, '<ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/>')) });
    } else out.push(entry);
  }

  const filled = fillAbsenceReport(sectionXml, headerXml, [emptyValues()], 'file');
  return {
    bytes: writeZip(out, { compress: true }),
    report: {
      section: chosen, sections: sections.length, from, to, paragraphs: paras.length,
      kept: kept.map(ownText),
      trimmed, scrubbed, removed,
      schoolName: templateSchoolName(sectionXml),
      keys: [...new Set(filled.spots.map((spot) => spot.key))],
      absent: Object.keys(FIELD_LABELS).filter((key) => !filled.fields.includes(key)),
      missing: filled.missing,
    },
  };
}
