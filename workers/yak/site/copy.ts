// The site's words: the home app's copy (apps/home/copy.json), which this
// Worker bundles and hands to the site's pages (@yaks/site/copy).
import { type Copy, parse } from '@yaks/copy'
import file from '../../../apps/home/copy.json' with { type: 'json' }

export { said, worded } from '@yaks/site/copy'

/** The home app's copy, as committed. */
export let COPY: Copy = parse(JSON.stringify(file), 'apps/home/copy.json')
