/**
 * 양식이 실제로 쓰는 글꼴 — 엔진 없이, 양식의 XML 만 보고 안다.
 *
 * 양식의 머리(header.xml)에는 글꼴이 스무 가지쯤 적혀 있어도 본문이 쓰는 것은 두세 가지다.
 * 본문(section0.xml)이 가리키는 글자 모양(charPr)을 따라가 그 글꼴만 고른다 — 미리보기 글꼴을
 * 엔진과 함께 받기 시작하되, 쓰지 않는 글꼴(파일 하나에 0.5~1.5MB)은 받지 않으려는 것이다.
 */
export function templateFontFaces(headerXml: string, sectionXml: string): string[] {
  // 언어(한글·영문·기호 …)마다 글꼴 번호가 따로 매겨져 있다.
  const facesByLang = new Map<string, Map<string, string>>();
  for (const [, lang, body] of headerXml.matchAll(/<hh:fontface\b[^>]*\blang="([^"]+)"[^>]*>([\s\S]*?)<\/hh:fontface>/g)) {
    const faces = new Map<string, string>();
    for (const [tag] of body.matchAll(/<hh:font\b[^>]*>/g)) {
      const id = /\bid="(\d+)"/.exec(tag)?.[1];
      const face = /\bface="([^"]+)"/.exec(tag)?.[1];
      if (id !== undefined && face) faces.set(id, face);
    }
    facesByLang.set(lang.toLowerCase(), faces);
  }
  const used = new Set([...sectionXml.matchAll(/\bcharPrIDRef="(\d+)"/g)].map((match) => match[1]));
  const result = new Set<string>();
  for (const [, id, body] of headerXml.matchAll(/<hh:charPr\b[^>]*\bid="(\d+)"[^>]*>([\s\S]*?)<\/hh:charPr>/g)) {
    if (!used.has(id)) continue;
    const refs = /<hh:fontRef\b([^>]*)\/>/.exec(body)?.[1] ?? '';
    for (const [, lang, fontId] of refs.matchAll(/(\w+)="(\d+)"/g)) {
      const face = facesByLang.get(lang.toLowerCase())?.get(fontId);
      if (face) result.add(face);
    }
  }
  return [...result];
}
