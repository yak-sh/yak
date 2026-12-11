import { LightboxShell } from '@yaks/ux/lightbox'
import { type ComponentChildren, Fragment, h } from 'preact'
import { draw, framed, pageFile } from './site/frame.ts'
import { Proof } from './site/parts.ts'

export let previewPath = (key: string) =>
  'preview?book=' + encodeURIComponent(key)

export let seen = (page: { role: string; number: number }) =>
  page.role === 'cover' ? 'Cover' : `Page ${page.number}`

type Leaf = Parameters<typeof seen>[0] & { width?: number; height?: number }

// The sizes the platform resizes a picture to (@yaks/platform/blob-images);
// the largest is what a page opens at, to be zoomed.
let WIDTHS = [360, 480, 640, 960, 1280, 1600, 2048]
let FULL = WIDTHS.at(-1)!

type Region = { x: number; y: number; width: number; height: number }

/** Where page `index` of the book at `at` is drawn `width` pixels wide,
 * only its `region` (in fractions of the page) when one is given. */
export let pageImage = (
  at: string,
  index: number,
  width: number,
  region?: Region,
) =>
  `${at}&page=${index}&width=${width}` +
  (region ? `&crop=${[region.x, region.y, region.width, region.height]}` : '')

// A cover is the whole wrap, across the book; a page is one of a spread
// beside the phone's single column.
let sizes = (page: Leaf) =>
  page.role === 'cover'
    ? '(max-width: 760px) 100vw, 52rem'
    : '(max-width: 760px) 100vw, 26rem'

let picture = (at: string, page: Leaf, index: number) =>
  h(
    Proof.Page,
    {
      mod: page.role === 'cover'
        ? 'cover'
        : page.number % 2
        ? 'recto'
        : 'verso',
    },
    h(
      Proof.Open,
      {
        href: pageImage(at, index, FULL),
        'data-lightbox': '',
        'aria-label': `Open ${seen(page)} full size`,
      },
      h(Proof.Image, {
        src: pageImage(at, index, 960),
        srcset: WIDTHS.map((w) => `${pageImage(at, index, w)} ${w}w`).join(
          ', ',
        ),
        sizes: sizes(page),
        width: page.width,
        height: page.height,
        alt: seen(page),
        loading: page.role === 'cover' ? 'eager' : 'lazy',
        decoding: 'async',
      }),
    ),
    h(Proof.Caption, {}, seen(page)),
  )

/** Every page of the book in print order, the cover first; pressing one
 * opens it full size over the page, to zoom and step through the rest. */
export let Preview = (
  { document, at }: { document: { pages: Leaf[] }; at: string },
) => {
  let leaves = document.pages.map((page, index) => ({ page, index }))
  let covers = leaves.filter(({ page }) => page.role === 'cover')
  let inside = leaves.filter(({ page }) => page.role !== 'cover')
  return h(
    Fragment,
    {},
    h(
      Proof,
      { mod: 'book', 'data-lightbox-group': '' },
      h(
        Proof.Pages,
        { role: 'region', 'aria-label': 'Book pages' },
        [...covers, ...inside].map(({ page, index }) =>
          picture(at, page, index)
        ),
      ),
    ),
    h(LightboxShell, {}),
  )
}

/** A page that shows a book (book.html, whose script opens its pages full
 * size), titled `title`, holding `main`. Its file is asked for at once, so
 * the reads a door makes before it draws the page run beside that one. */
export let bookPage = (
  files: { fetch(path: string): Promise<Response> },
  base: string,
): BookPage => {
  let file = pageFile(files, 'book.html')
  // A door that draws no page never waits on its file.
  file.catch(() => {})
  return async (title, main) => {
    let page = await file
    if (page === null) throw new Error('The release has no book.html')
    return framed(page, base, { title, main: draw(base, main) })
  }
}

export type BookPage = (
  title: string,
  main: ComponentChildren,
) => Promise<string>
