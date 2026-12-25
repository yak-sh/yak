import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import {
  affordable,
  charged,
  FRAMING,
  likely,
  promptBound,
  requestBound,
  requestBytes,
  retained,
} from './afford.ts'
import { weigh } from './vocab.ts'

test('the final answered call fits the pilot headroom, including its output limit', () => {
  let remaining = 0.20 - 0.11129812
  let price = { input: 0.6, output: 3 }
  let quote = affordable(price, 100_000, remaining, 20_000)!
  assertEquals(quote.tokens, 9567)
  assert(quote.dollars <= remaining)
  assert(
    weigh(price, { input_tokens: 100_000, output_tokens: quote.tokens }) <=
      remaining,
  )
  assert(
    weigh(price, { input_tokens: 100_000, output_tokens: quote.tokens + 1 }) >
      remaining,
  )
})

test('input reserves the most expensive fresh, cached or cache-write tariff', () => {
  let price = {
    input: 1,
    output: 2,
    cached: 3,
    cache_write: 4,
    cache_write_1h: 8,
  }
  let quote = affordable(price, 1000, 0.01, 5000)!
  assertEquals(quote, { tokens: 1000, dollars: 0.01 })
  for (
    let usage of [
      { input_tokens: 1000 },
      { input_tokens: 1000, cached_tokens: 1000 },
      { input_tokens: 1000, cache_write_tokens: 1000 },
      {
        input_tokens: 1000,
        cache_write_tokens: 1000,
        cache_write_1h_tokens: 1000,
      },
    ]
  ) {
    assert(
      weigh(price, { ...usage, output_tokens: quote.tokens }) <= quote.dollars,
    )
  }
})

test('input-only and free calls need no paid output allowance', () => {
  assertEquals(affordable({ input: 1, output: 0 }, 1000, 0.001, 0), {
    tokens: 0,
    dollars: 0.001,
  })
  assertEquals(affordable({ input: 0, output: 0 }, 1000, 0), {
    tokens: 4096,
    dollars: 0,
  })
  assertEquals(affordable({ input: 1, output: 2 }, 1000, 0.001), null)
  assertEquals(affordable({ input: 1, output: 2 }, 1000, 0.2, 0), null)
  assertEquals(affordable({ input: 1, output: 2 }, 1001, 0.001, 0), null)
})

test('unknown, invalid and fractional token bounds never authorize spending', () => {
  for (let bad of [-1, NaN, Infinity]) {
    assertEquals(affordable({ input: bad, output: 1 }, 1, 1), null)
    assertEquals(affordable({ input: 1, output: bad }, 1, 1), null)
    assertEquals(affordable({ input: 1, output: 1 }, bad, 1), null)
    assertEquals(affordable({ input: 1, output: 1 }, 1, bad), null)
    assertEquals(affordable({ input: 1, output: 1 }, 1, 1, bad), null)
  }
  assertEquals(affordable({ input: 1, output: 1 }, 1.5, 1), null)
  assertEquals(affordable({ input: 1, output: 1 }, 1, 1, 1.5), null)
})

test('an exact reservation still covers its last output token when claimed', () => {
  let price = { input: 8, cache_write: 10, output: 40 }
  let hold = affordable(price, 38_662, 1, 4096)!
  assertEquals(hold, { tokens: 4096, dollars: 0.55046 })
  assertEquals(affordable(price, 38_662, hold.dollars, hold.tokens), hold)
  assertEquals(affordable(price, 38_662, hold.dollars - 1e-12)?.tokens, 4095)
})

test('rounding never admits the first unaffordable token', () => {
  for (let input of [0, 1, 1000, 128_000]) {
    for (let rate of [0.0118, 0.6, 3, 25]) {
      for (let remaining of [0.000000001, 0.000123456789, 0.08870188, 0.2]) {
        let price = { input: rate / 2, output: rate }
        let quote = affordable(price, input, remaining, 1_000_000)
        if (!quote) continue
        assert(quote.dollars <= remaining)
        assert(
          weigh(price, { input_tokens: input, output_tokens: quote.tokens }) <=
            quote.dollars,
        )
      }
    }
  }
})

test('settlement keeps unknown usage held and prices unclassified cache input conservatively', () => {
  let price = { input: 1, output: 2, cache_write: 10 }
  assertEquals(charged({ usage: { input_tokens: 100 } }, price, 0.2), {
    dollars: 0.2,
    reported: false,
  })
  assertEquals(
    charged({ usage: { input_tokens: 100, output_tokens: 1 } }, price, 0.2),
    { dollars: 0.001002, reported: false },
  )
  // A provider that says what it wrote to the cache, none included, is
  // charged fresh input at the input price.
  assertEquals(
    charged(
      { usage: { input_tokens: 100, output_tokens: 1, cache_write_tokens: 0 } },
      price,
      0.2,
    ),
    { dollars: 0.000102, reported: false },
  )
  assertEquals(
    charged(
      {
        usage: { input_tokens: 100, output_tokens: 1, cache_write_tokens: 40 },
      },
      price,
      0.2,
    ),
    { dollars: 0.000462, reported: false },
  )
  assertEquals(charged({ cost: 0.01 }, price, 0.2), {
    dollars: 0.01,
    reported: true,
  })
})

