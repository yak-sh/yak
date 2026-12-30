import { clock, equal, test } from '@yaks/testing'
import type { Bundle, Graph } from '@yaks/graph'
import { bearing, decided, earlier, ownWords, titleOf } from './earlier.ts'

let input: Bundle = {
  entity: { eid: 'input' },
  entry: { session: 's' },
  content: { body: 'use immutable files for attachments' },
  created: { by: 'person', at: '2026-01-01T10:00:00Z' },
}
let quote: Bundle = {
  entity: { eid: 'quote' },
  comment: { target: 't' },
  doc: {
    body: 'Ada, 2026-01-01, verbatim: "use immutable files for attachments"',
  },
  created: { by: 'agent', at: '2026-01-02T00:00:00Z' },
}
test('earlier words keep authored text and strip only an explicit quote wrapper', () => {
  equal(
    ownWords(input, 'person', 'Ada')[0].words,
    'use immutable files for attachments',
  )
  equal(
    ownWords(quote, 'person', 'Ada')[0].words,
    'use immutable files for attachments',
  )
  equal(
    ownWords(
      { ...quote, doc: { body: 'Ada wants immutable files' } },
      'person',
      'Ada',
    ),
    [],
  )
  equal(ownWords({ ...input, output: { source: 'ask' } }, 'person', 'Ada'), [])
  equal(
    ownWords(
      {
        ...quote,
        doc: { body: 'test the other number' },
        created: input.created,
      },
      'person',
      'Ada',
    )[0].words,
    'test the other number',
  )
  equal(ownWords(input, 'other', 'Ada'), [])
})
test('a run report signed as the person is not their words', () => {
  let report = {
    ...quote,
    doc: { body: 'agent-written report' },
    created: input.created,
    knock: { target: 'starter', outcome: 'settled' },
  }
  equal(ownWords(report, 'person', 'Ada'), [])
})
let rows = [input, quote, {
  ...input,
  entity: { eid: 'later' },
  created: { by: 'person', at: '2027-01-01T00:00:00Z' },
  content: { body: 'later answer' },
}]
let vocab = {
  comp: () => ({}),
  all: [],
  kindOf: (b: Bundle) =>
    b.memory ? 'memory' : b.decision ? 'decision' : 'entry',
}
let g = {
  vocab,
  read: () => Promise.resolve(rows),
  get: () => Promise.resolve(rows),
} as unknown as Graph
let recalled = await earlier(g, {
  person: 'person',
  name: 'Ada',
  words: 'attachments files',
  before: '2026-02-01T00:00:00Z',
})
test('recall excludes later words and deduplicates verbatim copies', () => {
  equal(recalled.includes('#input · 2026-01-01 ·'), true)
  equal(recalled.includes('#quote ·'), false)
  equal(recalled.includes('later answer'), false)
})
test('an unknown person and an empty prompt do not search', async () => {
  equal(
    await earlier(g, { words: 'attachments', before: '2026-02-01T00:00:00Z' }),
    '',
  )
  equal(
    await earlier(g, {
      person: 'person',
      name: 'Ada',
      words: '',
      before: '2026-02-01T00:00:00Z',
    }),
    '',
  )
})

test('a late quote cannot backdate itself into earlier evidence', async () => {
  let late = { ...quote, created: { at: '2026-03-01T00:00:00Z' } }
  let graph = { ...g, read: () => Promise.resolve([late]) } as Graph
  equal(
    await earlier(graph, {
      person: 'person',
      name: 'Ada',
      words: 'immutable files',
      before: '2026-02-01T00:00:00Z',
    }),
    '',
  )
})
test('a quote in agent prose is not a person-authored input', () => {
  equal(
    ownWords(
      { ...input, created: { by: 'agent', at: '2026-01-01T00:00:00Z' } },
      'person',
      'Ada',
    ),
    [],
  )
})

