// Keep the congregation's accent, with enough contrast for action text and
// the kit's filled buttons in both color schemes. Typography stays uniform.
let rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
let mix = (a, b, amount) =>
  '#' +
  rgb(a).map((v, i) =>
    Math.round(v + (rgb(b)[i] - v) * amount).toString(16).padStart(2, '0')
  ).join('')
let light = (hex) =>
  rgb(hex).reduce((total, v, i) => {
    let n = v / 255
    let linear = n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4
    return total + linear * [.2126, .7152, .0722][i]
  }, 0)
let contrast = (a, b) => {
  let pair = [light(a), light(b)].sort((x, y) => y - x)
  return (pair[0] + .05) / (pair[1] + .05)
}
let adjust = (accent, toward, background) => {
  let value = accent
  for (let i = 1; i <= 10 && contrast(value, background) < 6; i++) {
    value = mix(accent, toward, i / 10)
  }
  return value
}
let last
export let theme = (church) => {
  let accent = /^#[0-9a-f]{6}$/i.test(church?.accent || '')
    ? church.accent
    : '#2f5d50'
  if (accent == last) return
  last = accent
  let root = document.documentElement.style
  root.setProperty('--church-action', adjust(accent, '#121f18', '#e9eeeb'))
  root.setProperty(
    '--church-action-dark',
    adjust(mix(accent, '#ffffff', .62), '#ffffff', '#242d28'),
  )
}
