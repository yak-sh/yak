// Language selection and translation provenance for an app's copy files.
import {
  type Copy,
  keys,
  same,
  slots,
  type Value,
  valueAt,
  withCopy,
} from './mod.ts'

export let COPY = 'copy.json'
export let LOCALES = 'copy.locale.json'
export let LANGUAGE = 'lang'
export let LANGUAGES = 'x-yak-copy-languages'

/** A language tag in the form used by HTML and by the locale file names. */
export let language = (tag: unknown): string | undefined => {
  if (typeof tag != 'string' || !/^[a-z\d-]{1,90}$/i.test(tag)) return
  try {
    return Intl.getCanonicalLocales(tag)[0]
  } catch {
    return
  }
}

export let localeFile = (lang: string) => `copy.${lang}.json`

export let copyLanguage = (path: string): string | undefined =>
  path == LOCALES
    ? undefined
    : language(/^copy\.([^/]+)\.json$/.exec(path)?.[1])

export let isCopyFile = (path: string): boolean =>
  path == COPY || path == LOCALES || !!copyLanguage(path)

export type Snippets = Record<string, Value>
export type Origin = { source: Value; human?: boolean }
export type Locale = {
  label?: string
  sources?: Record<string, Origin>
  preferences?: string[]
}
export type Locales = {
  default: string
  languages: Record<string, Locale>
  suggestions?: boolean
}

let object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value == 'object' && !Array.isArray(value)
let value = (item: unknown): item is Value =>
  typeof item == 'string' ||
  Array.isArray(item) && item.every((part) => typeof part == 'string')

/** The app's language settings and the sources used by its translations. */
export let locales = (text: string): Locales | null => {
  if (!text.trim()) return null
  let raw: unknown = JSON.parse(text)
  let base = object(raw) && language(raw.default)
  if (!base || !object(raw) || !object(raw.languages)) {
    throw new Error(
      `${LOCALES} needs a default language and a languages object`,
    )
  }
  let entries = Object.entries(raw.languages).map(([name, held]) => {
    let tag = language(name)
    if (
      !tag || name != tag || tag == base || localeFile(tag) == LOCALES ||
      !object(held)
    ) {
      throw new Error(`${LOCALES} has an invalid language: ${name}`)
    }
    let sources = Object.fromEntries(
      Object.entries(object(held.sources) ? held.sources : {}).flatMap(
        ([key, origin]) =>
          object(origin) && value(origin.source)
            ? [[key, {
              source: origin.source,
              ...origin.human === true ? { human: true } : {},
            }]]
            : [],
      ),
    )
    let preferences = Array.isArray(held.preferences)
      ? held.preferences.filter((part): part is string =>
        typeof part == 'string'
      )
      : []
    let label = typeof held.label == 'string' ? held.label.trim() : ''
    return [tag, {
      ...label ? { label } : {},
      sources,
      ...preferences.length ? { preferences } : {},
    }]
  })
  return {
    default: base,
    languages: Object.fromEntries(entries),
    ...raw.suggestions === true ? { suggestions: true } : {},
  }
}

export let languagesOf = (
  config: Locales,
): string[] => [config.default, ...Object.keys(config.languages)]

// More specific browser tags can use an available parent, or a regional
// translation when the request only names the parent.
let lookup = (
  tag: string,
  available: readonly string[],
): string | undefined => {
  for (let name = tag; name; name = name.replace(/-?[^-]+$/, '')) {
    let match = available.find((one) => one == name) ??
      available.find((one) => one.startsWith(name + '-'))
    if (match) return match
  }
}

let preferences = (header: string) =>
  header.slice(0, 2048).split(',').map((part) => {
    let [tag, weight] = part.trim().split(';').map((piece) => piece.trim())
    return {
      tag: language(tag),
      q: weight ? Number(weight.match(/^q=(.+)$/i)?.[1]) : 1,
    }
  }).filter(({ tag, q }) => tag && q > 0 && q <= 1).sort((a, b) => b.q - a.q)

/** The languages an Accept-Language header names, the one preferred first.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { browserLanguages } from '@yaks/copy'
 * equal(browserLanguages('es-AR,es;q=0.9,en;q=0.8'), ['es-AR', 'es', 'en'])
 * equal(browserLanguages(''), [])
 * ```
 */
export let browserLanguages = (header: string): string[] =>
  preferences(header).map(({ tag }) => tag!)

export type LanguageRequest = {
  explicit?: string | null
  remembered?: string | null
  browser?: string
}