test('a meaning that fails rejects the recall, and leaves no read unheard', async () => {
  let failed = 0
  // Reads answered a turn later, as a read worker's are.
  let later = () => new Promise((done) => setTimeout(done, 0, rows))
  let asked = earlier({ ...g, read: later, get: later } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'immutable attachments',
    before: '2026-02-01T00:00:00Z',
    meaning: () => (failed++, Promise.reject(new Error('no model'))),
  })
  equal(await asked.then(() => '', (e: Error) => e.message), 'no model')
  // The words' search and the memories'; decisions wait on the memories.
  equal(failed, 2)
})

test('a recall embeds its words once for all of its searches', async () => {
  let embedded: string[] = [], ranked: unknown[] = []
  let vector = new Float32Array([1])
  let meaning = Object.assign(
    (_: string, o?: { vector?: Float32Array }) => (
      ranked.push(o?.vector),
        Promise.resolve([{ entity: 'input', similarity: .9, excerpt: '' }])
    ),
    {
      embed: (words: string) => (
        embedded.push(words), Promise.resolve(vector)
      ),
    },
  )
  await earlier(g, {
    person: 'person',
    name: 'Ada',
    words: 'immutable attachments',
    before: '2026-02-01T00:00:00Z',
    meaning,
  })
  equal(embedded, ['immutable attachments'])
  equal(ranked.length > 1 && ranked.every((v) => v == vector), true)
})

let lexicalReads = 0
let semanticAnswer = await earlier({
  ...g,
  read: () => {
    lexicalReads++
    throw Error('semantic answer must not scan lexical corpus')
  },
} as Graph, {
  person: 'person',
  name: 'Ada',
  words: 'immutable attachments',
  before: '2026-02-01T00:00:00Z',
  meaning: () =>
    Promise.resolve([{ entity: 'input', similarity: .9, excerpt: '' }]),
})
test('semantic recall does not duplicate its work with a lexical corpus scan', () => {
  equal(lexicalReads, 0)
  equal(semanticAnswer.includes('immutable files'), true)
})
let termQueries: string[] = []
let fallbackAnswer = await earlier({
  ...g,
  read: (q: unknown) => {
    termQueries.push(String(q))
    return Promise.resolve([input])
  },
} as Graph, {
  person: 'person',
  name: 'Ada',
  words: 'immutable attachments files',
  before: '2026-02-01T00:00:00Z',
})
test('lexical fallback searches bounded individual terms and deduplicates their quotes', () => {
  equal(termQueries.length, 3)
  equal(termQueries.every((q) => !q.includes('"|"')), true)
  equal(fallbackAnswer.split('input ·').length, 2)
})

let created = { at: '2026-01-05T00:00:00Z' }
let kept: Bundle[] = [{
  entity: { eid: 'm', num: 7, prefix: 'M' },
  memory: {},
  doc: { title: 'Attachments are immutable files' },
  created,
}, {
  entity: { eid: 'd', num: 9, prefix: 'T' },
  decision: {},
  decided: { choice: 'blobs' },
  doc: { title: 'Where do attachments live?' },
  created,
}, {
  entity: { eid: 'far', num: 3 },
  memory: {},
  doc: { title: 'Unrelated' },
  created,
}]
let asked: string[] = []
let recall = (floor?: number) =>
  earlier({
    ...g,
    read: () => Promise.resolve([]),
    get: (ids: string[]) =>
      Promise.resolve(
        [...rows, ...kept].filter((b) => ids.includes(b.entity.eid)),
      ),
  } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'where should attachment files live',
    before: '2026-02-01T00:00:00Z',
    floor,
    meaning: (_, opts) => {
      asked.push(opts?.within ?? '')
      let within = opts?.within ?? ''
      return Promise.resolve(
        within.includes('.memory')
          ? [
            { entity: 'input', similarity: .9, excerpt: '' },
            { entity: 'm', similarity: .8, excerpt: '' },
            { entity: 'far', similarity: .3, excerpt: '' },
          ]
          : within.includes('.decision')
          ? [{ entity: 'd', similarity: .78, excerpt: '' }]
          : [{ entity: 'input', similarity: .9, excerpt: '' }],
      )
    },
  })
