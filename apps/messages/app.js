// The page: reads the store, draws the screen the address names, and turns
// what the person does into writes.
import './kit.js'
import { button } from './controls.js'
import { html } from './html.js'
import { mountDialog } from './modal.js'
import { foldMenus } from '@yaks/ui/menus-browser'
import { apply, drafts, me, morph, router, subscribe } from './api/client.js'
import {
  actionError,
  clearError,
  pageError,
  toast,
} from './api/_client-error.js'
import { count } from './review.js'
import { frame, screen } from './views.js'
import {
  broadcastBundles,
  conversations,
  doneBundles,
  FILTERS,
  gather,
  helpBundles,
  instant,
  joinBundles,
  NUMBERS,
  recipientChoice,
  replyBundles,
  resendBundles,
  saveGroup,
  signed,
  size,
  unschedule,
  unsend,
} from './model.js'
import { theme } from './theme.js'

let answers = Object.fromEntries(Object.keys(FILTERS).map((k) => [k, []]))
let m = gather([])
let who = { writes: false }
let ui = { words: null, group: null, confirm: null, body: '' }
let bound = []
let base = new URL(document.baseURI)
let main = document.getElementById('main')
let closeDialog = () => {
  if (ui.sending || ui.deleting) return
  let review = !!ui.confirm
  ui.confirm = null
  ui.drop = null
  draw()
  if (review) {
    requestAnimationFrame(() => {
      if (!dialog.open && path() == 'send') {
        document.getElementById('broadcast-text')?.focus()
      }
    })
  }
}
let { dialog, title: dialogTitle, body: dialogBody } = mountDialog(
  document.getElementById('dialogs'),
  closeDialog,
)
dialog.addEventListener('cancel', (event) => {
  event.preventDefault()
  closeDialog()
})
foldMenus(document)
main.addEventListener('error', (event) => {
  if (event.target.matches?.('.profile-photo')) event.target.hidden = true
}, true)
let pageStatus = document.getElementById('page-status')
let announce = (words) => toast(document.getElementById('page-feedback'), words)
let report = (error) => {
  if (!error?.status || error.status >= 500) globalThis.reportError?.(error)
}

let spending = 0
let desk = drafts({
  report: (error) => {
    report(error)
    if (!spending) {
      pageError(
        pageStatus,
        'Drafts could not sync. Check the connection and try again.',
      )
    }
  },
})
let spend = async (place, bundles) => {
  spending++
  try {
    let ok = await desk.spend(place, bundles)
    if (ok) pageError(pageStatus, '')
    return ok
  } finally {
    spending--
  }
}

let failedAction
let act = (fn, fallback) => async (control, ...args) => {
  if (failedAction) clearError(failedAction)
  let from = path()
  let error
  try {
    error = await fn(...args)
  } catch (cause) {
    report(cause)
    error = fallback
  }
  if (error && path() == from && control?.isConnected) {
    failedAction = control
    actionError(control, error)
  }
}

let routes = router()
let current = ''
let path = () => current
let go = (to) => routes.go(to)

// The draft a field keeps, so nothing typed is lost to a reload or a phone
// put down halfway through.
let places = {
  'broadcast-text': () => 'broadcast',
  'broadcast-numbers': () => 'broadcast:numbers',
  'broadcast-at': () => 'broadcast:at',
  'reply-text': () => `reply:${path().split('/')[1]}`,
  'saved-group-name': () => `saved-group:${path().split('/')[1]}`,
}

