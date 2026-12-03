import { opened, signed } from '@yaks/secrets/signed'
import { toBase64url } from '@yaks/fp'
import type { MailDomain } from '@yaks/host/senders'
import type { Retrieved } from './receive.ts'

export let path = '/mail/resend-box'

type DomainOp = 'setup' | 'read' | 'remove'
export type Job =
  | { op: DomainOp; name: string }
  | { op: 'receive'; email: string }

export type Work = { id: string; job: Job; sender?: boolean }
export type Result =
  | { domain: MailDomain | null; token?: string }
  | { incoming: Retrieved }

export type Completion = { id: string; result: Result }

let label = 'yaks.app/resend-box'
export let digest = async (body: string): Promise<string> =>
  toBase64url(
    new Uint8Array(
      await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(body),
      ),
    ),
  )

type Ticket = { method: string; digest: string; expires: number }

export let ticket = async (
  secret: string,
  method: string,
  body = '',
): Promise<string> =>
  signed(
    label,
    {
      method,
      digest: await digest(body),
      expires: Date.now() + 60_000,
    } satisfies Ticket,
    secret,
  )

export let authorized = async (
  secret: string,
  request: Pick<Request, 'headers' | 'method'>,
): Promise<Ticket | undefined> => {
  let token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]
  let grant = token && await opened<Ticket>(label, token, secret)
  if (grant && grant.expires > Date.now() && grant.method === request.method) {
    return grant
  }
}
