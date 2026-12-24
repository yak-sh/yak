// A whole turn of a conversation held on another host, answered here by an
// agent of this machine's own: the other host's newest words go in, after
// what was said before them, as a model step (@yaks/model/step `TURN`), and
// the reply comes back the same way, so the other host writes it as its own
// assistant's message. yaks.app asks
// this for its person's own Operator conversation, through their tunnel, and
// their Operator's words are then this machine's agent's: its persona, its
// project, its tools, and its provider, signed in with an account this
// machine offers its runs (@yaks/session/accounts), never the serving
// process's own login.
//
// By default each conversation there is one native session here, its eid derived from
// the conversation's, started on its first turn wearing the persona the
// config names, filed in its project and asking its provider, and beginning
// with what was said in the conversation before (@yaks/model/step
// `turnWords`): its words and replies, as the session's own inputs and
// outputs, so its agent carries on knowing them. A later turn's step says
// them again, and the session, which holds them, reads only its newest
// words. Those are written as the session's next input, named by the step's
// own id, so a step asked again writes nothing new and waits for the same
// reply. The files that came with them are kept in this machine's byte store
// and attached to that input (@yaks/blob/attachment), so its agent sees them
// beside the words (./artifact_tools.ts `sentContext`). This process
// only writes and waits: the runner answers the session wherever the effects
// role is served (./effects.ts), as it answers every native session.
//
// The words are written as whoever the host says asks (a request through the
// tunnel is the persona the tunnel's config names, through the session
// standing for the conversation, @yaks/tunnel/routes `arrived`), and the
// session wears its persona over them.

