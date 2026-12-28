/**
 * What a space's Operator's store does to its own rows from its object's
 * alarm: the passes that move rows an older version kept, each a bounded
 * batch a ring until its mark says done, and the review of the tasks that wait
 * on somebody. They run in the order given here, which some rely on: a pass
 * that reads the files an older row lists waits for the attachment pass.
 *
 * A pass stays until no store owes it and no store can be restored to before
 * it ran (30 days), whatever its mark says today.
 *
 * @module
 */
import type { Work } from '@yaks/durable-object/alarm'
import { prefixes } from '@yaks/id'
import type { Space } from '@yaks/platform/directory-types'
import type { Meta as Directory } from '@yaks/store/meta'
import { caught } from '@yaks/workerd/defects'
import type { Bucket } from './attachment-move.ts'
import type { Give } from './operator-given.ts'
import type { OperatorStore } from './operator-store.ts'

/** What the store's host lends its upkeep: the directory, where its files
 * are, and how a person is told. */
export type Lent = {
  at: (space: string) => Promise<Space | null | undefined>
  owner: (space: string) => Promise<string | undefined>
  personAt: (email: string) => Promise<string | null>
  directory: () => Promise<Directory>
  give: () => Promise<Give>
  objects: Bucket
  /** an attachment's bytes, by its address in the space */
  attached: (space: Space, sha: string) => Promise<Uint8Array | null>
  /** where the store's storage is now, to put it back to */
  bookmark: () => Promise<string>
}

let marked = (store: OperatorStore, mark: string) =>
  store.marks?.get(mark) == 'done'

