/** The point of sale's own icon, in colour, where the other modules have a drawn one. */
export default function PosIcon({ className = "" }: { className?: string }) {
  return <img src="/icons/pos.svg" alt="" draggable={false} className={`object-contain ${className}`} />;
}
