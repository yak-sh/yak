// The DOM the oldest browsers a page supports have. TypeScript's `dom` lib
// declares what the newest browsers have, so a page calling `URL.parse` passed
// the browser check and broke on an iPhone with iOS 17. Here each built-in
// those browsers lack may be undefined: calling one fails the check, and
// calling it where it exists (`document.startViewTransition?.(draw)`) passes.
// What has which built-in is MDN's browser-compat-data.

/** The oldest browsers a page supports, as MDN names them. */
export let OLDEST: Record<string, number> = {
  safari: 16,
  safari_ios: 16,
  chrome: 110,
  chrome_android: 110,
}

/** What only a server calls: modules a page shares with its server answer
 * requests with these, and a page answers none. */
let SERVED = new Set(['Response.json_static', 'Headers.getSetCookie'])

type Support = {
  version_added: string | false | null
  version_removed?: string | false | null
  flags?: unknown
  prefix?: string
  alternative_name?: string
}
type Feature = {
  __compat?: { support: Record<string, Support | Support[] | undefined> }
}
/** MDN's `api` data: each interface, and the members under it. */
export type Api = Record<string, Feature & Record<string, unknown>>

let version = (v: string) => v == 'preview' ? Infinity : +v.replace('≤', '')

/// lacks({ __compat: { support: { safari: { version_added: '18' } } } }) -> true
/// lacks({ __compat: { support: { safari: { version_added: '≤13' } } } }) -> false
/// lacks({}) -> undefined
/** Whether one of the oldest browsers lacks a feature; undefined where MDN
 * does not say. */
export let lacks = (feature?: Feature): boolean | undefined => {
  let support = feature?.__compat?.support
  return support && Object.entries(OLDEST).some(([browser, oldest]) => {
    let said = support[browser]
    return said &&
      ![said].flat().some((s) =>
        s.version_added && !s.flags && !s.prefix && !s.alternative_name &&
        version(s.version_added) <= oldest &&
        !(s.version_removed && version(s.version_removed) <= oldest)
      )
  })
}

/**
 * TypeScript's `dom` lib with each built-in `api` says the oldest browsers
 * lack possibly undefined. The lib is generated, a declaration a line, so it
 * is read by line. It declares a mixin's members once (`ParentNode`) where MDN
 * lists them under each interface that has them (`Element`), so a mixin's
 * member is asked of those.
 */
export let browserDom = (lib: string, api: Api): string => {
  let heirs = new Map<string, string[]>()
  for (
    let [, name, parents] of lib.matchAll(
      /^interface (\w+).*? extends (.+) \{/gm,
    )
  ) {
    for (let parent of parents.replace(/<[^>]*>/g, '').split(/,\s*/)) {
      heirs.set(parent, [...heirs.get(parent) ?? [], name])
    }
  }
  let missing = (owner: string, member: string): boolean => {
    if (SERVED.has(`${owner}.${member}`)) return false
    if (api[owner]) {
      let own = api[owner]
      return !lacks(own) &&
        !!lacks(Object.hasOwn(own, member) ? own[member] as Feature : undefined)
    }
    return (heirs.get(owner) ?? []).some((heir) => missing(heir, member))
  }
  let global = (name: string) => lacks(api[name]) ?? missing('Window', name)

  let owner = '', suffix = ''
  return lib.split('\n').map((line) => {
    let opened = /^(interface|declare var|declare namespace) (\w+)\b.*\{$/.exec(
      line,
    )
    if (opened) {
      owner = opened[2]
      suffix = opened[1] == 'interface' ? '' : '_static'
      return opened[1] == 'declare var' && global(owner)
        ? line.replace(': {', ': undefined | {')
        : line
    }
    if (line.startsWith('}')) owner = ''
    let top = /^declare (var|function) (\w+)(.*);$/.exec(line)
    if (top && global(top[2])) {
      return optional(top[1], top[2], top[3], 'declare ')
    }
    let inner = owner && /^ {4}(var|function) (\w+)(.*);$/.exec(line)
    if (inner) {
      return missing(owner, inner[2] + suffix)
        ? optional(inner[1], inner[2], inner[3], '    ')
        : line
    }
    let member = owner &&
      /^ {4}(readonly |get )?(\w+)(?=[(:<])(.*);$/.exec(line)
    if (!member || !missing(owner, member[2] + suffix)) return line
    let [, kind = '', name, rest] = member
    return kind == 'get '
      ? `    get ${name}${rest} | undefined;`
      : `    ${kind}${name}?${rest};`
  }).join('\n')
}

let optional = (kind: string, name: string, rest: string, lead: string) =>
  kind == 'var'
    ? `${lead}var ${name}: undefined | (${rest.slice(2)});`
    : `${lead}var ${name}: undefined | (${arrow(rest)});`

/// arrow('(a: () => void): number') -> '(a: () => void) => number'
/** A function's signature as a type. */
export let arrow = (signature: string): string => {
  let depth = 0
  for (let i = 0; i < signature.length; i++) {
    if (signature[i] == '(') depth++
    if (signature[i] == ')' && !--depth) {
      return `${signature.slice(0, i + 1)} =>${signature.slice(i + 2)}`
    }
  }
  return signature
}
