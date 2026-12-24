// The app host supplies the already authenticated caller of a selling route.
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Bundle } from '@yaks/graph'
import { type Built, joined, line, sub } from '@yaks/query'
import { instrumentEid } from '@yaks/platform/instrument'
import { type Buyer, mayReceive, type SaleAccess } from './sale-private.ts'

export type SaleAsked<E> = {
  env: E
  req: Request
  path: string
  space: Space
  app: App
  who: {
    role: Role | null
    person: string | null
    via?: string
    browsers?: string[]
    friend?: boolean
    service?: { person: string }
  }
  refuse: (what?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}

export let privateJson = (body: unknown, status = 200): Response =>
  Response.json(body, {
    status,
    headers: { 'cache-control': 'private, no-store' },
  })
export let missing = (): Response =>
  privateJson({ error: { code: 'not_found' } }, 404)
export let editor = ({ who }: Pick<SaleAsked<unknown>, 'who'>): boolean =>
  who.role == 'owner' || who.role == 'editor'
export let customer = (
  { who }: Pick<SaleAsked<unknown>, 'who'>,
  subject?: Buyer,
): Buyer =>
  subject ??
    {
      person: who.service?.person ?? who.person,
      via: who.via,
      ...(who.service?.person == null ||
          who.service.person === who.person
        ? { browsers: who.browsers }
        : {}),
    }

export let accessOf = (row: Bundle): SaleAccess | undefined =>
  row.sale_access as SaleAccess | undefined

export let allowed = (
  at: Pick<SaleAsked<unknown>, 'who'>,
  row: Bundle,
  subject?: Buyer,
): boolean =>
  (!subject && editor(at)) || mayReceive(
    accessOf(row) ?? {},
    customer(at, subject),
  )

export let accessFilter = (who: Buyer): Built | null => {
  let instruments = who.person && who.browsers !== undefined
    ? who.browsers
    : who.via
    ? [instrumentEid(who.via)]
    : []
  let clauses = [
    ...who.person ? [line`.sale_access.buyer=${who.person}`] : [],
    ...instruments.length
      ? [
        line`(!sale_access.buyer .sale_access.via=${instruments})`,
      ]
      : [],
  ]
  return clauses.length ? line`(${sub(joined(clauses, '|'))})` : null
}
