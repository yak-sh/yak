// An app's copy filled into its pages as they are served (@yaks/copy): each
// element naming a snippet of the release's copy.json shows that snippet, so
// what a browser, a crawler and Site's kept copy of a page read is the copy as
// released. The file itself is served like any other, so a script that draws
// text reads it and marks what it draws.
//
// A page is filled as it streams. An element whose snippet has no slots gets
// the snippet as its content; one with slots keeps the children that fill
// them, in the snippet's order, with the snippet's text placed around them,
// and loses the rest of what it held. A slot whose child is missing, or whose
// child a later slot's came before, shows as its `%{name}`, as `fill` shows a
// slot it was given nothing for. A key the file lacks leaves the element as written: what
// the copy says is the app's input, not a failure.
//
// An element naming a list (`data-copy-list`) has an item for each of the
// list's snippets: its children are the items, the first n of them each
// showing its snippet as text and the rest removed, and an item the markup
// lacks is drawn after the last as its first item is, its tag and attributes.
import { decodeHTMLAttribute } from 'entities'
import { type CopyJSON, copyJSON } from './copy-json.ts'
import {
  chooseLanguage,
  COPY,
  type Copy,
  fill,
  items,
  languageAt,
  LANGUAGES,
  languagesOf,
  localeFile,
  LOCALES,
  type Locales,
  locales,
  localized,
  marks,
  parse,
  read,
  requestLanguage,
  slots,
} from '@yaks/copy'

export { COPY, copyJSON }
export type { Copy, CopyJSON }

// The runtime's streaming HTML rewriter, the slice this file asks for, so
// `deno check` reads the Worker without @cloudflare/workers-types (env.ts).
type End = { before(s: string, opts?: { html: boolean }): void }
type Element = {
  tagName: string
  attributes: Iterable<[string, string]>
  getAttribute(name: string): string | null
  setAttribute(name: string, value: string): void
  setInnerContent(s: string, opts?: { html: boolean }): void
  append(s: string, opts?: { html: boolean }): void
  before(s: string): void
  remove(): void
  removeAttribute(name: string): void
  onEndTag(fn: (end: End) => void): void
}
type Rewriter = {
  on(selector: string, handlers: { element(el: Element): void }): Rewriter
  onDocument(handlers: { text(text: { remove(): void }): void }): Rewriter
  transform(res: Response): Response
}
declare let HTMLRewriter: { new (): Rewriter }

export type PageCopy = {
  copy: Copy
  lang?: string
  config?: Locales
  source?: Copy
}

let read$ = new Map<string, { source: Copy; config: Locales | null } | null>()
let language$ = new Map<string, Map<string, Copy>>()

/** The copy of the release or draft in the request's language or the app's default. */
export let appCopy = async (
  readFile: (path: string) => Promise<string | null>,
  ofRelease: <T>(
    kept: Map<string, T>,
    prefix: string,
    read: () => Promise<T>,
    key?: string,
  ) => Promise<T>,
  prefix: string,
  req?: Request,
  mount = '/',
): Promise<PageCopy | null> => {
  let library = await ofRelease(read$, prefix, async () => {
    let text = await readFile(COPY)
    if (text == null) return null
    let copy: Copy
    try {
      copy = parse(text)
    } catch {
      return null
    }
    if (!Object.keys(copy).length) return null
    let config = locales(
      await readFile(LOCALES) ?? '',
    )
    return { source: copy, config }
  })
  if (!library) return null
  let { source: original, config } = library
  if (!config) return { copy: original }
  let lang = req
    ? chooseLanguage(languagesOf(config), requestLanguage(req, mount))
    : config.default
  if (lang == config.default) return { copy: original, lang, config }
  let copy = await ofRelease(
    language$,
    prefix,
    () => Promise.resolve(new Map()),
  )
  let words = copy.get(lang)
  if (!words) {
    let path = localeFile(lang)
    words = localized(
      original,
      parse(await readFile(path) ?? '', path),
    )
    copy.set(lang, words)
  }
  return { copy: words, lang, config, source: original }
}

/** Response metadata used by the edge to negotiate the indexed address. */
export let copyHeaders = (words: PageCopy | null): Record<string, string> =>
  words?.lang && words.config
    ? {
      'content-language': words.lang,
      [LANGUAGES]: languagesOf(words.config).join(','),
    }
    : {}

