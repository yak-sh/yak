// A stylesheet and every sheet it imports from its release, as one file. A
// browser paints only once each of them has arrived, and 36 small responses
// held a phone's first paint seconds longer than one (T-12311). What can't be
// joined exactly is left as it is written: the page preloads its imports.
import { lanes } from '@yaks/fp'
import { cssUrls } from './css-urls.ts'
import type { Asset, Assets } from './fingerprint.ts'
import { decoded } from './file-rules.ts'

/** Where a release keeps a joined sheet, by its first sheet's served path. No
 * bare address answers there, only the address of its bytes. */
export let JOINED = '__sheets/'

/** The most a joined sheet may weigh: an import repeated down a deep tree is
 * written each time it applies. */
let MOST = 1024 * 1024

export let isSheet = (asset?: Asset): boolean =>
  !!asset?.type.startsWith('text/css')

let COMMENT = /\/\*[\s\S]*?\*\//g
let LEAD = /^(?:\s|\/\*[\s\S]*?\*\/)+/
let TOKEN =
  /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|\burl\(\s*(?!["'\s])(?:\\[\s\S]|[^)\\"'(\s])*\s*\)|\\[\s\S]|<!--|-->|\/\*|["'(){}[\];]/gi
let CLOSES: Record<string, string> = { ')': '(', '}': '{', ']': '[' }

/** A sheet's top-level statements, or null for one whose end would run into
 * whatever followed it: an open block or string, or a stray token. */
/// statements('@layer a;/* ; */b{c:";"}') -> ['@layer a;', '/* ; *\/b{c:";"}']
/// statements('a{};') -> null
/// statements('a{b:c') -> null
export let statements = (css: string): string[] | null => {
  let out: string[] = [], open: string[] = [], from = 0
  for (let { 0: token, index } of css.matchAll(TOKEN)) {
    if (/^(?:["']|\/\*|<!--|-->)$/.test(token)) return null
    if (token.length > 1) continue
    if ('({['.includes(token)) open.push(token)
    else if (token != ';' && open.pop() != CLOSES[token]) return null
    if (open.length || token != ';' && token != '}') continue
    let said = css.slice(from, index + 1)
    // Only an at-rule ends at a semicolon; elsewhere it joins the next rule.
    if (token == ';' && !said.replace(LEAD, '').startsWith('@')) continue
    out.push(said)
    from = index + 1
  }
  return open.length || css.slice(from).replace(LEAD, '') ? null : out
}

let IMPORT =
  /^@import\s*(?:"([^"\\]*)"|'([^'\\]*)'|url\(\s*(?:"([^"\\]*)"|'([^'\\]*)'|([^)"'\s\\]*))\s*\))([\s\S]*);$/i

// Where the parenthesis opened at the start of `text` closes.
let closing = (text: string) => {
  let depth = 0
  for (let { 0: token, index } of text.matchAll(TOKEN)) {
    if (token == '(') depth++
    if (token == ')' && !--depth) return index
  }
  return -1
}

/** `css` under what its `@import` says after the address, or null where that
 * is nothing known. */
