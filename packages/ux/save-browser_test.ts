import { heldDrafts } from './host.ts'
import { equal, ok, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { bindSave, rebaseSave, type SaveOptions } from './save-browser.ts'

let markup = `<html><body><main>
  <form data-save="operator">
    <input type="hidden" name="token" value="csrf">
    <div class="Form_Field"><label class="Form_Label" for="instructions">Instructions</label><textarea id="instructions" name="instructions">Be brief</textarea></div>
    <label class="Form_Field"><span class="Form_Label">Model</span><input name="model" value="small"></label>
    <fieldset data-save-field>
      <legend class="Form_Label">Mode</legend>
      <label class="Check"><input type="radio" name="mode" value="ask" checked><span class="Check_Label">Ask</span></label>
      <label class="Check"><input type="radio" name="mode" value="act"><span class="Check_Label">Act</span></label>
    </fieldset>
    <label class="Check"><input type="checkbox" name="enabled" value="yes" checked><span class="Check_Label">Enabled</span><span class="Check_Note"> Runs it</span></label>
  </form>
  <form data-save="space">
    <div class="Form_Field"><label class="Form_Label" for="name">Name</label><input id="name" name="name" value="My space"></div>
  </form>
</main></body></html>`

let stash = () => {
  let { text, type, follow } = heldDrafts()
  return { text, type, follow }
}

let page = (
  width = 1280,
  drafts = stash(),
  more: Partial<SaveOptions> = {},
  html = markup,
) => {
  let { document, window } = parseHTML(html)
  let globals = { document, innerWidth: width, innerHeight: 800 }
  let prior = Object.keys(globals).map((k) =>
    [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const
  )
  for (let [k, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value, configurable: true })
  }
  // Linkedom has no control state or layout engine; supply the checked state
  // a browser gives the parsed inputs, and exercise the document at each width.
  for (let c of document.querySelectorAll<HTMLInputElement>('input')) {
    c.checked = c.hasAttribute('checked')
  }
  for (let c of document.querySelectorAll<HTMLSelectElement>('select')) {
    Object.defineProperty(c, 'value', { value: c.value, writable: true })
  }
  let sent: { form: string; body: [string, FormDataEntryValue][] }[] = []
  let errors: unknown[] = [], saved = 0
  let binding = bindSave(document, {
    drafts,
    save: (form, body) => {
      sent.push({ form: form.dataset.save!, body: [...body.entries()] })
      return Promise.resolve()
    },
    report: (error) => errors.push(error),
    saved: () => saved++,
    ...more,
  })
  let $ = <T extends Element = HTMLElement>(selector: string) =>
    document.querySelector<T>(selector)!
  let field = (name: string) =>
    $<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)
  let fire = (el: Element, type = 'input') =>
    el.dispatchEvent(
      new window.Event(type, { bubbles: true, cancelable: true }),
    )
  return {
    $,
    field,
    fire,
    binding,
    drafts,
    sent,
    errors,
    saved: () => saved,
    type: (name: string, value: string) => {
      let c = field(name)
      c.value = value
      fire(c)
    },
    [Symbol.dispose]: () => {
      binding.close()
      for (let [k, descriptor] of prior) {
        if (descriptor) Object.defineProperty(globalThis, k, descriptor)
        else delete (globalThis as Record<string, unknown>)[k]
      }
    },
  }
}

test('a live front-page change updates the save baseline and preserves a pending choice', async () => {
  let withHome = markup.replace(
    '</main>',
    `
    <form data-save="homepage">
      <input name="title" value="Ada">
      <select name="home" data-save-if-changed>
        <option value="" selected>Dashboard</option>
        <option value="notes">Notes</option>
        <option value="list">List</option>
      </select>
    </form></main>`,
  )
  using p = page(390, stash(), {}, withHome)
  let home = p.$<HTMLSelectElement>('[name=home]')
  rebaseSave(home, 'notes', home.value)
  equal([p.binding.count, home.value], [0, 'notes'])
  p.type('title', 'New name')
  await p.binding.save()
  equal(p.sent[0].body, [['title', 'New name']])
  home.value = ''
  p.fire(home, 'change')
  rebaseSave(home, 'list', home.value)
  equal([p.binding.count, home.value], [1, ''])
  await p.binding.save()
  equal(p.sent[1].body, [['title', 'New name'], ['home', '']])
})

