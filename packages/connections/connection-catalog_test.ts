// The broker's catalog on the Connections page: listed, searched and
// connected into an integration.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertStringIncludes } from '@std/assert'
import { line } from '@yaks/query'
import { brokerKey, integrationEid, listing } from '@yaks/connections'
import { graph } from '@yaks/graph'
import type { Line } from '@yaks/query'
import { integrationLogo } from '@yaks/platform/routes'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { connectionsWords, pageOf, pageRow } from './connections-page.ts'
import { page as drawn } from './connections_fixture_test.ts'
import { connectionsOf, setup } from './desk_fixture_test.ts'

// Nango as far as the catalog asks it: its providers, its integrations, a
// connect session, and the logos it names.
let PROVIDERS = [
  {
    name: 'hubspot',
    display_name: 'HubSpot',
    logo_url: 'https://logos.test/hubspot.svg',
    categories: ['crm', 'popular'],
    auth_mode: 'OAUTH2',
    proxy: { base_url: 'https://api.hubapi.com' },
  },
  {
    name: 'abyssale',
    display_name: 'Abyssale',
    logo_url: 'https://logos.test/abyssale.svg',
    categories: ['design'],
    auth_mode: 'API_KEY',
    proxy: { base_url: 'https://api.abyssale.com' },
    docs_connect: 'https://nango.dev/docs/api-integrations/abyssale/connect',
    credentials: {
      apiKey: { title: 'API Key', description: 'Your workspace API key.' },
    },
  },
  // Gmail is built, and stands in for Nango's own listing of it.
  {
    name: 'google-mail',
    display_name: 'Gmail',
    categories: ['popular'],
    auth_mode: 'OAUTH2',
    proxy: { base_url: 'https://gmail.googleapis.com' },
  },
]

