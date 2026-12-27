// The runtime over the hand-authored fleet slice: interrogation, routing,
// kinds, deaths, and instance checks — every answer over the loaded instance,
// no global vocabulary anywhere.

import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import {
  cast,
  extendMeta,
  kindOrder,
  kindsIndex,
  loadVocab,
  metaSchema,
  Unknown,
  unknownProps,
  valueless,
} from './mod.ts'
import type { PropSchema, VocabDoc } from './types.ts'
import slice from './fleet/slice.schema.json' with { type: 'json' }

let v = loadVocab(slice)

test('comps are alphabetical and the spine stays unwritable', () => {
  assertEquals(v.comps, [...v.comps].sort())
  assert(v.all.includes('entity'))
  assert(!v.comps.includes('entity')) // wire: false
  assertEquals(v.comp('entity')?.stamped, ['num'])
})

test('properties interrogate to their whole shape', () => {
  assertEquals(v.prop('task', 'priority'), {
    comp: 'task',
    prop: 'priority',
    description: undefined,
    category: 'scalar',
    scalar: 'priority',
    values: undefined,
    types: undefined,
    aliases: undefined,
    ref: undefined,
    death: undefined,
    part: false,
    sustains: false,
    stamped: false,
    search: false,
    contains: false,
    prose: false,
    computed: false,
    identity: false,
    affinity: 'real',
    fk: false,
    required: false,
    default: undefined,
    keywords: {},
  })
  // What a schema says about a word rides with it, so a door that hands an
  // agent the vocabulary hands over its meaning too.
  assertEquals(
    v.comp('doc')?.description,
    'The written face of an entity: a title and a markdown body.',
  )
  let target = v.prop('comment', 'target')!
  assertEquals(
    [target.category, target.ref, target.death, target.affinity, target.fk],
    ['ref', 'entity', 'cascade', 'integer', true],
  )
  // a kept reference carries no foreign key
  assertEquals(v.prop('memory', 'scope')!.fk, false)
  // `ref: true` is a reference to any entity, and no component is called true
  let any = loadVocab({
    $defs: {
      link: {
        component: true,
        properties: { to: { type: 'string', ref: true, death: 'keep' } },
      },
    },
  })
  assertEquals(any.prop('link', 'to')!.ref, 'entity')
  // where a string property keeps its value is no concern of the meta-model:
  // a body is an ordinary text property here (@yaks/blob owns `store`)
  let body = v.prop('doc', 'body')!
  assertEquals([body.scalar, body.affinity], ['text', 'text'])
  // scalars reconstruct from native type+format
  assertEquals(v.prop('board', 'query')!.scalar, 'query')
  assertEquals(v.prop('claim', 'at')!.scalar, 'time')
  assertEquals(v.prop('role', 'state')!.values![0], 'running')
})

test('stamped properties are readable, never writable', () => {
  let claim = v.comp('claim')!
  assertEquals(claim.writable, ['session'])
  assertEquals(claim.stamped, ['at'])
  assertEquals(v.props('claim'), ['session', 'at'])
  assert(v.prop('claim', 'at')!.stamped)
})

test('a reused component schema keeps its property names in each vocabulary', () => {
  let schema: PropSchema = {
    component: true,
    properties: { title: { type: 'string' } },
    required: ['title'],
  }
  for (let name of ['book', 'album']) {
    let v = loadVocab({ $defs: { [name]: schema } })
    assertEquals(v.prop(name, 'title')?.comp, name)
    assertEquals(v.prop(name, 'title')?.required, true)
    assertEquals(v.check(name, { title: 'One' }), [])
  }
})

test('a property is named with its component', () => {
  assertEquals(v.aim('doc.title'), [{ comp: 'doc', prop: 'title' }])
  assertEquals(v.aim('board.query'), [{ comp: 'board', prop: 'query' }])
  // a name alone is a component
  assertEquals(v.aim('task'), [{ comp: 'task', prop: '' }])
  assertThrows(() => v.aim('nonsense'), Error, 'no component called')
})

test('a property named alone is refused with the forms that name it', () => {
  let e = assertThrows(() => v.aim('title'), Unknown)
  assertEquals(
    e.message,
    '.title is a property, not a component — try `.doc.title` ' +
      '(The written face of an entity)',
  )
  assertEquals((e as Unknown).prop, 'title')
  // a presence test is held to the same rule
  assertThrows(() => v.aim('title', true), Unknown, '.doc.title')
  // every component that declares it, each a form to choose from, the
  // vocabulary's own `_` components last
  let w = loadVocab({
    $defs: {
      _rung: { component: true, properties: { status: { type: 'string' } } },
      task: { component: true, properties: { status: { type: 'string' } } },
      session: { component: true, properties: { status: { type: 'string' } } },
    },
  })
  assertThrows(
    () => w.aim('status'),
    Unknown,
    '.status is a property, not a component — try `.session.status`, ' +
      '`.task.status` or `._rung.status`',
  )
  // past a reference too
  assertThrows(() => v.aim('comment.target.title'), Unknown, '.doc.title')
  // past a value, the path itself is what is wrong, whoever declares the word
  let held = loadVocab({
    $defs: {
      call: { component: true, properties: { args: { type: 'object' } } },
      file: { component: true, properties: { file_id: { type: 'string' } } },
    },
  })
  assertThrows(
    () => held.aim('call.args.file_id'),
    Unknown,
    '.call.args holds an object, not a reference, so .call.args.file_id ' +
      'names nothing to compare: a query reads no part of a value. Test ' +
      '.call.args for presence, or select by another property and read ' +
      'call.args from the answer',
  )
  // each form says what its component is, by the head of its description
  let d = loadVocab({
    $defs: {
      app: {
        component: true,
        description: 'one app in a space: its slug and the version served',
        properties: { version: { type: 'number' } },
      },
      deploy: {
        component: true,
        description: 'one release of an app, and the worker built from it',
        properties: { version: { type: 'number' } },
      },
    },
  })
  assertThrows(
    () => d.aim('version'),
    Unknown,
    '.version is a property, not a component — try ' +
      '`.app.version` (one app in a space) or `.deploy.version` (one release of an app)',
  )
})

test('a name alone is the component, even where a property shares it', () => {
  let w = loadVocab({
    $defs: {
      name: { component: true, properties: {} },
      recipe: { component: true, properties: { name: { type: 'string' } } },
    },
  })
  assertEquals(w.aim('name'), [{ comp: 'name', prop: '' }])
  assertEquals(w.aim('name', true), [{ comp: 'name', prop: '' }])
  assertEquals(w.aim('recipe.name'), [{ comp: 'recipe', prop: 'name' }])
})

test('a `_` component’s properties are named like any other', () => {
  let v = loadVocab({
    $defs: {
      _comp: {
        component: true,
        properties: { name: { type: 'string' }, kind: { type: 'boolean' } },
      },
    },
  })
  assertEquals(v.aim('_comp'), [{ comp: '_comp', prop: '' }])
  assertEquals(v.aim('_comp.kind'), [{ comp: '_comp', prop: 'kind' }])
  assertThrows(() => v.aim('kind'), Unknown, '._comp.kind')
})

