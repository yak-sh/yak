import type { Application } from '@yaks/web/app'
import { builtinPages } from './pages.ts'

// Source assets a door serves without importing the app into its host process.
export let entry: URL = new URL('./main.tsx', import.meta.url)
let dashboard = (sheet: string) =>
  new URL(import.meta.resolve(`@yaks/dashboard/${sheet}.css`))

/** The sidebar's, the Updates cards' and the Connections page's sheets, then the app's own. */
export let styles: URL[] = [
  dashboard('Sidebar'),
  dashboard('Update'),
  new URL(import.meta.resolve('@yaks/connections/connections.css')),
  new URL('./styles.css', import.meta.url),
]

// The ./web facet contributes this app to whichever browser door is configured.
export let app: Application = {
  entry,
  pages: builtinPages,
  styles,
  mount: new URL('./mount.tsx', import.meta.url),
}
