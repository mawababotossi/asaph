import { useCallback, useEffect, useRef, useState } from 'react'
import WaveSurfer from 'wavesurfer.js'
import { usePlayerStore } from '../../store/playerStore'
import { blocDeSection, sectionSuivante } from '../../store/songDataSlice'
import type { SongSection, StemName } from '../../types'
import { lignesUtiles } from '../play/useLyrics'
import { useSectionsDuChant } from '../navigation'
import { ChordRibbon } from './ChordRibbon'
import { SectionTimeline } from './SectionTimeline'

const STEM_COLORS: Record<StemName, { wave: string; progress: string }> = {
  vocals:  { wave: 'rgba(217, 70, 239, 0.5)',  progress: '#d946ef' },  // Magenta
  drums:   { wave: 'rgba(255, 107, 53, 0.5)',  progress: '#ff6b35' },  // Orange
  bass:    { wave: 'rgba(16, 185, 129, 0.5)',  progress: '#10b981' },  // Green
  guitar:  { wave: 'rgba(239, 68, 68, 0.5)',   progress: '#ef4444' },  // Red
  piano:   { wave: 'rgba(59, 130, 246, 0.5)',  progress: '#3b82f6' },  // Blue
  other:   { wave: 'rgba(251, 191, 36, 0.5)',  progress: '#fbbf24' },  // Yellow
}

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#d946ef]"

const STEM_LABELS: Record<StemName, string> = {
  vocals: 'VOX',
  drums: 'DRM',
  bass: 'BSS',
  guitar: 'GTR',
  piano: 'PNO',
  other: 'OTH',
}

function SectionLabelsStrip() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const duration = usePlayerStore(state => state.duration)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const { geste, toucher } = useSectionsDuChant()

  if (duration === 0 || sections.length === 0) return null

  return (
    <div className="relative h-4 ml-10 border-b border-[#2d2d2d]">
      {sections.map((m) => {
        const leftPercent = (m.start / duration) * 100
        const widthPercent = ((m.end - m.start) / duration) * 100
        const isActive = m.id === activeSectionId
        const isSelected = m.id === selectedSectionId
        const isQueued = m.id === queuedSectionId
        const inerte = geste(m.id) === 'inerte'
        return (
          <div
            key={m.id}
            className={`absolute top-0 bottom-0 flex items-center px-1 transition-colors ${
              inerte ? 'pointer-events-none opacity-30' : 'cursor-pointer'
            } ${
              isQueued ? 'bg-[#10b981]/15' : isSelected ? 'bg-[#3b82f6]/20' : isActive ? 'bg-white/5' : 'hover:bg-white/[0.03]'
            }`}
            style={{ left: `${leftPercent}%`, width: `${widthPercent}%` }}
            onClick={() => toucher(m.id)}
          >
            <span className="text-[9px] font-bold text-[#ffffff]/80 uppercase truncate">
              {isQueued ? `▸ ${m.label}` : m.label}
            </span>
          </div>
        )
      })}
    </div>
  )
}

/** Colored semi-transparent regions drawn above the stems waveforms (WYSIWYG). */
function SectionRegions() {
  const sections = usePlayerStore(state => state.currentSongSections)
  const duration = usePlayerStore(state => state.duration)
  const selectedSectionId = usePlayerStore(state => state.selectedSectionId)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)
  const { geste, toucher } = useSectionsDuChant()

  if (duration <= 0) return null

  return (
    <div className="absolute inset-0 ml-10 pointer-events-none z-[1]">
      {sections.map(s => {
        const left = (s.start / duration) * 100
        const width = ((s.end - s.start) / duration) * 100
        const color = s.color || '#6b46c1'
        const isSelected = s.id === selectedSectionId
        const isActive = s.id === activeSectionId
        const isQueued = s.id === queuedSectionId
        // Une région hors programme ne laisse plus rien passer — pas même le
        // clic vers la forme d'onde qu'elle recouvre, qui piquerait la position
        // sans passer par le déroulé.
        const inerte = geste(s.id) === 'inerte'
        return (
          <div
            key={s.id}
            className={`absolute top-0 bottom-0 pointer-events-auto transition-all ${
              inerte ? 'cursor-not-allowed' : 'cursor-pointer'
            } ${
              isQueued ? 'ring-1 ring-[#10b981]/50' : isSelected ? 'ring-1 ring-[#3b82f6]/40' : isActive ? 'ring-1 ring-white/15' : ''
            }`}
            style={{
              left: `${left}%`,
              width: `${width}%`,
              backgroundColor: isQueued ? color + '18' : color + '0a',
              borderLeft: `1px solid ${color}40`,
              borderRight: `1px solid ${color}40`,
            }}
            onClick={(e) => {
              e.stopPropagation()
              toucher(s.id)
            }}
          />
        )
      })}
    </div>
  )
}

