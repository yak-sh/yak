// Run the same requests at each door, keeping their reports independent.
import { dirname, join } from 'node:path'
import type { CliCommand } from '@yaks/cli/host'
import { isNotFound, readTextFile, writeTextFile } from '@yaks/file/io'
import { eidOf, identityEid } from '@yaks/graph/identity'
import { modelDoc } from '@yaks/model/vocab'
import { line } from '@yaks/query'
import { here, hosted } from '@yaks/harness/local'
import {
  choices,
  connected,
  type ConnectedDoor,
  type Door,
  fingerprint,
  type Offer,
  offeredNames,
  offering,
  type OperatorDoor,
  type Presentation,
  type Sat,
  sit,
} from './feature-run.ts'
import { missRate } from './count.ts'
import { editsIn } from './edit.ts'
import {
  type Ask,
  type Catalogue,
  type Feature,
  featureOf,
  inventory,
  pageOf,
  recall,
  shownOf,
} from './feature.ts'
import { dueAsks, fileMisses, keepWriting } from './feature-writing.ts'

type Run = CliCommand['run']
type Args = Parameters<Run>[0]
type Corpus = { asks: Ask[]; features?: Feature[] }

// The checkout lends its yaks.app fixtures; the trial package need not import
// a platform or depend on a package which uses @yaks/trial itself.
let lentBy = async <T>(file: string): Promise<T> => {
  let root = new URL('../../', import.meta.url)
  let path = new URL(`plugins/yaks-app/${file}`, root)
  try {
    // A command runs from a snapshot of committed files, which holds none of
    // the modules the platform generates.
    let { generate } = await import(
      new URL('bin/workspace-dependencies.ts', root).href
    )
    if (await generate()) {
      throw new Error("The platform's generated modules could not be written")
    }
    return await import(path.href)
  } catch (error) {
    if (
      isNotFound(error) ||
      String(error).includes(`Module not found "${root.href}bin/`) ||
      String(error).includes(`Module not found "${path.href}"`)
    ) {
      throw new Error(
        'Run a yaks.app trial from a yaks checkout, or name a live server: --door connected --url <server>.',
        { cause: error },
      )
    }
    throw error
  }
}

let operator = async (): Promise<OperatorDoor> =>
  (await lentBy<{ operator: () => OperatorDoor }>('feature-operator.ts'))
    .operator()

let connector = async (): Promise<ConnectedDoor> =>
  await (await lentBy<{ connector: () => Promise<ConnectedDoor> }>(
    'feature-connector.ts',
  )).connector()

let report = (
  label: string,
  covered: ReturnType<typeof inventory>['covered'],
  out: (text: string) => void,
) => {
  out(
    `${label}coverage: ${covered.asked} of ${covered.total} declared features have a request`,
  )
  for (let key of covered.missing) out(`${label}no request: ${key}`)
}

