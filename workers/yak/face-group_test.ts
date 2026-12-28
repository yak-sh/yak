import { type Bundle, type Comp, mint } from '@yaks/graph'
import { faceNameRecipe } from '@yaks/face/recipe'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { equal, ok, test, until } from '@yaks/testing'
import * as apps from './apps.ts'
import { appStore } from './directory.ts'
import { KERNEL } from '@yaks/store/meta'
import { vale } from './testing.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'

let faceRows = (photo: string, ids: string[]): Bundle[] =>
  ids.map((eid) => ({
    entity: { eid },
    face: { photo, box: { x: 0.1, y: 0.2, w: 0.1, h: 0.2 }, score: 0.9 },
  }))

let jpeg = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1)
let photoFile = async (env: Parameters<typeof apps.fetch>[1], app: string) => {
  let upload = await apps.fetch(
    visit('/' + app + '/api/blob', {
      method: 'POST',
      headers: { cookie: await as(ADA), 'content-type': 'image/jpeg' },
      body: jpeg,
    }),
    env,
  )
  equal(upload.status, 200, await upload.clone().text())
  return String((await upload.json()).eid)
}

test('confirming and merging unnamed groups keeps every prior face confirmation', async () => {
  await using p = platform()
  let { app, space } = await seeded(p.env, 'private')
  let store = appStore(p.env.STORE, space, app)
  let photo = await photoFile(p.env, 'cookbook')
  let faces = [mint(), mint(), mint()]
  let seededFaces = await store('/apply', {
    method: 'POST',
    body: JSON.stringify(faceRows(photo, faces)),
  }, ADA_OWNS)
  equal(seededFaces.status, 200, await seededFaces.text())
  let call = async (name: string, args: Comp) => {
    let result = await store('/call', {
      method: 'POST',
      body: JSON.stringify({ name, args }),
    }, { ...ADA_OWNS, ...KERNEL })
    equal(result.status, 200, await result.clone().text())
    return await result.json() as Bundle[]
  }
  let group = async (members: string[]) =>
    (await call('face_confirm_group', { faces: members })).find((row) =>
      row.face_group
    )!
      .entity.eid
  let first = await group(faces.slice(0, 2))
  let second = await group(faces.slice(2))
  await call('face_merge_group', { group: first, person: second })
  let person = mint()
  await call('face_merge_group', {
    group: second,
    person,
    create: { doc: { title: 'Nora' } },
  })
  let result = await store(
    '/query?' + new URLSearchParams({
      q: line`.face .identified.person=${person}`,
    }),
    {},
    ADA_OWNS,
  )
  equal(result.status, 200)
  let rows = await result.json() as Bundle[]
  equal(rows.map((row) => row.entity.eid).sort(), faces.sort())
  equal(rows.map((row) => (row.identified as Comp).by), [ADA, ADA, ADA])
})

test('one graph write merges an unnamed person and keeps each reviewer', async () => {
  await using p = platform()
  let { app, space } = await seeded(p.env, 'private')
  let store = appStore(p.env.STORE, space, app)
  let photo = await photoFile(p.env, 'cookbook')
  let [sample, other, group, name] = [mint(), mint(), mint(), mint()]
  let apply = async (rows: Bundle[]) => {
    let answer = await store('/apply', {
      method: 'POST',
      body: JSON.stringify(rows),
    }, ADA_OWNS)
    equal(answer.status, 200, await answer.clone().text())
    return await answer.json() as Bundle[]
  }
  let confirmed = await apply([
    ...faceRows(photo, [sample, other]),
    { entity: { eid: group }, face_group: { sample } },
    ...[sample, other].map((eid) => ({
      entity: { eid },
      identified: { person: group, by: name, score: 0.9 },
    })),
  ])
  let tags = confirmed.flatMap((row) => row.identified ? [row] : [])
  equal(tags.length, 2)
  equal(tags.map((row) => (row.identified as Comp).by), [ADA, ADA])
  ok(tags.every((row) => (row.identified as Comp).score == null))
  let merged = await apply([
    { entity: { eid: group }, face_merged: { person: name } },
    { entity: { eid: name }, doc: { title: 'Nora' } },
    {
      entity: { eid: sample },
      identified: { person: name, score: null },
      $was: { identified: { person: token(group) } },
    },
  ])
  equal(
    merged.filter((row) => row.identified).map((row) => row.entity.eid)
      .sort(),
    [other, sample].sort(),
  )
  let answer = await store(
    '/query?' + new URLSearchParams({
      q: line`.face .identified.person=${name}`,
    }),
    {},
    ADA_OWNS,
  )
  let members = await answer.json() as Bundle[]
  let confirmedBy = (row: Bundle) => {
    let { by, at } = row.identified as Comp
    return { by, at }
  }
  equal(members.map(confirmedBy), tags.map(confirmedBy))
  await apply([
    {
      entity: { eid: group },
      face_merged: null,
      $was: { face_merged: { person: token(name) } },
    },
    ...[sample, other].map((eid) => ({
      entity: { eid },
      identified: { person: group },
      $was: { identified: { person: token(name) } },
    })),
  ])
  let restored = await store(
    '/query?' +
      new URLSearchParams({ q: line`.face .identified.person=${group}` }),
    {},
    ADA_OWNS,
  )
  equal(
    (await restored.json() as Bundle[]).map((row) => row.entity.eid).sort(),
    [sample, other].sort(),
  )
})

