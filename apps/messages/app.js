// The page: reads the store, draws the screen the address names, and turns
// what the person does into writes.
import './kit.js'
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
  joinBundles,
  NUMBERS,
  recipientChoice,
  replyBundles,
  resendBundles,
  saveGroup,
  signed,
  size,
} from './model.js'
import { theme } from './theme.js'

let answers = Object.fromEntries(Object.keys(FILTERS).map((k) => [k, []]))
let m = gather([])
let who = { writes: false }
let ui = { words: null, group: null, confirm: null, body: '' }
let bound = []
let base = new URL(document.baseURI)
let main = document.getElementById('main')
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
  let { tab, body } = screen(m, path(), who, {
    ...ui,
    body: ui.confirm ? ui.body : desk.text('broadcast'),
    now: new Date(),
  })
  let { top, bottom } = frame(m, tab, waiting)
  morph(document.getElementById('top'), top)
  morph(document.getElementById('bottom'), bottom)
  morph(main, String(body))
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
  let bundles = broadcastBundles(m, ui.confirm, ui.body, eid, ui.numbers)
  if (!bundles.length) return draw()
  ui.sending = true
  draw()
  try {
    if (!await spend('broadcast', bundles)) {
      return 'The message is kept. Try sending again in a moment.'
    }
    ui = { ...ui, confirm: null, body: '' }
    announce('Sending now.')
    go(`sent/${eid}`)
  } finally {
    ui.sending = false
    draw()
  }
}, 'The message could not be sent. Try again.')

let reply = act(async (number, body) => {
  let c = conversations(m).find((c) => c.number == number)
  if (!c || !body.trim()) return
  ui.replyStatus = ''
  draw()
  let from = path()
  if (!await spend(`reply:${number}`, replyBundles(m, c, body))) {
    return 'The reply is kept. Try sending again in a moment.'
  }
  if (path() != from) return announce('Reply sent.')
  ui.replyStatus = 'Reply sent.'
  draw()
}, 'The reply could not be sent. Try again.')

let acts = {
  done: act(async (number) => {
    let c = conversations(m).find((c) => c.number == number)
    if (c) await apply(doneBundles(c))
  }, 'The conversation could not be marked answered. Try again.'),
  again: act(async (eid) => {
    let bundles = resendBundles(m, eid)
    if (!bundles.length) return
    await apply(bundles)
    if (path() != `sent/${eid}`) return announce('Sending again.')
    ui.resendStatus = 'Sending again.'
    draw()
  }, 'The message could not be sent again. Try again.'),
  pick: (el) => {
    ui.group = el.value
  },
  send,
  cancel: () => {
    ui.confirm = null
    draw()
    document.getElementById('broadcast-text')?.focus()
  },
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
  drop: act(async (eid) => {
    let g = m.groups.get(eid)
    if (
      !g ||
      !confirm(
        `Delete the ${g.name} list? Nobody is taken out of the directory, and messages already sent stay.`,
      )
    ) return
    await apply({ entity: { eid }, tombstone: {} })
    go('lists')
  }, 'The list could not be deleted. Try again.'),
}

let numbersStatus = (field, words = '') => {
  ui.numbersStatus = words
  field.setAttribute('aria-invalid', String(!!words))
  document.getElementById('numbers-status').textContent = words
}

let forms = {
  broadcast: (_, form) => {
    let { body, numbers } = form.elements
    let choice = recipientChoice(m, ui.group)
    if (ui.confirm || !body.value.trim()) return
    if (choice == NUMBERS && !numbers.value.trim()) {
      numbersStatus(numbers, 'Paste or type at least one phone number.')
      return numbers.focus()
    }
    ui = {
      ...ui,
      body: body.value,
      confirm: choice,
      numbersStatus: '',
      numbers: numbers?.value,
    }
    draw()
    document.getElementById('broadcast-review')?.focus()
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
    replyStatus: '',
    resendStatus: '',
    numbersStatus: '',
  }
  draw(true)
})

// The church's number, and whether it is registered for group texts yet.
fetch(new URL('api/line', base))
  .then((r) => (r.ok ? r.json() : null))
  .then((line) => {
    ui = { ...ui, line }
    draw()
  })
  .catch((error) => globalThis.reportError?.(error))

for (let [k, filter] of Object.entries(FILTERS)) {
  subscribe(filter, (got) => {
    answers[k] = got
    refresh()
  })
}
me().then((got) => {
  who = got
  refresh()
})