let beside = await recall()
test('the nearest memories and answered decisions ride beside the words, by id and title, without repeating a quote', () => {
  equal(
    beside.split('\n\n')[1],
    'Nearest memories and decisions (read one by id before relying on it):\n' +
      'M-7 · Attachments are immutable files\n' +
      'T-9 · Where do attachments live? → blobs',
  )
  equal(asked.some((w) => w.includes('!quarantined')), true)
})
test('the author name is read first, and the earlier-words search is asked before memories, decisions and designs', async () => {
  let name = Promise.withResolvers<Bundle[]>()
  let searches: string[] = []
  let recalled = earlier({
    ...g,
    read: () => Promise.resolve([]),
    get: (ids: string[]) =>
      ids.includes('person')
        ? name.promise
        : Promise.resolve(kept.filter((b) => ids.includes(b.entity.eid))),
  } as Graph, {
    person: 'person',
    words: 'where should attachment files live',
    before: '2026-02-01T00:00:00Z',
    meaning: (_, opts) => {
      let filter = opts?.within ?? ''
      searches.push(filter)
      return Promise.resolve(
        filter.includes('.memory')
          ? [{ entity: 'm', similarity: .9, excerpt: '' }]
          : [],
      )
    },
  })
  let started = searches.slice()
  name.resolve([{ entity: { eid: 'person' }, doc: { title: 'Ada' } }])
  let note = await recalled
  equal(started.length, 0)
  equal(searches.length, 3)
  equal(searches[0].includes('Ada'), true)
  equal(searches[1].includes('.memory'), true)
  equal(
    searches[2].includes('.decision') && searches[2].includes('.design'),
    true,
  )
  equal(note.includes('Attachments are immutable files'), true)
})

test('ranked words are read as soon as a lane frees, not behind the decisions search', async () => {
  // A reader of two lanes, each read finished by hand.
  type Job = { name: string; run: () => void }
  let running: Job[] = [], waiting: Job[] = []
  let drain = () => {
    while (running.length < 2 && waiting.length) running.push(waiting.shift()!)
  }
  let lane = <T>(name: string, value: T) =>
    new Promise<T>((done) => {
      waiting.push({ name, run: () => done(value) })
      drain()
    })
  let finish = async (name: string) => {
    let at = running.findIndex((j) => j.name == name)
    equal(at >= 0, true)
    running.splice(at, 1)[0].run()
    drain()
    await new Promise((done) => setTimeout(done))
  }
  let names = () => running.map((j) => j.name).sort()
  let recalled = earlier({
    ...g,
    get: (ids: string[]) =>
      lane(
        'rows of ' + ids,
        [...rows, ...kept].filter((b) => ids.includes(b.entity.eid)),
      ),
  } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'where should attachment files live',
    before: '2026-02-01T00:00:00Z',
    meaning: (_, { within = '' } = {}) => {
      let [name, entity] = within.includes('.memory')
        ? ['memories', 'm']
        : within.includes('.decision')
        ? ['decisions', 'd']
        : ['words', 'input']
      return lane(name, [{ entity, similarity: .9, excerpt: '' }])
    },
  })
  await new Promise((done) => setTimeout(done))
  equal(names(), ['memories', 'words'])
  await finish('words')
  equal(names(), ['memories', 'rows of input'])
  await finish('rows of input')
  await finish('memories')
  await finish('decisions')
  await finish('rows of m,d')
  equal((await recalled).includes('immutable files'), true)
})

