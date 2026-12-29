// `yak vault restore|open|check`: what a person holding an export's age
// identity does with it (@yaks/secrets/export). The identity and any other
// secret are typed or piped here and never an argument, and nothing here
// prints a value.
import type { CliCommand } from '@yaks/cli/host'
import { type Result, saidBy } from '@yaks/cli'
import { d1Over } from '@yaks/cloudflare/d1'
import { d1Vault, vaultKey } from '@yaks/d1'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { sealed, type Vault } from '@yaks/secrets'
import { type Export, opened, restored } from '@yaks/secrets/export'
import { holds, keyed, refusesKey } from './answers.ts'
import { owning } from './auth_command.ts'
import { connect, need } from './connections.ts'
import {
  chosen,
  fieldsIn,
  type Key,
  keysIn,
  signIn,
  trying,
} from './exported.ts'
import { CONNECTION, INTEGRATION } from './identity.ts'
import { type Integration, known, seeds } from './integrations.ts'
import { limitCalls } from './limits.ts'

let comp = (b: Bundle, name: string) => (b[name] ?? {}) as Comp

type Run = CliCommand['run']
type Host = Parameters<Run>[1]
type Context = Parameters<Run>[2]

// Each secret in turn: a hidden prompt at a terminal, else the next line of
// stdin. An identity file's comment lines are passed over.
let asking = ({ reads }: Context) => {
  let lines: string[] | undefined
  return async (what: string): Promise<string> => {
    let said = reads.hidden
      ? await reads.hidden(`Paste ${what} and press Enter (input hidden):`)
      : (lines ??= (await reads.stdin()).split('\n').map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))).shift()
    if (said?.trim()) return said.trim()
    throw new Refused(`No ${what} given: paste it at the prompt, or pipe it in`)
  }
}

let IDENTITY = 'age identity (AGE-SECRET-KEY-…)'

let refusing = (file: string) => (e: unknown): never => {
  throw new Refused(`${file} did not open: ${(e as Error).message}`)
}

let reading = async (
  args: Record<string, unknown>,
  context: Context,
): Promise<Export> => {
  let file = String(args.file)
  let text = await context.reads.file(file)
  return await opened(text, await asking(context)(IDENTITY))
    .catch(refusing(file))
}

let ADDRESS = /^([0-9a-f]{32})\/([0-9a-f-]{36})$/

// The vault an export goes back into, and what to call it.
let target = async (
  d1: unknown,
  host: Host,
  ask: (what: string) => Promise<string>,
): Promise<{ vault: Vault; called: string }> => {
  if (d1 == null) return { vault: host.vault, called: "this box's vault" }
  let [, account, database] = ADDRESS.exec(String(d1)) ?? []
  if (!database) {
    throw new Refused(
      '--d1 is <account id>/<database id>, as Cloudflare says them',
    )
  }
  let key = await vaultKey(await ask('VAULT_KEY')).catch(() => undefined)
  if ((key?.algorithm as AesKeyAlgorithm | undefined)?.length != 256) {
    throw new Refused(
      'VAULT_KEY is 32 bytes in base64: openssl rand -base64 32',
    )
  }
  let token = await ask('Cloudflare token')
  return {
    vault: d1Vault(
      d1Over({ account, database, token, fetch: host.fetch }),
      key!,
    ),
    called: `the vault in D1 database ${database}`,
  }
}

// The secrets an export holds that its host was started with.
let workerNames = (whole: Export) => Object.keys(whole.worker ?? {}).sort()

