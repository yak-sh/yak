/**
 * A space's support contract as the platform reads, sets and logs it, and the
 * door its forms post to (./support-contract.ts `CONTRACTS`): the platform's
 * admin sets the terms and logs time, the provider logs time on the space's
 * Billing page, and a member of the space asks the provider for help there.
 *
 * @module
 */
import { badTo, DUE } from '@yaks/billing/billing'
import { type Bundle, mint } from '@yaks/graph'
import type { Plans, RecurringAddOn } from '@yaks/host/payments'
import { ADMIN } from '@yaks/platform/bots'
import type { Who } from '@yaks/platform/caller'
import type { Directory } from '@yaks/platform/directory-client'
import type { Role, Space } from '@yaks/platform/directory-types'
import { apex, type Host } from '@yaks/platform/host'
import { type Walk, walkTo } from '@yaks/platform/platform-helpers'
import { managePath } from '@yaks/platform/routes'
import type { Built } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import {
  type Contract,
  contractEid,
  dayOf,
  entryOf,
  requestAsk,
  termsOf,
} from './support-contract.ts'
import {
  allContracts,
  billingOf,
  contractOf,
  current,
  oneContract,
  pendingSetup,
  saveContract,
  type Setup,
  type To,
} from './support-contract-service.ts'

/** What a host lends support contracts. */
export type ContractHost = Host & {
  CLOCK?: { now(): number }
  directory: () => Directory
  /** reads the directory's rows */
  query: (q: Built, opts?: { live?: boolean }) => Promise<Bundle[]>
  /** writes the directory's rows as `by` */
  stamp: (row: Bundle, by: string, via?: string) => Promise<unknown>
  plans: () => Promise<Plans>
  /** starts the plan's invoice, with the contract on it */
  invoice: (
    dir: Directory,
    space: Space,
    provider: Plans,
    to: To,
    item: RecurringAddOn,
  ) => Promise<{ id: string; payer: string }>
  /** what a person is called, from their title and address */
  nameOf: (title: string | undefined, address: string) => string | null
  /** whether `person` is the platform's admin */
  admin: (dir: Directory, person: string) => Promise<boolean>
  /** who the request's browser session is */
  session: (req: Request) => Promise<
    { person?: string | null; space?: string | null } | null | undefined
  >
  /** who asks as the platform's admin, by session or token */
  adminWho: (
    req: Request,
    roleOf: (person: string) => Promise<Role | null>,
  ) => Promise<Who>
  /** hands a member's request to the provider's Operator */
  request: (space: Space, who: Who, ask: Bundle) => Promise<unknown>
  /** the page a wrong address is answered */
  nothingHere: () => Response | Promise<Response>
  /** the page that says a browser's form was refused */
  refused: (message: string) => Response | Promise<Response>
}

/** A space's contract, its hours this month and who provides it. */
export type Support =
  & Omit<NonNullable<Awaited<ReturnType<typeof oneContract>>>, 'provider'>
  & { providerName: string }

/** Today, by the host's clock. */
export let todayOf = (host: Pick<ContractHost, 'CLOCK'>): string =>
  dayOf(host.CLOCK?.now() ?? Date.now())

/** The support contract of `space`, if it has one. */
export let supportFor = async (
  host: Pick<ContractHost, 'CLOCK' | 'directory' | 'nameOf'>,
  space: Space | Walk,
  dir: Pick<Directory, 'read'> = host.directory(),
): Promise<Support | null> => {
  let support = await oneContract(
    dir.read,
    'path' in space ? space : walkTo(space.slug, space.eid),
    todayOf(host),
  )
  if (!support) return null
  let { provider, ...details } = support
  let row = provider as {
    doc?: { title?: string }
    email?: { address?: string }
  } | undefined
  let name = host.nameOf(row?.doc?.title, row?.email?.address ?? '')
  return { ...details, providerName: name || 'your support provider' }
}

/** Every space's support contract. */
export let allSupport = (
  host: Pick<ContractHost, 'CLOCK' | 'query'>,
): ReturnType<typeof allContracts> =>
  allContracts((q) => host.query(q), todayOf(host))

/** Terms saved for `space` that still wait on billing. */
export let setupWaiting = async (
  host: Pick<ContractHost, 'query'>,
  space: Space,
): Promise<Setup | undefined> =>
  pendingSetup((await host.query(current(space.eid)))[0])

let getForm = (form: FormData) => (key: string) => String(form.get(key) ?? '')

let set = async (
  host: ContractHost,
  dir: Directory,
  space: Space,
  person: string,
  get: (key: string) => string,
) => {
  let [row] = await host.query(current(space.eid), { live: true })
  let pending = pendingSetup(row)
  let address = get('provider').trim()
  let providerId = address
    ? await dir.personAt(address)
    : pending?.terms.provider ?? contractOf(row)?.provider ?? person
  if (
    !providerId ||
    await dir.emailAt(providerId) == ADMIN ||
    (providerId != person && !await dir.role(space, providerId) &&
      !await host.admin(dir, providerId))
  ) {
    throw new CallError(
      'provider',
      'Choose the yaks.app account of the person providing support.',
    )
  }
  let terms: Contract = {
    ...termsOf(get),
    space: space.eid,
    provider: providerId,
  }
  let email = get('billing_email').trim()
  let to = email
    ? { email, name: get('billing_name').trim() || space.title }
    : pending?.to
  if (to) {
    let no = badTo(to)
    if (no) throw new CallError('billing_email', no)
  }
  let bill = billingOf(row)
  let method = get('billing')
  if (method && method != 'platform' && method != 'terms') {
    throw new CallError(
      'billing',
      'Choose platform billing or save the terms only.',
    )
  }
  let platform = bill
    ? !bill.account
    : pending?.bill ?? (method == 'platform' || (!method && !!to))
  let provider = await host.plans()
  let plan = space.plan
  let standing = plan?.subscription && provider.standing(plan.status)
  let sub = standing && standing != 'ended' ? plan?.subscription ?? '' : ''
  await saveContract(
    (row) => host.stamp(row, person),
    provider,
    space.eid,
    row,
    { terms, bill: platform, to },
    sub,
    plan?.customer ?? '',
    (item, to) => host.invoice(dir, space, provider, to, item),
    { apex: apex(host), due: DUE },
    todayOf(host),
  )
}

