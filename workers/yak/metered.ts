// The doors a space's letters and an app's own model API go through, counted
// against its allowances (@yaks/billing/meter) where they happen.
import { type Host, mailNaming } from '@yaks/platform/host'
import { type Sender, Undeliverable, Unsent } from '@yaks/mail'
import { line } from '@yaks/query'
import { ModelError, type Native } from '@yaks/model'
import type { Namespace } from '@yaks/durable-object/door'
import { type Directory, directoryOf, stamp } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { heldBy, mailedTo } from '@yaks/mail/mailboxes'
import type { Handing } from '@yaks/store/app-letters-handed'
import type { Handing as Spaces } from '@yaks/store/space-letters-handed'
import { mailTags } from '@yaks/mail/sending'
import { customFrom, outgoing } from './mail-host.ts'
import { defect } from '@yaks/workerd/defects'
import { ledger } from './model-spend.ts'
import { tabbed } from '@yaks/billing/model-spend'
import { charging as charge, metered as meter } from '@yaks/billing/metered'

export let charging = (
  bind: Partial<Env> & { STORE: Namespace },
  space: Space,
  sender: Sender,
): Sender =>
  charge(bind, (batch) => stamp(bind, batch), space, sender, async () => {
    let { spaceMail } = await import('./mail-domains.ts')
    return spaceMail(bind).used(space)
  })

/**
 * A letter counted against the space whose mailbox an app store sends from
 * ({@link charging}).
 *
 * A store with no namespace bound and one that cannot name its own mailbox
 * both send uncounted — the stand-in in a test, an object that has not learned
 * its address yet — the way an unset analytics token meters nothing.
 */
export let metering = (
  bind: Partial<Env> & { STORE?: Namespace },
  from: () => string | null,
  sender: Sender,
  app?: () => { app: string | null; space: string | null },
): Sender => ({
  send: async (m) => {
    let ns = bind.STORE
    if (m.connection && ns) {
      let at = app?.()
      let { mailboxFor, mailboxSender } = await import('./mail-arrivals.ts')
      let box = at?.space && await mailboxFor({ ...bind, STORE: ns }, at.space)
      if (!box || box.app != at?.app) {
        throw new Undeliverable(
          'This app no longer uses the space’s Gmail mailbox.',
        )
      }
      let space = await directoryOf(ns).at(box.space)
      if (!space || space.trashed) {
        throw new Undeliverable('This space no longer has a mailbox.')
      }
      let env = { ...bind, STORE: ns }
      // Queued app letters may still carry an older sender address.
      return await charging(env, space, mailboxSender(env, box)).send({
        ...m,
        from: box.address,
      })
    }
    let dir = ns && directoryOf(ns)
    let box = dir ? await mailedTo(from() ?? '', dir, mailNaming(bind)) : null
    let own = app?.().app
    if (
      dir && own && customFrom(bind, m.from) &&
      !await heldBy(m.from, own, dir, mailNaming(bind))
    ) {
      throw new Undeliverable(`${m.from} is not this app's address`)
    }
    if (!ns || !box) return await sender.send(m)
    return await charging({ ...bind, STORE: ns }, box.space, sender).send(m)
  },
})

/**
 * The sender a space's Operator store lends @yaks/mail as `operator`
 * (operator-store.ts): a letter leaves from its space's own address, counted
 * against that space ({@link charging}), and its provider's notices about it
 * come back to that space's Operator (@yaks/mail/noticed). A letter from any
 * other address is not the Operator's to send, and bounces. A letter
 * yaks.app owes the person (`owed`, the letter's `operator_letter.platform`:
 * an invitation, a contact code) is sent in the Operator's name and never
 * counted, as the platform's own letters never are.
 */
export let operatorPost = (
  env: Partial<Env> & { STORE: Namespace },
  owed: (letter: string) => Promise<boolean> = () => Promise.resolve(false),
  spaceOf?: () => string | undefined | Promise<string | undefined>,
): Sender => ({
  send: async (m) => {
    if (m.connection) {
      let spaceId = await spaceOf?.()
      if (!spaceId) {
        throw new Undeliverable('This Operator has no Gmail mailbox.')
      }
      let { mailboxFor, mailboxSender } = await import('./mail-arrivals.ts')
      let box = await mailboxFor(env, spaceId)
      let space = box && await directoryOf(env.STORE).at(spaceId)
      if (!box || !space || space.trashed) {
        throw new Undeliverable('This space no longer uses a Gmail mailbox.')
      }
      return await charging(env, space, mailboxSender(env, box)).send(m)
    }
    let box = await mailedTo(m.from, directoryOf(env.STORE), mailNaming(env))
    let custom = customFrom(env, m.from)
    if (
      !box || box.app || custom && spaceOf && await spaceOf() != box.space.eid
    ) {
      throw new Undeliverable(`${m.from} is not a space’s own address`)
    }
    let { space } = box
    let sender = outgoing(env, { yak_operator: space.eid })
    if (m.id && await owed(m.id)) return await sender.send(m)
    return await charging(env, space, sender).send(m)
  },
})

