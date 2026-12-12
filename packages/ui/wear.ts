/**
 * Dressing a browser page in a composition: its theme, what every theme
 * derives, and each part's sheet, linked ahead of the page's own stylesheet,
 * so the page, which sets its own colours and type in the theme's names
 * (`--bg`, `--accent`, `--font`, `--size`), wins.
 *
 * ```ts ignore
 * import { kits, themes } from '@yaks/ui/ui'
 * import { wear } from '@yaks/ui/wear'
 * await wear({ kits, theme: themes.linen }) // then render: nothing paints undressed
 * ```
 *
 * @module
 */

import { addresses, kits, linenAddresses, linenAsset, themes } from './kit.ts'
import type { Composition, Kit, Theme } from './theme.ts'
import { linkSheet } from './stock.ts'

/** What wear took before it took a composition: a theme and kits, in any
 * order (`wear(themes.linen, kits.base)`). Shipped app code still calls it so,
 * and a served release is recompiled against this module, so it keeps
 * dressing the page. */
export type Look = Kit | Theme

let isTheme = (look: Look): look is Theme => typeof look.css == 'function'

/** The composition `looks` name: their theme (Linen when none does) and their
 * kits, each under its stock name where it is a stock kit, so the stock kits
 * in Linen are the stock composition and load as its one sheet. */
export let composed = (looks: Look[]): Composition => {
  let named = new Map(Object.entries(kits).map(([name, kit]) => [kit, name]))
  let worn = [...new Set(looks.filter((look) => !isTheme(look)))] as Kit[]
  let stock = worn.length == named.size && worn.every((kit) => named.has(kit))
  return {
    theme: looks.find(isTheme) ?? themes.linen,
    kits: stock ? kits : Object.fromEntries(
      worn.map((kit, i) => [named.get(kit) ?? `kit${i}`, kit]),
    ),
  }
}

let composition = (c: Composition | Look, looks: Look[]): Composition =>
  'kits' in c && 'theme' in c
    ? c as Composition
    : composed([c as Look, ...looks])

/** Link the sheets `c` dresses a page in (`addresses`), before the page's
 * first stylesheet, settling once each has loaded or failed. */
export let wear = (
  c: Composition | Look,
  ...looks: Look[]
): Promise<void> => wearIn(document, composition(c, looks))

// Compiled browser packages carry the kit beside the original CSS. Outside
// that catalog the original stylesheet URLs stand on their own.
let combined = (
  at: string,
  c: Composition,
  wanted: string[],
): string | undefined => {
  if (c.kits != kits || c.theme != themes.linen || c.skin) return
  let bundle = new URL(linenAsset, at)
  if (!/^\/__packages\/[a-f0-9]{64}\/resources\//.test(bundle.pathname)) return
  let stock = linenAddresses()
  if (
    stock.length == wanted.length && stock.every((href, i) => wanted[i] == href)
  ) {
    return bundle.href
  }
}

/** {@link wear} into a given document. A sheet already linked is left. */
export let wearIn = async (
  doc: Document,
  worn: Composition | Look[],
  moduleUrl: string = import.meta.url,
): Promise<void> => {
  let c = Array.isArray(worn) ? composed(worn) : worn
  let linked = new Set(
    [...doc.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]')]
      .map((l) => l.href),
  )
  let first = doc.querySelector('link[rel=stylesheet],style')
  let wanted = addresses(c)
  let bundle = combined(moduleUrl, c, wanted)
  if (bundle && linked.has(bundle)) return
  if (
    bundle && wanted.every((href) => !linked.has(href)) &&
    await linkSheet(doc, first, bundle, true)
  ) return
  await Promise.all(
    wanted.filter((href) => !linked.has(href)).map((href) =>
      linkSheet(doc, first, href)
    ),
  )
}
