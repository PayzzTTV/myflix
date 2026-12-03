import { osOf, osText } from '@shared/os'

/** Words that differ between macOS and Windows (Finder / Explorateur…). */
export const OS = osText(window.myflix.platform)
export const IS_WINDOWS = osOf(window.myflix.platform) === 'windows'
