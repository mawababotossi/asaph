import { usePlayerStore } from "../../store/playerStore"
import { accordsDeLaTonalite, memeAccord, normalizeKey, tonaliteEffective } from "../../store/padSlice"

const ALL_KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

/** Interrupteur étiqueté, à la hauteur des boutons voisins. */
function Bascule({
  label,
  aria,
  value,
  onChange,
}: {
  label: string
  aria: string
  value: boolean
  onChange: (value: boolean) => void
}) {
  return (
    <button
      onClick={() => onChange(!value)}
      role="switch"
      aria-checked={value}
      aria-label={aria}
      className={`flex h-7 items-center justify-between gap-1 px-1.5 rounded-sm transition-colors ${FOCUS_RING} ${
        value ? 'bg-[#10b981]/20' : 'bg-[#3a3a3a] hover:bg-[#4a4a4a]'
      }`}
    >
      <span className={`text-[9px] font-bold ${value ? 'text-[#10b981]' : 'text-[#9ca3af]'}`}>
        {label}
      </span>
      <span
        className={`relative inline-flex h-3 w-6 shrink-0 items-center rounded-sm transition-colors ${
          value ? 'bg-[#10b981]' : 'bg-[#4a4a4a]'
        }`}
      >
        <span
          className={`inline-block h-2 w-2 transform rounded-sm bg-white transition-transform ${
            value ? 'translate-x-3.5' : 'translate-x-0.5'
          }`}
        />
      </span>
    </button>
  )
}