import type { Actor, Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { type Item, type Model, ModelError } from '@yaks/model'
import type { Blobs } from '@yaks/blob'
import type { Attached } from '@yaks/blob/attachment'
import { artifactStore } from '@yaks/blob/identify'
import { turnWords } from '@yaks/model/step'
import {
  answerFor,
  answerOf,
  CONTENT,
  ENTRY,
  entryStatus,
  OUTPUT,
  take,
} from '@yaks/session'
import { changes } from '@yaks/session/wait'
import { begin } from '@yaks/session/begin'
import { usingNamed } from '@yaks/session/using'

/** Use the owner's existing native Operator session, or start a session for
 * each conversation with its own persona, project and model selection. */
export type Turns = { session: string } | {
  persona: string
  project: string
  provider?: string
  model?: string
}

// A transcript still working on what it was given.
let WORKING = ['pending', 'running', 'queued']

/** The native session here that carries on the conversation `conversation`
 * held on another host. */
export let carrying = (conversation: string): Eid =>
  derivedEid(`operator turn|${conversation}`)

/** What was said in a conversation before the session `session` carries it
 * on, as that session's first lines: each of `earlier`'s words an input and
 * each reply an output, in order; its calls and results stay with the host
 * that made them. */
export let saidBefore = (session: Eid, earlier: Item[]): Bundle[] =>
  earlier.flatMap((i, at) =>
    i.kind == 'user' || i.kind == 'assistant'
      ? [{
        entity: { eid: derivedEid(`operator turn said|${session}|${at}`) },
        [ENTRY]: { session },
        [CONTENT]: { body: i.text },
        ...i.kind == 'assistant' ? { [OUTPUT]: {} } : {},
      }]
      : []
  )

/** The turns `options` says, as a model over `g` whose one step is a whole
 * turn, its words written as `actor`. A step names its conversation
 * (`Request.conversation`), and its items are what was said in it, ending
 * with the newest words (@yaks/model/step `turnWords`). A turn that ends at a spent allowance fails as `limit`, and one
 * that fails otherwise as `provider`, so the asking host may answer it
 * another way. */
export let turns = (
  g: Graph,
  actor: Actor,
  options: Turns,
  { person, blobs }: { person?: string; blobs?: Blobs } = {},
): Model => {
  let address = async (said: string, kind: string) =>
    (await g.address([said], kind)).get(said) ?? said
  return async (req) => {
    let conversation = req.conversation
    let { earlier, words } = turnWords(req.items)
    let body = words.flatMap((i) => i.kind == 'user' ? [i.text] : [])
      .join('\n\n')
    let sent = words.filter((i) => i.kind == 'image' || i.kind == 'document')
    if (!conversation || !(body.trim() || sent.length) || !actor.by) {
      throw new ModelError(
        'arguments',
        'A turn is words, by somebody, in a named conversation',
      )
    }
    if (sent.length && !blobs) {
      throw new ModelError('provider', 'This machine keeps no files')
    }
    let files = await Promise.all(sent.map((i) => kept(blobs!, i)))
    let session: Eid
    let using
    if ('session' in options) {
      if (!req.call) {
        throw new ModelError('arguments', 'A turn must name its request')
      }
      session = await address(options.session, 'session')
      await ownTurn(g, actor, session, person)
    } else {
      session = carrying(conversation)
      // A new transcript starts with the selected model and the past words.
      let [held] = await g.get([session], ['session'])
      using = held?.session
        ? undefined
        : await usingNamed(g, options.provider, options.model)
      if (using) {
        await begin(g, undefined, {
          eid: session,
          by: actor.by,
          via: actor.via,
          persona: await address(options.persona, 'persona'),
          project: await address(options.project, 'project'),
          using,
          title: (body.trim() ? body : files[0].name).split('\n', 1)[0]
            .slice(0, 160),
          lines: saidBefore(session, earlier),
        })
      }
    }
    let { input } = await take(g, {
      session,
      body,
      by: actor.by,
      files,
      ...req.call
        ? {
          id: 'session' in options
            ? JSON.stringify(['operator turn', session, conversation, req.call])
            : req.call,
        }
        : {},
      ...using ? { using } : {},
    })
    for await (let done of changes(g, { signal: req.signal })) {
      req.signal?.throwIfAborted()
      let exact = await answerFor(g, session, input)
      let status = exact ? undefined : await entryStatus(g, session)
      let ended = status && !WORKING.includes(status)
        ? await answerOf(g, session)
        : undefined
      let answer = exact ??
        (ended?.given.some((b) => b.entity.eid == input) ? ended : undefined)
      if (answer) {
        if (exact?.failed || status == 'failed' || answer.broke) {
          // The provider's own code goes back where it refused the turn, so
          // the asking host can tell a sign-in this machine lacks from a fault.
          throw new ModelError(
            answer.code ?? (answer.fault ? 'provider' : 'limit'),
            answer.fault ?? answer.text,
          )
        }
        return {
          id: input,
          model: req.model,
          items: [{ kind: 'assistant', text: answer.text }],
        }
      }
      if (ended) break
      if (done) break
    }
    throw new ModelError('unreachable', 'the turn ended before its reply')
  }
}

// A file that came with a turn's words, kept in `blobs` as the attachment
// its input names: by its own name where the host said one, else its label.
let kept = async (
  blobs: Blobs,
  item: Extract<Item, { kind: 'image' | 'document' }>,
): Promise<Attached> => {
  let { address, media_type, size } = await artifactStore(blobs)(
    item.bytes,
    item.mediaType,
  )
  let named = 'filename' in item && item.filename
  return {
    name: named || item.label.split('\n').at(-1)!,
    media_type,
    address,
    size,
  }
}

// The tunnel resolves the owner server-side and stamps its stand-in. The
// relay remains the writer of the words it submits.
let ownTurn = async (g: Graph, actor: Actor, session: Eid, person?: string) => {
  let owner = person && ((await g.address([person])).get(person) ?? person)
  let [relay] = actor.via ? await g.get([actor.via], ['session']) : []
  let source = relay?.session as Comp | undefined
  if (
    !owner || source?.door != 'tunnel' || source.person != owner ||
    source.persona != actor.by
  ) {
    throw new ModelError('arguments', 'This turn belongs to the machine owner')
  }
  let [target] = await g.get([session], ['session', 'native'])
  if (
    !target?.native || (target.session as Comp | undefined)?.operator != true
  ) {
    throw new ModelError(
      'provider',
      'The native Operator session is unavailable',
    )
  }
}
