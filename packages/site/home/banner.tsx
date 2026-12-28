/** @jsxImportSource react */
// A banner drawn from the home page's scene: the page a social site's header
// picture is taken from. It is the home page's own sky (sky.tsx, sky.css,
// sky.js), laid out around a seat this page places instead of the hero's, so
// a banner is the same drawing at another size. bin/banner.ts writes the page
// with the files it names and takes its picture:
//
//   deno run -A bin/banner.ts x x-words --to ~/shared/x-banner
//
// Every length of a `Banner` is in the picture's own pixels. The page is drawn
// `scale` times larger and the picture scaled down, so its lines stay sharp.
// Night is the page seen dark, as on the home page.
// A banner has no page under it, so its grass stays green to the bottom edge
// where the home page's fades into the page.
import type { ReactElement } from 'react'
import { markup } from '@yaks/html'
import { type Cloud, SINK, Sky } from './sky.tsx'

export type Spot = readonly [x: number, y: number]
export type Box = readonly [x: number, y: number, w: number, h: number]

export type Banner = {
  /** The picture's size, and the most bytes the site takes. */
  size: readonly [w: number, h: number]
  bytes?: number
  /** Where he sits: the middle of his figure, on the line. The scene is laid
   * out around it whether or not he is drawn. */
  seat: Spot
  /** The size of one of his units (sky.tsx): the home page's is about 0.94 in
   * a window 1500 wide. */
  unit: number
  /** The middle of the sun, and of the moon at night. */
  sun: Spot
  moon?: Spot
  night?: boolean
  /** He is the profile picture beside most banners, so he is left out unless
   * asked for. */
  yak?: boolean
  /** The dusk's clouds, each the middle of its base, its width and height;
   * the home page's, around the seat, when left out. */
  clouds?: readonly Box[]
  /** Where the dusk's few birds hang and how many times their size on the
   * home page, or none. */
  birds?: readonly [x: number, y: number, scale?: number]
  /** Words in the home page's type: the corner they start at, the title's
   * size, and how wide they may run. */
  words?: {
    kicker?: string
    title: string
    at: Spot
    size: number
    width?: number
  }
  /** What the site lays over the picture (a profile picture, a crop), and the
   * part it shows everywhere. Drawn only with `guides`. */
  cover?: readonly Box[]
  safe?: Box
}

/** The largest scale, up to 2, at which the page fits Cloudflare's browser
 * window (@yaks/browser/limits) in whole pixels. */
export let scaleOf = (
  [w, h]: readonly [number, number],
  most = 2560,
): number => {
  for (let k = 40; k > 20; k--) {
    if (
      w * k / 20 <= most && h * k / 20 <= most &&
      Number.isInteger(w * k / 20) && Number.isInteger(h * k / 20)
    ) return k / 20
  }
  return 1
}

// sky.js hangs the birds of a still dusk here, in his units.
const HUNG = [150, -230]

// What makes sky.js draw the same still picture every time: the page asks for
// less motion, so nothing flies or walks, and its chances are seeded.
const STILL = `{
  let s = 7
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let media = matchMedia.bind(window)
  window.matchMedia = (q) =>
    q.includes('reduced-motion')
      ? { matches: true, addEventListener() {}, removeEventListener() {} }
      : media(q)
}`

let n2 = (v: number) => Math.round(v * 100) / 100
let px = (v: number) => `${n2(v)}px`

/** The banner's page, which names its files beside it: linen.css, nunito.css,
 * sky.css, sky.js and, with the yak, yak.webp. */