/** Overlay showing the active loop region. */
function LoopRegion() {
  const isLooping = usePlayerStore(state => state.isLooping)
  const loopCount = usePlayerStore(state => state.loopCount)
  const duration = usePlayerStore(state => state.duration)
  const sections = usePlayerStore(state => state.currentSongSections)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)

  if (!isLooping || duration <= 0) return null
  const section = sections.find(s => s.id === activeSectionId)
  if (!section) return null

  const left = (section.start / duration) * 100
  const width = ((section.end - section.start) / duration) * 100

  return (
    <>
      <div className="absolute inset-0 ml-10 pointer-events-none z-[2]">
        <div
          className="absolute top-0 bottom-0"
          style={{
            left: `${left}%`,
            width: `${width}%`,
            backgroundColor: 'rgba(16, 185, 129, 0.15)',
          }}
        />
      </div>
      <div className="absolute top-1 right-3 z-[3] bg-emerald-500/90 text-black text-[10px] font-bold px-2 py-0.5 rounded shadow pointer-events-none">
        Loop {loopCount}/∞
      </div>
    </>
  )
}

/** En deçà, une section est trop étroite pour porter un vers : on n'écrit rien. */
const LARGEUR_LISIBLE = 56

/**
 * Les paroles posées sur la forme d'onde — la section en cours, et la suivante.
 *
 * Deux sections, pas toutes : recouvrir la piste entière de texte la rendrait
 * illisible comme forme d'onde *et* comme paroles, et le reste du chant n'a
 * aucune raison d'être lu maintenant. La suivante est là parce que c'est celle
 * qu'on prépare — plus pâle, pour qu'aucun regard ne s'y trompe.
 *
 * Rien n'intercepte le clic : la forme d'onde reste un outil de découpage, et
 * on continue de piquer une position ou d'armer une section à travers le texte.
 */
function LyricsOverlay() {
  const afficher = usePlayerStore(state => state.settings.lyrics_on_waveform)
  const sections = usePlayerStore(state => state.currentSongSections)
  const lyrics = usePlayerStore(state => state.currentSongLyrics)
  const duration = usePlayerStore(state => state.duration)
  const activeSectionId = usePlayerStore(state => state.activeSectionId)
  const queuedSectionId = usePlayerStore(state => state.queuedSectionId)

  const [largeur, setLargeur] = useState(0)
  const observateur = useRef<ResizeObserver | null>(null)

  // La largeur en pixels, pas seulement en pourcentage : une section de quatre
  // secondes dans un chant de six minutes fait vingt pixels, et vingt pixels ne
  // portent pas un vers — ils portent une lettre suivie de points de suspension,
  // ce qui est pire que rien. Il faut donc mesurer pour savoir se taire.
  //
  // Ref-fonction et non `useEffect` : le calque n'existe pas tant que la durée
  // est inconnue, et un effet dépendant du seul réglage ne se rejouerait pas au
  // moment où il apparaît. La mesure resterait à zéro, et rien ne s'afficherait
  // jamais — sur un chargement lent, c'est-à-dire toujours en conditions
  // réelles.
  const mesurer = useCallback((noeud: HTMLDivElement | null) => {
    observateur.current?.disconnect()
    observateur.current = null
    if (!noeud) return
    // La mesure immédiate d'abord, l'observateur ensuite : l'inverse laissait
    // la première notification se faire écraser par la valeur de départ.
    setLargeur(noeud.clientWidth)
    const ro = new ResizeObserver(([entree]) => setLargeur(entree.contentRect.width))
    ro.observe(noeud)
    observateur.current = ro
  }, [])

  if (!afficher || duration <= 0) return null

  const courante = sections.find(s => s.id === activeSectionId) ?? null
  const suivante = sectionSuivante(sections, activeSectionId, queuedSectionId)

  // Une section bouclée est sa propre suite : elle ne doit pas être peinte deux
  // fois, sans quoi le fond sombre double et le texte vire au blanc sur noir.
  const cibles = [
    { section: courante, courante: true },
    ...(suivante && suivante.id !== courante?.id ? [{ section: suivante, courante: false }] : []),
  ].filter((c): c is { section: SongSection; courante: boolean } => c.section !== null)

  return (
    <div
      ref={mesurer}
      data-testid="lyrics-overlay"
      className="absolute inset-0 ml-10 pointer-events-none z-[2]"
    >
      {cibles.map(({ section, courante: estCourante }) => {
        const lignes = lignesUtiles(blocDeSection(lyrics, section.id)?.lines ?? [])
        if (lignes.length === 0) return null

        const largeurSection = ((section.end - section.start) / duration) * largeur
        if (largeurSection < LARGEUR_LISIBLE) return null

        return (
          <div
            key={section.id}
            data-testid={estCourante ? 'paroles-courante' : 'paroles-suivante'}
            className={`absolute top-0 bottom-0 overflow-hidden flex flex-col justify-center gap-0.5 px-2 ${
              estCourante ? 'bg-black/55' : 'bg-black/35'
            }`}
            style={{
              left: `${(section.start / duration) * 100}%`,
              width: `${((section.end - section.start) / duration) * 100}%`,
            }}
          >
            {lignes.map((ligne, rang) => (
              <p
                key={rang}
                // Le texte revient à la ligne plutôt que d'être tronqué : une
                // section occupe cent pixels de large et trois cents de haut,
                // donc couper à dix-huit caractères jetait le vers alors que
                // la place existait juste en dessous.
                className={`text-[11px] leading-tight break-words ${
                  estCourante ? 'text-white font-medium' : 'text-white/60'
                }`}
                // Le texte est posé sur une forme d'onde de n'importe quelle
                // couleur : l'ombre est ce qui garantit le contraste quand le
                // fond sombre ne suffit pas.
                style={{ textShadow: '0 1px 2px rgba(0,0,0,0.9)' }}
              >
                {ligne.text}
              </p>
            ))}
          </div>
        )
      })}
    </div>
  )
}

