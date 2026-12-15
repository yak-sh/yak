/** A page's trail and the picture it takes of itself. @module */
import { type Clock, within } from '@yaks/fp'
import { redacted } from '@yaks/tracker/report'
import { TRAIL_LENGTH, TRAIL_WIDTH } from './limits.ts'
import type { Page } from './page.ts'

/** Never include what someone typed or what an app marks as private. */
export let PRIVATE: string =
  'input, textarea, select, [contenteditable], [data-private], [data-sensitive]'

type Crumbs = { category: string; message: string }[]
let crumbKey = Symbol.for('yaks.report-context')

/** Read the tracker’s scrubbed trail before asking the page to draw. */
export let trailOf = (win: Window, path?: string): string[] => {
  let host = win as Window & { [crumbKey]?: () => Crumbs }
  let crumbs = host[crumbKey]?.() ?? []
  if (path) crumbs = [...crumbs, { category: 'page', message: path }]
  return crumbs
    .slice(-TRAIL_LENGTH)
    .map(({ category, message }) =>
      redacted(`${category}: ${message}`).slice(0, TRAIL_WIDTH)
    )
}

/** Report a failure the page caught, even when feedback can continue. */
export let report = (error: unknown, tag: string): void => {
  let caught = Reflect.get(globalThis, Symbol.for('yaks.report-caught'))
  if (caught) caught(error, tag)
  else globalThis.reportError?.(error)
}

let failed = (error: unknown) => {
  report(error, 'Page snapshot')
  return null
}

type Painter = { pageImage: (doc: Document) => Promise<Blob | null> }
type Load = (url: string) => Promise<Painter>

/** A host can preload the painter while a person writes their message.
 * An app uses its own mount for the script. The host page serves it at /. */
export let camera = (
  doc: Document,
  api = '',
  load: Load = (url) => import(url),
  clock?: Clock,
): { warm: () => Promise<void>; take: () => Promise<Blob | null> } => {
  let painting: Promise<Painter> | undefined
  let painter = async () => {
    try {
      let path = (api ? api + 'api/' : '/') + '_operator-page-image.js'
      painting ??= load(new URL(path, doc.baseURI).href)
      return await painting
    } catch (error) {
      painting = undefined
      throw error
    }
  }
  return {
    warm: async () => {
      await painter().catch(failed)
    },
    take: () =>
      within(
        painter().then(({ pageImage }) => pageImage(doc)).catch(failed),
        3000,
        clock,
      ),
  }
}

let dataUrl = (image: Blob) =>
  new Promise<string>((resolve, reject) => {
    let reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(image)
  })

/** The local preview and the context sent if the person chooses to share it.
 * A page that cannot be drawn can still send its trail. */
export let capture = async (
  doc: Document,
  api = '',
  load?: Load,
): Promise<Page> => {
  let trail = trailOf(doc.defaultView!, doc.location?.pathname)
  let image = await camera(doc, api, load).take()
  let screenshot = image && await dataUrl(image).catch(failed)
  return screenshot ? { trail, screenshot } : { trail }
}