test('dotted paths aim to hops', () => {
  assertEquals(v.aim('comment.target.doc.title'), [
    { comp: 'comment', prop: 'target' },
    { comp: 'doc', prop: 'title' },
  ])
  assertEquals(v.aim('task.assignee.doc.title'), [
    { comp: 'task', prop: 'assignee' },
    { comp: 'doc', prop: 'title' },
  ])
  // the caller's own mistake, so a door answers it as a refusal (a 400)
  assertThrows(
    () => v.aim('doc.nope'),
    Unknown,
    'unknown property: doc.nope (closest declared: doc.body) — ' +
      'doc has title (string), body (string)',
  )
})

test('a write naming an undeclared property is told the declared types', () => {
  let v = loadVocab([{
    $defs: {
      meal: {
        component: true,
        properties: {
          at: { type: 'string', format: 'date-time' },
          cook: { type: 'string', ref: 'entity' },
          kind: { type: 'string', enum: ['lunch', 'dinner'] },
          serves: { type: 'integer' },
          tags: { type: ['string', 'array'] },
          vegan: { type: 'boolean' },
        },
      },
    },
  }])
  assertEquals(v.check('meal', { mins: 1 }), [
    'unknown property: meal.mins — meal has at (date-time string), ' +
    'cook (ref entity), kind (lunch|dinner), serves (integer), ' +
    'tags (string|array), vegan (boolean)',
  ])
})

test('a name both a component and a property is the component', () => {
  // `project` is a component and task's reference property
  assertEquals(v.aim('project'), [{ comp: 'project', prop: '' }])
  assertEquals(v.aim('project', true), [{ comp: 'project', prop: '' }])
  assertEquals(v.aim('task.project'), [{ comp: 'task', prop: 'project' }])
})

test('presence can name an undeclared component, comparisons cannot', () => {
  assertEquals(v.aim('invoice', true), [{ comp: 'invoice', prop: '' }])
  assertEquals(v.aim('entity', true), [{ comp: 'entity', prop: '' }])
  assertThrows(() => v.aim('invoice'), Error, 'no component called')
  assertThrows(() => v.aim('invoice.total', true), Error, 'no component called')
})

test('the spine routes its own identity, declared or not', () => {
  // no document declares `entity.eid`; the loader routes it because every
  // entity has one — so `.entity.eid=` names entities, and so does `.eid=`,
  // while `.eid` alone tests for nothing
  assertEquals(v.aim('entity.eid'), [{ comp: 'entity', prop: 'eid' }])
  assertEquals(v.aim('eid'), [{ comp: 'entity', prop: 'eid' }])
  assertThrows(() => v.aim('eid', true), Unknown, '.entity.eid')
  // it stays out of the property set: identity is not prose, so it reaches no
  // text index, no embedding, and no component's DDL
  assertEquals(v.props('entity').includes('eid'), false)
  assertEquals(v.prop('entity', 'eid'), undefined)
})

test('reverse associations derive from the reference properties', () => {
  // one reference property: the component's plural names it
  assertEquals(v.assoc('comments'), { comp: 'comment', prop: 'target' })
  // several reference properties: the property disambiguates the plural
  assertEquals(v.assoc('claims'), { comp: 'claim', prop: 'session' })
  assertEquals(v.assoc('nothings'), undefined)
  // a forward name is never shadowed
  assertEquals(v.assoc('task'), undefined)
})

test('an association names the property when a comp has several refs', () => {
  let w = loadVocab({
    $defs: {
      book: {
        component: true,
        type: 'object',
        properties: { isbn: { type: 'string' } },
      },
      member: {
        component: true,
        type: 'object',
        properties: { name: { type: 'string' } },
      },
      review: {
        component: true,
        type: 'object',
        properties: {
          book: { type: 'string', ref: 'book', death: 'cascade' },
          stars: { type: 'number' },
        },
      },
      loan: {
        component: true,
        type: 'object',
        properties: {
          book: { type: 'string', ref: 'book', death: 'cascade' },
          member: { type: 'string', ref: 'member', death: 'cascade' },
        },
      },
    },
  })
  assertEquals(w.assoc('reviews'), { comp: 'review', prop: 'book' })
  assertEquals(w.assoc('loans_book'), { comp: 'loan', prop: 'book' })
  assertEquals(w.assoc('loans_member'), { comp: 'loan', prop: 'member' })
  assertEquals(w.assoc('loans'), undefined)
  // a plural already taken names the property: `bus` is its own plural
  let x = loadVocab({
    $defs: {
      route: { component: true, type: 'object', properties: {} },
      bus: {
        component: true,
        type: 'object',
        properties: { route: { type: 'string', ref: 'route' } },
      },
    },
  })
  assertEquals(x.assoc('bus'), undefined)
  assertEquals(x.assoc('bus_route'), { comp: 'bus', prop: 'route' })
  // A path turns back only where a hop's component would stand.
  assertEquals(w.turn(['loan', 'book', 'reviews', 'review', 'stars']), 2)
  assertEquals(w.turn(['review', 'reviews']), -1)
  assertEquals(w.turn(['reviews', 'review', 'stars']), -1)
})

test('kindOf takes the most specific kind, entity as the floor', () => {
  assertEquals(v.kindOf({ task: 1, doc: 1 }), 'task')
  assertEquals(v.kindOf({ doc: 1, alias: 1 }), 'doc')
  assertEquals(v.kindOf({ blob: 1 }), 'entity') // blob is not a kind
  assertEquals(v.kindOf({}), 'entity')
  // the constraints hold in the derived order
  let at = (k: string) => v.kinds.indexOf(k)
  assert(at('task') < at('doc'))
  assert(at('project') < at('board'))
  assert(at('notice') < at('doc'))
  assert(at('doc') < at('alias'))
})

test('death worklists derive from the declarations', () => {
  let cascade = v.deaths('cascade')
  assert(cascade.some(([c, p]) => c == 'comment' && p == 'target'))
  let keep = v.deaths('keep')
  assert(keep.some(([c, p]) => c == 'memory' && p == 'scope'))
  // stamped refs stay out of the wire's cascade…
  assert(!keep.some(([c, p]) => c == 'role' && p == 'observed'))
  // …but are still reference properties
  assert(v.refProps().some(([c, p]) => c == 'role' && p == 'observed'))
})

test('a registered extension keyword is carried, not interpreted', () => {
  let words = {
    uri: 'https://example.com/vocab/shelf',
    comp: ['prefix', 'by_name'],
    prop: ['format'],
  }
  let w = loadVocab(slice, [words])
  assertEquals(w.keywords, [words])
  assertEquals(w.comp('task')?.keywords, { prefix: 'T' })
  assertEquals(w.comp('project')?.keywords, { prefix: 'P', by_name: true })
  assertEquals(w.comp('comment')?.keywords, {}) // declares none
  assertEquals(w.prop('task', 'priority')?.keywords, { format: 'priority' })
  // unregistered keywords stay invisible
  assertEquals(v.comp('task')?.keywords, {})
  assertEquals(v.prop('task', 'priority')?.keywords, {})
})