let measure = async (
  door: Door,
  corpus: ReturnType<typeof inventory>,
  ask: (
    door: Door,
    ask: Ask,
    keep: (key: string, opening: Presentation | Offer) => void,
  ) => Promise<Sat>,
  args: Args,
  out: (text: string) => void,
  hooks: {
    pick?: (kind: string, asks: Ask[]) => Promise<Ask[]>
    save: (
      kind: string,
      s: Sat,
      opening: Offer | Presentation,
      run: number,
    ) => Promise<string>
  },
) => {
  let kind = door.kind ?? 'connected'
  let keep = new Map<string, Presentation | Offer>()
  let sat: Sat[] = []
  let except = args.except ? new RegExp(String(args.except), 'i') : undefined
  let queue = corpus.asks.filter((a) =>
    (!args.only || a.say.includes(String(args.only))) && !except?.test(a.say)
  )
  if (hooks.pick) queue = await hooks.pick(kind, queue)
  let rows = new Map<Sat, string>()
  let stopped = false
  let work = async () => {
    for (let a = queue.shift(); a && !stopped; a = queue.shift()) {
      for (let n = 0; n < Number(args.runs ?? 2) && !stopped; n++) {
        let s = await ask(door, a, (key, opening) => keep.set(key, opening))
        sat.push(s)
        // Kept as it returns, so a run stopped part way loses nothing.
        let row = await hooks.save(kind, s, keep.get(s.shown)!, n + 1)
        rows.set(s, row)
        out(
          `${kind} ${
            s.incomplete ? 'cut off' : s.missed.length ? 'miss' : 'hit'
          } ${a.say.slice(0, 70)}${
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
  // If the serving roster is ahead of this checkout, report its additions.
  let known = new Set(corpus.features.map((f) => f.key))
  for (let name of new Set(names)) {
    if (!known.has(`tool:${name}`)) out(`${kind} no request: tool:${name}`)
  }
  let tokens = (s: Sat, key: string) => s.usage[key] ?? 0
  let spent = (key: string) => sat.reduce((n, s) => n + tokens(s, key), 0)
  let scored = sat.filter((s) => !s.incomplete)
  let r = recall(
    corpus.features,
    scored.map((s) => ({
      ask: { say: s.say, needs: s.needs },
      actions: choices(s.actions, kind),
      tokens: tokens(s, 'input_tokens') + tokens(s, 'output_tokens'),
    })),
  )
  out(
    `${kind} recall ${args.provider}/${args.model}: ${r.reached} of ${r.needed} features reached over ${
      new Set(scored.map((s) => s.say)).size
    } requests, ${sat.length} sittings (${
      sat.length - scored.length
    } cut off, not scored), ${
      spent('input_tokens') + spent('output_tokens')
    } tokens (${spent('cached_tokens')} read from cache)`,
  )
  let runs = Number(args.runs ?? 2)
  out(
    `${kind}: a miss ends an ask's runs; ${runs} hits in a row still allow up to ${
      Math.round(missRate([runs, runs]) * 100)
    }% to miss`,
  )
  out(
    `${kind} guide reads: ${
      sat.reduce((n, s) => n + s.pagesRead.length, 0)
    } distinct pages per sitting, summed`,
  )
  for (let m of r.missed) {
    out(`${kind} missed: ${m.keys.join(', ')}: ${m.say}`)
  }
  return sat.map((s) => ({
    ...s,
    door: kind,
    model: args.model,
    row: rows.get(s),
  }))
}

let corpusOf = async (args: Args): Promise<ReturnType<typeof inventory>> => {
  let path = String(args.asks)
  let file = JSON.parse(await readTextFile(path)) as Corpus
  let at = String(
    args.catalogue ?? join(dirname(path), 'recall.generated.json'),
  )
  let source = await readTextFile(at).catch((error: unknown) => {
    if (args.catalogue || !isNotFound(error)) throw error
    return undefined
  })
  if (source) return inventory(JSON.parse(source) as Catalogue, file.asks)
  if (!args.url || new URL(String(args.url)).hostname == 'yaks.app') {
    throw new Error(`No declaration catalogue at ${at}. Run deno task content.`)
  }
  // Standalone corpus files can still describe another host's own features.
  let features = new Map((file.features ?? []).map((f) => [f.key, f]))
  for (let key of file.asks.flatMap((a) => a.needs)) {
    if (!features.has(key)) features.set(key, featureOf(key))
  }
  return inventory(
    { features: [...features.values()], guideAsks: [] },
    file.asks,
  )
}

export let featureCommand: Run = async (args, host, context) => {
  let corpus = await corpusOf(args)
  report('', corpus.covered, context.out)
  if (args.coverage) return 0
  if (!args.provider || !args.model) {
    throw new Error(
      'Name --provider and --model to run sittings, or use --coverage',
    )
  }
  let provider = String(args.provider)
  let name = String(args.model)
  let edits = (await editsIn(args, readTextFile)).flat()
  let selected = args.door ??
    (edits.length ||
        args.url && new URL(String(args.url)).hostname != 'yaks.app'
      ? 'connected'
      : 'both')
  if (edits.length && selected != 'connected') {
    throw new Error(
      '--leave and --replace edit the connector: --door connected',
    )
  }
  if (edits.length && args.file != null) {
    throw new Error('A miss under an edit is no miss of ours: leave out --file')
  }
  for (let { part } of edits) {
    if (!part.startsWith('guide:') || !Object.keys(corpus.texts).length) {
      continue
    }
    let page = pageOf(part.slice('guide:'.length))
    if (!Object.hasOwn(corpus.texts, page)) {
      throw new Error(`There is no guide page ${page}`)
    }
  }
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
      let { waitedOn } = await import('@yaks/session/who')
      let realtime = await waitedOn(
        host.graph,
        context.via,
        args.force === true,
      )
      let sign = () =>
        lent.account?.({
          provider: identityEid('provider', [provider]),
          model: name,
          ...realtime ? { realtime } : {},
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
    let [knownModel] = await host.graph.read(
      line`.model.name=${name} .limit=1 .fields=entity.eid`,
    )
    let modelId = knownModel?.entity.eid ?? eidOf(modelDoc, 'model')(name)
    let results: unknown[] = []
    let asked = new Map(corpus.asks.map((a) => [a.say, a]))
    // What every sitting at the open door is shown before its request: the
    // connector's instructions. A change there makes every request due.
    let opening = ''
    let hashOf = (a: Ask, read: readonly string[]) =>
      fingerprint([opening, ...shownOf(a, read, corpus)])
    let project = args.file == null
      ? undefined
      : (await host.graph.address([String(args.file)])).get(
        String(args.file),
      ) ?? String(args.file)
    // One open task per feature missed at a door, filed as its sitting
    // returns: a run a plan limit stops has still told of what it saw.
    let filing = Promise.resolve()
    let hooks: Parameters<typeof measure>[5] = {
      // Asks whose features read differently than at their last sitting at
      // this door on this model, then those never sat or sat longest ago.
      pick: (kind, asks) =>
        args.due == null
          ? Promise.resolve(asks)
          : dueAsks(host.graph, kind, modelId, asks, hashOf, Number(args.due)),
      save: async (door, s, offer, run) => {
        let eid = await keepWriting(host.graph, s, offer, {
          door,
          model: modelId,
          ...knownModel ? {} : { modelName: name },
          run,
          hash: await hashOf(asked.get(s.say) ?? s, s.pagesRead),
          at: new Date().toISOString(),
        })
        // One at a time, so two misses of one feature file one task.
        if (project) {
          await (filing = filing.then(async () => {
            for (
              let feature of await fileMisses(host.graph, s, {
                door,
                model: name,
                sitting: eid,
                project,
              })
            ) context.out(`${door} filed: ${feature}`)
          }))
        }
        return eid
      },
    }
    let doors = [
      ...selected == 'operator'
        ? []
        : [() =>
          args.url
            ? connected(String(args.url), String(args.as ?? 'checks'))
            : connector()],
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
          edits,
        )
        if (offer) {
          context.out(
            `connected tool loading: ${offer.loading} (${offer.shown})`,
          )
        }
        if (offer?.edited) {
          for (let e of edits) {
            context.out(
              `connected ${e.with == null ? 'without' : 'with new'} ${e.part}`,
            )
          }
        }
        // An edited offer is another text, so its sittings never stand for
        // the door's own.
        opening = offer
          ? await fingerprint(offer.edited ? offer : offer.instructions)
          : ''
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
            provider,
            name,
            model,
            requests: Number(
              args.requests ?? (door.kind == 'operator' ? 48 : 24),
            ),
            effort: args.effort == null ? undefined : String(args.effort),
            signal: host.stopping,
          })
        let sat = await measure(door, corpus, ask, args, context.out, hooks)
        results.push(...sat)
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
