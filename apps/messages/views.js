// The screens, as HTML from the model. A button names what it does with
// `data-act` and the thing it does it to with `data-id`; app.js answers them.
import { html, icon } from './html.js'
import { button, field, form } from './controls.js'
import { confirm, count, numberRow } from './review.js'
import {
  conversations,
  findPeople,
  initials,
  numberReview,
  NUMBERS,
  plural,
  receipt,
  recipientChoice,
  recipientCount,
  recipients,
  retryRecipients,
  shown,
  when,
} from './model.js'

let TABS = [
  ['inbox', 'Inbox'],
  ['send', 'Send'],
  ['lists', 'Lists'],
]

/** The header and tab bar around a screen. */
export let frame = (m, tab, waiting) => {
  let tabs = TABS.map(([k, label]) =>
    html`
      <a href="${k}" class="Tabs_Tab MessageTab${tab == k
        ? ' Tabs_Tab-on'
        : ''}"
        ${tab == k ? html`aria-current="page"` : ''}>${icon(
          k,
        )}<span class="MessageTab_Label">${label}${k == 'inbox' && waiting
          ? html`<b class="Tabs_Badge">${waiting}</b>`
          : ''}</span></a>
    `
  )
  return {
    top: html`
      <a class="brand"
        href="inbox"><b class="brand_Name">${m.church?.name ||
          'Church'}</b><small class="brand_Label">Messages</small></a><nav
        class="Tabs MessageTabs" aria-label="Sections">${tabs}</nav>
    `,
    bottom: html`${tabs}`,
  }
}

let avatar = (name) =>
  html`<span class="avatar" aria-hidden="true">${initials(name)}</span>`
let back = (href, label) =>
  html`<a class="back" href="${href}">${icon('back')}${label}</a>`
let readOnly = html`
  <p
    class="note">You can read these messages. Only the church office can send them.</p>
`

// ---------- inbox ----------

export let inbox = (m, ui) => {
  let all = conversations(m)
  let open = all.filter((c) => c.waiting), done = all.filter((c) => !c.waiting)
  let row = (c) =>
    html`<a class="row ${c.waiting ? 'new' : ''}" href="inbox/${c.number}">
      ${avatar(c.name)}
      <span class="grow"><b class="row_Title">${c.name}</b><span class="snip">${
      c.last.out ? 'You: ' : ''
    }${c.last.body}</span>${
      c.last.out && c.last.state != 'delivered'
        ? html`<span class="small">${state(c.last)}</span>`
        : ''
    }</span>
      <span class="when">${when(c.last.at, ui.now)}</span>
    </a>`
  return html`<h1>Inbox</h1>
    ${
    open.length ? html`<div class="rows">${open.map(row)}</div>` : html`
      <p
        class="empty">Nothing is waiting. When someone texts the church, their message shows up here.</p>
    `
  }
    ${
    done.length
      ? html`
        <h2>Answered</h2>
        <div class="rows">${done.slice(0, 50).map(row)}</div>
      `
      : ''
  }`
}

// The line (voip.ms) reports a text accepted, not that a phone received it,
// so a sent text is "Sent", never "Delivered".
let state = (t) => {
  if (t.state == 'delivered') return 'Sent'
  if (t.state == 'bounced') {
    return html`<span class="bad">Not sent. ${t.reason}</span>`
  }
  return t.delivery.state == 'failed'
    ? html`<span class="bad">${t.delivery.message}</span>`
    : t.delivery.message
}

let action = (t, who) => {
  if (!who.writes) return ''
  if (t.delivery?.canWithdraw) {
    return html`
      ${button(
        { type: 'button', 'data-act': 'unsend', 'data-id': t.eid },
        'Unsend',
      )}
    `
  }
  if (t.state == 'withdrawn' && t.number) {
    return html`
      ${button(
        { type: 'button', 'data-act': 'use', 'data-id': t.eid },
        'Use draft',
      )}
    `
  }
  return ''
}

