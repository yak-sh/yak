// An OAuth client, a broker's key, or a key for a space's connection, copied
// explicitly from 1Password by the person at a terminal. These commands are never a stored call a server can
// replay.
import type { CliCommand } from '@yaks/cli/host'
import { isOpRef } from '@yaks/secrets'
import { type OpRead, opRead } from '@yaks/secrets/op'
import { CallError } from '@yaks/tools/errors'
import { account } from './account.ts'
import {
  connectionPress,
  keepBroker,
  keepClient,
  renewing,
  storeQuery,
  zone,
} from './api.ts'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Bundle } from '@yaks/graph'

export let client = (read?: OpRead): CliCommand['run'] =>
async (
  args,
  host,
  context,
) => {
  let get = read ?? opRead(undefined, { observe: host.observed })
  let name = String(args.name)
  let refs = {
    id: String(args.id),
    secret: args.secret as string | undefined,
    bot: args.bot as string | undefined,
    signing: args.signing as string | undefined,
    key: args.key as string | undefined,
    kid: args.kid as string | undefined,
    issuer: args.issuer as string | undefined,
  }
  for (let [arg, ref] of Object.entries(refs)) {
    if (ref != null && !isOpRef(ref)) {
      throw new CallError(arg, 'an op:// reference, never the value itself')
    }
  }
  let signs = [refs.key, refs.kid, refs.issuer].filter(Boolean).length
  if (signs && signs < 3) {
    throw new CallError('key', '--key, --kid and --issuer go together')
  }
  try {
    let at = await account(host)(args.as as string | undefined ?? context.as)
    let signal = AbortSignal.timeout(10_000)
    let got = (ref?: string) => ref ? get(ref, signal) : undefined
    let [id, secret, bot, signing, pem, kid, issuer] = await Promise.all(
      [
        refs.id,
        refs.secret,
        refs.bot,
        refs.signing,
        refs.key,
        refs.kid,
        refs.issuer,
      ]
        .map(got),
    )
    await keepClient(at.bearer, name, {
      id: id!,
      ...secret ? { secret } : {},
      ...bot ? { bot } : {},
      ...signing ? { signing } : {},
      ...pem ? { key: { id: kid!, issuer: issuer!, pem } } : {},
    })
    context.out(`kept the ${name} OAuth client on ${zone()}`)
    return 0
  } finally {
    renewing(() => {})
  }
}

export let broker = (read?: OpRead): CliCommand['run'] =>
async (
  args,
  host,
  context,
) => {
  let get = read ?? opRead(undefined, { observe: host.observed })
  let name = String(args.name)
  let ref = String(args.key)
  if (!isOpRef(ref)) {
    throw new CallError('key', 'an op:// reference, never the value itself')
  }
  try {
    let at = await account(host)(args.as as string | undefined ?? context.as)
    await keepBroker(
      at.bearer,
      name,
      await get(ref, AbortSignal.timeout(10_000)),
    )
    context.out(`kept the ${name} broker's key on ${zone()}`)
    return 0
  } finally {
    renewing(() => {})
  }
}

// A connection's owner, a space or a person, read from the directory: an
// entity reference arrives as its eid or as `{ eid, name }`.
let ownerOf = (rows: Bundle[], eid: string) => {
  let owner = (rows.find((b) => b.entity.eid == eid)?.connection as
    | { owner?: string | { eid: string } }
    | undefined)?.owner
  return typeof owner == 'object' ? owner?.eid : owner
}

/** A key for a connection someone asked for (store_connection_need lists it
 * with store_connection_list), saved as its space's Connections page saves a
 * pasted one. Each value is an op:// reference read here and never printed. */
export let key = (read?: OpRead): CliCommand['run'] =>
async (
  args,
  host,
  context,
) => {
  let get = read ?? opRead(undefined, { observe: host.observed })
  let connection = String(args.connection)
  let refs: Record<string, string> = args.fields
    ? JSON.parse(String(args.fields))
    : { key: String(args.key ?? '') }
  for (let [name, ref] of Object.entries(refs)) {
    if (!isOpRef(ref)) {
      throw new CallError(name, 'an op:// reference, never the value itself')
    }
  }
  try {
    let at = await account(host)(args.as as string | undefined ?? context.as)
    let space = ownerOf(
      await storeQuery(at.bearer, PLATFORM_STORE, [
        `.entity.eid=${connection}`,
        '.connection',
      ]) as Bundle[],
      connection,
    )
    if (!space) {
      throw new CallError('connection', `no connection ${connection}`)
    }
    let signal = AbortSignal.timeout(10_000)
    let form: Record<string, string> = { do: 'key', connection }
    for (let [name, ref] of Object.entries(refs)) {
      form[args.fields ? `key.${name}` : 'key'] = await get(ref, signal)
    }
    let said = await connectionPress(at.session ?? at.bearer, space, form)
    context.out(`${connection} on ${zone()}: ${said}`)
    return 0
  } finally {
    renewing(() => {})
  }
}