test('a `$comment` note is for the document, never the loaded word', () => {
  let w = loadVocab([{
    $defs: {
      shelf: {
        component: true,
        type: 'object',
        $comment: 'for whoever edits this',
        properties: {
          label: { type: 'string', $comment: 'also a note' },
          $comment: { type: 'string' }, // a property of that name stays
        },
      },
    },
  }, {
    $defs: {
      shelf: {
        component: true,
        extends: true,
        $comment: 'a note on an extension',
        properties: { spine: { type: 'string' } },
      },
    },
  }] as VocabDoc[])
  assertEquals(w.def('shelf')?.properties, {
    label: { type: 'string' },
    $comment: { type: 'string' },
    spine: { type: 'string' },
  })
  assert(!('$comment' in w.def('shelf')!))
})

test('the meta-schema composes with an extension vocabulary', () => {
  let words = {
    uri: 'https://example.com/vocab/shelf',
    comp: ['shelf'],
    prop: ['unit'],
    doc: { $defs: { unit: { type: 'string' } } },
  }
  let m = extendMeta([words]) as Record<string, Record<string, unknown>>
  assertEquals(m.$vocabulary['https://example.com/vocab/shelf'], true)
  let props = (k: string) =>
    (m.$defs[k] as { properties: Record<string, unknown> }).properties
  assertEquals(props('component').shelf, true) // named, undescribed
  assertEquals(props('prop').unit, { type: 'string' })
  assert(props('prop').ref) // the core keywords still stand
  // composing leaves the published meta-schema alone
  let core = metaSchema.$defs as Record<string, { properties: object }>
  assert(!('shelf' in core.component.properties))
})

test('instances check against the loaded shape', () => {
  assertEquals(v.check('task', { priority: 1, domain: 'Eng' }), [])
  assertEquals(v.check('task', { priority: 'high' }), [
    'task.priority is a number',
  ])
  assert(v.check('task', { bogus: 1 })[0].includes('task has'))
  // stamped properties refuse a write unless asked for
  assert(v.check('claim', { at: 'now' }).length == 1)
  assertEquals(v.check('claim', { at: 'now' }, { stamped: true }), [])
  assertEquals(v.check('notice', { event: 'wake' }), [])
  assert(v.check('notice', { event: 'boom' })[0].includes('one of'))
  assert(v.check('task', { domain: { nested: 1 } })[0].includes('scalar'))
})

test('JSON properties store validated JSON text', () => {
  let w = loadVocab({
    $defs: {
      config: {
        component: true,
        type: 'object',
        properties: { value: { type: 'string', format: 'json' } },
      },
    },
  })
  let c = w.prop('config', 'value')!
  assertEquals([c.category, c.scalar, c.affinity], ['scalar', 'json', 'text'])
  for (let value of [null, 'null', '{}', '[1, true]', '"text"', '0', 'false']) {
    assertEquals(w.check('config', { value }), [])
  }
  for (let value of ['', 'undefined', '{oops}', '[1,]', 'NaN', false, 42]) {
    assertEquals(w.check('config', { value }), ['config.value is JSON text'])
  }
  for (let value of [{ nested: 1 }, [1]]) {
    assert(w.check('config', { value })[0].includes('is a scalar'))
  }
})

test('object, array and union properties hold a JSON value', () => {
  let w = loadVocab({
    $defs: {
      recipe: {
        component: true,
        properties: {
          meta: { type: 'object', properties: { a: { type: 'number' } } },
          tags: { type: 'array', items: { type: 'string' } },
          any: { type: ['string', 'number', 'object'] },
        },
      },
    },
  })
  let c = w.prop('recipe', 'meta')!
  assertEquals(
    [c.category, c.scalar, c.affinity, c.types],
    ['scalar', 'jsonb', 'blob', ['object']],
  )
  assertEquals(w.prop('recipe', 'any')!.types, ['string', 'number', 'object'])
  let ok = { meta: { a: 1 }, tags: ['x'], any: 'text' }
  assertEquals(w.check('recipe', ok), [])
  assertEquals(w.check('recipe', { any: 2.5 }), [])
  assertEquals(w.check('recipe', { meta: [1], tags: {}, any: true }), [
    'recipe.meta is an object',
    'recipe.tags is an array',
    'recipe.any is a string or a number or an object',
  ])
})

test('a property with no type is refused, never read as text', () => {
  let load = (s: PropSchema) =>
    loadVocab({ $defs: { x: { component: true, properties: { c: s } } } })
  for (let s of [{}, { enum: ['a'] }, { format: 'date-time' }]) {
    assertThrows(() => load(s), Error, 'x.c declares no type')
  }
})

