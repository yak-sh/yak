import { equal, test, throws } from '@yaks/testing'
import type { Run } from '@yaks/benchmark'
import {
  bracket,
  collectGroups,
  type Collection,
  compare,
  type Judgement,
  linkDependencies,
  linkModules,
  staged,
  STAGES,
  WORST,
} from './paired.ts'

// One sitting's round medians (wall), and their CPU times where given.
let run = (
  values: number[],
  { better = 'lower', cpu }: {
    better?: 'lower' | 'higher'
    cpu?: number[]
  } = {},
): Run => ({
  version: 1,
  suite: 'fixture',
  metric: 'wall-ms',
  workload: 1,
  at: '',
  commit: null,
  runtime: 'test',
  cpu: 'test',
  load: [],
  busy: null,
  rounds: values.length,
  tolerance: 0,
  verdict: 'measured',
  regressions: [],
  benches: [{
    name: 'work',
    unit: 'ms',
    better,
    median: values[1],
    spread: 0,
    spans: null,
    samples: values.map((value, round) => ({ value, round })),
    rounds: values.map((median, index) => ({
      index,
      median,
      cpu: cpu ? cpu[index] : median,
      spans: null,
    })),
  }],
})
test('a paired slowdown with insufficient CPU sampling stays inconclusive', () => {
  let reference = run([10, 11, 10])
  let current = run([100, 110, 100])
  current.benches[0].samples[0].sampling = {
    status: 'insufficient',
    minimum: 200,
    measured: 100,
    outer: 1000,
  }
  let result = compare({ before: reference, current, after: reference })
  equal(result.verdict, 'inconclusive')
  equal(result.slower, [])
  equal(result.comparisons[0].current, [100, 110, 100])
})
let verdict = (before: Run, current: Run, after = before) =>
  compare({ before, current, after }).verdict

// Thirty rounds around 100, and the same code measured again: each round a
// few tenths off the reference, as a shared box leaves it.
let wobble = [.8, 1.25, .95, 1.05, .9, 1.15, 1, .85, 1.1, 1.3]
let steady = Array.from({ length: 30 }, (_, i) => 100 + i % 7 * 5)
let noisy = steady.map((n, i) => n * wobble[i % wobble.length])

for (let pressure of [1, 4, 12]) {
  let at = (xs: number[]) => run(xs.map((x) => x * pressure))
  test(`a box ${pressure} times as busy slows both alike: the same code is the same, added work is slower`, () => {
    equal(verdict(at(steady), at(noisy)), 'same')
    equal(verdict(at(steady), at(noisy.map((n) => n * 1.5))), 'slower')
  })
}

test('a slowdown counts only past a tenth, and needs enough rounds to tell', () => {
  let times = (k: number, rounds = steady) => run(rounds.map((n) => n * k))
  equal(verdict(times(1), times(1.05)), 'same')
  equal(verdict(times(1), times(1.15)), 'slower')
  let few = steady.slice(0, 12)
  equal(verdict(times(1, few), times(2, few)), 'same')
})

test('CPU time is judged in every round, so a wall-clock wobble is not a slowdown', () => {
  let reference = run(steady, { cpu: steady })
  let stretched = run(steady.map((n) => n * 1.5), { cpu: steady })
  equal(verdict(reference, stretched), 'same')
  equal(
    compare({ before: reference, current: stretched, after: reference })
      .comparisons[0].figure,
    'cpu',
  )
  equal(
    verdict(reference, run(steady, { cpu: steady.map((n) => n * 1.3) })),
    'slower',
  )
})

test('worse than one reference sitting only is not slower', () => {
  let slow = run(steady.map((n) => n * 2))
  equal(verdict(run(steady), run(steady.map((n) => n * 1.4)), slow), 'same')
})

test('faster code is the same, and higher-is-better keeps its direction', () => {
  let fast = steady.map((n) => n / 2)
  let higher = (xs: number[]) => run(xs, { better: 'higher' })
  equal(verdict(run(steady), run(fast)), 'same')
  equal(verdict(higher(steady), higher(fast)), 'slower')
})

test('a bench with no readings leaves the rest judged', () => {
  let both = (x: Run, y: number[]): Run => ({
    ...x,
    benches: [...x.benches, { ...run(y).benches[0], name: 'other' }],
  })
  let before = both(run(steady), steady)
  let double = run(steady.map((n) => n * 2))
  equal(
    [
      verdict(before, both(double, [])),
      verdict(before, both(run(steady), [])),
    ],
    ['slower', 'inconclusive'],
  )
})

test('missing observations are inconclusive, and incomparable runs refuse', () => {
  equal(verdict(run([]), run([1, 2, 3])), 'inconclusive')
  throws(() =>
    compare({
      before: { ...run([1, 2, 3]), workload: 2 },
      current: run([1, 2, 3]),
      after: run([1, 2, 3]),
    })
  )
})