let draw = (moved = false) => {
  let focus = document.activeElement?.id,
    sel = [
      document.activeElement?.selectionStart,
      document.activeElement?.selectionEnd,
    ]
  for (let off of bound) off()
  bound = []
  let waiting = conversations(m).reduce((n, c) => n + (c.waiting ? 1 : 0), 0)
  let { tab, body, review } = screen(m, path(), who, {
    ...ui,
    body: ui.confirm ? ui.body : desk.text('broadcast'),
    now: new Date(),
  })
  morph(document.getElementById('top'), String(frame(m, tab, waiting)))
  morph(main, String(body))
  let groupToDelete = who.writes && ui.drop && m.groups.get(ui.drop)
  if (review || groupToDelete) {
    dialogTitle.textContent = review ? 'Review message' : 'Delete list'
    morph(
      dialogBody,
      String(
        review || html`
          <div class="confirm delete-review">
            <p>Delete the ${groupToDelete
              .name} list? Church Directory profiles and sent messages will stay.</p>
            <div class="actions">
              ${button({
                type: 'button',
                'data-act': 'cancel',
                disabled: !!ui.deleting,
              }, 'Cancel')}
              ${button({
                type: 'button',
                mod: ['go', 'danger'],
                'data-act': 'delete-list',
                'data-id': groupToDelete.eid,
                disabled: !!ui.deleting,
              }, ui.deleting ? 'Deleting…' : 'Delete list')}
            </div>
          </div>
        `,
      ),
    )
    if (!dialog.open) dialog.showModal()
  } else if (dialog.open) {
    dialog.close()
  }
  document.title = `${tab[0].toUpperCase()}${tab.slice(1)} · ${
    m.church?.name || 'Messages'
  }`
  for (let [id, place] of Object.entries(places)) {
    let field = document.getElementById(id)
    if (field && who.person) bound.push(desk.bind(field, place()))
  }
  let field = focus && document.getElementById(focus)
  if (field && !moved) {
    field.focus()
    if (sel[0] != null) field.setSelectionRange?.(...sel)
  }
  document.body.classList.remove('loading')
}

let rows = () => Object.values(answers).flat()
let helping = false
let refresh = () => {
  m = gather(rows())
  theme(m.church)
  draw()
  // The office number the platform gives in its answer to HELP follows the
  // directory's.
  let help = who.writes && !helping ? helpBundles(m) : []
  if (help.length) {
    helping = true
    apply(help).catch((error) => {
      report(error)
      pageError(
        pageStatus,
        'The church’s help message could not update. Try refreshing the page.',
      )
    }).finally(() => (helping = false))
  }
}

let send = act(async () => {
  if (
    !ui.confirm || ui.sending ||
    size(signed(m.church?.name, ui.body)).kind == 'long'
  ) return
  let eid = crypto.randomUUID()
  let bundles = broadcastBundles(
    m,
    ui.confirm,
    ui.body,
    eid,
    ui.numbers,
    ui.at,
  )
  if (!bundles.length) return draw()
  ui.sending = true
  draw()
  try {
    if (!await spend('broadcast', bundles)) {
      return 'The message is kept. Try sending again in a moment.'
    }
    ui = { ...ui, confirm: null, body: '', at: '' }
    desk.type('broadcast:at', '')
    go(`sent/${eid}`)
  } finally {
    ui.sending = false
    draw()
  }
}, 'We couldn’t confirm the send. Check Sent before trying again.')

let reply = act(
  async (number, body) => {
    let c = conversations(m).find((c) => c.number == number)
    if (!c || !body.trim()) return
    if (!await spend(`reply:${number}`, replyBundles(m, c, body))) {
      return 'The reply is kept. Try sending again in a moment.'
    }
    announce('Reply saved. Check the conversation for delivery.')
  },
  'We couldn’t confirm the reply. Check this conversation before trying again.',
)