test('the nearest words are read first, and the rest only where those quote too few', async () => {
  let reads = async (distinct: number) => {
    let said = Array.from({ length: 10 }, (_, i): Bundle => ({
      ...input,
      entity: { eid: `said${i}` },
      content: { body: `attachment files ${Math.min(i, distinct - 1)}` },
    }))
    let asked: number[] = []
    let note = await earlier({
      ...g,
      get: (ids: string[]) => (
        asked.push(ids.length),
          Promise.resolve(said.filter((b) => ids.includes(b.entity.eid)))
      ),
    } as unknown as Graph, {
      person: 'person',
      name: 'Ada',
      words: 'where should attachment files live',
      before: '2026-02-01T00:00:00Z',
      meaning: (_, { within = '' } = {}) =>
        Promise.resolve(
          within.includes('Ada')
            ? said.map((b) => ({
              entity: b.entity.eid,
              similarity: .9,
              excerpt: '',
            }))
            : [],
        ),
    })
    return { asked, quoted: note.split('attachment files').length - 1 }
  }
  equal(await reads(10), { asked: [6], quoted: 3 })
  equal(await reads(2), { asked: [6, 4], quoted: 2 })
})

test('a recall that runs out reading the rest still quotes the nearest it read', async () => {
  let time = clock(), late = Promise.withResolvers<Bundle[]>()
  let reads = 0, failures: string[] = []
  let recalled = earlier({
    ...g,
    get: () => reads++ ? late.promise : Promise.resolve([input]),
  } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'where should attachment files live',
    before: '2026-02-01T00:00:00Z',
    wait: 5,
    clock: time,
    meaning: (_, { within = '' } = {}) =>
      Promise.resolve(
        within.includes('Ada')
          ? ['input', 'b', 'c', 'd', 'e', 'f', 'g'].map((entity) => ({
            entity,
            similarity: .9,
            excerpt: '',
          }))
          : [],
      ),
    failed: (error) => failures.push((error as Error).name),
  })
  await new Promise((done) => setTimeout(done))
  await time.advance(5)
  equal((await recalled).includes('immutable files'), true)
  equal([reads, failures], [2, ['TimeoutError']])
  late.resolve([])
})

test('a floor keeps only the memories and decisions at least that near', async () => {
  equal(
    (await recall(.79)).split('\n\n')[1],
    'Nearest memories and decisions (read one by id before relying on it):\n' +
      'M-7 · Attachments are immutable files',
  )
})
test('a long quotation is cut at a line and says so', async () => {
  let long = 'attachment files '.repeat(40)
  let said = await earlier({
    ...g,
    read: () => Promise.resolve([{ ...input, content: { body: long } }]),
  } as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'attachment files',
    before: '2026-02-01T00:00:00Z',
  })
  equal(said.split('\n')[1].endsWith('…"'), true)
  equal(said.length < 400, true)
})
test('a prompt that names no subject recalls nothing', async () => {
  for (let words of ['going afk', 'yes']) {
    equal(
      await earlier(g, {
        person: 'person',
        name: 'Ada',
        words,
        before: '2026-02-01T00:00:00Z',
        meaning: () =>
          Promise.resolve([{ entity: 'input', similarity: .9, excerpt: '' }]),
      }),
      '',
    )
  }
})

// What an agent wrote, and what the person said and decided near it.
let own: Bundle = {
  entity: { eid: 'own' },
  comment: { target: 't' },
  doc: { body: 'test with the other number' },
  created: { by: 'person', at: '2026-01-03T00:00:00Z', via: 'web' },
}
let told: Bundle = {
  ...input,
  entity: { eid: 'told' },
  entry: { session: 'agent' },
  content: { body: 'forward texts to email' },
  created: { by: 'person', at: '2026-01-04T00:00:00Z' },
}
let near = [input, own, told, ...kept]
let bears = (
  sims: Record<string, number>,
  rest: Partial<Parameters<typeof bearing>[1]> = {},
) =>
  bearing({
    ...g,
    get: (ids: string[]) =>
      Promise.resolve(near.filter((b) => ids.includes(b.entity.eid))),
  } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'Text the church line\nA reply proves texts arrive',
    before: '2026-02-01T00:00:00Z',
    meaning: (_, opts) =>
      Promise.resolve(
        (opts?.within?.includes('.decision') ? ['d'] : ['own', 'told', 'input'])
          .map((entity) => ({
            entity,
            similarity: sims[entity] ?? 0,
            excerpt: '',
          })),
      ),
    ...rest,
  })