export let thread = (m, number, who, ui) => {
  let c = conversations(m).find((c) => c.number == number)
  if (!c) {
    return html`${back('inbox', 'Inbox')}<p class="empty">No messages with ${
      shown(number)
    }.</p>`
  }
  let lists = c.person
    ? [...m.groups.values()].filter((g) =>
      g.members.some((x) => x.person.eid == c.person.eid)
    )
      .map((g) => g.name)
    : []
  let bubbles = c.texts.map((t) => {
    let b = t.broadcast && m.broadcasts.get(t.broadcast)
    let list = b && m.groups.get(b.group)?.name
    return html`
      <div class="Card_Frame bubble ${t.out ? 'out' : 'in'}">
        <p class="bubble_Body">${t.body}</p>
        <small class="bubble_Meta">${when(t.at, ui.now)}${t.out
          ? html`
            · ${list
              ? `To the ${list} list`
              : t.by || 'Automatic answer'} · ${state(t)}
          `
          : ''}</small>
        ${action(t, who)}
      </div>
    `
  })
  let answer = c.stopped
    ? html`
      <p
        class="note">${c.name} texted STOP ${when(
          c.stopped,
          ui.now,
        )}, so the church can't text them. If they text START, they can get texts again.</p>
    `
    : who.writes
    ? html`
      ${form(
        { class: 'reply', 'data-form': 'reply', 'data-id': c.number },
        html`
          <label for="reply-text" class="sr">Reply to ${c.name}</label>
          ${field({
            id: 'reply-text',
            name: 'body',
            lines: 3,
            rows: 3,
            placeholder: 'Write a reply…',
            required: true,
          })}
          <div class="actions">
                  ${button(
                    { mod: 'go', type: 'submit' },
                    icon('send'),
                    'Send reply',
                  )}
                  ${c.waiting
                    ? html`
                      ${button(
                        {
                          type: 'button',
                          'data-act': 'done',
                          'data-id': c.number,
                        },
                        icon('check'),
                        'Mark as answered',
                      )}
                    `
                    : ''}
                </div>
        `,
      )}
    `
    : readOnly
  return html`
    ${back('inbox', 'Inbox')}
        <header
      class="who">${avatar(c.name)}<div><h1 class="who_Title">${c
        .name}</h1><p class="muted">${shown(c.number)}${lists.length
        ? ` · ${lists.join(', ')}`
        : ''}${c.person ? '' : ' · not in the directory'}</p></div></header>
        <div class="bubbles">${bubbles}</div>
        ${answer}
  `
}

// ---------- send ----------

export let send = (m, who, ui) => {
  let groups = [...m.groups.values()]
  let pick = recipientChoice(m, ui.group)
  let past = [...m.broadcasts.values()].sort((a, b) => b.at.localeCompare(a.at))
  let compose = !who.writes ? readOnly : form(
    { class: 'compose', 'data-form': 'broadcast' },
    html`
      <fieldset class="recipient-choices" ${ui.confirm
        ? 'disabled'
        : ''}><legend>Send to</legend>
        ${groups.map((g) => {
          let n = recipientCount(m, g.eid)
          return html`
            <label
              class="choice"><input class="choice_Input" type="radio" name="group" id="recipient-${g
                .eid}" value="${g
                .eid}" ${g.eid == pick
                ? 'checked'
                : ''} data-act="pick"><span class="choice_Text"><b>${g
                .name}</b><small class="choice_Count">${plural(
                  n,
                  g.numbers ? 'number' : 'person',
                  g.numbers ? 'numbers' : 'people',
                )}</small></span></label>
          `
        })}
        <label class="choice"><input class="choice_Input choice_Numbers" type="radio" name="group" id="recipient-numbers"
          value="${NUMBERS}" ${pick == NUMBERS
            ? 'checked'
            : ''} data-act="pick">
          <span class="choice_Text"><b>Phone numbers</b></span></label>
          <div class="number-field">
            <label for="broadcast-numbers"
              class="label">Paste or type phone numbers</label>
            ${field({
              id: 'broadcast-numbers',
              name: 'numbers',
              lines: 3,
              rows: 3,
              placeholder: '(269) 555-0142, 269-555-0143',
              'aria-describedby': 'numbers-hint numbers-status',
              'aria-invalid': String(!!ui.numbersStatus),
            })}
            <p class="hint"
              id="numbers-hint">Separate numbers with a new line, comma or space.</p>
            <p class="Notice Notice-negative" id="numbers-status" role="status">${ui
              .numbersStatus}</p>
          </div>
      </fieldset>
      <label for="broadcast-text" class="label">Message</label>
      ${field({
        id: 'broadcast-text',
        name: 'body',
        lines: 6,
        rows: 6,
        placeholder: 'Write the message…',
        'aria-describedby': 'broadcast-count',
        required: true,
        readonly: !!ui.confirm,
      })}
      <p class="hint" id="broadcast-count">${count(m, ui.body)}</p>
      ${ui.confirm ? confirm(m, ui.confirm, ui.body, ui) : button(
        { mod: 'go', class: 'send-action', type: 'submit' },
        icon('send'),
        'Review and send',
      )}
    `,
  )
  return html`<h1>Send a message</h1>
    ${compose}
    <h2>Sent</h2>
    ${
    past.length
      ? html`<div class="rows">${past.map((b) => sentRow(m, b, ui))}</div>`
      : html`
        <p
          class="empty">Messages the church sends are listed here, with who got them.</p>
      `
  }`
}

