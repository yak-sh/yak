// What the server does about a letter: the `@yaks/mail/effects` entry point —
// the code behind `mail_post` (./vocab.json), which hands an outbound letter to
// a sender and writes `delivered` or `bounced` back onto it, and behind
// `mail_task` and `mail_answered` (./work.ts), which file a letter that reached
// a project as a task and complete it once it is answered, and behind
// `mail_copy` (./copy.ts), which copies a reply to the owner the letter it
// answers was Bcc'd to.
//
// The sender is why this entry point takes OPTIONS. Handing a letter over
// needs a transport — an account, a token, an endpoint — and none of that is a
// fact about the graph, so the config names it beside the plugin (./options.ts)
// and the factory builds it here.
//
// A missing sender leaves a visible waiting reason without marking the letter
// tried. A pool keeps that run pending until the sender is configured; an
// inline caller receives the configuration error instead.
// Read transport options on every attempt: secrets can arrive after startup.

import type { Handler, Handlers } from '@yaks/effects'
import type { Bundle } from '@yaks/graph'
import { whole } from '@yaks/query'
import { after } from '@yaks/fp'
import { waitForSender } from './delivery.ts'
import type { Host } from '@yaks/host'
import type { Built } from '@yaks/host/senders'
import type { Options } from './options.ts'
import type { Post, Sender } from './send.ts'
import { cutOff, letterOf, lost, owed, sending } from './send.ts'
import { stash } from './stash.ts'
import { post } from './transport.ts'
export { post } from './transport.ts'
import { work } from './work.ts'
import { carries, filesFrom } from './files.ts'
import { copying } from './copy.ts'

/** Keep the request owed while its sender is unavailable. */
export let waiting = (reason: string): Handler => (event, tx, write, attempt) =>
  after(letterOf(tx, event.entity), async (letter) => {
    // A letter cut off keeps its run too: its sender, once it can send,
    // says whether it may be repeated.
    if (cutOff(letter, event.run)) {
      if (attempt?.defer) return await attempt.defer(60_000, reason)
      throw new Error(reason)
    }
    if (!owed(letter)) return
    return await waitForSender(write, letter!, reason, attempt)
  })

/** The outbound half: `mail_post`, wherever a sender was named. Where the
 * sender cannot be built, nothing is sent and the letters wait in the graph
 * rather than the server refusing to start. */
export let effects = (
  host?:
    | Pick<Host, 'senders'>
      & Partial<Pick<Host, 'vocab' | 'report' | 'artifacts' | 'graph'>>
    | null,
  options: Options = {},
): Handlers => {
  let kept: Sender | undefined
  let files = host?.artifacts && carries(host.vocab)
    ? { files: filesFrom(host.artifacts) }
    : {}
  // Each part a letter's body shows, read as the person the letter is sent to:
  // a recipient who is no person of this store (an outside address) is sent
  // none, and nothing is ever read with nobody to read as.
  let graph = host?.graph
  let parts: Post['parts'] = graph && (async (tx, body, to) => {
    if (!body.includes('```show')) return undefined
    let [row] = await tx.get([to])
    if (!row?.person) return undefined
    let { partsDrawn } = await import('./parts.ts')
    let at = options.mentions
    // This store is the only one a letter's effect holds, so a part that
    // names an app (`<app>: <query>`) lists this store's rows, read as the
    // recipient like any other part.
    return await partsDrawn(
      graph,
      body,
      { person: to },
      at ? (eid) => at.replaceAll('{id}', encodeURIComponent(eid)) : undefined,
      async (person, _app, query) => {
        let rows = await graph.read(whole(query), { person })
        return { rows: Array.isArray(rows) ? rows as Bundle[] : [] }
      },
    )
  })
  let transport = (): Built => {
    let said = options.sender
    if (!said) return { waiting: 'waiting for a configured sender' }
    // The built-in stash keeps its receipts across attempts. A host's
    // sender takes precedence and owns its own lifetime.
    if (said.via == 'stash' && !Object.hasOwn(host?.senders ?? {}, said.via)) {
      return { sender: kept ??= stash() }
    }
    return post(said, host)
  }
  let mail_post: Handlers[string] = (event, tx, write, attempt) => {
    let { sender, waiting: reason } = transport()
    let run = sender
      ? sending({
        sender,
        ...(options.local && options.domain ? { local: options.domain } : {}),
        ...(options.mentions ? { mentions: options.mentions } : {}),
        ...(options.bcc?.length ? { bcc: options.bcc } : {}),
        ...(options.internal?.length ? { internal: options.internal } : {}),
        ...(host?.report ? { report: host.report } : {}),
        ...files,
        ...(parts ? { parts } : {}),
      })
      : waiting(reason!)
    return run(event, tx, write, attempt)
  }
  mail_post.waiting = () => transport().waiting
  mail_post.abandoned = lost()
  return { ...work(host?.vocab), ...copying(options), mail_post }
}
