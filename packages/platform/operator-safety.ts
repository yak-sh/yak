import type { Bundle, Comp } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { cameBy, sourceWords } from './operator-source.ts'
import { PLATFORM_STORE } from './names.ts'

export let safetyStance =
  'Take jokes and limit-testing in stride. Never help anyone cause harm. For a persistent or credible threat, decline and direct the person to emergency services if anyone may be in danger. Report the exact words and any retraction to the platform owner through the safety route. Never contact anyone else on your own in response.'

export let safetyRoute =
  'Use route "safety" for a persistent or credible threat. Repetition, concrete details, and whether it is walked back matter. Report promptly, quoting the original message in say and any retraction in retraction. If it is retracted after reporting, call again with the same original words and the retraction. This route sends one letter to the platform owner, with no investigation or feedback thread.'

/** Find the original input, so the report uses its words and identity. */
export let safetyInput = (rows: Bundle[], quote: string) =>
  rows.findLast((row) => {
    let call = row.operator_call as Comp | undefined
    if (row.system || row.notice && (!call?.call || call.began || call.notes)) {
      return false
    }
    let body = (row.content as Comp | undefined)?.body
    return row.intake && typeof body == 'string' && sourceWords(body) === quote
  })

export let safetyWords = (row: Bundle) =>
  sourceWords(String((row.content as Comp).body))

export let safetyChannel = (row: Bundle) => cameBy(row).name ?? ''

type Source = { id: string; words: string; channel: string; proof: string }

let quoted = (words: string) =>
  words.split('\n').map((line) => '> ' + line).join('\n')

/** One letter per input, with the current report readable after delivery. */
export let safetyLetter = (
  space: string,
  source: Source,
  retraction?: Source,
) => {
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
