const page = document.querySelector('.bloom')
const get = (s) => page.querySelector(s)
const all = (s) => [...page.querySelectorAll(s)]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const bee = get('.bumble')
const motion = get('.motion')
const animations = new Set()
const moving = () => !page.classList.contains('still')
function play(el, frames, duration, easing = 'ease-out') {
  if (!moving()) return
  const anim = el.animate(frames, { duration, easing })
  animations.add(anim)
  anim.onfinish = anim.oncancel = () => animations.delete(anim)
}
function setMotion(still) {
  page.classList.toggle('still', still)
  motion.title = still ? 'Play animation' : 'Pause animation'
  motion.setAttribute('aria-label', motion.title)
  if (still) {
    for (const a of animations) a.cancel()
    finishStroke()
  }
}
motion.onclick = () => setMotion(moving())
reduced.addEventListener('change', () => setMotion(reduced.matches))

// The little ink bee visits every new flower. Nothing leaves the page.
const bed = get('.seeds')
let flight
function plant(x, y) {
  const bounds = bed.getBoundingClientRect()
  const bud = document.createElement('img')
  bud.src = document.querySelector('.Mast_Mark').src
  bud.alt = ''
  bud.style.left = (x - 25) + 'px'
  bud.style.top = (y - 38) + 'px'
  bud.style.filter = 'hue-rotate(' + Math.floor(Math.random() * 340) + 'deg)'
  bed.append(bud)
  if (bed.children.length > 10) bed.firstElementChild.remove()
  play(bud, [{ scale: '0', rotate: '-35deg' }, {
    scale: '1.18',
    rotate: '7deg',
  }, { scale: '1', rotate: '0deg' }], 540)
  flight?.cancel()
  if (!moving()) return
  const box = bee.getBoundingClientRect()
  const dx = bounds.left + x - box.left - box.width * .5
  const dy = bounds.top + y - box.top - box.height - 14
  const at = (a, b) => 'translate(' + a + 'px,' + b + 'px)'
  flight = bee.animate([
    { transform: at(0, 0) },
    { transform: at(dx * .53, dy * .34 - 28) + ' rotate(-18deg)', offset: .18 },
    { transform: at(dx, dy), offset: .39 },
    { transform: at(dx - 4, dy + 9) + ' rotate(-25deg)', offset: .52 },
    { transform: at(dx * .64, dy * .76 - 38) + ' rotate(16deg)', offset: .75 },
    { transform: at(0, 0) },
  ], { duration: 1600, easing: 'ease-in-out' })
  animations.add(flight)
  const current = flight
  current.onfinish = current.oncancel = () => animations.delete(current)
}
bee.onclick = () =>
  plant(bed.offsetWidth * (.23 + .47 * Math.random()), bed.offsetHeight * .915)
