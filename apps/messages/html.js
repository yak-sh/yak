// HTML as strings with everything interpolated escaped, unless it was made
// by `html` itself (or is an array of what it made).

class Raw {
  constructor(s) {
    this.s = s
  }
  toString() {
    return this.s
  }
}
let ESC = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
let flat = (v) =>
  v == null || v === false
    ? ''
    : v instanceof Raw
    ? v.s
    : Array.isArray(v)
    ? v.map(flat).join('')
    : String(v).replace(/[&<>"']/g, (c) => ESC[c])

export let raw = (s) => new Raw(String(s ?? ''))
export let html = (strings, ...values) =>
  raw(
    strings.reduce(
      (a, s, i) => a + s + (i < values.length ? flat(values[i]) : ''),
      '',
    ),
  )

let PATHS = {
  message:
    '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/><path d="M8.5 10h7m-7 4h4.5"/>',
  history:
    '<path d="M3 12a9 9 0 1 1 9 9 9 9 0 0 1-6.4-2.6M3 5v7h7m2-5v5l3 2"/>',
  shield: '<path d="M12 22s7-3 7-9V5l-7-3-7 3v8c0 6 7 9 7 9zM9.5 12h5"/>',
  inbox:
    '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  send: '<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>',
  lists:
    '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  next: '<path d="M9 18l6-6-6-6"/>',
  more:
    '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  x: '<path d="M18 6L6 18M6 6l12 12"/>',
  check: '<path d="M20 6L9 17l-5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
}
export let icon = (name) =>
  raw(
    `<svg class="i Icon" viewBox="0 0 24 24" aria-hidden="true">${
      PATHS[name] ?? ''
    }</svg>`,
  )
