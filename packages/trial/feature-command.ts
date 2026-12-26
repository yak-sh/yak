// Run the same requests at each door, keeping their reports independent.
import type { CliCommand } from '@yaks/cli/host'
import { isNotFound, readTextFile, writeTextFile } from '@yaks/file/io'
import { identityEid } from '@yaks/graph/identity'
import { here, hosted } from '@yaks/harness/local'
import {
  choices,
  connected,
  type Door,
  type Offer,
  offeredNames,
  offering,
  type OperatorDoor,
  type Presentation,
  type Sat,
  sit,
} from './feature-run.ts'
import {
  type Ask,
  coverage,
  type Feature,
  featureOf,
  recall,
} from './feature.ts'

type Run = CliCommand['run']
type Args = Parameters<Run>[0]
type Corpus = { asks: Ask[]; features?: Feature[] }

let operator = async (): Promise<OperatorDoor> => {
  // The checkout lends its Operator fixture; the trial package need not
  // import a platform or depend on a package which uses @yaks/trial itself.
  let path = new URL(
    '../../plugins/yaks-app/feature-operator.ts',
    import.meta.url,
  )
  let fixture: { operator: () => OperatorDoor }
  try {
    fixture = await import(path.href)
  } catch (error) {
    if (
      isNotFound(error) ||
      String(error).includes(`Module not found "${path.href}"`)
    ) {
      throw new Error(
        'Run the Operator trial from a yaks checkout, or use --door connected.',
        { cause: error },
      )
    }
    throw error
  }
  return fixture.operator()
}

/** Coverage is measured against the offer of this door, not another door's. */
let doorCoverage = (file: Corpus, names: readonly string[]) => {
  let declared = new Map(
    names.map((name) => [`tool:${name}`, featureOf(`tool:${name}`)]),
  )
  for (let feature of file.features ?? []) declared.set(feature.key, feature)
  return coverage([...declared.values()], file.asks)
}

let measure = async (
  door: Door,
  file: Corpus,
  ask: (
    door: Door,
    ask: Ask,
    keep: (key: string, opening: Presentation | Offer) => void,
  ) => Promise<Sat>,
  args: Args,
  out: (text: string) => void,
) => {
  let kind = door.kind ?? 'connected'
  let keep = new Map<string, Presentation | Offer>()
  let sat: Sat[] = []
  let queue = file.asks.filter((a) =>
    !args.only || a.say.includes(String(args.only))
  )
  let count = queue.length
  let stopped = false
  let work = async () => {
    for (let a = queue.shift(); a && !stopped; a = queue.shift()) {
      for (let n = 0; n < Number(args.runs ?? 2) && !stopped; n++) {
        let s = await ask(door, a, (key, opening) => keep.set(key, opening))
        sat.push(s)
        out(
          `${kind} ${s.missed.length ? 'miss' : 'hit'} ${a.say.slice(0, 70)}${
            s.missed.length ? `: ${s.missed.join(', ')}` : ''
          } (${s.actions.map((a) => a.name).join(' ')})`,
        )
        if (s.missed.length) break
      }
    }
  }
  // Finish outstanding sittings before releasing their tools or provider.
  let done = await Promise.allSettled(
    Array.from(
      { length: Number(args.jobs ?? 3) },
      () =>
        work().catch((error) => {
          stopped = true
          throw error
        }),
    ),
  )
  let failure = done.find((r) => r.status == 'rejected')
  if (failure) throw failure.reason
  let names = door.kind == 'operator'
    ? [...keep.values()].flatMap(offeredNames)
    : door.tools.map((t) => t.name)
  let covered = doorCoverage(file, names)
  if (sat.length || kind == 'connected') {
    out(
      `${kind} coverage: ${covered.asked} of ${covered.total} declared features have a request`,
    )
  }
  let tokens = (s: Sat, key: string) => s.usage[key] ?? 0
  let r = recall(
    featuresOf(file),
    sat.map((s) => ({
      ask: { say: s.say, needs: s.needs },
      actions: choices(s.actions, kind),
      tokens: tokens(s, 'input_tokens') + tokens(s, 'output_tokens'),
    })),
  )
  out(
    `${kind} recall ${args.provider}/${args.model}: ${r.reached} of ${r.needed} features reached over ${count} requests, ${sat.length} sittings, ${r.tokens} tokens (${
      sat.reduce((n, s) => n + tokens(s, 'cached_tokens'), 0)
    } read from cache)`,
  )
  for (let m of r.missed) {
    out(`${kind} missed: ${m.keys.join(', ')}: ${m.say}`)
  }
  if (args.out) {
    for (let [key, opening] of keep) {
      await writeTextFile(`${args.out}.${key}.json`, JSON.stringify(opening))
    }
  }
  return sat.map((s) => ({ ...s, door: kind, model: args.model }))
}

