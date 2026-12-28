// A letter, all the way in, through the whole kernel (T-33687): the runtime's own email
// door hands the message to `email()` (index.ts), which files it in the store
// its address named (mail-arrivals.ts). The probe posts raw RFC 5322 the way Cloudflare
// hands one over — the envelope on the query string, the letter in the body —
// so what is exercised here is the whole path, address to row.
//
// The rules this holds:
//   an app's address    `<space>.<app>@yaks.app` lands in that app's store
//   the home app        `<space>@yaks.app` lands in the space's front page
//   a stranger's word    the letter is data — `mail.from` is a property, the
//                        writer is nobody, and an unsigned letter is recorded
//                        with `verified: false` rather than dropped
//   attachments          filed where a page's upload is, hung off the letter
//   a former address     a rename moves the app, and the address it left still
//                        lands in it — the move its hostname follows
//   nobody home          refused, so the sender is told, and nothing written
//
// A page subscribed to its own store hears the letter arrive: that is a
// socket, and socket_workerd_test.ts's.
import { assertEquals, assertStringIncludes } from '@std/assert'
import { test, until } from '@yaks/testing'
import { monthOf } from '@yaks/billing/meter'
import { client, connector, kernel, meta, seed, unique } from './probe.ts'
import {
  arrives,
  letters,
  rfc822,
} from '../../packages/cloudflare-mail/testing.ts'

type Row = {
  kind: string
  entity: { eid: string }
  doc: { title: string; body?: string }
  mail: { from: string; to: string; at: string; verified?: boolean | null }
  attachment: { mime: string; name: string }
}

// Three eids a test writes at, so a letter it wrote can be read back whole.
let ANA = 'c0000000-0000-4000-8000-000000000003'
let FIRST = 'd0000000-0000-4000-8000-000000000004'
let SECOND = 'd0000000-0000-4000-8000-000000000005'

// A signed letter, as the receiving MTA hands one over: the verdict is a
// header it wrote, and the parser's own words are what a person reads.
let signed = (dkim: 'pass' | 'fail') =>
  `mx.cloudflare.net; dkim=${dkim} header.i=@books.example; spf=pass`

