/** A product's card flies to its line in the order, or to the order's button on a phone. Only for the eye: the line is already there. */
export function flyToOrder(card: HTMLElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = card.getBoundingClientRect();
  requestAnimationFrame(() => {
    const list = document.querySelector(".pos-order ol") ?? document.querySelector("[data-till-order]"); if (!list) return;
    const box = list.getBoundingClientRect(); const line = (list.querySelector("[aria-pressed=true]") ?? list).getBoundingClientRect();
    const x = line.left + line.width / 2 - (from.left + from.width / 2);
    // A line scrolled out of sight is met at the list's edge.
    const y = Math.min(Math.max(line.top + line.height / 2, box.top + 10), box.bottom - 10) - (from.top + from.height / 2);
    const copy = card.cloneNode(true) as HTMLElement; copy.setAttribute("aria-hidden", "true"); copy.inert = true;
    Object.assign(copy.style, { position: "fixed", left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px`, margin: "0", zIndex: "8000", pointerEvents: "none" });
    document.body.append(copy);
    const flight = copy.animate([{ transform: "none", opacity: 0.95 }, { transform: `translate(${x * 0.5}px, ${y * 0.5 - 70}px) scale(0.7)`, opacity: 0.95, offset: 0.5 }, { transform: `translate(${x}px, ${y}px) scale(0.15)`, opacity: 0.3 }], { duration: 480, easing: "ease-in-out" });
    flight.onfinish = flight.oncancel = () => copy.remove();
  });
}
