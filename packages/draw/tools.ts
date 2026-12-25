/**
 * The tool: `image_draw`, an agent's own picture through one door
 * (./draw.ts): small unless proofing, held to its session's budget, kept as a
 * `drawing` row with its `cost`, on the box's own key or on the mock.
 *
 * @module
 */
import { mediaTypeOf, sizeOf } from '@yaks/blob'
import * as fs from '@yaks/file/io'
import { type Bundle, type Graph, mint } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import { Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import { mock } from '@yaks/mock'
import type { ArtifactStore } from '@yaks/blob'
import type { Item, Lent, Model } from '@yaks/model'
import { budget } from '@yaks/model/budget'
import { line } from '@yaks/query'
import { reveal, type Vault } from '@yaks/secrets'
import {
  BUDGET,
  GOOGLE_KEY,
  KEY,
  look,
  MODEL,
  spentBy,
  unproofed,
} from './draw.ts'
import { providers as openai } from '@yaks/openai/provider'
import { NANO_BANANA, NANO_BANANA_PIXELS } from '@yaks/vertex-ai'
import { providers as vertex } from '@yaks/vertex-ai/provider'

let money = (n: number) => '$' + n.toFixed(2)

let answer = (call: Bundle, body: string): Bundle => ({
  entity: { eid: '$said' },
  content: { body },
  output: { source: call.entity.eid },
})

let path = (value: unknown, name: string): string => {
  let p = String(value ?? '')
  if (!p.startsWith('/')) {
    throw new Refused(`${name} is an absolute path: ${p || 'none given'}`)
  }
  return p
}

let reference = async (file: string, i: number): Promise<Item> => {
  let bytes = await fs.readFile(path(file, 'a reference'))
  let mediaType = mediaTypeOf(bytes)
  if (!mediaType || !sizeOf(bytes)) {
    throw new Refused(`${file} is not a PNG, JPEG or WebP picture`)
  }
  return { kind: 'image', label: `Reference ${i + 1}`, mediaType, bytes }
}

// Readies `out` before anything is paid for: its folder made, and refused when
// a file is already there or the folder can't be made.
let ready = async (out: string): Promise<void> => {
  let held = await fs.lstat(out).catch(() => undefined)
  if (held) throw new Refused(`out already exists: ${out}`)
  try {
    await fs.mkdir(fs.dirname(out), { recursive: true })
  } catch (error) {
    throw new Refused(
      `can't make the folder of out, ${fs.dirname(out)}: ${
        error instanceof Error ? error.message : error
      }`,
    )
  }
}

// Where a drawing's picture goes: `out`, never over a picture already there.
let writing = (out: string): ArtifactStore => async (bytes, media_type) => {
  await fs.writeFile(out, bytes, { createNew: true })
  return { address: out, media_type, size: bytes.length }
}

type Drawing = { vault: Vault; observed?: Lent['observe'] }

/** The models a drawing is made on, by name: OpenAI's and Google's with the
 * box's keys, and the mock. */
export type Artists = (
  store: ArtifactStore,
  mocked: boolean,
  model: string,
) => Promise<Model>

let artists =
  ({ vault, observed: observe }: Drawing): Artists =>
  async (store, mocked, model) => {
    if (mocked) return mock({ store })
    let google = model == NANO_BANANA
    let name = google ? GOOGLE_KEY : KEY
    let key = await reveal(vault, name)
    if (!key) throw new Refused(`the box's vault has no ${name} to draw with`)
    let none = () => Promise.resolve(undefined)
    let lent = {
      fetch,
      env: () => undefined,
      key: none,
      refresh: none,
      store,
      observe,
    }
    return google
      ? vertex(lent, { key })['vertex-ai']
      : openai(lent, { key, credentialFallback: false }).openai
  }

/** Draw one picture as a call asks (`image_draw`). */
export let draw = async (
  call: Bundle,
  graph: Graph,
  artist: Artists,
): Promise<Bundle[]> => {
  let a = argsOf(call)
  let prompt = String(a.prompt ?? '').trim()
  if (!prompt) throw new Refused('say what to draw in prompt')
  let out = path(a.out, 'out')
  let size = String(a.size ?? '1024x1024')
  if (!/^\d{2,4}x\d{2,4}$/.test(size)) {
    throw new Refused(`size is WIDTHxHEIGHT: ${size}`)
  }
  let named = a.budget != null
  let dollars = named ? Number(a.budget) : BUDGET
  if (!(dollars > 0)) throw new Refused(`budget is dollars: ${a.budget}`)
  let mocked = a.mock === true
  let session = who(call)?.via
  let past = spentBy(
    session
      ? await graph.rows(
        line`.drawing .created.via=${session} .fields=cost.dollars,drawing.quality`,
      ) as Record<string, unknown>[]
      : [],
  )
  if (past.dollars >= dollars) {
    throw new Refused(
      `This session spent ${money(past.dollars)} of its ${
        money(dollars)
      } drawing budget. Draw small, with mock for free, or name a larger budget.`,
    )
  }
  let model = String(a.model ?? MODEL)
  let quality = a.quality == null ? undefined : String(a.quality)
  let proof = (a.proof === true || quality == 'max') && !mocked
  let refused = proof ? unproofed(past.proofs, named) : undefined
  if (refused) throw new Refused(refused)
  let most = model == NANO_BANANA ? NANO_BANANA_PIXELS : undefined
  let how = look(size, proof, quality, most)
  let refs = await Promise.all(
    ((a.references ?? []) as unknown[]).map((f, i) => reference(String(f), i)),
  )
  await ready(out)
  let held = budget({ dollars, spent: past.dollars, say: () => {} })
  let reply = await held(await artist(writing(out), mocked, model))({
    model,
    items: [...refs, { kind: 'user', text: prompt }],
    input: { ...how, output_format: 'png' },
    tools: [],
  })
  let cost = held.spent() - past.dollars
  return [
    answer(
      call,
      `Drew ${out} (${
        a.model == null ? '' : model + ', '
      }${how.size}, ${how.quality}${mocked ? ', mock' : ''}): ` +
        `${money(cost)}. This session has spent ${money(held.spent())} of ` +
        `its ${money(dollars)} drawing budget.`,
    ),
    {
      entity: { eid: mint() },
      drawing: {
        prompt,
        model,
        quality: how.quality,
        size: how.size,
        file: out,
        ...mocked ? { mock: true } : {},
      },
      cost: {
        dollars: cost,
        reported: reply.cost != null && (reply.costReported ?? true),
      },
    },
  ]
}

/** The tools this package runs on a host with a vault. */
export let runs = (host: Drawing): Runs => ({
  image_draw: (call, graph) => draw(call, graph, artists(host)),
})
