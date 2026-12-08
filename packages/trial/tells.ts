/** The AI design tics in an app's own files, each named at file:line: what
 * its styles draw (spaced capitals over a heading, a side bar, a status dot,
 * gradient text, a glass panel), what its markup shows (an emoji standing in
 * for an icon), and what its copy says (a filler hero line, a placeholder
 * name or brand, a round-number claim, lorem ipsum). Read with zero model
 * tokens, for `app_score{tics}` (./uses.ts).
 *
 * The regexes and heuristics come from gstack's design lint
 * (https://github.com/garrytan/gstack, `lib/design-lint/`, MIT), which ported
 * them from Nutlope/hallmark's sloplint (MIT), with ids from
 * pbakaus/impeccable (Apache-2.0). Here they read the CSS through postcss and
 * the HTML through htmlparser2.
 * @module
 */
import * as dom from 'domutils'
import { elements, parseDocument } from '@yaks/html/parse'
import postcss, {
  type AtRule,
  type Declaration,
  type Root,
  type Rule,
} from 'postcss'
import type { Files, Tic } from './uses.ts'

/** One tic: which, where (`file:line`), and what it was found on. */
export type Tell = { tic: Tic; at: string; what: string }

// gstack rules/chrome-copy.ts HERO_TELLS (sloplint gate 19).
let filler = [
  /\bwhether you['’]?re\b/gi,
  /\bbuilt for the modern\b/gi,
  /\bin today['’]s\b/gi,
  /\bquietly (?:trusted|in use)\b/gi,
  /\bwe['’]?ve got you covered\b/gi,
  /\bsay goodbye to\b/gi,
  /\bno credit card required\b/gi,
  /\beverything you need to\b/gi,
  /\ball in one place\b/gi,
  /\ball-in-one solution\b/gi,
  /\bwelcome to\b/gi,
  /\bmade with\s*(?:♥|❤|&hearts;|<3)/giu,
]

// gstack rules/copy.ts TEXT_RULES.
let copy: [Tic, RegExp][] = [
  ['placeholder', /\b(?:John|Jane) Doe\b/gi],
  ['placeholder', /\b(?:Acme|Nexus|SmartFlow)\b/g],
  ['lorem', /\blorem ipsum\b/gi],
  [
    'round',
    /(?<![\d.])(?:99\.9+|[1-9]0|100)%\s+(?:uptime|faster|more|less|fewer|better|growth|increase|reduction|of (?:teams|users|customers|companies))\b|\b(?:\d+0|\d+(?:,\d{3})+)\+?\s+(?:happy |active )?(?:users|customers|teams|companies)\b|(?<![\d.])10x\s+(?:faster|more|better)\b/gi,
  ],
  ...filler.map((re): [Tic, RegExp] => ['filler', re]),
]

// gstack rules/assets.ts: an emoji glyph, or a pictograph made one by U+FE0F.
let onlyEmoji =
  /^(?:(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)‍?){1,3}$/u
let opensOnEmoji = /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)/u
let quotedEmoji =
  /(["'`])\s*((?:(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}️)‍?){1,3})\s*\1/gu

// gstack rules/chrome-eyebrow.ts (sloplint gate 54).
let eyebrowClass =
  /\b(eyebrow|kicker|overline|superhead|pre-?(title|head(ing)?)|section-?label|rubric|strap(line)?)\b/i
let skipTags = new Set(
  'figcaption label legend caption th dt summary option code kbd button select nav time a'
    .split(' '),
)
let skipAncestors = new Set(
  'form fieldset table nav menu dl label button'.split(' '),
)
let headings = /^h[1-6]$/
let blocks = /^(p|ul|ol|h[1-6]|img|br)$/
let leaves = /^(span|i|div|li|button|a|td|h[1-6])$/

let html = /\.html?$/
let code = /\.(html?|[cm]?[jt]sx?)$/
let comments = /\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(^|[^:\\])\/\/.*$/gm

let lineAt = (text: string, index: number) =>
  index < 0 ? 1 : text.slice(0, index).split('\n').length

/** The tics in an app's files, each once for what it was found on. */
export let tells = (files: Files): Tell[] => {
  let found = new Map<string, Tell>()
  let tell = (t: Tell) => found.set(`${t.tic} ${t.what}`, t)
  let sheets = Object.entries(files).flatMap(([path, body]) =>
    path.endsWith('.css')
      ? [sheet(path, body, 0)]
      : html.test(path)
      ? [...body.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) =>
        sheet(path, m[1], lineAt(body, m.index! + m[0].indexOf(m[1])) - 1)
      )
      : []
  )
  let rules = sheets.flatMap(selectors)
  let drawn = styled(rules, sheets)
  drawn.forEach(({ key: _, ...t }) => tell(t))
  let eyebrows = new Set(
    drawn.filter((t) => t.tic == 'eyebrow').map((t) => t.key),
  )
  for (let [path, body] of Object.entries(files)) {
    if (!code.test(path)) continue
    let page = html.test(path) ? parse(body) : null
    let where = (text: string) => `${path}:${lineAt(body, body.indexOf(text))}`
    if (page) marked(where, page, rules, eyebrows).forEach(tell)
    let text = page ? visible(page) : body.replace(comments, '$1')
    if (!page) {
      for (let m of text.matchAll(quotedEmoji)) {
        tell({ tic: 'emoji', at: where(m[0]), what: m[2] })
      }
    }
    for (let [tic, re] of copy) {
      for (let [m] of text.matchAll(re)) tell({ tic, at: where(m), what: m })
    }
  }
  return [...found.values()]
}

type Sheet = { path: string; root: Root; offset: number }

let sheet = (path: string, body: string, offset: number): Sheet => {
  try {
    return { path, root: postcss.parse(body), offset }
  } catch {
    // A stylesheet postcss can't read draws nothing it can name.
    return { path, root: postcss.root(), offset }
  }
}

/** One selector of a rule, the element it styles, and the rule's
 * declarations. */
type Styled = { selector: string; key: string; decls: Declaration[] }

// The element a selector styles: its last compound, less states.
let keyOf = (selector: string) =>
  (selector.replace(/:(?:where|is)\(([^()]*)\)/g, '$1').trim()
    .split(/\s*[\s>+~]\s*/).pop() ?? '')
    .replace(/(?<!:):(?!:|before\b|after\b)[\w-]+(\([^)]*\))?/g, '')

// A rule's selectors with the rules it nests in resolved, `&` and all.
let full = (rule: Rule): string[] => {
  let up = rule.parent
  while (up && up.type != 'rule' && up.type != 'root') up = up.parent
  let outer = up?.type == 'rule' ? full(up as Rule) : ['']
  return outer.flatMap((o) =>
    rule.selectors.map((s) =>
      !o ? s.trim() : s.includes('&') ? s.replaceAll('&', o) : `${o} ${s}`
    )
  )
}

let selectors = (s: Sheet): Styled[] => {
  let out: Styled[] = []
  s.root.walkRules((rule) => {
    if (/keyframes$/i.test((rule.parent as AtRule | undefined)?.name ?? '')) {
      return
    }
    let decls = rule.nodes.filter((n): n is Declaration => n.type == 'decl')
    for (let selector of full(rule)) {
      out.push({ selector, key: keyOf(selector), decls })
    }
  })
  return out
}

// A length in px, rem and em taken as 16px.
let px = (v: string | undefined) => {
  let m = v?.match(/(-?[\d.]+)(px|rem|em)?/)
  return m ? Number(m[1]) * (m[2] == 'rem' || m[2] == 'em' ? 16 : 1) : undefined
}

// Translucent: an alpha under 0.95 in rgba(), hsla() or a slashed color,
// #rgba or #rrggbbaa below opaque, or a color-mix with transparent.
let translucent = (v: string) => {
  let alpha = v.match(
    /\/\s*([\d.]+%?)\s*\)|(?:rgba|hsla)\([^)]*,\s*([\d.]+%?)\s*\)/i,
  )
  let a = alpha?.[1] ?? alpha?.[2]
  if (a) return parseFloat(a) / (a.endsWith('%') ? 100 : 1) < 0.95
  let hex = v.match(/#(?:[\da-f]{3}([\da-f])|[\da-f]{6}([\da-f]{2}))\b/i)
  if (hex) return !/^f+$/i.test(hex[1] ?? hex[2])
  return /color-mix\([^)]*transparent/i.test(v)
}

// The keyframes that only turn their element: a spinner, not a pulse.
let spinners = (sheets: Sheet[]) => {
  let names = new Set<string>()
  for (let s of sheets) {
    s.root.walkAtRules(/keyframes$/i, (rule) => {
      let turns = true
      rule.walkDecls((d) => {
        turns &&= d.prop == 'transform' && /^rotate\([^)]*\)$/.test(d.value)
      })
      if (turns) names.add(rule.params.trim())
    })
  }
  return names
}