test('a string property casts what it is sent to a string', () => {
  let w = loadVocab({
    $defs: {
      note: {
        component: true,
        properties: {
          text: { type: 'string' },
          state: { type: 'string', enum: ['1', 'true'] },
          raw: { type: 'string', format: 'json' },
          n: { type: 'number' },
          meta: { type: 'object' },
          about: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
    },
  })
  assertEquals(
    cast(w, 'note', {
      text: 5,
      state: true,
      raw: { a: [1] },
      n: 5,
      meta: { a: 1 },
      about: 7,
    }),
    {
      text: '5',
      state: 'true',
      raw: '{"a":[1]}',
      n: 5,
      meta: { a: 1 },
      about: 7,
    },
  )
  assertEquals(cast(w, 'note', { text: null }), { text: null })
})

test('a time property holds a timestamp as its UTC instant', () => {
  let w = loadVocab({
    $defs: {
      meeting: {
        component: true,
        properties: {
          starts: { type: 'string', format: 'date-time' },
          place: { type: 'string' },
        },
      },
    },
  })
  assertEquals(
    cast(w, 'meeting', {
      starts: '2026-12-21T18:00:00-05:00',
      place: '2026-12-21T18:00:00-05:00',
    }),
    {
      starts: '2026-12-21T23:00:00.000Z',
      place: '2026-12-21T18:00:00-05:00',
    },
  )
  assertEquals(cast(w, 'meeting', { starts: 'soon' }), { starts: 'soon' })
})

test('number and priority properties refuse non-finite values', () => {
  for (let format of [undefined, 'priority']) {
    let w = loadVocab({
      $defs: {
        reading: {
          component: true,
          properties: { value: { type: 'number', format } },
        },
      },
    })
    for (let value of [NaN, Infinity, -Infinity]) {
      assertEquals(w.check('reading', { value }), [
        'reading.value is a number',
      ])
    }
    for (let value of [null, 0, -1, 1.5, Number.MAX_VALUE]) {
      assertEquals(w.check('reading', { value }), [])
    }
  }
})

test('a computed property reads but never writes', () => {
  let w = loadVocab({
    $defs: {
      task: {
        component: true,
        type: 'object',
        kind: true,
        properties: {
          priority: { type: 'number' },
          status: { type: 'string', enum: ['open', 'done'], computed: true },
        },
      },
    },
  })
  assertEquals(w.comp('task')?.writable, ['priority'])
  assertEquals(w.aim('task.status'), [{ comp: 'task', prop: 'status' }])
  assertEquals(w.prop('task', 'status')?.computed, true)
  assert(w.check('task', { status: 'open' }).length == 1)
})

test('the order refuses cycles', () => {
  assertThrows(
    () => kindOrder(['a', 'b'], (k) => (k == 'a' ? ['b'] : ['a'])),
    Error,
    'cycle',
  )
})

test('a `before` naming an absent kind is no constraint', () => {
  // a document composes in any subset: an unloaded target just drops out
  assertEquals(kindOrder(['a'], () => ['ghost']), ['a'])
  assertEquals(kindOrder(['b', 'a'], (k) => (k == 'b' ? ['ghost'] : [])), [
    'a',
    'b',
  ])
  // but the same `before` binds once the target is present
  assertEquals(kindOrder(['a', 'b'], (k) => (k == 'b' ? ['a'] : [])), [
    'b',
    'a',
  ])
})

test('the fleet order is unchanged: memory and project precede doc', () => {
  // the `before: doc` constraints still bind when doc loads alongside them
  let at = (k: string) => v.kinds.indexOf(k)
  assert(at('memory') < at('doc'))
  assert(at('project') < at('doc'))
})

test('a mark names an entity only where no other kind does', () => {
  let kind = (before: string[] = [], properties = {}) => ({
    component: true,
    type: 'object' as const,
    kind: true,
    before,
    properties,
  })
  let stamp = { type: 'string' as const, stamped: true }
  let w = loadVocab({
    $defs: {
      comment: kind(),
      doc: kind(),
      memory: kind(['doc'], { at: stamp, by: stamp }),
      task: kind(['doc']),
    },
  })
  assertEquals(w.kindOf({ doc: 1, memory: 1 }), 'memory')
  assertEquals(w.kindOf({ comment: 1, doc: 1, memory: 1 }), 'comment')
  assertEquals(w.kindOf({ doc: 1, memory: 1, task: 1 }), 'task')
})

// A small shop of shapes: a task, a decision that is a task too, a claim mark.
let shapes = (
  kinds: VocabDoc['kinds'],
  extra: Record<string, PropSchema> = {},
) =>
  loadVocab({
    label: '@shop/task',
    $defs: {
      task: { component: true, kind: true, prefix: 'T', before: ['doc'] },
      doc: { component: true, kind: true },
      decision: { component: true },
      proposed: { component: true },
      ...extra,
    },
    kinds,
  })

test('a kind is declared beside $defs, or by a component of its name', () => {
  let w = shapes({
    decision: {
      title: 'Decision',
      is: ['task', 'decision'],
      with: { doc: true, proposed: {} },
      prefix: 'Q',
      examples: [{ task: {}, decision: {}, doc: { title: 'Ship?' } }],
    },
  })
  assertEquals(w.kind('decision'), {
    name: 'decision',
    label: 'decision',
    title: 'Decision',
    is: ['task', 'decision'],
    with: { doc: true, proposed: {} },
    before: [],
    prefix: 'Q',
    examples: [{ task: {}, decision: {}, doc: { title: 'Ship?' } }],
    namespace: { label: '@shop/task' },
  })
  // `kind: true`, its `before` and `prefix` load as the kind of that name
  assertEquals(w.kind('task'), {
    name: 'task',
    label: 'task',
    is: ['task'],
    with: {},
    before: ['doc'],
    prefix: 'T',
    examples: [],
    namespace: { label: '@shop/task' },
  })
  // `is` left out is the component of the kind's own name
  assertEquals(shapes({ proposed: {} }).kind('proposed')?.is, ['proposed'])
  assertEquals(w.kind('proposed'), undefined)
  assertEquals(w.comp('task')?.kind, true)
  assertEquals(w.comp('decision')?.kind, false)
})

test('a kind sorts before the kinds it contains, and names what it all holds', () => {
  let w = shapes({ decision: { is: ['task', 'decision'] } })
  assertEquals(w.kinds, ['decision', 'task', 'doc'])
  assertEquals(w.kindOf({ task: 1, decision: 1, doc: 1 }), 'decision')
  assertEquals(w.kindOf({ task: 1, doc: 1 }), 'task')
  // a part alone is no decision
  assertEquals(w.kindOf({ decision: 1 }), 'entity')
  // `with` counts toward containment: a proposal carrying a doc precedes doc
  let p = shapes({ proposal: { is: ['proposed'], with: { doc: true } } })
  assertEquals(p.kinds, ['proposal', 'task', 'doc'])
  assertEquals(p.kindOf({ proposed: 1, doc: 1 }), 'proposal')
})

test('the kinds index lines up each kind with an example, as its examples carry it', () => {
  let w = shapes({
    decision: {
      is: ['task', 'decision'],
      with: { doc: true, proposed: {} },
      prefix: 'Q',
      examples: [
        { entity: { eid: 'q1' }, task: {}, decision: { question: 'Ship?' } },
        { decision: { choices: [] }, doc: { title: 'Ship?' }, cites: {} },
      ],
    },
    anchor: { is: ['proposed'], examples: [{ proposed: {} }] },
  })
  // alphabetical; task and doc declare no example; `is`, then `with`, then
  // any other component an example carries, with every property one gives it
  assertEquals(kindsIndex(w).split('\n').slice(-2), [
    '- anchor: proposed{}',
    '- decision (Q-): task{} decision{question, choices} doc{title} proposed{} cites{}',
  ])
})

test('a kind declared twice is refused', () => {
  assertThrows(
    () => shapes({ task: {} }),
    Error,
    "kind 'task' is declared twice",
  )
  assertThrows(() => shapes({ odd: { is: [] } }), Error, 'says no component')
})

test('indexes merge the property flag with the composite lists', () => {
  let w = loadVocab({
    $defs: {
      space: {
        component: true,
        type: 'object',
        properties: { slug: { type: 'string', unique: true } },
      },
      app: {
        component: true,
        type: 'object',
        unique: [['space', 'slug']],
        index: [['space', 'version']],
        properties: {
          slug: { type: 'string' },
          space: { type: 'string', ref: 'entity', death: 'cascade' },
          version: { type: 'number' },
          hot: { type: 'boolean', index: true },
          // computed: no cell to index
          rank: { type: 'number', computed: true, index: true },
        },
      },
      alias: {
        component: true,
        type: 'object',
        properties: { slug: { type: 'string' } },
      },
    },
  })
  assertEquals(w.indexes('space'), [{ props: ['slug'], unique: true }])
  assertEquals(w.indexes('app'), [
    { props: ['hot'], unique: false },
    { props: ['space', 'slug'], unique: true },
    { props: ['space', 'version'], unique: false },
  ])
  assertEquals(w.indexes('alias'), [])
  assertEquals(w.indexes('nobody'), [])
})

test('one pair declared twice is one index, unique if either said so', () => {
  let w = loadVocab({
    $defs: {
      shelf: {
        component: true,
        type: 'object',
        unique: [['aisle']],
        index: [['aisle']],
        properties: { aisle: { type: 'string', index: true } },
      },
    },
  })
  assertEquals(w.indexes('shelf'), [{ props: ['aisle'], unique: true }])
})

test('a word has one home across documents', () => {
  assertThrows(
    () =>
      loadVocab([slice, {
        $defs: {
          doc: {
            component: true,
            type: 'object',
          },
        },
      }]),
    Error,
    'declared twice',
  )
  // Where both documents say whose they are, the refusal names both.
  let doc = { component: true, type: 'object' }
  assertThrows(
    () =>
      loadVocab([
        { label: '@a/one', $defs: { doc } },
        { label: '@a/two', $defs: { doc } },
      ]),
    Error,
    "component 'doc' is declared twice, by @a/one and by @a/two",
  )
  assertThrows(
    () =>
      loadVocab([
        { label: '@a/one', $defs: { doc } },
        { label: '@a/one', $defs: { doc } },
      ]),
    Error,
    "component 'doc' is declared twice, by @a/one loaded twice",
  )
})

test('one namespace saying a word again under its identity says one word', () => {
  let $id = `urn:uuid:${crypto.randomUUID()}`
  let room = { $id, component: true, type: 'object' } as const
  let stored = {
    $id: 'urn:uuid:146f1fca-6f6a-45d3-8eec-450799f772c7',
    label: '@a/game',
    $defs: { room: { ...room, description: 'as stored' } },
  }
  let imported = { $id: stored.$id, $defs: { room } }
  let v = loadVocab([stored, imported])
  assertEquals(v.all, ['room'])
  assertEquals(v.comp('room')?.description, 'as stored')
})

// The spine's case: a plugin keeps a property beside every entity without
// declaring a second `entity`.
let spine: VocabDoc = {
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { archetype: { type: 'string', stamped: true } },
    },
  },
}
let adds = (
  properties: Record<string, PropSchema>,
  more: PropSchema = {},
): VocabDoc => ({
  $defs: { entity: { component: true, extends: true, properties, ...more } },
})