export let banner = (
  b: Banner,
  { scale = scaleOf(b.size), guides = false }: {
    scale?: number
    guides?: boolean
  } = {},
): string => {
  let k = scale, u = b.unit * k
  let [w, h] = b.size.map((v) => v * k)
  let slot = 128 * u
  let box = ([x, y, bw, bh]: Box) => ({
    left: px(x * k),
    top: px(y * k),
    width: px(bw * k),
    height: px(bh * k),
  })
  let at = ([x, y]: Spot) => `left:${px(x * k)};top:${px(y * k)}`
  let units = ([x, y]: Spot) =>
    [(x - b.seat[0]) / b.unit, (y - b.seat[1]) / b.unit] as const
  let clouds = b.clouds?.map(([x, y, cw, ch]): Cloud => [
    ...units([x, y]),
    cw / b.unit,
    ch / b.unit,
  ])
  let birds = 'display:none'
  if (b.birds) {
    let [x, y] = units([b.birds[0], b.birds[1]])
    birds = `transform:translate(${n2(x)}px,${n2(y)}px) scale(${
      b.birds[2] ?? 1
    }) translate(${-HUNG[0]}px,${-HUNG[1]}px)`
  }
  let css = `
html,body{margin:0}
body{position:relative;isolation:isolate;overflow:hidden;width:${
    px(w)
  };height:${px(h)};font-family:var(--font)}
*,*::before,*::after{animation-play-state:paused!important}
.Sky .Sky_SunSlot{${at(b.sun)}}
.Sky .Sky_Birds{${birds}}
.Sign{display:none}
.Sky[data-landscape]{--deep:color-mix(in srgb,var(--hill-green) 50%,var(--bg))}
.Sky[data-landscape] .Sky_Turf1{stop-color:var(--deep)}
.Sky .Sky_Base{fill:var(--deep)}
.Sky .Sky_Grass{background:linear-gradient(transparent calc(299 * var(--u)),var(--deep) 0)}
.Banner_Moon,.Hello_Yak,.Sky_End,.Banner_Words,.Banner_Cover,.Banner_Safe{position:absolute}
.Banner_Moon{${at(b.moon ?? b.sun)}}
.Hello_Yak{left:${px(b.seat[0] * k - .52 * slot)};top:${
    px(b.seat[1] * k - .89 * slot + SINK * u)
  };width:${px(slot)};height:${px(slot)}}
.Hello_Yak img{display:block;width:100%;height:100%}
.Sky_End{left:0;top:${px(h - 1)};width:100%;min-height:0}
.Banner_Words{display:grid;gap:.3em;margin:0;font-weight:800;line-height:1.12;text-wrap:balance;color:light-dark(#293843,#f1f1f8)}
.Banner_Words .Hello_Kicker{font-size:.36em;padding-bottom:.45em;color:var(--sky-accent)}
.Banner_Words .Hello_Kicker::after{height:.6em}
.Banner_Cover{background:#d0203040;outline:${px(2 * k)} solid #d02030}
.Banner_Safe{outline:${px(2 * k)} dashed #1f5fbf}
`
  let page: ReactElement = (
    <html lang='en'>
      <head>
        <meta charSet='utf-8' />
        <title>Banner</title>
        <link rel='stylesheet' href='nunito.css' />
        <link rel='stylesheet' href='linen.css' />
        <link rel='stylesheet' href='sky.css' />
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <script dangerouslySetInnerHTML={{ __html: STILL }} />
        <script src='sky.js' defer />
      </head>
      <body>
        <Sky landscape clouds={clouds} />
        <span className='Banner_Moon' data-moon-at='' />
        <div className='Hello_Yak'>
          {b.yak && <img src='yak.webp' alt='' />}
        </div>
        {b.words && (
          <p
            className='Banner_Words'
            style={{
              left: px(b.words.at[0] * k),
              top: px(b.words.at[1] * k),
              fontSize: px(b.words.size * k),
              maxWidth: b.words.width && px(b.words.width * k),
            }}
          >
            {b.words.kicker && (
              <span className='Hello_Kicker'>{b.words.kicker}</span>
            )}
            <span>{b.words.title}</span>
          </p>
        )}
        <div className='Sky_End' />
        {guides &&
          b.cover?.map((c) => (
            <div key={c.join()} className='Banner_Cover' style={box(c)} />
          ))}
        {guides && b.safe && (
          <div
            className='Banner_Safe'
            style={box(b.safe)}
          />
        )}
      </body>
    </html>
  )
  return '<!doctype html>\n' + markup(page)
}
