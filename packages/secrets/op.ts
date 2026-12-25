// Explicit 1Password reads for a person's interactive command, and the
// keeper that writes a key given to the box into 1Password. Runtime
// secret readers (reveal and peek) never start op. A read uses a cleared
// environment, closed stdin, bounded output and the caller's abort signal.
import { command } from '@yaks/process/command'
import { AttemptFailure, call, CallFailed, type Options } from '@yaks/outside'
import { env } from '@yaks/process/env'
import { isNotFound } from '@yaks/file/io'
import { reveal } from './reveal.ts'
import type { Vault } from './vault.ts'

/** Resolve a reference to its value. Injectable, so a test needs no `op`. */
export type OpRead = (reference: string, signal: AbortSignal) => Promise<string>

let MAX_OUT = 65_536

type Env = (name: string) => string | undefined

// All `op` may see of this process's environment: where to find itself, and
// the session a person or a service account signed it into.
let opEnv = (env: Env) => {
  let out: Record<string, string> = {
    PATH: env('PATH') ?? '/usr/local/bin:/usr/bin:/bin',
  }
  for (let name of ['HOME', 'XDG_CONFIG_HOME', 'OP_SERVICE_ACCOUNT_TOKEN']) {
    let value = env(name)
    if (value) out[name] = value
  }
  return out
}

let dec = new TextDecoder()

type OpOutput = { success: boolean; stdout: Uint8Array; stderr: Uint8Array }

let answer = (out: OpOutput): string => {
  if (!out.success) throw new Error('1Password refused the operation')
  return dec.decode(out.stdout.slice(0, MAX_OUT))
}

/** One `op` command with its input on stdin, answered with its output. */
export type OpRun = (args: string[], input?: string) => Promise<OpOutput>

type OpCommand = (
  signal: AbortSignal,
  args: string[],
  input?: string,
) => Promise<OpOutput>

let launched = (environment: Env): OpCommand => async (signal, args, input) => {
  let child = command('op', {
    args,
    clearEnv: true,
    env: opEnv(environment),
    stdin: input == null ? 'null' : 'piped',
    stdout: 'piped',
    stderr: 'piped',
    signal,
  }).spawn()
  let output = child.output()
  if (input == null) return await output
  let w = child.stdin.getWriter()
  let [out] = await Promise.all([
    output,
    w.write(new TextEncoder().encode(input)).then(() => w.close()),
  ])
  return out
}

let unavailable = (out: OpOutput) =>
  /(?:dial tcp |read tcp |write tcp |net\/http: TLS handshake timeout)/.test(
    dec.decode(out.stderr.slice(0, MAX_OUT)),
  )

let readOnly = (args: string[], input?: string) =>
  input == null &&
  (args[0] == 'read' || (args[0] == 'item' && args[1] == 'get'))

/** `op`, run with only the environment it needs. Unknown commands and
 * writes go once, and an input value goes on stdin, not in its arguments. */
export let opRun = (
  environment: Env = env.get,
  outside: Options = {},
  run: OpCommand = launched(environment),
): OpRun =>
async (args, input) => {
  let read = readOnly(args, input)
  try {
    return await call({
      service: '1password',
      name: read ? 'read' : 'write',
      replay: read ? { kind: 'read' } : { kind: 'never' },
      attempts: 2,
      attemptTimeout: 15_000,
      totalTimeout: 30_000,
      retryDelay: () => 250,
      transient: ({ error, response }) =>
        error instanceof DOMException && error.name == 'TimeoutError' ||
        response != null && unavailable(response as OpOutput),
    }, async (signal) => {
      let out = await run(signal, args, input)
      if (!out.success) throw new AttemptFailure({ response: out })
      return out
    }, outside)
  } catch (error) {
    if (!(error instanceof CallFailed) || outside.signal?.aborted) throw error
    let raw = error.raw
    // The keeper alone interprets a missing item. Never throw raw output or
    // raw spawn errors: either can contain an item name or credential.
    if (
      raw && typeof raw == 'object' && 'success' in raw &&
      !unavailable(raw as OpOutput)
    ) {
      return raw as OpOutput
    }
    if (isNotFound(raw)) throw new Error('op is not installed or not on PATH')
    throw new CallFailed(undefined, {
      counted: error.counted,
      message: '1Password command failed',
    })
  }
}

