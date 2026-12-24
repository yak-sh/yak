// The two tools a kind is worth: what they are called, what they ask for, what
// they say, and the two ways an app declines them. The kernel half — the same
// manifest through app_deploy and a call at the MCP door — is in workers/yak mcp_test.ts. Below them, the old command grammar
// a kept release declares, read as the new.
import { whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert'
import { generated, index, readTools, withKinds } from './app-commands.ts'
import { manifest as appDoc } from '@yaks/platform/manifest'
import { filled, parseTools, schemaOf } from '@yaks/tools/declared'

let box = {
  $defs: {
    recipe: {
      component: true,
      type: 'object',
      kind: true,
      description: 'a dish somebody cooks, with what it takes and how long',
      properties: { serves: { type: 'number' }, cuisine: { type: 'string' } },
    },
    // Not a kind: a mark a recipe wears, which is nobody's thing to add. A
    // component an app declares is a kind unless it says this.
    starred: {
      component: true,
      type: 'object',
      kind: false,
      properties: { at: { type: 'string' } },
    },
  },
}

let tools = (doc: unknown = box, at = 'jeff/recipes') =>
  withKinds({}, appDoc(doc), at)

test('every kind is two tools, and nothing else is', () => {
  assertEquals(Object.keys(tools()), ['add_recipe', 'find_recipe'])
})

test('a rule is no kind, even where a kept release marks it one', () => {
  let rule = { rule: true, description: 'It ages', match: '.recipe, +!starred' }
  let stamped = { component: true, type: 'object', kind: true, ...rule }
  for (let ages of [rule, stamped]) {
    let doc = { $defs: { ...box.$defs, ages } }
    assertEquals(Object.keys(tools(doc)), ['add_recipe', 'find_recipe'])
    assertEquals(Object.keys(withKinds({}, doc, 'jeff/recipes')), [
      'add_recipe',
      'find_recipe',
    ])
  }
})

test('the sentence says the app and what the vocabulary means', () => {
  assertEquals(
    tools().add_recipe.description,
    'Add a recipe to jeff/recipes: a dish somebody cooks, with what it takes ' +
      'and how long',
  )
  assertStringIncludes(
    tools().find_recipe.description,
    'Find recipes in jeff/recipes: a dish somebody cooks, with what it takes ' +
      'and how long. Words match the title and body',
  )
  // A component that claims no meaning says none, so the sentence stops.
  assertEquals(
    tools({
      $defs: {
        dish: {
          component: true,
          properties: { serves: { type: 'number' } },
        },
      },
    })
      .add_dish.description,
    'Add a dish to jeff/recipes',
  )
  assertStringIncludes(
    tools({ $defs: { story: { component: true } } }).find_story.description,
    'Find stories in jeff/recipes. Words match',
  )
})

test('add takes a title and the kind’s own properties', () => {
  let add = tools().add_recipe
  assertEquals(Object.keys(schemaOf(add).properties), [
    'title',
    'body',
    'alias',
    'serves',
    'cuisine',
  ])
  assertEquals(schemaOf(add).properties.serves, { type: 'number' })
  // Only the title: the rest of a row is filled in when there is something to
  // fill it with.
  assertEquals(schemaOf(add).required, ['title'])
  assertEquals(
    filled(add, { title: 'Lemon cake', serves: '8', alias: 'lemon-cake' }),
    {
      apply: {
        entity: { eid: '$recipe' },
        doc: { title: 'Lemon cake' },
        alias: { name: 'lemon-cake' },
        recipe: { serves: 8 },
      },
    },
  )
  // Nothing but the title: the empty words go with their holes, and no
  // nameless alias is written.
  assertEquals(filled(add, { title: 'Toast' }), {
    apply: {
      entity: { eid: '$recipe' },
      doc: { title: 'Toast' },
      recipe: {},
    },
  })
})

test('a field named like its kind does not choose the new row’s id', () => {
  let { add_program } = tools({
    $defs: { program: { properties: { program: { type: 'string' } } } },
  })
  assertEquals(filled(add_program, { title: 'Blink', program: 'nop' }).apply, {
    entity: { eid: '$program' },
    doc: { title: 'Blink' },
    program: { program: 'nop' },
  })
})

test('find is a filter line, one clause per argument given', () => {
  let find = tools().find_recipe
  assertEquals(schemaOf(find).required, [])
  assertEquals(
    filled(find, { words: 'lemon', serves: 8, limit: 5 }).query,
    '.recipe&?doc&lemon&.recipe.serves=8&limit=5',
  )
  // A clause whose argument nobody sent drops out, and the rest still reads.
  assertEquals(
    filled(find, { cuisine: 'thai & lao' }).query,
    '.recipe&?doc&.recipe.cuisine="thai & lao"',
  )
  // Nothing at all is every recipe there is.
  assertEquals(filled(find, {}).query, '.recipe&?doc')
})

test('a list is written whole, and is no filter to find by', () => {
  let tags = { type: 'array', items: { type: 'string' } }
  let tagged = tools({
    $defs: {
      recipe: {
        component: true,
        properties: { serves: { type: 'number' }, tags },
      },
    },
  })
  assertEquals(schemaOf(tagged.add_recipe).properties.tags, tags)
  assertEquals(
    filled(tagged.add_recipe, { title: 'Focaccia', tags: ['bread'] }).apply,
    {
      entity: { eid: '$recipe' },
      doc: { title: 'Focaccia' },
      recipe: { tags: ['bread'] },
    },
  )
  assertEquals(Object.keys(schemaOf(tagged.find_recipe).properties), [
    'words',
    'serves',
    'limit',
  ])
})

test('an app declines them, or declares one itself', () => {
  // The manifest says so.
  assertEquals(withKinds({}, appDoc({ ...box, tools: false }), 'a/b'), {})
  assertEquals(
    withKinds(
      {},
      appDoc({ $defs: { dish: { component: true } }, tools: false }),
      'a/b',
    ),
    {},
  )
  // Or a tool of its own takes the name, and that one is whole: the app's own
  // template, its own sentence, its own arguments.
  let own = {
    add_recipe: {
      description: 'Add a recipe the way this app means it',
      input: { title: { type: 'string' } },
      apply: { entity: { eid: '$r' }, doc: { title: '$title' } },
    },
  }
  let both = withKinds(own, appDoc(box), 'jeff/recipes')
  assertEquals(Object.keys(both), ['add_recipe', 'find_recipe'])
  assertEquals(both.add_recipe, own.add_recipe)
})

test('a kind starting with a vowel takes an', () => {
  let made = tools({
    $defs: { official: { component: true, properties: {} } },
  })
  assertEquals(
    made.add_official.description,
    'Add an official to jeff/recipes',
  )
})

test('the commands a kind made are told from the ones an app wrote', () => {
  let made = tools()
  let wrote = (description: string) => ({ description, input: {} })
  assertEquals(
    Object.entries(made).map(([name, tool]) => generated(name, tool)),
    [true, true],
  )
  assertEquals(
    generated('add_recipe', wrote('Save a recipe somebody sent')),
    false,
  )
  assertEquals(
    generated('add_agenda', wrote("Put a meeting's agenda on the site")),
    false,
  )
  // A release kept from before the article was right is still the kind's.
  assertEquals(
    generated('add_official', wrote('Add a official to town/site')),
    true,
  )
})

// A declared kind: a show at a venue, rated by a rule. The add writes what
// the writer supplies and leaves the tasting to the rule; `at`, which both
// components have, is an argument for each.
let gig = {
  $defs: {
    show: {
      properties: { at: { type: 'string' }, act: { type: 'string' } },
    },
    venue: { properties: { at: { type: 'string' } } },
    tasting: { properties: { stars: { type: 'number' } } },
  },
  kinds: {
    gig: {
      is: ['show'],
      description: 'a night of music',
      with: { doc: true, venue: true, tasting: { stars: 0 } },
    },
  },
}

test('a declared kind adds its whole shape, and a rule adds the rest', () => {
  let made = tools(gig, 'town/gigs')
  assertEquals(Object.keys(made), ['add_gig', 'find_gig'])
  assertEquals(
    made.add_gig.description,
    'Add a gig to town/gigs: a night of music',
  )
  assertEquals(
    filled(made.add_gig, {
      title: 'Friday',
      act: 'The Owls',
      show_at: '2026-11-20',
      venue_at: 'Main St',
    }).apply,
    {
      entity: { eid: '$gig' },
      doc: { title: 'Friday' },
      show: { at: '2026-11-20', act: 'The Owls' },
      venue: { at: 'Main St' },
    },
  )
  assertEquals(
    filled(made.find_gig, { act: 'The Owls', venue_at: 'Main St' }).query,
    '.show&?doc&.show.act="The Owls"&.venue.at="Main St"',
  )
})

test('the index says each kind, what it is and what a whole one carries', () => {
  let doc = (c: string) => c == 'doc' ? ['title', 'body'] : undefined
  assertEquals(index(appDoc(gig), doc), [
    'gig: show{at, act}, doc{title, body}, venue{at}; a rule adds ' +
    'tasting{stars}',
  ])
  assertEquals(index(appDoc(box)), [
    'recipe: recipe{serves, cuisine}',
  ])
})

let old = {
  description: 'Keep a note',
  input: { title: { type: 'string' }, limit: { type: 'integer' } },
  required: ['title'],
  options: { positional: ['title'], rest: 'title', short: { n: 'limit' } },
  query: '.doc.title=$title&.limit=$limit',
}

test('kept app declarations translate their grammar without changing input requirements', () => {
  let manifest = { $defs: { note: { tool: true, ...old } } }
  let tool = parseTools(manifest).note
  assertEquals(tool.positional, ['title...'])
  assertEquals(tool.input.limit, { type: 'integer', short: 'n' })
  assertEquals(schemaOf(tool), {
    type: 'object',
    properties: old.input,
    required: old.required,
  })
  assertEquals(filled(tool, { title: 'The old release', limit: 3 }), {
    query: whole('.doc.title="The old release"&.limit=3'),
  })
  assertThrows(() => filled(tool, {}), Error, 'title')
  assertEquals(manifest.$defs.note.options, old.options)
})

test('stored app commands translate the same grammar when the store wakes', () => {
  let stored = readTools(JSON.stringify({ note: old })).note
  assertEquals(stored.positional, ['title...'])
  assertEquals(stored.required, ['title'])
  assertEquals(stored.input.limit, { type: 'integer', short: 'n' })
  assertEquals('options' in stored, false)
})

test('legacy declarations are checked before their grammar is translated', () => {
  for (
    let options of [{ rest: 'missing' }, { short: { nn: 'limit' } }, {
      forward: 'title',
    }]
  ) {
    assertThrows(
      () => parseTools({ $defs: { note: { tool: true, ...old, options } } }),
      Error,
    )
  }
})
