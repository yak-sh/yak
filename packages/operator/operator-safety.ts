import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import type { ToolContext } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import type { Space } from '@yaks/platform/directory-types'
import { KERNEL, type Meta } from '@yaks/platform/meta'
import type { Store } from './operator-root.ts'
import { ASKED, askedOf } from './operator-arrival.ts'
import { cameBy, sourceWords } from './operator-source.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'

export let safetyStance =
  'Take jokes and limit-testing in stride. Never help anyone cause harm. For a persistent or credible threat, decline and direct the person to emergency services if anyone may be in danger. Report the exact words and any retraction to the platform owner through the safety route. Never contact anyone else on your own in response.'

export let safetyRoute =
  'Use route "safety" for a persistent or credible threat. Repetition, concrete details, and whether it is walked back matter. Report promptly, quoting the original message in say and any retraction in retraction. If it is retracted after reporting, call again with the same original words and the retraction. This route sends one letter to the platform owner, with no investigation or feedback thread.'

/** Find the original input, so the report uses its words and identity. */
export let safetyInput = (rows: Bundle[], quote: string): Bundle | undefined =>
  rows.findLast((row) => {
    let call = row.operator_call as Comp | undefined
    if (row.system || row.notice && (!call?.call || call.began || call.notes)) {
      return false
    }
    let body = (row.content as Comp | undefined)?.body
    return row.intake && typeof body == 'string' && sourceWords(body) === quote
  })

export let safetyWords = (row: Bundle): string =>
  sourceWords(String((row.content as Comp).body))

export let safetyChannel = (row: Bundle): string => cameBy(row).name ?? ''

type Source = { id: string; words: string; channel: string; proof: string }

let quoted = (words: string) =>
  words.split('\n').map((said) => '> ' + said).join('\n')

/** One letter per input, with the current report readable after delivery. */
export let safetyLetter = (
  space: string,
  source: Source,
  retraction?: Source,
): { eid: string; subject: string; body: string } => {
  let eid = derivedEid(`operator-safety|${source.id}`)
  return {
    eid,
    subject: `Operator safety report · ${space}`,
    body: [
      `Space ${space} · ${source.channel} · ${source.proof}`,
      quoted(source.words),
      retraction
        ? `Retraction · ${retraction.channel} · ${retraction.proof}\n\n` +
          quoted(retraction.words)
        : 'No retraction on record when reported.',
      `Current report: \`yak admin query ${PLATFORM_STORE} '.entity.eid=${eid}&?doc' --as admin@bot.yak.sh\``,
    ].join('\n\n'),
  }
}

/** How words came: the channel, and what proves who sent them. */
export type Came = { channel: string } & Record<string, unknown>

/** What a host lends the safety report: how it names a channel and what
 * proves a writer there (`came`), and the report as a letter to its owner,
 * the owner's address first (`letter`). */
export type SafetyHost = {
  came: (came: Came) => { channel: string; proof: string }
  letter: (
    words: { eid: string; subject: string; body: string },
  ) => Bundle[]
}

let safetySource = async (
  store: Pick<Store, 'g'>,
  came: SafetyHost['came'],
  context: ToolContext,
  quote: string,
) => {
  if (!quote.trim()) {
    throw refuse('arguments', 'Quote the exact words from the conversation.')
  }
  let entry = safetyInput(await context.entries(), quote)
  if (!entry) {
    let rows = await store.g.read(
      line`.entry.session=${context.session}&.intake&!system&.content.body=${quote}&.order=entry.seq&*`,
    )
    entry = safetyInput(rows, quote)
  }
  if (!entry) {
    throw refuse('arguments', 'Quote the exact words from the conversation.')
  }
  let item = (entry.intake as Comp | undefined)?.item
  let [row] = typeof item == 'string' ? await store.g.get([item], ASKED) : []
  let request = askedOf(row) as Came | undefined
  let channel = safetyChannel(entry)
  return {
    id: entry.entity.eid,
    words: safetyWords(entry),
    ...came(request ?? { channel }),
  }
}

/** The safety route owes a single letter directly to the platform owner.
 * A later retraction updates the stored letter without creating another send. */
export let reportSafety = (
  store: Pick<Store, 'g'>,
  platform: Pick<Meta, 'apply'>,
  space: Pick<Space, 'slug'>,
  host: SafetyHost,
) =>
async (
  args: Record<string, unknown>,
  context?: ToolContext,
): Promise<string> => {
  if (!context) {
    throw refuse(
      'arguments',
      'Report from the conversation that heard the threat.',
    )
  }
  let source = await safetySource(
    store,
    host.came,
    context,
    String(args.say ?? ''),
  )
  let retraction = args.retraction
    ? await safetySource(store, host.came, context, String(args.retraction))
    : undefined
  let letter = safetyLetter(space.slug, source, retraction)
  let [address, outgoing] = host.letter(letter)
  try {
    await platform.apply([address, {
      ...outgoing,
      $was: { mail: { from: token(null) } },
    }], KERNEL)
  } catch (error) {
    if (
      !(error instanceof Stale) || error.eid != letter.eid ||
      error.prop != 'from'
    ) throw error
    if (retraction) {
      await platform.apply(
        [{ entity: outgoing.entity, doc: outgoing.doc }],
        KERNEL,
      )
    }
  }
  return JSON.stringify({ reported: letter.eid })
}
