// Only a member who met a failure asks how the repair is going. The reporter
// and release listener load asynchronously, so either can supply the key first.
export let followRepair = (win, api, initial) => {
  let { document } = win
  let reports = win[Symbol.for('yaks.page-repair')] ??= {}
  let key, timer, delay, notice, fallback, dismiss
  let clear = () => {
    win.clearTimeout(timer)
    win.clearTimeout(dismiss)
    notice?.remove()
    notice = null
    if (fallback) fallback.node.textContent = fallback.text
    fallback = null
  }
  let draw = (message, fixed) => {
    let node = document.querySelector('#yak-sorry, [data-yak-problem]')
    if (node) {
      notice?.remove()
      if (fallback?.node != node) fallback = { node, text: node.textContent }
      node.textContent = message
      return
    }
    if (!notice) {
      notice = document.createElement('div')
      notice.setAttribute('role', 'status')
      notice.setAttribute('data-yak-preserve', '')
      let dark = win.matchMedia?.('(prefers-color-scheme: dark)').matches
      notice.style.cssText =
        'position:fixed;bottom:1rem;left:50%;transform:translateX(-50%);' +
        'max-width:90vw;width:max-content;padding:.6rem 1rem;border-radius:1rem;' +
        'box-shadow:0 2px 14px #0002;pointer-events:none;z-index:2147483647;' +
        "font:500 .95rem/1.5 'Nunito',system-ui,sans-serif;text-align:center;" +
        (dark
          ? 'background:#2b231f;color:#f1e6d8'
          : 'background:#fdf7ee;color:#523828')
      document.body.append(notice)
    }
    notice.textContent = message
    if (fixed) dismiss = win.setTimeout(clear, 12000)
  }
  let schedule = () => {
    if (document.visibilityState == 'hidden') return
    timer = win.setTimeout(check, delay)
    delay = Math.min(delay * 2, 30000)
  }
  let check = async () => {
    if (document.visibilityState == 'hidden') return
    let asked = key
    let url = new URL('api/report', api)
    url.searchParams.set('repair', asked)
    try {
      let answer = await win.fetch(url, {
        cache: 'no-store',
        signal: win.AbortSignal.timeout(10000),
      })
      if (asked != key) return
      if (answer.status == 401 || answer.status == 403) {
        key = null
        return clear()
      }
      if (answer.ok) {
        let { message, fixed } = await answer.json()
        if (asked != key) return
        if (message) {
          draw(message, fixed)
          if (fixed) {
            key = null
            return
          }
        } else if (delay >= 30000 || notice || fallback) {
          key = null
          return clear()
        }
      }
    } catch { /* The page will check again when it can reach the app. */ }
    if (asked == key) schedule()
  }
  let start = (report) => {
    if (!report || key == report) return
    clear()
    key = report
    delay = 1000
    schedule()
  }
  document.addEventListener('visibilitychange', () => {
    win.clearTimeout(timer)
    if (key) schedule()
  })
  reports.follow = start
  start(reports.key || initial)
}
