// A toolkit catalog read as it streams. Whole, its text and what it parses to
// overran an isolate of 128 MB beside whatever else ran there (bug 5103f569),
// and a compile reaches a few of its packages.
import type { Catalog, Toolkit } from '../platform.ts'
import { COMPILER, type Toolkits } from '../plan.ts'

let [QUOTE, COMMA, ESCAPE] = [34, 44, 92]
let OPENS = new Set([91, 123]), CLOSES = new Set([93, 125])

/** Each entry of the JSON object `bytes` holds, parsed alone as it arrives, so
 * no more than one entry's text is held at a time.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { body } = new Response('{"a": {"b": "},\\""}, "c": [1, 2]}')
 * assertEquals(await Array.fromAsync(entriesOf(body!)), [
 *   ['a', { b: '},"' }],
 *   ['c', [1, 2]],
 * ])
 * ```
 */
export let entriesOf = async function* (
  bytes: ReadableStream<Uint8Array>,
): AsyncGenerator<[string, unknown]> {
  let decoder = new TextDecoder()
  let depth = 0, opened = false, quoted = false, escaped = false, text = ''
  let parsed = () => {
    let entries = text.trim() ? Object.entries(JSON.parse(`{${text}}`)) : []
    text = ''
    return entries
  }
  for await (let chunk of bytes) {
    let from = 0
    for (let i = 0; i < chunk.length; i++) {
      let byte = chunk[i]
      if (quoted) {
        if (escaped) escaped = false
        else if (byte == ESCAPE) escaped = true
        else if (byte == QUOTE) quoted = false
        continue
      }
      if (byte == QUOTE) quoted = true
      else if (OPENS.has(byte)) {
        if (++depth > 1) continue
        opened = true
        from = i + 1
      } else if (
        CLOSES.has(byte) ? --depth == 0 : byte == COMMA && depth == 1
      ) {
        text += decoder.decode(chunk.subarray(from, i), { stream: true })
        from = i + 1
        yield* parsed()
      }
    }
    if (depth) text += decoder.decode(chunk.subarray(from), { stream: true })
  }
  if (!opened || depth) throw new SyntaxError('the JSON object is cut short')
}

/** The packages `roots` reach in `kit` through the toolkit's own
 * dependencies, or every one where no roots are given.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let kit = {
 *   '(compiler)': { version: 'sha256:e', uses: [] },
 *   '@yaks/a': { version: 'sha256:a', uses: ['@yaks/b'] },
 *   '@yaks/b': { version: 'sha256:b', uses: [] },
 *   '@yaks/c': { version: 'sha256:c', uses: [] },
 * }
 * assertEquals(reachedIn(kit, ['@yaks/a', 'three']), ['@yaks/a', '@yaks/b'])
 * assertEquals(reachedIn(kit), ['@yaks/a', '@yaks/b', '@yaks/c'])
 * ```
 */
export let reachedIn = (
  kit: Toolkits,
  roots: Iterable<string> = Object.keys(kit),
): string[] => {
  let out = new Set<string>()
  let visit = (name: string) => {
    if (name == COMPILER || out.has(name) || !Object.hasOwn(kit, name)) return
    out.add(name)
    kit[name].uses.forEach(visit)
  }
  for (let name of roots) visit(name)
  return [...out]
}

/** The packages of the catalog in `bytes` that `names` holds, and any that
 * supplies a renderer, which npm dependencies select. Null where one of its
 * packages, kept or not, is not the version `kit` has: it is another
 * kernel's. */
export let pickedFrom = async (
  bytes: ReadableStream<Uint8Array>,
  names: ReadonlySet<string>,
  kit: Toolkits,
): Promise<Catalog | null> => {
  let out: Catalog = {}
  for await (let [name, value] of entriesOf(bytes)) {
    let pkg = value as Toolkit
    if (Object.hasOwn(kit, name) && kit[name].version != pkg.version) {
      return null
    }
    if (names.has(name) || pkg.renderer) out[name] = pkg
  }
  return out
}
