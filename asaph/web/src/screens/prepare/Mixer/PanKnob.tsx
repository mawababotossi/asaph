interface PanKnobProps {
  value: number       // -1 to +1
  onChange: (val: number) => void
  color: string
  ariaLabel?: string
}

export function PanKnob({ value, onChange, color, ariaLabel }: PanKnobProps) {
  const displayValue = value === 0 ? 'C' : value < 0 ? `L${Math.round(Math.abs(value) * 100)}` : `R${Math.round(value * 100)}`

  return (
    <div className="flex flex-col items-center w-full px-1">
      {/* Input invisible : le focus clavier s'affiche sur la piste du potentiomètre. */}
      <div className="relative w-full h-3 flex items-center rounded-full has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-[#d946ef]">
        {/* Track background */}
        <div className="absolute inset-x-0 h-1 bg-[#13131a] rounded-full border border-[#22222d]" />

        {/* Fill from center */}
        <div
          className="absolute h-1 rounded-full top-1/2 -translate-y-1/2"
          style={{
            backgroundColor: color,
            opacity: 0.7,
            left: value < 0 ? `${50 + value * 50}%` : '50%',
            width: `${Math.abs(value) * 50}%`,
          }}
        />

        {/* Center mark */}
        <div className="absolute left-1/2 -translate-x-1/2 w-px h-2.5 bg-[#444466]" />

        {/* Invisible range input */}
        <input
          type="range"
          min={-100}
          max={100}
          value={Math.round(value * 100)}
          onChange={(e) => onChange(parseInt(e.target.value) / 100)}
          onDoubleClick={() => onChange(0)}
          aria-label={ariaLabel}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
        />
      </div>
      <span className="text-[8px] font-mono text-[#555577] mt-0.5 select-none">{displayValue}</span>
    </div>
  )
}
