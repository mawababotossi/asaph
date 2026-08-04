interface FaderProps {
  value: number;
  onChange: (val: number) => void;
  color: string;
  isMuted?: boolean;
}

export function Fader({ value, onChange, color, isMuted = false }: FaderProps) {
  return (
    <div className="relative w-8 h-40 md:h-48 flex items-end justify-center group my-1">
      {/* Flat Trough (the background track) */}
      <div className="absolute inset-x-2.5 inset-y-3 bg-[#2a2a2a] rounded-sm flex items-end justify-center overflow-hidden border border-[#404040]">
        {/* Flat Color Fill */}
        <div
          className="w-full transition-all duration-75 origin-bottom"
          style={{
            height: `${value}%`,
            backgroundColor: color,
            opacity: isMuted ? 0.2 : 0.9,
          }}
        />
      </div>

      {/* Flat Fader Cap */}
      <div
        className="absolute left-0.5 right-0.5 h-3 bg-[#d1d5db] rounded-sm pointer-events-none z-[2] transition-transform duration-75 flex items-center justify-center group-active:scale-y-90"
        style={{ bottom: `calc(${value}% - 6px)` }}
      >
        {/* Simple center notch */}
        <div className="w-full h-px bg-black/20" />
      </div>

      {/* Invisible native range input overlay */}
      <input
        type="range"
        min={0}
        max={100}
        value={value}
        onChange={(e) => onChange(parseInt(e.target.value))}
        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
        style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
      />
    </div>
  )
}