test('the catalog offers what its broker lists, a search finds it, and Connect makes it an integration', async () => {
  let s = await setup()
  await s.at.apply([brokerKey('nango', 'nk')])
  let asked: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let u = new URL(input instanceof Request ? input.url : String(input))
    let said = `${init?.method ?? 'GET'} ${u.host}${u.pathname}`
    asked.push(said)
    let answer = (body: unknown, status = 200) =>
      Promise.resolve(Response.json(body, { status }))
    if (u.host == 'logos.test') {
      return Promise.resolve(
        new Response('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      )
    }
    if (said == 'GET api.nango.dev/providers') {
      return answer({ data: PROVIDERS })
    }
    if (u.host == 'raw.githubusercontent.com') {
      return Promise.resolve(
        new Response(
          '<a id="apis-with-a-nango-managed-oauth-app"></a>\n' +
            '- [HubSpot](/api-integrations/hubspot)\n' +
            '- [Gmail](/api-integrations/google-mail)\n</Accordion>',
        ),
      )
    }
    if (said == 'GET api.nango.dev/integrations/hubspot') {
      return answer({}, 404)
    }
    if (said == 'POST api.nango.dev/integrations') return answer({ data: {} })
    if (said == 'POST api.nango.dev/connect/sessions') {
      return answer({ data: { connect_link: 'https://connect.test/?s=1' } })
    }
    return real(input, init)
  }
  try {
    await s.at.apply([{
      entity: { eid: integrationEid('hubspot') },
      integration: {
        name: 'hubspot',
        title: 'HubSpot',
        categories: ['crm'],
        hosts: ['api.hubapi.com'],
        description: 'A customer workspace.',
        details: 'Reads contacts.',
        docs: 'https://hubspot.com/docs',
        broker: { name: 'nango', integration: 'hubspot' },
        image: 'https://logos.test/hubspot.svg',
      },
      featured: { at: '2026-11-13T10:00:00.000Z' },
      unchecked: {},
    }, {
      entity: { eid: integrationEid('account-host') },
      integration: {
        name: 'account-host',
        title: 'Account Host',
        categories: [],
        hosts: [],
        description: 'A service needing an account-specific host.',
      },
      unchecked: {},
    }, {
      // Nango's own listing of Gmail, described for the directory: the built
      // gmail stands in for it.
      entity: { eid: integrationEid('google-mail') },
      integration: {
        name: 'google-mail',
        title: 'Gmail',
        categories: ['productivity'],
        hosts: ['gmail.googleapis.com'],
        broker: { name: 'nango', integration: 'google-mail' },
      },
      featured: { at: '2026-11-13T10:00:00.000Z' },
      unchecked: {},
    }])
    let directory = (await listing((q) => s.at.query(q as Line))).map((
      i,
    ) => i.name)
    assert(directory.includes('gmail') && !directory.includes('google-mail'))
    let gmail = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'google-mail',
    })
    assertEquals(
      [gmail.asked?.name, gmail.asked?.available],
      ['gmail', undefined],
    )
    // The page graph in the browser holds this row, and keeps only what its
    // words declare.
    let words = loadVocab([connectionsWords])
    let tab = graph({ vocab: words, storage: ram(words) })
    await tab.apply([pageRow(s.space.eid, '', gmail)])
    assertEquals(
      pageOf(await tab.read('.connectionsPage&*'))?.standIns?.['google-mail'],
      'gmail',
    )
    let unavailable = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'account-host',
    })
    assertEquals(unavailable.asked?.name, 'account-host')
    assertEquals(unavailable.asked?.available, false)
    let found = await connectionsOf(s.p.env, s.space, s.person, {
      find: 'hub',
    })
    assertEquals(
      found.catalog!.found.map((o) => [
        o.name,
        o.title,
        integrationLogo(o),
      ]),
      [['hubspot', 'HubSpot', 'https://yaks.app/connections/logo/hubspot']],
    )
    let page = await connectionsOf(s.p.env, s.space, s.person)
    // What is featured leads, and each category opens the rest.
    let featured = page.catalog!.featured.map((o) => o.name)
    assert(featured.includes('hubspot'))
    assertEquals(featured.includes('abyssale'), false)
    assertEquals(featured.includes('google-mail'), false)
    assert(
      page.catalog!.kinds.some((k) => k.name == 'crm' && k.label == 'CRM'),
    )
    assertEquals(page.catalog!.found, [])
    // The broker is asked once, and the list kept for the next page.
    assertEquals(asked.filter((a) => a.endsWith('/providers')).length, 1)
    // Opened to add one only the catalog lists, it says how to get its key.
    let adding = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'abyssale',
    })
    assertEquals([adding.asked?.name, adding.asked?.keyed], ['abyssale', true])
    let help = (
      connections: Awaited<ReturnType<typeof connectionsOf>>,
    ) => {
      let fold = [...drawn(undefined, connections).querySelectorAll('details')]
        .find((d) =>
          d.querySelector('summary')?.textContent?.startsWith('How to get')
        )!
      return fold.querySelector('.More_Body')!
    }
    let link = (
      connections: Awaited<ReturnType<typeof connectionsOf>>,
    ) => {
      let body = help(connections)
      let a = body.querySelector('a')!
      assertEquals(body.textContent, a.textContent)
      return a.getAttribute('href')
    }
    let guide = 'https://nango.dev/docs/api-integrations/abyssale/connect'
    assertEquals(link(adding), guide)
    // A description already copied into an integration should also fall back
    // to its guide. The old catalog wrote field descriptions as Markdown.
    await s.at.apply([{
      entity: { eid: integrationEid('abyssale') },
      integration: {
        name: 'abyssale',
        title: 'Abyssale',
        built: true,
        categories: ['design'],
        connects: 'key',
        hosts: ['api.abyssale.com'],
        instructions: '- **API Key**: Your workspace API key.',
      },
    }])
    assertEquals(
      link(
        await connectionsOf(s.p.env, s.space, s.person, {
          add: 'abyssale',
        }),
      ),
      guide,
    )
    // Opened to add one the directory describes, it says what it is, though
    // the catalog reads no prose.
    let described = await connectionsOf(s.p.env, s.space, s.person, {
      add: 'hubspot',
    })
    assertEquals(
      [described.asked?.face.description, described.asked?.face.details],
      ['A customer workspace.', 'Reads contacts.'],
    )
    // Connect makes it ready at Nango, writes it as an integration with its
    // logo, and sends the person to sign in there.
    let sent = await s.post({ do: 'add', integration: 'hubspot' })
    assert(sent instanceof Response)
    assertEquals(sent.headers.get('location'), 'https://connect.test/?s=1')
    assert(asked.includes('POST api.nango.dev/integrations'))
    let [hub] = await s.at.query(
      line`.entity.eid=${integrationEid('hubspot')}&.integration`,
    )
    let i = hub.integration as Record<string, unknown>
    assertEquals(
      [i.title, i.hosts, i.broker, i.built, i.logo],
      [
        'HubSpot',
        ['api.hubapi.com'],
        { name: 'nango', integration: 'hubspot' },
        true,
        '<svg xmlns="http://www.w3.org/2000/svg"/>',
      ],
    )
    assertEquals(i.description, 'A customer workspace.')
    assertEquals(i.details, 'Reads contacts.')
    assertEquals(i.docs, 'https://hubspot.com/docs')
    // A custom row sharing a catalog name stays under its owner's control.
    await s.at.apply([{
      entity: { eid: integrationEid('abyssale') },
      integration: {
        name: 'abyssale',
        title: 'Our design account',
        owner: s.space.eid,
        hosts: ['api.design.example'],
      },
    }])
    // A key is kept here, sent only to its hosts, and Nango never asked.
    let before = asked.length
    assertEquals(
      await s.post({ do: 'add', integration: 'abyssale', key: 'a-key' }),
      { say: 'Saved. The key is kept safe and never shown again.', no: false },
    )
    assertEquals(asked.slice(before).filter((a) => a.includes('nango')), [])
    let [aby] = await s.at.query(
      line`.entity.eid=${integrationEid('abyssale')}&.integration`,
    )
    assertEquals(
      (aby.integration as { hosts: string[] }).hosts,
      ['api.design.example'],
    )
    // Both are connected here now, and offered no more.
    let after = await connectionsOf(s.p.env, s.space, s.person, { find: 'a' })
    assertEquals(
      after.catalog!.found.some((o) =>
        ['hubspot', 'abyssale'].includes(o.name)
      ),
      false,
    )
    assertStringIncludes(await s.dump(), 'abyssale')
    assertEquals((await s.dump()).includes('a-key'), false)
  } finally {
    globalThis.fetch = real
  }
})
