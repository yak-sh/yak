// A visitor can still reach both ordering paths, the guides and the sample
// with scripts off. Everything enhanced here is local to this one page.
const one = (s, root = document) => root.querySelector(s)
const all = (s, root = document) => [...root.querySelectorAll(s)]
const page = one('.Moon')
const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const paused = () => page.classList.contains('Still') || reduce.matches
const limit = (x, a, b) => Math.min(b, Math.max(a, x))

function orders() {
  const start = one('#start')
  const links = all('.Choices a')
  function show(hash) {
    for (const link of links) {
      const active = link.hash === hash
      one(link.hash).hidden = !active
      if (active) link.setAttribute('aria-current', 'true')
      else link.removeAttribute('aria-current')
    }
  }
  const route = () => location.hash === '#pdf' || location.hash === '#chat'
  show(route() ? location.hash : '#chat')
  function go() {
    if (!route()) return
    show(location.hash)
    start.scrollIntoView({ block: 'start' })
  }
  if (route()) requestAnimationFrame(go)
  addEventListener('hashchange', go)
  // A fragment may point at a currently hidden panel. Reveal it before
  // scrolling, preserving the file field and the visitor's other answers.
  page.addEventListener('click', (e) => {
    const a = e.target.closest('a')
    if (
      !a || !['#chat', '#pdf'].includes(a.hash) ||
      a.pathname !== location.pathname ||
      e.altKey || e.ctrlKey || e.shiftKey || e.metaKey
    ) return
    e.preventDefault()
    if (a.hash !== location.hash) history.pushState(null, '', a.hash)
    show(a.hash)
    if (!a.closest('.Choices')) {
      links.find((l) => l.hash === a.hash).focus({ preventScroll: true })
    }
    start.scrollIntoView({ block: 'start' })
  })
}

// Tiny gold flecks lift from the lettering as the name is pressed into cloth.
function glint(node) {
  if (paused()) return
  for (let i = 0; i < 5; i++) {
    const mote = document.createElement('i')
    mote.className = 'Fleck'
    mote.setAttribute('aria-hidden', 'true')
    const x = Math.random()
    mote.style.left = x * 100 + '%'
    mote.style.top = 10 + Math.random() * 75 + '%'
    node.append(mote)
    const end = 'translate(' + (x - .5) * 52 + 'px,-' +
      (18 + Math.random() * 28) + 'px)'
    const flash = mote.animate([{ transform: 'scale(.05)', opacity: 0 }, {
      transform: 'scale(1)',
      opacity: 1,
      offset: .24,
    }, { transform: end + ' scale(.15) rotate(65deg)', opacity: 0 }], {
      duration: 470 + Math.random() * 450,
      delay: i * 34,
      fill: 'both',
    })
    flash.onfinish = flash.oncancel = () => mote.remove()
  }
}

// The cover responds to the light falling on it. Keep the transforms on
// the outside of the hinge so they do not interfere with page turns.
function gild() {
  const cover = one('.Peek')
  const cloth = one('.Cloth')
  for (const panel of [cover, cloth]) {
    const face = panel === cover ? one('.Bookshot_Book') : cloth
    function tilt(e) {
      if (paused() || !e.isPrimary) return
      const b = panel.getBoundingClientRect()
      const x = limit((e.clientX - b.x) / b.width, 0, 1)
      const y = limit((e.clientY - b.y) / b.height, 0, 1)
      face.style.setProperty('--ry', ((x - .5) * 17) + 'deg')
      face.style.setProperty('--rx', ((.5 - y) * 14) + 'deg')
      face.style.setProperty('--shine', x * 100 + '% ' + y * 100 + '%')
      face.classList.add('Lit')
    }
    const reset = () => face.classList.remove('Lit')
    panel.addEventListener('pointermove', tilt, { passive: true })
    panel.addEventListener('pointerdown', tilt, { passive: true })
    for (
      const event of ['pointerleave', 'pointerup', 'pointercancel', 'blur']
    ) panel.addEventListener(event, reset)
  }
  const seals = all('.Seal path')
  const engrave = new IntersectionObserver((entries) => {
    if (!entries[0].isIntersecting) return
    engrave.disconnect()
    if (paused()) return
    seals.forEach((path, i) => {
      const length = path.getTotalLength()
      path.animate([{
        strokeDasharray: length + 'px',
        strokeDashoffset: length,
      }, { strokeDasharray: length + 'px', strokeDashoffset: 0 }], {
        duration: 840,
        easing: 'ease-in-out',
        delay: i * 210,
        fill: 'backwards',
      })
    })
  })
  engrave.observe(one('.Bind'))
}