export let metered = (
  bind: Partial<Env> & { STORE?: Namespace } & Host,
  spaceOf: (dir: Directory) => Promise<Space | null>,
  rows?: Parameters<typeof meter>[4],
  visitor?: string,
  hold?: Parameters<typeof meter>[6],
): Native =>
  meter(
    async () => {
      let STORE = bind.STORE
      let space = STORE ? await spaceOf(directoryOf(STORE)) : null
      return STORE && space ? { space, ledger: ledger({ STORE }) } : undefined
    },
    async (spending, model) => {
      let { native, platform } = await import('./providers.ts')
      return native(bind, platform(bind as Env), spending, model)
    },
    () => bind.CLOCK && new Date(bind.CLOCK.now()),
    (e, model, space) =>
      e instanceof ModelError && e.code == 'model'
        ? defect(e, { request: 'model price', model }, {
          fault: `model-price:${model}`,
        })
        : defect(e, { request: `model ${model}`, space: space.slug }),
    rows,
    visitor,
    hold,
  )

/** The {@link metered} door a store's embedder is lent: each vector costs
 * about a ten-millionth of a dollar, so its spend runs up the space's tab
 * rather than a hold and a receipt in the directory per call. */
export let embeddings = (
  bind: Partial<Env> & { STORE?: Namespace } & Host,
  spaceOf: (dir: Directory) => Promise<Space | null>,
): Native => metered(bind, spaceOf, undefined, undefined, tabbed)

/** Sends an app's letters from its own address, counted against its space. */
export let appSender = (
  env: Env,
  of: {
    store: string
    app: string | null
    space: string | null
    mail: string | null
  },
): Sender =>
  metering(env, () => of.mail, outgoing(env, mailTags(of.store)), () => of)

/** What sends each app store's letters and texts for yak-letters: from the
 * app's own addresses, counted against its space, as the store itself would
 * (graph.ts `lending`). */
export let appLetters = async (env: Env): Promise<Handing> => {
  let [{ handing }, { appTexter }, { appChatters }, { link }, { noticeSeals }] =
    await Promise
      .all([
        import('@yaks/store/app-letters-handed'),
        import('./app-texts.ts'),
        import('./chat.ts'),
        import('@yaks/mail/notices'),
        import('@yaks/platform/seal'),
      ])
  return handing({
    sender: (of) => appSender(env, of),
    texter: (of) =>
      appTexter(env, () => of.phone, () => of.space, () => of.app),
    chatters: (of) => appChatters(env, () => of),
    unsubscribes: ({ app }, rows) =>
      Promise.all(
        rows.map((row) =>
          link(
            { app, seals: noticeSeals(env.SESSION_SECRET!) },
            row,
            'unsubscribe',
          )
        ),
      ),
  })
}

/** What sends each space's Operator its letters and chat messages for
 * yak-letters, as its own object would (build.ts). */
export let spaceLetters = async (env: Env): Promise<Spaces> => {
  let [{ handing }, { chatters }, { spaceOf }] = await Promise.all([
    import('@yaks/store/space-letters-handed'),
    import('./chat.ts'),
    import('./machine.ts'),
  ])
  // Whether yaks.app owes the letter, which its store says
  // (@yaks/operator/operator-mail `owedRows`).
  let owed = (space: string) => async (letter: string) => {
    let q = line`.entity.eid=${letter}&.operator_letter.platform=true`
    let answer = await spaceOf({ BUILDER: env.BUILDER! }, space).fetch(
      new Request(`http://store/query?q=${encodeURIComponent(String(q))}`, {
        headers: { 'x-yak-kernel': '1', 'x-space-eid': space },
      }),
    )
    if (!answer.ok) {
      await answer.body?.cancel()
      throw new Unsent(`the Operator's store answered ${answer.status}`)
    }
    return (await answer.json() as unknown[]).length > 0
  }
  return handing({
    sender: (space) => operatorPost(env, owed(space), () => space),
    chatters: () => chatters(env, 'operator'),
  })
}
