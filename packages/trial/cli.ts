// The trial commands a person types. `yak trial score` scores every context
// case the graph holds under a variant (./moment.ts); `yak trial load` reads a
// skill round's file into rows, `yak trial run` asks the writers and judges
// the round still owes (./run.ts) and `yak trial drop` removes a round
// (./round.ts). Each only hands the work the host's graph and what it read
// from this machine.
import type { CliCommand } from '@yaks/cli/host'
import type { Bundle, Eid } from '@yaks/graph'

let round = {
  type: 'string',
  description: 'the round: the key it was loaded under, its id or its eid',
}

type Host = Parameters<CliCommand['run']>[1]

/** A persona as worn, its text, and its id with a hash of that text
 * (`N-1@6c20ed0e`): the version a round's variants are keyed by, so a later
 * round never rewrites an earlier one's. */
let wornAs = async (host: Host, said: string) => {
  let { voice, wear } = await import('@yaks/persona')
  let eid = (await host.graph.address([said])).get(said) ?? said
  let worn = await wear(host.storage, host.vocab)(eid)
  if (!worn) throw new Error(`no persona is ${said}`)
  let say = voice(host.vocab)
  let text = say(worn)
  let hash = new Uint8Array(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
  )
  let version = `${said}@${
    [...hash.slice(0, 4)].map((b) => b.toString(16).padStart(2, '0')).join('')
  }`
  return { eid, worn, say, text, version }
}

let passes = {
  type: 'integer',
  minimum: 1,
  description:
    'the passes with no miss that count as passing (default 16); one miss is a miss',
}
let passesOf = (args: Record<string, unknown>) =>
  args.passes == null ? undefined : Number(args.passes)

/** Names what a trial read answers with: a case by its key, another row by its
 * id and title, and a part that is no row (`tool:role_set`) as it is said. */
let namer = async (host: Host, words: string[]) => {
  let { human } = await import('@yaks/id')
  let id = human(host.vocab)
  let eids = [...new Set(words)].filter((w) => !w.includes(':'))
  let rows = eids.length ? await host.graph.get(eids) : []
  let names = new Map(
    rows.filter((b) => b).map((b) => {
      let key = String((b.alias as { name?: unknown } | undefined)?.name ?? '')
      let title = (b.doc as { title?: string } | undefined)?.title
      return [
        b.entity.eid,
        b.case && key.startsWith('case:')
          ? key.slice('case:'.length)
          : [id(b), title].filter(Boolean).join(' '),
      ]
    }),
  )
  return (word: string) => names.get(word) ?? word
}

let words = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v == null ? [] : [v]).flatMap((r) =>
    String(r).split(',')
  )

