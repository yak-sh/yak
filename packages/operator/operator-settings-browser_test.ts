import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { WriteRefused } from '@yaks/client'
import { subscriptionEid } from '@yaks/push'
import type { Device } from '@yaks/push/browser'
import { bindSave } from '@yaks/ux/save'
import { bindSettings } from './operator-settings-browser.ts'
import { SAVE_THROUGH, type SavingForm } from '@yaks/dashboard/page-parts'
import {
  alertingEid,
  alertingRow,
  operatorSettings,
  settingsEid,
  settingsRow,
} from './operator-settings.ts'
import { ALERTING } from '@yaks/platform/names'
import { graph } from '../dashboard/page-graph_fixture_test.ts'
import {
  ADA,
  lines,
  operatorRows,
  operatorView,
  page,
  SPACE,
} from './operator-settings_fixture_test.ts'

// The settings page bound to a page graph holding `rows`, each write
// answered by `answer`, and this browser allowed as `allow` says.
let bound = (
  {
    view = operatorView(),
    rows = operatorRows(),
    answer = ok,
    allow = sub,
    inspect = () => Promise.resolve<Device>({ state: 'ready' }),
  } = {},
) => {
  let root = page(view, rows)
  let g = graph(answer)
  for (let [line, held] of lines(rows)) g.set(line, held)
  let allowed: string[] = []
  bindSettings(
    root,
    g,
    (key, replace) => (allowed.push(key), allow(replace)),
    inspect,
  )
  let save = (id: string, fields: Record<string, string>) => {
    let body = new FormData()
    for (let [k, v] of Object.entries(fields)) body.set(k, v)
    return root.querySelector<SavingForm>(`form#${id}`)![SAVE_THROUGH]!(body)
  }
  return { root, g, save, allowed }
}
let ok = (b: Bundle[]) => Promise.resolve(b)
let endpoint = 'https://push.test/1'
let sub = (_replace: (endpoint: string) => boolean) =>
  Promise.resolve({ endpoint })
let wrote = (g: ReturnType<typeof bound>['g']) =>
  g.wrote.map((b) =>
    b.map(({ entity, ...comps }) =>
      entity.eid == settingsEid(SPACE) || entity.eid == alertingEid(ADA)
        ? { eid: entity.eid, ...comps }
        : comps
    )
  )

test('directory preferences can be saved before the persona answers', async () => {
  let { root, g, save } = bound({
    view: operatorView({ offer: undefined }),
    rows: operatorRows({ settings: undefined }),
  })
  equal(root.querySelector('form#voice'), null)
  await save('alerts', { channel: 'email' })
  equal(wrote(g), [[{
    eid: alertingEid(ADA),
    alerting: { channel: 'email' },
  }]])
  g.set(operatorSettings(SPACE), [settingsRow(SPACE, {
    name: 'Iris',
    offer: operatorView().offer,
  })])
  equal(
    root.querySelector<HTMLInputElement>('form#name [name=name]')?.value,
    'Iris',
  )
  equal(!!root.querySelector('form#voice'), true)
})

test('a name saved goes to the Operator as its settings, and the page goes by the name the graph holds', async () => {
  let { root, g, save } = bound()
  await save('name', { name: 'Caleb' })
  equal(wrote(g), [[{
    eid: settingsEid(SPACE),
    operatorSettings: { space: SPACE, name: 'Caleb' },
  }]])
  // The Operator renames itself.
  g.set(operatorSettings(SPACE), [settingsRow(SPACE, { name: 'Iris' })])
  equal(
    root.querySelector<HTMLInputElement>('#name [name=name]')?.value,
    'Iris',
  )
  equal(root.textContent!.includes('Iris is this space’s Operator.'), true)
})

test('a setting the Operator refuses is said on the Save bar, and one that could not reach it is kept', async () => {
  let refused = (b: Bundle[]) =>
    Promise.reject(
      new WriteRefused(b, {
        error: 'arguments',
        message: 'Pick one of the voices listed.',
      } as never),
    )
  let { save } = bound({ answer: refused })
  let said = await save('voice', { voice: 'nobody' }).catch((e) => e.message)
  equal(said, 'Pick one of the voices listed.')
})

test('choosing browser notifications allows this browser first, then saves the choice', async () => {
  let { g, save, allowed } = bound({
    view: operatorView({ key: 'vapid' }),
  })
  await save('alerts', { channel: 'push' })
  equal(allowed, ['vapid'])
  equal(wrote(g), [[
    { allowPush: { subscription: { endpoint: 'https://push.test/1' } } },
    { eid: alertingEid(ADA), alerting: { channel: 'push' } },
  ]])
  let other = bound({ view: operatorView({ key: 'vapid' }) })
  await other.save('alerts', { channel: 'email' })
  equal([other.allowed, wrote(other.g)], [[], [[{
    eid: alertingEid(ADA),
    alerting: { channel: 'email' },
  }]]])
})