/** The works, by name, in the order the alarm runs them. */
export let upkeep = (
  store: OperatorStore,
  lent: Lent,
): Record<string, Work> => {
  let waiting = () => Date.now() + (store.waiting?.() ?? 0)
  // One batch a ring, and the next as soon as the store's windows allow.
  let pass = (batch: () => Promise<boolean>) => async () =>
    await batch() ? waiting() : null
  // A pass over rows whose files the attachment pass reads first.
  let filed = (mark: string, batch: () => Promise<boolean>) => async () => {
    if (marked(store, mark)) return null
    let { ATTACHMENTS } = await import('./attachment-move.ts')
    if (!marked(store, ATTACHMENTS)) return waiting()
    return await pass(batch)()
  }
  return {
    attachments: pass(async () => {
      let { attachmentBackfill } = await import('./attachment-move.ts')
      return attachmentBackfill(store, lent)
    }),
    oracles: pass(async () =>
      (await import('./oracle-move.ts')).oracleBackfill(store)
    ),
    // The projects the oracle pass hid before it knew a project from an
    // oracle.
    projects: pass(async () =>
      (await import('./oracle-move.ts')).projectRepair(store)
    ),
    owners: pass(async () =>
      (await import('./operator-owner-move.ts')).ownerBackfill(store)
    ),
    items: pass(async () =>
      (await import('./operator-item-move.ts'))
        .itemBackfill(store, lent.personAt)
    ),
    tasks: async () => {
      let { reviewTasks } = await import('./operator-tasks.ts')
      return reviewTasks(store, lent.owner, await lent.give())
    },
    // Each person's share of what the Operator spent before spends named a
    // person.
    spentPeople: pass(async () => {
      let { spendBackfill } = await import('./operator-spend-move.ts')
      return spendBackfill(store, await lent.directory())
    }),
    memoryOwners: pass(async () =>
      (await import('./operator-memory.ts')).memoryOwnerBackfill(store)
    ),
    // The words outside agents said through the connector, as their own rather
    // than the person's.
    speakers: pass(async () =>
      (await import('./operator-speaker-move.ts')).speakerBackfill(store)
    ),
    scheduledInputs: pass(async () =>
      (await import('./operator-schedule-move.ts')).scheduleBackfill(store)
    ),
    // How each line's words came, in @yaks/session's `channel`.
    channels: pass(async () =>
      (await import('./channel-move.ts')).channelBackfill(store)
    ),
    // Whose each conversation's summaries are.
    summaries: pass(async () =>
      (await import('./operator-summary-move.ts')).summaryBackfill(store)
    ),
    // The daily price wake it once seeded for itself.
    priceWake: pass(async () =>
      (await import('./price-wake-move.ts')).priceWakeBackfill(store)
    ),
    // The task of each chat that closed before closing settled it.
    closedChats: pass(async () =>
      (await import('./operator-chat-move.ts')).closedBackfill(store)
    ),
    // What its sessions work with, in the words any session shares.
    sessions: async () => {
      let { sessionBackfill, SESSIONS } = await import(
        './operator-session-move.ts'
      )
      return filed(SESSIONS, () => sessionBackfill(store))()
    },
    // How its older words came, as an item says it.
    requests: async () => {
      let { requestBackfill, REQUESTS } = await import(
        './operator-request-move.ts'
      )
      return filed(REQUESTS, () => requestBackfill(store))()
    },
    // How its people's own numbers are used, and whom each text was sent for,
    // in @yaks/phone's words.
    phones: pass(async () =>
      (await import('./phone-move.ts')).phoneBackfill(store)
    ),
    // The lines kept of its voice calls, in @yaks/session's `voice_call`.
    calls: pass(async () =>
      (await import('./call-move.ts')).callBackfill(store)
    ),
    // What a conversation raised, in @yaks/session's `escalation`.
    escalations: pass(async () =>
      (await import('./operator-escalation-move.ts')).escalationBackfill(store)
    ),
    words: async () => {
      let [{ wordsBackfill }, { CHANNELED }, { spaceOf }] = await Promise.all([
        import('./operator-words.ts'),
        import('./channel-move.ts'),
        import('./operator-root.ts'),
      ])
      if (!store.marks?.get(CHANNELED)) return waiting()
      let place: Promise<Space | null | undefined> | undefined
      let space = async () => {
        let eid = await spaceOf(store)
        return eid ? await lent.at(eid) : null
      }
      return pass(() =>
        wordsBackfill(store, lent.bookmark, async (sha) => {
          let at = await (place ??= space())
          let bytes = at && await lent.attached(at, sha)
          return bytes ? new TextDecoder().decode(bytes) : undefined
        })
      )()
    },
    numbers: pass(async () =>
      (await import('./operator-number-move.ts'))
        .numberBackfill(store, store.vocab, prefixes(store.vocab))
    ),
    // Each wake set before a steered turn's wakes kept its mark, judged by the
    // turn that set it, before the store fires any.
    heardWakes: async () => {
      let [{ heardWakes }, { ESCALATING }] = await Promise.all([
        import('./operator-heard-wake-move.ts'),
        import('./operator-approval-policy.ts'),
      ])
      let judged = await heardWakes(store, Object.keys(ESCALATING))
      if (judged) {
        let { spaceOf } = await import('./operator-root.ts')
        console.info('yak operator heard wakes', {
          space: await spaceOf(store),
          ...judged,
        })
      }
      return null
    },
    // Subscriptions kept before they were live, given up their cadence and
    // read once, so each app they read tells them of its commits from then on.
    subscriptions: pass(async () =>
      (await import('./operator-schedules.ts')).uncadenced(store)
    ),
    // Each ask's instructions kept once per text.
    instructions: pass(async () =>
      (await import('./operator-told-move.ts')).toldBackfill(store)
    ),
    // Recall and decision notes kept before they were turn notes.
    notes: pass(async () =>
      (await import('./operator-notes.ts')).noteBackfill(store)
    ),
    // A call's notes kept only as an Update's words, each moved into a doc of
    // its own that the Update points to.
    made: pass(async () => {
      let [{ madeBackfill }, { rootAt }] = await Promise.all([
        import('./operator-docs.ts'),
        import('./operator-root.ts'),
      ])
      return madeBackfill(
        store,
        (space, person) => rootAt(store, space, person),
      )
    }),
  }
}

/** The passes a store runs before anyone reads it, as far as its windows
 * allow; what they or a failure leave goes on from its alarm. Whose each
 * summary is comes first: until then a member is shown nothing without an
 * owner. */
export let opening = async (store: OperatorStore): Promise<void> => {
  let all = async (request: string, batch: () => Promise<boolean>) => {
    try {
      while (!store.waiting?.() && await batch());
    } catch (e) {
      caught(e, { request })
    }
  }
  let [
    { summaryBackfill },
    { sessionBackfill },
    { requestBackfill },
    { ATTACHMENTS },
    { phoneBackfill },
    { callBackfill },
  ] = await Promise.all([
    import('./operator-summary-move.ts'),
    import('./operator-session-move.ts'),
    import('./operator-request-move.ts'),
    import('./attachment-move.ts'),
    import('./phone-move.ts'),
    import('./call-move.ts'),
  ])
  await all('operator phones', () => phoneBackfill(store))
  await all('operator calls', () => callBackfill(store))
  await all('operator summaries', () => summaryBackfill(store))
  // The attachment pass reads the files older rows list, so it goes first.
  if (!marked(store, ATTACHMENTS)) return
  await all('operator sessions', () => sessionBackfill(store))
  await all('operator requests', () => requestBackfill(store))
}
