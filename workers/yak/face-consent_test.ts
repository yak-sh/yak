// Face recognition is turned on by an owner's yes alone: another assistant's
// call files the question, and the consent is whoever approved it.
import { assertStringIncludes } from '@std/assert'
import { equal, test, until } from '@yaks/testing'
import { connector, fresh, signIn } from './probe.ts'

test('face recognition another assistant asks for waits for the owner, and is recorded as theirs', async () => {
  let k = await fresh()
  let ada = await signIn(k)
  let [own] = (await k.dir.seats(ada.person)).filter((s) => s.own)
  let { slug, eid } = own.space
  let agent = connector(k, ada.cookie)
  let consent = async () => (await k.dir.at(eid))?.faceRecognition
  let said = JSON.stringify(
    await agent.tool('space_set', { space: slug, face_recognition: true }),
  )
  assertStringIncludes(said, 'Nothing has happened yet')
  equal(await consent(), undefined)
  let page = await (await k.at(k.host, `/${slug}/updates`, {
    headers: { cookie: ada.cookie },
  })).text()
  assertStringIncludes(page, 'Turn on face recognition in')
  assertStringIncludes(page, 'authorized to act for this space')
  // Approve, as the card's own form posts it.
  let update = page.match(/name="choose" value="([^"]+)"/)![1]
  let acted = await k.at(k.host, `/${slug}/updates`, {
    method: 'POST',
    redirect: 'manual',
    headers: { cookie: ada.cookie, origin: `https://${k.host}` },
    body: new URLSearchParams({ choose: update, choice: 'Approve' }),
  })
  equal(acted.status < 400, true, await acted.text())
  let given = await until(consent, { label: 'the consent' })
  equal(given!.by, ada.person)
  await agent.tool('space_set', { space: slug, face_recognition: false })
  equal(await consent(), undefined)
})
