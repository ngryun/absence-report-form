import init from '@wasm/rhwp.js';
import wasmUrl from '@wasm/rhwp_bg.wasm?url';
import { WasmBridge } from '@/core/wasm-bridge';

/** 엔진 파일의 크기(압축을 푼 것) — vite.config.ts 가 빌드할 때 넣는다. */
declare const __RHWP_WASM_BYTES__: number;

/** 응답 본문을 따로 읽으며 얼마나 받았는지 센다 (0~1). 본문 자체는 엔진이 읽는다. */
async function watchProgress(copy: Response, onProgress: (fraction: number) => void): Promise<void> {
  const total = typeof __RHWP_WASM_BYTES__ === 'number' && __RHWP_WASM_BYTES__ > 0 ? __RHWP_WASM_BYTES__ : 0;
  const reader = copy.body?.getReader();
  if (!reader || total === 0) return;
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    received += value.byteLength;
    onProgress(Math.min(1, received / total));
  }
}

/**
 * HWP 엔진(WASM, 받는 크기 약 11MB)을 받아 초기화한다. 문서는 아직 열지 않는다.
 * main.ts 는 이것을 기다리지 않고 입력 폼부터 연다 — 엔진은 미리보기·인쇄·내려받기에만 쓴다.
 *
 * 엔진이 스스로 받게 두지 않고 여기서 받아 넘기는 것은 얼마나 받았는지 보여 주려는 것이다.
 * 응답을 그대로 넘기므로 받으면서 바로 풀고(스트리밍 컴파일), 브라우저가 풀어 둔 것을 기억하는 것도 그대로다.
 */
export async function createWasmBridge(onProgress: (fraction: number) => void = () => {}): Promise<WasmBridge> {
  const response = await fetch(wasmUrl);
  if (!response.ok) throw new Error(`서버 응답 ${response.status} ${response.statusText}`.trim());
  try {
    void watchProgress(response.clone(), onProgress).catch(() => {});
  } catch {
    // 본문을 나눠 읽지 못하는 브라우저 — 진행률 없이 받는다
  }
  await init({ module_or_path: response });
  onProgress(1);
  const wasm = new WasmBridge();
  await wasm.initialize(); // 엔진은 이미 초기화되어 있어 곧바로 끝난다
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
