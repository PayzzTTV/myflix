// Words that differ between macOS and Windows, shared by the main process and the UI.

export type Os = 'mac' | 'windows'

export function osOf(platform: string): Os {
  return platform === 'win32' ? 'windows' : 'mac'
}

export interface OsText {
  /** « dans le Finder » */
  inFileManager: string
  /** « Afficher dans le Finder » */
  reveal: string
  /** « la Corbeille de macOS » */
  trash: string
  /** what to click in the Trash to put an item back */
  restoreAction: string
  /** where the TMDB key is kept */
  keyStore: string
  /** a library folder the OS refuses to let Myflix read */
  folderBlocked: string
}

export const OS_TEXT: Record<Os, OsText> = {
  mac: {
    inFileManager: 'dans le Finder',
    reveal: 'Afficher dans le Finder',
    trash: 'la Corbeille de macOS',
    restoreAction: '« Remettre en place »',
    keyStore: 'dans le trousseau de macOS',
    folderBlocked:
      'macOS bloque l’accès à ce dossier. Autorise Myflix dans Réglages Système › Confidentialité et sécurité › Fichiers et dossiers (ou Accès complet au disque), puis réessaie.'
  },
  windows: {
    inFileManager: 'dans l’Explorateur de fichiers',
    reveal: 'Afficher dans l’Explorateur',
    trash: 'la Corbeille de Windows',
    restoreAction: '« Restaurer »',
    keyStore: 'chiffrée avec ton compte Windows',
    folderBlocked: 'Windows refuse l’accès à ce dossier. Vérifie que ton compte a le droit de le lire (clic droit › Propriétés › Sécurité), puis réessaie.'
  }
}

export function osText(platform: string): OsText {
  return OS_TEXT[osOf(platform)]
}