// The tics a stylesheet draws, each element's rules merged.
let styled = (
  rules: Styled[],
  sheets: Sheet[],
): (Tell & { key: string })[] => {
  let out: (Tell & { key: string })[] = []
  let spins = spinners(sheets)
  let byKey = new Map<string, Styled[]>()
  for (let r of rules) byKey.set(r.key, [...byKey.get(r.key) ?? [], r])
  for (let [key, group] of byKey) {
    let decls = group.flatMap((r) => r.decls)
    let last = (prop: RegExp) => decls.findLast((d) => prop.test(d.prop))
    let add = (tic: Tic, d: Declaration) => {
      let s = sheets.find((s) => d.root() == s.root)!
      let line = s.offset + (d.source?.start?.line ?? 1)
      out.push({ tic, at: `${s.path}:${line}`, what: group[0].selector, key })
    }

    // Spaced capitals in small type (gstack wide-tracking); a heading set
    // in capitals is a heading, not a label over one.
    let upper = /uppercase/.test(last(/^text-transform$/)?.value ?? '')
    let track = last(/^letter-spacing$/)
    let font = last(/^font(-size)?$/)
    let size = font &&
      px(font.value.match(/[\d.]+(px|r?em)\b/)?.[0] ?? font.value)
    let small = size ? size <= 15 : !/^h[1-6]\b/.test(key)
    if (upper && track && small) {
      let v = track.value.trim()
      let em = /\dem$/.test(v) ? parseFloat(v) : (px(v) ?? 0) / (size ?? 16)
      if (em >= 0.04) add('eyebrow', track)
    }

    // A side bar: a border 3px or wider down one side, 2px on a filled or
    // rounded box, or an inset shadow drawn as one (gstack
    // rules/structure.ts sideStripes). A quotation's rule is typography's.
    let boxed = decls.some((d) => /^(background|border-radius)/.test(d.prop))
    for (let d of /^blockquote\b/.test(key) ? [] : decls) {
      let side = /^border-(left|right|inline-start|inline-end)(-width)?$/
      let w = Number(d.value.match(/([\d.]+)px/)?.[1] ?? 0)
      if (
        side.test(d.prop) && !/transparent|none/.test(d.value) &&
          (w >= 3 || w >= 2 && boxed) ||
        d.prop == 'box-shadow' &&
          /inset\s+-?([2-9]|\d\d)(\.\d+)?px\s+0(px)?(?!\s*-?[.\d]*[1-9])/
            .test(d.value)
      ) add('bar', d)
    }

    // A status dot: a small round element that pulses forever, unless it
    // only spins. A still dot (who is here, a colour) is state, not the tic.
    let round = /50%|100%|\b9{2,}\d*px/.test(
      last(/^border-radius$/)?.value ?? '',
    )
    let dot = Math.max(
      px(last(/^(width|inline-size)$/)?.value) ?? Infinity,
      px(last(/^(height|block-size)$/)?.value) ?? Infinity,
    ) <= 16
    let name = last(/^animation(-name)?$/)?.value.split(/[\s,]+/) ?? []
    let pulse = decls.find((d) =>
      /^animation(-iteration-count)?$/.test(d.prop) &&
      /\binfinite\b/.test(d.value)
    )
    if (round && dot && pulse && !name.some((n) => spins.has(n))) {
      add('dot', pulse)
    }

    // Gradient text (gstack rules/color.ts gradientTextRules).
    let clip = last(/background-clip$/)
    if (
      clip && /\btext\b/.test(clip.value) &&
      decls.some((d) =>
        /^background(-image)?$/.test(d.prop) && /gradient\(/.test(d.value) ||
        /^(color|-webkit-text-fill-color)$/.test(d.prop) &&
          /transparent/.test(d.value)
      )
    ) add('gradient', clip)

    // Glass: a blurred backdrop behind a translucent fill (gstack
    // rules/color.ts). A dialog's ::backdrop is what that blur is for.
    let blur = last(/^(-webkit-)?backdrop-filter$/)
    let fill = last(/^background(-color)?$/)
    if (
      !key.endsWith('::backdrop') && blur && /blur\(/.test(blur.value) &&
      fill && translucent(fill.value)
    ) add('glass', blur)
  }
  return out
}

// The tics only the markup shows: a short label set over a heading, and an
// emoji standing in for an icon.
type Document = ReturnType<typeof parseDocument>
type Element = ReturnType<typeof dom.findAll>[number]

let inControl = (tag: Element) => {
  if (skipAncestors.has(tag.name)) return true
  for (let parent = tag.parent; parent; parent = parent.parent) {
    if (dom.isTag(parent) && skipAncestors.has(parent.name)) return true
  }
  return false
}

let marked = (
  where: (text: string) => string,
  document: Document,
  rules: Styled[],
  eyebrows: Set<string>,
): Tell[] => {
  let out: Tell[] = []
  let matching = (el: Element) => {
    let classes: string[] = (el.attribs.class ?? '').split(/\s+/).filter(
      Boolean,
    )
    return rules.filter((r) =>
      r.key == el.name || classes.some((c) => r.key.split('.').includes(c))
    )
  }

  for (
    let heading of elements(document.children, (tag) => headings.test(tag.name))
  ) {
    let a = dom.prevElementSibling(heading)
    if (
      !a || skipTags.has(a.name) || inControl(a) ||
      elements(
        a.children,
        (tag) =>
          blocks.test(tag.name) ||
          tag.name == 'a' && Object.hasOwn(tag.attribs, 'href'),
      ).length ||
      /status|alert/.test(a.attribs.role ?? '') ||
      Object.hasOwn(a.attribs, 'aria-live')
    ) continue
    let text = dom.textContent(a).trim().replace(/\s+/g, ' ')
    let words = text.split(/[\s·/|—–]+/).filter(Boolean)
    // Long text says something, and a figure, date or count carries a fact.
    if (!text || words.length > 7 || text.length > 56) continue
    if ((text.match(/\d/g) ?? []).length >= 2) continue
    let mine = matching(a)
    // Its stylesheet already named it.
    if (mine.some((r) => eyebrows.has(r.key))) continue
    let decls = mine.flatMap((r) => r.decls)
    let value = (prop: string) =>
      decls.findLast((d) => d.prop == prop)?.value ?? ''
    let letters = text.replace(/[^A-Za-z]/g, '')
    let caps = (letters.match(/[A-Z]/g) ?? []).length / (letters.length || 1)
    let signals = [
      /uppercase/.test(value('text-transform')) ||
      caps >= 0.6 && letters.length > 1,
      (px(value('letter-spacing')) ?? 0) > 0,
      (px(value('font-size')) ?? 16) <= 15,
      /mono/i.test(value('font-family')),
      /small-caps/.test(value('font-variant-caps') + value('font-variant')),
    ].filter(Boolean).length
    if (eyebrowClass.test(a.attribs.class ?? '') || signals >= 2) {
      out.push({ tic: 'eyebrow', at: where(text), what: text })
    }
  }

  for (
    let el of elements(document.children, (tag) => leaves.test(tag.name))
  ) {
    let text = dom.textContent(el).trim()
    if (
      !el.children.some(dom.isTag) &&
      (onlyEmoji.test(text) || opensOnEmoji.test(text))
    ) {
      out.push({ tic: 'emoji', at: where(text), what: text.slice(0, 32) })
    }
  }
  return out
}

let parse = (body: string) =>
  parseDocument(
    /<html[\s>]/i.test(body) ? body : `<html><body>${body}</body></html>`,
  )

// What a visitor reads of a page: its text, less scripts and styles, a
// space between elements' text so a heading never runs into the next line.
let visible = (document: Document) => {
  for (
    let tag of dom.findAll(
      (node) => /^(script|style|template|noscript)$/.test(node.name),
      document.children,
    )
  ) {
    dom.removeElement(tag)
  }
  let html = dom.findOne(
    (tag) => tag.name == 'html',
    document.children,
    false,
  )
  return dom.find(
    (node) => node.type == 'text',
    html?.children ?? document.children,
    true,
    Infinity,
  )
    .map(dom.textContent).join(' ')
}
