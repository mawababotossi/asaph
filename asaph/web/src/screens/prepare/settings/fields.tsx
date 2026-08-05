/**
 * Briques de formulaire partagées par les onglets de réglages.
 *
 * Extraites pour que chaque onglet reste sous 200 lignes et n'ait à décrire que
 * ses réglages, pas leur habillage.
 */

import type { ReactNode } from 'react'

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2 border-b border-white/5">
      <div className="flex flex-col min-w-0">
        <label className="text-[#9999bb] text-xs uppercase tracking-wide">{label}</label>
        {hint && <span className="text-[#555577] text-[10px] mt-0.5">{hint}</span>}
      </div>
      <div className="flex items-center shrink-0">{children}</div>
    </div>
  )
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="text-xs uppercase tracking-widest text-emerald-400 mt-6 mb-2 first:mt-0">
      {children}
    </h3>
  )
}

export function NumberInput({
  value,
  onChange,
  min,
  max,
  step = 0.1,
}: {
  value: number
  onChange: (v: number) => void
  min?: number
  max?: number
  step?: number
}) {
  return (
    <input
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        const v = parseFloat(e.target.value)
        if (!isNaN(v)) onChange(v)
      }}
      className="w-20 bg-[#2a2a4a] text-white text-xs font-mono px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
    />
  )
}

export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className={`w-10 h-5 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 focus-visible:ring-offset-1 focus-visible:ring-offset-[#111122] ${value ? 'bg-emerald-500' : 'bg-[#2a2a4a]'}`}
    >
      <div
        className={`w-4 h-4 bg-white rounded-full shadow transform transition-transform ${
          value ? 'translate-x-5' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

export function Select({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string }[]
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-[#2a2a4a] text-white text-xs px-2 py-1 rounded border-none outline-none focus:ring-1 focus:ring-emerald-500 min-w-[160px]"
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  )
}
