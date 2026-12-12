import { equal, test } from '@yaks/testing'
import { docDoc } from '@yaks/doc'
import { effects as registry } from '@yaks/effects'
import { graph, mint } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { mailDoc } from '@yaks/mail'
import type { Request } from '@yaks/model'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { type Arrival, kept, phoneDoc, stash } from '@yaks/phone'
import { effects as phoneEffects } from '@yaks/phone/effects'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions } from '@yaks/session'
import { loadVocab } from '@yaks/vocab'
import { type PublicContact, publicContact } from './public-contact.ts'

let vocab = loadVocab([
  docDoc,
  kernelDoc,
  mailDoc,
  notifyDoc,
  phoneDoc,
  personaDoc,
  projectDoc,
  provenanceDoc,
  sessionDoc,
])

let config: PublicContact = {
  session: mint(),
  phone: '+12695550100',
  email: 'review@example.com',
  emailAliases: ['old-review@example.com'],
  voicemail: 'voicemail@example.com',
  description: 'The PR introduces a durable queue.',
  model: { provider: 'probe', name: 'test' },
}
let from = '+12695550101'
let arrival = (text: string, id = mint()): Arrival => ({
  id,
  from,
  to: config.phone,
  text,
  at: '2026-12-11T23:01:00Z',
  via: 'line',
  rcs: false,
  media: [],
})

let box = async () => {
  let fx = registry(vocab, { write: (b) => g.apply(b, { trusted: true }) })
  let g = graph({ storage: ram(vocab), vocab, plugins: [sessions(), fx] })
  let line = stash(), shared = stash()
  fx.handle(
    phoneEffects({ texters: { line, shared } }, { sender: { via: 'shared' } }),
  )
  let persona = mint(), project = mint()
  await g.apply([
    { entity: { eid: project }, project: {}, helper: { persona } },
    { entity: { eid: persona }, persona: { home: project } },
    {
      entity: { eid: config.session },
      doc: { title: 'Shep' },
      session: { id: config.session, persona, operator: true },
    },
  ], { trusted: true })
  let requests: Request[] = []
  let receive = publicContact(g, config, () =>
    Promise.resolve((request) => {
      requests.push(request)
      return Promise.resolve({
        id: 'answer',
        model: 'test',
        items: [{ kind: 'assistant', text: 'It introduces a durable queue.' }],
      })
    }))
  return { g, line, shared, requests, receive }
}

test('a public SMS reaches its operator and returns from the line it reached', async () => {
  let { g, receive, requests, line, shared } = await box()
  let body = 'What did the PR change?'
  let [row] = kept(arrival(body), [])
  await g.apply([row])
  equal(await receive('text', row.entity.eid), true)
  await receive('text', row.entity.eid)
  equal(requests.length, 1)
  equal(requests[0].items, [{ kind: 'user', text: body }])
  equal(requests[0].tools, [])
  equal(requests[0].web, false)
  let [notice] = await g.read('.knock&*')
  equal(notice.knock, { target: config.session, about: row.entity.eid })
  equal(notice.routine, undefined)
  equal(JSON.stringify(notice).includes(body), false)
  equal(shared.sent, [])
  equal(line.sent, [{
    to: from,
    from: config.phone,
    text: 'It introduces a durable queue. - Shep',
  }])
  let [reply] = await g.read('.text.reply_to&*')
  equal((reply.created as { via: string }).via, config.session)
  equal(!!reply.delivered, true)
})

test('public email keeps accepting the old address and signs with the operator name', async () => {
  let { g, receive } = await box()
  for (let to of [config.email, ...config.emailAliases!]) {
    let eid = mint()
    await g.apply([{
      entity: { eid },
      doc: { title: 'A PR question', body: 'What changed?' },
      mail: {
        from: 'reviewer@elsewhere.example',
        to,
        public: true,
        verified: true,
      },
    }], { trusted: true })
    equal(await receive('mail', eid), true)
    let [reply] = await g.read(line`.mail.reply_to=${eid}&*`)
    equal((reply.mail as { from: string }).from, to)
    equal(
      (reply.doc as { body: string }).body,
      'It introduces a durable queue.\n\n— Shep',
    )
  }
})

test('a public SMS answering a number that opted out is withheld', async () => {
  let { g, receive, line } = await box()
  let [stop] = kept(arrival('STOP'), [])
  let [question] = kept({
    ...arrival('What did the PR change?'),
    at: '2026-12-11T23:02:00Z',
  }, [])
  await g.apply([stop, question])
  await receive('text', stop.entity.eid)
  await receive('text', question.entity.eid)
  equal(line.sent, [])
  let [reply] = await g.read('.text.reply_to&*')
  equal((reply.bounced as { reason: string }).reason, 'opted out (texted STOP)')
})