test('later stages measure only the benches still slower, at the same commit', async () => {
  let asked: unknown[] = []
  let found = (ratios: Record<string, number>): Judgement => ({
    verdict: 'same',
    slower: [],
    revision: 'c2',
    comparisons: Object.entries(ratios).map(([name, ratio]) => ({
      name,
      unit: 'ms',
      figure: 'cpu',
      before: [],
      current: [],
      after: [],
      reference: 1,
      now: ratio,
      ratio,
    })),
  })
  let answers = [found({ a: 1.3, b: 1, c: 1.2 }), found({ a: 1.3, c: 1 })]
  await staged((rounds, names, current) => {
    asked.push([rounds, names, current])
    return Promise.resolve(answers.shift() ?? found({ a: 1 }))
  })
  equal(asked, [
    [STAGES[0], undefined, undefined],
    [STAGES[1], ['a', 'c'], 'c2'],
    [STAGES[2], ['a'], 'c2'],
  ])
  asked = []
  await staged((rounds, names, current) => {
    asked.push([rounds, names, current])
    return Promise.resolve(found({ a: 1 }))
  })
  equal(asked.length, 1)
  // A suite that slowed all over: the last stage takes only the slowest.
  let all = Object.fromEntries(
    Array.from({ length: WORST + 2 }, (_, i) => [`b${i}`, 2 + i]),
  )
  let counts: (number | undefined)[] = []
  await staged((_rounds, names) => {
    counts.push(names?.length)
    return Promise.resolve(found(all))
  })
  equal(counts, [undefined, WORST + 2, WORST])
})

test('bracket orders reference/current/reference and closes on a failed adapter', async () => {
  let seen: string[] = []
  let close = () => (seen.push('closed'), Promise.resolve())
  equal(
    await bracket((v) => (seen.push(v), Promise.resolve(v)), close),
    { before: 'reference', current: 'current', after: 'reference' },
  )
  equal(seen, ['reference', 'current', 'reference', 'closed'])
  seen = []
  await throws(() =>
    bracket((v) => {
      seen.push(v)
      if (v == 'current') throw Error('missing API')
      return Promise.resolve(v)
    }, close), 'missing API')
  equal(seen, ['reference', 'current', 'closed'])
})

test('missing CPU readings are inconclusive without a wall-clock fallback', () => {
  let missing = run(steady)
  for (let round of missing.benches[0].rounds) delete round.cpu
  equal(verdict(run(steady), missing), 'inconclusive')
})

let collection = (name: string): Collection => ({
  suite: 'fixture',
  reference: 'older',
  revision: 'current',
  names: [name],
  rounds: 3,
  driver: 'source-digest',
  runtime: 'test',
  cpu: 'test',
  protocol: 'paired-cpu-1',
})
let observed = (at: Collection): Judgement => {
  let reading = (commit: string) => ({
    ...run([100, 110, 105]),
    metric: 'round-medians/cpu',
    commit,
    benches: run([100, 110, 105]).benches.map((b) => ({
      ...b,
      name: at.names[0],
      samples: b.samples.map((s) => ({ ...s, cpu: s.value })),
    })),
  })
  return {
    verdict: 'same',
    comparisons: [],
    slower: [],
    reference: at.reference,
    revision: at.revision,
    before: reading(at.reference),
    current: reading(at.revision),
    after: reading(at.reference),
  }
}

let checkpointed = await (async () => {
  let plan = [collection('read'), collection('write')]
  let checkpoints: Judgement[] = []
  let failed = await collectGroups(plan, (at) => {
    if (at.names[0] == 'write') {
      return Promise.reject(Error('current probe failed'))
    }
    return Promise.resolve(observed(at))
  }, {
    checkpoint: (evidence) => {
      checkpoints.push(structuredClone(evidence))
      return Promise.resolve()
    },
  })
  return { plan, checkpoints, failed }
})()

test('a later group failure checkpoints completed CPU observations', () => {
  let { plan, checkpoints, failed } = checkpointed
  equal(failed.verdict, 'failed')
  equal(failed.complete, false)
  equal(checkpoints.map((c) => c.groups?.length), [1, 1])
  equal(failed.groups?.[0].collection, plan[0])
  equal(failed.groups?.[0].before?.benches[0].samples.map((s) => s.cpu), [
    100,
    110,
    105,
  ])
})

test('resuming completed CPU observations measures only unfinished work', async () => {
  let { plan, failed } = checkpointed
  let measured: string[] = []
  let completed = await collectGroups(plan, (at) => {
    measured.push(at.names[0])
    return Promise.resolve(observed(at))
  }, { resume: failed })
  equal(measured, ['write'])
  equal(completed.complete, true)
  equal(completed.error, undefined)
  equal(completed.current?.benches.map((b) => b.name), ['read', 'write'])
})

