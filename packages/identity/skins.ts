/** A person's choice of appearance. These names travel without the kit
 * compositions, which only the asset builder needs. */
import { skinChoice } from '@yaks/ui/skins'

export let SKINS = [
  { name: 'clover', label: 'Clover' },
  { name: 'pencil', label: 'Pencil' },
] as const

export let skin = (name?: string | null): (typeof SKINS)[number]['name'] =>
  skinChoice(SKINS, name).name

export let nativeSkin = (name?: string | null): string =>
  `_skin-${skin(name)}.json`

/** The visitor's feedback button, without any editor tools. */
export let FEEDBACK_PILL = '_feedback-pill.js'

// Keep answering the original path for apps already open.
export let sidecarScript = (name?: string | null): string =>
  skin(name) === SKINS[0].name ? '_sidecar.js' : `_sidecar-${skin(name)}.js`

// Keep the published addresses of the default kit and platform page.
export let kitSheet = (name?: string | null): string =>
  skin(name) === SKINS[0].name ? '_ui.css' : `_ui-${skin(name)}.css`

export let pageSheet = (name?: string | null): string =>
  skin(name) === SKINS[0].name ? 'pages.css' : `_pages-${skin(name)}.css`