export let restore: Run = async (args, host, context) => {
  let file = String(args.file)
  let text = await context.reads.file(file)
  let ask = asking(context)
  let identity = await ask(IDENTITY)
  let whole = await opened(text, identity).catch(refusing(file))
  let { vault, called } = await target(args.d1, host, ask)
  let had
  try {
    had = await vault.all()
  } catch (e) {
    if ((e as Error).name != 'OperationError') throw e
    throw new Refused(
      `${called} holds secrets another key encrypted. Restore into a new database.`,
    )
  }
  // Only a salt can break what the vault already answers for: one space's
  // export has none, and adds to it. A restore that stopped partway left only
  // what the export holds.
  let ours = new Set(whole.secrets.map(([eid]) => eid))
  let others = keysIn(had).filter((k) => !ours.has(k.eid)).length
  // A key kept since the export was made, rotated or replaced, would go back
  // to the value the export holds.
  let theirs = new Map(whole.secrets)
  let newer = had.filter(([eid, s]) => {
    let t = theirs.get(eid)
    return t && (t.handle != s.handle || t.value != s.value)
  }).length
  if (newer && !args.replace) {
    throw new Refused(
      `${called} keeps ${newer} ${
        newer == 1 ? 'key' : 'keys'
      } changed since this export was made. ` +
        'Restoring would put back the values the export holds. Restore into ' +
        'an empty vault, or say --replace.',
    )
  }
  if (whole.salt && others && !args.replace) {
    throw new Refused(
      `${called} already keeps ${others} ${
        others == 1 ? 'key' : 'keys'
      } this export does not hold. ` +
        'Restoring replaces its salt, so every sentinel handed out from it ' +
        'would stop working. Restore into an empty vault, or say --replace.',
    )
  }
  await restored(vault, text, identity)
  let names = keysIn(whole.secrets).map((k) => k.name)
  context.out(
    [
      `Restored the export of ${whole.at} into ${called}: ${names.length} keys.`,
      ...names.map((n) => `  ${n}`),
      ...workerNames(whole).length
        ? [
          `Not restored, since no vault keeps them: the Worker's own secrets, ${
            workerNames(whole).join(', ')
          }. Read them with the age command and set each on the Worker.`,
        ]
        : [],
    ].join('\n'),
  )
  return 0
}

// The local integration a key would go through, once it is known to send the
// key nowhere it was not given for.
let through = async (host: Host, k: Key): Promise<Integration | undefined> => {
  if (!k.given) {
    throw new Refused(`The export does not say which service ${k.name} is for`)
  }
  let i = await known(host.graph.read, k.name)
  if (signIn(k.value) || i && !keyed(i)) {
    throw new Refused(
      `${k.name} is a sign-in, not a key: sign in again with yak auth ${k.name}`,
    )
  }
  let ours = seeds().find((s) => s.name == k.name)?.hosts ?? []
  let strange = (i?.hosts ?? []).filter((h) =>
    !k.given!.hosts.includes(h) && !ours.includes(h)
  )
  if (strange.length) {
    throw new Refused(
      `${k.name} on this box sends its key to ${strange.join(', ')}, which ` +
        'this key was not given for',
    )
  }
  return i
}

let keepConnection = async (host: Host, owner: Eid, k: Key) => {
  // Read again: an earlier key may have made the integration.
  let i = await known(host.graph.read, k.name)
  let several = i ? (i.fields?.length ?? 0) > 1 : !!fieldsIn(k.value)
  let fields = several ? fieldsIn(k.value) : undefined
  let [b] = await host.graph.apply(
    await need(host.graph.read, {
      owner,
      integration: k.name,
      ...i?.hosts?.length ? {} : { hosts: k.given!.hosts },
      ...!i && fields
        ? {
          fields: Object.keys(fields).map((name) => ({ name, label: name })),
        }
        : {},
    }),
  )
  let c = {
    graph: {
      read: host.graph.read,
      apply: (rows: Bundle[]) => host.graph.apply(rows, { trusted: true }),
    },
    vault: host.vault,
  }
  // Before the key arrives, so it is never held without its limit.
  if (k.calls) await limitCalls(c, b.entity.eid, k.calls)
  await connect(
    { graph: host.graph, vault: host.vault },
    b.entity.eid,
    fields ? { fields } : { key: k.value! },
  )
}

export let open: Run = async (args, host, context) => {
  let names = (args.only as string[]).flatMap((n) => n.split(','))
    .map((n) => n.trim()).filter(Boolean)
  if (!names.length) throw new Refused('--only names the keys to open')
  let owner = await owning(host)
  let keys = chosen(keysIn((await reading(args, context)).secrets), names)
  // Whatever could refuse is asked before any key is kept.
  let here = new Set((await host.vault.all()).map(([, s]) => s.name))
  // `yak secret remove <name>`, said below, takes every key of that name.
  let connected = new Set(
    (await host.graph.read('.connection&.secret.value&*'))
      .filter((b) => comp(b, CONNECTION).owner == owner)
      .map((b) => comp(b, CONNECTION).integration),
  )
  for (let k of keys) {
    if (!k.value) throw new Refused(`The export holds no value for ${k.name}`)
    if (k.connection ? connected.has(k.name) : here.has(k.secret)) {
      throw new Refused(`This box's vault already keeps ${k.name}`)
    }
    if (k.connection) await through(host, k)
  }
  for (let k of keys) {
    if (k.connection) await keepConnection(host, owner, k)
    else await host.graph.apply([sealed(k.secret, k.value!)])
  }
  context.out(
    [
      "Kept in this box's vault. Replace each one at its service once yaks.app is back, then remove it here:",
      ...keys.map((k) =>
        k.connection
          ? `  ${k.name}: yak secret remove ${k.name}`
          : `  ${k.name}`
      ),
    ].join('\n'),
  )
  return 0
}

