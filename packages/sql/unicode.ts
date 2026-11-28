// Lower text for a Unicode substring predicate using functions available in SQLite
// stores, including Workers, where the driver cannot register a JS function.
import type { Frag } from './ast.ts'

let mappings: [string, string][] | undefined
let letters = (): [string, string][] => {
  if (mappings) return mappings
  return mappings = Array.from(changed())
}

function* changed(): Generator<[string, string]> {
  for (let n = 128; n <= 0x10ffff; n++) {
    let upper = String.fromCodePoint(n)
    let lower = upper.toLowerCase()
    if (upper != lower && upper != 'Σ') yield [upper, lower]
  }
}

let casing: [string, string] | undefined
let context = (): [string, string] => {
  if (casing) return casing
  let ignorable = '', cased = ''
  for (let n = 0; n <= 0x10ffff; n++) {
    let ch = String.fromCodePoint(n)
    if (/\p{Case_Ignorable}/u.test(ch)) ignorable += ch
    else if (/\p{Cased}/u.test(ch)) cased += ch
  }
  return casing = [ignorable, cased]
}

// Final sigma depends on surrounding cased letters, skipping case-ignorable
// characters. Split only at capital sigma, before changing the other letters.
let sigma = (text: string): Frag => {
  let [ignorable, cased] = context()
  let sql = `(with recursive "__case"(ignorable, cased) as (select ?, ?),
  "__sigma"(prefix, rest, at) as (
    select '', value, instr(value, 'Σ') from (select ${text} as value)
    union all
    select prefix || substr(rest, 1, at - 1) ||
      case when instr(cased, nullif(substr(rtrim(prefix || substr(rest, 1, at - 1), ignorable), -1), '')) > 0
        and coalesce(instr(cased, nullif(substr(ltrim(substr(rest, at + 1), ignorable), 1, 1), '')), 0) = 0
        then 'ς' else 'σ' end,
      substr(rest, at + 1), instr(substr(rest, at + 1), 'Σ')
    from "__sigma", "__case" where at > 0
  ) select prefix || rest from "__sigma" where at = 0)`
  return { sql, params: [ignorable, cased] }
}

// Lower only mappings that could contribute a character to the needle. This
// also handles expanding mappings such as İ → i plus a combining dot.
export let unicode = (text: string, needle: string): Frag => {
  let chars = new Set(needle)
  let pairs = letters().filter(([, lower]) =>
    [...lower].some((ch) => chars.has(ch))
  )
  let folded = /[σς]/u.test(needle) ? sigma(text) : { sql: text, params: [] }
  if (!pairs.length) return folded
  if (pairs.length == 1) {
    return {
      sql: `replace(${folded.sql}, ?, ?)`,
      params: [...folded.params, ...pairs[0]],
    }
  }
  return {
    sql: `(with recursive "__fold"(i, text, keys) as (
      select 0, ${folded.sql}, ?
      union all
      select i + 2, replace(text, keys ->> i, keys ->> (i + 1)), keys
      from "__fold" where i < ${pairs.length * 2}
    ) select text from "__fold" where i = ${pairs.length * 2})`,
    params: [...folded.params, JSON.stringify(pairs.flat())],
  }
}
