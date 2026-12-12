import { aliasDoc, aliases } from '@yaks/alias'
import { docDoc } from '@yaks/doc'
import { formPost } from '@yaks/forms/effects'
import { formRules } from '@yaks/forms/graph'
import { door } from '@yaks/forms/routes'
import { formsDoc } from '@yaks/forms/vocab'
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { mailDoc } from '@yaks/mail'
import { memberKeywords, personal } from '@yaks/member'
import { ram } from '@yaks/ram'
import { equal, ok, test, throws } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { read } from '@yaks/yaml'
import { send } from './send.js'
import { team } from './team.js'
import seed from './seed/inboxes.yml' with { type: 'text' }

let vocab = loadVocab(
  [aliasDoc, keyDoc, formsDoc, kernelDoc, mailDoc, docDoc],
  [keyKeywords, memberKeywords],
)
let rows = read(seed)
let letter = {
  email: 'visitor@example.org',
  message: 'Where can I learn more?',
  took: 5000,
  key: 'first',
}
let inbox = async () => {
  let g = graph({
    vocab,
    storage: ram(vocab),
    plugins: [keys(vocab), aliases(), formRules(() => 0)],
  })
  await g.apply(rows)
  let handle = door({ graph: g })
  let ask = (at, init) =>
    handle(new Request(new URL(at, 'https://example.org/bot/'), init))
  return { g, ask }
}

for (let { id, name, email } of team) {
  let { g, ask } = await inbox()
  test(`A retried letter to ${name} goes only to its inbox and stays private`, async () => {
    await send(id, letter, ask)
    await send(id, letter, ask)
    let saved = await g.read('.registration&.completed')
    equal(saved.length, 1)
    await formPost()(saved[0], g.storage, (b) => g.apply(b))
    let mail = await g.read('.mail&.deliver&.doc')
    equal(mail.length, 1)
    let [to] = await g.get([mail[0].deliver.to])
    equal(to.email.address, email)
    ok(mail[0].doc.body.includes(letter.email))
    ok(mail[0].doc.body.includes(letter.message))
    g.use(personal(vocab))
    for (let filter of ['.registration', '.mail', '.form_mail']) {
      equal(await g.read(filter, { person: null }), [])
    }
  })
}

let { g, ask } = await inbox()
test('The sender sees a refusal and no letter is queued for an empty message', async () => {
  await throws(
    () => send(team[0].id, { ...letter, message: ' ' }, ask),
    /required/,
  )
  equal(await g.read('.registration'), [])
})
