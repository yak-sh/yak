/** @jsxImportSource react */
// A game a landing page opens with: its picture at once, a silent clip of it
// played over that (game.js), and the button that opens the game as its own
// page.
import type { ReactElement } from 'react'
import { Button } from '@yaks/ui'
import type { Copy } from './words.ts'

/** A game to play: where it is live, a picture of it, and a clip of it with no
 * sound. */
export type Playable = {
  at: string
  clip: string
  poster: { src: string; width: number; height: number }
}

export let Play = (
  { copy, play }: { copy: Copy; play: Playable },
): ReactElement => (
  <div className='Home_Play' data-play=''>
    <img
      className='Home_PlayPoster'
      {...play.poster}
      alt=''
      fetchPriority='high'
    />
    <video
      className='Home_PlayPoster'
      data-play-clip={play.clip}
      aria-hidden='true'
      preload='none'
      playsInline
      loop
      tabIndex={-1}
    />
    <div className='Home_PlayStart'>
      <Button
        className='Home_PlayGo'
        mod='go'
        href={play.at}
        target='_self'
        data-play-go=''
        {...copy.text('home.play.go')}
      />
      <span className='Home_PlayNote' {...copy.text('home.play.note')} />
    </div>
  </div>
)
