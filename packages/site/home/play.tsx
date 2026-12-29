/** @jsxImportSource react */
// A game a landing page opens with, played in place: its picture at once,
// with the button that starts it, and under it, once it is started, the way
// to stop and the way to the box that makes one. As drawn it is a picture and
// a link to the game; game.js starts the game here instead.
import type { ReactElement } from 'react'
import { Button } from '@yaks/ui'
import type { Copy } from './words.ts'

/** A game played in place: its name, where it is live, a picture of it, and
 * whether it says when its player can first move (game.js `READY`). Without
 * `ready` no wait is counted, since every one would read as given up. */
export type Playable = {
  name: string
  at: string
  ready?: boolean
  poster: { src: string; width: number; height: number }
}

export let Play = (
  { copy, play }: { copy: Copy; play: Playable },
): ReactElement => (
  <div
    className='Home_Play'
    data-play={play.at}
    data-play-name={play.name}
    data-play-ready={play.ready ? '' : undefined}
  >
    <div className='Home_PlayView' data-play-view=''>
      <img
        className='Home_PlayPoster'
        {...play.poster}
        alt=''
        fetchPriority='high'
      />
      <div className='Home_PlayStart' data-play-start=''>
        <Button
          className='Home_PlayGo'
          mod='go'
          href={play.at}
          data-play-go=''
          {...copy.text('home.play.go')}
        />
        <span
          className='Home_PlayNote'
          data-play-note=''
          {...copy.text('home.play.note')}
        />
        <span
          className='Home_PlayNote'
          data-play-loading=''
          role='status'
          hidden
          {...copy.text('home.play.loading')}
        />
      </div>
    </div>
    <div className='Home_PlayBar' data-play-bar='' hidden>
      <Button
        type='button'
        mod='quiet'
        data-play-stop=''
        {...copy.text('home.play.stop')}
      />
      <Button
        mod='go'
        href='#say'
        data-play-own=''
        {...copy.text('home.play.own')}
      />
    </div>
  </div>
)
