# Installer Myflix — tuto pas à pas

Ce tuto part de zéro. Il faut 15 à 20 minutes, surtout du téléchargement.

Tu as deux chemins possibles :

- **On t'a donné un fichier d'installation** (`.dmg` sur Mac, `setup.exe` sur Windows) : va directement à [Avec un fichier d'installation](#avec-un-fichier-dinstallation).
- **Tu pars du code sur GitHub** : suis [Mac](#sur-mac-depuis-github) ou [Windows](#sur-windows-depuis-github). C'est aussi le chemin qui permet les mises à jour en un clic sur Mac.

---

## Sur Mac, depuis GitHub

### 1. Ouvrir le Terminal

Ouvre **Applications → Utilitaires → Terminal**, ou tape « Terminal » dans Spotlight (`⌘` + `Espace`).

Chaque commande ci-dessous se colle dans le Terminal et se valide avec `Entrée`.

### 2. Installer Homebrew

Homebrew installe des logiciels en ligne de commande. Si tu l'as déjà, passe à l'étape 3.

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Le Terminal te demande ton mot de passe de session Mac : c'est normal, et rien ne s'affiche pendant que tu le tapes. À la fin, Homebrew affiche deux ou trois commandes « Next steps » : copie-les et lance-les. Elles rendent la commande `brew` disponible.

### 3. Installer les outils et le lecteur vidéo

```bash
brew install node git mpv
```

- **node** sert à construire l'app ;
- **git** sert à récupérer le code ;
- **mpv** est le lecteur vidéo : c'est lui qui lit tes MKV, le x265, la 4K, l'AC3, le DTS…

### 4. Récupérer Myflix

```bash
git clone https://github.com/PayzzTTV/myflix.git ~/myflix
```

```bash
cd ~/myflix
```

### 5. Installer les dépendances

```bash
npm install
```

Compte une à deux minutes.

### 6. Construire et installer l'app

```bash
npm run install-app
```

La commande construit Myflix pour ton Mac (puce Apple ou Intel), le copie dans **Applications** et l'ouvre. Comme l'app est construite sur ton Mac, macOS ne devrait pas afficher d'avertissement.

C'est installé. Passe à [Premiers pas](#premiers-pas).

---

## Sur Windows, depuis GitHub

### 1. Ouvrir PowerShell

Clic droit sur le bouton Démarrer → **Terminal** (ou **Windows PowerShell**).

### 2. Installer les outils et le lecteur vidéo

`winget` est déjà présent sur Windows 10 et 11 :

```powershell
winget install --id OpenJS.NodeJS.LTS --exact
```

```powershell
winget install --id Git.Git --exact
```

```powershell
winget install --id shinchiro.mpv --exact
```

**Ferme puis rouvre le Terminal** pour que Windows trouve les nouvelles commandes.

### 3. Récupérer Myflix et l'installer

```powershell
git clone https://github.com/PayzzTTV/myflix.git $HOME\myflix
```

```powershell
cd $HOME\myflix
```

```powershell
npm install
```

```powershell
npm run dist:win
```

L'installateur est créé dans `release\0.1.0\Myflix-0.1.0-setup-x64.exe`. Double-clique dessus, puis suis [Avec un fichier d'installation](#sur-windows) à partir de l'étape 2.

---

## Avec un fichier d'installation

### Sur Mac

1. Prends le bon fichier : `arm64` pour un Mac à puce Apple (M1, M2, M3, M4…), `x64` pour un Mac Intel. Pour savoir lequel tu as : menu  → **À propos de ce Mac**.
2. Double-clique sur le `.dmg` et glisse **Myflix** dans **Applications**.
3. **Premier lancement** : fais un clic droit (ou ctrl-clic) sur Myflix → **Ouvrir**, puis encore **Ouvrir**.
   Sur les macOS récents, si ça ne suffit pas : **Réglages Système → Confidentialité et sécurité**, tout en bas, **Ouvrir quand même**.
4. Avec le fichier `arm64`, mpv est en général déjà inclus dans l'app : rien à faire. Si Myflix affiche « Il manque le lecteur vidéo » (par exemple avec le fichier `x64`), installe mpv (voir [étape 2 et 3 du tuto Mac](#2-installer-homebrew)) :

```bash
brew install mpv
```

### Sur Windows

1. Double-clique sur `Myflix-x.y.z-setup-x64.exe`.
2. Windows affiche « Windows a protégé votre ordinateur » : clique sur **Informations complémentaires**, puis **Exécuter quand même**. Myflix n'est simplement pas signé par un éditeur payant.
3. Choisis le dossier d'installation, puis **Installer**. Des raccourcis sont créés sur le Bureau et dans le menu Démarrer.
4. Si mpv manque, Myflix te propose de l'installer au premier lancement.

---

## Premiers pas

1. **Ajoute tes vidéos** : roue dentée en haut à droite → **Réglages → Dossiers de la bibliothèque → Ajouter**. Choisis le dossier où sont tes séries et tes films (Téléchargements, un disque externe…).
   Si macOS demande l'accès au dossier, accepte.
2. **Regarde** : clique sur une affiche, puis **Lecture**. La vidéo s'ouvre dans la fenêtre de lecture mpv.
3. **Facultatif : les vraies affiches.** Crée une clé gratuite sur [themoviedb.org](https://www.themoviedb.org/settings/api), puis colle-la dans **Réglages → Affiches et résumés**.

---

## Mettre à jour

### Sur Mac

Récupère la dernière version du code :

```bash
cd ~/myflix && git pull
```

Au prochain lancement, Myflix affiche **Nouvelle version de Myflix → Mettre à jour**. Un clic suffit : l'app se reconstruit, se remplace et se relance. Tu peux aussi lancer la mise à jour toi-même :

```bash
npm run install-app
```

Ta bibliothèque, ta progression et tes réglages sont gardés.

### Sur Windows

```powershell
cd $HOME\myflix
```

```powershell
git pull
```

```powershell
npm run dist:win
```

Relance ensuite l'installateur créé dans `release\` : il remplace l'ancienne version et garde tes données.

---

Un souci ? Regarde la section **En cas de problème** du [README](README.md#5-en-cas-de-problème).