export function PadPanel() {
  const padVolume = usePlayerStore(s => s.padVolume)
  const setPadVolume = usePlayerStore(s => s.setPadVolume)
  const padKey = usePlayerStore(s => s.padKey)
  const setPadKey = usePlayerStore(s => s.setPadKey)
  const padChordType = usePlayerStore(s => s.padChordType)
  const setPadChordType = usePlayerStore(s => s.setPadChordType)
  const padPreset = usePlayerStore(s => s.padPreset)
  const setPadPreset = usePlayerStore(s => s.setPadPreset)
  const padAutoTransition = usePlayerStore(s => s.padAutoTransition)
  const setPadAutoTransition = usePlayerStore(s => s.setPadAutoTransition)
  const padContinuous = usePlayerStore(s => s.settings.pad_continuous)
  const updateSetting = usePlayerStore(s => s.updateSetting)

  const padEnabled = usePlayerStore(s => s.padEnabled)
  const padChord = usePlayerStore(s => s.padChord)
  const setPadChord = usePlayerStore(s => s.setPadChord)
  const padAmbiance = usePlayerStore(s => s.padAmbiance)
  const basculerAmbiance = usePlayerStore(s => s.basculerAmbiance)

  const currentSongKey = usePlayerStore(s => s.currentSongKey)
  const effectiveKey = padKey ?? currentSongKey ?? 'C'

  // La palette se recale seule : elle ne dépend que de la tonalité effective,
  // qu'elle vienne du chant ou de la grille chromatique.
  const { root: tonique, mode } = tonaliteEffective(padKey, currentSongKey, padChordType)
  const accords = accordsDeLaTonalite(tonique, mode)

  return (
    <div className="flex shrink-0 bg-[#2a2a2a] border border-[#404040] rounded-sm p-3 w-[380px] self-stretch gap-3">
      {/* Left Column: Key Grid + Controls */}
      <div className="flex-1 flex flex-col gap-3">
        {/* Key grid - 4x3 layout */}
        <div>
          <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide block mb-1">Key</span>
          <div className="grid grid-cols-4 gap-1">
            <button
              onClick={() => setPadKey(null)}
              className={`col-span-4 h-7 text-[10px] font-bold rounded-sm transition-all flex items-center justify-center gap-1 ${FOCUS_RING} ${
                padKey === null
                  ? 'bg-[#10b981] text-white'
                  : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
              }`}
            >
              <span>AUTO</span>
              {padKey === null && (
                <span className="bg-black/20 px-1.5 py-0.5 rounded-sm text-[9px] font-bold">
                  {effectiveKey}
                  {normalizeKey(effectiveKey).type === 'minor' ? 'm' : ''}
                </span>
              )}
            </button>
            {ALL_KEYS.map(k => {
              const { root: effectiveRoot } = normalizeKey(effectiveKey)
              const isSuggested = k === effectiveRoot && padKey === null

              return (
                <button
                  key={k}
                  onClick={() => setPadKey(k)}
                  className={`h-7 text-[10px] font-bold rounded-sm transition-all ${FOCUS_RING} ${
                    padKey === k
                      ? 'bg-[#10b981] text-white'
                      : isSuggested
                        ? 'bg-[#10b981]/30 text-[#10b981] border border-[#10b981]/50'
                        : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
                  }`}
                >
                  {k}
                </button>
              )
            })}
          </div>
        </div>

        {/* Accord tenu — les six degrés de la tonalité */}
        <div>
          <div className="flex items-center justify-between mb-1 gap-2">
            <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide">Accord</span>
            <span className="flex-1 text-[9px] font-bold text-[#d946ef]">
              {padChord ? `${padChord.root}${padChord.quality === 'minor' ? 'm' : ''}` : ''}
            </span>
            <button
              onClick={basculerAmbiance}
              aria-label="Ambiance automatique"
              aria-pressed={padAmbiance}
              title="Enchaîne les accords tout seul, pour tenir la salle entre deux chants"
              className={`h-5 px-2 rounded-sm text-[9px] font-bold transition-colors ${FOCUS_RING} ${
                padAmbiance
                  ? 'bg-[#d946ef] text-white'
                  : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
              }`}
            >
              AUTO
            </button>
          </div>
          <div className="grid grid-cols-6 gap-1">
            {accords.map(accord => {
              const tenu = memeAccord(padChord, accord)
              return (
                <button
                  key={accord.degre}
                  disabled={!padEnabled}
                  aria-label={`Accord ${accord.nom}`}
                  aria-pressed={tenu}
                  title={
                    padEnabled
                      ? tenu
                        ? 'Relâcher : le pad revient à sa tonalité'
                        : `Degré ${accord.degre}`
                      : 'Allumer le pad pour tenir un accord'
                  }
                  // Retoucher l'accord tenu le relâche : c'est le geste qu'on
                  // fait naturellement pour « annuler », et il évite un bouton
                  // de plus sur une surface qu'on vise en jouant.
                  onClick={() => setPadChord(tenu ? null : { root: accord.root, quality: accord.quality })}
                  className={`h-9 rounded-sm flex flex-col items-center justify-center leading-none transition-all ${FOCUS_RING} ${
                    !padEnabled
                      ? 'bg-[#333] text-[#5a5a5a] cursor-not-allowed'
                      : tenu
                        ? 'bg-[#d946ef] text-white'
                        : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
                  }`}
                >
                  <span className="text-[8px] opacity-70">{accord.degre}</span>
                  <span className="text-[10px] font-bold">{accord.nom}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Bottom Row: Chord + Preset + Auto */}
        <div className="grid grid-cols-3 gap-2">
          {/* Chord type */}
          <div>
            <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide block mb-1">Type</span>
            <div className="flex flex-col gap-1">
              <button
                onClick={() => setPadChordType('major')}
                className={`px-1 h-7 text-[10px] font-bold rounded-sm transition-all ${FOCUS_RING} ${
                  padChordType === 'major'
                    ? 'bg-[#3b82f6] text-white'
                    : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
                }`}
              >
                MAJ
              </button>
              <button
                onClick={() => setPadChordType('minor')}
                className={`px-1 h-7 text-[10px] font-bold rounded-sm transition-all ${FOCUS_RING} ${
                  padChordType === 'minor'
                    ? 'bg-[#3b82f6] text-white'
                    : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
                }`}
              >
                MIN
              </button>
            </div>
          </div>

          {/* Preset */}
          <div>
            <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide block mb-1">Preset</span>
            <div className="flex flex-col gap-1">
              {(['warm', 'bright', 'strings'] as const).map(p => (
                <button
                  key={p}
                  onClick={() => setPadPreset(p)}
                  className={`px-2 h-7 text-[10px] font-bold rounded-sm uppercase transition-all ${FOCUS_RING} ${
                    padPreset === p
                      ? 'bg-[#fbbf24] text-[#1e1e1e]'
                      : 'bg-[#3a3a3a] text-[#9ca3af] hover:bg-[#4a4a4a] hover:text-[#d1d5db]'
                  }`}
                >
                  {p === 'warm' ? 'WRM' : p === 'bright' ? 'BRT' : 'STR'}
                </button>
              ))}
            </div>
          </div>

          {/* Tenue de la nappe */}
          <div>
            <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide block mb-1">Tenue</span>
            <div className="flex flex-col gap-1">
              <Bascule
                label="AUTO"
                aria="Transition automatique du pad"
                value={padAutoTransition}
                onChange={setPadAutoTransition}
              />
              <Bascule
                label="CONT"
                aria="Pad continu"
                value={padContinuous}
                onChange={(v) => void updateSetting('pad_continuous', v)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right Column: Vertical Volume Fader */}
      <div className="flex flex-col items-center gap-1 border-l border-[#404040] pl-3">
        <span className="text-[#9ca3af] text-[10px] font-medium uppercase tracking-wide">Vol</span>

        {/* Vertical Fader (mixer-style) */}
        <div className="relative w-8 flex-1 flex items-end justify-center group rounded-sm has-[:focus-visible]:ring-1 has-[:focus-visible]:ring-[#d946ef]">
          {/* Trough */}
          <div className="absolute inset-x-2.5 inset-y-3 bg-[#2a2a2a] rounded-sm flex items-end justify-center overflow-hidden border border-[#404040]">
            {/* Fill */}
            <div
              className="w-full transition-all duration-75 origin-bottom bg-[#fbbf24]"
              style={{
                height: `${padVolume}%`,
                opacity: 0.9,
              }}
            />
          </div>

          {/* Fader Cap */}
          <div
            className="absolute left-0.5 right-0.5 h-3 bg-[#d1d5db] rounded-sm pointer-events-none z-[2] transition-transform duration-75 flex items-center justify-center group-active:scale-y-90"
            style={{ bottom: `calc(${padVolume}% - 6px)` }}
          >
            <div className="w-full h-px bg-black/20" />
          </div>

          {/* Input */}
          <input
            type="range"
            min={0}
            max={100}
            value={padVolume}
            onChange={(e) => setPadVolume(parseInt(e.target.value))}
            aria-label="Volume du pad"
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
            style={{ writingMode: 'vertical-lr', direction: 'rtl' }}
          />
        </div>

        {/* Value display */}
        <span className="text-[#d1d5db] text-[10px] font-mono">{padVolume}%</span>
      </div>
    </div>
  )
}
