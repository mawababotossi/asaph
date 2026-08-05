/**
 * Onglet « Télécommande » — le contrôle sans écran, préparé samedi soir.
 *
 * Deux chemins d'entrée, un par section : le téléphone posé sur l'ampli et la
 * pédale sous le pied. Ils mènent aux mêmes gestes, ce qui n'est pas un hasard
 * mais une contrainte tenue dans `audio/telecommande.ts`.
 *
 * Rien de ce panneau n'est nécessaire pour jouer : c'est la raison pour
 * laquelle il vit ici, dans les réglages, et non sur l'écran de scène.
 */

import { useCallback, useEffect, useState } from 'react'

import { api } from '../../../api/client'
import { usePlayerStore } from '../../../store/playerStore'
import type { RemotePairing as Appairage } from '../../../types'
import { MidiLearning } from './MidiLearning'
import { RemotePairing } from './RemotePairing'
import { SectionTitle } from './fields'

const ETATS_DU_FIL: Record<string, string> = {
  connexion: 'Connexion au relais…',
  connecte: 'Poste principal en ligne.',
  perdu: 'Relais injoignable — reprise en cours.',
  refuse: 'Le relais a refusé ce poste.',
}

export function RemoteTab() {
  const remoteEtat = usePlayerStore((s) => s.remoteEtat)
  const remoteRaison = usePlayerStore((s) => s.remoteRaison)
  const rotateRemoteCode = usePlayerStore((s) => s.rotateRemoteCode)

  const midiEtat = usePlayerStore((s) => s.midiEtat)
  const midiEntrees = usePlayerStore((s) => s.midiEntrees)
  const midiMappings = usePlayerStore((s) => s.midiMappings)
  const midiApprentissage = usePlayerStore((s) => s.midiApprentissage)
  const apprendreMidi = usePlayerStore((s) => s.apprendreMidi)
  const annulerApprentissageMidi = usePlayerStore((s) => s.annulerApprentissageMidi)
  const oublierMidi = usePlayerStore((s) => s.oublierMidi)

  const [appairage, setAppairage] = useState<Appairage | null>(null)
  const [chargement, setChargement] = useState(true)

  const relire = useCallback(async () => {
    setChargement(true)
    try {
      setAppairage(await api.getRemotePairing())
    } catch {
      setAppairage(null)
    } finally {
      setChargement(false)
    }
  }, [])

  useEffect(() => {
    void relire()
  }, [relire])

  // L'apprentissage écoute le pédalier : le laisser actif après fermeture du
  // panneau ferait avaler le prochain coup de pied sans rien assigner.
  useEffect(() => () => annulerApprentissageMidi(), [annulerApprentissageMidi])

  const renouveler = async () => {
    await rotateRemoteCode()
    await relire()
  }

  return (
    <div className="flex flex-col">
      <SectionTitle>Téléphone</SectionTitle>
      <RemotePairing
        appairage={appairage}
        chargement={chargement}
        onRenouveler={() => void renouveler()}
      />
      <p className="pb-1 text-[11px] text-[#666688]">
        {remoteEtat === 'refuse' && remoteRaison
          ? remoteRaison
          : ETATS_DU_FIL[remoteEtat]}
      </p>

      <SectionTitle>Pédale MIDI</SectionTitle>
      <MidiLearning
        etat={midiEtat}
        entrees={midiEntrees}
        mappings={midiMappings}
        apprentissage={midiApprentissage}
        onApprendre={apprendreMidi}
        onAnnuler={annulerApprentissageMidi}
        onOublier={(action) => void oublierMidi(action)}
      />

      <SectionTitle>Pédale USB</SectionTitle>
      <p className="pb-4 text-xs leading-relaxed text-[#8b8baa]">
        La plupart des pédales USB se présentent comme un clavier et n'ont rien à
        configurer ici : elles émettent des touches, et les raccourcis de l'écran
        JOUER les prennent telles quelles. Espace lit ou met en pause, les
        flèches changent de section, <span className="font-mono">L</span> boucle,{' '}
        <span className="font-mono">P</span> passe en prière,{' '}
        <span className="font-mono">N</span> enchaîne le chant suivant.
        <br />
        Vérifiez au préalable, hors culte, quelles touches envoie la vôtre : la
        plupart se programment depuis un logiciel du fabricant.
      </p>
    </div>
  )
}