let ids = async (found: ReturnType<typeof bearing>) => {
  let { said, decided } = await found
  return [...said.map((q) => q.id), ...decided.map((b) => b.entity.eid)]
}
test('what an agent wrote is answered with nothing until a floor is given', async () => {
  equal(await ids(bears({ own: .99, told: .99, input: .99, d: .99 })), [])
})
test("what an agent wrote is answered with the person's nearest words and answered decisions, nearest first", async () => {
  let found = await bears({ own: .9, told: .85, input: .5, d: .8 }, {
    floor: .8,
  })
  equal(found.said.map((q) => [q.id, q.words]), [
    ['#own', 'test with the other number'],
    ['#told', 'forward texts to email'],
  ])
  equal(found.decided.map((b) => b.entity.eid), ['d'])
})
test('words and decisions that are not near what was written do not arrive', async () => {
  let floor = { floor: .8 }
  equal(await ids(bears({ own: .7, told: .7, input: .7, d: .7 }, floor)), [])
  equal(await ids(bears({ own: .7, d: .7 }, { floor: .6 })), ['#own'])
})
test('what the writing session was told since its compaction is left out', async () => {
  let sims = { own: .9, told: .9 }
  let floor = .8
  equal(await ids(bears(sims, { floor, held: { via: 'agent' } })), ['#own'])
  equal(
    await ids(
      bears(sims, {
        floor,
        held: { via: 'agent', since: '2026-01-05T00:00:00Z' },
      }),
    ),
    ['#own', '#told'],
  )
})
test('at a floor nothing reaches, nothing is read', async () => {
  let asked = 0
  let found = await ids(bears({ own: .99 }, {
    meaning: () => (asked++, Promise.resolve([])),
  }))
  equal([found, asked], [[], 0])
})
test('with no meaning index, nothing bears', async () => {
  equal(await ids(bears({ own: .9 }, { meaning: undefined })), [])
})
test('recall beside a write reports its deadline and answers without hits', async () => {
  let time = clock(), failures: string[] = []
  let ranking = Promise.withResolvers<[]>()
  let slow = bears({ own: .9 }, {
    floor: .8,
    wait: 5,
    clock: time,
    meaning: () => ranking.promise,
    failed: (error) => failures.push((error as Error).name),
  })
  await time.advance(5)
  equal(await ids(slow), [])
  equal(failures, ['TimeoutError'])
  ranking.resolve([])
})

test('a design is ranked beside the decisions, nearest first, with its verdict or as proposed', async () => {
  let designs: Bundle[] = [{
    entity: { eid: 'p', num: 503, prefix: 'D' },
    design: {},
    proposed: {},
    doc: { title: 'Printing a book through Lulu' },
    created,
  }, {
    entity: { eid: 'n', num: 4, prefix: 'D' },
    design: {},
    proposed: {},
    decided: { verdict: 'declined' },
    doc: { title: 'Print in house' },
    created,
  }]
  let rows = await decided(
    {
      ...g,
      get: (ids: string[]) =>
        Promise.resolve(
          [...kept, ...designs].filter((b) => ids.includes(b.entity.eid)),
        ),
    } as unknown as Graph,
    'print the book',
    '2026-02-01T00:00:00Z',
    (_, opts) =>
      Promise.resolve(
        opts?.within?.includes('.memory')
          ? [{ entity: 'm', similarity: .8, excerpt: '' }]
          : opts?.within?.includes('.design')
          ? [
            { entity: 'n', similarity: .76, excerpt: '' },
            { entity: 'p', similarity: .9, excerpt: '' },
          ]
          : [],
      ),
  )
  equal(rows.map(titleOf), [
    'Printing a book through Lulu → proposed',
    'Attachments are immutable files',
    'Print in house → declined',
  ])
})

