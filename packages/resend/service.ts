import { sleep } from '@yaks/fp'
import type { Host } from '@yaks/host'
import {
  acknowledgeCompletion,
  completionStream,
  isBusy,
  path,
  type Result,
  ticket,
  type Work,
} from './box-wire.ts'
import { domains, sendingKeys } from './domains.ts'
import { retrieved } from './receive.ts'

type Options = {
  box?: { url?: string; secret?: string; token?: string }
}

export let service = async (
  host: Pick<Host, 'vault' | 'report'>,
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  if (!options.box?.url) return
  let url = new URL(path, options.box.url)
  if (url.protocol !== 'https:') throw new Error('Resend box needs HTTPS')
  let once = signal.aborted

  let call = async (method: string, cursor?: string, body = '') => {
    let at = new URL(url)
    if (cursor) at.searchParams.set('cursor', cursor)
    let secret = options.box?.secret
    if (!secret) throw new Error('Resend box signing secret is unavailable')
    let response = await fetch(at, {
      method,
      headers: {
        authorization: 'Bearer ' + await ticket(secret, method, body),
        'content-type': 'application/json',
        ...method === 'POST' ? { [completionStream]: '1' } : {},
      },
      ...body ? { body } : {},
      redirect: 'manual',
      // A POST opens its reply early but can take longer to finish storage.
      signal: AbortSignal.timeout(method === 'POST' ? 120_000 : 20_000),
    })
    if (!response.ok && !(method === 'GET' && isBusy(response))) {
      throw new Error(`Resend box endpoint returned HTTP ${response.status}`)
    }
    return response
  }

  let pass = async (cursor?: string) => {
    let response = await call('GET', cursor)
    if (!response.ok) {
      await response.body?.cancel()
      return cursor
    }
    let page = await response.json() as { jobs: Work[]; cursor?: string }
    if (!page.jobs.length) return page.cursor
    let token = options.box?.token
    if (!token) throw new Error('The box Resend credential is unavailable')
    let provider = { token, fetch: bounded }
    let domain = domains(provider)
    if (!host.vault) throw new Error('Resend box needs a local vault')
    let keys = sendingKeys(provider, host.vault)
    for (let { id, job, sender } of page.jobs) {
      if (!once && signal.aborted) return
      try {
        let result: Result
        if (job.op === 'receive') {
          result = { incoming: await retrieved(provider, job.email) }
        } else {
          let got = job.op === 'setup'
            ? await domain.setup(job.name)
            : job.op === 'read'
            ? await domain.read(job.name)
            : await domain.remove(job.name).then(() => null)
          result = { domain: got ?? null }
          if (job.op === 'remove') await keys.remove(job.name)
          if (
            sender && got?.records.length && got.records.every((r) => r.arrived)
          ) {
            result.token = await keys.pending(job.name)
          }
        }
        let accepted = await call(
          'POST',
          undefined,
          JSON.stringify({ id, result }),
        )
        await acknowledgeCompletion(accepted)
        if ('name' in job && 'token' in result) {
          await keys.acknowledged(job.name)
        }
      } catch (error) {
        await host.report?.(error, {
          tags: { step: 'Resend box', verb: job.op },
        })
      }
    }
    return page.cursor
  }

  let cursor: string | undefined
  do {
    try {
      cursor = await pass(cursor)
    } catch (error) {
      await host.report?.(error, { tags: { step: 'Resend box polling' } })
      cursor = undefined
    }
    if (!once) await sleep(cursor ? 1000 : 15_000, signal)
  } while (!signal.aborted)
}

let bounded: typeof fetch = (input, init) =>
  fetch(input, {
    ...init,
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  })