let nora = JSON.stringify({
  name: 'Nora Park',
  clues: [{ number: 2, quote: 'Nora Park' }],
})

// A vision model that reads "Nora Park" from the second clue, answering as
// `said` puts it, over an app holding the naming workflow and one face on an
// uploaded photo.
let naming = async (said = (json: string) => json) => {
  let v = await vale(() => ({
    response: said(nora),
    usage: { prompt_tokens: 20, completion_tokens: 5 },
  }), {
    access: 'private',
    env: {
      MODEL_FETCH: () =>
        Promise.resolve(
          new Response(
            '| Vision | Yes |\nContext Window | 131,000 tokens\n' +
              'Unit Pricing | $0.27 per M input tokens, $0.85 per M output tokens',
          ),
        ),
    },
  })
  let photo = await photoFile(v.env, 'vale')
  let face = mint()
  let ask = async (target: Bundle[], about: Record<string, string>) => {
    let details = await v.send('/apply', [
      ...faceNameRecipe(),
      ...faceRows(photo, [face]),
      ...target,
    ])
    equal(details.status, 200, await details.clone().text())
    let request = mint()
    let pending = await v.send('/apply', [{
      entity: { eid: request },
      face_name_request: {
        ...about,
        photo,
        clues: [{ label: 'Back of photo', text: 'The sitter is Nora Park.' }],
      },
    }])
    equal(pending.status, 200, await pending.clone().text())
    let [suggested] = await until(async () => {
      await v.settled()
      let rows = await v.read(
        line`.entity.eid=${request} .face_name_suggestion`,
      )
      return rows.length ? rows : undefined
    }, { label: 'a name with its source' }).catch(async (error) => {
      throw new Error(
        JSON.stringify({
          asked: v.asked.map(({ model, input }) => [model, Object.keys(input)]),
          work: await v.read('(.call|.refusal|.output|.exception) * .limit=25'),
        }),
        { cause: error },
      )
    })
    equal(suggested.face_name_suggestion, {
      name: 'Nora Park',
      clues: [{ label: 'Back of photo', text: 'Nora Park' }],
    })
    ok(
      v.asked.some((asked) =>
        JSON.stringify(asked.input).includes('image_url')
      ),
    )
    let [row] = await v.read(line`.entity.eid=${face} ?identified`)
    return row.identified as Comp | undefined
  }
  return { face, ask, asked: () => JSON.stringify(v.asked) }
}

test('a photo clue workflow returns evidence without assigning the proposed name', async () => {
  let { face, ask } = await naming()
  let group = mint()
  let identified = await ask([
    {
      entity: { eid: face },
      identified: { person: group, by: ADA, at: new Date().toISOString() },
    },
    { entity: { eid: group }, face_group: { sample: face } },
  ], { group })
  equal(identified?.person, group)
})

test('an untagged face can be named from photo clues and stays untagged', async () => {
  let { face, ask, asked } = await naming((json) =>
    'Based on the clues:\n\n```\n' + json + '\n```\n\nClue 2 names her.'
  )
  equal(await ask([], { face }), undefined)
  ok(asked().includes('\\"selected\\":true'))
})