let summary = (r) =>
  [
    r.delivered.length && `${r.delivered.length} sent`,
    r.bounced.length && `${r.bounced.length} not sent`,
    r.sending.length && `${r.sending.length} sending`,
    r.stopped.length && `${r.stopped.length} stopped`,
    r.unconfirmed.length && `${r.unconfirmed.length} unconfirmed`,
    r.withdrawn.length && plural(r.withdrawn.length, 'draft'),
    r.skipped.length && `${r.skipped.length} skipped`,
  ].filter(Boolean).join(' · ') || 'Nobody'

let destination = (m, b) =>
  m.groups.get(b.group)?.name ||
  (b.numbers ? 'Phone numbers' : 'A list')

let sentRow = (m, b, ui) =>
  html`
    <a class="row"
      href="sent/${b
        .eid}"><span class="grow"><b class="row_Title">${destination(
          m,
          b,
        )} · ${when(b.at, ui.now)}</b><span class="snip">${b
        .body}</span><span class="muted small">${summary(
          receipt(m, b.eid),
        )}</span></span>${icon('next')}</a>
  `

export let sent = (m, eid, who, ui) => {
  let b = m.broadcasts.get(eid)
  if (!b) {
    return html`${
      back('send', 'Send')
    }<p class="empty">That message is not here.</p>`
  }
  let r = receipt(m, eid)
  let retry = who.writes ? retryRecipients(m, eid).length : 0
  let person = (x) =>
    html`
      <li
        class="people_Person"><span class="grow">${x.person
          ? html`<a href="inbox/${x.text.number}">${x.person.name}</a>`
          : shown(x.text.number)}${b.numbers && x.person
          ? html`<span class="muted small">${shown(x.text.number)}</span>`
          : ''}${x.text.state == 'delivered'
          ? ''
          : html`<span class="muted small">${
            state(x.text)
          }</span>`}</span>${action(x.text, who)}</li>
    `
  let title = m.groups.has(b.group)
    ? `To the ${destination(m, b)} list`
    : b.numbers
    ? 'To phone numbers'
    : 'To a list'
  return html`
    ${back('send', 'Send')}
        <h1>${title}</h1>
        <p class="muted">${when(b.at, ui.now)}${b.by ? ` · by ${b.by}` : ''}</p>
        <blockquote>${b.body}</blockquote>
        <p class="tally" role="status">${summary(r)}</p>
        ${r.bounced.length
          ? html`
            <h2>Not sent</h2>
            ${retry
              ? html`<p class="muted">You can resend to recipients who still have consent.</p>`
              : ''}
            <ul class="people">${r.bounced.map(person)}</ul>
            ${retry
              ? html`<p>${
                button(
                  { type: 'button', 'data-act': 'again', 'data-id': eid },
                  icon('send'),
                  `Send again to ${
                    b.numbers
                      ? plural(retry, 'number')
                      : plural(retry, 'person', 'people')
                  }`,
                )
              }</p>`
              : ''}
          `
          : ''}
        ${Object.entries({
          stopped: 'Retries stopped',
          unconfirmed: 'Unconfirmed',
          sending: 'Sending',
          withdrawn: 'Drafts',
          delivered: 'Sent',
        }).map(([key, heading]) =>
          r[key].length
            ? html`
              <h2>${heading}</h2>
              <ul class="people">${r[key].map(person)}</ul>
            `
            : ''
        )}
        ${r.skipped.length
          ? html`
            <h2>Skipped</h2>
            <ul class="people">${r.skipped.map((entry) =>
              numberRow({ ...entry, person: m.byNumber.get(entry.number) })
            )}</ul>
          `
          : ''}
        ${who.writes && b.numbers?.length > r.skipped.length && !b.group
          ? html`
            <details class="Card_Frame add" id="save-group">
              <summary>Save as a group</summary>
              ${form(
                { class: 'inline', 'data-form': 'save-group', 'data-id': eid },
                html`
                  <label for="saved-group-name" class="label">Group name</label>
                  <div
                    class="field">${field({
                      class: 'field_Input',
                      id: 'saved-group-name',
                      name: 'list',
                      placeholder: 'Like “Youth parents”',
                      required: true,
                      autocomplete: 'off',
                    })}${button({ type: 'submit' }, 'Save group')}</div>
                `,
              )}
            </details>
          `
          : ''}
  `
}