/// under('layer(a) supports(display: grid) print', 'b{}') -> '@media print{@supports (display: grid){@layer a{b{}}}}'
/// under('', 'b{}') -> 'b{}'
/// under('layer', 'b{}') -> '@layer{b{}}'
/// under('scope(.a)', 'b{}') -> null
export let under = (says: string, css: string): string | null => {
  let rest = says.replace(COMMENT, ' ').trim()
  let layer = /^layer(?![\w-])(?:\(([^)]*)\))?/i.exec(rest)
  if (layer) {
    let name = layer[1]?.trim()
    if (name == '') return null
    css = `@layer${name ? ` ${name}` : ''}{${css}}`
    rest = rest.slice(layer[0].length).trim()
  }
  if (/^supports\(/i.test(rest)) {
    let at = rest.indexOf('('), end = closing(rest.slice(at))
    if (end < 0) return null
    let asks = rest.slice(at + 1, at + end).trim()
    css = `@supports ${/^[-\w]+\s*:/.test(asks) ? `(${asks})` : asks}{${css}}`
    rest = rest.slice(at + end + 1).trim()
  }
  if (/^[-\w]+\(/.test(rest)) return null
  return rest ? `@media ${rest}{${css}}` : css
}

let KEPT = 'https://app.invalid/m/api/assets/'
let up = (path: string) => '../'.repeat(path.split('/').length)
let FAR = /^(?:$|#|\/|[a-z][a-z0-9+.-]*:)/i

// A sheet's addresses, written for `from`, as the sheet at `to` says them.
let rebased = (css: string, from: string, to: string): string | null => {
  if (up(from) == up(to)) return css
  let lost = false
  let out = cssUrls(css, (ref) => {
    if (FAR.test(ref)) return ref
    let { href } = new URL(ref, `${KEPT}own/${from}`)
    if (href.startsWith(`${KEPT}own/`)) lost = true
    if (href.startsWith(KEPT)) return up(to) + href.slice(KEPT.length)
    let root = KEPT.slice(0, -'api/assets/'.length)
    if (!href.startsWith(root)) lost = true
    return `${up(to)}../../${href.slice(root.length)}`
  })
  return lost ? null : out
}

let CHARSET = /^@charset\s+["']utf-8["'];$/i

// One sheet with its imports in place, from texts already read.
let flat = (
  path: string,
  assets: Assets,
  texts: Map<string, string | null>,
  top = true,
): string | null => {
  let said = statements(texts.get(path)?.replace(/^\uFEFF/, '') ?? '{')
  if (!said) return null
  let out: string[] = [], imports = 0, inlined = 0, ruled = false, size = 0
  for (let [i, whole] of said.entries()) {
    let one = whole.replace(LEAD, '')
    if (/^@(?:namespace\b|\\)/i.test(one)) return null
    if (/^@charset\b/i.test(one)) {
      if (i || !CHARSET.test(one)) return null
      continue
    }
    if (/^@import\b/i.test(one)) {
      let found = IMPORT.exec(one)
      if (!found || ruled) return null
      imports++
      let ref = found.slice(1, 6).find((r) => r != null) ?? ''
      if (/^(?:https?:)?\/\//i.test(ref)) {
        // Another site's sheet stays an import, which only the top may hold.
        if (!top || inlined) return null
        out.push(whole)
        continue
      }
      let [, sha, file] = /^(?:\.\.\/)+([a-f0-9]{64})(\/[^?#]+)/.exec(ref) ?? []
      let name = file && decoded(file)?.slice(1)
      let asset = name && Object.hasOwn(assets, name) ? assets[name] : undefined
      if (!name || !isSheet(asset) || asset!.sha != sha) return null
      let inner = flat(name, assets, texts, false)
      let moved = inner == null ? null : rebased(inner, name, path)
      let placed = moved == null ? null : under(found[6], moved)
      if (placed == null || (size += placed.length) > MOST) return null
      inlined++
      out.push(`\n${placed}`)
      continue
    }
    // A layer named after an import ends the imports, as any rule does.
    ruled ||= imports > 0 || !/^@layer\b[^{]*;$/i.test(one)
    out.push(whole)
  }
  return out.join('')
}

let reach = (path: string, assets: Assets): string[] => {
  let seen = new Set([path])
  for (let at of seen) {
    for (let to of assets[at].links ?? []) {
      if (Object.hasOwn(assets, to) && isSheet(assets[to])) seen.add(to)
    }
  }
  return [...seen]
}

/** Each of a release's sheets that imports others of it, joined, by where it
 * is kept. A sheet's served bytes name its imports by their bytes, so while
 * they are as `previous` served them its joined file is too, and nothing is
 * read. One is public only where everything written in it is. */
export let joinedSheets = async (
  assets: Assets,
  read: (sha: string) => Promise<string | null>,
  write: (text: string) => Promise<string>,
  previous: Assets = {},
): Promise<Assets> => {
  let out: Assets = {}
  for (let [path, asset] of Object.entries(assets)) {
    let at = JOINED + path
    if (!isSheet(asset) || Object.hasOwn(assets, at)) continue
    let paths = reach(path, assets)
    if (paths.length < 2) continue
    let open = paths.every((p) => assets[p].public)
    let sha = previous[path]?.sha == asset.sha ? previous[at]?.sha : undefined
    if (!sha) {
      let texts = new Map<string, string | null>()
      await lanes(6)(paths, async (p) => {
        texts.set(p, await read(assets[p].sha))
      })
      let css = flat(path, assets, texts)
      let text = css == null ? null : rebased(css, path, at)
      if (text == null || text.length > MOST) continue
      sha = await write(text)
    }
    out[at] = {
      sha,
      original: sha,
      type: asset.type,
      ...open ? { public: true } : {},
    }
  }
  return out
}