/** The keys kept now, by entity id, and what the graph says of them. */
type Live = {
  names: Map<Eid, string>
  rows: Map<Eid, Bundle>
  integrations: Map<string, Integration>
}

let livingIn = (rows: Bundle[]): Live => {
  let connections = rows.filter((b) => b[CONNECTION] && holds(b))
  return {
    names: new Map(connections.map((b) => {
      let { integration, account } = comp(b, CONNECTION)
      return [
        b.entity.eid,
        account ? `${integration} (${account})` : String(integration),
      ]
    })),
    rows: new Map(connections.map((b) => [b.entity.eid, b])),
    integrations: new Map(
      rows.filter((b) => b[INTEGRATION]).map((b) => {
        let i = b[INTEGRATION] as Integration
        return [i.name, i]
      }),
    ),
  }
}

let onSpace = async (space: string, context: Context): Promise<Live> => {
  let answer = await context.ask('tools/call', {
    name: 'store_connection_list',
    arguments: { space },
  }) as Result
  if (answer.isError) throw new Refused(saidBy(answer).text)
  let rows = (answer.structuredContent as { result?: Bundle[] } | undefined)
    ?.result
  if (!Array.isArray(rows)) {
    throw new Error('store_connection_list answered no connections')
  }
  return livingIn(rows)
}

let onBox = async (host: Host): Promise<Live> => {
  let live = livingIn([
    ...await host.graph.read('.connection&*'),
    ...await host.graph.read('.integration'),
  ])
  return {
    ...live,
    names: new Map(
      keysIn(await host.vault.all()).map((
        k,
      ) => [k.eid, live.names.get(k.eid) ?? k.name]),
    ),
  }
}

// What a key's check came to, in words; undefined where it has none.
let tried = async (req: Request | undefined, go: typeof fetch) => {
  if (!req) return
  try {
    let res = await go(req)
    await res.body?.cancel()
    return res.ok
      ? 'works'
      : refusesKey(res.status, true)
      ? `refused (${res.status})`
      : `its check answered ${res.status}`
  } catch {
    return 'its service could not be reached'
  }
}

export let check: Run = async (args, host, context) => {
  let whole = await reading(args, context)
  let space = args.space == null ? undefined : String(args.space)
  let live = space ? await onSpace(space, context) : await onBox(host)
  let all = keysIn(whole.secrets)
  // A space lists its connections; what else its vault keeps, nothing lists.
  let keys = all.filter((k) => !space || k.connection)
  let held = new Set(keys.map((k) => k.eid))
  let named = (k: Key) => live.names.get(k.eid) ?? k.name
  let missing = [...live.names].filter(([eid]) => !held.has(eid))
    .map(([, name]) => name).sort()
  let results = await Promise.all(
    keys.map(async (k) => ({
      name: named(k),
      said: await tried(
        trying(k, live.integrations.get(k.name), live.rows.get(k.eid)),
        host.fetch ?? fetch,
      ),
    })),
  )
  let bad = results.filter((r) => r.said && r.said != 'works')
  let list = (title: string, names: string[]) =>
    names.length ? [`${title}: ${names.join(', ')}`] : []
  context.out(
    [
      `The export of ${whole.at} opens. It holds ${all.length} keys.`,
      ...list('Missing from the export', missing),
      ...list(
        'In the export and no longer kept',
        keys.filter((k) => !live.names.has(k.eid)).map(named),
      ),
      ...list(
        'In both',
        keys.filter((k) => live.names.has(k.eid)).map(named),
      ),
      ...list(
        'In the export, with nothing to compare them with',
        all.filter((k) => !keys.includes(k)).map((k) => k.name),
      ),
      ...list("The Worker's own secrets", workerNames(whole)),
      ...list(
        'Checked, and works',
        results.filter((r) => r.said == 'works').map((r) => r.name),
      ),
      ...bad.map((r) => `Checked, and failed: ${r.name}, ${r.said}`),
      ...list(
        'No check to run',
        results.filter((r) => !r.said).map((r) => r.name),
      ),
    ].join('\n'),
  )
  return missing.length || bad.length ? 1 : 0
}
