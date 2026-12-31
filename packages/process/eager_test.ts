import { fsp as disk, tmpdir } from '#platform'
import { equal, test, throws } from '@yaks/testing'
import { eagerFetch, eagerServe } from './eager.ts'
import { unreachable } from './http.ts'

test('an exchange is answered with its status and body, and a closed door is unreachable', async () => {
  let dir = await disk.mkdtemp(`${tmpdir()}/eager-`)
  let path = `${dir}/s`
  let server = await eagerServe(path, async (request) => {
    let { name } = await request.json()
    if (!name) throw new Error('no name')
    return new Response(`hello ${name}\n`, { status: 201 })
  })
  let ask = async (body: unknown) => {
    let answer = await eagerFetch(path)(
      new Request('http://store/greet', {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    )
    return [answer.status, await answer.text()]
  }
  equal(await ask({ name: 'ada' }), [201, 'hello ada\n'])
  equal(await ask({}), [500, '{"error":"Error","message":"no name"}'])
  await server.close()
  equal(unreachable(await throws(() => ask({}), /nobody answered/)), true)
  await disk.rm(dir, { recursive: true, force: true })
})
