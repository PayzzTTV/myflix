# Plan d'avancement de Myflix

Mis à jour le 3 décembre 2026.

## Déjà fait

- Jalons 1 à 7 : bibliothèque, lecture avec mpv, reprise, épisodes enchaînés, corbeille, affiches TMDB (en attente de ta clé), app Mac (.dmg), version Windows (jamais essayée sur un vrai PC), mises à jour locales.
- Lecteur style Apple TV : commandes en verre, barre glissable, volume, menu audio et sous-titres, plein écran, retour à Myflix.
- Générique trouvé tout seul : chapitre du fichier, sinon comparaison du son des épisodes voisins, sinon repère manuel `i` / `Maj` + `i`.

## Cette nuit (en autonomie, options recommandées)

Chaque étape est commitée en local. Rien n'est poussé sur GitHub et ton app n'est pas réinstallée tant que tu ne l'as pas dit.

| # | Étape | Pourquoi |
| --- | --- | --- |
| 1 | Test automatique des clics du lecteur, et correctifs | Le clic bref sur la barre ne marchait pas ; un clic après un double-clic était perdu. |
| 2 | Générique : analyse anticipée de l'épisode suivant | Le bouton est prêt dès le début de l'épisode suivant, sans attendre l'analyse. |
| 3 | Générique : ton repère manuel l'emporte quand tu le refais | Si la détection automatique se trompe sur une série, `Maj` + `i` la corrige. |
| 4 | mpv inclus dans Myflix (Mac) | Myflix marche sur un Mac sans Homebrew. Ton mpv installé reste prioritaire. |
| 5 | Vérifications automatiques sur GitHub, mises à jour de sécurité des dépendances | Les tests tournent à chaque push ; Dependabot signale les failles. |

## À voir ensemble

- **Clé TMDB** : tu la colles dans Réglages → Affiches et résumés.
- **Pousser sur GitHub** les commits de cette nuit.
- **Windows** : essayer l'installateur sur un vrai PC. Pour inclure mpv dans la version Windows, il faut télécharger mpv pour Windows : j'ai besoin de ton accord pour ce téléchargement.

## Prochains jalons proposés (dans cet ordre)

1. **Passer le générique de fin** : à la fin d'un épisode, proposer l'épisode suivant dès que le générique de fin commence (chapitre « Ending », sinon comparaison du son comme pour le début).
2. **Aperçus sur la barre** : une petite image de la vidéo au survol de la barre de progression.
3. **Lecture dans la fenêtre Myflix** (« tout-en-un », étape 2) : la vidéo s'affiche dans Myflix au lieu d'une fenêtre mpv. Gros jalon : il faut un module natif (libmpv) compilé pour Electron, sur Mac puis Windows.
4. **App signée et notarisée par Apple** : plus d'avertissement au premier lancement. Demande un compte développeur Apple (99 € par an).
