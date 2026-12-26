// A person's own phone numbers: they connect the account that holds them at a
// provider whose phone offers that (@yaks/phone `Own`), through the
// integration of the same name. Connecting lists every number the account
// holds as an `own_number` row beside the connection (`lined`) and changes
// none of them. How an Operator uses each is its own setting, the
// `own_number{connection, number, outbound, inbound}` row in its own store
// (`chosen`), since two spaces can use one number differently: inbound, the
// number's callback is pointed here (`pointed`), and put back as it was once
// it is no longer.
//
// A callback is signed by nothing, so its ticket is the host's own seal naming
// the connection and the number (./own-number-door.ts hears it).
//
// A connection saved before numbers were listed names the one it took as its
// `connection.account`, its callback already pointed here: it is used both
// ways until the person chooses.
//
// A number's 10DLC campaign, and the words it registered for JOIN, STOP and
// HELP (`keyword_replies`), are kept on its `own_number` row, or on the
// `phone_line` of a number a space bought.
//
// voip.ms's API answers only addresses its allowlist names, and a Worker
// calls from Cloudflare's, which change: the person enters 0.0.0.0 there,
// which lets any address call with the API password.
import { type Bundle, type Comp, identityEid } from '@yaks/graph'
import { Unsent } from '@yaks/host/senders'
import { writes } from '@yaks/member'
import {
  type Account,
  type Attempt,
  Denied,
  type Held,
  type Own,
  type Replies,
  shown,
} from '@yaks/phone'
import { callbackUrl } from '@yaks/phone/number-door'
import type { Directory } from '@yaks/platform/directory-client'
import type { Space } from '@yaks/platform/directory-types'
import { apex } from '@yaks/platform/host'
import { opened, seal } from '@yaks/platform/seal'
import { line as q } from '@yaks/query'
import { SECRET } from '@yaks/secrets'
import type { Meta } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import { caught, observer } from '@yaks/workerd/defects'
import { refusedFor } from './answers.ts'
import type { ConnectionEnv, ConnectionReads } from './connection-reads.ts'
import { CONNECTION, credential, known, REFUSED } from './mod.ts'

/** A number a connection's account holds, as kept beside it. */
export type Owned = {
  connection: string
  number: string
  sms: boolean
  label?: string
  callback?: string
  pointed?: boolean
  campaign?: string
}

/** How an Operator uses one of them: its own setting. */
export type Used = {
  connection: string
  number: string
  outbound?: boolean
  inbound?: boolean
}

/** A connection's row, with the phone it connects a number through. */
export type OwnLine = { line: Bundle; via: string; own: Own }

/** What reads an Operator's store. */
export type Settings = {
  read: (query: ReturnType<typeof q>) => Bundle[] | Promise<Bundle[]>
}

/** What these take from a host's environment. */
export type NumbersEnv = ConnectionEnv & { SESSION_SECRET?: string }

/** What a host lends people's own numbers. */
export type NumbersHost<E extends NumbersEnv> =
  & Pick<ConnectionReads<E>, 'ctxOf' | 'ownConnection'>
  & {
    /** the directory's store */
    meta: (env: E) => Meta
    directory: (env: E) => Pick<Directory, 'heldLine' | 'role'>
    /** the phones that open a person's own account, by name */
    owned: (env: E) => Promise<Record<string, Own>>
  }

type Asking<E extends NumbersEnv> = Parameters<
  ConnectionReads<E>['ownConnection']
>[1]