test('invalid provider token counts never refund a reservation', () => {
  for (let output_tokens of [-1, NaN, Infinity, 0.5]) {
    assertEquals(
      charged({ usage: { input_tokens: 100, output_tokens } }, {
        input: 1,
        output: 2,
      }, 0.2),
      { dollars: 0.2, reported: false },
    )
  }
})

test('a text prompt bounds its input by its own size, never past the context window', () => {
  let prompt = { items: [{ kind: 'user', text: 'é'.repeat(100) }] }
  let bytes = new TextEncoder().encode(JSON.stringify(prompt)).length
  assertEquals(promptBound(prompt, 1_048_576), 2 * bytes + FRAMING)
  assertEquals(promptBound(prompt, 500), 500)
  // GLM-5.3's window would reserve $1.4680064; this prompt reserves cents.
  let quote = affordable(
    { input: 1.4, output: 4.4 },
    promptBound(prompt, 1_048_576),
    0.20,
    4096,
  )!
  assertEquals(quote.tokens, 4096)
  assert(quote.dollars < 0.03)
})

test('media, or history the provider holds, is bounded by the context window', () => {
  for (
    let items of [
      [{
        kind: 'image',
        bytes: new Uint8Array(4),
        mediaType: 'image/png',
        label: 'a',
      }],
      [{ kind: 'image', bytes: [1, 2], mediaType: 'image/png', label: 'a' }],
    ]
  ) assertEquals(requestBound({ items, tools: [] }, 9000), 9000)
  assertEquals(
    promptBound({
      messages: [{ content: [{ type: 'image_url', image_url: { url: 'x' } }] }],
    }, 9000),
    9000,
  )
  assertEquals(requestBound({ items: [], tools: [], anchor: 'r1' }, 9000), 9000)
  assertEquals(
    requestBound({ items: [], tools: [] }, 9000),
    2 * '[null,[],null,null][]'.length + FRAMING,
  )
})

test('a tool is declared as text, whatever its arguments are named', () => {
  let tools = [{
    name: 'library_read',
    description: 'Read a document',
    parameters: { properties: { document: { type: 'string' } } },
  }]
  assertEquals(
    requestBound({ items: [], tools }, 1_000_000),
    2 * ('[null,[],null,null]' + JSON.stringify(tools)).length + FRAMING,
  )
})

test('a request is held at the hour cache write tariff only when it asks to keep its prefix an hour', () => {
  let price = {
    input: 2,
    output: 0,
    cached: 0.1,
    cache_write: 2.5,
    cache_write_1h: 4,
  }
  let held = (seconds?: number) =>
    affordable(retained(price, seconds), 1_000_000, 100, 0)!.dollars
  assertEquals([held(), held(300), held(3599), held(3600), held(7200)], [
    2.5,
    2.5,
    2.5,
    4,
    4,
  ])
  // A charge of unclassified input weighs it at the same tariff.
  assertEquals(
    charged(
      { usage: { input_tokens: 1_000_000, output_tokens: 0 } },
      retained(price),
      9,
    ).dollars,
    2.5,
  )
})

test('a request that may search reserves each search beside its tokens', () => {
  let price = { input: 1, output: 2, web_search: 0.01 }
  let quote = affordable(price, 1000, 0.05, 10_000, 3)!
  assertEquals(quote.tokens, 9500)
  assert(
    weigh(price, {
      input_tokens: 1000,
      output_tokens: quote.tokens,
      web_searches: 3,
    }) <= quote.dollars,
  )
  assertEquals(affordable(price, 1000, 0.02, 10_000, 3), null)
})

test("a request's likely cost counts its text, never its media's bytes", () => {
  let price = { input: 1, output: 10 }
  let items = [{ kind: 'user', text: 'x'.repeat(3990) }]
  let image = {
    kind: 'image',
    bytes: new Uint8Array(64 * 1024 * 1024),
    mediaType: 'image/png',
    label: 'a',
  }
  let text = likely({ items, tools: [] }, price, 5)
  let shown = likely({ items: [...items, image], tools: [] }, price, 5)
  assert(shown - text < 0.00002, `${shown} against ${text}`)
})

test('a request is measured in the UTF-8 bytes of its JSON, its media left out', () => {
  let bytes = (value: unknown) =>
    new TextEncoder().encode(JSON.stringify(value)).length
  for (
    let text of ['plain', 'é ñ', '日本語', '🐃 yak', '\ud800 alone', '"\n\\']
  ) {
    let req = { instructions: text, items: [{ text }], tools: [] }
    assertEquals(requestBytes(req), bytes([text, [{ text }], null, null]) + 2)
  }
  let image = { kind: 'image', bytes: new Uint8Array(5000) }
  assertEquals(
    requestBytes({ instructions: '', items: [image], tools: [] }),
    bytes(['', [{ kind: 'image' }], null, null]) + 2,
  )
})

test('a measurement handed in gives the same bound and estimate', () => {
  let req = { instructions: 'x'.repeat(4000), items: [], tools: [] }
  let price = { input: 1, output: 10 }
  let bytes = requestBytes(req)
  assertEquals(requestBound(req, 1e6, bytes), requestBound(req, 1e6))
  assertEquals(likely(req, price, 5, 7, bytes), likely(req, price, 5, 7))
})
