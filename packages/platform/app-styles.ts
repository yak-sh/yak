import { decodeHTMLAttribute } from 'entities'
import { esc } from './escape.ts'
import {
  APP_CONTROLS_CSS,
  APP_DEFAULTS_CSS,
  APP_KIT_ASSETS,
  APP_LAYER_CSS,
} from './routes.ts'

type Html = { html: boolean }
type End = { before(s: string, options: Html): void }
type Element = End & {
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  prepend(s: string, options: Html): void
  remove(): void
  onEndTag(fn: (end: End) => void): void
}
type Text = { text: string; remove(): void }
type Rewriter = {
  on(
    selector: string,
    handler: { element?(el: Element): void; text?(text: Text): void },
  ): Rewriter
  onDocument(handler: {
    end(end: { append(s: string, options: Html): void }): void
  }): Rewriter
  transform(page: Response): Response
}
declare let HTMLRewriter: { new (): Rewriter }

let raw = { html: true }
let attribute = (el: Element, name: string) => {
  let value = el.getAttribute(name)
  return value == null ? null : decodeHTMLAttribute(value)
}
let href = (el: Element, base: URL) =>
  URL.parse(attribute(el, 'href') ?? '', base)
let CSS_LINK = 'link[rel~="stylesheet" i][href]'
let styleTag = (url: string) => `<link rel="stylesheet" href="${esc(url)}">`

// Only the stylesheet prologue must stay at the top level. Imports can
// carry the layer themselves, including their existing supports and media.
let prologue =
  /(?:\s|\/\*[\s\S]*?\*\/)*(?:@(charset|import|namespace)\s+((?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\([^)]*\)|[^;"'()])*);)/iy
let imported =
  /^("(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|url\((?:[^)"']|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*')*\))(?:\s+layer(?:\(([^)]+)\))?(?=\s|$))?/i

let inLayer = (css: string) => {
  let head = '', at = 0
  prologue.lastIndex = 0
  for (let found; (found = prologue.exec(css));) {
    let [, name, args] = found
    head += name.toLowerCase() == 'import'
      ? `@import ${
        args.replace(
          imported,
          (_, url: string, layer?: string) =>
            `${url} layer(yak-app${layer ? '.' + layer : ''})`,
        )
      };\n`
      : found[0]
    at = prologue.lastIndex
  }
  return `${head}@layer yak-app {\n${css.slice(at)}\n}`
}

/** A stylesheet's layer is set by a native import. The original URL keeps
 * its cache, authorization, nested imports, and relative image/font URLs. */
export let layerSheet = (req: Request) => {
  let ref = new URL(req.url).searchParams.get('href')
  let origin = 'https://app.invalid'
  let target = ref?.startsWith('/') && URL.parse(ref, origin)
  if (!target || target.origin != origin || target.pathname == APP_LAYER_CSS) {
    return new Response(null, { status: 404 })
  }
  let path = target.href.slice(origin.length)
  return new Response(
    req.method == 'HEAD'
      ? null
      : `@import url(${JSON.stringify(path)}) layer(yak-app);\n`,
    {
      headers: {
        'content-type': 'text/css; charset=utf-8',
        'cache-control': 'private, max-age=31536000, immutable',
      },
    },
  )
}

/** When every new app's controls became the kit's (T-5285). */
export let KIT_BORN = '2026-12-04T02:38:07.000Z'

/** Where a page's styles are woven: the app's mount, and when the app was
 * born (its row's `created.at`, empty where unknown). */
export type Styled = { mount: string; born?: string | null }

/** An app born since the kit took over has kit controls above its own sheets
 * on every page, whatever the page says, so a page written by hand can't give
 * its buttons a look of their own (T-5507). An older app's page keeps its own
 * controls above the kit's defaults until it names the kit. */
