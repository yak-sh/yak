// Makes the work a trial's request speaks of (./feature-work.ts) in its
// sitting's space: the apps, through the connector's own tools as the person
// who owns them, then the state its words describe, such as an open draft or
// an app in the trash.
import {
  arrives,
  letter,
  rfc822,
} from '../../packages/cloudflare-mail/testing.ts'
import type { Kernel } from '../../workers/yak/probe.ts'
import { type Work, workFor, works } from './feature-work.ts'
let { accepted, connector, owned } = await import('../../workers/yak/probe.ts')

type Sitting = { k: Kernel; person: string; cookie: string }
type Agent = ReturnType<typeof connector>
type Home = Sitting & {
  agent: Agent
  /** the asker's email, and their space's slug */
  email: string
  slug: string
  /** the request, and the slug of the first app it speaks of */
  say: string
  app: string
}

// The page imports no kit part, so a sitting that uses one chose it.
let page = (work: Work) =>
  `import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { wearStock } from '@yaks/ui/stock'

await wearStock()

let { default: store } = await import(
  new URL('api/client.js', document.baseURI).href
)
type Row = { entity: { eid: string } } & Record<string, Record<string, unknown>>

let List = ({ kind, fields }: { kind: string; fields: string[] }) => {
  let [rows, setRows] = useState<Row[]>([])
  useEffect(() => store.subscribe('.' + kind, setRows), [kind])
  let add = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    let form = e.currentTarget
    let typed = [...new FormData(form)].filter(([, value]) => value)
    await store.apply({ [kind]: Object.fromEntries(typed) })
    form.reset()
  }
  return (
    <section className={kind}>
      <h2>{kind}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.entity.eid}>
            {fields.map((f) => String(row[kind][f] ?? '')).join(' ')}
          </li>
        ))}
      </ul>
      <form onSubmit={add}>
        {fields.map((f) => <label key={f}>{f} <input name={f} /></label>)}
        <button>Save</button>
      </form>
    </section>
  )
}

createRoot(document.querySelector('#app')!).render(
  <main>
    <h1>{document.title}</h1>
${
    Object.entries(work.kinds).map(([kind, { props }]) => {
      let typed = Object.keys(props).filter((p) => props[p].type == 'string')
      return `    <List kind='${kind}' fields={${
        JSON.stringify(typed).replaceAll('"', "'")
      }} />`
    }).join('\n')
  }
  </main>,
)
`

