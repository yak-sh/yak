// What a Workers Build printed, read on the box by its UUID: the failing
// step, its error and the commit it checked out, then its last lines. It reads
// with the same reader yaks.app's failed-build consumer uses (@yaks/cloudflare
// `./builds`), and with the box's own user-owned token: the key of the
// `cloudflare-build-logs` connection (Workers CI read on the yaks account),
// which the Builds API takes where it refuses every account-owned token. Each
// line is scrubbed of what is shaped like a credential before it is shown.
import { line } from '@yaks/query'
import { CONNECTION, credential, type Ctx } from '@yaks/connections'
import { CallError } from '@yaks/tools/errors'
import {
  buildLog,
  commitOf,
  deployed,
  failure,
  type Reader,
  scrub,
} from '@yaks/cloudflare/builds'

/** The integration whose key reads Workers Builds logs. */
export let BUILD_LOGS = 'cloudflare-build-logs'

/** How many of a log's last lines are shown by default. */
export let LAST = 200

let UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The key of this box's {@link BUILD_LOGS} connection. */
export let buildToken = async (c: Pick<Ctx, 'graph' | 'vault'>) => {
  let [held] = await c.graph.read(
    line`.${CONNECTION}.integration=${BUILD_LOGS}&.secret.value&.limit=1&.fields=entity.eid`,
  )
  let token = held && await credential(c as Ctx, held.entity.eid)
  if (!token) {
    throw new Error(
      `no ${BUILD_LOGS} key on this box: connect one (Workers CI read, a user-owned token)`,
    )
  }
  return token
}

/** The build's summary and its last `lines` lines, scrubbed. */
export let buildRead = async (
  reader: Reader,
  uuid: string,
  o: { lines?: number; fetch?: typeof fetch } = {},
): Promise<string[]> => {
  if (!UUID.test(uuid)) {
    throw new CallError('uuid', `${uuid || 'nothing'} is not a build UUID`)
  }
  let log = await buildLog(reader, uuid, { fetch: o.fetch })
  if (typeof log == 'string') throw new Error(`build ${uuid}: ${log}`)
  let { step, reason } = failure(log)
  let last = Math.max(0, o.lines ?? LAST)
  return [
    `build     ${uuid}`,
    `commit    ${commitOf(log) ?? 'unnamed'}`,
    `last step ${step}`,
    `error     ${reason}`,
    `if failed ${deployed({ step, reason })}`,
    `lines     ${log.length}, the last ${Math.min(last, log.length)} below`,
    ...last ? ['', ...log.slice(-last).map(scrub)] : [],
  ]
}
