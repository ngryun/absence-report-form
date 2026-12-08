/**
 * 결석신고서 양식(HWPX) 꾸러미 — 양식 파일을 풀어 두었다가, 입력값을 채운 새 HWPX 를 만든다.
 * 브라우저 API 를 쓰지 않는다 (테스트에서 Node 로 그대로 돌린다).
 */
import { emptyValues, fillAbsenceReport, sectionPlainText, templateSchoolName } from './absence-fill.ts';
import type { AbsenceValues, FieldNote, FillMode, FillSpot } from './absence-fill.ts';
import { bytesToText, readZip, textToBytes, writeZip } from './hwpx-zip.ts';
import type { ZipEntry } from './hwpx-zip.ts';

const SECTION_PATH = 'Contents/section0.xml';
const HEADER_PATH = 'Contents/header.xml';
const PREVIEW_TEXT_PATH = 'Preview/PrvText.txt';
const PREVIEW_IMAGE_PATH = 'Preview/PrvImage.png';
const MANIFEST_PATH = 'Contents/content.hpf';

export interface AbsenceTemplate {
  entries: ZipEntry[];
  sectionXml: string;
  headerXml: string;
  /** 양식에 적혀 있는 학교 이름 (학교 이름 칸의 기본값) */
  schoolName: string;
  /** 빈 양식의 자리들 (문서 순서) — 학교마다 있는 칸이 다르다. */
  spots: FillSpot[];
  /** 이 양식에 있는 자리의 이름들. 화면은 여기 없는 칸을 감춘다. */
  keys: ReadonlySet<string>;
  /** 그 가운데 보호자가 적는 부분(「○○학교장 귀하」까지)에 있는 것 */
  guardianKeys: ReadonlySet<string>;
}

export function openTemplate(bytes: Uint8Array): AbsenceTemplate {
  const entries = readZip(bytes);
  const find = (name: string): ZipEntry => {
    const entry = entries.find((e) => e.name === name);
    if (!entry) throw new Error(`결석신고서 양식에 ${name} 이(가) 없습니다.`);
    return entry;
  };
  const sectionXml = bytesToText(find(SECTION_PATH).data);
  const headerXml = bytesToText(find(HEADER_PATH).data);
  const { spots } = fillAbsenceReport(sectionXml, headerXml, [emptyValues()], 'file');
  const school = spots.findIndex((spot) => spot.key === 'schoolName');
  return {
    entries, sectionXml, headerXml, schoolName: templateSchoolName(sectionXml), spots,
    keys: new Set(spots.map((spot) => spot.key)),
    guardianKeys: new Set(spots.slice(0, school < 0 ? spots.length : school + 1).map((spot) => spot.key)),
  };
}

export interface BuildOptions {
  /** preview: 화면 미리보기 엔진용 (압축 없이 빨리 만든다) · file: 내려받아 한글에서 열 파일. 기본 file. */
  mode?: FillMode;
  /** 파일 탐색기 미리보기에 쓸 첫 쪽 그림 (PNG). null 이면 미리보기 그림을 뺀다 — 빈 양식 그림이 남지 않게. 안 주면 양식의 그림 그대로(없는 양식도 있다). */
  previewPng?: Uint8Array | null;
}

export interface BuildResult {
  bytes: Uint8Array;
  /** 양식에서 자리를 찾지 못한 칸 */
  missing: string[];
  /** 글이 길어 글자 크기를 줄여 칸에 맞춘 곳 */
  shrunk: FieldNote[];
  /** 줄여도 넘쳐 표가 늘어나는 곳 — 한글에서 열면 다음 쪽으로 밀릴 수 있다 */
  overflow: FieldNote[];
  /** 미리보기에서 눌러 고칠 수 있는 자리 */
  spots: FillSpot[];
}

/** 신고서(여러 장이면 한 장씩 쪽을 나눠)를 채운 HWPX 파일을 만든다. */
export function buildHwpx(template: AbsenceTemplate, records: AbsenceValues[], options: BuildOptions = {}): BuildResult {
  const mode = options.mode ?? 'file';
  const filled = fillAbsenceReport(template.sectionXml, template.headerXml, records, mode);
  const entries: ZipEntry[] = [];
  for (const entry of template.entries) {
    if (entry.name === SECTION_PATH) entries.push({ ...entry, data: textToBytes(filled.sectionXml) });
    else if (entry.name === HEADER_PATH) entries.push({ ...entry, data: textToBytes(filled.headerXml) });
    else if (entry.name === PREVIEW_TEXT_PATH) entries.push({ ...entry, data: textToBytes(sectionPlainText(filled.sectionXml)) });
    else if (entry.name === PREVIEW_IMAGE_PATH) {
      if (options.previewPng) entries.push({ ...entry, data: options.previewPng });
      else if (options.previewPng === undefined) entries.push(entry);
    } else if (entry.name === MANIFEST_PATH && filled.images.length > 0) {
      // 넣은 그림을 꾸러미 목록에 올린다 — 본문은 이 이름(image1 …)으로 그림을 찾는다.
      const items = filled.images.map((image) => `<opf:item id="${image.id}" href="BinData/${image.id}.png" media-type="image/png" isEmbeded="1"/>`).join('');
      entries.push({ ...entry, data: textToBytes(bytesToText(entry.data).replace('</opf:manifest>', `${items}</opf:manifest>`)) });
    } else entries.push(entry);
  }
  // 미리보기 그림이 없는 양식(여러 서식이 든 파일에서 결석신고서만 남긴 것)에도 새 그림은 싣는다.
  if (options.previewPng && !template.entries.some((entry) => entry.name === PREVIEW_IMAGE_PATH)) {
    entries.push({ name: PREVIEW_IMAGE_PATH, data: options.previewPng, stored: true });
  }
  for (const image of filled.images) entries.push({ name: `BinData/${image.id}.png`, data: image.data, stored: true });
  return {
    bytes: writeZip(entries, { compress: mode === 'file' }),
    missing: filled.missing,
    shrunk: filled.shrunk,
    overflow: filled.overflow,
    spots: filled.spots,
  };
}
