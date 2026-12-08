/**
 * The cashier's own program: the point of sale opened from its icon on the
 * desktop, or on a tablet's home screen. Its address is /pos-app.
 */
const KEY = "onesoft_pos_app"; const POS_APP = "/pos-app";
type Offer = Event & { prompt: () => Promise<unknown>; userChoice: Promise<{ outcome: string }> };
let offer: Offer | null = null;
export const isPosApp = () => { try { return sessionStorage.getItem(KEY) === "1"; } catch { return false; } };

/** Before the page is drawn. */
export function startPosApp() {
  if (location.pathname === POS_APP) sessionStorage.setItem(KEY, "1");
  window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); offer = e as Offer; });
  if (!isPosApp()) return;
  document.title = "كاشير OneSoft"; document.querySelector('link[rel="manifest"]')?.setAttribute("href", "/manifest-pos.json"); document.querySelector('link[rel="apple-touch-icon"]')?.setAttribute("href", "/icons/pos-180.png"); document.querySelector('link[rel="icon"]')?.setAttribute("href", "/icons/pos.svg");
}

/** Puts the icon there, or answers how the person does it in this browser. */
export async function installPosApp(): Promise<{ done: boolean; text: string }> {
  const desk = (window as any).erpAPI as { installPos?: () => Promise<{ ok: boolean }> } | undefined;
  if (desk?.installPos) return (await desk.installPos()).ok ? { done: true, text: "تمت إضافة أيقونة «كاشير OneSoft» إلى سطح المكتب" } : { done: false, text: "تعذر إنشاء الأيقونة على سطح المكتب" };
  if (!isPosApp()) { window.open(POS_APP, "_blank"); return { done: false, text: "فُتح الكاشير في صفحة جديدة. اضغط «تثبيت الكاشير» منها." }; }
  if (offer) { await offer.prompt(); const { outcome } = await offer.userChoice; offer = null; return outcome === "accepted" ? { done: true, text: "تم تثبيت الكاشير" } : { done: false, text: "لم يتم التثبيت" }; }
  return { done: false, text: /iPhone|iPad|Macintosh/.test(navigator.userAgent) ? "اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»" : "من قائمة المتصفح اختر «تثبيت» أو «إضافة إلى الشاشة الرئيسية»" };
}