// ---------- lists ----------

let groupSize = (g) =>
  g.numbers
    ? plural(g.numbers.length, 'number')
    : plural(g.members.length, 'person', 'people')

export let lists = (m, who) => {
  let groups = [...m.groups.values()]
  return html`<h1>Lists</h1>
    <div class="rows">${
    groups.map((g) =>
      html`
        <a class="row"
          href="lists/${g.eid}"><span class="grow"><b class="row_Title">${g
            .name}</b><span class="muted small">${groupSize(
              g,
            )}</span></span>${icon('next')}</a>
      `
    )
  }
    <a class="row" href="stopped"><span class="grow"><b class="row_Title">Opted out</b><span class="muted small">${
    plural(m.stopped.size, 'number')
  } texted STOP</span></span>${icon('next')}</a></div>
    ${
    who.writes
      ? html`
        ${form(
          { class: 'inline', 'data-form': 'group' },
          html`
            <label for="group-name" class="label">New list</label>
            <div
              class="field">${field({
                class: 'field_Input',
                id: 'group-name',
                name: 'list',
                placeholder: 'Like “Youth parents”',
                required: true,
                autocomplete: 'off',
              })}${button({ type: 'submit' }, icon('plus'), 'Make list')}</div>
          `,
        )}
      `
      : ''
  }`
}

let directory = '/directory/'
let profileName = (p) =>
  html`
    <a class="profile-link" href="${directory}people/${encodeURIComponent(
      p.slug || p.eid,
    )}">${p.name}</a>
  `
let profileAvatar = (p) =>
  html`
    <span class="avatar profile-avatar"
      aria-hidden="true">${initials(p.name)}${p.photo
        ? html`
          <img class="profile-photo" alt="" loading="lazy" decoding="async"
            src="${directory}api/blob/${encodeURIComponent(p.photo)}">
        `
        : ''}</span>
  `