let acts = {
  done: act(async (number) => {
    let c = conversations(m).find((c) => c.number == number)
    if (c) await apply(doneBundles(c))
  }, 'The conversation could not be marked answered. Try again.'),
  again: act(async (eid) => {
    let bundles = resendBundles(m, eid)
    if (!bundles.length) return
    await apply(bundles)
    announce('Saved for another attempt. Check Sent for delivery.')
  }, 'We couldn’t confirm the resend. Check Sent before trying again.'),
  unsend: act(
    async (eid) => {
      let patch = unsend(m.texts.find((t) => t.eid == eid))
      if (!patch) return 'This text is no longer waiting to send.'
      // A carrier handoff can win the race. Only show a draft after acceptance.
      await apply(patch, { server: true })
      announce('Text unsent and kept as a draft.')
    },
    'We couldn’t confirm Unsend. Check this text’s delivery status before sending another.',
  ),
  unschedule: act(
    async (eid) => {
      let patches = unschedule(m, eid)
      if (!patches.length) return 'This message is no longer waiting to send.'
      let b = m.broadcasts.get(eid)
      await apply(patches, { server: true })
      await desk.ready
      // The words go back to be edited, unless another message is being written.
      if (desk.text('broadcast')) {
        return announce('Send canceled. The message is kept here.')
      }
      desk.type('broadcast', b.body)
      if (b.group) ui.group = b.group
      else if (b.numbers) {
        ui.group = NUMBERS
        desk.type('broadcast:numbers', b.numbers.join('\n'))
      }
      go('send')
      announce('Send canceled. The message is back on Send.')
    },
    'We couldn’t confirm the cancellation. Check Sent for each text’s status.',
  ),
  use: act(async (eid) => {
    let text = m.texts.find((t) => t.eid == eid)
    if (text?.state != 'withdrawn' || !text.number) return
    await desk.ready
    let reply = path() == `inbox/${text.number}`
    if (reply && m.stopped.has(text.number)) {
      return 'This person has opted out. Your draft is still saved here.'
    }
    let place = reply ? `reply:${text.number}` : 'broadcast'
    if (
      desk.text(place) || !reply && desk.text('broadcast:numbers') &&
        desk.text('broadcast:numbers') != text.number
    ) {
      return reply
        ? 'You have another reply open. Finish it first. This text is still saved here.'
        : 'Clear the message and phone numbers on Send first. This text is still saved here.'
    }
    desk.type(place, text.body)
    if (!reply) {
      ui.group = NUMBERS
      desk.type('broadcast:numbers', text.number)
      go('send')
    }
    document.getElementById(reply ? 'reply-text' : 'broadcast-text')?.focus()
  }, 'This text is still saved here. Try opening the draft again.'),
  pick: (el) => {
    ui.group = el.value
  },
  send,
  cancel: closeDialog,
  join: act(async (eid) => {
    let group = path().split('/')[1]
    await apply(joinBundles(m, group, [eid]))
  }, 'The person could not be added to the list. Try again.'),
  leave: act(async (eid) => {
    let g = m.groups.get(path().split('/')[1])
    let ms = g?.members.find((x) => x.person.eid == eid)
    if (ms) await apply({ entity: { eid: ms.eid }, tombstone: {} })
  }, 'The person could not be removed from the list. Try again.'),
  'remove-number': act(async (number) => {
    let g = m.groups.get(path().split('/')[1])
    if (!g?.numbers?.includes(number)) return
    await apply({
      entity: { eid: g.eid },
      group: {
        numbers: g.numbers.filter((entry) => entry != number),
      },
    })
  }, 'The phone number could not be removed from the list. Try again.'),
  drop: (_, eid) => {
    if (!who.writes || !m.groups.has(eid)) return
    ui.drop = eid
    draw()
  },
  'delete-list': act(async (eid) => {
    if (!who.writes || ui.drop != eid || ui.deleting || !m.groups.has(eid)) {
      return
    }
    ui.deleting = true
    draw()
    try {
      await apply({ entity: { eid }, tombstone: {} })
      go('lists')
    } finally {
      ui.deleting = false
      draw()
    }
  }, 'The list could not be deleted. Try again.'),
}

let numbersStatus = (field, words = '') => {
  ui.numbersStatus = words
  field.setAttribute('aria-invalid', String(!!words))
  document.getElementById('numbers-status').textContent = words
}

let timeStatus = (field, words = '') => {
  ui.atStatus = words
  field.setAttribute('aria-invalid', String(!!words))
  document.getElementById('at-status').textContent = words
}

let forms = {
  broadcast: (_, form) => {
    let { body, numbers, at: later } = form.elements
    let at = instant(later.value)
    let choice = recipientChoice(m, ui.group)
    if (ui.confirm || !body.value.trim()) return
    if (choice == NUMBERS && !numbers.value.trim()) {
      numbersStatus(numbers, 'Paste or type at least one phone number.')
      return numbers.focus()
    }
    if (at && Date.parse(at) <= Date.now()) {
      timeStatus(later, 'Choose a time that hasn’t passed, or clear it.')
      return later.focus()
    }
    ui = {
      ...ui,
      at,
      atStatus: '',
      body: body.value,
      confirm: choice,
      numbersStatus: '',
      numbers: numbers?.value,
    }
    askSent()
    draw()
  },
  reply: (control, form) => reply(control, form.dataset.id, form.body.value),
  group: act(async (form) => {
    let name = form.elements.list.value.trim()
    if (!name) return
    let saved = await apply({
      entity: { eid: '$list' },
      group: {},
      doc: { title: name },
    })
    go(`lists/${saved.aliases.$list}`)
  }, 'The list could not be created. Try again.'),
  'save-group': act(async (form) => {
    let title = form.elements.list.value.trim()
    if (!title) return
    let broadcast = form.dataset.id
    let bundle = saveGroup(m, broadcast, title)
    if (!bundle) return
    let eid = crypto.randomUUID()
    bundle.entity.eid = eid
    if (await spend(`saved-group:${broadcast}`, [bundle])) {
      go(`lists/${eid}`)
    } else return 'The group name is kept. Try saving again.'
  }, 'The group could not be saved. Try again.'),
}

