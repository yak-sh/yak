/** @jsxImportSource react */
// The landing page for people who run a gaming club: the home page's story
// (home.tsx `Told`) with its own words under `clubs` in the copy, its own demo
// and the features a club needs (@yaks/platform/home `CLUBS`).
import { CLUBS } from '@yaks/platform/home'
import { Told } from './home.tsx'

/** Where the page lives. */
export let PATH = '/clubs'

export let Clubs = () => <Told copy='clubs' path={PATH} landing={CLUBS} />
