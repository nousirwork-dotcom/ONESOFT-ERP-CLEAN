/** The desktop app's full screen, or the browser's. */
const desk = (window as any).erpAPI as { setFullScreen?: (on: boolean) => void; onFullScreenChange?: (changed: (on: boolean) => void) => void } | undefined;
let full = false; desk?.onFullScreenChange?.(on => { full = on; });
/** The till on the whole screen, or back. */
export const toggleFull = () => { if (desk?.setFullScreen) desk.setFullScreen(!full); else if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen(); };
