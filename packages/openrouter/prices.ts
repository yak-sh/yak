import type { Listed, Price } from '@yaks/model'

let VENDOR = /^(anthropic|openai|x-ai)\/([^:]+)$/

// A listing's Anthropic, OpenAI and xAI models, each by its transcripts' name.
export let named = (listed: Listed[]): [string, string, Listed][] =>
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
        }]]
        : [[name, l.price]]
    ),
  )
