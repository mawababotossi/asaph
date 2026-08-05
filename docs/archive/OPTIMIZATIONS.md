# Optimisation de l'affichage des Waveforms

Ce document liste les optimisations entreprises pour réduire drastiquement l'empreinte mémoire et processeur de l'interface d'affichage des pistes audio (Stems) via WaveSurfer.js.

## 1. Réutilisation des Buffers (Éviter le double téléchargement)
**Problème :** Tone.js télécharge et décode les fichiers `.ogg`. WaveSurfer.js télécharge à nouveau ces fichiers en `.wav`. Double bande passante, double décodage.
**Solution :** Utiliser les "peaks" générés ou passer un Buffer directement. Ainsi, on va supprimer le `ws.load(...)` qui chargeait le `.wav` et passer par un chargement direct sans requête réseau doublée.

## 2. Précalcul des "Peaks" côté serveur (Backend)
**Problème :** Faire décoder 6 fichiers compressés par le CPU du navigateur du client juste pour récupérer une image de forme d'onde bloque le thread principal et fait saturer la RAM.
**Solution :** Le backend Python va précalculer une fois pour toutes les peaks des stems avec `numpy` ou des bibliothèques similaires. Ces peaks seront envoyés dans les métadonnées `/api/songs/...` et WaveSurfer s'en servira instantanément sans toucher à un fichier audio.

## 3. Détachement du Global React State (requestAnimationFrame)
**Problème :** Le composant `SingleStemWaveform` écoute la variable `currentTime` du store Zustand (qui change 60 fois par seconde). Cela provoque le re-rendu de 6 composants React à 60 fps (360 re-renders totaux par seconde).
**Solution :** Désactiver cet abonnement. On utilisera un seul composant HTML global superposé (un curseur vertical) pour montrer la progression de lecture. La position de ce curseur sera mise à jour via un `ref` direct dans la boucle `requestAnimationFrame` du store, sans aucun rendu React.

## 4. Désactivation de l'animation native de WaveSurfer
**Problème :** En forçant `ws.seekTo()` pour synchroniser l'onde, WaveSurfer redessine continuellement ses canvas internes (la couleur de progression) 60 fois par seconde sur 6 canvas distincts, causant une lourde charge GPU.
**Solution :** Rendre WaveSurfer purement **statique**. La couleur de progression sera remplacée par le curseur global décrit ci-dessus, et les `waveColor` et `progressColor` seront identiques afin de ne procéder à aucun rafraichissement canvas lors de la lecture.