let featuresOf = (file: Corpus) => {
  let features = new Map(
    file.asks.flatMap((a) => a.needs).map((key) => [key, featureOf(key)]),
  )
  for (let feature of file.features ?? []) features.set(feature.key, feature)
  return [...features.values()]
}

export let featureCommand: Run = async (args, host, context) => {
  let file = JSON.parse(await readTextFile(String(args.asks))) as Corpus
  let provider = String(args.provider)
  let name = String(args.model)
  let selected = args.door ??
    (args.url && new URL(String(args.url)).hostname != 'yaks.app'
      ? 'connected'
      : 'both')
  let { lent } = await here(hosted(host))
  try {
    let transport = lent.providers?.[provider]
    if (!transport) throw new Error(`no configured provider ${provider}`)
    let subscription = transport.subscription
    if (selected != 'connected' && !subscription) {
      throw new Error(
        'The Operator trial needs a subscription provider (codex or claude).',
      )
    }
    let model = transport
    if (subscription) {
      let sign = () =>
        lent.account?.({
          provider: identityEid('provider', [provider]),
          model: name,
        })
      let signed = await sign()
      if (!signed?.home || signed.spent) {
        throw new Error(
          signed?.spent ?? `No ${provider} subscription account is available.`,
        )
      }
      model = Object.assign(
        async (req: Parameters<typeof transport>[0]) => {
          let current = await sign()
          if (current?.spent || !current?.home) {
            throw new Error(
              current?.spent ??
                `No ${provider} subscription account is available.`,
            )
          }
          return await subscription.model({
            ...req,
            account: current.home,
            web: false,
          })
        },
        { toolSearch: subscription.model.toolSearch },
      )
    }
    let features = featuresOf(file)
    let results: unknown[] = []
    let doors = [
      ...selected == 'operator' ? [] : [() =>
        connected(
          String(args.url ?? 'https://yaks.app/mcp'),
          String(args.as ?? 'checks'),
        )],
      ...selected == 'connected' ? [] : [operator],
    ]
    for (let open of doors) {
      let door = await open()
      try {
        let offer = door.kind == 'operator' ? undefined : await offering(
          door,
          args.tool_loading == 'upfront' ? 'upfront' : 'deferred',
          model,
          provider,
        )
        if (offer) {
          context.out(
            `connected tool loading: ${offer.loading} (${offer.shown})`,
          )
        }
        let ask = (
          door: Door,
          ask: Ask,
          keep: (key: string, opening: Presentation | Offer) => void,
        ) =>
          sit({
            door,
            offer,
            ask,
            keep,
            features,
            provider,
            name,
            model,
            requests: Number(args.requests ?? 4),
            effort: args.effort == null ? undefined : String(args.effort),
            signal: host.stopping,
          })
        results.push(...await measure(door, file, ask, args, context.out))
      } finally {
        if (door.kind != 'operator') await door.close()
      }
    }
    if (args.out) {
      await writeTextFile(
        String(args.out),
        results.map((s) => JSON.stringify(s)).join('\n') + '\n',
      )
    }
    return 0
  } finally {
    await lent.release?.()
  }
}