document.addEventListener('click', (e) => {
  let a = e.target.closest('a[href]')
  if (
    a && !a.target && !a.hasAttribute('download') && !e.defaultPrevented &&
    !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey &&
    a.origin == location.origin &&
    a.pathname.startsWith(base.pathname)
  ) {
    e.preventDefault()
    return go(a.getAttribute('href'))
  }
  let b = e.target.closest('[data-act]')
  if (b && (b.tagName != 'INPUT' || b.dataset.act == 'pick')) {
    acts[b.dataset.act]?.(b, b.dataset.id)
  }
})
document.addEventListener('change', (e) => {
  let b = e.target.closest('input[data-act=pick]')
  if (b) acts.pick(b)
})
document.addEventListener('input', (e) => {
  if (e.target.id == 'broadcast-numbers') {
    ui.group = NUMBERS
    if (ui.numbersStatus && e.target.value.trim()) {
      numbersStatus(e.target)
    }
  }
  if (e.target.id == 'broadcast-at' && ui.atStatus) timeStatus(e.target)
  if (e.target.id == 'broadcast-text') {
    document.getElementById('broadcast-count').textContent = count(
      m,
      e.target.value,
    )
  }
  if (e.target.dataset.act == 'find') {
    ui.words = e.target.value
    draw()
  }
})
document.addEventListener('submit', (e) => {
  let form = e.target.closest('[data-form]')
  if (!form) return
  e.preventDefault()
  forms[form.dataset.form]?.(
    e.submitter ?? form.querySelector('[type=submit]'),
    form,
  )
})
routes.start(({ path }) => {
  current = decodeURI(path).replace(/\/$/, '')
  if (failedAction) clearError(failedAction)
  failedAction = null
  ui = {
    ...ui,
    words: null,
    confirm: null,
    drop: null,
    numbersStatus: '',
  }
  if (current == 'send') askSent()
  draw(true)
})

// Every text the church's line sent in the last day, the Operator's included,
// asked when someone comes to send. The carrier can take ten seconds, so the
// page never waits for it, and an answer a minute old still stands.
let askedSent = 0
let askSent = () => {
  if (
    !who.writes || ui.sentStatus == 'checking' ||
    Date.now() - askedSent < 60_000
  ) return
  askedSent = Date.now()
  ui = { ...ui, sentStatus: 'checking' }
  fetch(new URL('api/line?sent', base))
    .then((r) => {
      if (r.ok) return r.json()
      throw Object.assign(
        new Error(`Counting the line's texts failed (${r.status})`),
        { status: r.status },
      )
    })
    .then(({ sent }) => {
      ui = { ...ui, sent, sentStatus: '' }
    })
    .catch((error) => {
      // A 503 is the carrier not answering, which the review says.
      if (error.status != 503) report(error)
      askedSent = 0
      ui = { ...ui, sentStatus: 'unavailable' }
    })
    .finally(() => draw())
}

// The church's number, and whether it is registered for group texts yet.
fetch(new URL('api/line', base))
  .then((r) => {
    if (!r.ok) throw new Error(`Reading the texting line failed (${r.status})`)
    return r.json()
  })
  .then((line) => {
    ui = { ...ui, line }
    draw()
  })
  .catch((error) => {
    report(error)
    ui.lineUnavailable = true
    draw()
  })

for (let [k, filter] of Object.entries(FILTERS)) {
  subscribe(filter, (got) => {
    answers[k] = got
    refresh()
  })
}
me().then((got) => {
  who = got
  if (current == 'send') askSent()
  refresh()
})