function SingleStemWaveform({
  stem,
  songId,
  fige,
}: {
  stem: StemName
  songId: string
  /** Déroulé verrouillé : la forme d'onde ne pique plus de position. */
  fige: boolean
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const wsRef = useRef<WaveSurfer | null>(null)

  // Use state individually to avoid `currentTime` causing 60fps re-renders
  const duration = usePlayerStore(state => state.duration)
  const seek = usePlayerStore(state => state.seek)
  const isMuted = usePlayerStore(state => state.stems[stem].muted)

  const colors = STEM_COLORS[stem]
  const isAudible = !isMuted

  useEffect(() => {
    if (!containerRef.current) return

    if (wsRef.current) {
      wsRef.current.destroy()
      wsRef.current = null
    }

    const ws = WaveSurfer.create({
      container: containerRef.current,
      waveColor: colors.wave,
      progressColor: colors.progress,
      cursorColor: 'rgba(255,255,255,0.8)',
      cursorWidth: 2,
      barWidth: 1,
      barGap: 1,
      barRadius: 0,
      height: 48,
      normalize: true,
      interact: true,
      hideScrollbar: true,
      fillParent: true,
    })

    // Fetch precomputed peaks instead of the whole file
    fetch(`/api/songs/${songId}/stems/${stem}.json`)
      .then(r => r.json())
      .then((peaks: number[]) => {
        if (!wsRef.current) return
        // Use a tiny silent data URI instead of an empty blob to avoid ERR_REQUEST_RANGE_NOT_SATISFIABLE
        const silentUrl = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA='
        ws.load(silentUrl, [peaks], duration > 0 ? duration : 300)
      })
      .catch(console.error)

    ws.on('interaction', (progress: number) => {
      seek(progress * duration)
    })

    ws.setVolume(0)
    wsRef.current = ws

    return () => { ws.destroy() }
  }, [songId, stem, colors, duration, seek])

  // Le verrou coupe l'interaction dans WaveSurfer lui-même, et non seulement
  // dans le gestionnaire : ignorer le clic après coup laisserait le curseur
  // dessiné là où l'on a cliqué, à l'arrêt où rien ne vient le recaler. Un
  // effet à part parce que `interact` se règle après la création — refaire
  // l'instance au verrouillage retéléchargerait les pics de six stems.
  useEffect(() => {
    wsRef.current?.setOptions({ interact: !fige })
  }, [fige])

  useEffect(() => {
    // Manually subscribe to playerStore to update WaveSurfer
    // This avoids triggering a React render 60 times a second on this heavy component.
    const unsub = usePlayerStore.subscribe(
      (state) => {
        const ws = wsRef.current
        const d = state.duration
        if (ws && d > 0) {
          const progress = state.currentTime / d
          if (progress >= 0 && progress <= 1) {
            ws.seekTo(progress)
          }
        }
      }
    )
    return unsub
  }, [])

  return (
    <div className={`flex items-center gap-0 transition-opacity duration-200 relative ${isAudible ? 'opacity-100' : 'opacity-25'}`}>
      <div className="w-10 shrink-0 text-[10px] font-mono font-bold text-center z-10" style={{ color: colors.progress }}>
        {STEM_LABELS[stem]}
      </div>
      <div
        ref={containerRef}
        className={`flex-1 bg-[#1e1e1e] border-b border-[#2d2d2d] overflow-hidden z-0 ${
          fige ? 'cursor-default' : 'cursor-pointer'
        }`}
      />
    </div>
  )
}

function TrackSelector() {
  const stems = usePlayerStore(state => state.stems)
  const loadedStems = usePlayerStore(state => state.loadedStems)
  const toggleMute = usePlayerStore(state => state.toggleMute)

  const activeStemKeysUnsorted = loadedStems
  const activeStemKeys = [
    ...activeStemKeysUnsorted.filter(k => k !== 'vocals'),
    ...activeStemKeysUnsorted.filter(k => k === 'vocals')
  ]

  return (
    <div className="flex items-center justify-between px-3 py-1 bg-[#2a2a2a] border-b border-[#404040]">
      <div className="flex items-center gap-1 overflow-x-auto">
        <span className="text-[10px] text-[#9ca3af] font-bold uppercase mr-2 tracking-widest px-1">Tracks</span>
        {activeStemKeys.map(stem => {
          const color = STEM_COLORS[stem].progress
          const isMuted = stems[stem].muted
          return (
            <button
              key={stem}
              onClick={() => toggleMute(stem)}
              aria-pressed={!isMuted}
              className={`flex items-center gap-1.5 px-2 py-0.5 rounded-sm text-[10px] font-bold uppercase tracking-wide transition-all shrink-0 ${FOCUS_RING} ${
                isMuted
                  ? 'bg-[#3a3a3a] text-[#6b7280] opacity-50'
                  : 'bg-[#3a3a3a] text-[#d1d5db] hover:bg-[#4a4a4a]'
              }`}
            >
              <div
                className={`w-1.5 h-1.5 rounded-full shrink-0 transition-opacity ${isMuted ? 'opacity-30' : ''}`}
                style={{ backgroundColor: color }}
              />
              {STEM_LABELS[stem]}
            </button>
          )
        })}
      </div>

      {/* Contrôle sans action branchée : désactivé plutôt que faussement cliquable. */}
      <button
        disabled
        className="text-[10px] bg-[#3a3a3a] text-[#d1d5db] px-2 py-1 rounded-sm font-bold opacity-40 cursor-not-allowed"
      >
        LAYOUT
      </button>
    </div>
  )
}

export function MultiTrackWaveform() {
  const currentSongId = usePlayerStore(state => state.currentSongId)
  const loadedStems = usePlayerStore(state => state.loadedStems)
  // Une fois pour les six stems : la question est la même pour toutes, et six
  // abonnements au programme pour une seule réponse ne servent à rien.
  const { fige } = useSectionsDuChant()

  const activeStemKeysUnsorted = loadedStems
  const activeStemKeys = [
    ...activeStemKeysUnsorted.filter(k => k !== 'vocals'),
    ...activeStemKeysUnsorted.filter(k => k === 'vocals')
  ]

  if (!currentSongId || activeStemKeys.length === 0) return null

  return (
    <div className="flex flex-col bg-[#1e1e1e] border-b border-[#404040] h-full overflow-hidden">
      <TrackSelector />

      {/* Labels strip (simplified, above timeline) */}
      <SectionLabelsStrip />

      {/* WYSIWYG section timeline editor */}
      <SectionTimeline />

      {/* Les accords détectés, sous les sections dont ils partagent l'échelle */}
      <ChordRibbon />

      <div className="flex-1 overflow-y-auto relative py-2 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
         <div className="flex flex-col gap-[1px] relative z-0">
           {activeStemKeys.map(stem => (
             <SingleStemWaveform key={stem} stem={stem} songId={currentSongId} fige={fige} />
           ))}
         </div>

         {/* Section regions overlay + loop visualization */}
         <SectionRegions />
         <LyricsOverlay />
         <LoopRegion />
      </div>
    </div>
  )
}