function keepsakes() {
  const { gifts, motifs } = JSON.parse(one('#ideas').textContent)
  const name = one('#lettering')
  const cloth = one('.Cloth')
  const heading = one('strong', cloth)
  const buttons = all('[data-genre]')
  const prompt = one('.Inspiration .Prompt_Text')
  const more = one('.Inspiration .Thread')
  more.dataset.picture = more.href
  more.dataset.printing = new URL('print-your-chatgpt-book', more.href).href
  let selected = 0
  function setTitle() {
    const [kind, placeholder, subtitle, about, color] = gifts[selected]
    name.placeholder = placeholder
    const title = name.value.trim() || placeholder
    heading.textContent = title
    one('em', cloth).textContent = subtitle
    one('path', cloth).setAttribute('d', motifs[selected])
    cloth.dataset.color = color
    // Fit long names and names with wide letters to the stamped frame.
    let size = Math.min(21, 145 / Math.max(1, Array.from(title).length) + 3)
    heading.style.setProperty('--letters', size + 'cqi')
    while (heading.offsetHeight > cloth.offsetWidth * .32 && size > 7) {
      heading.style.setProperty('--letters', --size + 'cqi')
    }
    const workingTitle = selected === 0 ? title + ' ' + subtitle : subtitle
    const subject = selected === 0
      ? title + ' exploring a moonlit garden with a firefly'
      : about
    prompt.textContent = 'Help me make a ' + kind.toLowerCase() + ' for ' +
      title +
      ' called “' + workingTitle + '.” It’s about ' + subject +
      '. Ask me three questions first so the book feels personal. Then propose a page-by-page outline.'
    const link = one('.Inspiration .Thread')
    link.href = selected === 0 ? link.dataset.picture : link.dataset.printing
    link.firstChild.textContent = selected === 0
      ? 'Read the picture book guide'
      : 'Read the printing guide'
    cloth.setAttribute('aria-label', 'Sample cover. ' + title + ' ' + subtitle)
  }
  buttons.forEach((button, i) =>
    button.addEventListener('click', () => {
      if (selected === i) return
      selected = i
      buttons.forEach((b) =>
        b.setAttribute('aria-pressed', String(b === button))
      )
      setTitle()
      glint(cloth)
      if (!paused()) {
        cloth.animate([
          {
            transform: 'translateY(9px) rotateY(-61deg) rotateZ(-4deg)',
            opacity: .55,
          },
          {
            transform: 'translateY(-4px) rotateY(-10deg) rotateZ(5deg)',
            offset: .7,
          },
          { transform: 'rotateY(-17deg) rotateZ(4deg)' },
        ], { duration: 550, easing: 'cubic-bezier(.19,.75,.28,1)' })
      }
    })
  )
  name.addEventListener('input', () => {
    setTitle()
    if (!paused()) {
      glint(heading)
      heading.animate([
        { color: '#fff9db', textShadow: '0 0 12px #ffc74d' },
        {},
      ], 320)
    }
  })
  document.fonts.ready.then(setTitle)
  setTitle()
}

orders()
keepsakes()
gild()

