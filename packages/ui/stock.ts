/**
 * The stock kit, every part in Linen, for a page that asks for it: a yaks
 * app's page imports this and awaits it before drawing, and its controls wear
 * the kit. The page's own sheets come after it, so the page wins.
 *
 * ```ts ignore
 * import { wearStock } from '@yaks/ui/stock'
 * await wearStock()
 * ```
 *
 * The sheet is one file the compiler writes beside this module
 * (wear-build.ts), so a page loads no part modules to get it. package.json
 * names it in `yaksSheets`, so a page served from a release whose scripts
 * reach this module already links it in its head (@yaks/platform/asset-url
 * `assetMaps`) and paints in it once; `wearStock` then finds it linked. A
 * page that composes its own kit, theme or skin uses `@yaks/ui/wear`.
 *
 * @module
 */

/** The stock Linen stylesheet generated for compiled browser packages. */
export let linenAsset = 'wear-linen.css'

/** Link a sheet before `before`, settling true once it loads and false if it
 * fails; `forget` takes a failed link back out. */
export let linkSheet = (
  doc: Document,
  before: Element | null,
  href: string,
  forget = false,
): Promise<boolean> =>
  new Promise<boolean>((done) => {
    let link = doc.createElement('link')
    link.rel = 'stylesheet'
    link.href = href
    link.onload = () => done(true)
    link.onerror = () => {
      if (forget) link.remove()
      done(false)
    }
    doc.head.insertBefore(link, before)
  })

/** Link the stock kit's sheet before the page's first stylesheet, once,
 * settling when it has loaded or failed. */
export let wearStock = async (
  doc: Document = document,
  moduleUrl: string = import.meta.url,
): Promise<void> => {
  let href = new URL(linenAsset, moduleUrl).href
  let linked = [
    ...doc.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]'),
  ]
    .some((l) => l.href == href)
  if (linked) return
  await linkSheet(doc, doc.querySelector('link[rel=stylesheet],style'), href)
}
