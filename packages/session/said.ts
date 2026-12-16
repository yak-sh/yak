// What the machine's person said to an assistant somewhere else (ChatGPT,
// Claude.ai), kept here as their words. The assistant's host hears them on
// the calls it makes for them (@yaks/mcp `Options.personSaid`) and hands each
// message on through the machine's tunnel as the person's own act
// (@yaks/tunnel/routes `arrived`). Each outside conversation is a transcript
// of its own, holding only the person's words, so recall (@yaks/memory/earlier)
// finds them as it finds what they typed into any session here. Nothing runs
// it: it wears no persona and asks no model.

import type { Actor, Bundle, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Authenticate, Route } from '@yaks/api'

/** Where the words come in. */
export let SAID = '/session/said'

/** One message of the person's, as the assistant's host hands it on. */
export type Said = {
  /** the host's own id for the message, the same each time it is sent */
  id: string
  /** the host's own id for the conversation it was said in */
  conversation: string
  /** the assistant it was said to, as the person knows it */
  client: string
  /** their words, as they wrote them */
  words: string
}

let text = (v: unknown) => typeof v == 'string' && v.trim() ? v : undefined

/// let said = saidOf({ id: 'm1', conversation: 'c1', client: 'ChatGPT', words: 'Hi' })
/// said?.words ~> 'Hi'
/// saidOf({ id: 'm1', conversation: 'c1', client: 'ChatGPT', words: ' ' }) ~> undefined
/// saidOf([]) ~> undefined
/** A message in a request's body, or undefined for one that is not. */
export let saidOf = (body: unknown): Said | undefined => {
  let b = (body ?? {}) as Record<string, unknown>
  let [id, conversation, client, words] = [
    b.id,
    b.conversation,
    b.client,
    b.words,
  ].map(text)
  return id && conversation && client && words
    ? { id, conversation, client, words }
    : undefined
}

/** The transcript an outside conversation is kept as. */
export let saidIn = (conversation: string): Eid =>
  derivedEid(`said ${conversation}`)

/** The entry one message is kept as. */
export let saidAs = (said: Pick<Said, 'id' | 'conversation'>): Eid =>
  derivedEid(`said ${said.conversation} ${said.id}`)

/**
 * The rows a message is kept as, written by `actor`: its conversation's
 * transcript where it has none yet (`opening`), titled where the host's words
 * have titles (`titled`), and the person's words in it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { saidAs, saidIn, saidRows } from './said.ts'
 * let said = { id: 'm1', conversation: 'c1', client: 'ChatGPT', words: 'Hi' }
 * let [session, entry] = saidRows(said, { by: 'ada' }, { opening: true, titled: true })
 * equal(session.entity.eid, saidIn('c1'))
 * equal(session.doc, { title: 'Said to ChatGPT' })
 * equal(entry.entity.eid, saidAs(said))
 * equal(entry.entry, { session: saidIn('c1') })
 * equal(entry.content, { body: 'Hi' })
 * equal(entry.channel, { name: 'connector' })
 * equal(saidRows(said, { by: 'ada' }, { opening: false }).length, 1)
 * equal(saidRows(said, { by: 'ada' }, { opening: true })[0].doc, undefined)
 * ```
 */
export let saidRows = (
  said: Said,
  actor: Actor,
  { opening, titled = false }: { opening: boolean; titled?: boolean },
): Bundle[] => {
  let session = saidIn(said.conversation)
  return [
    ...opening
      ? [{
        entity: { eid: session },
        session: { id: said.conversation },
        ...titled ? { doc: { title: `Said to ${said.client}` } } : {},
        $actor: actor,
      }]
      : [],
    {
      entity: { eid: saidAs(said) },
      entry: { session },
      content: { body: said.words },
      channel: { name: 'connector' },
      $actor: actor,
    },
  ]
}

/** What the door reads off its host. */
export type Hearing = {
  graph: Pick<Graph, 'address' | 'get' | 'apply' | 'vocab'>
  config?: { person?: string }
  who?: Authenticate
}

/** The authenticated caller is the machine's configured person. */
export let machinePerson = async (
  host: Hearing,
  request: Request,
): Promise<(Actor & { by: Eid }) | undefined> => {
  if (request.headers.has('origin')) return
  let actor = await host.who?.(request)
  let person = host.config?.person
  if (!person || !actor?.by) return
  if (
    ((await host.graph.address([person])).get(person) ?? person) == actor.by
  ) {
    return { ...actor, by: actor.by }
  }
}

/**
 * `POST /session/said`: one message of the person's, kept once however often
 * it is sent. Only the person themselves is heard: a request whose writer is
 * not the machine's person is refused.
 */
export let saidRoute = (host: Hearing): Route => ({
  method: 'POST',
  path: SAID,
  handle: async (request) => {
    if (request.headers.has('origin')) {
      return new Response('', { status: 403 })
    }
    let actor = await machinePerson(host, request)
    if (!actor) {
      return Response.json(
        { error: "only the machine's person's own words are kept here" },
        { status: 403 },
      )
    }
    let said = saidOf(await request.json().catch(() => null))
    if (!said) {
      return Response.json(
        { error: 'a message is { id, conversation, client, words }' },
        { status: 400 },
      )
    }
    let entry = saidAs(said)
    let held = await host.graph.get(
      [saidIn(said.conversation), entry],
      ['session', 'entry'],
    )
    let has = (eid: Eid) => held.some((b) => b.entity.eid == eid)
    if (!has(entry)) {
      await host.graph.apply(
        saidRows(said, actor, {
          opening: !has(saidIn(said.conversation)),
          titled: !!host.graph.vocab.comp('doc'),
        }),
        { trusted: true },
      )
    }
    return Response.json({ entry })
  },
})
