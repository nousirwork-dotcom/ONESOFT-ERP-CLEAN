/** The top bar's look, chosen on this device: navy to green (the default), or white with a gold line. */
export type TopBarLook = "gradient" | "white";
const KEY = "onesoft_topbar";

export function topBarLook(): TopBarLook {
  try { return localStorage.getItem(KEY) === "white" ? "white" : "gradient"; } catch { return "gradient"; }
}
export function applyTopBar(look: TopBarLook = topBarLook()) {
  document.documentElement.dataset.topbar = look;
}
export function setTopBarLook(look: TopBarLook) {
  try { localStorage.setItem(KEY, look); } catch { /* the choice still shows now */ }
  applyTopBar(look);
}
