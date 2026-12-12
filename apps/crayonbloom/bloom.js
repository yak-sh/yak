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
page.classList.add('started')
