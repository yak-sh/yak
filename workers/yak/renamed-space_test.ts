// What a space's old name answers once the space has moved to another.
import { equal, test } from '@yaks/testing'
import { connector, kernel, seed, unique } from './probe.ts'

test('a space’s old name sends links on, answers open pages and hands over what a browser kept', async () => {
  let k = await kernel()
  let was = unique('left'), now = unique('moved')
  let them = await seed(k, [{ slug: was, apps: ['notes'] }])
  await connector(k, them.cookie).tool('space_set', { space: was, slug: now })
  let old = `${was}.yaks.app`, host = `${now}.yaks.app`
  let page = (cookie = '') =>
    k.at(old, '/notes/?deep=1', {
      redirect: 'manual',
      headers: {
        cookie,
        'sec-fetch-mode': 'navigate',
        'sec-fetch-dest': 'document',
      },
    })

  let link = await page()
  await link.body?.cancel()
  equal([link.status, link.headers.get('location')], [
    301,
    `https://${host}/notes/?deep=1`,
  ])

  let saved = await k.at(old, '/notes/api/apply', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      cookie: them.cookie,
      origin: `https://${old}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      entities: [{
        entity: { eid: crypto.randomUUID() },
        doc: { title: 'Saved from the open page' },
      }],
    }),
  })
  await saved.body?.cancel()
  equal(saved.status, 200)

  let leaving = await page('yak_space=x')
  equal(leaving.status, 200)
  equal((await leaving.text()).includes(`https://${host}/notes/?deep=1`), true)
  equal(
    leaving.headers.get('content-security-policy')?.includes(
      `frame-src https://${host}`,
    ),
    true,
  )

  let frame = async (from: string) => {
    let res = await k.at(host, `/_yaks/arrive?from=${from}`)
    await res.body?.cancel()
    return [res.status, res.headers.get('content-security-policy')]
  }
  equal(await frame(was), [200, `frame-ancestors https://${old}`])
  equal((await frame('nobody'))[0], 404)
})
