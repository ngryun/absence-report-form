import { WasmBridge } from '@/core/wasm-bridge';

/**
 * HWP 엔진(WASM)을 받아 초기화한다. 문서는 아직 열지 않는다.
 * main.ts 가 글꼴·양식 파일과 함께 받기 시작한다 — 차례로 받으면 그 합만큼 첫 화면이 늦다.
 */
export async function createWasmBridge(): Promise<WasmBridge> {
  const wasm = new WasmBridge();
  await wasm.initialize();
  return wasm;
}

/** 양식 파일(`public/templates/` → 빌드 시 dist 로 복사) 바이트를 받아 온다. */
export async function fetchTemplateBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`양식 파일을 받지 못했습니다: ${res.status} ${res.statusText} (${url})`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  // 흔한 실수: dev 서버의 SPA 폴백이 index.html 을 돌려주는 경우 — 매직 바이트로 미리 차단
  if (bytes.length >= 4 && bytes[0] === 0x3c && bytes[1] === 0x21) {
    throw new Error(`양식 파일이 없습니다: ${url}\npublic/templates/ 에 결석신고서 HWPX 를 두세요.`);
  }
  return bytes;
}