// Each printed leaf has a recto and a verso. The spread is one continuous
// illustration split at the gutter. Portrait phones get full-width pages.
function reader() {
  const dialog = one('.Reader')
  if (!dialog.showModal) return
  const desk = one('.BookDesk')
  const stack = one('.Leaves')
  const prev = one('.Previous'),
    next = one('.Next'),
    status = one('.Controls span')
  const single = matchMedia(
    '(max-width: 740px) and (orientation: portrait), (max-width: 580px)',
  )
  const [spread, ...images] = all('.Album img')
  const cover = one('.Bookshot_Cover')
  const pages = [cover, spread, spread, ...images]
  const alts = [
    'Maya & the Moon Garden',
    'Maya & the firefly watered the moonflowers.',
    'That night, Maya followed the firefly past the silver gate, where every moonflower opened just for her.',
    ...images.map((img) => img.alt),
  ]
  let index = 0, sheets = [], frame, originalFocus
  let max = () => single.matches ? 5 : 3

  function face(n, back) {
    const side = document.createElement('div')
    side.className = 'Face' + (back ? ' Verso' : '')
    if (pages[n]) {
      const image = new Image()
      image.alt = alts[n]
      image.src = pages[n].src
      image.draggable = false
      if (n === 1 || n === 2) {
        image.className = n === 1 ? 'Panorama' : 'Panorama RightPage'
      }
      side.append(image)
    } else {
      side.classList.add('Endpaper')
      const line = document.createElement('small')
      line.textContent = '9 × 7 in  ·  Hardcover'
      side.append(one('.Look .Mark').cloneNode(true), 'PrintBound', line)
    }
    return side
  }
  function build() {
    dialog.classList.toggle('Single', single.matches)
    sheets = []
    for (let n = 0; n <= max(); n++) {
      const leaf = document.createElement('div')
      leaf.className = 'Leaf'
      leaf.append(face(single.matches ? n : n * 2, false))
      if (!single.matches && n < max()) leaf.append(face(n * 2 + 1, true))
      sheets.push(leaf)
    }
    stack.replaceChildren(...sheets)
  }

  function go(n, animate = true) {
    n = limit(n, 0, max())
    const before = index
    const mobile = single.matches
    const turning = sheets[Math.min(n, before)]
    const isCover = !mobile && n === 0
    const move = animate && !paused() && n !== before
    if (frame) frame.cancel()
    frame = null
    stack.getAnimations().forEach((a) => a.cancel())
    stack.style.transform = isCover ? 'translateX(-25%)' : 'translateX(0)'
    index = n
    sheets.forEach((sheet, k) => {
      const left = k < n
      sheet.classList.toggle('Turned', left)
      sheet.style.zIndex = left ? k + 1 : 9 - k
      sheet.style.visibility = mobile && k !== n && !(move && k === before)
        ? 'hidden'
        : 'visible'
      Array.from(sheet.children).forEach((face, i) => {
        const shown = i ? k === n - 1 : k === n
        face.setAttribute('aria-hidden', String(!shown))
      })
    })
    if (move) {
      const dir = n > before ? 'normal' : 'reverse'
      const opts = {
        duration: mobile ? 490 : 800,
        easing: 'cubic-bezier(.45,.08,.17,1)',
        direction: dir,
      }
      turning.style.zIndex = '15'
      frame = turning.animate([
        { transform: 'rotateY(0deg)' },
        { transform: 'rotateY(-73deg) rotateX(1deg)', offset: .46 },
        { transform: 'rotateY(-180deg)' },
      ], opts)
      if (!mobile && Math.min(n, before) === 0) {
        stack.animate([{ transform: 'translateX(-25%)' }, {
          transform: 'translateX(0)',
        }], opts)
      }
      frame.onfinish = () => {
        turning.style.zIndex = n > before ? Math.min(n, before) + 1 : 9 - n
        if (mobile) sheets[before].style.visibility = 'hidden'
        frame = null
      }
    }
    prev.disabled = n === 0
    next.setAttribute(
      'aria-label',
      n === max() ? 'Return to cover' : 'Next page',
    )
    status.textContent = n === 0
      ? 'Cover'
      : mobile
      ? 'Page ' + n + ' of 5'
      : ['', 'Pages 1–2', 'Pages 3–4', 'Page 5 of 5'][n]
  }
  const back = () => go(index - 1)
  const forward = () => go(index === max() ? 0 : index + 1, index !== max())
  function open(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return
    e.preventDefault()
    originalFocus = e.currentTarget
    const from = originalFocus.getBoundingClientRect()
    const fromCover = originalFocus.classList.contains('Peek')
    const sample = +originalFocus.dataset.openBook
    const first = sample ? sample + 2 : 1
    const target = single.matches ? first : Math.ceil(first / 2)
    build()
    dialog.showModal()
    go(target, false)
    if (!paused() && fromCover) {
      // Lift the hardcover from its place in the garden, then swing it open.
      const bounds = stack.getBoundingClientRect()
      const scale = from.width * .86 /
        (bounds.width * (single.matches ? 1 : .5))
      const x = from.x + from.width / 2 - (bounds.x + bounds.width / 2)
      const y = from.y + from.height / 2 - 26 - (bounds.y + bounds.height / 2)
      go(0, false)
      const rest = stack.style.transform
      const begin = stack.animate([
        {
          transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale +
            ') ' + rest + ' rotateY(-14deg) rotateZ(-3deg)',
        },
        { transform: rest },
      ], { duration: 440, easing: 'cubic-bezier(.2,.72,.25,1)' })
      begin.onfinish = () => {
        if (dialog.open && index === 0) go(1)
      }
    }
    one('.Shut').focus({ preventScroll: true })
  }
  all('[data-open-book]').forEach((a) => a.addEventListener('click', open))
  prev.addEventListener('click', back)
  next.addEventListener('click', forward)
  one('.Shut').addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    if (frame) frame.cancel()
    stack.getAnimations().forEach((a) => a.cancel())
    stack.replaceChildren()
    originalFocus.focus({ preventScroll: true })
  })
  dialog.addEventListener('click', (e) => {
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (
      e.clientX < r.left || e.clientX > r.right || e.clientY < r.top ||
      e.clientY > r.bottom
    ) dialog.close()
  })
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      forward()
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      back()
    }
    if (e.key === 'Home') {
      e.preventDefault()
      go(0, false)
    }
    if (e.key === 'End') {
      e.preventDefault()
      go(max(), false)
    }
  })
  let down
  stack.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    stack.setPointerCapture(e.pointerId)
    down = [e.clientX, e.clientY]
  })
  stack.addEventListener('pointercancel', () => down = null)
  stack.addEventListener('pointerup', (e) => {
    if (!down || !e.isPrimary) return
    const dx = e.clientX - down[0], dy = e.clientY - down[1]
    down = null
    if (Math.abs(dy) > Math.max(24, Math.abs(dx))) return
    const b = stack.getBoundingClientRect()
    if (Math.abs(dx) > 32) dx < 0 ? forward() : back()
    else if (
      index && e.clientX < b.left + b.width * (single.matches ? .32 : .5)
    ) back()
    else forward()
  })
  single.addEventListener('change', () => {
    if (!dialog.open) return
    const n = single.matches ? Math.max(0, index * 2 - 1) : Math.ceil(index / 2)
    build()
    go(n, false)
  })
}
reader()

