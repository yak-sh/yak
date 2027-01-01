import { meta } from './speaks.ts'
import { equal, ok, test } from '@yaks/testing'
import { accepted, connector, fresh, signIn, unique } from './probe.ts'
import { operatorOn } from '../../packages/operator/testing.ts'
import { ai, type Turn } from './testing.ts'
import type { Env } from './env.ts'
import type { Proposal } from '@yaks/release/app-proposal'

let call = (name: string, args = {}): Turn => ({
  calls: [{ name, arguments: args }],
})
let steps: Turn[] = []
let model = ai(steps)
let k = await fresh({ AI: model as Env['AI'] })
await operatorOn(
  meta(k.env),
  'workers-ai',
  '@cf/meta/llama-3.2-11b-vision-instruct',
  {
    input: 0.15,
    output: 0.5,
  },
)
let owner = await signIn(k, `${unique('review-space')}@example.test`)
let guest = await signIn(k)
let space = (await k.dir.own(owner.person))!
let app = { space: space.slug, app: 'volunteers' }
let author = connector(k, owner.cookie)
let proposer = connector(k, guest.cookie)
let page = (content: string) => [{ path: 'index.html', content }]
await author.tool('app_new', {
  space: space.slug,
  slug: app.app,
  title: 'Volunteers',
})
await author.tool('app_files', {
  ...app,
  files: [
    { path: 'index.html', content: '<h1 data-copy="heading"></h1>' },
    { path: 'copy.json', content: '{"heading":"Volunteer days"}' },
  ],
})
await author.tool('app_deploy', app)
for (
  let [name, reviewer] of [['volunteer', 'operator'], [
    'committee',
    owner.email,
  ]]
) {
  await author.tool('role_set', {
    ...app,
    name,
    title: name,
    level: name == 'volunteer' ? 'editor' : 'viewer',
    reviewer,
    abilities: [{ act: 'read' }],
  })
}
await author.tool('member_add', {
  ...app,
  email: guest.email,
  roles: ['volunteer', 'committee'],
})
await accepted(k, guest.email, guest.cookie)

let submit = async (
  role: string,
  request: string,
  files?: ReturnType<typeof page>,
) => {
  let proposed = await proposer.answer('app_propose', {
    ...app,
    role,
    request,
    files,
  })
  await k.settled()
  let result = await author.answer('app_proposals', {
    ...app,
    proposal: proposed.value?.proposal,
  })
  let [proposal] = result.value?.proposals as Proposal[]
  return proposal
}
let live = async () => {
  let response = await k.at(`${space.slug}.yaks.app`, `/${app.app}/`, {
    headers: { cookie: owner.cookie },
  })
  return await response.text()
}

test('the configured Operator reviews and releases a content pencil proposal', async () => {
  let first = model.asked.length
  steps.push(
    call('app_proposals'),
    call('proposal_source', { path: 'copy.json' }),
    call('app_proposal_review', { act: 'publish' }),
    { text: 'Published the revised volunteer page.' },
  )
  let sent = await k.at(`${space.slug}.yaks.app`, `/${app.app}/api/save`, {
    method: 'POST',
    headers: { cookie: guest.cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      copy: { heading: 'Volunteer calendar' },
      propose: true,
    }),
  })
  equal(sent.status, 200)
  let receipt = await sent.json()
  equal(receipt.reviewer, 'operator')
  equal(receipt.keys, ['heading'])
  await k.settled()
  let result = await author.answer('app_proposals', {
    ...app,
    proposal: receipt.proposal,
  })
  let [proposal] = result.value?.proposals as Proposal[]
  equal(proposal.published?.version, proposal.base + 1)
  equal(proposal.published?.by, space.eid)
  ok((await live()).includes('>Volunteer calendar</h1>'))
  let tools = model.asked[first]?.input.tools as {
    function: { name: string }
  }[]
  let calls = tools?.map((t) => t.function.name) ?? []
  equal(calls.sort(), [
    'app_proposal_review',
    'app_proposals',
    'proposal_source',
    'tool_call',
  ])
  ok(JSON.stringify(model.asked[first + 2]).includes('Volunteer days'))
  // The platform queued the review: no person is named as its writer.
  let asked = (model.asked[first].input.messages as unknown[])
    .map((m) => JSON.stringify(m))
    .filter((m) => m.includes('From the system (an app proposal to review)'))
  equal(asked.length, 1)
  ok(!asked[0].includes('phone number'))
})

test('the Operator prepares files and leaves a person’s proposal pending', async () => {
  let files = page('<h1>Upcoming volunteer opportunities</h1>')
  steps.push(
    call('app_proposals'),
    call('proposal_source', { path: 'index.html' }),
    call('app_proposal_review', { act: 'prepare', files }),
    { text: 'Prepared the page for review.' },
  )
  let proposal = await submit(
    'committee',
    'Show the upcoming volunteer opportunities.',
  )
  equal(proposal.files, files)
  equal(proposal.prepared?.by, space.eid)
  equal(proposal.published, undefined)
  ok(!(await live()).includes(files[0].content))
})

test('the configured Operator can refer a proposal to the space owners', async () => {
  let reason = 'An owner needs to confirm the volunteer policy first.'
  steps.push(
    call('app_proposals'),
    call('app_proposal_review', { act: 'refer', reason }),
    { text: 'Referred the proposal to the owners.' },
  )
  let proposal = await submit('volunteer', 'Update the volunteer policy.')
  equal(proposal.referred?.reason, reason)
  equal(proposal.referred?.by, space.eid)
  equal(proposal.published, undefined)
})

test('each review’s answer is delivered', async () => {
  await k.settled()
  let response = await k.builder(space.eid).fetch(
    new Request('https://builder/api/query', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yak-person': owner.person,
        'x-space-eid': space.eid,
      },
      body: JSON.stringify({ q: '.operator_answer&?delivered' }),
    }),
  )
  let answers = await response.json() as { delivered?: object }[]
  ok(answers.length)
  ok(answers.every((answer) => answer.delivered))
})
