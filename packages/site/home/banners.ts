// The banners drawn from the home page's scene (banner.tsx), one per place a
// picture of it stands. Each site's size, limit and what it covers were read
// in December 2026; bin/banner.ts --guides draws them over the picture.
import { PITCH } from '@yaks/platform/names'
import type { Banner } from './banner.tsx'

let pitch = PITCH.replace(/\.$/, '')

// X's header: 1500 x 500, shown 3:1. The profile picture covers the lower
// left (about x 35-401, y 312-500 on a desktop), and a phone may hide up to
// 60 px at the top and the bottom.
let x: Banner = {
  size: [1500, 500],
  bytes: 2_000_000,
  seat: [218, 436],
  unit: .8,
  sun: [1090, 262],
  moon: [1150, 150],
  clouds: [[360, 150, 330, 44], [820, 108, 250, 36], [1300, 190, 300, 40]],
  birds: [700, 200, 1.6],
  cover: [[35, 312, 366, 188], [0, 0, 1500, 60], [0, 440, 1500, 60]],
  safe: [420, 60, 860, 380],
}

// YouTube's channel banner: 2560 x 1440, at most 6 MB. A television shows all
// of it, a desktop a strip 423 tall across the middle, and a phone the middle
// 1546 x 423 of that, which is all that shows everywhere.
let youtube: Banner = {
  size: [2560, 1440],
  bytes: 6_000_000,
  seat: [560, 900],
  unit: 1.05,
  sun: [1760, 600],
  moon: [1850, 585],
  clouds: [
    [900, 600, 300, 40],
    [1360, 566, 240, 34],
    [2250, 590, 380, 46],
    [300, 330, 560, 66],
    [1500, 250, 640, 70],
    [2200, 110, 520, 62],
    [900, 80, 460, 58],
  ],
  birds: [1180, 650, 1.6],
  cover: [[0, 0, 2560, 508], [0, 931, 2560, 509]],
  safe: [507, 508, 1546, 423],
}

// Facebook's page cover: shown 820 x 312 on a desktop and 640 x 360 on a
// phone, so it is drawn 820 x 360 at twice the size; a desktop cuts 96 px
// from the top and the bottom of this, a phone 360 px from each side. The
// profile picture stands at the lower left.
let facebook: Banner = {
  size: [1640, 720],
  seat: [300, 590],
  unit: 1.15,
  sun: [1130, 330],
  moon: [1180, 210],
  clouds: [[520, 200, 360, 48], [900, 130, 280, 40], [1360, 250, 340, 44]],
  birds: [780, 280, 1.8],
  cover: [
    [0, 0, 360, 720],
    [1280, 0, 360, 720],
    [0, 0, 1640, 96],
    [0, 624, 1640, 96],
  ],
  safe: [360, 96, 920, 528],
}

export const BANNERS: Record<string, Banner> = {
  x,
  'x-words': {
    ...x,
    words: { title: pitch, at: [430, 150], size: 62, width: 600 },
    clouds: [[1300, 150, 300, 40], [760, 96, 240, 32]],
    birds: [1250, 250, 1.6],
  },
  'x-night': { ...x, night: true },
  youtube,
  'youtube-words': {
    ...youtube,
    words: { title: pitch, at: [540, 530], size: 84, width: 800 },
    clouds: youtube.clouds!.slice(1),
    birds: [1480, 690, 1.6],
  },
  'youtube-night': { ...youtube, night: true },
  facebook,
  'facebook-words': {
    ...facebook,
    words: { title: pitch, at: [390, 160], size: 70, width: 700 },
    clouds: [[1040, 120, 260, 36], [1420, 230, 300, 40]],
    birds: [1210, 240, 1.8],
  },
  'facebook-night': { ...facebook, night: true },
}