test('an extension adds its properties to the component another document declares', () => {
  let v = loadVocab([spine, adds({ num: { type: 'number', stamped: true } })])
  assertEquals(v.props('entity'), ['archetype', 'num'])
  assertEquals(v.comp('entity')!.wire, false)
  assertEquals(v.prop('entity', 'num')!.stamped, true)
  // And the order the documents arrive in decides nothing.
  assertEquals(
    loadVocab([adds({ num: { type: 'number' } }), spine]).props('entity'),
    ['archetype', 'num'],
  )
})

test('an extension of a component nobody declares is refused', () => {
  assertThrows(
    () => loadVocab([adds({ num: { type: 'number' } })]),
    Error,
    'extends a component no document declares',
  )
})

test('an extension may not redeclare a property or restate the component', () => {
  assertThrows(
    () => loadVocab([spine, adds({ archetype: { type: 'string' } })]),
    Error,
    "already declares a 'archetype' property",
  )
  assertThrows(
    () => loadVocab([spine, adds({ num: { type: 'number' } }, { kind: true })]),
    Error,
    'may only add properties',
  )
})

test('every stored reference is indexed without an opt-in', () => {
  let ref = { type: 'string', ref: 'entity', death: 'keep' }
  let w = loadVocab({
    $defs: {
      link: {
        component: true,
        type: 'object',
        wire: false,
        properties: {
          target: ref,
          by: { ...ref, stamped: true },
          explicit: { ...ref, index: true },
          off: { ...ref, index: false },
          unique: { ...ref, unique: true },
          computed: { ...ref, computed: true },
          scalar: { type: 'string' },
        },
      },
    },
  })
  assertEquals(w.indexes('link'), [
    { props: ['explicit'], unique: false },
    { props: ['unique'], unique: true },
    { props: ['target'], unique: false },
    { props: ['by'], unique: false },
    { props: ['off'], unique: false },
  ])
})

test('a unique index stands for an index of what it starts with', () => {
  let ref = { type: 'string', ref: 'entity', death: 'cascade' }
  let w = loadVocab({
    $defs: {
      line: {
        component: true,
        type: 'object',
        unique: [['session', 'seq'], {
          props: ['actor', 'at'],
          present: ['at'],
        }],
        properties: {
          session: { ...ref, index: true },
          seq: { type: 'number' },
          actor: { ...ref, index: true },
          at: { type: 'string' },
        },
      },
    },
  })
  assertEquals(w.indexes('line'), [
    { props: ['actor'], unique: false },
    { props: ['session', 'seq'], unique: true },
    { props: ['actor', 'at'], unique: true, present: ['at'] },
  ])
})

test('only the leading reference is covered by a composite index', () => {
  for (
    let declaration of [
      { index: [['from', 'to']] },
      { unique: [['from', 'to']] },
      { identity: ['from', 'to'] },
    ]
  ) {
    let ref = { type: 'string', ref: 'entity', death: 'cascade' }
    let w = loadVocab({
      $defs: {
        link: {
          component: true,
          type: 'object',
          ...declaration,
          properties: { from: ref, to: ref },
        },
      },
    })
    assertEquals(w.indexes('link'), [
      { props: ['from', 'to'], unique: !('index' in declaration) },
      { props: ['to'], unique: false },
    ])
  }
})

test('a reference leading only a partial composite index gets its own index', () => {
  let ref = { type: 'string', ref: 'entity', death: 'cascade' }
  let w = loadVocab({
    $defs: {
      knock: {
        component: true,
        type: 'object',
        index: [{ props: ['from', 'at'], present: ['at'] }],
        properties: { from: ref, at: { type: 'string' } },
      },
    },
  })
  assertEquals(w.indexes('knock'), [
    { props: ['from', 'at'], unique: false, present: ['at'] },
    { props: ['from'], unique: false },
  ])
})

test('a partial composite index over the rows holding its reference leads it', () => {
  let ref = { type: 'string', ref: 'entity', death: 'keep' }
  let w = loadVocab({
    $defs: {
      created: {
        component: true,
        type: 'object',
        index: [{ props: ['via', 'at'], present: ['via'] }],
        properties: { via: ref, at: { type: 'string' } },
      },
    },
  })
  assertEquals(w.indexes('created'), [
    { props: ['via', 'at'], unique: false, present: ['via'] },
  ])
})

test('native constraints interrogate: integer, required, default', () => {
  let w = loadVocab({
    $defs: {
      created: {
        component: true,
        type: 'object',
        required: ['at'],
        properties: {
          at: { type: 'string', format: 'date-time', default: { now: true } },
          by: { type: 'string', ref: 'entity', death: 'keep' },
        },
      },
      repo: {
        component: true,
        type: 'object',
        required: ['base'],
        properties: {
          base: { type: 'string', default: 'main' },
          push: { type: 'boolean', default: false },
          seq: { type: 'integer' },
          score: { type: 'number' },
        },
      },
    },
  })
  let at = w.prop('created', 'at')!
  assertEquals([at.required, at.default, at.scalar], [
    true,
    { now: true },
    'time',
  ])
  assertEquals(w.prop('created', 'by')!.required, false)
  assertEquals(w.prop('repo', 'base')!.default, { value: 'main' })
  assertEquals(w.prop('repo', 'push')!.default, { value: false })
  // `integer` is native JSON Schema saying the value has no fraction, and the
  // store keeps it that way; a plain number stores as real.
  assertEquals(w.prop('repo', 'seq')!.affinity, 'integer')
  assertEquals(w.prop('repo', 'score')!.affinity, 'real')
  assertEquals(w.prop('repo', 'seq')!.default, undefined)
})