get('.meadow').addEventListener('click', (e) => {
  if (e.target.closest('button,form,a,.easel,.pitch')) return
  const b = bed.getBoundingClientRect()
  plant(e.clientX - b.left, e.clientY - b.top)
})
const input = get('#wish')
const pick = (choices) => choices[Math.floor(Math.random() * choices.length)]
let last = -1
get('.shuffle').onclick = () => {
  const who = [
    'A tiny dragon',
    'A capybara',
    'An astronaut bunny',
    'A sleepy dinosaur',
    'A family of otters',
    'A fox in rain boots',
    'A penguin',
    'A brave little beetle',
  ]
  const what = [
    'baking a birthday cake',
    'planting a jellybean garden',
    'driving a school bus',
    'opening an ice cream shop',
    'flying a kite',
    'having a pajama parade',
    'looking for treasure',
    'playing the tuba',
  ]
  const where = [
    'on the moon',
    'inside a giant pumpkin',
    'in a treehouse',
    'under the sea',
    'at the North Pole',
    'in a field of giant daisies',
    'on a pirate ship',
  ]
  last = (last + 1 + Math.floor(Math.random() * (who.length - 1))) % who.length
  input.value = [who[last], pick(what), pick(where)].join(' ')
  input.scrollTop = 0
  get('.roll').textContent = input.value
  play(get('.ink-die'), [{ transform: 'rotate(-14deg)' }, {
    transform: 'translateY(-12px) rotate(140deg)',
  }, { transform: 'rotate(346deg)' }], 500)
  play(input, [{ backgroundColor: '#fff1a8' }, {
    backgroundColor: 'transparent',
  }], 750)
}
const views = all('.switch button')
views.forEach((button, i) =>
  button.onclick = () => {
    views.forEach((b) => b.setAttribute('aria-pressed', String(b === button)))
    get('.lineup').classList.toggle('in-color', i === 1)
  }
)
// Brush with the matching crayon illustrations. The line drawing
// stays underneath, so erasing only has to remove the color layer.
const pad = get('.drawing')
const line = get('.outline')
const peek = get('.peek')
const canvas = get('canvas')
const ctx = canvas.getContext('2d')
const crayon = get('.wax')
const status = get('.easel [role=status]')
const sheets = all('.choose')
const fill = get('.fill-sheet')
const W = canvas.width, H = canvas.height
let index = -1, brush, pointer, frame, automatic, view, revision = 0
const pages = new Map()
const limit = (n) => Math.max(0, Math.min(1, n))
function point(x, y) {
  crayon.style.left = limit(x / W) * 100 + '%'
  crayon.style.top = limit(y / H) * 100 + '%'
  crayon.style.transform = 'translate(-50%,-98%) rotate(' +
    (43 + 19 * limit(x / W)) + 'deg)'
}
// Measure only our strokes on a thumbnail. Artwork may be served from a
// different origin, and we never need to read a single pixel of it.
function coverage() {
  const map = document.createElement('canvas')
  map.width = 24
  map.height = 36
  const probe = map.getContext('2d', { willReadFrequently: true })
  probe.scale(24 / W, 36 / H)
  probe.lineCap = 'round'
  return probe
}
function stroke(a, b, size = 176) {
  for (const layer of [ctx, view.probe]) {
    layer.lineWidth = size
    layer.beginPath()
    layer.moveTo(a.x, a.y)
    layer.lineTo(b.x + .01, b.y + .01)
    layer.stroke()
  }
  point(b.x, b.y)
}
function celebrate() {
  if (!moving()) return
  const colors = ['#f44d40', '#ffca22', '#3975e4', '#805fd2', '#39c385']
  for (let i = 0; i < 26; i++) {
    const fleck = document.createElement('i')
    fleck.style.cssText =
      'position:absolute;opacity:0;pointer-events:none;z-index:6;top:45%;left:50%;width:9px;height:15px;border-radius:3px;background:' +
      colors[i % 5]
    pad.append(fleck)
    const x = (Math.random() - .5) * pad.offsetWidth * 1.6
    const y = -Math.random() * pad.offsetHeight * .54
    play(fleck, [
      { transform: 'scale(.5)' },
      {
        transform: 'translate(' + x + 'px,' + y + 'px) rotate(260deg)',
        offset: .48,
        opacity: 1,
      },
      {
        transform: 'translate(' + 1.2 * x + 'px,' + (y + 160) +
          'px) rotate(470deg)',
        opacity: 0,
      },
    ], 780 + Math.random() * 360)
    setTimeout(() => fleck.remove(), 1200)
  }
}
function done() {
  view.full = true
  crayon.setAttribute('hidden', '')
  get('.nudge').hidden = true
  fill.querySelector('span').textContent = 'Replay'
  fill.title = 'Replay coloring'
  fill.setAttribute('aria-label', fill.title)
  status.textContent = view.name + ' is all colored in!'
  celebrate()
}
function reset() {
  view.full = false
  ctx.clearRect(0, 0, W, H)
  view.probe = coverage()
  fill.querySelector('span').textContent = 'Color it all'
  fill.title = 'Color it all'
  fill.setAttribute('aria-label', fill.title)
  get('.nudge').hidden = false
  crayon.removeAttribute('hidden')
  point(.64 * W, .54 * H)
}
function cancelStroke() {
  cancelAnimationFrame(frame)
  automatic = null
  pointer = null
}
function finishStroke() {
  if (!automatic) return
  const complete = automatic.complete
  if (complete) {
    ctx.fillStyle = brush
    ctx.fillRect(0, 0, W, H)
    done()
  } else {
    const { route } = automatic
    route.slice(1).forEach((b, i) => stroke(route[i], b))
  }
  cancelStroke()
}
// Lay the wax down along the crayon's actual path, including frames
// skipped on slower devices. The last pass tidies the paper edges.
function scribble(complete, animate) {
  cancelStroke()
  const route = []
  for (let i = 0; i < (complete ? 19 : 11); i++) {
    const x = i % 2 ? W + 24 : -24
    route.push({ x, y: i * 78 - 95 - x * .33 + Math.sin(i * 3.9) * 16 })
  }
  if (!complete) route.push({ x: W * .72, y: H * .525 })
  automatic = { route, complete }
  if (!animate || !moving()) return finishStroke()
  let start, step = 0, a = route[0]
  function tick(t) {
    start ??= t
    const p = (t - start) / (complete ? 106 : 96)
    if (p >= route.length - 1) return finishStroke()
    while (step < Math.floor(p)) {
      stroke(a, route[++step])
      a = route[step]
    }
    const u = route[step], v = route[step + 1]
    const b = {
      x: u.x + (v.x - u.x) * (p - step),
      y: u.y + (v.y - u.y) * (p - step),
    }
    stroke(a, b)
    a = b
    frame = requestAnimationFrame(tick)
  }
  frame = requestAnimationFrame(tick)
}
// Wait for the new request. Decoding an image while its previous request
// is being replaced can reject even when the new picture loads.
function load(image, src) {
  return new Promise((resolve, reject) => {
    image.onload = resolve
    image.onerror = reject
    image.src = src
    if (image.complete && image.naturalWidth) resolve()
  })
}
function changeSheet(i, animate = true) {
  cancelStroke()
  const token = ++revision
  const next = (i + sheets.length) % sheets.length
  const first = index < 0
  if (!first && brush) {
    // Keep each sample's work only for this visit.
    const copy = document.createElement('canvas')
    copy.width = W
    copy.height = H
    copy.getContext('2d').drawImage(canvas, 0, 0)
    pages.set(index, { ...view, copy })
  }
  brush = null
  fill.disabled = get('.erase').disabled = true
  pad.classList.remove('active')
  index = next
  const link = sheets[next]
  const [outline, color] = link.querySelectorAll('img')
  const saved = pages.get(next)
  view = { name: link.querySelector('h3').textContent, full: false }
  line.alt = outline.alt
  status.textContent = view.name + ', page ' + (next + 1) + ' of ' +
    sheets.length
  reset()
  if (!first) {
    play(get('.stack'), [
      { transform: 'translateY(-12px) rotate(-6deg) scale(.96)' },
      { transform: 'rotate(3deg)' },
    ], 420)
  }
  Promise.all([load(line, outline.src), load(peek, color.src)]).then(() => {
    if (token !== revision) return
    brush = ctx.createPattern(peek, 'no-repeat')
    brush.setTransform(
      new DOMMatrix().scale(W / peek.naturalWidth, H / peek.naturalHeight),
    )
    ctx.strokeStyle = brush
    ctx.lineCap = 'round'
    fill.disabled = get('.erase').disabled = false
    pad.classList.add('active')
    if (saved) {
      ctx.drawImage(saved.copy, 0, 0)
      pages.delete(index)
      view.probe = saved.probe
      view.full = saved.full
      if (view.full) {
        crayon.setAttribute('hidden', '')
        get('.nudge').hidden = true
        fill.querySelector('span').textContent = 'Replay'
        fill.title = 'Replay coloring'
        fill.setAttribute('aria-label', fill.title)
      }
    } else if (first) {
      scribble(false, animate)
    } else {
      point(W * .6, H * .55)
    }
  }).catch(() => {
    if (token !== revision) return
    status.textContent = 'This picture couldn’t load. Try another page.'
  })
}
get('.prev-sheet').onclick = () => changeSheet(index - 1)
get('.next-sheet').onclick = () => changeSheet(index + 1)
get('.erase').onclick = () => {
  if (!brush) return
  cancelStroke()
  reset()
  status.textContent = 'Colors cleared. Rub the picture to color it.'
}
fill.onclick = () => {
  if (!brush) return
  if (view.full) reset()
  get('.nudge').hidden = true
  scribble(true, true)
}
all('[data-index]').forEach((link) =>
  link.onclick = (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    changeSheet(Number(link.dataset.index))
    get('.easel').scrollIntoView({
      block: 'center',
      behavior: moving() ? 'smooth' : 'instant',
    })
    get('.next-sheet').focus({ preventScroll: true })
  }
)
function coords(e) {
  return {
    x: e.offsetX / pad.clientWidth * W,
    y: e.offsetY / pad.clientHeight * H,
  }
}
pad.addEventListener('pointerdown', (e) => {
  if (!brush || !e.isPrimary || e.button !== 0 || view.full) return
  cancelStroke()
  pad.setPointerCapture(e.pointerId)
  pointer = { id: e.pointerId, at: coords(e) }
  if (!get('.nudge').hidden) status.textContent = 'Coloring ' + view.name
  stroke(pointer.at, pointer.at, 162)
  get('.nudge').hidden = true
})
pad.addEventListener('pointermove', (e) => {
  if (!brush || view.full || automatic) return
  const b = coords(e)
  if (pointer?.id === e.pointerId) {
    stroke(pointer.at, b, 162)
    pointer.at = b
  } else if (e.pointerType === 'mouse') point(b.x, b.y)
})
pad.addEventListener('lostpointercapture', (e) => {
  if (pointer?.id !== e.pointerId) return
  pointer = null
  const data = view.probe.getImageData(0, 0, 24, 36).data
  let total = 0
  for (let i = 3; i < data.length; i += 4) total += data[i]
  if (total > 255 * 24 * 36 * .955) {
    ctx.fillStyle = brush
    ctx.fillRect(0, 0, W, H)
    done()
  }
})
page.classList.add('started')
setMotion(reduced.matches)
changeSheet(0, matchMedia('(min-width: 801px)').matches)