export let appStyles = (
  page: Response,
  address: string,
  { mount, born }: Styled,
  platformOrigin: string,
) => {
  let from = new URL(address)
  let base = from, based = false, inserted = false, scoped = false
  let kit = (born ?? '') >= KIT_BORN ? APP_CONTROLS_CSS : APP_DEFAULTS_CSS
  let insert = (put: (s: string, o: Html) => void) => {
    if (inserted) return
    inserted = true
    put(
      styleTag(new URL(kit, from).href).replace(
        '<link ',
        '<link data-yak-app-controls ',
      ),
      raw,
    )
  }
  let policy = page.headers.has('content-security-policy')
  let inline: string | null = null
  return new HTMLRewriter()
    .on('html', {
      element: (el) => {
        if (el.getAttribute('data-yak-kit') != null) kit = APP_CONTROLS_CSS
        el.setAttribute('data-yak-kit', '')
        scoped = true
      },
    })
    .on('head', { element: (el) => insert((s, o) => el.prepend(s, o)) })
    .on('body', {
      element: (el) => {
        if (!scoped) el.setAttribute('data-yak-kit', '')
        insert((s, o) => el.prepend(s, o))
      },
    })
    .on('base[href]', {
      element: (el) => {
        if (based) return
        base = href(el, from) ?? from
        based = true
      },
    })
    .on('meta[http-equiv="content-security-policy" i]', {
      element: () => {
        policy = true
      },
    })
    .on(CSS_LINK, {
      element: (el) => {
        let to = href(el, base)
        if (
          to?.pathname == APP_CONTROLS_CSS &&
          (to.origin == from.origin || to.origin == platformOrigin)
        ) {
          if (!inserted || kit == APP_CONTROLS_CSS) {
            kit = APP_CONTROLS_CSS
            insert((s, o) => el.before(s, o))
            el.remove()
          } else {
            // A linked kit also opts in when the page has no root marker.
            el.setAttribute('href', esc(new URL(APP_CONTROLS_CSS, from).href))
          }
          return
        }
        insert((s, o) => el.before(s, o))
        if (!to) return
        if (
          to.origin != from.origin || !to.pathname.startsWith(mount) ||
          APP_KIT_ASSETS.includes(to.pathname) ||
          el.getAttribute('integrity') != null
        ) return
        let params = new URLSearchParams({
          href: to.pathname + to.search + to.hash,
        })
        el.setAttribute('href', esc(`${from.origin}${APP_LAYER_CSS}?${params}`))
      },
    })
    .on('style', {
      element: (el) => {
        insert((s, o) => el.before(s, o))
        let type = el.getAttribute('type')?.trim().toLowerCase()
        if (type && type != 'text/css') return
        if (
          policy || el.getAttribute('data-yak-guide') != null ||
          el.getAttribute('data-yak-layer') != null
        ) return
        el.setAttribute('data-yak-layer', '')
        inline = ''
        el.onEndTag((end) => {
          end.before(inLayer(inline ?? ''), raw)
          inline = null
        })
      },
      text: (chunk) => {
        if (inline == null) return
        inline += chunk.text
        chunk.remove()
      },
    })
    .on('script', { element: (el) => insert((s, o) => el.before(s, o)) })
    .onDocument({ end: (end) => insert((s, o) => end.append(s, o)) })
    .transform(page)
}

/** Copy the entry page's stylesheet references and inline sheets into its
 * generated guide. Scripts and other page markup stay in the app. */
export let entryStyles = async (html: string, address: string) => {
  let from = new URL(address)
  let base = from, based = false, css = '', inline = false
  await new HTMLRewriter()
    .on('base[href]', {
      element: (el) => {
        if (based) return
        base = href(el, from) ?? from
        based = true
      },
    })
    .on(CSS_LINK, {
      element: (el) => {
        let to = href(el, base)
        if (
          !to || !['http:', 'https:'].includes(to.protocol) ||
          to.username || to.password ||
          APP_KIT_ASSETS.includes(to.pathname) ||
          el.getAttribute('disabled') != null ||
          el.getAttribute('rel')?.toLowerCase().split(/\s+/).includes(
            'alternate',
          )
        ) return
        let attrs = ['media', 'integrity', 'crossorigin', 'referrerpolicy']
          .map((name) => {
            let value = attribute(el, name)
            return value == null ? '' : ` ${name}="${esc(value)}"`
          }).join('')
        css += `<link rel="stylesheet" href="${esc(to.href)}"${attrs}>\n`
      },
    })
    .on('style', {
      element: (el) => {
        let type = el.getAttribute('type')?.trim().toLowerCase()
        if (type && type != 'text/css') return
        let media = attribute(el, 'media')
        css += media == null ? '<style>' : `<style media="${esc(media)}">`
        inline = true
        el.onEndTag(() => {
          css += '</style>\n'
          inline = false
        })
      },
      text: (chunk) => {
        if (inline) css += chunk.text
      },
    })
    .transform(new Response(html)).text()
  return css
}
