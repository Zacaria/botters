# Trois camps, et combien d'unités ? (28 décembre 2026)

**Décision : 300 unités de départ par camp, au lieu de 1200.** À trois camps, le vainqueur reste presque aussi stable (69 % contre 72 %), avec quatre fois moins d'unités au départ et une manche environ sept fois plus rapide à simuler.

**Descendre plus bas augmente la chance.** À 60 unités et moins, changer seulement le placement de départ change le vainqueur près d'une fois sur deux.

## Comment lire les chiffres

- **Même vainqueur** : on rejoue la même carte, avec les mêmes listes aux mêmes places, et on ne change que le placement de départ caché. Plus le chiffre est haut, moins la chance décide.
- **Hasard pur** : 33 % à trois camps, 50 % à deux.
- Manches de 3 minutes. Aucun modèle n'a joué, aucune dépense.

## 1. Trois camps, règles A et B

Six trios de listes, chaque liste à chaque place, races coureur / fantassin / tank.

| Unités par camp | Même vainqueur | Même classement complet | Sans connaître carte ni place ᵃ | Manches jouées | Calcul par manche ᵇ |
|---|---|---|---|---|---|
| 1200 | 72 % ± 7 | 54 % | 41 % | 360 | 11 s |
| **300** | **69 % ± 5** | **46 %** | **43 %** | 720 | **1,5 s** |
| 60 | 55 % ± 4 | 30 % | 38 % | 1440 | 0,2 s |
| 12 (trois bataillons de 4) | 51 % ± 4 | 25 % | 50 % | 1440 | 0,06 s |

ᵃ Le taux qu'on obtiendrait en ne connaissant que la force moyenne de chaque liste. À 12 unités, il égale la mesure : la carte et la place ne comptent plus.
ᵇ Un cœur de notre VM chargée ; seul le rapport entre les lignes compte.

- À 12 unités, une race écrase les autres : les tanks gagnent 67 % des manches.
- La carte est équitable : avec trois fois la même liste, chaque place gagne 28 à 38 % des manches, un écart compatible avec le hasard.

## 2. Deux camps, règles d'origine

Les 8 listes de `arene-2026-12.md`, sur les mêmes 20 cartes, 2 560 manches par taille.

| Unités par camp | Même vainqueur, tous duels (± 3) | Même vainqueur, listes de force égale | Score moyen de la meilleure liste |
|---|---|---|---|
| 1200 | 68 % | 54 % | **0,72** |
| 300 | 63 % | 53 % | 0,68 |
| 60 | 53 % | 50 % | 0,64 |
| 12 | 55 % | 52 % | 0,56 |

- **Le repère de 53 % tient** : 54 % avec 1200 unités. Entre deux listes de force égale, la taille ne change rien.
- **La bonne liste perd son avantage quand l'armée rétrécit** : de 0,72 à 0,56. Une petite armée récompense moins le bon choix.

## 3. Pourquoi moins d'unités ne réduit pas la chance

Explication probable : avec 1200 unités, les écarts de position et de type se compensent. Avec 12, chaque unité bien ou mal placée pèse dans le premier combat.

Essai hors dépôt : donner à chaque camp exactement le même dosage de coureurs, fantassins et tanks. Le même vainqueur passe de 55 à 59 % (60 unités) et de 51 à 55 % (12 unités). Le gain reste dans la marge d'erreur et ne rattrape pas 300 unités.

**Ce qui réduit la chance, c'est de jouer plus de combats par manche.** Par calcul, à partir des scores du §2, en deux camps :

| Unités par camp | La meilleure liste gagne un combat | … la majorité de 9 | … la majorité de 15 |
|---|---|---|---|
| 1200 | 72 % | 92 % | 97 % |
| **300** | 68 % | 87 % | **93 %** |
| 60 | 64 % | 81 % | 87 % |

Quinze combats à 300 unités valent neuf combats à 1200, pour environ quatre fois moins de calcul.

## 4. Ce que le moteur fait à trois camps

`createMatch(seed, { arena: { sides: 3, units: 300, counter: 1.5, late: true, breed: [0, 1, 2], roll, seconds: 180 } })`, de 2 à 6 camps.

- **Carte** : les foyers sont répartis sur un cercle, une grosse planète est au centre et chaque groupe de planètes se répète par rotation.
- **Règles** : « ennemi » veut dire n'importe quel autre camp. Une planète ne change de main que si un seul camp s'y trouve.
- **Fin** : un camp sans unité ni planète est éliminé et la manche continue. Elle s'arrête quand il reste un camp, ou à la fin du temps.
- **Classement** : les camps encore en jeu d'abord, puis les éliminés, du dernier sorti au premier. À égalité, les planètes puis les unités départagent. `ended.ranks` donne le rang de chaque camp.
- **Vue d'un camp** : `view(s, side)` ajoute le camp de chaque ennemi visible et les totaux par camp.
- **Taille** : production, seuil de capture et plafond d'unités suivent `units`. Les seuils des conditions `small` et `big` restent en nombre d'unités : les diviser par quatre à 300.
- **Pas d'abandon** à plus de deux camps.

Le jeu à deux camps est inchangé : mêmes parties, tick par tick.

**À savoir pour la suite :** à 300 unités, 83 % des manches finissent parce qu'il ne reste qu'un camp, à 1 min 56 en médiane. Pour laisser vivre des alliances, le score devra récompenser la survie.

## 5. La manche filmée

L'Essaim (rose, coureurs), Les Corsaires (bleu, fantassins) et Le Bastion (ambre, tanks), 300 unités chacun. Bleu mène d'abord, Rose monte à 6 planètes puis perd sa flotte, et Ambre passe en tête à 20 secondes de la fin. Cette manche a été choisie parmi 600 pour ses retournements : elle n'est pas représentative.

## Limites

- Les listes ont été cherchées à deux camps et 1200 unités. Une meilleure liste à trois camps ou à 300 unités existe peut-être.
- Aucun modèle n'a joué à trois camps.
- La lisibilité à 300 unités est jugée sur le film. Aucune vidéo à une autre taille n'a été comparée.

## Rejouer

```
node scripts/agent-value/camps.mjs report              # tableau du §1
node scripts/agent-value/camps.mjs play 300 20         # rejouer une taille à trois camps (20 cartes ; 40 pour 60 et 12, 10 pour 1200)
node scripts/agent-value/arene.mjs report base         # tableau du §2
UNITS=300 node scripts/agent-value/arene.mjs tensor base 8 20
node scripts/agent-value/film.mjs 18986 7984 300 out.mp4   # la vidéo, environ 12 min
node --test test/arena-camps.test.js
```

`film.mjs` demande Chromium et ffmpeg. Sur la VM Hermes, le préfixer de `TOWER_PLAYWRIGHT=0`. Seul le calcul à 1200 unités et deux camps passe par la copie en C.
