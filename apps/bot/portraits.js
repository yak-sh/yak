// Each operator sits for a portrait with a tool of the trade.
let paper = '#fffaf0'
let ink = '#142d39'
let star = (x, y, scale = 1) =>
  `<path transform="translate(${x} ${y}) scale(${scale})" fill="${paper}" stroke-width="2" d="M0-12Q1-1 10 0 1 1 0 12-1 1-10 0-1-1 0-12Z"/>`

let crayon = (x, angle, color) => `
  <g fill="${color}" transform="translate(${x} 134) rotate(${angle})">
    <path d="M0 0v-56l6-14 6 14V0Z"/>
    <path d="M0-57h12M0-49h12M0-21h12" fill="none" stroke-width="2"/>
  </g>`

let props = {
  taskmaster: `
    <g transform="translate(205 68) rotate(13)">
      <rect width="59" height="82" rx="6" fill="#b86743"/>
      <rect x="5" y="6" width="49" height="70" rx="3" fill="${paper}" stroke-width="2"/>
      <rect x="16" y="-4" width="27" height="14" fill="#84babc" rx="3"/>
      <path d="m11 24 4 4 7-9m-11 22 4 4 7-9m-11 22 4 4 7-9" stroke="#28705d" fill="none"/>
      <path d="M29 25h15m-15 17h15m-15 17h15" stroke-width="2"/>
    </g>`,
  printbound: `
    <g transform="translate(177 103) rotate(-14)">
      <path d="M0 5q23-4 44 7 14-9 43-5v54H0Z" fill="${paper}"/>
      <path d="M-4 10q26 0 48 10 23-8 48-7v52H-4Z" fill="#ff805a"/>
      <path d="M44 20v40M5 20l25 6m-25 2 15 3" fill="none" stroke-width="2"/>
      ${star(69, 38, .84)}
    </g>`,
  crayonbloom: `
    ${crayon(210, -13, '#6eb4f5')}${crayon(218, 4, '#f9c657')}${
    crayon(230, 22, '#ff6d41')
  }
    <path d="M197 111h55l-6 44h-44Z" fill="#72c6b7"/>
    <path d="m208 121 15 9 17-9" fill="none"/>`,
  yaks: `
    <path d="M170 86h101l-15 65h-98Z" fill="#fff9e6"/>
    <path d="m211 104-10 9 8 8m24-17 8 9-10 8m-6-19-10 23" fill="none"/>`,
  mossvale: `
    <path d="m198 87 30-14 30 14v40l-30 16-30-16Z" fill="#be8251"/>
    <path d="m198 87 30 14 30-14m-30 14v42" fill="none"/>
    <path d="m198 87 30-14 30 14v15l-10 5v-6l-11 5v9l-9 4-8-4v-8l-13-6v7l-9-5Z" fill="#66bd72"/>
    <path d="m198 87 30 14 30-14m-30 14v18" fill="none"/>`,
  marketing: `
    <g transform="translate(189 89) rotate(-17)">
      <rect x="6" y="19" width="17" height="39" rx="6" fill="#fcbb4f"/>
      <path d="M3 0h21l42-17v66L24 31H3Q-6 15 3 0Z" fill="${paper}"/>
      <rect y="-1" width="22" height="33" rx="5" fill="#fc856d"/>
      <ellipse cx="66" cy="16" rx="9" ry="33" fill="#ff9464"/>
      <path d="m85 0 7-5m-7 19h12m-12 13 9 6"/>
    </g>`,
  security: `
    <path d="M220 69q14 10 34 12v24q-3 25-34 40-31-15-34-40V81q20-2 34-12Z" fill="#5276b8"/>
    <path d="m204 103 11 12 21-22" stroke="${paper}" stroke-width="7" fill="none"/>`,
}

let hats = {
  taskmaster:
    `<path d="M143 36V18"/><circle cx="143" cy="13" r="7" fill="#ff8254"/>`,
  printbound:
    `<path d="M94 45q15-24 35-26l12-9 4 9q23-4 45 14l-42 8Z" fill="#356a85"/>`,
  crayonbloom: `<path d="M171 38q-4-19 10-21 3 14-10 21" fill="#6ea680"/>
    <path d="M187 32c-11-16 11-25 12-8 14-8 20 11 5 12 11 9-1 21-12 9-8 13-21-1-12-8q-9-4 7-5Z" fill="#fffcf0"/>
    <circle cx="193" cy="34" r="6" fill="#f8c657"/>`,
  mossvale:
    `<path d="M143 34Q115 33 115 11q25-2 28 23 5-27 28-24-4 22-28 24" fill="#5db773"/>`,
  marketing:
    `<path d="m129 36-6-17m36 17 6-17"/><circle cx="122" cy="16" r="6"/><circle cx="166" cy="16" r="6"/>`,
}

export let portrait = ({ id, color }) => `
  <svg class="Portrait" aria-hidden="true" viewBox="0 0 320 144" fill="${color}" stroke="${ink}" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">
    ${star(53, 60)}${star(269, 52, .78)}${star(74, 104, .6)}
    <path d="m222 36 5-9m6 14 10-3m-170-1-5-5" stroke-width="2.5"/>
    <path d="M80 156q4-40 47-42h37q44 4 46 42Z"/>
    <rect x="121" y="110" width="45" height="17" rx="6" fill="#76888a"/>
    <g transform="rotate(${id == 'printbound' ? 6 : -5} 143 81)">
      <rect x="72" y="62" width="143" height="38" rx="13"/>
      <rect x="83" y="32" width="121" height="88" rx="34"/>
      <path d="M90 94q100 44 110-35 10 60-38 58h-42q-24-2-30-23" stroke="none" fill="${ink}" opacity=".13"/>
      <rect x="97" y="51" width="96" height="56" rx="26" fill="${ink}"/>
      <path d="M97 53q7-11 21-13" fill="none" stroke="${paper}" stroke-width="4"/>
      <path d="M125 71v9m41-9v9" stroke="${paper}" stroke-width="9"/>
      <path d="M138 88q7 10 15 0" fill="none" stroke="${paper}"/>
      <path d="M109 85h6m60 0h6" stroke="#ff986f" stroke-width="4"/>
      ${hats[id] ?? hats.taskmaster}
    </g>
    ${props[id]}
    <g transform="translate(237 116) rotate(-9)">
      <rect width="27" height="14" rx="7"/><rect x="-4" y="13" width="30" height="14" rx="7"/>
    </g>
  </svg>`
