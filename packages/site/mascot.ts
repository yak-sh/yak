// The yak at work (T-139963): a short loop of the yaks.app yak for each thing
// the platform can be seen doing, shown at 40 px beside the words that say it,
// in place of a spinner or a pulsing line. The words stay the status a screen
// reader reads, so the picture is decorative (alt=""), and a person who asks
// for less motion sees each loop's first frame.
//
// The files are static/mascot/<pose>.webp and <pose>-still.webp, each at 40,
// 80 and 120 px (`-1x`, none, `-3x`), so a screen of any density gets one it
// shows pixel for pixel. A new round of drawings replaces them in place.
//
// While the Operator waits for the person, the yak sits on the new chat's
// greeting at 128 px and now and then does something small (T-141047): his
// rest frame is static/mascot/idle-rest-128.webp and each loop
// idle-<loop>-128.webp, at 128, 256 and 384 px. static/idle.js plays them.
// Seated at rest, he is yaks.app's mark (T-144354): the header and footer of
// every page, the dashboard's and the Operator's corner, and, drawn from the
// same frame, the icons, the link preview (og.svg) and the connector's tile
// (connector.svg). Beside the Operator's message box he shows what it is
// doing (T-144829, `MOVES`), and once it rests, what its helpers are
// (@yaks/session/now `showing`).

import type { ReactNode } from 'react'
import { createElement as h } from 'react'
import { Loading } from '@yaks/ui/parts'
import { MOVES as MOVING } from '@yaks/ui/interaction'

/** What the yak can be seen doing. */
export type Pose =
  | 'typing'
  | 'thinking'
  | 'calculating'
  | 'checking'
  | 'searching'

/** The srcset of one of the yak's files, `name` under `base`. */
let srcset = (name: string, base: string): string =>
  [['-1x', '1x'], ['', '2x'], ['-3x', '3x']]
    .map(([file, density]) => `${base}/mascot/${name}${file}.webp ${density}`)
    .join(', ')

/** The yak doing `pose`, the kit's mark of something at work (@yaks/ui
 * `Loading.Mark`), its files under `base` (the apex's address on a page
 * served from another host, '' on the apex). */
export let Yak = (
  { pose, base = '' }: { pose: Pose; base?: string },
): ReactNode =>
  h(
    Loading.Mark,
    { 'data-pose': pose },
    h(
      'picture',
      null,
      h('source', {
        media: '(prefers-reduced-motion: reduce)',
        srcset: srcset(`${pose}-still`, base),
      }),
      h(Loading.Image, {
        src: `${base}/mascot/${pose}.webp`,
        srcset: srcset(pose, base),
        width: 40,
        height: 40,
        alt: '',
      }),
    ),
  )

/** What the yak does now and then while he waits, each loop this many ms,
 * starting and ending on his rest frame so one follows another seamlessly. */
export let IDLE = {
  glance: 3370,
  ears: 2070,
  tail: 2380,
  stretch: 2250,
  lick: 2070,
  doze: 3550,
} satisfies Record<string, number>

/** What the Operator can be doing, as the waiting yak shows it. */
export type Doing = 'idle' | 'thinking' | 'tool' | 'writing' | 'done' | 'failed'

/** What the yak beside the Operator's box does for what it is doing: the
 * pose he holds while it thinks (his light bulb), calls a tool (checking his
 * list) or writes (typing), and the loop he plays once as it finishes (a
 * stretch) or fails (his head droops, dozing). Idle, he waits as anywhere
 * else. */
export let MOVES: Record<
  Exclude<Doing, 'idle'>,
  { pose: Pose } | { loop: keyof typeof IDLE }
> = {
  thinking: { pose: 'thinking' },
  tool: { pose: 'checking' },
  writing: { pose: 'typing' },
  done: { loop: 'stretch' },
  failed: { loop: 'doze' },
}

/** The yak waiting, `size` px across, with `className`: at rest, and with
 * static/idle.js every several seconds one of his loops (`IDLE`), or while a
 * page names one in his `data-pose`, that pose. He is yaks.app's mark
 * wherever a page shows it (T-144354). He moves by himself (@yaks/ui
 * `MOVES`), so his loops neither keep the page again nor time a press. */
export let Idle = ({ className, base = '', size = 128 }: {
  className?: string
  base?: string
  size?: number
}): ReactNode =>
  h('img', {
    className,
    src: `${base}/mascot/idle-rest-128.webp`,
    srcSet: srcset('idle-rest-128', base),
    width: size,
    height: size,
    alt: '',
    'data-idle': Object.entries(IDLE).map(([loop, ms]) => `${loop}:${ms}`)
      .join(' '),
    [MOVING]: '',
  })

/** yaks.app's mark and name, as its sidebar heads with them
 * (@yaks/dashboard/Sidebar). */
export let brand = (base: string): { mark: ReactNode; name: string } => ({
  mark: h(Idle, { className: 'Sidebar_Mark', base, size: 36 }),
  name: 'yaks.app',
})
