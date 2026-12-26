// Contact changes start in the conversation. Email ownership codes and the
// person's optional SMS consent put contacts on the directory person.
import { line } from '@yaks/query'
import type { Bundle, Comp } from '@yaks/graph'
import { kindOf, type Tool } from '@yaks/session'
import { mobile } from '@yaks/phone/mobile'
import { sendable } from '@yaks/mail'
import type { Env } from './env.ts'
import type { Space } from '@yaks/platform/directory-types'
import { type Ctx } from './tool.ts'
import { refuse } from '@yaks/tools/arguments'
import type { OperatorStore } from '@yaks/operator/operator-store'
import { owns } from '@yaks/operator/operator-access'
import { inputSource } from '@yaks/operator/operator-source'
import { canon, LIFE, mint, spend } from '@yaks/identity/signin'
import { KERNEL } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { contactCode } from '@yaks/mail/letters'
import { managePath } from '@yaks/platform/routes'
import { CONSENT } from '@yaks/identity/consent'
import { provePhone } from './phone-contact.ts'
import { alert } from './operator-alerts.ts'
import { alertsRow } from '@yaks/notify/alerts'
import type { Routed } from '@yaks/operator/operator-route'

type Contact = {
  person: string
  address: string
  source: string
  request: string
  expires?: string
  consent?: string
  consent_source?: string
  session: string
}
let comp = (row: Bundle | undefined, name: string) =>
  row?.[name] as Comp | undefined
let addressOf = (typed: unknown) => {
  let address = canon(String(typed ?? ''))
  if (!mobile(address) && !sendable(address)) {
    throw refuse(
      'arguments',
      'Give an email address or a US mobile number with its area code.',
    )
  }
  return address
}

let sourceOf = async (
  store: OperatorStore,
  ctx: Ctx,
  space: Space,
  id: unknown,
) => {
  let eid = String(id ?? '')
  let [row] = eid ? await store.g.get([eid]) : []
  let from = comp(row, 'entry')?.from
  if (
    !row || kindOf(row) != 'input' || row.system || row.notice || row.prompt ||
    (inputSource(row) && inputSource(row) != 'the person on the phone') ||
    (from && from != 'the person') ||
    !await owns(store, eid, { person: ctx.person, space: space.eid })
  ) {
    throw refuse(
      'arguments',
      'source must name this person’s own conversation entry.',
    )
  }
  return { eid, words: String(comp(row, 'content')?.body ?? '') }
}

let available = async (ctx: Ctx, address: string) => {
  let person = mobile(address)
    ? await ctx.dir.phoned(address)
    : await ctx.dir.personAt(address)
  if (person && person != ctx.person) {
    throw refuse(
      'conflict',
      'That contact belongs to another account. Sign in with it to use that account.',
    )
  }
}

let pending = async (
  store: OperatorStore,
  person: string,
  session: string,
  address: string,
) =>
  (await store.g.read(
    line`.operator_contact.person=${person} .operator_contact.session=${session} .operator_contact.address=${address} !cancelled ?created ?verified .order=-created.at .limit=1`,
  ))[0]

// The code's letter, from the Operator in its own store, whose pool sends it
// uncounted and waits out a mail outage: the code it carries is on its way
// either way. Mechanical, since the code is all it carries.
let sendCode = async (
  env: Env,
  store: OperatorStore,
  space: Space,
  person: string,
  address: string,
  code: string,
) => {
  let { owedRows } = await import('./operator-channels.ts')
  await store.g.apply(
    owedRows(env, space, {
      to: address,
      person,
      ...contactCode(space, code),
    }),
    { trusted: true },
  )
}

// Only a code typed in this person's conversation is sent to the shared
// ownership-code transaction. It counts guesses and consumes the proof.
let checked = async (
  env: Env,
  ctx: Ctx,
  space: Space,
  row: Bundle,
  code: string,
  words: string,
) => {
  let c = row.operator_contact as Contact
  if (!/^\d{6}$/.test(code) || !words.includes(code)) {
    throw refuse(
      'arguments',
      'Ask them to type the six-digit code they received in this conversation.',
    )
  }
  let arrived = await spend(meta(env), env.SESSION_SECRET!, c.address, code, {
    person: ctx.person,
    space: space.eid,
  })
  if (!arrived) {
    throw refuse(
      'arguments',
      'The verification code is incorrect, expired, or out of attempts. Check the code or request a new one.',
    )
  }
}