test('a letter lands in the app its address named', async () => {
  let k = await kernel()
  let jeff24 = unique('jeff24')
  let them = await seed(k, [{ slug: jeff24, apps: ['recipes', 'garden'] }])
  try {
    // One letter, to the app's own address. The envelope sender is a relay's
    // bounce address, as it is in life; the author is the From header.
    let landed = await arrives(k, {
      from: 'bounces@relay.example',
      to: `${jeff24}.recipes@yaks.app`,
      raw: rfc822({
        From: 'Ana <ana@books.example>',
        To: `${jeff24}.recipes@yaks.app`,
        Subject: 'Bring a dish',
        Date: 'Tue, 27 Aug 2024 08:49:44 -0700',
        'Authentication-Results': signed('pass'),
        'Content-Type': 'text/plain; charset="utf-8"',
      }, 'Potluck Friday. Bring a dish.'),
    })
    assertEquals(landed.status, 200)

    let [letter] = await client(k, `${jeff24}.yaks.app`, 'recipes', them.cookie)
      .get('.mail&?doc') as unknown as Row[]
    assertEquals(letter.kind, 'mail')
    assertEquals(letter.doc.title, 'Bring a dish')
    assertEquals(letter.doc.body, 'Potluck Friday. Bring a dish.')
    assertEquals(letter.mail.from, 'ana@books.example')
    assertEquals(letter.mail.to, `${jeff24}.recipes@yaks.app`)
    assertEquals(letter.mail.at, '2024-08-27T15:49:44.000Z')
    assertEquals(letter.mail.verified, true)

    // Nobody wrote it: the sender is a property and never an actor, so a letter
    // cannot put words in a member's mouth.
    let [byline] = await client(k, `${jeff24}.yaks.app`, 'recipes', them.cookie)
      .get('.mail&.created') as unknown as { created: { by: unknown } }[]
    assertEquals(byline.created.by, undefined)

    // The other app in the space has its own address and its own store: the
    // letter above is nowhere in it.
    let garden = client(k, `${jeff24}.yaks.app`, 'garden', them.cookie)
    assertEquals(await garden.get('.mail'), [])
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff24}.garden@yaks.app`,
        raw: rfc822({ Subject: 'Tomatoes are in' }, 'Come and take some.'),
      })).status,
      200,
    )
    let [tomatoes] = await garden.get('.mail&?doc') as unknown as Row[]
    assertEquals(tomatoes.doc.title, 'Tomatoes are in')
    // No `Authentication-Results` at all: nobody checked, which is not the
    // same as a check that failed, so the property is left unwritten — absent on
    // the row, where a failed check is false.
    assertEquals(tomatoes.mail.verified, undefined)

    // The space's own name is its front page's address — the app it made its
    // front page, since being the first app claims nothing (apps.ts).
    await connector(k, them.cookie)
      .tool('app_set', { space: jeff24, app: 'recipes', home: true })
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff24}@yaks.app`,
        raw: rfc822({ Subject: 'To the front page' }, 'Hello in there.'),
      })).status,
      200,
    )
    let titles = (rows: Row[]) => rows.map((r) => r.doc.title).sort()
    let recipes = client(k, `${jeff24}.yaks.app`, 'recipes', them.cookie)
    await until(
      async () =>
        titles(await recipes.get('.mail&?doc') as unknown as Row[]).includes(
          'To the front page',
        ),
      { timeout: 15_000 },
    )

    // An unsigned letter is recorded, not dropped: the verdict rides the row
    // and the reader decides what it is worth.
    assertEquals(
      (await arrives(k, {
        from: 'spoof@relay.example',
        to: `${jeff24}.recipes@yaks.app`,
        raw: rfc822({
          From: 'Ana <ana@books.example>',
          Subject: 'Nobody signed for this',
          'Authentication-Results': signed('fail'),
        }, 'Wire me money.'),
      })).status,
      200,
    )
    let unsigned = await recipes
      .get('.mail.verified=0&?doc') as unknown as Row[]
    assertEquals(titles(unsigned), ['Nobody signed for this'])

    // An attachment is filed where a page's upload is (apps.ts `filed`) and
    // hung off the letter, so a reader finds it from the letter.
    await connector(k, them.cookie).tool('app_set', {
      space: jeff24,
      app: 'recipes',
      access: 'private',
    })
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff24}.recipes@yaks.app`,
        raw: rfc822(
          {
            Subject: 'The list',
            'Content-Type': 'multipart/mixed; boundary="b1"',
          },
          [
            '--b1',
            'Content-Type: text/plain',
            '',
            'It is attached.',
            '--b1',
            'Content-Type: text/csv',
            'Content-Disposition: attachment; filename="list.csv"',
            'Content-Transfer-Encoding: base64',
            '',
            btoa('dish,who\nsoup,ana\n'),
            '--b1--',
            '',
          ].join('\r\n'),
        ),
      })).status,
      200,
    )
    let file = await until(async () => {
      let [row] = await recipes.get('.attachment') as unknown as Row[]
      return row
    }, { timeout: 15_000 })
    assertEquals(file.attachment.name, 'list.csv')
    assertEquals(file.attachment.mime, 'text/csv')
    let [held] = await recipes
      .get('.doc.title="The list"&.doc') as unknown as Row[]
    assertEquals(held.doc.body, 'It is attached.')
    let links = await recipes.get(
      '.edge.from=' + held.entity.eid,
    ) as unknown as { edge: { to: string } }[]
    assertEquals(links.map((l) => l.edge.to), [file.entity.eid])
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff24}.recipes@yaks.app`,
        raw: rfc822(
          {
            Subject: 'Unnamed attachment',
            'Content-Type': 'multipart/mixed; boundary="b2"',
          },
          [
            '--b2',
            'Content-Type: application/octet-stream',
            'Content-Disposition: attachment',
            'Content-Transfer-Encoding: base64',
            '',
            btoa('unnamed bytes'),
            '--b2--',
            '',
          ].join('\r\n'),
        ),
      })).status,
      200,
    )
  } finally {
    await k.stop()
  }
})

