// The apps a feature trial's requests speak of as already made, and which of
// them a request names. ./feature-furnish.ts makes them in a sitting's space.

type Row = Record<string, Record<string, unknown>>
type Prop = { type: string; format?: string }

/** An app a person already has, and the records in it. */
export type Work = {
  /** the words that name it in a request */
  named: RegExp
  slug: string
  title: string
  access: 'public' | 'private'
  /** its components: what each is, and its properties */
  kinds: Record<string, { says: string; props: Record<string, Prop> }>
  rows: Row[]
  /** its own commands, as vocab.json declares them */
  commands?: Record<string, Record<string, unknown>>
  roles?: Record<string, unknown>[]
}

let text = { type: 'string' }
let number = { type: 'number' }
let time = { type: 'string', format: 'date-time' }

// The platform declares order, product, stop, registration and notice itself,
// and refuses an app that declares them again.
let shop: Work = {
  named:
    /\border(s|ing)?\b|checkout|\bshop\b|bakery|storefront|supplier|pickup|catalog|\bproducts?\b|\bmenu\b|deliver(y|ies)\b/i,
  slug: 'shop',
  title: 'Ridge Bakery',
  access: 'public',
  kinds: {
    bakery_order: {
      says: 'A customer’s order, listed on the Orders screen',
      props: {
        customer: text,
        item: text,
        total: number,
        status: text,
        placed: time,
        ready: time,
      },
    },
    menu_item: {
      says: 'Something the bakery sells, on the menu',
      props: { name: text, price: number, caption: text },
    },
    supplier: {
      says: 'Who the bakery buys from',
      props: { name: text, account: text },
    },
    delivery_stop: {
      says: 'A delivery stop, assigned to a driver',
      props: { address: text, driver: text, done: { type: 'boolean' } },
    },
  },
  rows: [
    {
      bakery_order: {
        customer: 'Ruth Ames',
        item: 'Two rye loaves',
        total: 14,
        status: 'unpaid',
        placed: '2026-12-18T14:10:00Z',
      },
    },
    {
      bakery_order: {
        customer: 'Peter Lund',
        item: 'Birthday cake',
        total: 42,
        status: 'unpaid',
        placed: '2026-12-22T09:30:00Z',
      },
    },
    {
      bakery_order: {
        customer: 'Mary Cole',
        item: 'A dozen rolls',
        total: 9,
        status: 'paid',
        placed: '2026-12-23T16:45:00Z',
      },
    },
    { menu_item: { name: 'Rye loaf', price: 7 } },
    { menu_item: { name: 'Birthday cake', price: 42 } },
    { supplier: { name: 'Hill Mill', account: 'HM-204' } },
    {
      delivery_stop: {
        address: '12 Orchard Lane',
        driver: 'Joel',
        done: false,
      },
    },
  ],
}

let retreat: Work = {
  // A domain's registration is not the retreat's.
  named: /\bsign-?ups?\b|registration(?! in place)|retreat/i,
  slug: 'retreat',
  title: 'Retreat Registration',
  access: 'public',
  kinds: {
    retreat_signup: {
      says: 'Someone signed up for the retreat, from the sign-up page',
      props: { name: text, email: text, mobile: text, guests: number },
    },
  },
  rows: [
    {
      retreat_signup: {
        name: 'Ruth Ames',
        email: 'ruth@example.com',
        guests: 1,
      },
    },
    {
      retreat_signup: {
        name: 'Peter Lund',
        email: 'peter@example.com',
        mobile: '+13125550142',
        guests: 3,
      },
    },
  ],
}