let confirmed = async (
  env: Env,
  ctx: Ctx,
  space: Space,
  store: OperatorStore,
  row: Bundle,
  source: string,
) => {
  let c = row.operator_contact as Contact
  await available(ctx, c.address)
  let sms = !!mobile(c.address)
  await meta(env).apply([
    alertsRow(ctx.person, sms ? 'text' : 'email'),
  ], KERNEL)
  await store.g.apply([{
    entity: row.entity,
    verified: {},
    operator_contact: {
      expires: null,
      ...(sms ? { consent: CONSENT, consent_source: source } : {}),
    },
  }], { trusted: true })
  // A completion written while the address was still unverified stays owed.
  let [request] = await store.g.get([c.request ?? c.source], ['created'])
  let since = String(
    comp(request, 'created')?.at ?? comp(row, 'created')?.at ??
      new Date().toISOString(),
  )
  let owed = await store.g.read(
    line`.notification.to=${ctx.person} !delivered !bounced .created.by=${space.eid} .created.at>=${since}`,
  )
  for (let note of owed) {
    if (await inConversation(store, note, c.session)) {
      await alert(env, store, note.entity.eid)
    }
  }
  return JSON.stringify({
    confirmed: c.address,
    person: ctx.person,
    stored: 'directory person',
    channel: sms ? 'text' : 'email',
  })
}

/** Conversation-side configuration, with pending requests available through
 * graph_query(self:true); the directory remains the source of contacts. */
export let contactAdd = (
  env: Env,
  ctx: Ctx,
  space: Space,
  store: OperatorStore,
): Tool & Routed => ({
  name: 'contact_add',
  role: 'self',
  title: 'Add your contact',
  step: {
    doing: 'Saving your contact details…',
    done: 'Saved your contact details',
    icon: 'edit',
  },
  description:
    'Add the email address or US mobile number the person asked you to reach them at, including in an anonymous conversation. source is their own entry id: find it with graph_query(self:true). A mobile number shows an inline optional consent form and texts an ownership code for them to enter; you cannot agree for them. An email receives an ownership verification code. Ask them to type it here, then call with code and source naming their code entry. Until confirmed it is not a contact and receives no work or alerts. On confirmation it becomes their directory email{address} or phone{number} + sms_consent{person,consent,at,space,source}, and chosen notification channel. Use notification_send for their requested completion, even while verification is pending; it waits for confirmation. Read confirmed contacts by calling without address. Never use mail_send to bypass verification of their own new address. Pending requests are operator_contact{person,address,source,session,expires} in your graph; only this confirmation path changes directory contacts.',
  parameters: {
    type: 'object',
    properties: {
      address: {
        type: 'string',
        description: 'The email address or US mobile number they gave.',
      },
      source: {
        type: 'string',
        description:
          'Their own entry id containing the request, agreement, or verification code.',
      },
      code: {
        type: 'string',
        description:
          'The six digits they received and typed in their own entry.',
      },
    },
  },
  run: async (args) => {
    if (!args.address && !args.code) {
      return JSON.stringify({
        email: await ctx.dir.emailAt(ctx.person),
        phone: await ctx.dir.phoneAt(ctx.person),
        texting: await ctx.dir.texting(ctx.person),
      })
    }
    let source = await sourceOf(store, ctx, space, args.source)
    let [entry] = await store.g.get([source.eid], ['entry'])
    let session = String(comp(entry, 'entry')!.session)
    let opened = await store.g.read(
      line`.operator_contact.person=${ctx.person} .operator_contact.session=${session} !verified !cancelled ?created .order=created.at .limit=2`,
    )
    let [open] = opened
    if (
      args.code && !args.address &&
      (opened.length != 1 ||
        mobile(String(comp(open, 'operator_contact')?.address ?? '')))
    ) {
      throw refuse(
        'missing',
        'Ask for an email contact verification code first.',
      )
    }
    let given = args.address ??
      (args.code ? comp(open, 'operator_contact')?.address : undefined)
    if (!given) {
      throw refuse('missing', 'Ask for a contact verification code first.')
    }
    // Whether someone else holds the address is told only after the code
    // proves it (`confirmed`), so the ask reads the same either way.
    let address = addressOf(given)
    let row = await pending(store, ctx.person, session, address)
    if (args.code) {
      if (!row || row.verified || row.cancelled) {
        throw refuse('missing', 'Ask for a contact verification code first.')
      }
      await checked(
        env,
        ctx,
        space,
        row,
        String(args.code).trim(),
        source.words,
      )
      return confirmed(env, ctx, space, store, row, source.eid)
    }
    let id = open?.entity.eid ?? crypto.randomUUID()
    let request = comp(open, 'operator_contact')?.request ??
      comp(open, 'operator_contact')?.source ?? source.eid
    let sms = !!mobile(address)
    let mentioned = sms
      ? source.words.replace(/\D/g, '').includes(address.slice(-10))
      : source.words.toLowerCase().includes(address)
    if (!mentioned) {
      throw refuse(
        'arguments',
        'source must be the person’s own request giving this contact.',
      )
    }
    if (sms) {
      await supersede(store, ctx.person, session, id)
      let offered = {
        contact: {
          id,
          number: address,
          // For a tab opened before the card wrote to the store's `/apply`.
          // W-524 deletes it.
          action: `${managePath('operator', space.slug)}?texts=1`,
        },
        next:
          'The inline form asks them to agree to texts. Wait for them to confirm; you cannot do it for them.',
      }
      await store.g.apply([{
        entity: { eid: id },
        entry: { session, from: 'the system' },
        notice: {},
        system: {},
        content: { body: JSON.stringify(offered) },
        operator_contact: {
          person: ctx.person,
          address,
          source: source.eid,
          request,
          session,
          expires: null,
        },
      }], { trusted: true })
      return JSON.stringify(offered)
    }
    let secret = env.SESSION_SECRET
    if (!secret) throw new Error('Contact verification has no session secret')
    if (
      row && !row.verified &&
      Date.parse(String(comp(row, 'operator_contact')?.expires)) > Date.now()
    ) {
      return JSON.stringify({
        address,
        next: 'A code is already on its way. Ask them to type it here.',
      })
    }
    let code = await mint(meta(env), secret, address, '', {
      person: ctx.person,
      space: space.eid,
    })
    if (!code) {
      throw refuse(
        'limit',
        'Three verification codes have already been sent to the address this hour. Use one already sent or try later.',
      )
    }
    await supersede(store, ctx.person, session, id)
    await store.g.apply([{
      entity: { eid: id },
      operator_contact: {
        person: ctx.person,
        address,
        source: source.eid,
        request,
        session,
        expires: new Date(Date.now() + LIFE).toISOString(),
      },
    }], { trusted: true })
    await sendCode(env, store, space, ctx.person, address, code)
    return JSON.stringify({
      address,
      next: 'Ask them to type the six-digit code here to confirm ownership.',
    })
  },
})

