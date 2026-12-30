// A write of an app's own word before its first deploy is refused with what
// installs it, app_deploy, rather than that its vocab.json does not declare
// it (vocab.ts `teach`); once deployed, a word it does not declare is said so.
import { test } from '@yaks/testing'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { connector, kernel, signIn, txt, vocabFile } from './probe.ts'

test('a word of an app never deployed is installed by app_deploy, and one it does not declare is said so after', async () => {
  let k = await kernel()
  try {
    let agent = connector(k, (await signIn(k)).cookie)
    await agent.tool('app_new', {
      blank: true,
      slug: 'guestbook',
      title: 'Guestbook',
    })
    await agent.tool('app_files', {
      app: 'guestbook',
      path: 'vocab.json',
      op: 'write',
      content: vocabFile({
        thanks_contact: {
          name: txt,
          photo: { type: 'string', ref: 'entity', death: 'detach' },
        },
      }),
    })
    let read = (q: string, scoped = true) =>
      agent.tool('graph_query', { ...scoped ? { app: 'guestbook' } : {}, q })
    for (let scoped of [true, false]) {
      let error = await assertRejects(
        () => read('.thanks_contact', scoped),
        Error,
        ".thanks_contact is declared in the draft's vocab.json",
      )
      if (!error.message.includes('Release it with app_deploy')) throw error
    }
    await assertRejects(
      () => read('.thanks_card'),
      Error,
      ".thanks_card is missing from the draft's vocab.json. Read the draft with app_files",
    )
    let schema = (component: string, scoped = true) =>
      agent.tool('graph_schema', {
        ...scoped ? { app: 'guestbook' } : {},
        component,
      })
    for (let scoped of [true, false]) {
      let said = await schema('thanks_contact', scoped)
      assertStringIncludes(said, 'Not released yet: thanks_contact.')
      assertStringIncludes(said, 'app_deploy(')
      assertStringIncludes(said, 'photo')
    }
    await assertRejects(
      () => schema('thanks_card'),
      Error,
      ".thanks_card is missing from the draft's vocab.json",
    )
    let role = (query: string) =>
      agent.tool('role_set', {
        app: 'guestbook',
        name: 'greeter',
        title: 'Greeter',
        level: 'viewer',
        abilities: [{ act: 'read', query }],
      })
    for (let word of ['thanks_contact', 'thanks_contacts']) {
      await assertRejects(
        () => role(`.${word}`),
        Error,
        `.${word} is declared in the draft's vocab.json. Release it with app_deploy`,
      )
    }
    let platform = await assertRejects(() => read('.budget'), Error)
    if (
      !platform.message.includes(
        ".budget is a word of yaks.app's own directory",
      ) ||
      !platform.message.includes(
        `app_list(space: "<space>") says a space's plan, its spending`,
      ) ||
      platform.message.includes('vocab.json declares are installed')
    ) throw platform
    let deployed = await assertRejects(() => read('.deploy'), Error)
    if (
      !deployed.message.includes(
        ".deploy is a word of yaks.app's own directory",
      ) ||
      !deployed.message.includes('app_versions(app: "<space>/<app>")')
    ) throw deployed
    let committed = await assertRejects(() => read('.commit'), Error)
    if (!committed.message.includes('app_versions(app: "<space>/<app>")')) {
      throw committed
    }
    let write = (comp: string) =>
      agent.tool('graph_apply', {
        app: 'guestbook',
        entities: [{ entity: { eid: '$t' }, [comp]: { name: 'Ada' } }],
      })
    await assertRejects(
      () => write('thanks_contact'),
      Error,
      'the app has not been deployed yet, so none of the words its ' +
        'vocab.json declares are installed: app_deploy installs them',
    )
    await agent.tool('app_deploy', { app: 'guestbook' })
    await write('thanks_contact')
    await read('.thanks_contact')
    let live = await schema('thanks_contact')
    if (live.includes('Not released yet')) throw new Error(live)
    // The next draft's words are said the same way beside the live ones.
    await agent.tool('app_files', {
      app: 'guestbook',
      path: 'vocab.json',
      op: 'write',
      content: vocabFile({
        thanks_contact: {
          name: txt,
          photo: { type: 'string', ref: 'entity', death: 'detach' },
        },
        thanks_gift: { label: txt },
      }),
    })
    assertStringIncludes(
      await schema('thanks_gift'),
      'Not released yet: thanks_gift.',
    )
    await assertRejects(
      () => read('.thanks_gift'),
      Error,
      ".thanks_gift is declared in the draft's vocab.json",
    )
    await role('.thanks_contact')
    await role('.thanks_contacts.thanks_contact.name=Ada')
    await assertRejects(
      () => write('thanks_card'),
      Error,
      "the app's vocab.json does not declare it",
    )
  } finally {
    await k.stop()
  }
})