test('a composite entry may be partial: the properties a row must hold', () => {
  let w = loadVocab({
    $defs: {
      output: {
        component: true,
        type: 'object',
        unique: [{ props: ['key'], present: ['key'] }],
        index: [['source']],
        properties: {
          key: { type: 'string' },
          source: { type: 'integer' },
        },
      },
    },
  })
  assertEquals(w.indexes('output'), [
    { props: ['key'], unique: true, present: ['key'] },
    { props: ['source'], unique: false },
  ])
})

test('a property says for itself whether its words are searched', () => {
  let w = loadVocab({
    $defs: {
      recipe: {
        component: true,
        type: 'object',
        properties: {
          note: { type: 'string', search: true },
          origin: { type: 'string' },
        },
      },
    },
  })
  assertEquals(w.prop('recipe', 'note')!.search, true)
  assertEquals(w.prop('recipe', 'origin')!.search, false)
})

test('a component names the text its entities are found by, from another package', () => {
  let talk = (search: unknown, more: Record<string, PropSchema> = {}) =>
    loadVocab([
      {
        $defs: {
          entry: {
            component: true,
            type: 'object',
            search,
            properties: { seq: { type: 'number' }, ...more },
          } as PropSchema,
        },
      },
      {
        $defs: {
          content: {
            component: true,
            type: 'object',
            properties: { body: { type: 'string' }, n: { type: 'number' } },
          },
          note: {
            component: true,
            type: 'object',
            properties: { text: { type: 'string' } },
          },
        },
      },
    ])
  assertEquals(talk(['content.body']).comp('entry')!.search, ['content.body'])
  assertEquals(talk(undefined).comp('entry')!.search, [])
  // Text from a package this graph does not compose is none to find it by.
  assertEquals(talk(['letter.body']).comp('entry')!.search, [])
  for (
    let [said, why] of [
      [['content.words'], 'no declared property'],
      [['content.n'], 'not stored text'],
      [['content.body', 'note.text'], 'one component'],
      [true, 'names its text'],
    ] as const
  ) assertThrows(() => talk(said), Error, why)
  assertThrows(
    () => talk(['content.body'], { said: { type: 'string', search: true } }),
    Error,
    'searched already',
  )
})

test('a component says which namespace declared it, or its document does', () => {
  let one = (comp: PropSchema, doc: Partial<VocabDoc> = {}) =>
    loadVocab({ ...doc, $defs: { book: comp } }).comp('book')?.namespace
  let book: PropSchema = { component: true, type: 'object' }
  assertEquals(one(book), undefined)
  assertEquals(one(book, { label: '@yaks/shelf' }), { label: '@yaks/shelf' })
  assertEquals(one(book, { $id: urn(SHELF), label: '@yaks/shelf' }), {
    id: SHELF,
    label: '@yaks/shelf',
  })
  // A vocabulary reported out of several packages says it per component.
  assertEquals(one({ ...book, label: '@yaks/shop' }), { label: '@yaks/shop' })
})

// Identities, as a vocab.json carries them.
let urn = (id: string) => `urn:uuid:${id}`
let [SHELF, TRIP, MODEL, COST, TRIP_COST, EUROS, DOLLARS, TIP, TAB] = Array
  .from({ length: 9 }, () => crypto.randomUUID())
let cost = (
  id: string,
  prop: string,
  pid: string,
): PropSchema => ({
  $id: urn(id),
  component: true,
  type: 'object',
  properties: { [prop]: { $id: urn(pid), type: 'number' } },
})
let model: VocabDoc = {
  $id: urn(MODEL),
  label: '@yaks/model',
  $defs: { cost: cost(COST, 'dollars', DOLLARS) },
}
let trip: VocabDoc = {
  $id: urn(TRIP),
  label: 'yourname/trip',
  $defs: { cost: cost(TRIP_COST, 'euros', EUROS) },
}

test('each component and property carries the identity its $id gives', () => {
  let v = loadVocab(model)
  assertEquals(v.comp('cost')?.id, COST)
  assertEquals(v.comp('cost')?.namespace, { id: MODEL, label: '@yaks/model' })
  assertEquals(v.prop('cost', 'dollars')?.id, DOLLARS)
  assertEquals(v.word(COST), { comp: 'cost' })
  assertEquals(v.word(DOLLARS), { comp: 'cost', prop: 'dollars' })
  assertEquals(v.word(TRIP_COST), undefined)
  // A word with no $id, or one that is not a urn:uuid, has no identity.
  let plain = loadVocab({
    $id: 'https://example.test/plain',
    $defs: {
      note: { component: true, properties: { text: { type: 'string' } } },
    },
  })
  assertEquals(plain.comp('note')?.id, undefined)
  assertEquals(plain.comp('note')?.namespace, undefined)
  assertEquals(plain.prop('note', 'text')?.id, undefined)
})

test('two namespaces may declare one label, each held under its full label', () => {
  let v = loadVocab([model, trip])
  assertEquals(v.all, ['@yaks/model:cost', 'yourname/trip:cost'])
  assertEquals(v.comp('cost'), undefined)
  assertEquals(v.word(TRIP_COST), { comp: 'yourname/trip:cost' })
  assertEquals(v.comp(TRIP_COST)?.namespace?.label, 'yourname/trip')
  assertEquals(v.comp(TRIP_COST)?.label, 'cost')
  assertEquals(v.props(COST), ['dollars'])
  assertEquals(v.prop(TRIP_COST, 'euros')?.id, EUROS)
  // A namespace with no label to write is held under the identity.
  let nameless = loadVocab([model, { ...trip, label: undefined }])
  assertEquals(nameless.all, ['@yaks/model:cost', TRIP_COST].sort())
  // A label one namespace says twice is still refused, as is one said by
  // words with no identity to tell them apart.
  assertThrows(
    () => loadVocab([model, { ...trip, $id: urn(MODEL) }]),
    Error,
    "component 'cost' is declared twice",
  )
  let bare = (label: string): VocabDoc => ({
    label,
    $defs: { cost: { component: true, type: 'object' } },
  })
  assertThrows(
    () => loadVocab([bare('@yaks/model'), bare('yourname/trip')]),
    Error,
    "component 'cost' is declared twice, by @yaks/model and by yourname/trip",
  )
  // One identity on two words is refused too.
  assertThrows(
    () =>
      loadVocab([model, {
        ...trip,
        $defs: { tab: cost(COST, 'euros', EUROS) },
      }]),
    Error,
    `'cost' and 'tab' are both declared as ${COST}`,
  )
})