for (let width of [1280, 390]) {
  test(`marking a field leaves its label and control tree unchanged at ${width}px`, async () => {
    using p = page(width)
    let field = p.field('model').parentElement!
    let label = field.querySelector('.Form_Label')!
    let shape = () => [...field.querySelectorAll('*')]
    let before = shape()
    equal(label.textContent, 'Model')
    p.type('model', 'large')
    equal(field.hasAttribute('data-changed'), true)
    equal(shape(), before)
    equal(label.textContent, 'Model')
    p.binding.discard()
    equal(field.hasAttribute('data-changed'), false)
    equal(shape(), before)
    p.type('model', 'large')
    await p.binding.save()
    equal(field.hasAttribute('data-changed'), false)
    equal(shape(), before)
  })

  test(`one Save bar counts fields and writes every changed form at ${width}px`, async () => {
    using p = page(width)
    equal(p.$('.Save'), null)
    p.type('instructions', 'Keep my drafts')
    p.type('name', 'Our space')
    equal(p.binding.count, 2)
    equal(p.$('.Save_Count').textContent, '2 changes')
    equal(p.$('body').querySelectorAll('.Save').length, 1)
    equal(p.$('body').querySelectorAll('[data-changed]').length, 2)
    equal(p.$('.Save_Actions .Button-quiet').textContent, 'Discard')
    equal(p.$('.Save_Actions .Button-go').textContent, 'Save')
    await p.binding.save()
    equal(p.sent, [
      {
        form: 'operator',
        body: [
          ['token', 'csrf'],
          ['instructions', 'Keep my drafts'],
          ['model', 'small'],
          ['mode', 'ask'],
          ['enabled', 'yes'],
        ],
      },
      { form: 'space', body: [['name', 'Our space']] },
    ])
    equal(p.saved(), 1)
    equal(p.binding.count, 0)
    equal(p.$('.Save_Count').textContent, 'Saved')
    equal(p.$('.Save_Actions'), null)
    equal(p.$('body').querySelectorAll('[data-changed]').length, 0)
    equal(p.drafts.text('operator:instructions'), '')
  })
}

test('binding leaves the page as drawn, marking a field only while it changes', () => {
  using p = page()
  let main = parseHTML(markup).document.querySelector('main')!.outerHTML
  equal(p.$('main').outerHTML, main)
  let act = p.$<HTMLInputElement>('[value="act"]')
  p.$<HTMLInputElement>('[value="ask"]').checked = false
  act.checked = true
  p.fire(act, 'change')
  equal(p.$('.Save_Field-changed > .Form_Label').textContent, 'Mode')
  let enabled = p.$<HTMLInputElement>('[name="enabled"]')
  enabled.checked = false
  p.fire(enabled, 'change')
  equal(p.$('.Save_Field-changed > .Check_Label').textContent, 'Enabled')
  p.binding.discard()
  equal(p.$('main').outerHTML, main)
})

test('Discard restores text, radios and checkboxes without writing', () => {
  using p = page()
  p.type('instructions', 'Unsaved words')
  let ask = p.$<HTMLInputElement>('[value="ask"]')
  let act = p.$<HTMLInputElement>('[value="act"]')
  ask.checked = false
  act.checked = true
  p.fire(act, 'change')
  let enabled = p.$<HTMLInputElement>('[name="enabled"]')
  enabled.checked = false
  p.fire(enabled, 'change')
  equal(p.binding.count, 3)
  p.binding.discard()
  equal(p.field('instructions').value, 'Be brief')
  equal([ask.checked, act.checked, enabled.checked], [true, false, true])
  equal(p.binding.count, 0)
  equal(p.sent, [])
  equal(p.drafts.text('operator:instructions'), '')
})

test('reload restores unsaved fields and Discard restores their saved values', () => {
  let drafts = stash()
  {
    using p = page(1280, drafts)
    p.type('instructions', 'Do not lose this')
    p.type('name', 'Draft space')
  }
  using p = page(390, drafts)
  equal(p.field('instructions').value, 'Do not lose this')
  equal(p.field('name').value, 'Draft space')
  equal(p.binding.count, 2)
  p.binding.discard()
  equal(p.field('instructions').value, 'Be brief')
  equal(p.field('name').value, 'My space')
  equal(p.binding.count, 0)
})

