import type { WasmBridge } from '@/core/wasm-bridge';
import { EventBus } from '@/core/event-bus';
import { CanvasView } from '@/view/canvas-view';

/**
 * 미리보기 캔버스. rhwp-studio 의 CanvasView 를 재사용한다.
 * 인자 container 는 `#scroll-content` 자식 노드를 가져야 한다 (index.html 에 있음).
 */
let canvasView: CanvasView | null = null;
let scrollContainer: HTMLElement | null = null;

export function mountPreview(container: HTMLElement, wasm: WasmBridge): CanvasView {
  scrollContainer = container;
  if (!canvasView) canvasView = new CanvasView(container, wasm, new EventBus());
  canvasView.loadDocument();
  return canvasView;
}

/**
 * 스크롤 위치를 유지한 채 다시 그린다.
 * CanvasView.loadDocument() 는 (upstream 코드라 그대로 둔다) 항상 맨 위로 스크롤해서,
 * 아래쪽 칸(담임 확인서)을 고칠 때마다 화면이 튄다.
 */
export function redrawPreview(): void {
  if (!canvasView) return;
  const top = scrollContainer?.scrollTop ?? 0;
  canvasView.loadDocument();
  if (!scrollContainer || top <= 0) return;
  const maxTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
  scrollContainer.scrollTop = Math.min(top, maxTop);
}