test('two properties of one label on one component are still refused', () => {
  let tip: VocabDoc = {
    $id: urn(TRIP),
    label: 'yourname/trip',
    $defs: {
      cost: {
        $id: urn(COST),
        component: true,
        extends: true,
        properties: { tip: { $id: urn(TIP), type: 'number' } },
      },
    },
  }
  // An extension names the word it extends by identity where its label is
  // shared, and the property it adds carries its own.
  let v = loadVocab([model, trip, tip])
  assertEquals(v.props(COST), ['dollars', 'tip'])
  assertEquals(v.word(TIP), { comp: '@yaks/model:cost', prop: 'tip' })
  assertThrows(
    () =>
      loadVocab([model, trip, {
        label: 'yourname/tab',
        $defs: { cost: { component: true, extends: true } },
      }]),
    Error,
    "'cost' extends a component @yaks/model and yourname/trip each declare",
  )
  assertThrows(
    () =>
      loadVocab([model, {
        $defs: {
          cost: {
            component: true,
            extends: true,
            properties: { dollars: { $id: urn(TAB), type: 'number' } },
          },
        },
      }]),
    Error,
    "'cost' already declares a 'dollars' property",
  )
})

test('a kind carries its identity, and two namespaces may declare one', () => {
  let kind = (ns: VocabDoc, id: string, is = 'cost'): VocabDoc => ({
    ...ns,
    kinds: { bill: { $id: urn(id), is: [is] } },
  })
  let one = loadVocab(kind(model, TAB))
  assertEquals(one.kind('bill')?.id, TAB)
  assertEquals(one.word(TAB), { kind: 'bill' })
  assertEquals(one.kind('cost'), undefined)
  let v = loadVocab([model, kind({ ...trip, $defs: {} }, TIP)])
  assertEquals(v.kind('bill')?.namespace?.label, 'yourname/trip')
  let both = loadVocab([
    kind({ ...model, $defs: {} }, TAB),
    kind({ ...trip, $defs: {} }, TIP, 'tab'),
  ])
  assertEquals(both.kind(TAB)?.namespace?.label, '@yaks/model')
  assertEquals(both.kind(TIP)?.namespace?.label, 'yourname/trip')
  assertEquals(both.kind(TIP)?.label, 'bill')
  assertEquals(both.kind('bill'), undefined)
})

// A value compared with a component is refused with the forms that compare
// one. Each row: path, operator, value, and what the refusal says.
test('a value compared with a component names the properties that hold one', () => {
  let w = loadVocab({
    $defs: {
      entity: {
        component: true,
        type: 'object',
        properties: { num: { type: 'number', stamped: true } },
      },
      book: {
        component: true,
        type: 'object',
        properties: {
          title: { type: 'string' },
          price: { type: 'number' },
          cover: { type: 'object' },
          author: { type: 'string', ref: 'entity' },
        },
      },
      signed: { component: true, type: 'object', properties: {} },
    },
  })
  for (
    let [path, op, value, said] of [
      ['book', '~=', 'dune', 'Try .book.title~=dune.'],
      [
        'book',
        '<',
        '9',
        'Try .book.title<9 or .book.price<9.',
      ],
      [
        'entity',
        '~=',
        'two words',
        'Use the bare word "two words" to search all indexed text.',
      ],
      ['entity', '=', 'B-3', 'Try .entity.eid=B-3 or .entity.num=B-3.'],
      [
        'book.author.book',
        '=',
        'x',
        'Try .book.author.book.title=x',
      ],
      [
        'signed',
        '=',
        'yes',
        'Use .signed for presence or !signed for absence.',
      ],
    ]
  ) {
    assert(
      valueless(w, path, op, value).includes(said),
      `${path}${op}${value}`,
    )
  }
})

// A name asked of a marker leads with the one likely meaning: a kind's title,
// or the marker's description, never a list of every component that declares
// a property of that name.
test('a name asked of a marker leads with what it means', () => {
  let named = Object.fromEntries(
    ['a', 'b', 'c', 'd'].map((c) => [c, {
      component: true,
      properties: { name: { type: 'string' } },
    }]),
  )
  let w = loadVocab({
    $defs: {
      ...named,
      doc: { component: true, properties: { title: { type: 'string' } } },
      person: { component: true, properties: {} },
      tag: {
        component: true,
        description: 'named by its eid.',
        properties: {},
      },
    },
    kinds: {
      person: {
        with: { doc: true },
        examples: [{ person: {}, doc: { title: 'Ada Lovelace' } }],
      },
    },
  })
  let person = assertThrows(() => w.aim('person.name'), Unknown).message
  assertStringIncludes(
    person,
    "person.name — a person's name is its doc.title: " +
      '.person&.doc.title="Ada Lovelace"',
  )
  assertEquals(
    assertThrows(() => w.aim('tag.name'), Unknown).message,
    'unknown property: tag.name — tag: named by its eid; tag is a marker ' +
      'with no properties. Use .tag to test for presence or !tag to test ' +
      'for absence',
  )
})

test('a created_at a component lacks is pointed to the row, not elsewhere', () => {
  let time = { type: 'string', format: 'date-time' }
  let w = loadVocab({
    $defs: {
      order: {
        component: true,
        properties: { payer: { type: 'string' }, updated: time },
      },
      metadata: {
        component: true,
        properties: { created_at: time, created_by: { type: 'string' } },
      },
    },
  })
  for (
    let [prop, own] of [
      ['created_at', '.created.at'],
      ['updated_at', '.updated.at'],
      ['created_by', '.created.by'],
      ['updated_by', '.updated.by'],
    ]
  ) {
    let { message } = assertThrows(() => w.aim(`order.${prop}`), Unknown)
    assertStringIncludes(
      message,
      `unknown property: order.${prop} — Try \`${own}\``,
    )
    assert(!message.includes('metadata'), message)
  }
  assertEquals(w.aim('metadata.created_at'), [
    { comp: 'metadata', prop: 'created_at' },
  ])
})