test('a draft that only empties a required field never stands over its saved text', () => {
  let drafts = stash()
  let required = markup.replace(
    'id="name" name="name"',
    'id="name" name="name" required',
  )
  {
    using p = page(1280, drafts, {}, required)
    p.type('name', '')
    p.type('instructions', '')
  }
  using p = page(390, drafts, {}, required)
  equal([p.field('name').value, p.field('instructions').value], [
    'My space',
    '',
  ])
  equal(p.binding.count, 1)
})

test('a failed write keeps its draft and leaves successfully saved forms clean', async () => {
  let failed = new Error('Connection interrupted')
  using p = page(1280, stash(), {
    save: (form) =>
      form.dataset.save == 'space' ? Promise.reject(failed) : Promise.resolve(),
  })
  p.type('instructions', 'Saved words')
  p.type('name', 'Pending space')
  await p.binding.save()
  equal(p.binding.count, 1)
  equal(p.errors, [failed])
  equal(p.saved(), 0)
  equal(p.$('[role="alert"]').textContent, failed.message)
  equal(p.drafts.text('operator:instructions'), '')
  ok(p.drafts.text('space:name'))
  p.binding.discard()
  equal(p.field('instructions').value, 'Saved words')
  equal(p.field('name').value, 'My space')
})

test('a save shows at once, then what the save said, until it fades', async () => {
  let pending = Promise.withResolvers<unknown>()
  using p = page(390, stash(), { save: () => pending.promise, linger: 0 })
  p.type('name', 'Our space')
  let saving = p.binding.save()
  equal(p.$('.Save_Count').textContent, 'Saving…')
  equal(p.binding.count, 0)
  equal(p.$('body').querySelectorAll('[data-changed]').length, 0)
  ok(p.drafts.text('space:name'))
  pending.resolve('Invitation sent.')
  await saving
  equal(p.$('.Save-done .Save_Count').textContent, 'Invitation sent.')
  equal(p.drafts.text('space:name'), '')
  await new Promise((r) => setTimeout(r, 0))
  equal(p.$('.Save'), null)
})

test('a refused save puts its field back, saying why', async () => {
  let pending = Promise.withResolvers<unknown>()
  let drafts = stash()
  using p = page(1280, drafts, { save: () => pending.promise })
  p.type('name', 'Our space')
  let saving = p.binding.save()
  equal(p.binding.count, 0)
  let copy = drafts.text('space:name')
  ok(copy)
  pending.reject(new Error('Connection interrupted'))
  await saving
  equal(p.field('name').value, 'Our space')
  equal(p.binding.count, 1)
  equal(p.$('[role="alert"]').textContent, 'Connection interrupted')
  equal(drafts.text('space:name'), copy)
  equal(p.saved(), 0)
})

test('a credential dialog keeps its paste in the form until confirmation', async () => {
  let reply = Promise.withResolvers<string>()
  let sent = Promise.withResolvers<FormData>()
  using p = page(390, stash(), {
    save: (_form, body) => {
      sent.resolve(body)
      return reply.promise
    },
  })
  p.type('name', 'A separate page edit')
  p.$('main').insertAdjacentHTML(
    'beforeend',
    `
    <dialog open><form data-save="connection" data-save-reset>
      <input type="password" name="key" required>
      <div data-save-slot></div>
    </form></dialog>`,
  )
  await Promise.resolve()
  let form = p.$('dialog form')
  equal(
    form.querySelector('[data-save-slot] button[type=submit]')?.textContent,
    'Save',
  )
  // Autofill may leave a value without firing input.
  p.field('key').value = 'pasted key'
  p.fire(form, 'submit')
  equal(form.querySelector('.Save_Count')?.textContent, 'Saved · syncing…')
  equal(Object.fromEntries(await sent.promise), { key: 'pasted key' })
  equal(p.field('key').value, 'pasted key')
  equal(p.drafts.text('connection:key'), '')
  reply.resolve('Key saved.')
  await Promise.resolve()
  equal(form.querySelector('.Save_Count')?.textContent, 'Key saved.')
  equal(p.field('key').value, '')
  equal(p.drafts.text('connection:key'), '')
  equal(p.binding.count, 1)
})

