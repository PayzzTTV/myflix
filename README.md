# Myflix

Myflix est un « Netflix » local pour les séries et les films rangés sur ton Mac (ou ton PC Windows). Il range tes fichiers par série, saison et épisode, retient où tu t'es arrêté et lance la lecture dans [mpv](https://mpv.io).

- **Tout reste sur ton Mac.** Il n'y a ni serveur, ni port réseau, ni compte, ni statistiques d'usage. La seule connexion possible est vers TMDB, pour les affiches et les résumés, et seulement si tu y mets une clé.
- **Tes fichiers ne bougent pas.** Myflix ne renomme, ne déplace et ne modifie jamais tes vidéos. La seule exception est l'option « mettre à la corbeille » des épisodes terminés : tu l'actives toi-même, et elle peut être annulée.
- **Usage personnel.** Myflix sert à regarder tes propres médias, stockés légalement sur ton Mac.

**Pour installer Myflix pas à pas, suis le [tuto d'installation](INSTALLATION.md).**

---

## 1. Installer

### Choisir le bon fichier

Il y a deux fichiers `.dmg` : prends celui qui correspond à ton Mac.

| Ton Mac | Fichier |
| --- | --- |
| Puce Apple (M1, M2, M3, M4…) | `Myflix-x.y.z-arm64.dmg` |
| Processeur Intel | `Myflix-x.y.z-x64.dmg` |

Pour savoir lequel tu as : menu  → **À propos de ce Mac**, puis regarde la ligne **Puce** ou **Processeur**.

### Copier l'app

1. Double-clique sur le `.dmg`.
2. Glisse **Myflix** sur le dossier **Applications**.
3. Éjecte le disque « Myflix » dans le Finder.

### Sur un PC Windows

1. Lance `Myflix-x.y.z-setup-x64.exe`.
2. Windows affiche « Windows a protégé votre ordinateur » parce que Myflix n'est pas signé par un éditeur payant. Clique sur **Informations complémentaires**, puis **Exécuter quand même**.
3. Suis l'installation. Un raccourci Myflix est créé sur le Bureau et dans le menu Démarrer.

Pour installer mpv sur Windows, le plus simple est d'ouvrir Myflix et de cliquer sur **Installer mpv** : une fenêtre de commande lance `winget install shinchiro.mpv`. Tu peux aussi le faire toi-même dans PowerShell :

```powershell
winget install --id shinchiro.mpv --exact
```

Si mpv est déjà installé ailleurs (Scoop, Chocolatey, dossier téléchargé depuis [mpv.io](https://mpv.io/installation)), clique sur **Choisir mpv.exe…** et montre-le à Myflix.

### Installer mpv sur Mac (le lecteur vidéo)

Myflix utilise mpv pour lire les vidéos. **La version pour puce Apple (`arm64`) contient déjà mpv** quand elle a été construite sur un Mac où mpv est installé avec Homebrew : il n'y a alors rien à installer. Un mpv installé sur le Mac reste prioritaire.

Sinon (version Intel, ou app construite sans mpv), installe mpv avec [Homebrew](https://brew.sh).

1. Ouvre le **Terminal** (Applications → Utilitaires).
2. Si Homebrew n'est pas encore installé, colle la commande donnée sur [brew.sh](https://brew.sh) et suis les instructions.
3. Installe mpv :

```bash
brew install mpv
```

Si tu lances Myflix sans mpv, l'app te le signale et te propose de lancer l'installation dans le Terminal.

---

## 2. Premier lancement

Myflix n'est pas signé avec un compte développeur Apple, donc macOS bloque le premier lancement.

1. Dans **Applications**, fais un **clic droit** (ou ctrl-clic) sur **Myflix**, puis choisis **Ouvrir**.
2. Dans la fenêtre d'avertissement, clique encore sur **Ouvrir**.

Ensuite, Myflix s'ouvre normalement, par un double-clic.

**Sur les macOS récents (Sequoia et suivants)**, le clic droit ne suffit parfois plus. Dans ce cas :

1. Essaie d'ouvrir Myflix une fois et ferme l'avertissement.
2. Va dans **Réglages Système → Confidentialité et sécurité**.
3. Tout en bas, en face de « Myflix a été bloqué », clique sur **Ouvrir quand même** et confirme.

### Ajouter tes dossiers

1. Ouvre **Réglages** (la roue dentée en haut à droite), section **Dossiers de la bibliothèque**.
2. Ajoute le ou les dossiers où sont rangées tes séries et tes films. Les disques externes sont acceptés.
3. Myflix analyse les dossiers et remplit l'accueil. Les fichiers qu'il n'arrive pas à classer apparaissent dans **À vérifier**.

macOS peut te demander l'autorisation d'accéder au dossier Téléchargements, à Documents ou à un disque externe : accepte, sinon Myflix ne voit pas les vidéos.

Les noms que Myflix reconnaît le mieux :

```
Séries/Nom De La Série/Saison 1/Nom.De.La.Serie.S01E02.mkv
Films/Nom Du Film (2019).mp4
```

Formats lus : mkv, mp4, m4v, mov, avi, webm, ts, m2ts, wmv et flv.

---

## 3. Affiches et résumés (clé TMDB, facultatif)

Sans clé, Myflix fonctionne avec des affiches générées. Avec une clé gratuite de [TMDB](https://www.themoviedb.org), il ajoute les vraies affiches, les résumés en français, les genres, les notes, les titres des épisodes et leurs vignettes.

### Obtenir la clé

1. Crée un compte gratuit sur [themoviedb.org](https://www.themoviedb.org/signup) et confirme ton adresse e-mail.
2. Dans ton compte, ouvre **Paramètres → API** ([lien direct](https://www.themoviedb.org/settings/api)).
3. Demande une clé pour un **usage personnel** et remplis le court formulaire.
4. Copie la **clé d'API** (32 caractères) ou le **jeton d'accès en lecture** (une longue chaîne qui commence par `eyJ`). Les deux fonctionnent.

### La coller dans Myflix

1. Ouvre **Réglages → Affiches et résumés**.
2. Colle la clé, puis clique sur **Enregistrer**.

Myflix vérifie la clé auprès de TMDB, puis la range chiffrée dans le **Trousseau** de macOS. Elle n'est jamais écrite en clair sur le disque.

Les affiches et les réponses de TMDB sont gardées en cache sur ton Mac. Une fois chargées, elles restent disponibles même sans Internet.

Si Myflix s'est trompé de série ou de film, ouvre sa fiche, puis **Plus… → « Ce n'est pas la bonne série ? »** pour choisir la bonne, ou garder l'affiche générée.

> Ce produit utilise l'API TMDB mais n'est ni approuvé ni certifié par TMDB.
> L'attribution complète se trouve dans **Myflix → À propos de Myflix**.

---

## 4. Au quotidien

### Raccourcis dans Myflix

| Touche | Action |
| --- | --- |
| `/` | Rechercher |
| Flèches | Se déplacer entre les affiches |
| `Entrée` | Ouvrir ou lancer |
| `Échap` | Revenir en arrière |

### Raccourcis pendant la lecture (fenêtre mpv)

Sur Mac, la vidéo s'ouvre à la place de la fenêtre Myflix : même taille, même endroit, en plein écran si Myflix l'était. Elle n'a pas d'icône à part dans le Dock ni dans Cmd-Tab. Si tu reviens sur Myflix pendant la lecture (Dock, Cmd-Tab), la barre « Lecture en cours » en bas te propose **Revenir à la vidéo** (elle se rouvre au même endroit) ou **Fermer la vidéo**. Ferme-la (`q` ou le bouton ✕ en haut à gauche) pour retrouver ta bibliothèque ; Myflix revient alors là où était la vidéo.

| Touche | Action |
| --- | --- |
| `Espace` | Pause / lecture |
| `←` `→` | Reculer / avancer de 10 s |
| `↑` `↓` | Volume |
| `f` | Plein écran |
| `m` | Couper le son |
| `j` / `v` | Changer de sous-titres / de piste audio |
| `n` / `p` | Épisode suivant / précédent |
| `i` | Passer le générique (ou marquer son début, puis sa fin) |
| `Maj` + `i` | Marquer le générique à nouveau |
| `q` | Fermer le lecteur |

Bouge la souris pour afficher les commandes ; elles disparaissent après quelques secondes de lecture :

- en haut : **✕** pour revenir à Myflix, le volume, le plein écran ;
- en bas : le titre, la barre de progression (survole-la pour voir un aperçu de la vidéo, clique ou fais glisser pour te déplacer), reculer et avancer de 10 s, pause, **Épisode suivant**, et la bulle pour choisir la piste **audio** et les **sous-titres**.

Un clic sur la vidéo met en pause, un double-clic passe en plein écran, la molette règle le volume.

Des boutons apparaissent aussi sur la vidéo : **Passer le générique** pendant le générique d'une série, et **Épisode suivant** dans les dernières secondes d'un épisode puis à la fin, avec un compte à rebours. Tu peux cliquer dessus ou utiliser les touches.

**Passer le générique** apparaît tout seul :

1. quand le fichier a un chapitre de générique (« Opening », « Intro », « Générique », « OP »…), ce qui est courant dans les MKV ;
2. sinon, en comparant le son de l'épisode avec celui de l'épisode d'avant et d'après : le passage qu'ils ont en commun au début est le générique. L'analyse se fait en arrière-plan quand tu lances un épisode. Elle écoute ses 10 premières minutes en quelques secondes, et le résultat est retenu. Il faut au moins deux épisodes de la série sur ton Mac.

Si rien n'est trouvé, ou si Myflix se trompe, marque le générique toi-même pendant un épisode : `i` quand il commence, puis `i` quand il se termine (`Maj` + `i` pour le marquer à nouveau). Ton repère vaut pour toute la série et passe avant la détection automatique. Tu peux aussi le modifier ou le réinitialiser sur la fiche de la série.

**Épisode suivant** apparaît aussi dès que le **générique de fin** commence, avec son compte à rebours, pendant que le générique continue de passer. Myflix le repère de la même façon : un chapitre « Ending », « Credits » ou « Générique de fin » dans le fichier, sinon le son que la fin de l'épisode partage avec celle des épisodes voisins (ses 5 dernières minutes). Si tu reviens en arrière avant le générique de fin, le compte à rebours s'annule. Au dernier épisode disponible, le générique passe jusqu'au bout.

Ces raccourcis et ces boutons ne concernent que les fenêtres mpv ouvertes par Myflix. Ta configuration mpv personnelle n'est pas modifiée.

### Épisodes terminés

Dans **Réglages → Épisodes terminés**, ou sur la fiche d'une série, tu choisis ce qui se passe quand un épisode est fini :

- **le garder** ;
- **le marquer comme vu** ;
- **le mettre à la corbeille**.

L'option corbeille déplace le fichier dans la **Corbeille de macOS**, jamais ailleurs, et seulement quand tu es passé à l'épisode suivant. Tu peux l'annuler avec **Édition → Remettre le dernier fichier mis à la corbeille**, ou depuis le Finder avec **Remettre en place**.

### Où sont mes données ?

La bibliothèque (progression, réglages, cache des affiches) est rangée ici :

```
~/Library/Application Support/Myflix/      (Mac)
%APPDATA%\Myflix\                           (Windows)
```

Supprimer ce dossier remet Myflix à zéro, sans toucher à tes vidéos. Sur Mac, la clé TMDB est dans le Trousseau, sous le nom « Myflix Safe Storage » ; sur Windows, elle est chiffrée avec ton compte Windows.

### Mettre Myflix à jour (Mac)

Myflix ne se met jamais à jour tout seul par Internet. Quand le code de ton dossier `myflix` contient une nouvelle version, Myflix l'affiche en bas à droite : **Nouvelle version de Myflix → Mettre à jour**. Le Terminal s'ouvre, reconstruit l'app, la remplace dans Applications et la relance. Ta bibliothèque et ta progression sont gardées.

Tu peux faire la même chose à la main, depuis le dossier du projet :

```bash
npm run install-app
```

---

## 5. En cas de problème

**« Myflix est endommagé et ne peut pas être ouvert »**
macOS a mis l'app en quarantaine. Dans le Terminal :

```bash
xattr -dr com.apple.quarantine /Applications/Myflix.app
```

Relance ensuite l'app avec un clic droit → **Ouvrir**.

**« mpv est introuvable » alors que je l'ai installé**
Myflix cherche mpv dans `/opt/homebrew/bin` (puce Apple) et dans `/usr/local/bin` (Intel). Vérifie l'installation :

```bash
brew list mpv
```

Si mpv n'est pas listé, réinstalle-le :

```bash
brew reinstall mpv
```

**Une vidéo ne se lance pas ou s'arrête aussitôt**
Essaie de l'ouvrir directement avec mpv pour voir le message d'erreur :

```bash
mpv "/chemin/vers/la/video.mkv"
```

Un fichier encore en cours de téléchargement (modifié il y a moins d'une minute) est ignoré jusqu'à ce qu'il soit complet.

**Mes vidéos n'apparaissent pas**

- Vérifie que le dossier est bien listé dans **Réglages → Dossiers de la bibliothèque**.
- Vérifie que Myflix a l'autorisation d'y accéder : **Réglages Système → Confidentialité et sécurité → Fichiers et dossiers** (ou **Accès complet au disque** pour un disque externe).
- Regarde l'écran **À vérifier** : les fichiers mal nommés s'y trouvent.

**Pas d'affiches alors que j'ai mis une clé TMDB**

- Vérifie que le Mac est connecté à Internet.
- Ouvre **Réglages → Affiches et résumés** : l'état et l'éventuelle erreur (clé refusée, hors ligne…) y sont affichés.
- Le bouton **Mettre à jour les informations** de cette section relance la recherche.

**Windows : « Windows a protégé votre ordinateur »**
Clique sur **Informations complémentaires**, puis **Exécuter quand même**. Ce message n'apparaît qu'au premier lancement de chaque nouvelle version.

**Windows : mpv est installé mais Myflix ne le trouve pas**
Ouvre **Réglages → Lecteur vidéo** (ou la fenêtre « Il manque le lecteur vidéo ») et choisis **mpv.exe** à la main. Après une installation avec winget, relancer Myflix suffit souvent.

**Le disque externe est débranché**
Les séries et films de ce disque restent dans la bibliothèque, marqués « Disque non connecté ». Ils se relancent dès que le disque est rebranché, et ta progression n'est pas perdue.

---

## Pour les développeurs

Il faut Node 22 ou plus récent, et mpv installé avec Homebrew.

À la construction (`npm run dist`, `npm run install-app`), `scripts/bundle-mpv.mjs` copie dans l'app le mpv de Homebrew, ses bibliothèques et MoltenVK (environ 66 Mo, rien n'est téléchargé). S'il n'y a pas de mpv Homebrew pour ce processeur, l'app est construite sans et utilise le mpv installé. mpv et FFmpeg sont des logiciels libres sous licence GPL/LGPL : leur code source est sur [mpv.io](https://mpv.io) et [ffmpeg.org](https://ffmpeg.org).

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

Pour construire les `.dmg` (arm64 et x64) dans `release/<version>/` :

```bash
npm run dist
```

Pour construire l'installateur Windows (x64), depuis un Mac ou un PC :

```bash
npm run dist:win
```

Pour reconstruire et remplacer l'app installée sur ce Mac :

```bash
npm run install-app
```

L'icône se régénère depuis `build/icon.svg` :

```bash
npm run make-icon
```