test('Settings reconnects a locally retained subscription that the server dropped', async () => {
  let canSend = Promise.withResolvers<Bundle[]>()
  let rechecked = Promise.withResolvers<void>()
  let reads = 0
  let replacements: boolean[] = []
  let { root, g } = bound({
    view: operatorView({ key: 'vapid' }),
    rows: operatorRows({
      alerting: {
        channel: 'push',
        by: 'email',
        browsers: 0,
        subscriptions: [],
      },
    }),
    inspect: () => {
      if (++reads == 2) rechecked.resolve()
      return Promise.resolve({ state: 'ready', endpoint })
    },
    allow: (replace) => {
      replacements.push(replace(endpoint))
      return sub(replace)
    },
    answer: (patch) => {
      canSend.resolve(patch)
      return Promise.resolve(patch)
    },
  })
  await Promise.resolve()
  let button = root.querySelector<HTMLButtonElement>('[data-push-connect]')!
  equal(button.textContent, 'Turn on notifications')
  equal(
    root.querySelector('[data-push-status]')?.textContent,
    'Browser notifications are off on this device.',
  )
  button.click()
  await canSend.promise
  equal(replacements, [true])
  equal(wrote(g)[0], [
    { allowPush: { subscription: { endpoint } } },
    { eid: alertingEid(ADA), alerting: { channel: 'push' } },
  ])
  await rechecked.promise
  await Promise.resolve()
  g.set(ALERTING, [
    alertingRow(ADA, {
      channel: 'push',
      by: 'push',
      browsers: 1,
      subscriptions: [subscriptionEid(endpoint)],
    }),
  ])
  equal(
    root.querySelector('[data-push-status]')?.textContent,
    'Browser notifications are connected on this device.',
  )
})

test('Settings explains how iPhone browser users can enable notifications', async () => {
  let { root } = bound({
    view: operatorView({ key: 'vapid' }),
    inspect: () => Promise.resolve({ state: 'install' }),
  })
  await Promise.resolve()
  equal(root.querySelector<HTMLElement>('[data-push-connect]')?.hidden, true)
  equal(
    root.querySelector('[data-push-status]')?.textContent?.includes(
      'Add to Home Screen',
    ),
    true,
  )
})

test('this browser is spoken of only while Browser notification is chosen', async () => {
  let { root } = bound({
    view: operatorView({ key: 'vapid' }),
    inspect: () => Promise.resolve({ state: 'blocked' } as Device),
  })
  await Promise.resolve()
  let box = root.querySelector<HTMLElement>('[data-push-device]')!
  let push = root.querySelector<HTMLInputElement>('[name=channel][value=push]')!
  let turn = (on: boolean) => {
    push.checked = on
    push.dispatchEvent(
      new root.ownerDocument.defaultView!.Event('change', { bubbles: true }),
    )
    return box.hidden
  }
  equal([box.hidden, turn(true), turn(false)], [true, false, true])
})

test('the code is asked for once one was texted, and no more once it is taken', async () => {
  let answer = (b: Bundle[]) =>
    (b[0].agreeTexts as { code: string }).code ? ok(b) : Promise.reject(
      new WriteRefused(b, {
        error: 'arguments',
        message: 'We texted a six-digit code.',
        ask: 'code',
      }),
    )
  let { root, save } = bound({ answer })
  let asked = () => !!root.querySelector('#texts-code')
  equal(asked(), false)
  let fields = { number: '269-555-0199', agreed: 'yes' }
  let said = await save('texts', fields).catch((e) => e.message)
  equal([said, asked()], ['We texted a six-digit code.', true])
  await save('texts', { ...fields, code: '123456' })
  equal(asked(), false)
})

test('a number is agreed to in the space, and Stop texts stops them', async () => {
  let texting = { number: '+12695550142', at: '2026-11-01T00:00:00Z' }
  let { root, g, save } = bound({ rows: operatorRows({ texting }) })
  await save('texts', {
    number: '269-555-0199',
    agreed: 'yes',
    code: ' 123456 ',
  })
  root.querySelector<HTMLElement>('[data-stop-texts]')!.click()
  await Promise.resolve()
  equal(wrote(g), [
    [{
      agreeTexts: {
        space: SPACE,
        number: '269-555-0199',
        agreed: true,
        code: '123456',
      },
    }],
    [{ stopTexts: {} }],
  ])
})

test('until each row is in, the page stays as the server drew it', () => {
  let root = page()
  let before = root.innerHTML
  let g = graph(ok)
  bindSettings(root, g)
  equal(root.innerHTML, before)
})

test('picking a voice saves it at once through the Save bar', async () => {
  let { root, g } = bound()
  let saves: Promise<unknown>[] = []
  bindSave(root, {
    drafts: { text: () => '', type: () => {}, follow: () => () => {} },
    save: (form, body) => {
      saves.push((form as SavingForm)[SAVE_THROUGH]!(body))
      return Promise.resolve()
    },
  })
  // linkedom neither sets a radio's state from its markup nor unchecks the
  // others of its group, as a browser does
  let radios = root.querySelectorAll<HTMLInputElement>(
    'input[name=voice], input[name=voice_speed]',
  )
  for (let c of radios) c.checked = c.hasAttribute('checked')
  radios[0].checked = false
  radios[1].checked = true
  radios[1].dispatchEvent(
    new root.ownerDocument.defaultView!.Event('change', { bubbles: true }),
  )
  await Promise.all(saves)
  equal(
    wrote(g).flat().map((b) =>
      (b as { operatorSettings?: unknown }).operatorSettings
    ),
    [{ space: SPACE, voice: 'marin', voice_speed: 'calm' }],
  )
})