test('saves made while one is out are written after it, in order', async () => {
  let pending = Promise.withResolvers<void>()
  let bodies: string[] = []
  using p = page(1280, stash(), {
    save: (_form, body) => {
      bodies.push(String(body.get('instructions')))
      return bodies.length == 1 ? pending.promise : Promise.resolve()
    },
  })
  p.type('instructions', 'First edit')
  let first = p.binding.save()
  p.type('instructions', 'Second edit')
  equal(p.binding.count, 1)
  let second = p.binding.save()
  equal(p.binding.count, 0)
  pending.resolve()
  await first
  equal(p.field('instructions').value, 'Second edit')
  equal(p.saved(), 0)
  ok(p.drafts.text('operator:instructions'))
  await second
  equal(bodies, ['First edit', 'Second edit'])
  equal(p.binding.count, 0)
  equal(p.saved(), 1)
  equal(p.drafts.text('operator:instructions'), '')
})

test('Save awaits the draft clear receipt before announcing completion', async () => {
  let drafts = stash()
  let entered = Promise.withResolvers<void>()
  let accepted = Promise.withResolvers<boolean>()
  let order: string[] = []
  using p = page(1280, drafts, {
    drafts: {
      ...drafts,
      spend: (place) => {
        order.push('spend')
        drafts.type(place, '')
        entered.resolve()
        return accepted.promise
      },
    },
    save: () => {
      order.push('write')
      return Promise.resolve()
    },
    saved: () => void order.push('saved'),
  })
  p.type('instructions', 'Accepted settings')
  let saving = p.binding.save()
  await entered.promise
  equal(order, ['write', 'spend'])
  equal(p.$('.Save_Count').textContent, 'Saved')
  equal(drafts.text('operator:instructions'), '')
  accepted.resolve(true)
  await saving
  equal(order, ['write', 'spend', 'saved'])
})

test('a refused draft clear preserves its recovery copy and reports failure', async () => {
  let drafts = stash()
  using p = page(1280, drafts, {
    drafts: { ...drafts, spend: () => Promise.resolve(false) },
  })
  p.type('instructions', 'Keep the recovery copy')
  let copy = drafts.text('operator:instructions')
  await p.binding.save()
  equal(p.sent.length, 1)
  equal(drafts.text('operator:instructions'), copy)
  equal(p.saved(), 0)
  equal(p.errors.length, 1)
  ok(p.$('.Save [role="alert"]').textContent?.includes('recovery copy'))
})

test('typing while a draft clear awaits its receipt stays pending', async () => {
  let drafts = stash()
  let entered = Promise.withResolvers<void>()
  let accepted = Promise.withResolvers<boolean>()
  using p = page(390, drafts, {
    drafts: {
      ...drafts,
      spend: (place) => {
        drafts.type(place, '')
        entered.resolve()
        return accepted.promise
      },
    },
  })
  p.type('instructions', 'First edit')
  let saving = p.binding.save()
  await entered.promise
  p.type('instructions', 'Newer edit')
  accepted.resolve(true)
  await saving
  equal(
    p.sent[0].body.find(([name]) => name == 'instructions')?.[1],
    'First edit',
  )
  equal(p.field('instructions').value, 'Newer edit')
  equal(p.binding.count, 1)
  equal(p.$('.Save_Count').textContent, '1 change')
  equal(p.saved(), 0)
  ok(drafts.text('operator:instructions'))
})

test('a form arriving after the page binds shows Save and Enter saves its name', async () => {
  using p = page(390, stash(), {}, '<html><body><main></main></body></html>')
  let main = p.$('main')
  main.insertAdjacentHTML(
    'beforeend',
    '<form data-save="name"><div class="Form_Field"><input name="name" value="Elihu"></div></form>',
  )
  await Promise.resolve()
  p.type('name', 'Birch')
  equal(p.binding.count, 1)
  equal(p.$('.Save_Actions .Button-go').textContent, 'Save')
  let form = p.$('form')
  let event = new form.ownerDocument.defaultView!.Event('submit', {
    bubbles: true,
    cancelable: true,
  })
  equal(form.dispatchEvent(event), false)
  await p.binding.save()
  equal(p.sent, [{ form: 'name', body: [['name', 'Birch']] }])
})

test('a field drawn into a form already bound shows Save when it changes', async () => {
  using p = page(
    390,
    stash(),
    {},
    '<html><body><main><form data-save="texts"><p>Texts go to Ana</p></form></main></body></html>',
  )
  p.$('form').innerHTML =
    '<div class="Form_Field"><input name="number" value=""></div>'
  await Promise.resolve()
  p.type('number', '269-555-0142')
  equal(p.binding.count, 1)
  await p.binding.save()
  equal(p.sent, [{ form: 'texts', body: [['number', '269-555-0142']] }])
})