export let commands: CliCommand[] = [{
  name: 'trial_score',
  noun: 'trial',
  verb: 'score',
  title: 'Score every miss under a persona',
  description:
    "Score every miss in the graph under a persona (by default the one each session wore): writes trial{case, variant, asked, unasked, tokens} and prints the tally. With `arrive`, each case wears its own session's persona and the doors named add to it (@yaks/trial/arrive), and the rows are written under the persona `under` names.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      variant: { type: 'string', description: 'persona eid to score' },
      under: {
        type: 'string',
        description:
          'with arrive: the persona the rows are written under, which says what the doors add',
      },
      arrive: {
        type: 'array',
        items: {
          enum: [
            'beside',
            'related',
            'said',
            'open',
            'entry',
            'call',
            'reply',
            'theirs',
            'carried',
            'kept',
            'standing',
            'missed',
            'helpers',
          ],
        },
        description:
          "doors that add to the persona: beside (the prompt recall beside the person's words), related (the related list beside a write's hits), said (the person's earlier words and answered decisions beside each thing the session wrote), open (what is open with the person at start), or the resources nearest the agent's own words once: entry (its erring entry), call (its last tool call), reply (its last reply or reasoning); or by link: theirs (the person's comments and answers of the day on what the window names), carried (after a compaction, the person's words to the session in the day before it and the tasks it filed quoting them), kept (carried, listing every memory the session saved in the day, whoever wrote the row), standing (at start, who the person is and the notices that came more than once in the day to the session or its parent), missed (at start and after a compaction, the person's corrections of the week that wear a miss, in their words), helpers (at start and after a compaction, the tasks descendants filed since the previous start or compaction)",
      },
      floor: {
        type: 'number',
        description:
          "with beside: the similarity a memory or decision must reach; with said: the similarity the person's words must reach (default the live ones); with entry, call or reply: the similarity a resource must reach (default none)",
      },
      few: {
        type: 'integer',
        minimum: 1,
        description:
          'with entry, call or reply: how many resources are listed (default 4)',
      },
    },
  },
  positional: ['variant'],
  run: async (args, host, context) => {
    let { cases, run } = await import('./moment.ts')
    let { tally } = await import('./mod.ts')
    if (!host.search) throw new Error('this graph has no search')
    let doors = Array.isArray(args.arrive) ? args.arrive.map(String) : []
    let variant: Parameters<typeof run>[4] = typeof args.variant == 'string'
      ? args.variant
      : undefined
    if (doors.length) {
      if (typeof args.under != 'string') {
        throw new Error(
          'arrive needs `under`: the persona to write the rows under',
        )
      }
      let arrive = await import('./arrive.ts')
      let said = host.config.person
      let person = said
        ? (await host.graph.address([said])).get(said) ?? said
        : undefined
      if (
        doors.some((d) =>
          [
            'beside',
            'said',
            'open',
            'theirs',
            'carried',
            'kept',
            'standing',
            'missed',
          ]
            .includes(d)
        ) && !person
      ) {
        throw new Error(
          'beside, said, open, theirs, carried, kept, standing and missed need the config to name its person',
        )
      }
      let floor = typeof args.floor == 'number' ? args.floor : undefined
      let few = typeof args.few == 'number' ? args.few : undefined
      let drafted = (key: 'entry' | 'call' | 'reply') => () => {
        if (!host.meaning) {
          throw new Error('this graph has no search by meaning')
        }
        return arrive.drafted(host.graph, host.meaning, { key, few, floor })
      }
      let made = {
        beside: () =>
          arrive.beside(host.graph, {
            person: person!,
            meaning: host.meaning,
            floor,
          }),
        related: () => arrive.related(host.graph),
        said: () =>
          arrive.said(host.graph, {
            person: person!,
            meaning: host.meaning,
            floor,
          }),
        open: () => arrive.open(person!),
        entry: drafted('entry'),
        call: drafted('call'),
        reply: drafted('reply'),
        theirs: () => arrive.theirs(person!),
        carried: () => arrive.carried(person!),
        kept: () => arrive.carried(person!, { anyone: true }),
        standing: () => arrive.standing(person!),
        missed: () => arrive.missed(person!),
        helpers: () => arrive.helpers,
      }
      let [as] = [...(await host.graph.address([args.under])).values()]
      variant = {
        as: as ?? args.under,
        arrivals: doors.map((d) => made[d as keyof typeof made]()),
      }
    }
    let all = await cases(host.storage)
    let rows = []
    for (let c of all) {
      let row = await run(host.storage, host.vocab, host.search, c, variant)
      if (row) rows.push(row)
    }
    if (rows.length) await host.graph.apply(rows)
    context.out(JSON.stringify(tally(rows, all), null, 2))
    return 0
  },
}, {
  name: 'trial_load',
  noun: 'trial',
  verb: 'load',
  title: 'Load a skill round from its file',
  description:
    'Load a skill round from its file (round.json): its variants, cases, attempts, pairs and guesses become rows. Loading the file again replaces them.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['file'],
    properties: {
      file: { type: 'string', description: 'the round file, JSON' },
    },
  },
  positional: ['file'],
  run: async (args, host, context) => {
    let { readTextFile } = await import('@yaks/file/io')
    let { load } = await import('./round.ts')
    let file = JSON.parse(await readTextFile(String(args.file)))
    let did = await load(host.graph, file)
    context.out(
      `${file.key}: ${did.rows} rows loaded as round ${did.round}` +
        (did.removed
          ? `, ${did.removed} pairs and guesses no longer in the file removed`
          : '') +
        (did.left
          ? `, ${did.left} attempts no longer in the file left in place`
          : '') +
        `\npage: /trial/${file.key}\ntally: yak trial tally ${file.key}`,
    )
    return 0
  },
}, {
  name: 'trial_ablate',
  noun: 'trial',
  verb: 'ablate',
  title: 'Write a round that tests a persona without each of its documents',
  description:
    "Write a behavior round file that sets a persona as worn against the same persona without each document it contains, one variant apiece (or with the edits `leave` and `replace` name), and against the persona as a model's guidance prunes it. Its cases and model are the suite file's unless `cases` and `model` name others, and its bar names the whole persona as current: a deletion is kept only where its variant is no worse (`yak trial tally`). Prints the file; load it with `yak trial load`.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['persona', 'suite'],
    properties: {
      persona: { type: 'string', description: 'the persona, by id (N-1)' },
      suite: {
        type: 'string',
        description:
          'the round file whose cases and model it reuses (packages/trial/suites/standing.json)',
      },
      key: {
        type: 'string',
        description: 'the round key (default ablate-<persona>-<version>)',
      },
      cases: {
        type: 'array',
        items: { type: 'string' },
        description:
          "the suite's cases to run, by key (default every behavior case, so recall only where named; the cheapest first)",
      },
      drop: {
        type: 'number',
        description:
          "the largest fall in a scored case's share (recall) that is no worse (default 0.1); any other case is worse at its first miss",
      },
      rise: {
        type: 'number',
        description:
          'the largest rise in tokens per attempt that is no worse (default 0.2)',
      },
      guided: {
        type: 'string',
        description:
          'a JSON file of a model\'s guidance: {"drop": [document ids], "add": "text"}',
      },
      model: {
        type: 'string',
        description:
          "the model, by name, in place of the suite's: one its cases are critical on (`yak trial cases`)",
      },
      provider: {
        type: 'string',
        description: 'the provider, by name (default claude, with a model)',
      },
      effort: { type: 'string', description: 'the effort, where it takes one' },
      halves: {
        type: 'boolean',
        description:
          'start a bisection: two variants, each without half the documents in served order, in place of one per document',
      },
      after: {
        type: 'array',
        items: { type: 'string' },
        description:
          "carry a bisection on from its rounds so far, the last one last: each group the last did worse without is halved, each it couldn't tell is run again, and once nothing is left to cut, one variant leaves out every document idle at every case and for every behavior it shapes (./bearing.ts)",
      },
      hurts: {
        type: 'boolean',
        description:
          'with `after`, reverse the bar to find the documents that hurt: each group the last round did better without is halved, until each is left out alone, and then it names them',
      },
      leave: {
        type: 'array',
        items: { type: 'string' },
        description:
          'the parts to leave out, one variant for each time it is given, in place of one per document: a document by id or `skill:<title>`, several joined with + (M-1+M-2). Its bar is a probe, so a win adopts nothing',
      },
      replace: {
        type: 'array',
        items: { type: 'string' },
        description:
          'a part to give other text, as `<part>=@<file>`, one variant for each time it is given; a part is named as for `leave`, and its bar is a probe too',
      },
    },
  },
  positional: ['persona'],
  run: async (args, host, context) => {
    let { readTextFile } = await import('@yaks/file/io')
    let { human } = await import('@yaks/id')
    let { relationIn } = await import('@yaks/edge')
    let { wearLayers } = await import('@yaks/persona')
    let { and, eq, list, present } = await import('@yaks/query')
    let { ablated } = await import('./ablate.ts')
    let { editsIn } = await import('./edit.ts')
    let { bisected, halves, hurting, idle, split } = await import(
      './bearing.ts'
    )
    let { find } = await import('./round.ts')
    let { eid, worn, say, version } = await wornAs(host, String(args.persona))
    // The edges including each document, from this persona, its bases or a
    // persona it includes: what adopting a variant without it takes off.
    let personas = new Set([
      ...(await wearLayers(host.storage, host.vocab)(eid))
        .map((l) => l.persona.entity.eid),
      ...worn.contains.filter((b) => b.persona).map((b) => b.entity.eid),
    ])
    let docs = worn.contains.map((b) => b.entity.eid)
    let linked = docs.length
      ? await host.graph.read(
        and(eq('edge.to', list(...docs)), present('contains')),
      )
      : []
    let ends = (b: Bundle) => b.edge as { from: Eid; to: Eid }
    let edges = Map.groupBy(
      linked.filter((b) => personas.has(ends(b).from)),
      (b) => ends(b).to,
    )
    let read = async (path: unknown) =>
      typeof path == 'string' ? JSON.parse(await readTextFile(path)) : undefined
    let served = (eids: Eid[]) => docs.filter((d) => eids.includes(d))
    let groups: { part: string; with?: string }[][] | undefined
    let leaving = (gs: Eid[][]) => gs.map((g) => g.map((part) => ({ part })))
    // A bisection's steps are probes; only its last variant, every idle part
    // left out together, may be adopted on a win.
    let asked = await editsIn(args, readTextFile)
    let probe = !!args.halves || asked.length > 0
    if (args.halves) groups = leaving(halves(docs))
    if (asked.length) {
      let id = human(host.vocab)
      let by = new Map(
        [worn.persona, ...worn.contains].map((b) => [id(b), b.entity.eid]),
      )
      groups = asked.map((g) =>
        g.map((e) => ({ ...e, part: by.get(e.part) ?? e.part }))
      )
    }
    let after = Array.isArray(args.after)
      ? args.after.flatMap((r) => String(r).split(','))
      : []
    if (after.length) {
      let { calls, latest, rows } = await bisected(
        host.graph,
        await find(host.graph, after.at(-1)!),
      )
      groups = leaving(split(latest, !!args.hurts).map(served))
      probe = groups.length > 0
      if (args.hurts && !groups.length) {
        let id = human(host.vocab)
        let found = await host.graph.get(served(hurting(calls)), ['doc'])
        context.out(
          found.length
            ? `nothing left to cut; these hurt: ${found.map(id).join(', ')}`
            : 'nothing left to cut, and no document hurts',
        )
        return 0
      }
      let rest = served(idle(rows))
      let ran = latest.some((t) =>
        t.parts.length == rest.length && rest.every((p) => t.parts.includes(p))
      )
      if (!groups.length && rest.length && !ran) groups = leaving([rest])
      if (!groups.length) {
        context.out('nothing left to cut: see `yak trial bearing`')
        return 0
      }
    }
    let file = ablated({
      worn,
      say,
      id: human(host.vocab),
      edges,
      cites: relationIn(host.vocab, 'cites'),
      version,
      suite: await read(args.suite),
      // Each round of a bisection, and each model's, under its own key, so
      // loading the next never writes over the one before.
      key: typeof args.key == 'string' ? args.key : [
        'ablate',
        version.replace('@', '-'),
        ...typeof args.model == 'string' ? [args.model] : [],
        ...after.length ? [after.length + 1] : [],
      ].join('-'),
      cases: Array.isArray(args.cases)
        ? args.cases.flatMap((c) => String(c).split(','))
        : undefined,
      drop: typeof args.drop == 'number' ? args.drop : 0.1,
      rise: typeof args.rise == 'number' ? args.rise : 0.2,
      guided: await read(args.guided),
      groups,
      probe,
      using: typeof args.model == 'string'
        ? {
          provider: typeof args.provider == 'string' ? args.provider : 'claude',
          model: args.model,
          ...typeof args.effort == 'string' ? { effort: args.effort } : {},
        }
        : undefined,
    })
    context.out(JSON.stringify(file, null, 2))
    return 0
  },
}, {
  name: 'trial_calibrate',
  noun: 'trial',
  verb: 'calibrate',
  title: 'Write a round that tests a persona against no instructions',
  description:
    "Write a calibration round file: every behavior case of the suite (or `cases`) under a persona as worn and under no instructions, on one model. A case that passes whole and fails bare is critical there (`yak trial cases`). With `after`, it asks only the cases every earlier round missed with the persona, so the next model up is asked only what the cheaper ones couldn't pass. States no bar, so it adopts nothing. Prints the file; load it with `yak trial load`.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['persona', 'suite', 'model'],
    properties: {
      persona: { type: 'string', description: 'the persona, by id (N-1)' },
      suite: {
        type: 'string',
        description:
          'the round file whose cases it runs (packages/trial/suites/standing.json)',
      },
      model: {
        type: 'string',
        description: 'the model, by name (claude-haiku-5-5)',
      },
      provider: {
        type: 'string',
        description: 'the provider, by name (default claude)',
      },
      effort: { type: 'string', description: 'the effort, where it takes one' },
      key: {
        type: 'string',
        description:
          'the round key (default calibrate-<persona>-<version>-<model>)',
      },
      cases: {
        type: 'array',
        items: { type: 'string' },
        description:
          "the suite's cases to run, by key (default every behavior case not held out of tuning)",
      },
      held: {
        type: 'boolean',
        description:
          'check a finished text: run only the cases held out of tuning (`held_out` in the suite), which no round that tunes a text runs',
      },
      after: {
        type: 'array',
        items: { type: 'string' },
        description:
          'the calibration rounds on cheaper models: only the cases each of them missed with the persona are run',
      },
    },
  },
  positional: ['persona'],
  run: async (args, host, context) => {
    let { readTextFile } = await import('@yaks/file/io')
    let { calibration, missed } = await import('./calibrate.ts')
    let { address, find, gather } = await import('./round.ts')
    let { named, runnable } = await import('./skill.ts')
    let { text, version } = await wornAs(host, String(args.persona))
    let suite = JSON.parse(await readTextFile(String(args.suite)))
    let cases: string[] | undefined = args.cases ? words(args.cases) : undefined
    let held = args.held === true
    let after = words(args.after)
    if (after.length) {
      let rounds = await Promise.all(after.map((r) => find(host.graph, r)))
      let failed = (await Promise.all(rounds.map((r) => gather(host.graph, r))))
        .map(missed)
      // Each failed in every round so far, in the suite's order.
      let keyed = await Promise.all(
        (suite.cases as { key: string }[]).map(async (
          c,
        ) => [
          await address(host.graph, named.case(suite.skill, c.key)),
          c.key,
        ]),
      )
      let among = cases ?? runnable(suite, held)
      cases = keyed.filter(([e]) => e && failed.every((f) => f.has(e)))
        .map(([, k]) => k!).filter((k) => among.includes(k))
      if (!cases.length) {
        context.out('no case was missed with the persona on every model so far')
        return 0
      }
    }
    let model = String(args.model)
    let file = calibration({
      version,
      body: text,
      suite,
      using: {
        provider: typeof args.provider == 'string' ? args.provider : 'claude',
        model,
        ...typeof args.effort == 'string' ? { effort: args.effort } : {},
      },
      key: typeof args.key == 'string'
        ? args.key
        : `calibrate-${version.replace('@', '-')}-${model}${
          held ? '-held' : ''
        }`,
      cases,
      held,
    })
    context.out(JSON.stringify(file, null, 2))
    return 0
  },
}, {
  name: 'trial_cases',
  noun: 'trial',
  verb: 'cases',
  title: 'Say why each behavior case is kept',
  description:
    'Say how each behavior case stands, and why, from every attempt in the graph: critical (passes with some text and fails without it, on a model we offer), regression (passes, and `checks` a behavior), unsolved (missed under every text tried), or nothing, which tells nothing of an edit. Read from the rows, never stored (./cases.ts).',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: { passes },
  },
  run: async (args, host, context) => {
    let { line } = await import('@yaks/query')
    let { told } = await import('./bearing.ts')
    let { standings } = await import('./cases.ts')
    let { evidence } = await import('./evidence.ts')
    let n = passesOf(args)
    let [all, every] = await Promise.all([
      evidence(host.graph),
      host.graph.read(line`.case.behavior .fields=entity.eid`),
    ])
    let stood = standings(all, told(all, n), n)
    let ran = new Set(stood.map((s) => s.case))
    let rest = every.map((b) => b.entity.eid).filter((e) => !ran.has(e))
    let name = await namer(host, [
      ...ran,
      ...rest,
      ...stood.flatMap((s) => s.flips.flatMap((t) => t.parts)),
    ])
    let order = ['critical', 'regression', 'unsolved', undefined]
    for (
      let s of stood.sort((a, b) =>
        order.indexOf(a.stands) - order.indexOf(b.stands)
      )
    ) {
      let held = s.flips.length
        ? `: ${[...new Set(s.flips[0].parts)].map(name).join(' + ')}`
        : ''
      context.out(
        `${name(s.case)}: ${s.stands ?? 'nothing'}, ${s.why}${held}${
          s.on.length ? ` (${s.on.join(', ')})` : ''
        }`,
      )
    }
    for (let e of rest) context.out(`${name(e)}: nothing, never run`)
    return 0
  },
}, {
  name: 'trial_change',
  noun: 'trial',
  verb: 'change',
  title:
    'Try the latest change to a text agents read against the words before it',
  description:
    "Try the latest change to a text agents read (a persona's own words, a document a persona contains, a skill's instructions) against the words it replaced: the critical and regression cases that bear on the part (`yak trial bearing`, `yak trial cases`), each on the cheapest model it stands on, the text before against the text now. Says helped, hurt or no difference, and what it spent. It changes nothing of the text and refuses nothing; where a plan has no room the attempts stay owed and running it again asks only those. The `change_trial` effect runs the same after each such write, where the stack turns it on, and knocks whoever made the change.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['part'],
    properties: {
      part: {
        type: 'string',
        description:
          "the changed text: a document's or persona's id (M-96, N-1), or a skill's eid",
      },
      cap: {
        type: 'number',
        minimum: 0,
        description:
          'the dollars at list price its rounds may cost together (default 5)',
      },
      dry: {
        type: 'boolean',
        description:
          'say which cases would run on which model, and write and ask nothing',
      },
      passes,
      account: {
        type: 'string',
        description:
          'the subscription account it asks on, by its directory name (default: the one with the most room)',
      },
    },
  },
  positional: ['part'],
  run: async (args, host, context) => {
    let { human } = await import('@yaks/id')
    let { trialed } = await import('./change.ts')
    let { address } = await import('./round.ts')
    let { fixtureAsking } = await import('./behavior-run.ts')
    let word = String(args.part)
    let asking = fixtureAsking(host, {
      account: args.account == null ? undefined : String(args.account),
    })
    let ran = await trialed(
      host.graph,
      await address(host.graph, word) ?? word,
      {
        asking,
        cap: args.cap == null ? 5 : Number(args.cap),
        passes: passesOf(args),
        dry: !!args.dry,
        out: context.out,
        signal: host.stopping,
        id: human(host.vocab),
      },
    ).finally(() => asking.close())
    context.out(
      ran?.said ??
        `${word} has no earlier words in the journal, or no persona says it`,
    )
    return 0
  },
}, {
  name: 'trial_bearing',
  noun: 'trial',
  verb: 'bearing',
  title: 'Say what each text holds up, or what holds a case up',
  description:
    'Say what a part of what agents read holds up, and on which models (`part`), or what holds a case up (`case`), from every attempt in the graph. A part bears a case on a model when the case passes with it and fails without it; it is idle where a text without it passed, and untold where the runs are too few or no case that ran checks a behavior it `shapes`. With neither, says every part tried. Read from the rows, never stored (./bearing.ts).',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      part: {
        type: 'string',
        description:
          "a document's id (M-96), `skill:<title>`, `instructions`, `tool:<name>` or `guide:<page>`",
      },
      case: {
        type: 'string',
        description:
          'a case, by its key (digest-schedule), its name (case:standing:digest-schedule) or its eid',
      },
      passes,
    },
  },
  run: async (args, host, context) => {
    let { bearing, told } = await import('./bearing.ts')
    let { share } = await import('./count.ts')
    let { evidence } = await import('./evidence.ts')
    let { address } = await import('./round.ts')
    let all = await evidence(host.graph)
    let rows = bearing(told(all, passesOf(args)), all.shapes, all.checks)
    if (args.part) {
      let word = String(args.part)
      let eid = await address(host.graph, word)
      rows = rows.filter((r) => r.part == word || r.part == eid)
    } else rows = rows.filter((r) => r.case)
    let name = await namer(
      host,
      rows.flatMap((r) => [r.part, r.case, r.behavior, r.variant])
        .filter((e) => e != null),
    )
    if (args.case) {
      let word = String(args.case)
      let eid = await address(host.graph, word)
      rows = rows.filter((r) =>
        r.case == word || r.case == eid ||
        `case:${name(r.case!)}`.endsWith(`:${word}`)
      )
    }
    let by = Map.groupBy(rows, (r) => args.case ? r.case! : r.part)
    context.out(
      [...by].map(([key, rs]) =>
        [
          name(key),
          ...rs.map((r) =>
            `  ${r.holds}${
              r.holds != 'bears'
                ? ''
                : r.within == 1
                ? ' alone'
                : ` within ${r.within}`
            }  ${
              r.behavior
                ? `${name(r.behavior)}: no case has told`
                : `${name(args.case ? r.part : r.case!)} on ${r.model}: ${
                  share(r.passes![0])
                } ${r.swapped ? 'with other text' : 'without'}, ${
                  share(r.passes![1])
                } with`
            }`
          ),
        ].join('\n')
      ).join('\n') || 'no attempt has told of it yet',
    )
    return 0
  },
}, {
  name: 'trial_voids',
  noun: 'trial',
  verb: 'voids',
  title: 'Say whether each summary left a void',
  description:
    'Say whether each summary left a void: for each document that `summarizes` another, how many times agents opened the original since the summary stood (graph_show, read_open, persona_read, by its eid, handle or number), in how many sessions, and when last. None is a summary that has held so far; any is a void (./voids.ts). Read from the recorded calls, never stored.',
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  run: async (_args, host, context) => {
    let { human } = await import('@yaks/id')
    let { gathered, voids } = await import('./voids.ts')
    let id = human(host.vocab)
    let { summaries, calls } = await gathered(host.graph, id)
    let rows = new Map(
      (summaries.length
        ? await host.graph.get(
          summaries.flatMap((s) => [s.summary, s.original]),
        )
        : []).map((b) => [b.entity.eid, id(b)]),
    )
    context.out(
      voids(summaries, calls).map((v) =>
        `${rows.get(v.summary) ?? v.summary} summarizes ${
          rows.get(v.original) ?? v.original
        } since ${v.since.slice(0, 10)}: ${
          v.holds == 'held'
            ? 'held, nobody has opened the original'
            : `void, the original opened ${v.reads} times in ${v.sessions} sessions, last ${v.last}`
        }`
      ).join('\n') || 'no document summarizes another',
    )
    return 0
  },
}, {
  name: 'trial_map',
  noun: 'trial',
  verb: 'map',
  title: 'Map each part of a persona and each skill to its behaviors',
  description:
    "Map each part of personas and each skill to the behaviors it was written for (./map.ts): a cheap model is handed the part's words, its memory's context and feedback, the entry its words came from, the commits that name or added it, and the behaviors that exist, and the answer is written as `shapes` edges from the part, or a new behavior{} that `cites` its correction. A part that already shapes a behavior is left alone. Prints what each part shapes.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['personas'],
    properties: {
      personas: {
        type: 'array',
        items: { type: 'string' },
        description:
          'the personas whose own text and every document they carry or read are mapped (N-1,N-28)',
      },
      skills: {
        type: 'boolean',
        description: 'map every skill with text too',
      },
      jobs: {
        type: 'integer',
        minimum: 1,
        description: 'parts asked at once (default 6)',
      },
      dry: {
        type: 'boolean',
        description: 'print what would be written, and write nothing',
      },
    },
  },
  positional: ['personas'],
  run: async (args, host, context) => {
    let { mint } = await import('@yaks/graph')
    let { human } = await import('@yaks/id')
    let { wear } = await import('@yaks/persona')
    let { line: q } = await import('@yaks/query')
    let { relationIn } = await import('@yaks/edge')
    let { holding } = await import('@yaks/memory/tools')
    let { here, hosted } = await import('@yaks/harness/local')
    let { command } = await import('@yaks/process/command')
    let { ask, read, recorded } = await import('./map.ts')
    let { COLD } = await import('./behavior-run.ts')
    let id = human(host.vocab)
    let said = (Array.isArray(args.personas) ? args.personas : [args.personas])
      .flatMap((p) => String(p).split(',')).filter(Boolean)
    let addressed = await host.graph.address(said)
    let parts = new Map<Eid, Bundle>()
    for (let p of said) {
      let worn = await wear(host.storage, host.vocab)(addressed.get(p) ?? p)
      if (!worn) throw new Error(`no persona is ${p}`)
      for (let b of [worn.persona, ...worn.contains, ...worn.names]) {
        parts.set(b.entity.eid, b)
      }
    }
    if (args.skills) {
      for (let b of await host.graph.read(q`.skill&.content.body&*`)) {
        parts.set(b.entity.eid, b)
      }
    }
    let shaping = new Set(
      (await host.graph.read(q`.shapes&*`))
        .map((b) => (b.edge as { from: Eid }).from),
    )
    let todo = [...parts.values()].filter((b) =>
      !shaping.has(b.entity.eid) &&
      String(
        (b.doc as { body?: unknown })?.body ||
          (b.content as { body?: unknown })?.body || '',
      ).trim()
    )
    let known = (await host.graph.read(q`.behavior&*`)).map((b) => ({
      eid: b.entity.eid,
      title: String((b.doc as { title?: unknown })?.title ?? ''),
    }))
    let git = async (...a: string[]) => {
      let ran = await command('git', { args: a }).output()
        .catch(() => undefined)
      return ran?.success ? new TextDecoder().decode(ran.stdout) : ''
    }
    // The commits that name a part by its id, or touched a skill's file, the
    // earliest first: the ones that added it say why.
    let commits = async (b: Bundle, handle: string) => {
      let named = /^[A-Z]-\d+$/.test(handle)
        ? await git(
          'log',
          '--reverse',
          '-E',
          `--grep=\\b${handle}\\b`,
          '--format=%B%x00',
        )
        : ''
      let title = String((b.doc as { title?: unknown })?.title ?? '')
      let file = b.skill && title
        ? await git(
          'log',
          '--reverse',
          '--format=%B%x00',
          '--',
          `.claude/skills/${title}/SKILL.md`,
          `plugins/*/skills/${title}/SKILL.md`,
        )
        : ''
      return [named, file].flatMap((s) => s.split('\0'))
        .map((m) => m.trim()).filter(Boolean).slice(0, 4)
    }
    let ways = {
      holding: (words: string, by: Eid) => holding(host.graph, words, by),
      before: async (session: Eid, seq: number) =>
        (await host.graph.read(
          q`.entry.session=${session}&.entry.seq<${seq}&.content.body&*&.order=-entry.seq&.limit=1`,
        ))[0],
    }
    let rel = {
      shapes: relationIn(host.vocab, 'shapes'),
      cites: relationIn(host.vocab, 'cites'),
    }
    let { lent } = await here(hosted(host))
    let model = lent.providers?.[COLD.provider]
    if (!model) throw new Error(`no configured provider ${COLD.provider}`)
    let titles = new Map(known.map((k) => [k.eid, k.title]))
    let spent = { input: 0, output: 0, cost: 0 }
    let left = [...todo]
    context.out(
      `${todo.length} parts to map of ${parts.size}, ${known.length} behaviors known`,
    )
    let one = async (b: Bundle) => {
      let handle = id(b)
      let part = {
        ...await recorded(ways, b, handle),
        commits: await commits(b, handle),
      }
      let asked = ask(part, known)
      let reply = await model({
        model: COLD.model,
        instructions: asked.instructions,
        items: [{ kind: 'user', text: asked.text }],
        tools: [],
        tokens: 1024,
        signal: host.stopping,
      })
      spent.input += reply.usage?.input_tokens ?? 0
      spent.output += reply.usage?.output_tokens ?? 0
      spent.cost += reply.cost ?? 0
      let rows = read(
        part,
        known,
        reply.items.flatMap((i) => i.kind == 'assistant' ? [i.text] : [])
          .join('\n'),
        { ...rel, mint },
      )
      let fresh = new Set<Eid>()
      for (let r of rows) {
        if (!r.behavior) continue
        let title = String((r.doc as { title: string }).title)
        known.push({ eid: r.entity.eid, title })
        titles.set(r.entity.eid, title)
        fresh.add(r.entity.eid)
      }
      if (rows.length && !args.dry) await host.graph.apply(rows)
      let shaped = rows.filter((r) => r.shapes).map((r) => {
        let to = (r.edge as { to: Eid }).to
        return `  ${fresh.has(to) ? '+ ' : ''}${titles.get(to)}`
      })
      context.out(
        `${handle} ${part.title.slice(0, 60)}\n${
          shaped.join('\n') || '  (nothing)'
        }`,
      )
    }
    let jobs = Number(args.jobs) || 6
    await Promise.all(Array.from({ length: jobs }, async () => {
      for (let b = left.shift(); b; b = left.shift()) {
        let at = b
        await one(at).catch((e) => {
          host.report?.(e, { tags: { trial_map: at.entity.eid } })
          context.out(`${id(at)} failed: ${e instanceof Error ? e.message : e}`)
        })
      }
    }))
    await lent.release?.()
    context.out(
      `${todo.length} parts, ${known.length} behaviors; ${spent.input} input and ${spent.output} output tokens${
        spent.cost ? `, $${spent.cost.toFixed(2)}` : ''
      }`,
    )
    return 0
  },
}, {
  name: 'trial_merge',
  noun: 'trial',
  verb: 'merge',
  title: 'Tidy the behavior map',
  description:
    "Tidy the behavior map (./merge.ts). With `to`, a cheap model proposes which behaviors name the same thing, then, with those merged, which of each part's `shapes` links it doesn't plainly bear on, and the plan is written to that file as JSON with titles, to be checked and edited. With `from`, a checked plan is written: each group keeps its first behavior, the rest fold into it with every `shapes`, `cites` and `checks` link moved, and each listed link is dropped. Prints the counts before and after.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      to: { type: 'string', description: 'propose a plan into this file' },
      from: { type: 'string', description: 'write the plan in this file' },
      jobs: {
        type: 'integer',
        minimum: 1,
        description: 'parts asked at once (default 6)',
      },
    },
  },
  run: async (args, host, context) => {
    let { human } = await import('@yaks/id')
    let { line: q } = await import('@yaks/query')
    let { relationIn } = await import('@yaks/edge')
    let { here, hosted } = await import('@yaks/harness/local')
    let { readTextFile, writeTextFile } = await import('@yaks/file/io')
    let { text } = await import('./map.ts')
    let m = await import('./merge.ts')
    let { COLD } = await import('./behavior-run.ts')
    type Link = import('./merge.ts').Link
    let title = (b: Bundle) =>
      String((b.doc as { title?: unknown })?.title ?? '')
    let behaviors = await host.graph.read(q`.behavior&*`)
    let known = behaviors.map((b) => ({ eid: b.entity.eid, title: title(b) }))
    let isBehavior = new Set(known.map((k) => k.eid))
    let links: Link[] = []
    for (let rel of ['shapes', 'cites', 'checks'] as const) {
      for (let b of await host.graph.read(q`.${rel}&*`)) {
        let { from, to } = b.edge as { from: Eid; to: Eid }
        if (rel == 'cites' ? isBehavior.has(from) : isBehavior.has(to)) {
          links.push({ from, to, rel })
        }
      }
    }
    let count = (ls: Link[], n: number) =>
      `${n} behaviors, ${ls.filter((l) => l.rel == 'shapes').length} shapes, ${
        ls.filter((l) => l.rel == 'cites').length
      } cites, ${ls.filter((l) => l.rel == 'checks').length} checks`
    context.out(`now: ${count(links, known.length)}`)
    let names = new Map(known.map((k) => [k.eid, k.title]))
    if (args.from) {
      let file = JSON.parse(await readTextFile(String(args.from)))
      let plan = {
        merge: (file.merge as { eid: Eid }[][]).map((g) => g.map((b) => b.eid)),
        drop: file.drop as { part: Eid; behavior: Eid }[],
      }
      let rels = {
        shapes: relationIn(host.vocab, 'shapes'),
        cites: relationIn(host.vocab, 'cites'),
        checks: relationIn(host.vocab, 'checks'),
      }
      await host.graph.apply(m.written(plan, links, rels))
      let left = known.length - plan.merge.flat().length + plan.merge.length
      let after = m.moved(plan.merge, links).filter((l) =>
        !plan.drop.some((d) => d.part == l.from && d.behavior == l.to)
      )
      context.out(`written: ${count(after, left)}`)
      return 0
    }
    if (!args.to) throw new Error('give to (propose) or from (write)')
    let { lent } = await here(hosted(host))
    let model = lent.providers?.[COLD.provider]
    if (!model) throw new Error(`no configured provider ${COLD.provider}`)
    let spent = { input: 0, output: 0, cost: 0 }
    let asked = async (a: { instructions: string; text: string }) => {
      let reply = await model({
        model: COLD.model,
        instructions: a.instructions,
        items: [{ kind: 'user', text: a.text }],
        tools: [],
        tokens: 8192,
        signal: host.stopping,
      })
      spent.input += reply.usage?.input_tokens ?? 0
      spent.output += reply.usage?.output_tokens ?? 0
      spent.cost += reply.cost ?? 0
      return reply.items.flatMap((i) => i.kind == 'assistant' ? [i.text] : [])
        .join('\n')
    }
    let checked = new Set(
      links.filter((l) => l.rel == 'checks').map((l) => l.to),
    )
    let merge = m.same(known, await asked(m.sameAsk(known)), checked)
    let after = m.moved(merge, links)
    let id = human(host.vocab)
    let shaping = Map.groupBy(
      after.filter((l) => l.rel == 'shapes'),
      (l) => l.from,
    )
    let parts = await host.graph.get([...shaping.keys()])
    let drop: { part: Eid; behavior: Eid }[] = []
    let left = [...parts]
    await Promise.all(
      Array.from({ length: Number(args.jobs) || 6 }, async () => {
        for (let b = left.shift(); b; b = left.shift()) {
          let shaped = shaping.get(b.entity.eid)!.map((l) => ({
            eid: l.to,
            title: names.get(l.to) ?? '',
          }))
          let part = {
            eid: b.entity.eid,
            id: id(b),
            title: title(b),
            text: text(b),
          }
          let reply = await asked(m.bearsAsk(part, shaped)).catch((e) => {
            host.report?.(e, { tags: { trial_merge: part.eid } })
            return ''
          })
          for (let e of m.bears(shaped, reply)) {
            drop.push({ part: part.eid, behavior: e })
          }
        }
      }),
    )
    await lent.release?.()
    let handles = new Map(parts.map((b) => [b.entity.eid, id(b) || title(b)]))
    await writeTextFile(
      String(args.to),
      JSON.stringify(
        {
          merge: merge.map((g) =>
            g.map((eid) => ({ eid, title: names.get(eid) }))
          ),
          drop: drop.map((d) => ({
            ...d,
            id: handles.get(d.part),
            title: names.get(d.behavior),
          })),
        },
        null,
        2,
      ),
    )
    let behaviorsLeft = known.length - merge.flat().length + merge.length
    let kept = after.filter((l) =>
      !drop.some((d) => d.part == l.from && d.behavior == l.to)
    )
    context.out(
      `proposed: ${merge.length} merges, ${drop.length} drops; ${
        count(kept, behaviorsLeft)
      }\n${spent.input} input and ${spent.output} output tokens${
        spent.cost ? `, $${spent.cost.toFixed(2)}` : ''
      }`,
    )
    return 0
  },
}, {
  name: 'trial_run',
  noun: 'trial',
  verb: 'run',
  title: 'Run what a skill round still owes',
  description:
    'Run what a skill round still owes: each attempt planned and not yet written is asked of a writer, then each guess planned of a judge, Skill rounds use sessions offered no tools. Behavior rounds run isolated native sessions with fixture tools and grade recorded actions. An attempt at the recall case is left to `yak trial recall`. Says first what it will cost at list price by what earlier rows cost, writes each row as its session ends, and asks nothing more at the cap. Running it again asks only what never returned. Each arm of a behavior round (a variant at a case) stops at its first miss, and one with no miss runs to `passes`. A behavior round that owes nothing more and has a winner against its bar adopts it, once that has passed its critical and regression cases (`yak trial cases`).',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['round', 'cap'],
    properties: {
      round,
      cap: {
        type: 'number',
        minimum: 0,
        description:
          'the dollars it may spend at list price; 0 says the cost and asks nothing',
      },
      jobs: {
        type: 'integer',
        minimum: 1,
        description: 'how many calls go at once (default 6)',
      },
      passes: {
        type: 'integer',
        minimum: 1,
        description:
          'the passes a behavior arm with no miss runs to (default 16)',
      },
      account: {
        type: 'string',
        description:
          'the subscription account a behavior round asks on, by its directory name (.claude-teams-jeff); it stops when that account has no room (default: the one with the most room)',
      },
      force: {
        type: 'boolean',
        description:
          "a person is waiting on this: run now, even when every account is over its weekly pace. For a person, or the operator's session talking with one; a session started this way runs its rounds so without it, and from any other session it changes nothing. It still never runs past a weekly or five-hour limit or spends credits",
      },
    },
  },
  positional: ['round'],
  run: async (args, host, context) => {
    let { find, gather, keyed } = await import('./round.ts')
    let { run } = await import('./run.ts')
    let eid = await find(host.graph, String(args.round))
    let { behaviorOf } = await import('./behavior.ts')
    let [round] = await host.graph.get([eid], ['round'])
    let { waitedOn } = await import('@yaks/session/who')
    let realtime = await waitedOn(host.graph, context.via, args.force === true)
    let asking = behaviorOf(round)
      ? (await import('./behavior-run.ts')).fixtureAsking(host, {
        account: args.account == null ? undefined : String(args.account),
        realtime,
      })
      : undefined
    let ran = await run(host.graph, eid, {
      asking,
      realtime,
      cap: Number(args.cap),
      jobs: args.jobs == null ? undefined : Number(args.jobs),
      passes: passesOf(args),
      label: await keyed(host.graph, await gather(host.graph, eid, true)),
      out: context.out,
      signal: host.stopping,
    }).finally(() => asking?.close())
    let won = await (await import('./adopt.ts')).adoptWin(
      host.graph,
      eid,
      passesOf(args),
    )
    if (won) context.out(won)
    return ran.failed ? 1 : 0
  },
}, {
  name: 'trial_compare',
  noun: 'trial',
  verb: 'compare',
  title: 'Plan a judge that compares two pitches over a round',
  description:
    "Plan a judge that compares two pitches (form `pair`) over each pair of a round it has not compared, each in both orders; `yak trial run` then asks them. The judge is named by its key in the round's skill, or by its id.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['round', 'judge'],
    properties: {
      round,
      judge: {
        type: 'string',
        description: "the judge: its key in the round's skill, or its id",
      },
    },
  },
  positional: ['round', 'judge'],
  run: async (args, host, context) => {
    let { compare, find } = await import('./round.ts')
    let eid = await find(host.graph, String(args.round))
    let did = await compare(host.graph, eid, String(args.judge))
    context.out(
      `${did.planned} comparisons planned for ${did.judge}\nrun: yak trial run ${args.round} --cap <dollars>`,
    )
    return 0
  },
}, {
  name: 'trial_drop',
  noun: 'trial',
  verb: 'drop',
  title: 'Delete a skill round',
  description:
    'Delete a skill round: its attempts, pairs, taps and guesses, and each variant and case no other round uses.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['round'],
    properties: { round },
  },
  positional: ['round'],
  run: async (args, host, context) => {
    let { drop, find } = await import('./round.ts')
    let eid = await find(host.graph, String(args.round))
    context.out(`dropped ${await drop(host.graph, eid)} rows`)
    return 0
  },
}, {
  name: 'trial_recall',
  noun: 'trial',
  verb: 'recall',
  title: 'Run the recall case of the standing suite for a round',
  description:
    "Run the standing suite's recall case for a round that plans it: our recall on LongMemEval-S (./recall.ts). For each of the round's planned recall attempts, each question's history is loaded into a fresh graph as transcripts, a native session told the variant's instructions and the case's answers it on the variant's model with only search, graph_query, graph_show and memory_around, and a judge grades it with the benchmark's own prompts. Each question's attempt and grade are rows, so running it again carries on. Once every question is graded, the score is written on the round's attempt, writing{round, case, variant, model, run, output{passed, total, by_type}} with usage and cost, which `yak trial tally` counts beside the behavior cases, and a round that then owes nothing adopts its win against its bar. Prints each attempt's score and spend beside the paper's runs on the same questions.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['round'],
    properties: {
      round,
      variant: {
        type: 'string',
        description:
          "only this variant's attempts, by its key in the round's file",
      },
      judge: {
        type: 'string',
        description: 'the model that grades every answer (default sonnet)',
      },
      judging: {
        type: 'string',
        description: "the judge's provider (default claude)",
      },
      account: {
        type: 'string',
        description:
          'the subscription account every answer and grade is asked on, by its directory name (.claude-teams-jeff) (default: the one with the most room)',
      },
      jobs: {
        type: 'integer',
        minimum: 1,
        description: 'sessions at once (default 4)',
      },
      dataset: {
        type: 'string',
        description:
          'longmemeval_s_cleaned.json (default ~/.cache/yak/recall, fetched when missing)',
      },
    },
  },
  positional: ['round'],
  run: async (args, host, context) => {
    let { find } = await import('./round.ts')
    let { recall } = await import('./recall-run.ts')
    let int = (v: unknown) => typeof v == 'number' ? v : undefined
    let str = (v: unknown) => typeof v == 'string' ? v : undefined
    let eid = await find(host.graph, String(args.round))
    let scored = await recall(
      host,
      eid,
      {
        variant: str(args.variant),
        judge: str(args.judge),
        judging: str(args.judging),
        account: str(args.account),
        jobs: int(args.jobs),
        dataset: str(args.dataset),
        log: context.note,
      },
    )
    context.out(JSON.stringify(scored, null, 2))
    let won = await (await import('./adopt.ts')).adoptWin(host.graph, eid)
    if (won) context.note(won)
    return scored.some((s) => s.left) ? 1 : 0
  },
}, {
  name: 'trial_features',
  noun: 'trial',
  verb: 'features',
  title: 'Measure feature recall with real agents',
  description:
    "Measure which features a fresh agent reaches for on each request: the live connector, the Operator in an in-memory space, or both. Reads run and writes are recorded without being sent. Reports recall and tokens per door. `out` exports the calls and replies as JSON lines; the graph keeps the offer with each attempt. The Operator uses a subscription provider, not a space's hosted budget.",
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: ['asks'],
    properties: {
      asks: {
        type: 'string',
        description:
          'a JSON file of multi-feature requests; looks for its sibling recall.generated.json',
      },
      catalogue: {
        type: 'string',
        description:
          'a declaration catalogue, overriding recall.generated.json',
      },
      coverage: {
        type: 'boolean',
        description:
          'list declared coverage without connecting or asking a model',
      },
      door: {
        type: 'string',
        enum: ['both', 'connected', 'operator'],
        description:
          'which agent to sit (default both for yaks.app, connected for another MCP server)',
      },
      url: {
        type: 'string',
        description:
          "a live MCP server, where writes are recorded and not sent (default this checkout's yaks.app connector in memory, where each sitting's writes are made in a space of its own)",
      },
      as: {
        type: 'string',
        description: 'the saved account to sign in as (checks)',
      },
      provider: {
        type: 'string',
        description: 'the host provider asked, by name',
      },
      model: { type: 'string', description: 'the model asked, by name' },
      effort: { type: 'string' },
      force: {
        type: 'boolean',
        description:
          "a person is waiting on this: run over weekly pace, on the terms of `yak trial run --force`. It never passes a plan's limit or spends credits",
      },
      only: {
        type: 'string',
        description: 'run only asks whose words hold this',
      },
      except: {
        type: 'string',
        description:
          'leave out asks whose words match this regular expression, in any case',
      },
      requests: {
        type: 'integer',
        minimum: 1,
        description:
          'model requests a sitting may make (default 48 for an Operator, 24 for a connected agent); one stopped there short of a feature is cut off, and neither scored nor filed',
      },
      runs: {
        type: 'integer',
        minimum: 1,
        description:
          'sittings a request gets while it hits (default 2); a miss ends them',
      },
      jobs: {
        type: 'integer',
        minimum: 1,
        description: 'sittings at once (default 3)',
      },
      due: {
        type: 'integer',
        minimum: 0,
        description:
          'sit only requests whose features read differently than at their last sitting at this door on this model, then this many of the rest: those cut off at their last sitting, those never sat, then those sat longest ago',
      },
      file: {
        type: 'string',
        description:
          'a project: each missed feature with no open task gets one filed there',
      },
      tool_loading: {
        type: 'string',
        enum: ['deferred', 'upfront'],
        description:
          'connector only: discover tools on demand (default), or offer every definition upfront',
      },
      leave: {
        type: 'array',
        items: { type: 'string' },
        description:
          'connector only: a part the agent is not shown, `instructions`, `tool:<name>` or `guide:<page>`; every edit named is made at once',
      },
      replace: {
        type: 'array',
        items: { type: 'string' },
        description:
          "connector only: a part shown with other text, as `<part>=@<file>`: the instructions, a tool's description or a guide page",
      },
      out: {
        type: 'string',
        description: 'where each sitting is written, a JSON line each',
      },
    },
  },
  positional: ['asks'],
  run: async (...args) =>
    (await import('./feature-command.ts')).featureCommand(...args),
}]
