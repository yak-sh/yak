import { h } from 'preact'
import { Sheet } from './look/parts/Sheet.ts'

// The studio and gallery both show a grid of sheets. A larger copy is
// requested only when opened in the lightbox or followed as a link.
export let Picture = ({ src, alt }: { src: string; alt: string }) => {
  let at = (width: number) => src + '&width=' + width
  return h(
    Sheet.Art,
    {
      as: 'a',
      href: at(2048),
      'data-lightbox': '',
      'aria-label': 'Zoom in on ' + alt,
    },
    h(Sheet.Line, {
      alt,
      src: at(640),
      srcset: [360, 480, 640, 960, 1280].map((w) => `${at(w)} ${w}w`).join(
        ', ',
      ),
      sizes: 'auto, (max-width: 700px) 100vw, (max-width: 1050px) 50vw, 23rem',
      loading: 'lazy',
      decoding: 'async',
    }),
  )
}
