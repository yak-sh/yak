/** @jsxImportSource react */
// The landing page for people who would make a game to play with their
// friends: the home page's story (home.tsx `Told`) with its own words under
// `games` in the copy, its own demos and the features a game needs
// (@yaks/site/home `GAMES`).
import { GAMES } from '../home/mod.tsx'
import { Told } from './home.tsx'

/** Where the page lives. */
export let PATH = '/games'

export let Games = () => <Told copy='games' path={PATH} landing={GAMES} />