/** People's own numbers, over a host. */
export type OwnNumbers<E extends NumbersEnv> = {
  /** The numbers a connection's account holds, as listed when it was saved. */
  numbersOf: (env: E, connection: string) => Promise<Owned[]>
  /** The same, listed now where the connection was saved before they were. */
  numbersListed: (env: E, held: OwnLine) => Promise<Owned[]>
  /** List the numbers of every working connection that has none kept, as when
   * its provider did not answer while it was saved; how many it listed. One
   * whose provider does not answer now is asked again the next time. */
  relisted: (env: E) => Promise<number>
  /** The 10DLC campaign texts from `number` to many people are registered
   * under, a person's own or one a space bought; null while none is. */
  campaignOf: (env: E, number: string) => Promise<string | null>
  /** The words `number` answers carrier keywords in, as its campaign
   * registered them; none while nothing is. */
  repliesOf: (env: E, number: string) => Promise<Replies>
  /** Record what a number's campaign registered: its id, its words. */
  registered: (
    env: E,
    connection: string,
    number: string,
    said: { campaign?: string | null; replies?: Record<string, string | null> },
  ) => Promise<void>
  /** After the key of a connection to `via` is saved: check it opens the
   * account and keep every number it holds, changing none. What it answers is
   * what the connections page says; a key the provider refuses marks the
   * connection refused. Undefined where no phone connects through `via`. */
  lined: (
    env: E,
    via: string,
    connection: string,
  ) => Promise<{ say: string; no: boolean } | undefined>
  /** After the Operator whose store `g` reads changed how it uses a
   * connection's numbers: point the callback of each it takes inbound here,
   * and put back that of each it no longer takes: one it set inbound off, one
   * it stopped using (`gone`), or the one an older connection took. A number
   * it never chose is left alone, whoever else points it here. */
  pointed: (
    env: E,
    g: Settings,
    connection: string,
    gone?: string,
  ) => Promise<void>
  /** Capture the callback settings and credential in this request before
   * revocation. The returned function makes one bounded cleanup attempt. */
  unlining: (
    env: E,
    connection: string,
  ) => Promise<(() => Promise<string>) | undefined>
  /** The person's own connected account, theirs or their own space's. */
  ownLineOf: (
    env: E,
    ctx: Asking<E>,
    space: Space,
  ) => Promise<OwnLine | undefined>
  /** The account a connection opens, sending from `number` where one is
   * given; null while a field of its credential is missing. */
  accountOn: (
    env: E,
    held: OwnLine,
    number?: string,
  ) => Promise<Account | null>
  /** The account that sends from `number`; null when no connection holds it
   * or its key is missing. Given a `space`, only a connection it may use
   * counts: its own, or that of a person who writes in it. */
  accountFor: (
    env: E,
    number: string,
    space?: Space,
  ) => Promise<Account | null | undefined>
  /** Mark a connection its provider refused. */
  refusing: (env: E, line: Bundle, why: string) => Promise<void>
  /** What a callback's ticket was sealed for; null for one that is not ours. */
  ticketed: (
    env: E,
    ticket: string,
  ) => Promise<{ connection?: string; number?: string } | null>
}

let OWN = 'own_number'

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** A number as a person reads it: its label, when the account gives one. */
export let labelled = (n: { number: string; label?: string }): string =>
  n.label ? `${n.number} (${n.label})` : n.number

/** How the Operator whose store `g` reads uses each of a connection's
 * numbers. A connection saved before numbers were listed has none written,
 * and its `account` is used both ways until the person chooses. */
export let chosen = async (g: Settings, line: Bundle): Promise<Used[]> => {
  let connection = line.entity.eid
  let used = (await g.read(q`.${OWN}.connection=${connection}&*`))
    .map((b) => comp(b, OWN) as Used)
  let account = String(comp(line, CONNECTION).account ?? '')
  return used.length || !account.startsWith('+')
    ? used
    : [{ connection, number: account, outbound: true, inbound: true }]
}

