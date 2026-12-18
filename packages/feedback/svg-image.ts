/** A page drawn as an SVG image, for a page with no origin of its own: a
 * walled app or draft (@yaks/platform/installs `SANDBOX`). There, every
 * frame the page makes has an origin of its own, so a painter that lays a
 * copy of the page out in a frame (html2canvas) cannot read it back. This
 * copies the page's elements with their computed styles into an SVG's
 * `foreignObject` and lets the browser draw that, where the page's own
 * images and the pictures its styles name come along as data. A web font
 * does not; the copy's words take the page's fallback font.
 * @module */
import { OMIT } from '@yaks/ux/screen'
import { SNAPSHOT_BYTES, snapshotScale } from './limits.ts'

let XHTML = 'http://www.w3.org/1999/xhtml'

// Never drawn, or drawn by what replaces them.
let SKIP = new Set(['SCRIPT', 'NOSCRIPT', 'TEMPLATE', 'STYLE', 'LINK', 'META'])

/** What part of the page is pictured, and at what scale. */
export type View = {
  x: number
  y: number
  width: number
  height: number
  scale: number
}

let css = (style: CSSStyleDeclaration) => {
  let parts: string[] = []
  for (let i = 0; i < style.length; i++) {
    let name = style[i]
    // A custom property is already resolved into the values that use it.
    if (name.startsWith('--')) continue
    parts.push(`${name}:${style.getPropertyValue(name)}`)
  }
  return parts.join(';')
}

let URLS = /url\("([^"]+)"\)/g

// What the browser will draw a pseudo-element's `content` as, when it is a
// string.
let said = (content: string) => {
  let m = /^"((?:[^"\\]|\\.)*)"$/.exec(content)
  return m ? m[1].replace(/\\(.)/g, '$1') : ''
}

/** The copy of `doc`'s body, laid out at its own size, with the part at
 * `view` to be drawn, and the addresses of the pictures it names. */
export let copyOf = (
  doc: Document,
  { x, y }: Pick<View, 'x' | 'y'>,
): { root: HTMLElement; urls: Set<string> } => {
  let win = doc.defaultView!
  let urls = new Set<string>()
  // A fixed element stands where it is on the screen, which in the copy is
  // where it is on the page: it is lifted to the copy's root at that place.
  let lifted: Element[] = []
  let styled = (from: Element, to: Element, pseudo?: string) => {
    let style = win.getComputedStyle(from, pseudo)
    let text = css(style)
    for (let [, url] of text.matchAll(URLS)) {
      if (!url.startsWith('data:')) urls.add(url)
    }
    to.setAttribute('style', text)
    return style
  }
  let pseudo = (from: Element, to: Element, which: '::before' | '::after') => {
    let content = win.getComputedStyle(from, which).content
    if (!content || content == 'none' || content == 'normal') return
    let part = doc.createElementNS(XHTML, 'span')
    styled(from, part, which)
    part.textContent = said(content)
    if (which == '::before') to.prepend(part)
    else to.append(part)
  }
  let copy = (from: Element): Element | null => {
    if (SKIP.has(from.tagName) || from.matches(OMIT)) return null
    let to = from.cloneNode(false) as Element
    to.removeAttribute('id')
    let style = styled(from, to)
    if (style.display == 'none') return null
    if (from instanceof win.HTMLImageElement && from.currentSrc) {
      to.setAttribute('src', from.currentSrc)
      to.removeAttribute('srcset')
      to.removeAttribute('loading')
      urls.add(from.currentSrc)
    } else if (from instanceof win.HTMLCanvasElement) {
      let picture = doc.createElementNS(XHTML, 'img')
      picture.setAttribute('style', to.getAttribute('style') ?? '')
      try {
        picture.setAttribute('src', from.toDataURL())
      } catch { /* a canvas drawn from another origin stays blank */ }
      return picture
    }
    pseudo(from, to, '::before')
    // A closed details shows its summary alone.
    let closed = from instanceof win.HTMLDetailsElement && !from.open
    for (let child of from.childNodes) {
      if (child.nodeType == 3) to.append(child.cloneNode())
      else if (child.nodeType == 1) {
        let el = child as Element
        if (closed && el.tagName != 'SUMMARY') continue
        let made = copy(el)
        // What is scrolled inside the element is moved by its scroll.
        if (made && (from.scrollTop || from.scrollLeft)) {
          let at = made as HTMLElement
          let was = at.style.transform
          at.style.transform = `translate(${-from.scrollLeft}px,${-from
            .scrollTop}px)${was && was != 'none' ? ' ' + was : ''}`
        }
        if (made) to.append(made)
      }
    }
    pseudo(from, to, '::after')
    if (style.position == 'fixed') {
      let box = from.getBoundingClientRect()
      let at = to as HTMLElement
      at.style.position = 'absolute'
      at.style.left = `${box.left + x}px`
      at.style.top = `${box.top + y}px`
      at.style.right = at.style.bottom = 'auto'
      at.style.width = `${box.width}px`
      at.style.height = `${box.height}px`
      at.style.margin = '0'
      lifted.push(to)
      return null
    }
    return to
  }
  let root = doc.createElementNS(XHTML, 'div') as HTMLElement
  let page = doc.documentElement
  let html = win.getComputedStyle(page)
  // The body's background is the canvas's where the page's own is none, as
  // the browser draws it.
  let ground = html.backgroundColor == 'rgba(0, 0, 0, 0)' &&
      html.backgroundImage == 'none'
    ? win.getComputedStyle(doc.body).backgroundColor
    : html.background
  for (let [, url] of ground.matchAll(URLS)) {
    if (!url.startsWith('data:')) urls.add(url)
  }
  root.setAttribute(
    'style',
    `position:relative;overflow:hidden;width:${page.scrollWidth}px;` +
      `min-height:${
        y + win.innerHeight
      }px;height:${page.scrollHeight}px;transform:translate(${-x}px,${-y}px);` +
      `background:${ground};color-scheme:${html.colorScheme}`,
  )
  let body = copy(doc.body)
  if (body) root.append(body)
  root.append(...lifted)
  return { root, urls }
}

let escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Each address as data, where the page may read it; one it may not is
 * left out of the picture (''). `credentials` are the person's where a
 * picture on another origin is theirs to see (./page-image.ts). */
export let fetched = async (
  urls: Iterable<string>,
  init: RequestInit = { credentials: 'omit' },
): Promise<Map<string, string>> =>
  new Map(
    await Promise.all([...urls].map(async (url) => {
      try {
        let res = await fetch(url, init)
        if (!res.ok) return [url, ''] as const
        let bytes = await res.blob()
        return [
          url,
          await new Promise<string>((done, fail) => {
            let reader = new FileReader()
            reader.onload = () => done(String(reader.result))
            reader.onerror = () => fail(reader.error)
            reader.readAsDataURL(bytes)
          }),
        ] as const
      } catch {
        return [url, ''] as const
      }
    })),
  )

/** The SVG document that draws the copy at `view`. */
export let svgOf = async (doc: Document, view: View): Promise<string> => {
  let { root, urls } = copyOf(doc, view)
  let data = await fetched(urls)
  let xml = new XMLSerializer().serializeToString(root)
  for (let [url, as] of data) {
    let at = escaped(url)
    xml = xml.replaceAll(
      `url(&quot;${at}&quot;)`,
      as ? `url(&quot;${as}&quot;)` : 'none',
    )
      .replaceAll(`src="${at}"`, `src="${as}"`)
  }
  let { width, height } = view
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<foreignObject x="0" y="0" width="${width}" height="${height}">${xml}</foreignObject></svg>`
}

/** The part of the page at `view`, drawn on a canvas. A browser that will
 * not let a page read back such a drawing (Safari) throws here. */
export let svgImage = async (
  doc: Document,
  view: View,
): Promise<HTMLCanvasElement> => {
  let svg = await svgOf(doc, view)
  let picture = new Image()
  picture.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await picture.decode()
  let canvas = doc.createElement('canvas')
  canvas.width = Math.round(view.width * view.scale)
  canvas.height = Math.round(view.height * view.scale)
  let paint = canvas.getContext('2d')!
  // A picture is kept as a JPEG, where what nothing covers is black.
  paint.fillStyle = '#fff'
  paint.fillRect(0, 0, canvas.width, canvas.height)
  paint.drawImage(
    picture,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return canvas
}

// The qualities a snapshot is kept at, the first whose bytes fit.
let QUALITIES = [.85, .7, .5]

/** The canvas as a JPEG that fits a snapshot's bytes, or null. */
export let jpegOf = async (canvas: HTMLCanvasElement): Promise<Blob | null> => {
  for (let quality of QUALITIES) {
    let jpeg = await new Promise<Blob | null>((done) =>
      canvas.toBlob(done, 'image/jpeg', quality)
    )
    if (jpeg?.type == 'image/jpeg' && jpeg.size <= SNAPSHOT_BYTES) return jpeg
  }
  return null
}

/** The part of the page its person sees, at the device's pixel ratio, as a
 * page with no origin draws it (@yaks/feedback/page-image `pageImage`). */
export let svgPicture = async (doc: Document): Promise<Blob | null> => {
  let win = doc.defaultView!
  let width = win.innerWidth, height = win.innerHeight
  if (!width || !height) return null
  let seen = win.visualViewport
  return await jpegOf(
    await svgImage(doc, {
      x: seen?.pageLeft ?? win.scrollX,
      y: seen?.pageTop ?? win.scrollY,
      width,
      height,
      scale: snapshotScale(win.devicePixelRatio),
    }),
  )
}
