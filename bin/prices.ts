// The list prices and labels a graph gives a model the first time it meets one
// (packages/model/prices.json, read by @yaks/model `listPrice` and
// `listLabel`), from
// OpenRouter's public listing of Anthropic's, OpenAI's and xAI's models, under
// the names Claude Code, Codex and Grok write in their transcripts:
// Anthropic's with dashes for dots (`claude-opus-4-6`), the others as listed
// (`gpt-5.1-codex`, `grok-4.7`).
// Where OpenRouter lists no hour-long cache write for a Claude model,
// Anthropic's pricing page sets it at twice the input price
// (https://platform.claude.com/docs/en/about-claude/pricing).
// A run merges the listing over the table, so a model or a rate OpenRouter has
// stopped listing keeps the last one it had.
//
//   deno run --allow-net=openrouter.ai --allow-read=packages/model --allow-write=packages/model bin/prices.ts

import { listing } from '@yaks/openrouter'
import type { Listed, Price } from '@yaks/model'

let VENDOR = /^(anthropic|openai|x-ai)\/([^:]+)$/

// The long-context rates OpenRouter does not list: Anthropic bills a Haiku 5.5
// prompt over 100,000 tokens, cache reads and writes included, whole at these
// (https://platform.claude.com/docs/en/about-claude/pricing).
let LONG: Record<string, Price['long']> = {
  'claude-haiku-5-5': {
    above: 100_000,
    input: 0.5,
    output: 2.5,
    cached: 0.05,
    cache_write: 0.625,
    cache_write_1h: 1,
  },
}

// A listing's Anthropic, OpenAI and xAI models, each by its transcripts' name.
let named = (listed: Listed[]): [string, string, Listed][] =>
  listed.flatMap((l): [string, string, Listed][] => {
    let [, vendor, name] = l.name.match(VENDOR) ?? []
    if (!vendor) return []
    return [[
      vendor,
      vendor == 'anthropic' ? name.replaceAll('.', '-') : name,
      l,
    ]]
  }).sort(([, a], [, b]) => a < b ? -1 : 1)

/** A listing's Anthropic, OpenAI and xAI models' prices, by their transcripts'
 * names. */
export let prices = (listed: Listed[]): Record<string, Price> =>
  Object.fromEntries(
    named(listed).flatMap(([vendor, name, l]): [string, Price][] =>
      !l.price ? [] : vendor == 'anthropic'
        ? [[name, {
          cache_write_1h: l.price.input * 2,
          ...l.price,
          ...LONG[name] ? { long: LONG[name] } : {},
        }]]
        : [[name, l.price]]
    ),
  )

/** What a person sees each of a listing's Anthropic, OpenAI and xAI models
 * called, by their transcripts' names: OpenRouter's name for it without its
 * vendor, and Claude's models without "Claude" ("Sonnet 5.5"). */
export let labels = (listed: Listed[]): Record<string, string> =>
  Object.fromEntries(
    named(listed).flatMap(([, name, l]): [string, string][] =>
      l.label
        ? [[name, l.label.replace(/^[^:]*:\s*/, '').replace(/^Claude /, '')]]
        : []
    ),
  )

type Table = {
  source: string
  day: string
  prices: Record<string, Price>
  labels: Record<string, string>
}

let sorted = <T>(list: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(list).sort(([a], [b]) => a < b ? -1 : 1))

/** `held` with a day's listing merged over it: a rate or label the listing
 * names replaces the one held, and the rest stay. */
export let merge = (held: Table, listed: Listed[], day: string): Table => ({
  source: held.source,
  day,
  prices: sorted({
    ...held.prices,
    ...Object.fromEntries(
      Object.entries(prices(listed)).map((
        [name, price],
      ) => [name, { ...held.prices[name], ...price }]),
    ),
  }),
  labels: sorted({ ...held.labels, ...labels(listed) }),
})

if (import.meta.main) {
  let out = new URL('../packages/model/prices.json', import.meta.url)
  let held: Table = JSON.parse(await Deno.readTextFile(out))
  let day = new Date().toISOString().slice(0, 10)
  let table = merge(held, await listing(), day)
  await Deno.writeTextFile(out, JSON.stringify(table, null, 2) + '\n')
  console.log(`${Object.keys(table.prices).length} prices → ${out.pathname}`)
}