// A letter to the space from someone who does not write in it is filed in
// the front page as any letter is, and, where its domain vouches for it
// (DMARC) and no machine wrote it, answered in its thread by the space's
// guest helper, from the space's address; anything else is only filed.
test("a stranger's vouched letter to the space is filed in its front page and answered by its guest helper", async () => {
  let k = await kernel()
  let slug = unique('town')
  let them = await seed(k, [{ slug, apps: ['notices'] }])
  try {
    await connector(k, them.cookie)
      .tool('app_set', { space: slug, app: 'notices', home: true })
    let write = async (from: string, subject: string, head = {}) =>
      assertEquals(
        (await arrives(k, {
          from,
          to: `${slug}@yaks.app`,
          raw: rfc822({ From: from, Subject: subject, ...head }, 'Hello?'),
        })).status,
        200,
      )
    let vouched = (domain: string) => ({
      'Authentication-Results':
        `mx.cloudflare.net; dmarc=pass header.from=${domain}; dkim=pass`,
    })
    await write(
      'cal@township.example',
      'When is the meeting?',
      vouched('township.example'),
    )
    await write('bob@spoof.example', 'Unvouched question')
    await write('noreply@robots.example', 'Out of office', {
      ...vouched('robots.example'),
      'Auto-Submitted': 'auto-replied',
    })
    let notices = client(k, `${slug}.yaks.app`, 'notices', them.cookie)
    let filed = await until(async () => {
      let rows = await notices.get('.mail&?doc') as unknown as Row[]
      return rows.length == 3 ? rows.map((r) => r.doc.title).sort() : null
    }, { timeout: 15_000, label: 'all three letters filed' })
    assertEquals(filed, [
      'Out of office',
      'Unvouched question',
      'When is the meeting?',
    ])
    let [answer] = await until(
      () =>
        letters(k, 'cal@township.example').length
          ? letters(k, 'cal@township.example')
          : null,
      { timeout: 15_000, label: 'the guest helper answering Cal' },
    )
    assertEquals(answer.subject, 'Re: When is the meeting?')
    assertEquals(answer.from, `${slug}@yaks.app`)
    assertEquals(letters(k, 'bob@spoof.example'), [])
    assertEquals(letters(k, 'noreply@robots.example'), [])
  } finally {
    await k.stop()
  }
})

// D-415: an address at a space's subdomain lands where the subdomain's pages
// do, and a reply leaves from the address the letter was written to.
test("a letter to a space's subdomain lands where its pages do", async () => {
  let k = await kernel()
  let jeff28 = unique('jeff28')
  try {
    let them = await seed(k, [{ slug: jeff28, apps: ['recipes', 'garden'] }])
    let agent = connector(k, them.cookie)
    await agent.tool('app_set', { space: jeff28, app: 'garden', home: true })
    for (
      let [to, subject] of [[`Recipes@${jeff28}.yaks.app`, 'An app'], [
        `clerk@${jeff28}.yaks.app`,
        'Anyone else',
      ]]
    ) {
      let landed = await arrives(k, {
        from: 'ana@books.example',
        to,
        raw: rfc822({ From: 'ana@books.example', Subject: subject }, 'Hi.'),
      })
      assertEquals(landed.status, 200, await landed.text())
    }
    let read = (app: string) =>
      client(k, `${jeff28}.yaks.app`, app, them.cookie)
        .get('.mail&?doc') as unknown as Promise<Row[]>
    let [letter] = await read('recipes')
    assertEquals(letter.doc.title, 'An app')
    // A local part that is none of the space's apps is the space's own
    // mailbox, which a stranger's letter reaches at the front page.
    let [clerk] = await read('garden')
    assertEquals(clerk.doc.title, 'Anyone else')
    assertEquals(clerk.mail.to, `clerk@${jeff28}.yaks.app`)

    await agent.send('mail_reply', {
      app: 'garden',
      letter: clerk.entity.eid,
      body: 'Thanks.',
    })
    await until(() => letters(k, 'ana@books.example').length > 0)
    assertEquals(
      letters(k, 'ana@books.example')[0].from,
      `clerk@${jeff28}.yaks.app`,
    )

    // A row written to look like an arrival lends no address that is not
    // the app's own: garden answers it from garden's address, never as
    // recipes.
    let faked = await client(k, `${jeff28}.yaks.app`, 'garden', them.cookie)
      .post({
        entities: [{
          entity: { eid: FIRST },
          doc: { title: 'Looks delivered' },
          mail: {
            reply_address: 'bob@books.example',
            to: `${jeff28}.recipes@yaks.app`,
            message_id: 'faked@books.example',
          },
        }],
      })
    assertEquals(faked.status, 200, await faked.text())
    await agent.send('mail_reply', {
      app: 'garden',
      letter: FIRST,
      body: 'Not from recipes.',
    })
    await until(() => letters(k, 'bob@books.example').length > 0)
    assertEquals(letters(k, 'bob@books.example')[0].from, `${jeff28}@yaks.app`)
  } finally {
    await k.stop()
  }
})