let escapeAttr = (text: string) => escaped(text).replace(/"/g, '&quot;')

/** Localized HTML with its language, alternatives, and optional switch. */
export let copyPage = (
  page: Response,
  words: PageCopy | null,
  address: string,
  version?: number,
  suggestions = true,
): Response => {
  let answer = filled(page, words?.copy ?? null, words?.source)
  let { lang, config } = words ?? {}
  if (!lang || !config) return answer
  suggestions &&= config.suggestions === true && lang != config.default
  let langs = languagesOf(config)
  let absolute = new URL(address)
  absolute.search = ''
  absolute.hash = ''
  let href = (tag: string) => escapeAttr(languageAt(absolute, tag).href)
  let links = `<link rel="canonical" href="${href(lang)}">` +
    langs.map((tag) =>
      `<link rel="alternate" hreflang="${tag}" href="${href(tag)}">`
    ).join('') +
    `<link rel="alternate" hreflang="x-default" href="${
      escapeAttr(absolute.href)
    }">`
  let options = langs.map((tag) => {
    let name = config.languages[tag]?.label ??
      new Intl.DisplayNames([tag], { type: 'language' }).of(tag) ?? tag
    let url = languageAt(address, tag)
    return `<a href="${
      escapeAttr(url.pathname + url.search + url.hash)
    }" lang="${tag}" data-yak-language="${tag}"${
      tag == lang ? ' aria-current="page"' : ''
    }>${escaped(name)}</a>`
  }).join(' ')
  let headers = new Headers(answer.headers)
  for (let [key, value] of Object.entries(copyHeaders(words))) {
    headers.set(key, value)
  }
  if (headers.has('content-length')) headers.delete('content-length')
  headers.delete('etag')
  let localizedPage = new Response(answer.body, {
    status: answer.status,
    statusText: answer.statusText,
    headers,
  })
  return new HTMLRewriter()
    .on('html', {
      element: (el) => {
        el.setAttribute('lang', lang)
        el.setAttribute('data-yak-copy-source', config.default)
        if (version != null) {
          el.setAttribute('data-yak-copy-version', String(version))
        }
        if (suggestions) {
          el.setAttribute('data-yak-copy-suggest', '')
        }
      },
    })
    .on('head', { element: (el) => el.append(links, { html: true }) })
    .on('link[rel="canonical"], link[rel="alternate"][hreflang]', {
      element: (el) => el.remove(),
    })
    .on('[data-copy-suggest]', {
      element: (el) => {
        if (!suggestions) return el.remove()
        el.removeAttribute('hidden')
        if (el.tagName == 'button') el.setAttribute('type', 'button')
        el.setInnerContent('Suggest a better translation')
      },
    })
    .on('[data-copy-languages]', {
      element: (el) => {
        if (langs.length < 2) return el.remove()
        el.setAttribute('aria-label', 'Language')
        el.setInnerContent(options, { html: true })
      },
    })
    .transform(localizedPage)
}

// A snippet with no slots to fill, as text: `%%{x}` reads `%{x}`.
let said = (value: string) => fill(value).join('')

// An element filling a snippet with slots: its parts in order, how far its
// children have placed them, and how deep inside it the parser stands.
type Slot = { slot: string }
type Frame = { parts: Array<string | Slot>; at: number; depth: number }

let shown = (parts: Array<string | Slot>) =>
  parts.map((p) => typeof p == 'string' ? p : `%{${p.slot}}`).join('')

// A child filling slot `name`: the snippet's text up to it goes before it.
// One whose slot is not ahead in the snippet has no place in it, and is
// removed: answers whether it stays.
let place = (frame: Frame, name: string, el: Element) => {
  let next = frame.parts.findIndex((p, i) =>
    i >= frame.at && typeof p != 'string' && p.slot == name
  )
  if (next < 0) {
    el.remove()
    return false
  }
  let text = shown(frame.parts.slice(frame.at, next))
  if (text) el.before(text)
  frame.at = next + 1
  return true
}

// An element showing a list: its items' snippets, how many of its children
// it has passed, the first one's tags, and how deep inside it the parser
// stands.
type List = {
  items: string[]
  at: number
  first?: [string, string]
  depth: number
}

let escaped = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// An element's start tag; the rewriter gives attribute values as written.
let startTag = (el: Element) =>
  `<${el.tagName}${
    [...el.attributes].map(([name, value]) =>
      ` ${name}="${value.replace(/"/g, '&quot;')}"`
    ).join('')
  }>`

// A model may write text attributes. The app's source keeps control of the
// elements' behavior, destinations and styling.
let textAttribute = (el: Element, name: string) =>
  ['alt', 'placeholder', 'title', 'aria-label', 'aria-description', 'label']
    .includes(name) ||
  name == 'content' && el.tagName == 'meta' && !el.getAttribute('http-equiv') ||
  name == 'value' && el.tagName == 'input' &&
    ['button', 'submit', 'reset'].includes(el.getAttribute('type') ?? '')

/** `page` with each element `copy` names a snippet or a list for showing
 * it. */
export let filled = (
  page: Response,
  copy: Copy | null,
  source?: Copy,
): Response => {
  if (!copy) return page
  let frames: Frame[] = []
  let lists: List[] = []
  return new HTMLRewriter()
    .on('script[type="application/ld+json"][data-yak-copy-json]', {
      element: (el) => {
        let json: string
        try {
          let template = JSON.parse(
            decodeHTMLAttribute(el.getAttribute('data-yak-copy-json')!),
          ) as CopyJSON
          json = copyJSON(copy, template)
        } catch {
          return // A malformed template leaves the script as authored.
        }
        el.setInnerContent(json, { html: true })
      },
    })
    .on('*', {
      element: (el) => {
        let outer = frames.at(-1)
        let around = lists.at(-1)
        let own: Frame | undefined
        let list: List | undefined
        // A void element has no end tag, and no content to fill.
        let ends = true
        try {
          el.onEndTag((end) => {
            if (own) {
              let rest = shown(own.parts.slice(own.at))
              if (rest) end.before(rest)
              frames.pop()
            }
            if (list) {
              let [open, close] = list.first ?? []
              let more = list.items.slice(list.at).map((item) =>
                `${open}${escaped(said(item))}${close}`
              )
              if (open && more.length) end.before(more.join(''), { html: true })
              lists.pop()
            }
            if (outer) outer.depth--
            if (around) around.depth--
          })
        } catch {
          ends = false
        }
        if (around && ends) around.depth++
        // An item is its snippet's text, and what it held goes with it.
        if (around && around.depth > (ends ? 1 : 0)) return
        if (around) {
          let n = around.at++
          if (n == 0 && ends) around.first = [startTag(el), `</${el.tagName}>`]
          if (n >= around.items.length) return el.remove()
          if (ends) el.setInnerContent(said(around.items[n]))
          return
        }
        let m = marks(Object.fromEntries(el.attributes))
        if (outer && ends) outer.depth++
        // A child removed is not filled: content set on it would show.
        if (outer && outer.depth == (ends ? 1 : 0)) {
          if (m.slot == null || !place(outer, m.slot, el)) return el.remove()
        }
        let words = source && ['script', 'style'].includes(el.tagName)
          ? source
          : copy
        if (el.tagName == 'iframe') {
          let key = el.getAttribute('data-yak-copy-frame')
          let doc = el.getAttribute('srcdoc')
          let value = key == null ? undefined : read(words, key)
          if (doc != null && value != null) {
            // Only the marked text in an authored document can change.
            let next = decodeHTMLAttribute(doc).replace(
              /<!--copy-->[\s\S]*?<!--\/copy-->/,
              () => `<!--copy-->${escaped(said(value))}<!--/copy-->`,
            )
            el.setAttribute('srcdoc', escapeAttr(next))
          }
        }
        for (let [name, key] of Object.entries(m.attrs)) {
          let from = source && !textAttribute(el, name) ? source : words
          let value = read(from, key)
          if (value != null) el.setAttribute(name, said(value))
        }
        if (!ends) return
        let shows = m.list == null ? undefined : items(words, m.list)
        if (shows) {
          list = { items: shows, at: 0, depth: 0 }
          lists.push(list)
          return
        }
        let value = m.text == null ? undefined : read(words, m.text)
        if (value == null) return
        let named = slots(value)
        if (!named.length) return el.setInnerContent(said(value))
        let marked = Object.fromEntries(named.map((slot) => [slot, { slot }]))
        own = { parts: fill(value, marked), at: 0, depth: 0 }
        frames.push(own)
      },
    })
    .onDocument({
      text: (text) => {
        if (frames.at(-1)?.depth == 0) text.remove()
      },
    })
    .transform(page)
}
