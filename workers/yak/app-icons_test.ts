import { equal, test } from '@yaks/testing'
import { type IconPage, ICONS } from '@yaks/platform/app-icon'
import { encode } from 'fast-png'
import { connector, fresh, seed } from './probe.ts'
import { modelPage } from './testing.ts'

let svg =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>'
let png = (red: number) =>
  new Uint8Array(encode({
    width: 1,
    height: 1,
    data: Uint8Array.of(red, 0, 0, 255),
  }))
let generated = png(64)
let custom = png(192)

test('releases use the default icon until backfill and preserve custom artwork', async () => {
  let asked: number[] = []
  let k = await fresh({
    OPENAI_OPERATOR_API_KEY: 'probe',
    MODEL_FETCH: async (input, init) => {
      let req = new Request(input, init)
      if (
        req.method == 'GET' &&
        new URL(req.url).hostname == 'developers.cloudflare.com'
      ) {
        return modelPage(0.15, 0.5)
      }
      let { instructions, max_output_tokens, model } = await req.json()
      if (!instructions?.includes('Draw one app icon')) {
        throw new Error('Unexpected model call in icon test')
      }
      asked.push(max_output_tokens)
      let cut = asked.length == 1
      let event = {
        type: cut ? 'response.incomplete' : 'response.completed',
        response: {
          id: 'icon',
          model,
          status: cut ? 'incomplete' : 'completed',
          ...cut ? { incomplete_details: { reason: 'max_output_tokens' } } : {},
          output: [{
            type: 'message',
            role: 'assistant',
            content: [{
              type: 'output_text',
              text: cut
                ? svg.replace('</svg>', '')
                : asked.length == 2
                ? 'Here is your icon.\n```svg\n' + svg + '\n```'
                : svg,
            }],
          }],
        },
      }
      return new Response(`data: ${JSON.stringify(event)}\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      })
    },
    RASTER: {
      fetch: async (req: Request) => {
        let input = await req.text()
        let made = input == svg ||
          input.includes(`data:image/png;base64,${generated.toBase64()}`)
        return new Response(made ? generated : custom)
      },
    },
  })
  try {
    let space = 'icon-fixture'
    let person = await seed(k, [{
      slug: space,
      apps: ['notes', 'recipes', 'legacy'],
    }])
    let agent = connector(k, person.cookie)
    let release = async (app: string, withIcon = false) => {
      await agent.tool('app_files', {
        app,
        space,
        files: [
          {
            path: 'index.html',
            content: withIcon
              ? '<link rel="icon" href="art/mark.svg"><p>Hello</p>'
              : '<p>Hello</p>',
          },
          ...withIcon
            ? [{ path: 'art/mark.svg', content: svg.replace('circle', 'rect') }]
            : [],
        ],
      })
      await agent.tool('app_deploy', { app, space })
    }
    await release('notes')
    await release('recipes', true)
    await k.dir.stamp({
      entities: [{
        entity: { eid: person.eids[`${space}/legacy`] },
        app: { version: 1 },
      }],
    })
    await k.settled()
    equal(asked, [])

    let fallback = await k.at(k.host, '/connector-512.png')
    let installed = (app: string) =>
      k.at(`${space}.${k.host}`, `/${app}/_web/install/icon-512.png`)
    let pending = await installed('notes')
    equal([pending.status, pending.headers.get('content-type')], [
      200,
      'image/png',
    ])
    equal(await pending.bytes(), await fallback.bytes())

    let icon = async (app: string, display = true) => {
      let r = await k.at(
        `${space}.${k.host}`,
        `/${app}/icon.png${display ? '?display' : ''}`,
        {
          headers: { cookie: person.cookie },
        },
      )
      equal(r.status, 200)
      return new Uint8Array(await r.arrayBuffer())
    }
    equal(await (await installed('recipes')).bytes(), custom)

    let inventory = async (method: string): Promise<IconPage> => {
      let r = await k.at(k.host, `${ICONS}?owner_of=${space}`, {
        method,
        headers: { cookie: k.owner.cookie },
      })
      equal(r.status, 200)
      return await r.json()
    }
    equal(
      (await inventory('GET')).apps.map(({ app, icon }) => [app, icon]).sort(),
      [
        ['legacy', 'missing'],
        ['notes', 'missing'],
        ['recipes', 'authored'],
      ],
    )
    equal((await inventory('POST')).queued, 2)
    await k.settled()
    equal(await icon('notes'), generated)
    equal(await icon('notes', false), generated)
    equal(await icon('legacy'), generated)
    equal(await (await installed('notes')).bytes(), generated)
    equal(await (await installed('recipes')).bytes(), custom)
    equal((await inventory('POST')).queued, 0)
    equal(asked.length, 3)
    equal(asked.filter((tokens) => tokens > asked[0]).length, 1)
    for (let tool of ['app_errors', 'commands']) {
      let warning = async (app: string) =>
        (await agent.tool(tool, { space, app })).includes('Add an app icon')
      equal([await warning('notes'), await warning('recipes')], [true, false])
    }
  } finally {
    await k.stop()
  }
})