test('resuming refuses changed sources, product revisions, sampling, or incomplete CPU groups', async () => {
  let at = collection('read')
  let saved = await collectGroups([at], (at) => Promise.resolve(observed(at)))
  for (
    let changed of [
      { ...at, driver: 'different-source' },
      { ...at, revision: 'different-product' },
      { ...at, reference: 'different-reference' },
      { ...at, rounds: 4 },
    ]
  ) {
    let called = 0
    await collectGroups([changed], (at) => {
      called++
      return Promise.resolve(observed(at))
    }, { resume: saved })
    equal(called, 1)
  }
  delete saved.groups![0].after
  let called = 0
  await collectGroups([at], (at) => {
    called++
    return Promise.resolve(observed(at))
  }, { resume: saved })
  equal(called, 1)
})

test('a resumed group remeasures insufficient CPU observations', async () => {
  let at = collection('read')
  let sample = observed(at)
  sample.verdict = 'inconclusive'
  sample.current!.benches[0].samples[0].sampling = {
    status: 'insufficient',
    minimum: 200,
    measured: 100,
    outer: 1000,
  }
  let saved = await collectGroups([at], () => Promise.resolve(sample))
  let called = 0
  let resumed = await collectGroups([at], (next) => {
    called++
    return Promise.resolve(observed(next))
  }, { resume: saved })
  equal(called, 1)
  equal(resumed.verdict, 'same')
})

test('only a group whose reference cannot run the bench gives way to the last change to it', async () => {
  let plan = ['old', 'broken'].map((reference): Collection => ({
    suite: 'fixture',
    reference,
    revision: 'now',
    names: [`bench at ${reference}`],
    rounds: 30,
    driver: 'driver',
    runtime: 'test',
    cpu: 'test',
    protocol: 'paired-cpu-1',
  }))
  let asked: string[] = []
  let found = await collectGroups(plan, ({ reference }) => {
    asked.push(reference)
    let answer: Judgement = {
      verdict: 'inconclusive',
      slower: [],
      comparisons: [],
      unrunnable: reference == 'broken',
    }
    return Promise.resolve(answer)
  }, { fallback: () => Promise.resolve('changed') })
  equal(asked, ['old', 'broken', 'changed'])
  equal(found.references, {
    'bench at old': 'old',
    'bench at broken': 'changed',
  })
  equal(found.plan!.map((at) => at.reference), ['old', 'changed'])
})

// pnpm keeps a package's own dependencies beside it, so a copy of an older
// revision without them cannot import that package.
test("a copy gets each package's own dependencies, never a workspace one", async () => {
  let dir = await Deno.makeTempDir()
  try {
    let installed = `${dir}/root/packages/git/node_modules`
    await Deno.mkdir(`${installed}/jsonc-parser`, { recursive: true })
    await Deno.mkdir(`${installed}/@yaks`)
    await Deno.mkdir(`${dir}/copy/packages/git`, { recursive: true })
    await Deno.writeTextFile(`${dir}/root/packages/README.md`, '')
    await Deno.writeTextFile(`${dir}/copy/packages/README.md`, '')
    await linkDependencies(`${dir}/root`, `${dir}/copy`)
    let linked = await Array.fromAsync(
      Deno.readDir(`${dir}/copy/packages/git/node_modules`),
    )
    equal(linked.map((e) => e.name), ['jsonc-parser'])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

// A module an older package does not export must be missing there: resolved to
// today's copy, it would run today's product inside the older one.
test("a copy's @yaks modules are its own packages, the rest the installed ones", async () => {
  let dir = await Deno.realPath(await Deno.makeTempDir())
  try {
    let root = `${dir}/root`, copy = `${dir}/copy`
    await Deno.mkdir(`${root}/node_modules/zod`, { recursive: true })
    await Deno.mkdir(`${root}/node_modules/@yaks/memory`, { recursive: true })
    await Deno.mkdir(`${root}/node_modules/@yaks/later`)
    await Deno.mkdir(`${copy}/packages/memory`, { recursive: true })
    await linkModules(root, copy)
    let real = (name: string) => Deno.realPath(`${copy}/node_modules/${name}`)
    equal(await real('zod'), `${root}/node_modules/zod`)
    equal(await real('@yaks/memory'), `${copy}/packages/memory`)
    await throws(() => real('@yaks/later'))
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a comparison that judged no bench is inconclusive, never same', () => {
  let empty = { ...run([10, 11, 10]), benches: [] }
  equal(
    compare({ before: empty, current: empty, after: empty }).verdict,
    'inconclusive',
  )
})
