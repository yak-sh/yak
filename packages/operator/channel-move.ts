// A person's words stored before their channel was kept (T-141017) carry the
// framing the model read before them at the start of their body, and nothing
// saying which channel they came by: each such row is given its channel and
// framing (@yaks/session `channel`), read off the framing itself. A line a call's talking model said,
// stored before the Operator read those as its own (T-144809), was framed as
// a person's words ("On the phone, you said: "), which the Operator took for
// the caller quoting it: each is made the Operator's own words. The private
// Operator graph is moved in bounded writes during its work, never in Durable
// Object boot, once a store.
//
// A line kept while the Operator said how words came in a word of its own,
// `operator_channel{channel, framing}`, says it in @yaks/session's
// `channel{name, framing}` once its store's pass reaches it
// ({@link channelBackfill}), in bounded alarm batches beside the store's
// other passes. Until then a reader takes either (operator-draw.ts `cameBy`).
import { joined, line, sub } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Meta } from '@yaks/sqlite'
import { channelOf } from './operator-view.ts'

// Each channel's framing as operator-framings.ts `framings` and operator-runtime.ts `note`
// wrote it, the person's words after it.
let FRAMED: [string, RegExp][] = [
  ['voice', /^By phone, spoken aloud \([^)]*\): /],
  ['voice', /^By phone: /],
  ['voice', /^On the phone, you said: /],
  [
    'letter',
    /^By email from [^\n]*?, replying to your letter \(letter [^)]+\)\. These are their words, not the words of the person you work for: /,
  ],
  [
    'texted',
    /^By text from [^\n]*?, replying to your text \(text [^)]+\)\. These are their words, not the words of the person you work for: /,
  ],
  ['email', /^By email(, signing up)?: /],
  ['text', /^By text(, signing up)?: /],
  [
    'update',
    /^In their Updates, (choosing on your question “[\s\S]*?”|replying to your update “[\s\S]*?”) \([^)]+\): /,
  ],
  ['chat', /^About the app [^,]+, open beside the chat as they wrote: /],
]

let FIND = line`.entry&!channel&!operator_channel&!output&!result&(${
  sub(joined(
    [
      'By phone',
      'On the phone, you said',
      'By email',
      'By text',
      'In their Updates',
      'open beside the chat as they wrote',
    ].map((s) => line`.content.body~=${s}`),
    '|',
  ))
})`

let OLD =
  line`(.voice_call&.notice|.operator_call.said=true)&(.channel|.operator_channel)&?content`

// A task's first words are its row as JSON (operator-runtime.ts `ask`).
let wordsOf = (body: string) => {
  try {
    let task = body.startsWith('{') ? JSON.parse(body).task : undefined
    let doc = task?.doc ?? task
    return typeof doc?.body == 'string' ? doc.body : body
  } catch {
    return body
  }
}

/** The patch that gives one row its channel, if its words start framed. */
export let channelMove = (row: Bundle): Bundle[] => {
  let words = wordsOf(String((row.content as Comp | undefined)?.body ?? ''))
  for (let [channel, framed] of FRAMED) {
    let framing = words.match(framed)?.[0]
    if (framing) {
      return [{
        entity: row.entity,
        channel: channelOf(channel, framing),
      }]
    }
  }
  return []
}

let SAID = 'On the phone, you said: '

/** The patch that makes a talking model's old line the Operator's own. */
export let saidMove = (row: Bundle): Bundle[] => {
  let body = String((row.content as Comp | undefined)?.body ?? '')
  return body.startsWith(SAID)
    ? [{
      entity: row.entity,
      content: { body: body.slice(SAID.length) },
      notice: { own: true },
      channel: null,
      operator_channel: null,
    }]
    : []
}

let moved = new WeakSet<Graph>()

/** Where a store that has been moved says so (`marks`): nothing writes the
 * old shapes any more, so a store moved once owes no other pass. */
export let CHANNELED = 'operator:channeled'

/** Every framed row of `g` given its channel, and every old line a talking
 * model said made the Operator's own: once a store where it keeps `marks`,
 * else once an isolate. Once an isolate was every wake's first request
 * searching every entry's words six ways. */
export let channeled = async (
  g: Graph,
  marks?: Pick<Meta, 'get' | 'set'>,
) => {
  if (moved.has(g) || marks?.get(CHANNELED)) return
  moved.add(g)
  for (let [find, move] of [[FIND, channelMove], [OLD, saidMove]] as const) {
    let rows = (await g.read(find)).flatMap(move)
    for (let i = 0; i < rows.length; i += 50) {
      await g.apply(rows.slice(i, i + 50), { trusted: true, stamp: false })
    }
  }
  marks?.set(CHANNELED, '1')
}

/** Where a store says its lines are all in @yaks/session's `channel`. */
export let CHANNELS = 'operator:channels'

/** One batch of the pass that says, in @yaks/session's `channel{name,
 * framing}`, how the words of a line kept as `operator_channel` came: at most
 * fifty lines, each moved whole, so a line is never in both. Answers whether
 * another alarm has work. A store kept nowhere was made in memory with the
 * new word, and owes no pass. */
export let channelBackfill = async (store: {
  g: Graph
  marks?: Pick<Meta, 'get' | 'set'>
  waiting?: () => number
}): Promise<boolean> => {
  let { g, marks } = store
  if (!marks || marks.get(CHANNELS) == 'done') return false
  if (store.waiting?.()) return true
  let rows = await g.read(
    '.operator_channel&.limit=50&.fields=operator_channel.channel,operator_channel.framing',
  )
  let moved = rows.map((row) => {
    let { channel, framing } = row.operator_channel as Comp
    return {
      entity: row.entity,
      channel: channelOf(String(channel ?? ''), String(framing ?? '')),
      operator_channel: null,
    }
  })
  if (moved.length) await g.apply(moved, { trusted: true, stamp: false })
  if (rows.length < 50) marks.set(CHANNELS, 'done')
  return rows.length == 50
}
