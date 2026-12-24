// The gaming clubs landing page's demo (site/clubs.tsx): a club's site in the
// demo space, a conversation with a turn for each feature the page tells, and
// the pictures beside them. Its picture is a capture of the live site, kept in
// the home app's files, taken again with `yak admin browse
// https://yourname.yaks.app/game-night/ --width 1280 --height 900
// --touch=false --stranger` and sent up with `yak admin upload yak/home`.
import { url } from '@yaks/platform/host'
import {
  built,
  buyDomain,
  type Demo,
  live,
  type Scene,
  them,
  you,
} from './demos.ts'
import type { Feature } from './parts.ts'

/** What the clubs page tells, in order. */
export const CLUB_FEATURES: Feature[] = [
  'build',
  'change',
  'email',
  'team',
  'helper',
  'domain',
]

let club = {
  slug: 'game-night',
  shot: {
    src: url(
      {},
      '/home/api/blob/0ed0d170a2eedd5cd3dc9ea3c1cc051c33a6dda3e2560783a6fa54827acf326a/614ef5b44a4d772adfb3704f5faeb5c11e79c55b84fc320de5492bd9eba1a4d8',
    ),
    width: 1280,
    height: 900,
  },
}

/** The club's site the page's phone shows, a turn for each of
 * `CLUB_FEATURES`. */
export const CLUB_DEMOS: Demo[] = [
  {
    slug: 'game-night',
    name: 'Game club',
    turn: [
      [
        you(
          'Make a site for our Tuesday board game club, with the next game night, seats to sign up for and a leaderboard',
        ),
        built('Here’s your club’s site.', club),
      ],
      [
        you('add a backgammon table with four seats'),
        them('Done. Backgammon is table 6.'),
      ],
      [
        you('let people sign up for an email about each game night'),
        them('Done. Every email has an unsubscribe link.'),
      ],
      [
        you('let Mara and Theo enter the scores'),
        them('Invited. They sign in with a code by email.'),
      ],
      [
        you('answer newcomers’ questions about the club'),
        them('Done. A helper answers from your club’s page.'),
      ],
      [
        you('put the club at tuesdaytable.example'),
        buyDomain,
        you('I bought it and chose the club'),
        live('tuesdaytable.example'),
      ],
    ],
  },
]

/** The club's pictures: its mail, what a newcomer asks and its address. */
export const CLUB_SCENES: Record<string, Scene> = {
  'game-night': {
    domain: 'tuesdaytable.example',
    letter: [
      'Game night on Tuesday',
      'We play Tuesday at 7 in the Juniper Room. Pick a table on the club’s page.',
    ],
    mail: ['Last week’s results', 'results.csv'],
    ask: [
      'Can I bring my kids?',
      'Yes. Beginners and families are welcome, every Tuesday at 7.',
    ],
  },
}