// The firefly from the story coasts toward a finger or mouse. All positions
// are local to the garden. Only the resize handler measures the scene.
function garden() {
  const hero = one('.Hero'), canvas = one('.Sky'), ctx = canvas.getContext('2d')
  if (!ctx) return
  const control = one('.Motion'), dialog = one('.Reader')
  const { sin, cos, random, PI } = Math
  const tau = PI * 2
  let w, h, phone, t = 0, latest = 0, frame = 0, visible = false
  let x, y, dx = 0, dy = 0, tx = 0, ty = 0, until = -1, drawn = -10
  let ink = [], wish = [], stars = [], flies = []
  const pick = (n) =>
    Array.from(
      { length: n },
      () => ({ x: random(), y: random(), r: random(), a: random() * tau }),
    )
  // Precompute the two soft lights.
  function sprite(rgb) {
    const dot = document.createElement('canvas')
    dot.width = dot.height = 96
    const brush = dot.getContext('2d')
    const halo = brush.createRadialGradient(48, 48, 0, 48, 48, 48)
    for (
      const [stop, alpha] of [[0, 1], [.07, .87], [.18, .5], [.5, .15], [1, 0]]
    ) halo.addColorStop(stop, 'rgba(' + rgb + ',' + alpha + ')')
    brush.fillStyle = halo
    brush.fillRect(0, 0, 96, 96)
    return dot
  }
  const light = sprite('255,180,40'), blue = sprite('114,190,255')
  function glow(a, b, r, alpha, img = light) {
    ctx.globalAlpha = limit(alpha, 0, 1)
    ctx.drawImage(img, a - r, b - r, 2 * r, 2 * r)
  }
  function spark(a, b, r, alpha, star = false, color = '#ffe79b') {
    ctx.globalAlpha = limit(alpha, 0, 1)
    ctx.fillStyle = color
    ctx.beginPath()
    if (star) {
      ctx.moveTo(a, b - r * 3.4)
      ctx.quadraticCurveTo(a + r * .14, b - r * .18, a + r * 2.2, b)
      ctx.quadraticCurveTo(a + r * .14, b + r * .18, a, b + r * 3.4)
      ctx.quadraticCurveTo(a - r * .14, b + r * .18, a - r * 2.2, b)
      ctx.quadraticCurveTo(a - r * .14, b - r * .18, a, b - r * 3.4)
    } else ctx.arc(a, b, r, 0, tau)
    ctx.fill()
  }
  function wing(side, beat) {
    ctx.save()
    ctx.scale(side * (.3 + .7 * beat), 1)
    ctx.rotate(.23 * sin(t * 19))
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(1, -9, 11, -21, 16, -16)
    ctx.bezierCurveTo(22, -10, 8, -2, 0, 0)
    ctx.bezierCurveTo(21, -9, 15, 8, 0, 0)
    const pearl = ctx.createLinearGradient(0, 0, 16, -12)
    pearl.addColorStop(0, '#fbe4a052')
    pearl.addColorStop(1, '#fffbe6de')
    ctx.fillStyle = pearl
    ctx.fill()
    ctx.strokeStyle = '#fff0ad'
    ctx.lineWidth = .9
    ctx.stroke()
    ctx.restore()
  }
  function firefly() {
    const pulse = .7 + .24 * sin(t * 3.25)
    glow(x, y + 5, 64, pulse * .58)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(limit(-dx * .002, -.64, .64) + .12 * sin(t * 4))
    const scale = phone ? .69 : .95
    ctx.scale(scale, scale)
    ctx.globalAlpha = .96
    const flap = (1 + cos(t * 35)) * .5
    wing(-1, flap)
    wing(1, flap)
    ctx.fillStyle = '#4b291d'
    ctx.strokeStyle = '#fbe7af'
    ctx.beginPath()
    ctx.ellipse(0, 0, 3.7, 6, 0, 0, tau)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-1, -4)
    ctx.quadraticCurveTo(-1, -10, -5, -11)
    ctx.moveTo(1, -4)
    ctx.quadraticCurveTo(1, -10, 5, -11)
    ctx.stroke()
    glow(0, 5, 22, .94)
    spark(0, 5, 4 + pulse, 1, false, '#ffdf69')
    spark(0, 5, 2.8, 1, false, '#fffede')
    ctx.restore()
  }
  // Draw a book out of stars, one line at a time.
  const shape = [
    [-1, .28],
    [-1, -.45],
    [-.52, -.57],
    [0, -.28],
    [.52, -.57],
    [1, -.45],
    [1, .28],
    [.5, .18],
    [0, .48],
    [-.5, .18],
    [-1, .28],
  ]
  function constellation() {
    const elapsed = t - drawn
    if (elapsed < 0 || elapsed > 3.7 || !wish.length) return
    const alpha = limit((3.7 - elapsed) * .8, 0, 1)
    const extent = limit(elapsed * 1.15, 0, 1) * 10
    ctx.beginPath()
    ctx.strokeStyle = 'rgba(255,221,148,' + (.73 * alpha) + ')'
    ctx.globalAlpha = 1
    ctx.lineWidth = 1.15
    ctx.moveTo(...wish[0])
    for (let i = 1; i <= extent; i++) ctx.lineTo(...wish[i])
    if (extent < 10) {
      const n = Math.floor(extent), a = extent - n
      ctx.lineTo(
        wish[n][0] * (1 - a) + wish[n + 1][0] * a,
        wish[n][1] * (1 - a) + wish[n + 1][1] * a,
      )
    } else {
      ctx.moveTo(...wish[3])
      ctx.lineTo(...wish[8])
    }
    ctx.stroke()
    wish.slice(0, Math.floor(extent) + 1).forEach(([a, b], i) => {
      glow(a, b, 12, alpha * .68)
      spark(a, b, i === 3 ? 2.2 : 1.3, alpha, true)
    })
    if (extent === 10) spark(wish[3][0], wish[3][1] - 14, 3, alpha, true)
  }

  function draw(step) {
    ctx.clearRect(0, 0, w, h)
    for (const s of stars) {
      const a = s.x * w, b = s.y * h * .71
      const bright = .53 + .43 * sin(t * (.8 + s.r) + s.a)
      const quiet = phone
        ? s.y > .53 && s.x > .095 && s.x < .91
        : s.x > .065 && s.x < .47 && s.y > .16 ||
          s.x > .55 && s.x < .91 && s.y > .16
      const r = .4 + s.r * .76
      if (!quiet && s.r > .91) glow(a, b, 11, bright * .4, blue)
      spark(
        a,
        b,
        r,
        bright * (quiet ? .2 : .92),
        !quiet && s.r > .91,
        '#f0f7ff',
      )
    }
    for (const f of flies) {
      const a = f.x * w + sin(t * .55 + f.a) * 14
      const b = h * (1 - (phone ? .15 : .24) * f.y) +
        cos(t * (.55 + f.r * .5) + f.a) * 13
      const bright = .53 + .46 * sin(t * (1.1 + f.r) + f.a)
      glow(a, b, 7 + f.r * 12, bright * .68)
      spark(a, b, .55 + f.r * 1.25, bright, f.r > .94)
    }
    const chase = t < until
    const u = t * .7
    let px = chase
      ? tx
      : phone
      ? w * (.13 + .055 * sin(u))
      : w * (.51 + .04 * sin(u))
    let py = chase
      ? ty
      : phone
      ? h * (.184 + .118 * cos(u * .86))
      : h * (.405 + .22 * cos(u * .86))
    if (!chase && t > 7) {
      const arc = .5 - .5 * cos(Math.max(0, sin((t - 7) * .39)) * PI)
      px += w * arc * (phone ? .71 : .405)
      py -= sin(arc * PI) * (phone ? .065 : .13) * h
    }
    const dist = Math.hypot(px - x, py - y)
    const g = chase ? 5.5 : 3.9
    dx += (g * g * (px - x) - 1.78 * g * dx) * step
    dy += (g * g * (py - y) - 1.78 * g * dy) * step
    x += dx * step
    y += dy * step
    if (!paused() && (dist > 18 || random() < .33)) {
      ink.push({ x, y, t, s: random(), k: random() * tau })
      if (ink.length > 68) ink.shift()
    }
    ink = ink.filter((m) => t - m.t < 1.32)
    for (const m of ink) {
      const age = t - m.t, alpha = (1 - age / 1.32) ** 1.35
      const a = m.x + sin(m.k) * age * 18, b = m.y + age * (15 + 16 * m.s)
      glow(a, b, 9, alpha * .45)
      spark(a, b, .5 + m.s * 1.55, alpha, m.s > .7)
    }
    constellation()
    firefly()
    ctx.globalAlpha = 1
  }
  function run(now) {
    frame = 0
    if (!visible || dialog.open || document.hidden || paused()) return
    const dt = (now - latest) / 1000
    if (dt >= 1 / 46) {
      latest = now
      const step = Math.min(.045, dt)
      t += step
      draw(step)
    }
    frame = requestAnimationFrame(run)
  }
  function sync() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    control.hidden = reduce.matches
    control.title = paused() ? 'Play animation' : 'Pause animation'
    control.setAttribute('aria-label', control.title)
    hero.classList.toggle('Resting', !visible || dialog.open || document.hidden)
    if (visible && !paused() && !dialog.open && !document.hidden) {
      latest = performance.now()
      frame = requestAnimationFrame(run)
    }
  }
  function size() {
    w = hero.clientWidth
    h = hero.clientHeight
    phone = w <= 800
    const dpr = Math.min(
      1.6,
      devicePixelRatio || 1,
      Math.sqrt(2200000 / (w * h)),
    )
    canvas.width = w * dpr
    canvas.height = h * dpr
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    x = paused() ? (phone ? .14 : .515) * w : .51 * w
    y = paused() ? (phone ? .16 : .28) * h : h * .91
    dx = dy = 0
    ink = []
    wish = []
    until = -1
    stars = pick(phone ? 90 : 225)
    flies = pick(phone ? 23 : 50)
    draw(0)
    sync()
  }
  function lure(e, press) {
    if (paused() || !e.isPrimary) return
    const box = hero.getBoundingClientRect()
    const cx = e.clientX - box.left, cy = e.clientY - box.top
    tx = limit(cx + 18, 17, w - 18)
    ty = limit(cy - 24, 22, h - 20)
    until = t + (press ? 2.4 : 1.4)
    if (!press || e.target.closest('a,button')) return
    drawn = t
    const r = phone ? 35 : 48
    wish = shape.map((
      [a, b],
    ) => [limit(cx, r + 8, w - r - 8) + a * r, limit(cy, r, h - r) + b * r])
  }
  hero.addEventListener('pointermove', (e) => lure(e, false), { passive: true })
  hero.addEventListener('pointerdown', (e) => lure(e, true), { passive: true })
  hero.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'mouse') until = t + .35
  })
  control.addEventListener('click', () => {
    page.classList.toggle('Still')
    sync()
  })
  new ResizeObserver(size).observe(hero)
  new IntersectionObserver((entries) => {
    visible = entries[0].isIntersecting
    sync()
  }).observe(hero)
  new MutationObserver(sync).observe(dialog, {
    attributes: true,
    attributeFilter: ['open'],
  })
  document.addEventListener('visibilitychange', sync)
  reduce.addEventListener('change', size)
  size()
}
garden()
