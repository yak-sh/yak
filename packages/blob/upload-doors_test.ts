import { answering } from '@yaks/api/routed'
import { equal, test } from '@yaks/testing'
import { uploadDoors } from './upload-doors.ts'

let sha = 'a'.repeat(64), eid = 'b'.repeat(64)

let hosted = (app: string | null = 'app') => {
  let vouched: string[] = []
  let doors = uploadDoors({
    app: () => app,
    authenticate: (request) => vouched.push(request.method),
    read: () => [],
  })
  return { vouched, ask: (r: Request) => answering(doors, r) }
}

let one = (query: string) =>
  new Request(`http://store/uploads/servable?${query}`)
let many = (body: unknown) =>
  new Request('http://store/uploads/permissions', {
    method: 'POST',
    body: JSON.stringify(body),
  })

test('an upload nothing uses is not served, asked alone or with others', async () => {
  let { ask, vouched } = hosted()
  equal(await (await ask(one(`sha=${sha}&rep=${eid}`)))?.json(), null)
  equal(await (await ask(many([{ sha, eid }])))?.json(), [null])
  equal(vouched, ['GET', 'POST'])
})

test('an ask that names no upload, or a store with no app, finds no route', async () => {
  let { ask, vouched } = hosted()
  equal((await ask(one('sha=short')))?.status, 404)
  equal((await ask(many([])))?.status, 404)
  equal((await hosted(null).ask(many([{ sha, eid }])))?.status, 404)
  equal(vouched, [])
})
