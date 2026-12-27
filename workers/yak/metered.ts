// The doors a space's letters and an app's own model API go through, counted
// against its allowances (@yaks/billing/meter) where they happen.
import type { Host } from '@yaks/platform/host'
import { type Sender, Unsent } from '@yaks/mail'
import { line } from '@yaks/query'
import { ModelError, type Native } from '@yaks/model'
import type { Namespace } from '@yaks/durable-object/door'
import { type Directory, directoryOf, stamp } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import * as post from '@yaks/billing/space-post'
import type { PostHost } from '@yaks/billing/space-post'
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

let postAt = (env: Partial<Env> & { STORE: Namespace }): PostHost => ({
  env,
  directory: () => directoryOf(env.STORE),
  mailbox: async (space) =>
    (await import('./mail-arrivals.ts')).mailboxFor(env, space),
  mailboxSender: (box) => ({
    send: async (m) =>
      (await import('./mail-arrivals.ts')).mailboxSender(env, box).send(m),
  }),
  custom: (address) => !!customFrom(env, address),
  outgoing: (space) => outgoing(env, { yak_operator: space }),
  charging: (space, sender) => charging(env, space, sender),
})

/** An app store's sender (@yaks/billing/space-post), uncounted where no
 * directory is bound. */
export let metering = (
  bind: Partial<Env> & { STORE?: Namespace },
  ...rest: Parameters<typeof post.metering> extends [unknown, ...infer R] ? R
    : never
): Sender =>
  post.metering(
    () => bind.STORE && postAt({ ...bind, STORE: bind.STORE }),
    ...rest,
  )

/** The sender a space's Operator store lends @yaks/mail as `operator`. */
export let operatorPost = (
  env: Partial<Env> & { STORE: Namespace },
  ...rest: Parameters<typeof post.operatorPost> extends [unknown, ...infer R]
    ? R
    : never
): Sender => post.operatorPost(postAt(env), ...rest)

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
    import('@yaks/platform/hosted-children'),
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
