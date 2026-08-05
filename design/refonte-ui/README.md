# Refonte UI — trois directions visuelles

Maquettes HTML statiques, à ouvrir directement dans un navigateur. Aucune dépendance
autre que Google Fonts (donc une connexion pour le rendu typographique exact).

| Fichier | Direction | En un mot |
|---|---|---|
| `a-sanctuaire.html` | **A — Sanctuaire** | Clair, éditorial, chaleureux. La typographie porte la structure ; ni carte ni boîte. |
| `b-ardoise.html` | **B — Ardoise** | Sombre chaud, laiton, cartes. Le registre d'une app grand public moderne. |
| `c-pupitre.html` | **C — Pupitre** | Noir / blanc / jaune signalétique. Lisible à bout de bras, continuité avec l'écran JOUER. |

Chaque fichier contient **deux vues**, permutables par le sélecteur en bas :
l'accueil (Mes chants + le culte de dimanche) et la page d'un chant.
Les instruments sont cliquables dans les trois.

## Pourquoi ces maquettes existent

Le Lot 3 de `docs/REFONTE.md` a livré la structure des deux écrans (routes, budget fermé
sur JOUER, éclatement de `SettingsModal`), mais pas de langage visuel : PRÉPARER a hérité
des 25 composants existants sans réécriture, et `web/src/index.css` porte toujours en titre
`/* Logic Pro Design System */` — base 12 px, rayon 3 px, densité de DAW — ce que
`docs/STRATEGIE.md` interdit explicitement (« Pas un DAW, pas un DJ tool »).

Ces trois directions servent à trancher le langage visuel **avant** d'engager un lot
d'implémentation.

## Données

Vraies données de la bibliothèque locale (`~/.local/share/asaph/asaph.db`, 4 août 2026) :
« Grand Dieu » (ICC, Sol mineur, 88 BPM, 5:40, 10 passages, 6 instruments) et les quatre
chants encore sans titre, avec leurs tonalités, tempos et durées réels. Complété par les
quatre exemples cités dans `docs/STRATEGIE.md` (Amazing Grace, 10 000 raisons, Way Maker,
How Great Is Our God) pour donner à voir une bibliothèque remplie.

Les états dégradés sont volontairement représentés : chant sans titre, séparation en
cours, séparation échouée. C'est ce qui manque le plus à l'UI actuelle — aujourd'hui une
bibliothèque vide affiche « Aucun chant » en gris 12 px.

## Ce qui est commun aux trois

- Français intégral, aucune abréviation technique (plus de `FIN`/`FOUT`, `CUES`, `PAD`, `NAV`/`LIB`)
- Corps de texte à 16 px, cibles tactiles ≥ 44 px
- Trois niveaux de divulgation : l'essentiel, la page du chant, puis « Réglages avancés » replié
- Le culte de dimanche présent en permanence, avec un seul grand bouton pour le lancer
- Suppression des onglets `library` / `player` : la page d'un chant est une route, pas un onglet
