/** Address files a kit sheet points at alongside the site and its mounted
 * copies. The build collects the originals once, including filter fragments. */
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  clover,
  cloverLight,
  cloverSkin,
  type Colors,
  kits,
  linen,
  linenLight,
  type Native,
  native,
  pencil,
  type Skin,
  type Theme,
} from '@yaks/ui'
import { kits as dashboard } from '@yaks/dashboard/ui'
import { skin } from './skins.ts'

type Look = { theme: Theme; skin: Skin; light: Colors }

let looks: Record<string, Look> = {
  clover: { theme: clover, skin: cloverSkin, light: cloverLight },
  pencil: { theme: linen, skin: pencil, light: linenLight },
}

export let productSkin = (name?: string | null): Look => looks[skin(name)]

/** The phone receives just its skin, with both system appearances so a
 * change between light and dark works offline. */
type Appearance = { colors: Colors; classes: Native }

export let nativeLooks = (
  name: string,
): { light: Appearance; dark: Appearance } => {
  let { theme, skin, light } = productSkin(name)
  let appearance = (colors: Colors) => ({
    colors,
    classes: native({
      kits: { ...kits, ...dashboard },
      theme: { ...theme, colors },
      skin,
    }),
  })
  return { light: appearance(light), dark: appearance(theme.colors) }
}

let repo = fileURLToPath(new URL('../../', import.meta.url))
let files = /url\("(file:\/\/[^"#]+)(#[^"]*)?"\)/g

export let kitAssets = (pointed?: Map<string, URL>) => (css: string): string =>
  css.replace(files, (_, file, fragment = '') => {
    let at = `_ui/${relative(repo, fileURLToPath(file))}`
    pointed?.set(at, new URL(file))
    return `url("${at}${fragment}")`
  })