test("a letter to an app's former address follows the rename", async () => {
  let k = await kernel()
  let jeff25 = unique('jeff25')
  try {
    let them = await seed(k, [{ slug: jeff25, apps: ['recipes'] }])
    await connector(k, them.cookie)
      .tool('app_set', { space: jeff25, app: 'recipes', slug: 'cookbook' })
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff25}.recipes@yaks.app`,
        raw: rfc822({ Subject: 'Still find you' }, 'Bring a dish.'),
      })).status,
      200,
    )
    // The store is named at birth, so the letter is in the app it named — now
    // answering at its new address, with the envelope it arrived under.
    let [letter] = await client(
      k,
      `${jeff25}.yaks.app`,
      'cookbook',
      them.cookie,
    )
      .get('.mail&?doc') as unknown as Row[]
    assertEquals(letter.doc.title, 'Still find you')
    assertEquals(letter.mail.to, `${jeff25}.recipes@yaks.app`)
    // A slug nobody here has ever had is no move to follow: still refused.
    let no = await arrives(k, {
      from: 'ana@books.example',
      to: `${jeff25}.nothere@yaks.app`,
      raw: rfc822({ Subject: 'Anyone there?' }, 'Hello?'),
    })
    assertEquals(no.status, 400)
    assertStringIncludes(await no.text(), 'no mailbox')
  } finally {
    await k.stop()
  }
})

test("a letter to a space's former subdomain follows the rename", async () => {
  let k = await kernel()
  let jeff26 = unique('jeff26')
  let jeffskitchen26 = unique('jeffs-kitchen26')
  try {
    let them = await seed(k, [{ slug: jeff26, apps: ['recipes'] }])
    await connector(k, them.cookie).tool('space_set', {
      space: jeff26,
      slug: jeffskitchen26,
    })
    assertEquals(
      (await arrives(k, {
        from: 'ana@books.example',
        to: `${jeff26}.recipes@yaks.app`,
        raw: rfc822({ Subject: 'Still find you' }, 'Bring a dish.'),
      })).status,
      200,
    )
    // The app's store never moved, so the letter is where it always would
    // have been — read back at the space's new address.
    let [letter] = await client(
      k,
      `${jeffskitchen26}.yaks.app`,
      'recipes',
      them.cookie,
    )
      .get('.mail&?doc') as unknown as Row[]
    assertEquals(letter.doc.title, 'Still find you')
    assertEquals(letter.mail.to, `${jeff26}.recipes@yaks.app`)
  } finally {
    await k.stop()
  }
})

test(
  'an address nobody answers at is refused, and nothing is written',
  async () => {
    let k = await kernel()
    let jeff27 = unique('jeff27')
    let bare27Space = unique('bare27')
    try {
      let them = await seed(k, [{ slug: jeff27, apps: ['recipes'] }, {
        slug: bare27Space,
        apps: [],
      }])
      let no = async (to: string) => {
        let r = await arrives(k, {
          from: 'ana@books.example',
          to,
          raw: rfc822({ Subject: 'Anyone there?' }, 'Hello?'),
        })
        assertEquals(r.status, 400)
        return await r.text()
      }
      // A space nobody has taken, an app that space does not have, and a local
      // part that is no address of ours at all.
      assertStringIncludes(await no('nobody@yaks.app'), 'no mailbox')
      assertStringIncludes(await no(`${jeff27}.nothere@yaks.app`), 'no mailbox')
      assertStringIncludes(
        await no(`${jeff27}.recipes.old@yaks.app`),
        'no mailbox',
      )
      // A space whose address is spelled right and has nothing behind it is told
      // apart from a typo: the sender is told where to write instead.
      let bare27 = await no(`${bare27Space}@yaks.app`)
      assertStringIncludes(bare27, 'no front page')
      assertStringIncludes(bare27, `${bare27Space}.<app>@yaks.app`)
      // Nothing landed anywhere: a refusal writes no row.
      let rows = await client(k, `${jeff27}.yaks.app`, 'recipes').get('.mail')
      assertEquals(rows, [])
      // An app in the trash has no mailbox either (erase.ts, T-34430), and it
      // bounces as the same nothing: the sender is not told that an app was
      // deleted here. Its letters land again when it is restored.
      await connector(k, them.cookie)
        .tool('app_delete', { space: jeff27, app: 'recipes' })
      assertStringIncludes(await no(`${jeff27}.recipes@yaks.app`), 'no mailbox')
      await connector(k, them.cookie)
        .tool('app_restore', { space: jeff27, app: 'recipes' })
      assertEquals(
        (await arrives(k, {
          from: 'ana@books.example',
          to: `${jeff27}.recipes@yaks.app`,
          raw: rfc822({ Subject: 'Back in the box' }, 'Hello again.'),
        })).status,
        200,
      )
      // And a whole space in the trash has no mailboxes at all (T-34431):
      // every address under it bounces as the same nothing, whichever app it
      // names, and they all land again when the space comes back.
      let door = (path: string, fields: Record<string, string>) =>
        k.at('yaks.app', path, {
          method: 'POST',
          headers: {
            cookie: them.cookie,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams(fields).toString(),
        })
      assertEquals(
        (await door(`/space/${jeff27}/delete`, { confirm: jeff27 })).status,
        200,
      )
      assertStringIncludes(await no(`${jeff27}.recipes@yaks.app`), 'no mailbox')
      assertStringIncludes(await no(`${jeff27}@yaks.app`), 'no mailbox')
      // One person holds one free space (@yaks/platform/plans `SPACES`): their
      // others go to the trash first, to make room for this one to come back.
      for (let other of [them.email.split('@')[0], bare27Space]) {
        let gone = await door(`/space/${other}/delete`, { confirm: other })
        assertEquals(gone.status, 200)
        await gone.body?.cancel()
      }
      await connector(k, them.cookie).tool('space_restore', { space: jeff27 })
      assertEquals(
        (await arrives(k, {
          from: 'ana@books.example',
          to: `${jeff27}.recipes@yaks.app`,
          raw: rfc822({ Subject: 'Back again' }, 'Hello once more.'),
        })).status,
        200,
      )
    } finally {
      await k.stop()
    }
  },
)

// The meter, on the receiving side (T-33688). A letter that arrives is one
// letter on the space's month, the same property a letter that leaves is
// counted on (@yaks/billing/space-post `metering`, mail_test.ts) — and it is counted past the
// allowance rather than refused there, because a letter turned away at the door
// is somebody else's words lost.
test(
  'an arrival is one letter on the month, over the ceiling too',
  async () => {
    let k = await kernel()
    let jeff28 = unique('jeff28')
    try {
      let them = await seed(k, [{ slug: jeff28, apps: ['recipes'] }])
      let agent = connector(k, them.cookie)
      let dir = meta(k)
      let spent = async () => {
        let [row] = await dir.query(`.entity.eid=${them.eids[jeff28]}&?meter`)
        return ((row?.meter ?? {}) as { emails?: number }).emails ?? 0
      }
      let write = async (subject: string) =>
        assertEquals(
          (await arrives(k, {
            from: 'ana@books.example',
            to: `${jeff28}.recipes@yaks.app`,
            raw: rfc822({ Subject: subject }, 'Hello in there.'),
          })).status,
          200,
        )
      await write('One')
      assertEquals(await spent(), 1)
      await write('Two')
      assertEquals(await spent(), 2)

      // The other direction, in the same runtime: the store object itself
      // reads the space's month off the directory before it hands a letter
      // over (@yaks/billing/space-post `metering`) — one Durable Object asking another. The
      // letter comes to rest either way, and the answer is why it bounced or
      // `''` where it left.
      let page = client(k, `${jeff28}.yaks.app`, 'recipes', them.cookie)
      let outbound = async (eid: string) => {
        await page.applied([
          { entity: { eid: ANA }, email: { address: 'ana@books.example' } },
          {
            entity: { eid },
            doc: { title: 'Potluck', body: 'Bring a dish.' },
            mail: {},
            deliver: { to: ANA },
          },
        ])
        let rest = await until(async () => {
          let [row] = await page.get(
            `.entity.eid=${eid}&?delivered&?bounced`,
          ) as unknown as {
            delivered?: unknown
            bounced?: { reason: string }
          }[]
          return row?.delivered || row?.bounced ? row : null
        }, { timeout: 15_000, label: 'the letter to come to rest' })
        return String(rest!.bounced?.reason ?? '')
      }
      // One that goes is one letter on the same property an arrival lands on.
      assertEquals(await outbound(FIRST), '')
      assertEquals(await spent(), 3)

      // At the allowance. The seeding goes in through the graph tier, which is
      // not the directory's own write door, so the kernel's 30-second read cache
      // is emptied by a write that is.
      await dir.apply([{
        entity: { eid: them.eids[jeff28] },
        meter: { month: monthOf(new Date()), emails: 100 },
      }])
      await agent.tool('space_set', {
        space: them.email.split('@')[0],
        title: 'Elsewhere',
      })
      await write('The hundred and first')
      assertEquals(await spent(), 101)
      assertEquals(
        (await page.get('.doc.title="The hundred and first"&.doc')).length,
        1,
      )
      // And the send door, past the same allowance, says so on the letter.
      let why = await outbound(SECOND)
      assertStringIncludes(why, '100 emails per month')
      assertStringIncludes(why, 'still arrive')
    } finally {
      await k.stop()
    }
  },
)
