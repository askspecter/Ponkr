/** Elysium mark: a simple monogram until an official logo is supplied. */
export function ChainMark({ size = 20 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center justify-center rounded-[5px] font-black text-[#062b26]" style={{ width: size, height: size, fontSize: size * 0.55, background: "#97fce4" }} aria-hidden>
      E
    </span>
  );
}

export function ChainBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-1.5 ${className}`}>
      <ChainMark size={14} />
      Elysium
    </span>
  );
}