/** People's own numbers over what a host lends. */
export let ownNumbers = <E extends NumbersEnv>(
  host: NumbersHost<E>,
): OwnNumbers<E> => {
  let { meta, ctxOf, owned } = host

  let secretOf = (env: E) => {
    if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
    return env.SESSION_SECRET
  }
  let ticketed: OwnNumbers<E>['ticketed'] = (env, ticket) =>
    opened('line', ticket, secretOf(env))

  // Where a connected number's texts are sent.
  let doorOf = (env: E, via: string) => `https://${apex(env)}/${via}/`
  let callbackOf = async (
    env: E,
    { via, own, line }: OwnLine,
    number: string,
  ) =>
    callbackUrl(
      apex(env),
      via,
      await seal(
        'line',
        { connection: line.entity.eid, number },
        secretOf(env),
      ),
      own,
    )

  // The account a connection to `via` opens, read through its credential:
  // each field its provider's `own` names; null while one is missing. It asks
  // the provider for only the methods the integration lists, so a person's
  // own number is never cancelled or rerouted from here.
  let accountKey = async (
    env: E,
    { via, own }: Pick<OwnLine, 'via' | 'own'>,
    connection: string,
    number?: string,
  ): Promise<((attempt?: Attempt) => Account) | null> => {
    let c = ctxOf(env)
    let fields = Object.entries(own.fields)
    let read = await Promise.all(
      fields.map(([, field]) => credential(c, connection, field!)),
    )
    if (read.some((value) => !value)) return null
    let settings = {
      via,
      ...Object.fromEntries(fields.map(([setting], i) => [setting, read[i]])),
      methods: (await known(c.graph.read, via))?.methods ?? [],
      ...(number ? { number } : {}),
    }
    return (attempt) =>
      own.account({ ...settings, observe: observer() }, attempt)
  }
  let accountOn: OwnNumbers<E>['accountOn'] = async (env, held, number) =>
    (await accountKey(env, held, held.line.entity.eid, number))?.() ?? null

  let numbersOf: OwnNumbers<E>['numbersOf'] = async (env, connection) =>
    (await meta(env).query(q`.${OWN}.connection=${connection}&*`))
      .map((b) => comp(b, OWN) as Owned)
  let keptOf = async (env: E, connection: string) =>
    new Map((await numbersOf(env, connection)).map((n) => [n.number, n]))

  let patch = async (
    env: E,
    connection: string,
    number: string,
    comps: Record<string, Comp>,
  ) => {
    await ctxOf(env).graph.apply([{
      entity: { eid: identityEid(OWN, [connection, number]) },
      ...comps,
    }])
  }

  let targets = async (
    env: E,
    via: string,
    connection: string,
    held: Held,
  ) => {
    let here = doorOf(env, via)
    if (!held.callback?.startsWith(here)) return false
    let claim = await ticketed(
      env,
      new URL(held.callback).pathname.slice(new URL(here).pathname.length),
    )
    return claim?.connection == connection &&
      (!claim.number || claim.number == held.number)
  }

  // Keep the numbers an account holds beside its connection: each as the
  // provider lists it, and where its texts went before they were pointed
  // here, which a number pointed here already keeps from its last listing.
  let listed = async (
    env: E,
    via: string,
    connection: string,
    lines: Held[],
  ) => {
    let kept = await keptOf(env, connection)
    let here = doorOf(env, via)
    await ctxOf(env).graph.apply([
      ...await Promise.all(lines.map(async (l): Promise<Bundle> => ({
        entity: { eid: identityEid(OWN, [connection, l.number]) },
        [OWN]: {
          connection,
          number: l.number,
          sms: l.sms,
          label: l.label ?? null,
          callback: l.callback?.startsWith(here)
            ? kept.get(l.number)?.callback ?? null
            : l.callback ?? null,
          pointed: await targets(env, via, connection, l),
        },
      }))),
      ...[...kept.keys()].filter((n) => !lines.some((l) => l.number == n))
        .map((n): Bundle => ({
          entity: { eid: identityEid(OWN, [connection, n]) },
          $delete: true,
        })),
    ])
  }

  // A connection's row and phone; undefined while either is missing.
  let ownLine = async (
    env: E,
    connection: string,
  ): Promise<OwnLine | undefined> => {
    let [line] = await meta(env).query(
      q`.entity.eid=${connection}&.${CONNECTION}&*`,
    )
    if (!line) return undefined
    let via = String(comp(line, CONNECTION).integration ?? '')
    let own = (await owned(env))[via]
    return own ? { line, via, own } : undefined
  }

  let lined: OwnNumbers<E>['lined'] = async (env, via, connection) => {
    let own = (await owned(env))[via]
    if (!own) return undefined
    let account = (await accountKey(env, { via, own }, connection))?.()
    let broken = async (say: string) => {
      await refusing(env, { entity: { eid: connection } }, say)
      return { say, no: true }
    }
    if (!account) return broken(own.said.unopened)
    let lines
    try {
      lines = await account.lines()
    } catch (error) {
      if (error instanceof Denied) return broken(error.message)
      throw error
    }
    await listed(env, via, connection, lines)
    let texting = lines.filter((l) => l.sms)
    if (!texting.length) return broken(own.said.untexting)
    return {
      say: `Connected ${
        texting.map(labelled).join(', ')
      }. Tell your Operator which number to text from, and whether texts to it should come to your Operator. Nothing about a number changes until you do.`,
      no: false,
    }
  }

  let pointed: OwnNumbers<E>['pointed'] = async (env, g, connection, gone) => {
    let held = await ownLine(env, connection)
    let account = held && await accountOn(env, held)
    if (!held || !account) return
    let { line, via } = held
    let used = await chosen(g, line)
    let inbound = new Set(used.filter((u) => u.inbound).map((u) => u.number))
    let legacy = String(comp(line, CONNECTION).account ?? '')
    let off = new Set(
      [...used.map((u) => u.number), legacy, gone ?? '']
        .filter((n) => n && !inbound.has(n)),
    )
    let kept = await keptOf(env, connection)
    let lines = await account.lines()
    // Where a number's texts went is kept before they are pointed here.
    await listed(env, via, connection, lines)
    let pointing = (number: string, pointed: boolean) =>
      patch(env, connection, number, { [OWN]: { pointed } })
    for (let one of lines) {
      if (inbound.has(one.number)) {
        let callback = await callbackOf(env, held, one.number)
        if (one.callback == callback) continue
        // A carrier may accept the change without answering.
        await pointing(one.number, true)
        await account.point(one.number, callback)
      } else if (
        off.has(one.number) && await targets(env, via, connection, one)
      ) {
        await account.point(
          one.number,
          kept.get(one.number)?.callback,
          one.callback,
        )
        await pointing(one.number, false)
      }
    }
  }

  let unlining: OwnNumbers<E>['unlining'] = async (env, connection) => {
    let held = await ownLine(env, connection)
    if (!held) return
    let { via, line } = held
    let kept = await keptOf(env, connection)
    let legacy = String(comp(line, CONNECTION).account ?? '')
    let possible = [
      ...new Set([
        ...[...kept.values()].filter((n) => n.pointed ?? n.sms)
          .map((n) => n.number),
        ...legacy.startsWith('+') && kept.get(legacy)?.pointed !== false
          ? [legacy]
          : [],
      ]),
    ]
    let openAccount = await accountKey(env, held, connection)
    let report = (e: unknown) => {
      if (!(e instanceof Denied)) {
        caught(e, { request: 'reset disconnected phone callbacks', connection })
      }
    }
    let incomplete = (numbers: string[]) =>
      'Disconnected. Your API credentials were removed. ' +
      (numbers.length
        ? `${numbers.map(shown).join(', ')} may still send texts to yaks.app. `
        : 'We couldn’t verify which numbers still send texts to yaks.app. ') +
      'Update any remaining SMS URL callbacks in your voip.ms account. ' +
      'yaks.app drops texts sent to this disconnected connection.'
    return async () => {
      if (!openAccount) return incomplete(possible)
      let account = openAccount({ by: Date.now() + 2_000 })
      let lines
      try {
        lines = await account.lines()
      } catch (error) {
        report(error)
        return incomplete(possible)
      }
      let pending = (await Promise.all(lines.map(async (one) => {
        if (!await targets(env, via, connection, one)) return []
        try {
          await account.point(
            one.number,
            kept.get(one.number)?.callback,
            one.callback,
          )
          return []
        } catch (error) {
          report(error)
          return [one.number]
        }
      }))).flat()
      return pending.length
        ? incomplete(pending)
        : 'Disconnected. Your API credentials were removed and any SMS callbacks to this connection were reset.'
    }
  }

  let relisted: OwnNumbers<E>['relisted'] = async (env) => {
    let phones = await owned(env)
    let names = Object.keys(phones)
    if (!names.length) return 0
    let rows = await meta(env).query(
      q`.${CONNECTION}.integration=${names}&.${SECRET}.value&!${REFUSED}&*`,
      { live: true },
    )
    let n = 0
    for (let line of rows) {
      let connection = line.entity.eid
      let via = String(comp(line, CONNECTION).integration)
      if ((await numbersOf(env, connection)).length) continue
      try {
        let account = await accountOn(env, { line, via, own: phones[via] })
        if (!account) continue
        await listed(env, via, connection, await account.lines())
        n++
      } catch (error) {
        if (error instanceof Denied) await refusing(env, line, error.message)
        // The call to the provider counted its silence (@yaks/outside).
        else if (!(error instanceof Unsent)) {
          caught(error, { request: 'list connection numbers', connection })
        }
      }
    }
    return n
  }

  // Whether a connection held by `owner` may text for `space`.
  let speaks = async (env: E, space: Space, owner: string) =>
    owner == space.eid ||
    !!owner && writes(await host.directory(env).role(space, owner))

  let refusing: OwnNumbers<E>['refusing'] = async (env, line, why) => {
    await ctxOf(env).graph.apply([refusedFor({ entity: line.entity }, why)!])
  }

  return {
    numbersOf,
    lined,
    pointed,
    unlining,
    accountOn,
    refusing,
    ticketed,
    numbersListed: async (env, held) => {
      let connection = held.line.entity.eid
      let numbers = await numbersOf(env, connection)
      if (numbers.length) return numbers
      let account = await accountOn(env, held)
      if (!account) throw refuse('connection', held.own.said.unopened)
      try {
        await listed(env, held.via, connection, await account.lines())
      } catch (error) {
        if (error instanceof Denied) throw refuse('connection', error.message)
        if (error instanceof Unsent) {
          throw new Unsent(
            `Their numbers are not listed yet: ${error.message}. The provider is slow, which passes; yaks.app asks it again every hour and keeps the list once it answers. Try again later.`,
            error.retry.after,
            error.detail,
            { cause: error },
          )
        }
        throw error
      }
      return numbersOf(env, connection)
    },
    relisted,
    campaignOf: async (env, number) => {
      let held = await host.directory(env).heldLine(number)
      if (held?.line.campaign) return held.line.campaign
      return (await meta(env).query(q`.${OWN}.number=${number}&*`))
        .map((b) => String(comp(b, OWN).campaign ?? '')).find(Boolean) ?? null
    },
    repliesOf: async (env, number) => {
      let rows = await Promise.all([
        meta(env).query(
          q`.phone_line.number=${number} !phone_line.returned&.keyword_replies`,
        ),
        meta(env).query(q`.${OWN}.number=${number}&.keyword_replies`),
      ])
      return (rows.flat()[0]?.keyword_replies ?? {}) as Replies
    },
    registered: (env, connection, number, { campaign, replies }) =>
      patch(env, connection, number, {
        ...campaign !== undefined ? { [OWN]: { campaign } } : {},
        ...replies ? { keyword_replies: replies } : {},
      }),
    ownLineOf: async (env, ctx, space) => {
      for (let [via, own] of Object.entries(await owned(env))) {
        let line = await host.ownConnection(env, ctx, space, via)
        if (line) return { line, via, own }
      }
      return undefined
    },
    accountFor: async (env, number, space) => {
      let [held] = await meta(env).query(q`.${OWN}.number=${number}&*`)
      let connection = String(comp(held, OWN).connection ?? '')
      let [line] = await meta(env).query(
        connection
          ? q`.entity.eid=${connection}&.${CONNECTION}&*`
          : q`.${CONNECTION}.account=${number}&*`,
      )
      let { owner, integration } = comp(line, CONNECTION)
      if (space && !await speaks(env, space, String(owner ?? ''))) return null
      let via = String(integration ?? '')
      let own = (await owned(env))[via]
      return line && own && accountOn(env, { line, via, own }, number)
    },
  }
}
