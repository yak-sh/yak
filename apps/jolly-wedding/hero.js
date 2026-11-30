const hero = document.querySelector('#hero')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let frame

function paint() {
  frame = undefined
  const progress = motion.matches
    ? 0
    : Math.max(0, -hero.getBoundingClientRect().top / innerHeight)
  hero.style.setProperty('--scroll', Math.min(progress, 2))
}

function schedule() {
  frame ??= requestAnimationFrame(paint)
}

addEventListener('scroll', schedule, { passive: true })
addEventListener('resize', schedule)
motion.addEventListener('change', schedule)
paint()
