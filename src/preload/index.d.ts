import type { MyflixApi } from '../shared/api'

declare global {
  interface Window {
    myflix: MyflixApi
  }
}
