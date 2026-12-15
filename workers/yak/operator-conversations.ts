// What an outside agent says to a space's Operator for a person: a
// conversation of @yaks/harness's (`conversation_start`, `conversation_send`)
// run in the space's Operator store, the person's and in their name, its
// words recorded as the agent's own (M-31958), in the project the space is, with the Operator's beginning and model choice (operator.ts `chats`).
// operator_chat is one of them begun or carried on, waited on for a while,
// and its answer read.
import { line } from '@yaks/query'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { Clock } from '@yaks/fp'
import { conversations } from '@yaks/harness/conversations'
import {
  entryStatus,
  replyOf,
  taskSession,
  transcriptBack,
} from '@yaks/session'
import { changes, type Heard } from '@yaks/session/wait'
import type { Space } from '@yaks/platform/directory-types'
import { attachedOf, type File } from '@yaks/platform/operator-files'
import { attachmentRows } from '@yaks/blob/attachment'
import { attachmentKey } from '@yaks/platform/attachment-key'
import { type Args } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { Operator } from './operator.ts'

/** Who the Operator's replies name: yaks.app, where it failed, and itself. */
export let NAMING = { host: 'yaks.app', name: 'the Operator' }

type Chatting = Pick<Operator, 'store' | 'chats' | 'choose'>
type Asker = Parameters<Operator['chats']>[0]

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// The conversation tools that talk, and so make the Operator.
let TALKS = new Set(['conversation_start', 'conversation_send'])

/** A conversation tool that talks, run as `held` in `space`'s Operator store, answering
 * its value. Files the chat page `kept` for these words go with them: each
 * kept as the store's artifact and attached beside the input. */
export let converse = async (
  operator: Pick<Operator, 'store' | 'chats'>,
  held: Asker,
  space: Space,
  tool: string,
  args: Args,
  kept: File[] = [],
): Promise<Record<string, unknown>> => {
  if (!TALKS.has(tool)) {
    throw refuse('arguments', `There is no conversation tool ${tool}.`)
  }
  let sent = kept.map(attachedOf)
  if (sent.length) {
    await operator.store.g.apply(
      attachmentRows('', sent).filter((b) => b.artifact),
      { trusted: true },
    )
  }
  let attachments = [
    ...Array.isArray(args.attachments) ? args.attachments : [],
    ...sent.map((f) => f.address),
  ]
  let run = conversations(await operator.chats(held, space, kept))[tool]!
  let [said] = await run({
    entity: { eid: crypto.randomUUID() },
    call: {
      to: tool,
      args: {
        ...args,
        ...attachments.length ? { attachments } : {},
        project: space.eid,
      },
    },
    $actor: { by: held.actor ?? held.person },
  }, operator.store.g) as Bundle[]
  return JSON.parse(String(comp(said, 'content')?.body))
}

/** The files the chat page kept for a conversation's words, as its door
 * names them (operator-page.ts): each a digest the space's bucket keeps,
 * with its name, type and size. */
export let keptFrom = (space: Space, value: unknown): File[] =>
  (Array.isArray(value) ? value : []).flatMap((v) => {
    let f = (v ?? {}) as Record<string, unknown>
    let sha = String(f.key ?? '').split('/').at(-1) ?? ''
    if (!/^[a-f0-9]{64}$/.test(sha)) return []
    return [{
      name: String(f.name ?? sha),
      mime: String(f.mime ?? 'application/octet-stream'),
      key: attachmentKey(space, sha),
      ...typeof f.size == 'number' ? { size: f.size } : {},
    }]
  })

let ENDED = new Set(['settled', 'failed', 'stopped'])

/** Whether the conversation `session` has ended its turn, read off the
 * entries a status looks at (@yaks/session `entryStatus`), never their
 * bodies: a wait asks after every write the store makes. */
export let ended = async (g: Graph, session: string) =>
  ENDED.has(await entryStatus(g, session))

/** Until the conversation `session` ends, or `timeout` passes, read again
 * as the store writes while its own alarm works it: as each commit lands,
 * where the store's process tells of them (`heard`). */
export let settled = async (
  g: Graph,
  session: string,
  o: { timeout?: number; clock?: Clock; heard?: Heard } = {},
) => {
  for await (
    let done of changes(g, {
      timeout: o.timeout ?? 25_000,
      clock: o.clock,
      heard: o.heard,
    })
  ) if (done || await ended(g, session)) return
}

/** operator_chat: the person's words begin a conversation, or carry on the
 * task one began, and are waited on (`settle`), answering the reply, or
 * that the task works on for operator_read to read. */
export let chat = async (
  operator: Chatting,
  held: Asker,
  space: Space,
  args: Args,
  settle: (session: string) => Promise<void>,
) => {
  let { g } = operator.store
  let say = typeof args.say == 'string' ? args.say : ''
  if (!say.trim()) throw refuse('arguments', 'say what you want done')
  let task = typeof args.task == 'string' ? args.task : ''
  let carried = task ? await taskSession(g, task) : undefined
  if (task && !carried) throw refuse('missing', `no operator task ${task}`)
  // A provider or an effort named alone is the model it would choose.
  let model = args.model ??
    (args.provider != null || args.effort != null
      ? (await operator.choose(
        held,
        space,
        undefined,
        args.provider as string | undefined,
      )).model
      : undefined)
  let given = {
    provider: args.provider,
    model,
    effort: args.effort,
    attachments: args.attachments,
  }
  let said = carried
    ? await converse(operator, held, space, 'conversation_send', {
      ...given,
      session: carried,
      text: say,
    })
    : await converse(operator, held, space, 'conversation_start', {
      ...given,
      prompt: say,
    })
  let session = String(said.session)
  await settle(session)
  // The turn these words began, read back from the newest line to them: a
  // task's conversation can hold more than its store's object can.
  let { entries } = await transcriptBack(
    g,
    session,
    (read) => read.some((b) => b.entity.eid == said.input),
  )
  let mine = entries.slice(
    entries.findIndex((b) => b.entity.eid == said.input),
  )
  let status = await entryStatus(g, session)
  let [link] = task ? [] : await g.read(line`.contains .edge.to=${session}`)
  task ||= String(comp(link, 'edge')?.from ?? '')
  // Report the model that answered, falling back to the selection while a
  // turn is still waiting for its first model step.
  let [input] = await g.get([String(said.input)], ['using'])
  let answered = mine.findLast((b) =>
    b.ask && comp(b, 'attempt')?.state == 'completed'
  )
  let ask = comp(answered, 'ask')
  let chosen = String(
    ask?.served ?? ask?.to ?? comp(input, 'using')?.model ?? '',
  )
  let [named] = chosen ? await g.get([chosen], ['model']) : []
  return {
    task,
    session,
    text: ENDED.has(status)
      ? replyOf(mine, NAMING).text
      : `The Operator is still working. Use operator_read with space ${space.slug} and task ${task} to read its progress and answer.`,
    status,
    cost: mine.reduce(
      (sum, b) => sum + Number(comp(b, 'cost')?.dollars ?? 0),
      0,
    ),
    model: String(comp(named, 'model')?.name ?? chosen),
  }
}