test('what was kept after the words is left out, by lines that are the same at every prompt', async () => {
  let memories = Array.from({ length: 9 }, (_, i): Bundle => ({
    entity: { eid: `k${i}` },
    memory: {},
    created: { at: `2026-01-0${i + 1}T00:00:00Z` },
  }))
  let lines: string[] = []
  let kept = async (before: string) =>
    (await decided(
      {
        ...g,
        get: (ids: string[]) =>
          Promise.resolve(memories.filter((b) => ids.includes(b.entity.eid))),
      } as unknown as Graph,
      'attachments',
      before,
      (_, { within = '' } = {}) => {
        lines.push(within)
        return Promise.resolve(
          within.includes('.memory')
            ? memories.map((b, i) => ({
              entity: b.entity.eid,
              similarity: .8 + i / 100,
              excerpt: '',
            })).reverse()
            : [],
        )
      },
    )).map((b) => b.entity.eid)
  equal(await kept('2026-01-04T00:00:00Z'), ['k2', 'k1', 'k0'])
  equal((await kept('2026-02-01T00:00:00Z')).length, 6)
  equal(lines.slice(0, 2), lines.slice(2))
})

test('a recall that runs out of its wait names the parts still pending', async () => {
  let time = clock(), failures: Error[] = []
  let ranking = Promise.withResolvers<[]>()
  let recalled = earlier({
    ...g,
    read: () => Promise.resolve([]),
    get: () => Promise.resolve([]),
  } as unknown as Graph, {
    person: 'person',
    name: 'Ada',
    words: 'where should attachment files live',
    before: '2026-02-01T00:00:00Z',
    wait: 5,
    clock: time,
    meaning: Object.assign(
      (_: string, opts?: { within?: string }) =>
        (opts?.within ?? '').includes('Ada')
          ? ranking.promise
          : Promise.resolve([]),
      { embed: () => Promise.resolve(new Float32Array(1)) },
    ),
    state: () => '3 reads waited for a lane',
    failed: (error) => failures.push(error as Error),
  })
  await time.advance(5)
  equal(await recalled, '')
  equal(failures.map((e) => e.name), ['TimeoutError'])
  equal(
    (failures[0].cause as Error).message,
    'name answered at 0 ms; embed answered at 0 ms; ' +
      'earlier words ranked still pending; earlier words still pending; ' +
      'memories and decisions answered at 0 ms; 3 reads waited for a lane',
  )
  ranking.resolve([])
})

test('a recall with a wait asks every read ahead of others, and one without takes its turn', async () => {
  let turns = async (wait: number | null) => {
    let asked: unknown[] = []
    let note = await earlier({
      ...g,
      read: (_: unknown, o?: { first?: boolean }) => (
        asked.push(o?.first), Promise.resolve([])
      ),
      get: (ids: string[], _?: string[], o?: { first?: boolean }) => (
        asked.push(o?.first),
          Promise.resolve(
            [...rows, ...kept].filter((b) => ids.includes(b.entity.eid)),
          )
      ),
    } as unknown as Graph, {
      person: 'person',
      words: 'where should attachment files live',
      before: '2026-02-01T00:00:00Z',
      wait,
      clock: clock(),
      meaning: (_, o) => (
        asked.push(o?.first),
          Promise.resolve([{ entity: 'm', similarity: .9, excerpt: '' }])
      ),
    })
    equal(note.includes('Attachments are immutable files'), true)
    return [...new Set(asked)]
  }
  equal(await turns(700), [true])
  equal(await turns(null), [undefined])
})