/** Choose the address language, remembered choice, browser language, or default. */
export let chooseLanguage = (
  available: readonly [string, ...string[]] | readonly string[],
  { explicit, remembered, browser = '' }: LanguageRequest = {},
): string => {
  if (explicit) {
    let tag = language(explicit)
    if (tag && available.includes(tag)) return tag
  }
  let choice = language(remembered)
  if (choice && available.includes(choice)) return choice
  for (let { tag } of preferences(browser)) {
    let match = lookup(tag!, available)
    if (match) return match
  }
  return available[0]
}

/** An indexed language address on this page. */
export let languageAt = (address: string | URL, lang: string): URL => {
  let url = new URL(address)
  url.searchParams.set(LANGUAGE, lang)
  return url
}

export let languageCookie = (mount: string) =>
  `yak-copy-${encodeURIComponent(mount)}`

export let requestLanguage = (
  req: Request,
  mount: string,
): LanguageRequest => ({
  explicit: new URL(req.url).searchParams.get(LANGUAGE),
  remembered: req.headers.get('cookie')?.split(';').map((part) => part.trim())
    .find((part) => part.startsWith(languageCookie(mount) + '='))?.split(
      '=',
    )[1],
  browser: req.headers.get('accept-language') ?? '',
})

/** The additional variant needed when the held page uses another language. */
export let copyVariant = (
  req: Request,
  headers: Headers,
  mount: string,
): string | undefined => {
  let available = headers.get(LANGUAGES)?.split(',') ?? []
  if (available.length < 2) return
  let tag = chooseLanguage(available, requestLanguage(req, mount))
  if (tag != headers.get('content-language')) return tag
}

/** The default copy with the translated values it has, keeping the source
 * where a translation is missing or has a different shape. */
export let localized = (source: Copy, translation: Copy): Copy =>
  withCopy(
    source,
    Object.fromEntries(
      keys(source).flatMap((key) => {
        let original = valueAt(source, key)!
        let translated = valueAt(translation, key)
        return translated !== undefined && compatible(original, translated)
          ? [[key, translated]]
          : []
      }),
    ),
  )

/** Copy slots stay in page order, and a list keeps one translation per item. */
export let compatible = (
  source: Value,
  translation: Value | undefined,
): boolean => {
  if (typeof source == 'string' && typeof translation == 'string') {
    return same(slots(source), slots(translation))
  }
  return Array.isArray(source) && Array.isArray(translation) &&
    source.length == translation.length &&
    source.every((part, index) => compatible(part, translation[index]))
}

export type Plan = {
  current: Snippets
  pending: Snippets
  sources: Record<string, Origin>
}

/** Keep translations of the current source, including human corrections.
 * A translation with no recorded source is associated with the previous
 * source when available, so an edit to that source still marks it stale. */
export let translationPlan = (
  source: Copy,
  translated: Copy,
  origins: Record<string, Origin> = {},
  previous: Copy = source,
): Plan => {
  let current: [string, Value][] = []
  let pending: [string, Value][] = []
  let sources: [string, Origin][] = []
  for (let key of keys(source)) {
    let original = valueAt(source, key)!
    let words = valueAt(translated, key)
    let from = Object.hasOwn(origins, key) ? origins[key] : {
      source: valueAt(previous, key) ?? original,
      human: true,
    }
    if (
      words === undefined || !same(original, from.source) ||
      !compatible(original, words)
    ) {
      pending.push([key, original])
    } else {
      current.push([key, words])
      sources.push([key, from])
    }
  }
  return {
    current: Object.fromEntries(current),
    pending: Object.fromEntries(pending),
    sources: Object.fromEntries(sources),
  }
}

/** Apply a model answer only to the keys in the plan. */
export let translated = (plan: Plan, answer: Copy): Omit<Plan, 'pending'> => {
  let current = { ...plan.current }
  let sources = { ...plan.sources }
  for (let [key, original] of Object.entries(plan.pending)) {
    let words = valueAt(answer, key)
    if (words === undefined || !compatible(original, words)) {
      throw new Error(`Translation has the wrong shape for ${key}`)
    }
    Object.defineProperty(current, key, { value: words, enumerable: true })
    Object.defineProperty(sources, key, {
      value: { source: original },
      enumerable: true,
    })
  }
  return { current, sources }
}

/** Snippets much longer than the source, for the editor's phone-width check. */
export let longTranslations = (
  source: Snippets,
  translation: Copy,
): string[] => {
  let wide = (from: string, to: string) =>
    [...to].length > Math.max([...from].length * 1.3, [...from].length + 8)
  return Object.entries(source).flatMap(([key, from]) => {
    let to = valueAt(translation, key)
    let long = typeof from == 'string' && typeof to == 'string'
      ? wide(from, to)
      : Array.isArray(from) && Array.isArray(to) &&
        from.some((part, index) => wide(part, to[index] ?? ''))
    return long ? [key] : []
  })
}
