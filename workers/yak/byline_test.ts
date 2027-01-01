// A paid space's line at the foot of its pages, "Website by yaks.app"
// (@yaks/serving/woven `bylineOf`): off unless its owner turns it on, with
// space_set. Settings say when it is on.
import { equal, ok, test } from '@yaks/testing'
import { connector, fresh, seed, spaceAct } from './probe.ts'
import { stamp } from './directory.ts'
import type { Env } from './env.ts'
import { managePath } from '@yaks/platform/routes'

let env!: Env
let k = await fresh({}, (e) => env = e)
let them = await seed(k, [{ slug: 'oak-church', apps: ['site'] }])
let eid = them.eids['oak-church']
let agent = connector(k, them.cookie)
let on = async () => !!(await k.dir.at(eid))!.byline
let settings = () =>
  k.at(k.host, managePath('settings', 'oak-church'), {
    headers: { cookie: them.cookie },
  })

test('an owner turns the line on with space_set, and Settings say so on a paid plan alone', async () => {
  equal(await on(), false)
  ok(!(await (await settings()).text()).includes('Website by yaks.app'))
  ok(
    (await agent.tool('space_set', { space: 'oak-church', byline: true }))
      .includes('once it is on a paid plan'),
  )
  equal(await on(), true)

  await stamp(env, { entities: [{ entity: { eid }, plan: { tier: 'pro' } }] })
  let page = await (await settings()).text()
  ok(page.includes('Website by yaks.app'))
  // A tab drawn while Settings had the box still writes it.
  let save = async (set: Record<string, unknown>, after: boolean) => {
    let saved = await spaceAct(k, them, eid, { spaceSettings: set })
    equal(saved.status, 200, await saved.text())
    equal(await on(), after)
  }
  await save({ title: 'Oak Church', byline: false }, false)
  await save({ title: 'Oak Church', byline: false }, false)
  await save({ byline: true }, true)
  await save({ title: 'Oak Church', byline: true }, true)
})

test('the badge switch belongs to the paid space and is on by default', async () => {
  let env!: Env
  let k = await fresh({}, (e) => env = e)
  let them = await seed(k, [{ slug: 'ridge', apps: ['site'] }])
  let eid = them.eids.ridge
  let read = async () => {
    let page = await k.at(k.host, managePath('settings', 'ridge'), {
      headers: { cookie: them.cookie },
    })
    equal(page.status, 200)
    return (await page.text()).includes('show the Made with yaks.app badge')
  }
  equal(await read(), true)
  let save = (badge: boolean) =>
    spaceAct(k, them, eid, { spaceSettings: { badge } })
  equal((await save(false)).status, 200)
  ok(!(await k.dir.at(eid))?.badgeHidden)

  await stamp(env, { entities: [{ entity: { eid }, plan: { tier: 'plus' } }] })
  equal(await read(), true)
  equal((await save(false)).status, 200)
  equal(await read(), false)
  ok((await k.dir.at(eid))?.badgeHidden)
  equal((await save(true)).status, 200)
  equal(await read(), true)
  ok(!(await k.dir.at(eid))?.badgeHidden)
})