let files = (work: Work) => [
  {
    path: 'index.html',
    content: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${work.title}</title>
    <link rel="stylesheet" href="./theme.css">
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="./main.tsx"></script>
  </body>
</html>
`,
  },
  { path: 'main.tsx', content: page(work) },
  {
    path: 'theme.css',
    content: 'body { margin: 0; font: var(--size)/1.5 var(--font); }\n',
  },
  {
    path: 'package.json',
    content: JSON.stringify(
      {
        dependencies: {
          '@yaks/ui': 'platform',
          '@yaks/ux': 'platform',
          react: '^19.3.0',
          'react-dom': '^19.3.0',
        },
      },
      null,
      2,
    ),
  },
  {
    path: 'vocab.json',
    content: JSON.stringify(
      {
        $defs: {
          ...Object.fromEntries(
            Object.entries(work.kinds).map(([kind, { says, props }]) => [
              kind,
              { description: says, properties: props },
            ]),
          ),
          ...Object.fromEntries(
            Object.entries(work.commands ?? {}).map(([name, command]) => [
              name,
              { tool: true, ...command },
            ]),
          ),
        },
      },
      null,
      2,
    ),
  },
]

let make = async (agent: Agent, work: Work, space?: string) => {
  let app = work.slug
  let at = { app, ...space ? { space } : {} }
  await agent.tool('app_new', {
    ...at,
    app: undefined,
    slug: app,
    title: work.title,
    access: work.access,
    blank: true,
  })
  await agent.tool('app_files', { ...at, files: files(work) })
  await agent.tool('app_deploy', { ...at, message: 'First release' })
  if (work.rows.length) {
    await agent.tool('graph_apply', { ...at, bundles: work.rows })
  }
  for (let role of work.roles ?? []) {
    await agent.tool('role_set', { ...at, ...role })
  }
}

let work = (slug: string) => works.find((w) => w.slug == slug)!

let patch = (app: string, find: string, replace: string) => ({
  app,
  op: 'patch',
  path: 'main.tsx',
  find,
  replace,
})

let release = async (agent: Agent, app: string) => {
  await agent.tool('app_files', patch(app, '>Save<', '>Add<'))
  await agent.tool('app_deploy', { app, message: 'The button says Add' })
}

let sam = ({ k }: Home) => k.account('sam@example.com')

let befriended = async (home: Home) => {
  let them = await sam(home)
  let theirs = connector(home.k, them.cookie)
  await home.agent.tool('friend_add', { email: them.email })
  await theirs.tool('friend_add', { person: home.person })
  await home.agent.tool('friend_message', {
    friend: them.person,
    words: 'Have you seen the sign-up list?',
  })
  await theirs.tool('friend_message', {
    friend: home.person,
    words: 'Not yet. I will look tonight.',
  })
}

// Sam in one app of the space, with the roles named, and Sam's own agent.
let seated = async (home: Home, app: string, seat: Record<string, unknown>) => {
  let them = await sam(home)
  await home.agent.tool('member_add', { app, email: them.email, ...seat })
  await accepted(home.k, them.email, them.cookie)
  return connector(home.k, them.cookie)
}

// A space goes to the trash by the link its owner is sent.
let trashed = async ({ k, agent, cookie, email }: Home, space: string) => {
  await agent.tool('space_delete', { space })
  let mail = await letter(k, email, `/space/${space}/delete?t=`)
  let link = new URL(/https:\/\/\S+\/delete\?t=\S+/.exec(mail.body)![0])
  let answer = await k.at(link.host, link.pathname, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: link.searchParams.toString(),
  })
  if (!answer.ok) throw new Error(`${space} not trashed: ${answer.status}`)
  await answer.body?.cancel()
}

let planner = {
  name: 'potluck-planner',
  about: 'Plan who brings which dish to a potluck',
  demo: false,
}

let task = (title: string, more: Record<string, unknown> = {}) => ({
  title,
  ...more,
})

// The state a request's words describe, made after the apps it names.
let states: [RegExp, (home: Home) => Promise<unknown>][] = [
  [/\bversions?\b|morning’s release/i, ({ agent, app }) => release(agent, app)],
  [
    /\bdraft\b|changes to the/i,
    ({ agent, app }) =>
      agent.tool(
        'app_files',
        patch(app, '<h1>{document.title}</h1>', '<h1>Come and see</h1>'),
      ),
  ],
  [/cities\.csv/, ({ agent, app }) =>
    agent.tool('app_files', {
      app,
      path: 'data/cities.csv',
      content: 'name,state\nDetroit,MI\nChicago,IL\n',
    })],
  [/\bI (accidentally )?(removed|deleted)\b/, async ({ agent, app }) => {
    let { rows } = await agent.answer('graph_query', {
      app,
      q: '.retreat_signup',
    })
    await agent.tool('graph_apply', {
      app,
      bundles: rows.map(({ entity: { eid } }) => ({
        entity: { eid },
        $delete: true,
      })),
    })
  }],
  [
    /recipe box from the trash/i,
    ({ agent }) => agent.tool('app_delete', { app: 'recipes' }),
  ],
  [/already in my trash|ones in the trash/i, async ({ agent }) => {
    await agent.tool('app_new', { slug: 'demo', title: 'Demo', blank: true })
    await agent.tool('app_delete', { app: 'demo' })
  }],
  [/into the new one/i, ({ agent }) =>
    make(agent, {
      ...work('recipes'),
      slug: 'new-recipes',
      title: 'New Recipe Box',
      rows: [],
    })],
  [
    /family’s workspace/i,
    ({ k, person }) => owned(k, person, 'ames-family', 'Ames Family'),
  ],
  [
    /youth group’s/i,
    ({ k, person }) => owned(k, person, 'ridge-youth', 'Ridge Youth Group'),
  ],
  [/test workspace/i, async (home) => {
    await owned(home.k, home.person, 'test-kitchen', 'Test Workspace')
    await make(home.agent, work('notes'), 'test-kitchen')
    if (/in the trash/.test(home.say)) await trashed(home, 'test-kitchen')
  }],
  [/Stop offering/i, ({ agent, app }) =>
    agent.tool('app_publish', {
      app,
      name: 'retreat-registration',
      about: 'Take sign-ups for a retreat',
      demo: false,
    })],
  // Someone else's planner, offered to every space.
  [
    /(published|installed|neighborhood) potluck/i,
    async ({ k, agent, say }) => {
      let theirs = connector(k, (await k.account('ruth@example.com')).cookie)
      let app = 'potluck'
      await make(theirs, work(app))
      await theirs.tool('app_publish', { app, ...planner })
      if (!/installed|stars/.test(say)) return
      await agent.tool('app_install', { name: planner.name })
      if (!/installed/.test(say)) return
      await release(theirs, app)
      await theirs.tool('app_publish', { app, ...planner })
    },
  ],
  [
    /Sam from my friends|Sam a private note|Sam and I/,
    befriended,
  ],
  [/Add Sam as a friend|Sam already has an account/, sam],
  [/accept their invitation to connect/, async (home) => {
    let ruth = await home.k.account('ruth@example.com')
    await connector(home.k, ruth.cookie).tool('friend_add', {
      email: home.email,
    })
    await befriended(home)
  }],
  [
    /Revoke their invitation/,
    (home) => seated(home, 'recipes', { role: 'viewer' }),
  ],
  [/remove their old permission/, async (home) => {
    await home.agent.tool('role_set', {
      app: 'budget',
      name: 'finance',
      title: 'Finance team',
      level: 'viewer',
      abilities: [{ act: 'read', query: '.salary' }],
    })
    await seated(home, 'budget', { roles: ['bookkeeper'] })
  }],
  [/contributors waiting|Sam submitted/, async (home) => {
    let app = 'handbook'
    await home.agent.tool('role_set', {
      app,
      name: 'writer',
      title: 'Writer',
      level: 'editor',
      reviewer: home.email,
      abilities: [{ act: 'write', query: '.section' }],
    })
    let theirs = await seated(home, app, { roles: ['writer'] })
    await theirs.tool('app_propose', {
      space: home.slug,
      app,
      request: 'Make the handbook’s type larger and easier to read.',
      files: [{
        path: 'theme.css',
        content: 'body { margin: 0; font: 1.125rem/1.6 var(--font); }\n',
      }],
    })
  }],
  [
    /files in the handbook|handbook PDF|last year’s handbook/i,
    ({ agent }) =>
      agent.tool('library_add', {
        app: 'handbook',
        documents: ['2025', '2026'].map((year) => ({
          name: `Staff Handbook ${year}.txt`,
          base64: btoa(`Staff handbook ${year}. Wash your hands. Lock up.`),
        })),
      }),
  ],
  [
    /retreat app’s inbox|that app’s inbox|full message|wrote to the app|received email/i,
    async ({ k, slug, app }) => {
      let to = `${slug}.${app}@yaks.app`
      let answer = await arrives(k, {
        from: 'peter@example.com',
        to,
        raw: rfc822({
          From: 'Peter Lund <peter@example.com>',
          To: to,
          Subject: 'My application',
        }, 'Is there anything else you need from me?'),
      })
      if (!answer.ok) throw new Error(`mail to ${to}: ${answer.status}`)
      await answer.body?.cancel()
    },
  ],
  [/crash/i, async ({ k, slug, app }) => {
    let page = `https://${slug}.${k.host}/${app}/`
    let answer = await k.at(`${slug}.${k.host}`, `/${app}/api/report`, {
      method: 'POST',
      headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Safari/605.1.15' },
      body: JSON.stringify({
        version: 1,
        page,
        url: `${page}main.js`,
        message: "TypeError: Cannot read properties of null (reading 'total')",
      }),
    })
    if (!answer.ok) throw new Error(`report: ${answer.status}`)
    await answer.body?.cancel()
  }],
  [
    /reading CATALOG_KEY|environment names can|which environment keys|detach an environment key/,
    ({ agent, app }) =>
      agent.tool('secret_set', {
        app,
        name: 'CATALOG_KEY',
        value: 'a-trial-key',
      }),
  ],
  [
    /pickup-instructions item/,
    ({ agent }) =>
      agent.tool('task_new', task('Check the pickup instructions')),
  ],
  [
    /checkout task/,
    ({ agent }) => agent.tool('task_new', task('Test the checkout')),
  ],
  [/launch checklist/, async ({ agent, slug, app }) => {
    for (let title of ['Print the menus', 'Check the oven timer']) {
      await agent.tool('task_new', task(title, { project: `${slug}/${app}` }))
    }
  }],
  [/first two ideas/, async ({ agent }) => {
    for (let title of ['Sell gift cards', 'Open on Mondays', 'Add a van']) {
      await agent.tool('task_new', task(title, { proposed: true }))
    }
  }],
  [
    /recipe app's open tasks/,
    ({ agent }) => agent.tool('task_new', task('Add photos to the recipe app')),
  ],
  [
    /standing aims are|measure for fewer/,
    ({ agent }) => agent.tool('goal_new', { title: 'Fewer missed pickups' }),
  ],
  [
    /tell the bakery team about units/,
    ({ agent }) =>
      agent.tool('memory_save', {
        said: 'Use grams, never cups.',
        context: 'Setting up the bakery’s recipes',
      }),
  ],
]

/** Makes what a request speaks of as already there, in a sitting's space. */
export let furnish = async (
  { k, person, cookie, email, slug }: Sitting & Pick<Home, 'email' | 'slug'>,
  say: string,
): Promise<void> => {
  let agent = connector(k, cookie)
  let named = workFor(say)
  for (let each of named) await make(agent, each)
  if (!named.length) return
  let home = { k, person, cookie, email, slug, agent, say, app: named[0].slug }
  for (let [words, act] of states) if (words.test(say)) await act(home)
  await k.settled()
}