// A property no component declares is refused with the component's shape, and
// with its description where nothing closer can be named.
test('an unknown property is refused with what its component holds', () => {
  let w = loadVocab({
    $defs: {
      book: {
        component: true,
        type: 'object',
        description: 'a book; who has it is read from the loan of it',
        properties: { title: { type: 'string' } },
      },
      alias: {
        component: true,
        type: 'object',
        description: 'a stable name for an entity',
        properties: {},
      },
      loan: {
        component: true,
        type: 'object',
        properties: {
          of: { type: 'string', ref: 'book' },
          title: { type: 'string' },
          count: { type: 'number' },
        },
      },
      speech: {
        component: true,
        properties: { voice: { type: 'string' } },
      },
    },
    kinds: { alias: { with: { book: true } } },
  })
  assertEquals(
    unknownProps(w, 'book', ['name']),
    'unknown property: book.name — book has title (string); book: a book; ' +
      'who has it is read from the loan of it',
  )
  // what an entity is called is its title, and the refusal leads with it
  assertEquals(
    unknownProps(w, 'alias', ['name']),
    "unknown property: alias.name — an alias's name is its book.title: " +
      '.alias&.book.title=…. alias is a marker with no properties. Use ' +
      '.alias to test for presence or !alias to test for absence',
  )
  assertThrows(() => w.aim('alias.title'), Unknown, 'Try `.alias&.book.title`')
  let voice = assertThrows(() => w.aim('alias.voice'), Unknown, '.speech.voice')
  assertStringIncludes(voice.message, 'alias: a stable name for an entity')
  assertThrows(() => w.aim('alias.loan.title'), Unknown, '.alias&.loan.title')
  assertEquals(w.aim('loan.of.book.title'), [
    { comp: 'loan', prop: 'of' },
    { comp: 'book', prop: 'title' },
  ])
  // a slip is told the name it was closest to, and the spine's id is its eid
  // an operator word is taught the grammar's form, not a spelling neighbour
  assertEquals(
    unknownProps(w, 'book', ['in']),
    'unknown property: book.in — a query has no in: a list value is ' +
      'membership, so .book.<prop>=a,b,c equals any of a, b and c; book has ' +
      'title (string)',
  )
  // a directive is said as its own clause, not as another component's property
  let count = assertThrows(() => w.aim('book.count'), Unknown)
  assertStringIncludes(
    count.message,
    'count is a directive, not a property: .book .count',
  )
  assert(!count.message.includes('loan.count'))
  assertEquals(
    unknownProps(w, 'book', ['titles']),
    'unknown property: book.titles (closest declared: book.title) — book has ' +
      'title (string)',
  )
  assertStringIncludes(
    unknownProps(w, 'entity', ['id']),
    'entity.id (closest declared: entity.eid) — entity has eid (the ' +
      "entity's id: .entity.eid=T-12 or .entity.eid=#<hex>",
  )
  // where nothing is numbered, a number is refused as such
  assertStringIncludes(
    unknownProps(w, 'entity', ['num']),
    'this store numbers no entities',
  )
  // a caller's `at` is pointed to the row's time, not to a spelling neighbour
  assertStringIncludes(
    unknownProps(w, 'book', ['at']),
    "Try `.created.at` or `.updated.at` for a row's time",
  )
  assert(!unknownProps(w, 'book', ['at']).includes('closest declared'))
  // and its `author` to the row's writer
  assertStringIncludes(
    unknownProps(w, 'book', ['author']),
    'Try `.created.by` or `.updated.by` for who wrote a row',
  )
  // a component named as a property is worn beside it
  assertStringIncludes(
    unknownProps(w, 'alias', ['book']),
    'an entity wearing both is .alias&.book.title=…',
  )
  // a kind the component references is reached through the reference
  assertStringIncludes(
    unknownProps(w, 'loan', ['book']),
    'unknown property: loan.book — loan.of references the book: ' +
      '.loan.of.book.title=… or its own .loan.title=…; loan has',
  )
})

test('a property miss names the own property that means it before one a reference away', () => {
  let w = loadVocab({
    $defs: {
      app: { component: true, properties: { slug: { type: 'string' } } },
      app_review: { component: true, properties: { role: { type: 'string' } } },
      link: { component: true, properties: { roles: { type: 'string' } } },
      grant: {
        component: true,
        properties: {
          app: { type: 'string', ref: 'entity' },
          access: { type: 'string', description: 'the role: owner or viewer' },
        },
      },
    },
  })
  for (let word of ['role', 'roles']) {
    let { message } = assertThrows(() => w.aim(`grant.${word}`), Unknown)
    assertStringIncludes(message, '(closest declared: grant.access)')
    assert(!message.includes('Try'), message)
  }
})

test('an unknown property names the component joining two kinds', () => {
  let w = loadVocab({
    $defs: {
      shelf: { component: true, properties: {} },
      book: {
        component: true,
        properties: { title: { type: 'string' } },
      },
      placement: {
        component: true,
        properties: {
          shelf: { type: 'string', ref: 'entity' },
          volume: { type: 'string', ref: 'book' },
          publication: { type: 'string', ref: 'entity' },
        },
      },
      label: {
        component: true,
        properties: {
          shelf: { type: 'string' },
          book: { type: 'string', ref: 'entity' },
        },
      },
    },
    kinds: { shelf: {}, book: {}, publication: { is: ['book', 'label'] } },
  })
  let message = assertThrows(() => w.aim('shelf.book'), Unknown).message
  assertStringIncludes(message, '.placement.shelf=…&.placement.volume=…')
  assert(!message.includes('.shelf&.book'))
  assert(!message.includes('.label.'))
  let kindOnly = assertThrows(() => w.aim('shelf.publication'), Unknown)
  assertStringIncludes(
    kindOnly.message,
    '.placement.shelf=…&.placement.publication=…',
  )
})

test('an unknown property names a join between components without kinds', () => {
  let w = loadVocab({
    $defs: {
      artifact: {
        component: true,
        properties: { size: { type: 'number' } },
      },
      call: {
        component: true,
        properties: { name: { type: 'string' } },
      },
      built: {
        component: true,
        properties: {
          artifact: { type: 'string', ref: 'artifact' },
          call: { type: 'string', ref: 'call' },
        },
      },
      attachment: {
        component: true,
        properties: {
          artifact: { type: 'string', ref: 'artifact' },
          call: { type: 'string' },
        },
      },
    },
  })
  let message = assertThrows(() => w.aim('artifact.call'), Unknown).message
  assertStringIncludes(message, '.built.artifact=…&.built.call=…')
  assert(!message.includes('.artifact&.call'))
  assert(!message.includes('.attachment.'))
})

// A name alone that no component has is refused with where to look: the
// components a kind of that name is, a near component, or a near property with
// its component; the eid alone is the spine's.
test('a name alone that names no component says what it is closest to', () => {
  let w = loadVocab({
    $defs: {
      seat: {
        component: true,
        type: 'object',
        properties: { row: { type: 'string' }, booking: { type: 'string' } },
      },
      venue: {
        component: true,
        type: 'object',
        properties: { seats: { type: 'number' } },
      },
    },
    kinds: { booking: { is: ['seat', 'venue'] } },
  })
  let said = (path: string) => {
    try {
      w.aim(path)
    } catch (e) {
      return (e as Error).message
    }
  }
  assertEquals(said('eid'), undefined)
  assertEquals(w.aim('eid'), w.aim('entity.eid'))
  assertEquals(
    said('booking'),
    '.booking names a kind, not a component: a booking is .seat&.venue, ' +
      'and a property is named on one of them (.seat.<prop>)',
  )
  let misspelling = loadVocab({
    $defs: {
      first: { component: true, properties: { tattle: { type: 'string' } } },
      second: { component: true, properties: { title: { type: 'string' } } },
    },
  })
  assertThrows(
    () => misspelling.aim('titele'),
    Unknown,
    'closest declared: .second.title, .first.tattle',
  )
  assertEquals(
    said('seet'),
    'no component called seet (closest declared: .seat)',
  )
  assertEquals(
    said('rows'),
    'no component called rows (closest declared: .seat.row)',
  )
  assertEquals(
    said('seat.row.in'),
    'no component called in — a query has no in: a list value is membership, so ' +
      '.seat.row=a,b,c equals any of a, b and c',
  )
  assertEquals(
    said('on'), // one edit is half a two-letter word: no slip of .seat.row
    'no component called on — no property has that name either; the nearest declared: ' +
      '.seat.row, .seat, .venue',
  )
  assertEquals(
    said('sandwich'),
    'no component called sandwich — no property has that name either; the nearest declared: .seat.booking, ' +
      '.seat.row, .seat',
  )
})