export let list = (m, eid, who, ui) => {
  let g = m.groups.get(eid)
  if (!g) {
    return html`${
      back('lists', 'Lists')
    }<p class="empty">That list is not here.</p>`
  }
  let left = new Map(
    recipients(m, eid).left.map(({ person, why }) => [person.eid, why]),
  )
  let removal = (name, act, id) =>
    who.writes
      ? html`
        <details class="Menu_Fold person-menu" data-menu>
          <summary class="Menu_Summary Menu_Summary-icon"
            aria-label="Actions for ${name}"
            title="Actions for ${name}">${icon('more')}</summary>
          <div class="Surface_Raised Menu Menu-popover Menu-end" popover="manual">
            <div class="Menu_List">
              ${button({
                type: 'button',
                mod: 'quiet',
                class: 'Menu_Item Menu_Item-danger',
                'data-act': act,
                'data-id': id,
              }, 'Remove from list')}
            </div>
          </div>
        </details>
      `
      : ''
  let member = (p, number, note, action) =>
    html`
      <li class="people_Person person">
        ${p ? profileAvatar(p) : avatar(number)}
        <span class="grow">
          ${p ? profileName(p) : html`<b>${number}</b>`}
          ${p
            ? html`<span class="muted small">${number || 'No mobile number'}${
              note
                ? html`
                  · <span class="bad">${note}</span>
                `
                : ''
            }</span>`
            : note
            ? html`<span class="bad small">${note}</span>`
            : ''}
        </span>
        ${action}
      </li>
    `
  let members = g.numbers
    ? numberReview(m, eid).entries.map(({ number, person, why }) =>
      member(
        person,
        shown(number),
        why,
        removal(person?.name || shown(number), 'remove-number', number),
      )
    )
    : g.members.map(({ person: p }) =>
      member(
        p,
        shown(p.mobile),
        left.get(p.eid),
        removal(p.name, 'leave', p.eid),
      )
    )
  let on = new Set(g.members.map((x) => x.person.eid))
  let found = ui.words != null ? findPeople(m, ui.words, on).slice(0, 30) : []
  let add = !who.writes || g.numbers ? '' : html`
    <section class="Card_Frame add">
      <h2 class="add_Title">Add people</h2>
      <p
        class="muted small">Only add people who asked to get texts from ${m
          .church?.name ||
          'the church'}. Adding them records that they agreed.</p>
      <label for="find" class="sr">Find someone in the directory</label>
      ${field({
        class: 'add_Input',
        id: 'find',
        type: 'search',
        'data-act': 'find',
        placeholder: 'Name or phone number',
        value: ui.words ?? '',
        autocomplete: 'off',
      })}
      <ul class="people">${found.map((p) =>
        html`
          <li
            class="people_Person person">${profileAvatar(
              p,
            )}<span class="grow">${profileName(
              p,
            )}<span class="muted small">${shown(
              p.mobile,
            )}${m.stopped.has(p.mobile)
              ? html`
                · <span class="bad">texted STOP</span>
              `
              : ''}</span></span>${m.stopped.has(p.mobile) ? '' : html`
              ${button(
                { type: 'button', 'data-act': 'join', 'data-id': p.eid },
                icon('plus'),
                'Add',
              )}
            `}</li>
        `
      )}</ul>
    </section>
  `
  return html`${back('lists', 'Lists')}
    <h1>${g.name}</h1>
    <div class="list-meta"><p class="muted">${groupSize(g)}</p>
      <a href="${directory}" class="profile-link">Church Directory</a></div>
    ${add}
    ${
    members.length
      ? html`<ul class="people list-members">${members}</ul>`
      : html`<p class="empty">No one is on this list yet.</p>`
  }
    ${
    who.writes
      ? html`
        <p
          class="delete-list">${button({
            mod: ['quiet', 'danger'],
            type: 'button',
            'data-act': 'drop',
            'data-id': eid,
          }, 'Delete this list')}</p>
      `
      : ''
  }`
}

export let stoppedList = (m, ui) => {
  let rows = [...m.stopped].sort((a, b) => b[1].localeCompare(a[1]))
  return html`
    ${back('lists', 'Lists')}
        <h1>Opted out</h1>
        <p
      class="muted">These numbers texted STOP. The church can't text them until they text START.</p>
        ${rows.length
          ? html`<ul class="people">${
            rows.map(([n, at]) =>
              html`
                <li
                  class="people_Person person"><span class="grow"><b>${m
                    .byNumber
                    .get(n)?.name ||
                    shown(n)}</b><span class="muted small">${shown(n)} · ${when(
                      at,
                      ui.now,
                    )}</span></span></li>
              `
            )
          }</ul>`
          : html`<p class="empty">Nobody has opted out.</p>`}
  `
}

/** The screen a path names, and the tab it sits under. */
export let screen = (m, path, who, ui) => {
  let [head, id] = path.split('/')
  if (head == 'send') return { tab: 'send', body: send(m, who, ui) }
  if (head == 'sent') return { tab: 'send', body: sent(m, id, who, ui) }
  if (head == 'lists' && id) return { tab: 'lists', body: list(m, id, who, ui) }
  if (head == 'lists') return { tab: 'lists', body: lists(m, who) }
  if (head == 'stopped') return { tab: 'lists', body: stoppedList(m, ui) }
  if (head == 'inbox' && id) {
    return { tab: 'inbox', body: thread(m, decodeURIComponent(id), who, ui) }
  }
  return { tab: 'inbox', body: inbox(m, ui) }
}
