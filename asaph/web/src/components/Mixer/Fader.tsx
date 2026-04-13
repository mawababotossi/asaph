interface FaderProps {
  value: number;
  onChange: (val: number) => void;
  color: string;
  isMuted?: boolean;
}

export function Fader({ value, onChange, color, isMuted = false }: FaderProps) {
  return (
    <div className="relative w-12 h-40 md:h-48 flex items-end justify-center group my-1">
      {/* Flat Trough (the background track) */}
      <div className="absolute inset-x-4 inset-y-3 bg-[#13131a] rounded flex items-end justify-center overflow-hidden border border-[#22222d]">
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
        className="absolute left-1 right-1 h-4 bg-[#e5e5eb] rounded-sm pointer-events-none z-[2] transition-transform duration-75 flex items-center justify-center group-active:scale-y-90 shadow-md"
        style={{ bottom: `calc(${value}% - 8px)` }}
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