let request = async (
  host: ContractHost,
  req: Request,
  dir: Directory,
  space: Space,
  get: (name: string) => string,
) => {
  let who = await host.session(req)
  if (
    !who?.person || who.space && who.space != space.eid ||
    !await dir.role(space, who.person)
  ) {
    return host.nothingHere()
  }
  let [row] = await host.query(current(space.eid))
  let contract = contractOf(row)
  if (!contract) return host.nothingHere()
  let words = get('message').trim()
  let id = get('id')
  if (!words) throw new CallError('message', 'Enter a request.')
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    throw new CallError('id', 'Reload Billing and try again.')
  }
  let [recipientSpace, name, replyTo] = await Promise.all([
    dir.owned(contract.provider),
    dir.nameAt(who.person),
    dir.emailAt(who.person),
  ])
  if (!recipientSpace) {
    throw new CallError(
      'arguments',
      'The support provider has no space to receive the request.',
    )
  }
  await host.request(
    recipientSpace,
    { person: contract.provider, role: 'owner' },
    requestAsk(contract.provider, {
      id: `${space.eid}|${who.person}|${id}`,
      space: space.title,
      name: name || replyTo || 'Space member',
      replyTo: replyTo ?? '',
      words,
    }),
  )
  return new Response(null, {
    status: 303,
    headers: {
      location: `${
        managePath('billing', space.slug)
      }?support=sent#contact-support`,
    },
  })
}

let logTime = (
  host: ContractHost,
  space: Space,
  contract: Contract,
  person: string,
  get: (name: string) => string,
  via?: string,
) =>
  host.stamp(
    {
      entity: { eid: mint() },
      support_contract_time: entryOf(
        get,
        contractEid(space.eid),
        contract,
        todayOf(host),
      ),
    },
    person,
    via,
  )

/** The door the contract's forms and the admin's tools reach. */
export let supportDoor = async (
  req: Request,
  host: ContractHost,
): Promise<Response> => {
  let url = new URL(req.url)
  if (req.method != 'GET' && req.method != 'POST') return host.nothingHere()
  if (req.headers.get('origin') && req.headers.get('origin') != url.origin) {
    return host.nothingHere()
  }
  let form = req.method == 'POST'
    ? await req.formData().catch(() => null)
    : null
  if (req.method == 'POST' && !form) {
    return Response.json({
      error: { code: 'arguments', message: 'Send the form fields.' },
    }, { status: 400 })
  }
  let get = form
    ? getForm(form)
    : (key: string) => url.searchParams.get(key) ?? ''
  let op = get('op')
  let dir = host.directory()
  try {
    if (req.method == 'POST' && op == 'request') {
      let space = await dir.space(get('space'))
      return space && !space.trashed
        ? await request(host, req, dir, space, get)
        : host.nothingHere()
    }
    if (req.method == 'POST' && op == 'log' && get('provider_log')) {
      let who = await host.session(req)
      let space = await dir.space(get('space'))
      let row = space ? (await host.query(current(space.eid)))[0] : undefined
      let contract = contractOf(row)
      if (
        !who?.person || !space || space.trashed || !contract ||
        who.space && who.space != space.eid ||
        contract.provider != who.person ||
        !await dir.role(space, who.person)
      ) return host.nothingHere()
      await logTime(host, space, contract, who.person, get)
      return new Response(null, {
        status: 303,
        headers: {
          location: managePath('billing', space.slug) + '#contact-support',
        },
      })
    }
    let platform = await dir.platform()
    let who = await host.adminWho(
      req,
      (person) => platform ? dir.role(platform, person) : Promise.resolve(null),
    )
    if (!who.person || who.role != 'owner') return host.nothingHere()
    let slug = get('space')
    if (req.method == 'GET' && !slug) {
      return Response.json(await allSupport(host))
    }
    let space = await dir.space(slug)
    if (!space || space.trashed) return host.nothingHere()
    if (req.method == 'POST') {
      if (op == 'set') {
        await set(host, dir, space, who.person, get)
      } else if (op == 'log') {
        let [row] = await host.query(current(space.eid))
        let contract = contractOf(row)
        if (!contract) {
          throw new CallError('space', 'Set the support contract first.')
        }
        await logTime(host, space, contract, who.person, get, who.via)
      } else {
        throw new CallError('op', 'Choose set or log.')
      }
      if (get('browser')) {
        return new Response(null, {
          status: 303,
          headers: { location: `/admin/support-contracts/${space.eid}` },
        })
      }
    }
    return Response.json(await supportFor(host, space))
  } catch (e) {
    if (!(e instanceof CallError)) throw e
    return get('browser')
      ? host.refused(e.message)
      : Response.json({ error: { code: e.code, message: e.message } }, {
        status: 400,
      })
  }
}
