import { html } from './html.js'
import { button } from './controls.js'
import {
  numberReview,
  NUMBERS,
  plural,
  recipients,
  room,
  shown,
  signed,
  size,
  timed,
  unregistered,
} from './model.js'

/** The line under the message box: what it will read as and how long it is. */
export let count = (m, body) => {
  if (!String(body ?? '').trim()) {
    return 'Texts go out from the church’s own number. Up to 160 characters is one text.'
  }
  let s = size(signed(m.church?.name, body))
  return `${s.chars} characters · ${
    s.kind == 'sms'
      ? 'one text'
      : s.kind == 'mms'
      ? 'over 160, so it goes as one picture message (MMS), which costs more'
      : 'too long: the line carries at most 2,048 characters'
  }${
    s.plain
      ? ''
      : '. Emoji and curly quotes may not arrive; plain letters always do'
  }`
}

// What a send does against the line's 100 texts a day, said before it goes.
let limit = ({ used, go, over }, count, at) =>
  over && at
    ? html`
      <p
        class="bad">The church’s line sends 100 texts a day, and ${plural(
          used,
          'text',
        )} will already have gone in the day before then, so only ${go} of these ${count} can go. The other ${over} will show as not sent, and you can send them the next day from the Sent page.</p>
    `
    : over
    ? html`
      <p
        class="bad">The church’s line sends 100 texts a day, and ${plural(
          used,
          'text',
        )} went in the last day, so only ${go} of these ${count} can go now. The other ${over} will show as not sent, and you can send them tomorrow from the Sent page.</p>
    `
    : ''

// Whether the texts sent from the line outside this app are in that count.
let counting = (status) =>
  status == 'checking'
    ? html`
      <p class="muted"
        id="sent-status">Checking how many texts the church’s line has sent today…</p>
    `
    : status == 'unavailable'
    ? html`
      <p class="muted"
        id="sent-status">We couldn’t check for texts sent from the church’s line outside Messages. If there were any, fewer of these texts may go today.</p>
    `
    : ''

// What carriers do to a group text from a line not yet registered for them.
// A warning, never a refusal: a reply to one person goes the same way.
let carriers = (line) =>
  unregistered(line)
    ? html`
      <p
        class="bad">Phone carriers block group texts from the church’s number until its registration for them is approved, so this message may not reach anyone yet.</p>
    `
    : ''

export let numberRow = ({ number, person, why }, action = '') =>
  html`
    <li class="people_Person person">
      <span class="grow">
        <b>${person?.name ?? shown(number)}</b>
        ${person ? html`<span class="muted small">${shown(number)}</span>` : ''}
        ${why ? html`<span class="bad small">Skipped · ${why}</span>` : ''}
      </span>${action}
    </li>
  `

export let confirm = (
  m,
  group,
  body,
  { now, line, lineUnavailable, numbers, sending, at, sent, sentStatus },
) => {
  let g = m.groups.get(group)
  let review = group == NUMBERS || g?.numbers
    ? numberReview(m, group, numbers)
    : null
  let { to, left } = review ? { to: review.to, left: [] } : recipients(m, group)
  let reasons = Object.entries(Object.groupBy(left, (l) => l.why))
    .map(([why, ls]) => `${ls.length} ${why}`)
  let long = size(signed(m.church?.name, body)).kind == 'long'
  let title = review
    ? `Send to ${plural(to.length, 'number')}${
      g ? ` on the ${g.name} list` : ''
    }?`
    : `Send to ${plural(to.length, 'person', 'people')} on the ${g?.name} list?`
  return html`
    <div class="confirm" id="broadcast-review">
        <h3 id="confirm-title">${title}</h3>
        <blockquote>${signed(m.church?.name, body)}</blockquote>
        ${at
          ? html`
            <p
              id="send-time">Goes out <b>${timed(
                at,
              )}</b>, to the people listed now. Anyone who opts out before then is skipped.</p>
          `
          : ''}
        ${review
          ? html`
            <p class="muted">${plural(
              review.numbers.length,
              'number',
            )} · ${plural(
              review.entries.length - review.to.length + review.invalid.length,
              'entry',
              'entries',
            )} skipped</p>
            <ul class="people">
              ${review.entries.map((entry) => numberRow(entry))}
              ${review.invalid.map((entry) =>
                html`
                  <li
                    class="people_Person"><b>${entry}</b><span class="bad small">Skipped · invalid US phone number</span></li>
                `
              )}
            </ul>
          `
          : ''}
        ${left.length
          ? html`<p class="muted">${
            plural(left.length, 'person', 'people')
          } won't get it: ${reasons.join(', ')}.</p>`
          : ''}
        ${lineUnavailable
          ? html`
            <p
              class="bad">We couldn’t check the church’s texting registration. Carriers may block group texts. Refresh to check again, or send now.</p>
          `
          : carriers(line)}
        ${limit(
          room(m, to.length, at ? new Date(at) : now, sent),
          to.length,
          at,
        )}
        ${counting(sentStatus)}
        ${long
          ? html`<p class="bad">This message is too long to send. Shorten it.</p>`
          : ''}
        <div class="actions">
          ${button({
            type: 'button',
            'data-act': 'cancel',
            disabled: !!sending,
          }, 'Back to message')}
          ${button(
            {
              mod: 'go',
              type: 'button',
              'data-act': 'send',
              disabled: !to.length || long || sending,
            },
            sending
              ? at ? 'Scheduling…' : 'Sending…'
              : at
              ? 'Schedule'
              : 'Send now',
          )}
        </div>
      </div>
  `
}
