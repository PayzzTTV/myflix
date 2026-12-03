# Plan d'avancement de Myflix

Mis à jour le 3 décembre 2026.

## Déjà fait

- Jalons 1 à 7 : bibliothèque, lecture avec mpv, reprise, épisodes enchaînés, corbeille, affiches TMDB (en attente de ta clé), app Mac (.dmg), version Windows (jamais essayée sur un vrai PC), mises à jour locales.
- Lecteur style Apple TV : commandes en verre, barre glissable, volume, menu audio et sous-titres, plein écran, retour à Myflix.
- Générique trouvé tout seul : chapitre du fichier, sinon comparaison du son des épisodes voisins, sinon repère manuel `i` puis `i` (`Maj` + `i` pour le refaire).

## Cette nuit (en autonomie, options recommandées)

Chaque étape est commitée en local. Rien n'est poussé sur GitHub et ton app n'est pas réinstallée tant que tu ne l'as pas dit.

| # | Étape | Pourquoi |
| --- | --- | --- |
| 1 | Test automatique des clics du lecteur, et correctifs | Le clic bref sur la barre ne marchait pas ; un clic après un double-clic était perdu. |
| 2 | Générique : analyse anticipée de l'épisode suivant | Le bouton est prêt dès le début de l'épisode suivant, sans attendre l'analyse. |
| 3 | Générique : ton repère manuel l'emporte quand tu le refais | Si la détection automatique se trompe sur une série, `Maj` + `i` la corrige. |
| 4 | mpv inclus dans Myflix (Mac) | Myflix marche sur un Mac sans Homebrew. Ton mpv installé reste prioritaire. |
| 5 | Vérifications automatiques sur GitHub, mises à jour de sécurité des dépendances | Les tests tournent à chaque push ; Dependabot signale les failles. |
| 6 | Générique de fin : « Épisode suivant » dès qu'il commence | Plus besoin d'attendre la toute fin. Chapitre « Ending », sinon comparaison du son des fins d'épisodes. |

Ensuite :

- **Aperçus sur la barre** : au survol de la barre de progression, une image de la vidéo à cet endroit. Un second mpv invisible lit l'image (0,2 à 0,5 s) dans un dossier temporaire, effacé à la fermeture du lecteur.
- **Lecture « dans » la fenêtre Myflix (Mac)** : la vidéo s'ouvre exactement à la place de la fenêtre Myflix (taille, position, écran, plein écran), sans icône mpv dans le Dock ni dans Cmd-Tab. Techniquement deux fenêtres ; la vraie intégration (libmpv dans Myflix) reste possible plus tard. Windows : garde l'ancienne fenêtre en attendant un essai sur un vrai PC.

## À voir ensemble

- **Clé TMDB** : tu la colles dans Réglages → Affiches et résumés.
- **Pousser sur GitHub** les commits de cette nuit.
- **Windows** : essayer l'installateur sur un vrai PC. Pour inclure mpv dans la version Windows, il faut télécharger mpv pour Windows : j'ai besoin de ton accord pour ce téléchargement.

## Prochains jalons proposés (dans cet ordre)

1. **Vraie lecture dans la fenêtre Myflix** (si l'illusion ne suffit pas) : la vidéo dessinée dans Myflix même. Gros jalon : module natif (libmpv) compilé pour Electron, sur Mac puis Windows.
2. **App signée et notarisée par Apple** : plus d'avertissement au premier lancement. Demande un compte développeur Apple (99 € par an).
