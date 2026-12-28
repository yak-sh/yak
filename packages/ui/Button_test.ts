/** A .Button's words and border are its app's: a skin that sets --ink or
 * --line on .Button or a variant decides them over the kit's own, the way a
 * browser's cascade weighs the two (T-6875). Where the skin says nothing, the
 * kit's --button-ink and --button-line decide. */
import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { parseHTML } from 'linkedom'

let kit = await Deno.readTextFile(new URL('./Button.css', import.meta.url))

// Where the selector's next top-level `,` (if `stop` holds it) or unmatched
// `)` is, from `at`.
let close = (s: string, at: number, stop: string) => {
  for (let depth = 0; at < s.length; at++) {
    if (s[at] == '(') depth++
    else if (s[at] == ')' && depth-- == 0) return at
    else if (!depth && stop.includes(s[at])) return at
  }
  return at
}
let list = (s: string): string[] => {
  let end = close(s, 0, ',')
  return end < s.length ? [s.slice(0, end), ...list(s.slice(end + 1))] : [s]
}
let heavier = (a: number[], b: number[]) =>
  a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** A selector's weight, [ids, classes, types]: :where() adds nothing, and
 * :is(), :not() and :has() their heaviest argument. */
let weigh = (s: string): number[] => {
  let found = /:(is|not|has|where)\(/.exec(s)
  if (found) {
    let start = found.index + found[0].length
    let end = close(s, start, '')
    let inner = found[1] == 'where'
      ? [0, 0, 0]
      : list(s.slice(start, end)).map(weigh).sort(heavier).at(-1)!
    let rest = weigh(s.slice(0, found.index) + ' ' + s.slice(end + 1))
    return rest.map((n, i) => n + inner[i])
  }
  let count = (re: RegExp) => s.match(re)?.length ?? 0
  return [
    count(/#[\w-]+/g),
    count(/\.[\w-]+|\[[^\]]*\]|:[\w-]+/g),
    count(/(^|[\s>+~])[a-z][\w-]*/gi),
  ]
}

type Rule = { selector: string; style: CSSStyleDeclaration }

// Every style rule, its nesting written out, in the order a browser reads
// them: declarations after a nested rule are their parent's. The pointer's
// rules, under @media, are left aside.
let flat = (rules: CSSRuleList, parent?: string): Rule[] =>
  [...rules].flatMap((rule) => {
    if (rule.type == 4) return []
    if (!('selectorText' in rule)) {
      // An @supports block: what is read here is what every browser takes.
      if (!parent) return []
      return [{ selector: parent!, style: (rule as CSSStyleRule).style }]
    }
    let { selectorText: own, style, cssRules } = rule as CSSStyleRule
    let selector = !parent
      ? own
      : own.includes('&')
      ? own.replaceAll('&', `:is(${parent})`)
      : `:is(${parent}) ${own}`
    return [{ selector, style }, ...flat(cssRules ?? [], selector)]
  })

/** The colour and border a button of `classes` is given at rest, worn under
 * `skin`. A token no rule gives stays `var(--name)`, the theme's to fill. */
let worn = (classes: string, skin = '') => {
  let { document } = parseHTML(
    `<html><head><style>${kit}\n${skin}</style></head>` +
      `<body><button class="${classes}">Go</button></body></html>`,
  )
  let button = document.querySelector('button')!
  let rules = flat(document.querySelector('style')!.sheet!.cssRules)
    .filter(({ selector }) =>
      !/:(hover|disabled|focus|active)/.test(selector) &&
      button.matches(selector)
    )
  // What the heaviest rule that says `property` gives, the latest of equals.
  let given = (property: string): string => {
    let won = rules
      .filter(({ style }) => style.getPropertyValue(property))
      .reduce<Rule | undefined>(
        (won, rule) =>
          won && heavier(weigh(won.selector), weigh(rule.selector)) > 0
            ? won
            : rule,
        undefined,
      )
    return won
      ? resolve(won.style.getPropertyValue(property).trim())
      : `var(${property})`
  }
  let resolve = (value: string): string =>
    value.replace(/var\((--[\w-]+)\)/g, (_, name) => given(name))
  return { color: given('color'), border: given('--button-outline') }
}

test('a skin’s --ink and --line decide a button’s words and border', () => {
  let skin = `.Button { --ink: ink; --line: rule }
    .Button-go { --ink: dark; --line: none }`
  assertEquals(worn('Button', skin), { color: 'ink', border: 'rule' })
  assertEquals(worn('Button Button-go', skin), {
    color: 'dark',
    border: 'none',
  })
})

test('where the skin says nothing, the kit’s variants decide', () => {
  assertEquals(worn('Button'), {
    color: 'var(--accent)',
    border: 'var(--border2)',
  })
  assertEquals(worn('Button Button-go'), {
    color: 'var(--bg)',
    border: 'var(--accent)',
  })
  assertEquals(worn('Button Button-danger').color, 'var(--negative)')
})

test('a coloured primary button carries its fill to the edge', async () => {
  let clover = await Deno.readTextFile(
    new URL('./clover/Button.css', import.meta.url),
  )
  assertEquals(worn('Button Button-go', clover).border, 'var(--accent)')
  assertEquals(
    worn('Button Button-go Button-danger', clover).border,
    'var(--negative)',
  )
})

test('a primary button’s words read at AA on a fill of any luminance', () => {
  let ink =
    kit.match(/--button-ink: color\(from var\(--button-fill\)[^;]+;/)![0]
  let slopes = [...ink.matchAll(/\((\.\d+) - y\) \* ([\de]+), 1\)/g)]
    .map(([, turn, gain]) => `${turn} ${gain}`)
  assertEquals(slopes.length, 3)
  assertEquals(new Set(slopes).size, 1)
  let [turn, gain] = slopes[0].split(' ').map(Number)
  let contrast = (y: number) => {
    let words = Math.min(1, Math.max(0, (turn - y) * gain))
    return (Math.max(y, words) + .05) / (Math.min(y, words) + .05)
  }
  let faint = Array.from({ length: 100_001 }, (_, i) => i / 100_000)
    .filter((y) => contrast(y) < 4.5)
  assertEquals(faint, [])
})
