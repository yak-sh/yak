import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { gallery } from './gallery-worker.js'

let person = mint()
let household = mint()
let photo = mint()
let pass = mint()
let sha = 'a'.repeat(64)
let rep = 'b'.repeat(64)

let request = (path: string, headers?: HeadersInit) =>
  new Request('https://example.com/wedding' + path, { headers })

// The app's own door, answering for the household's pass before the rest.
let passed = (opens: string, fetch: (url: string) => unknown = () => []) => ({
  APP: {
    fetch: (url: string) => {
      let q = new URL(url, 'https://example.com').searchParams.get('q')
      return q?.endsWith(' .household')
        ? Response.json([{
          entity: { eid: pass },
          household: { party: household, opens },
        }])
        : fetch(url)
    },
  },
})

test('a pass from an email address opens no photo, and one from the invitation still requires sign-in', async () => {
  let path = '/photos/file/' + photo + '/' + sha + '/' + rep
  let status = async (opens: string, headers: Record<string, string>) =>
    (await gallery(
      request(path, { 'x-yak-passes': pass, ...headers }),
      passed(opens),
      path,
    ))?.status
  equal(await status('replies', { 'x-yak-person': person }), 403)
  equal(await status('album', {}), 401)
})

test('a wedding guest downloads unmodified originals through the private store', async () => {
  let path = '/photos/file/' + photo + '/' + sha + '/' + rep
  let env = passed('album', (url) => {
    if (url.startsWith('/query?')) {
      equal(
        new URL(url, 'https://example.com').searchParams.get('q'),
        '.entity.eid=' + photo + ' .wedding_photo',
      )
      return Response.json([{
        wedding_photo: {
          blob: sha,
          representation: rep,
          path: 'original.jpg',
        },
      }])
    }
    equal(url, '/blob/' + sha + '/' + rep + '?download=')
    return new Response('original bytes')
  })
  let result = await gallery(
    request(path + '?download', {
      'x-yak-passes': pass,
      'x-yak-person': person,
    }),
    env,
    path,
  )
  equal(
    result?.headers.get('content-disposition'),
    "attachment; filename*=UTF-8''original.jpg",
  )
  equal(
    result?.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  equal(result?.headers.get('vary'), 'Cookie, Authorization')
  equal(await result?.text(), 'original bytes')
})

test('the album picks and highlights only photos tagged with the linked guest', async () => {
  let guest = mint()
  let other = mint()
  let another = 'c'.repeat(64)
  let rows = [
    {
      entity: { eid: photo },
      wedding_photo: { blob: sha, order: 1, path: 'one.jpg' },
    },
    {
      entity: { eid: other },
      wedding_photo: { blob: another, order: 2, path: 'two.jpg' },
    },
  ]
  let env = {
    APP: {
      fetch: (path: string) => {
        let query = new URL(path, 'https://example.com').searchParams.get('q')!
        if (query.startsWith('.photo_guest.account=' + person)) {
          return Response.json([{ photo_guest: { guest } }])
        }
        if (query.startsWith('.identified.person=' + guest)) {
          return Response.json([{ face: { photo: sha } }])
        }
        let only = query.split('.wedding_photo.blob=')[1]?.split(',')
        return Response.json(
          only
            ? rows.filter((row) => only.includes(row.wedding_photo.blob))
            : rows,
        )
      },
    },
  }
  let path = '/photos/catalog'
  let headers = { 'x-yak-person': person, 'x-yak-role': 'viewer' }
  let all = await gallery(request(path, headers), env, path)
  let own = await gallery(request(path + '?mine', headers), env, path)
  let marked = async (answer: Response | null) =>
    (await answer?.json()).photos.map((
      { id, mine }: { id: string; mine: boolean },
    ) => [id, mine])
  equal(await marked(all), [[photo, true], [other, false]])
  equal(await marked(own), [[photo, true]])
})