/** Every app a request may name. */
export let works: Work[] = [
  {
    named: /budget app|salary|finance team/i,
    slug: 'budget',
    title: 'Budget',
    access: 'private',
    kinds: {
      expense: {
        says: 'A line of the office budget',
        props: { item: text, amount: number, month: text },
      },
      salary: {
        says: 'What one person is paid',
        props: { person: text, amount: number },
      },
    },
    rows: [
      { expense: { item: 'Rent', amount: 1800, month: '2026-12' } },
      { expense: { item: 'Printer ink', amount: 64, month: '2026-12' } },
      { salary: { person: 'Ruth Ames', amount: 41000 } },
      { salary: { person: 'Joel Hart', amount: 38500 } },
    ],
    roles: [{
      name: 'bookkeeper',
      title: 'Bookkeeper',
      level: 'editor',
      abilities: ['read', 'write'].map((act) => ({ act, query: '.expense' })),
    }],
  },
  {
    named: /recipe/i,
    slug: 'recipes',
    title: 'Recipe Box',
    access: 'public',
    kinds: {
      recipe: {
        says: 'A recipe, listed on the front page',
        props: { name: text, serves: number, method: text },
      },
    },
    rows: [
      {
        recipe: {
          name: 'Rye bread',
          serves: 8,
          method: 'Mix 500 g rye flour with the starter. Bake for an hour.',
        },
      },
      {
        recipe: {
          name: 'Lentil soup',
          serves: 4,
          method: 'Simmer 250 g lentils with an onion for 40 minutes.',
        },
      },
    ],
  },
  {
    named: /handbook/i,
    slug: 'handbook',
    title: 'Staff Handbook',
    access: 'private',
    kinds: {
      section: {
        says: 'A section of the handbook, in reading order',
        props: { heading: text, words: text, place: number },
      },
    },
    rows: [
      {
        section: {
          heading: 'Opening up',
          words: 'The first person in turns on the ovens.',
          place: 1,
        },
      },
      {
        section: {
          heading: 'Time off',
          words: 'Ask two weeks ahead.',
          place: 2,
        },
      },
    ],
  },
  retreat,
  {
    // Not one somebody else published.
    named: /(?<!(published|installed|neighborhood) )potluck/i,
    slug: 'potluck',
    title: 'Potluck Planner',
    access: 'private',
    kinds: {
      dish: {
        says: 'A dish someone is bringing',
        props: { name: text, cook: text, serves: number },
      },
    },
    rows: [{ dish: { name: 'Bean salad', cook: 'Ruth Ames', serves: 10 } }],
  },
  {
    named: /inventory/i,
    slug: 'inventory',
    title: 'Inventory',
    access: 'private',
    kinds: {
      stock: {
        says: 'How many of an item are on the shelf',
        props: { item: text, count: number },
      },
      reconciliation: {
        says: 'A day’s end-of-day count',
        props: { day: text },
      },
    },
    rows: [
      { stock: { item: 'Rye flour, 25 kg', count: 6 } },
      { stock: { item: 'Cake boxes', count: 140 } },
    ],
    commands: {
      reconcile_day: {
        description: 'Run the end-of-day reconciliation for a day',
        input: { day: { type: 'string', description: 'The day, YYYY-MM-DD' } },
        required: ['day'],
        apply: {
          entity: { eid: '$count' },
          reconciliation: { day: '$day' },
        },
      },
    },
  },
  {
    named: /back office|staff portal/i,
    slug: 'office',
    title: 'Back Office',
    access: 'private',
    kinds: {
      staff_notice: {
        says: 'A notice to staff',
        props: { words: text, posted: time },
      },
    },
    rows: [{ staff_notice: { words: 'The front door sticks. Push hard.' } }],
  },
  {
    named: /the note where/i,
    slug: 'notes',
    title: 'Notes',
    access: 'private',
    kinds: {
      minutes: { says: 'When a meeting was held', props: { held: time } },
    },
    rows: [
      {
        doc: {
          title: 'Sunday school meeting',
          body:
            'Grandparents may pick up the kids once a parent has put their name on the list.',
        },
        minutes: { held: '2026-11-08T17:00:00Z' },
      },
      {
        doc: { title: 'Roof', body: 'Two quotes are in. Decide in January.' },
        minutes: { held: '2026-11-15T17:00:00Z' },
      },
    ],
  },
  {
    named: /reading list/i,
    slug: 'reading',
    title: 'Reading List',
    access: 'private',
    kinds: {
      saved_page: {
        says: 'A page to read later',
        props: { name: text, address: text },
      },
    },
    rows: [{
      saved_page: { name: 'Keeping bees', address: 'https://example.com/bees' },
    }],
  },
  shop,
]

// A request for an app that isn't there yet, such as "Make a budget app".
let fresh =
  /^(Make|Create) an? ([\w-]+ ){0,2}(app|page|tracker|sign-up)\b|\bneeds an? /

/** The apps a request speaks of as already made. One that names none, such as
 * "Put a search box above the list", is about the shop. */
export let workFor = (say: string): Work[] => {
  if (fresh.test(say)) return []
  let named = works.filter((w) => w.named.test(say))
  return named.length ? named : [shop]
}
