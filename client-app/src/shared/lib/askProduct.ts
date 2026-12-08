/** Opens a product's card, or a new one, on the products screen from another screen. */
type Asked = number | "new";
let asked: Asked | null = null;
const EVENT = "onesoft:open-product";
export function askProduct(id: Asked) { asked = id; window.dispatchEvent(new Event(EVENT)); }
/** For the products screen: what was asked for before it opened, and from then on. */
export function onAskedProduct(open: (id: Asked) => void): () => void {
  const take = () => { if (asked === null) return; const id = asked; asked = null; open(id); };
  take(); window.addEventListener(EVENT, take); return () => window.removeEventListener(EVENT, take);
}