/** The authenticated form action; a tool call cannot give this consent. */
export let confirmTextContact = async (
  env: Env,
  ctx: Ctx,
  space: Space,
  store: OperatorStore,
  id: string,
  number: string,
  agreed: boolean,
  code = '',
) => {
  let [row] = await store.g.get([id])
  let c = row?.operator_contact as Contact | undefined
  if (
    !row || row.cancelled || !c || c.person != ctx.person ||
    !mobile(c.address) ||
    c.address != mobile(number)
  ) {
    throw refuse('missing', 'The contact verification request is missing.')
  }
  if (!agreed) throw refuse('arguments', 'Tick the box to agree to texts.')
  if (row.verified) return { confirmed: c.address }
  await sourceOf(store, ctx, space, c.source)
  let proof = await provePhone(
    env,
    ctx.person,
    space,
    number,
    agreed,
    code,
    id,
  )
  if (proof) return proof
  await confirmed(env, ctx, space, store, row, id)
  return { confirmed: c.address }
}

let inConversation = async (
  store: Pick<OperatorStore, 'g'>,
  row: Bundle,
  session: string,
) => {
  let via = String(comp(row, 'created')?.via ?? '')
  let seen = new Set<string>()
  while (via && !seen.has(via) && via != session) {
    seen.add(via)
    let [parent] = await store.g.get([via], ['spawned'])
    via = String(comp(parent, 'spawned')?.parent ?? '')
  }
  return via == session
}

/** How long, in milliseconds, before asking again whether `note` can be told;
 * undefined when nothing holds it. Only fresh notices in the requesting
 * conversation wait for its contact; historical Updates are never sent when a
 * person adds a destination. An email request holds them until its code
 * expires. A text request's form has no `expires` and can be answered at any
 * time, so it holds them until it is confirmed or replaced (Infinity). */
export let waitingContact = async (
  store: Pick<OperatorStore, 'g'>,
  note: Bundle,
): Promise<number | undefined> => {
  let person = comp(note, 'notification')?.to
  let at = String(comp(note, 'created')?.at ?? '')
  if (!person || !at) return
  let rows = await store.g.read(
    line`.operator_contact.person=${String(person)} !verified !cancelled`,
  )
  for (let row of rows) {
    let c = row.operator_contact as Contact
    let left = c.expires ? Date.parse(c.expires) - Date.now() : Infinity
    if (left > 0 && await inConversation(store, note, c.session)) {
      let [request] = await store.g.get([c.request ?? c.source], ['created'])
      if (String(comp(request, 'created')?.at ?? '') <= at) {
        return left
      }
    }
  }
  let session = String(comp(note, 'created')?.via ?? '')
  if (!session) return
  let calls = await store.g.read(
    line`.call.to.tool.name=contact_add .entry.session=${session} ?execution`,
  )
  return calls.some((row) => {
      let args = comp(row, 'call')?.args as Record<string, unknown> | undefined
      return args?.address && !args.code &&
        (!row.execution || comp(row, 'execution')?.state == 'running')
    })
    ? 10
    : undefined
}

let supersede = async (
  store: OperatorStore,
  person: string,
  session: string,
  keep: string,
) => {
  let older = await store.g.read(
    line`.operator_contact.person=${person} .operator_contact.session=${session} !verified !cancelled`,
  )
  await store.g.apply(
    older.filter((r) => r.entity.eid != keep).map((r) => ({
      entity: r.entity,
      cancelled: { reason: 'Replaced by another contact request.' },
    })),
    { trusted: true },
  )
}