/** `op read`, awaited under the signal it is given. */
export let opRead =
  (environment?: Env, outside: Options = {}): OpRead =>
  async (reference, signal) =>
    answer(
      await opRun(environment, { ...outside, signal })([
        'read',
        '--no-newline',
        reference,
      ]),
    )

/** Where a key goes in 1Password: `<vault>/<item>`, or `<vault>/<item>/<field>`
 * for a field other than an API credential's `credential`. */
let placeOf = (at: string) => {
  let [vault, item, field = 'credential', ...rest] = at.split('/')
  if (!vault || !item || rest.length) {
    throw new Error(
      `a 1Password place is <vault>/<item>[/<field>], with no extra segments`,
    )
  }
  return { vault, item, field }
}

type Item = {
  id?: string
  title?: string
  category?: string
  fields?: { id?: string; label?: string; type?: string; value?: string }[]
}

let itemOf = (json: string): Item => {
  try {
    return JSON.parse(json) as Item
  } catch {
    throw new Error('1Password returned malformed item JSON')
  }
}

/** Keeps a key in 1Password at `<vault>/<item>[/<field>]`: the item's field is
 * set where the item stands, and an API credential item is made where it does
 * not. The value goes to `op` on its stdin, inside an item's JSON, never in
 * its arguments.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let calls: [string[], string | undefined][] = []
 * let run: OpRun = (args, input) => {
 *   calls.push([args, input])
 *   let stuck = args[1] == 'get'
 *   return Promise.resolve({
 *     success: !stuck,
 *     stdout: new Uint8Array(),
 *     stderr: new TextEncoder().encode(stuck ? '"Logs" isn\'t an item' : ''),
 *   })
 * }
 * await opKeep(run)('Shared/Logs', 'k')
 * assertEquals(calls[1][0], ['item', 'create', '--vault', 'Shared', '-'])
 * assertEquals(JSON.parse(calls[1][1]!).fields[0].value, 'k')
 * ```
 */
export let opKeep = (run: OpRun = opRun()) =>
async (
  at: string,
  value: string,
): Promise<void> => {
  let { vault, item, field } = placeOf(at)
  let got = await run([
    'item',
    'get',
    item,
    '--vault',
    vault,
    '--format',
    'json',
  ])
  if (!got.success) {
    let why = dec.decode(got.stderr)
    if (!/isn't an item/.test(why)) answer(got)
    let made: Item = {
      title: item,
      category: 'API_CREDENTIAL',
      fields: [{ id: field, label: field, type: 'CONCEALED', value }],
    }
    answer(
      await run(
        ['item', 'create', '--vault', vault, '-'],
        JSON.stringify(made),
      ),
    )
    return
  }
  let held = itemOf(answer(got))
  let fields = held.fields ?? []
  let at_ = fields.find((f) => f.id == field || f.label == field)
  if (at_) at_.value = value
  else fields.push({ id: field, label: field, type: 'CONCEALED', value })
  answer(
    await run(
      ['item', 'edit', held.id ?? item, '--vault', vault],
      JSON.stringify({ ...held, fields }),
    ),
  )
}

/** The `1password` keeper a host lends (@yaks/host/keepers): {@link opKeep}
 * signed in as the service account whose token is `OP_SERVICE_ACCOUNT_TOKEN`
 * in `vault`, else in the environment, read at each keep. */
export let opKeeper = (vault: Vault, outside: Options = {}) => ({
  keep: async (at: string, value: string): Promise<void> => {
    let token = await reveal(vault, TOKEN)
    if (!token) {
      throw new Error(`${TOKEN} is in neither the vault nor the environment`)
    }
    await opKeep(
      opRun((name) => name == TOKEN ? token : env.get(name), outside),
    )(
      at,
      value,
    )
  },
})

let TOKEN = 'OP_SERVICE_ACCOUNT_TOKEN'
