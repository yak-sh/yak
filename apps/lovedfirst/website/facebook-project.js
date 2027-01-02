import { photoHash } from './media-file.js'
import { assetsOf, hashOf } from './facebook-plan.js'
import { apply, at, guard, hash, query, row } from './facebook-store.js'
import { projectEvents } from './facebook-events.js'

let bySource = (part, source) => at(part + '.source', source)
let safeLink = (href) => {
  let url
  try {
    url = new URL(href ?? '')
  } catch {
    return ''
  }
  return url.protocol === 'https:' && !url.username && !url.password &&
      ['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(
        url.hostname,
      )
    ? url.href
    : ''
}
let find = async (app, part, source) =>
  (await query(app, bySource(part, source) + '&*'))[0]

let gallery = async (app, source, post, plan, images) => {
  let files = new Map(
    assetsOf(post).flatMap((file) => {
      let sha = hashOf(file)
      return hash(sha) ? [[sha, file]] : []
    }),
  )
  let held = files.size
    ? await query(
      app,
      [
        '(.lovedfirst_media.blob_hash=' + [...files.keys()].join(',') +
        '|.lovedfirst_media.admin_blob=' + [...files.keys()].join(',') +
        '|.facebook_media.blob=' + [...files.keys()].join(',') + ')',
        '?facebook_media',
        '?lovedfirst_media',
      ].join('&'),
    )
    : []
  let existing = new Map(held.map((r) => [
    r.facebook_media?.blob ?? r.lovedfirst_media.blob_hash ??
      r.lovedfirst_media.admin_blob,
    r,
  ]))
  let links = await query(
    app,
    bySource('facebook_media_link', source) + '&.fields=facebook_media_link',
  )
  let linked = new Map(links.map((r) => [r.facebook_media_link.blob, r]))
  let changes = [], uses = [], release = []
  for (let [blob, file] of files) {
    let image = images.findIndex((m) => hashOf(m) === blob)
    let saved = existing.get(blob)
    let media = saved?.entity.eid ?? '$media' + uses.length
    let link = linked.get(blob)
    let withheld = plan.withheld.includes(image + 1)
    if (!withheld) release.push(blob)
    linked.delete(blob)
    uses.push({
      blob,
      current: photoHash(saved?.lovedfirst_media ?? {}) ?? blob,
      media,
      film: file.kind === 'video',
      alt: plan.alt[image],
      withheld,
    })
    if (!existing.has(blob)) {
      let film = file.kind === 'video'
      changes.push(row(media, {
        $was: { facebook_media: { blob: null } },
        facebook_media: { blob },
        lovedfirst_media: {
          title: plan.title,
          caption: plan.caption,
          alt: image < 0 ? '' : plan.alt[image] ?? '',
          at: post.at,
          kind: film ? 'Film' : 'Photo',
          section: film ? 'Films' : 'Facebook updates',
          credit: 'Loved First',
          source: safeLink(post.permalink),
          blob_hash: blob,
          position: -Date.parse(post.at),
          gallery_hidden: withheld,
        },
      }))
    }
    if (!link) {
      changes.push(row('$use' + uses.length, {
        facebook_media_link: { source, media, blob },
      }))
    }
  }
  let assets = release.length
    ? await query(
      app,
      '(.entity.eid=' + release.join(',') + '|.attachment.blob=' +
        release.join(',') +
        '|.representation.address=' + release.join(',') +
        ')&.facebook_asset.public=false',
    )
    : []
  return {
    changes: [
      ...changes,
      ...assets.map((r) =>
        row(r.entity.eid, { facebook_asset: { public: true } })
      ),
      ...[...linked.values()].map((r) => row(r.entity.eid, { $delete: true })),
    ],
    uses,
  }
}

let skipReason = (plan) => plan.news ? null : plan.reason

let news = async (app, source, post, plan, uses) => {
  let held = await find(app, 'facebook_news', source)
  let previous = held?.facebook_news
  let override = previous?.override ??
    (post.hidden === true ? false : undefined)
  let hidden = override == null ? !plan.news : !override
  return row(held?.entity.eid ?? '$news', {
    facebook_news: {
      source,
      reason: skipReason(plan),
      withdrawn: null,
      ...(!held && post.hidden === true ? { override: false } : {}),
    },
    website_news: {
      at: post.at,
      ...(previous?.edited_title
        ? {}
        : { title: post.editor_title || plan.title }),
      ...(previous?.edited_text
        ? {}
        : { text: post.editor_text || plan.caption }),
      ...(!held && post.pinned ? { pinned: true } : {}),
      ...(safeLink(post.permalink)
        ? { permalink: safeLink(post.permalink) }
        : {}),
      media: uses.filter((u) => !u.withheld).map(({ current, film, alt }) => ({
        blob: current,
        film,
        alt,
      })),
      hidden,
    },
  })
}

export let projectPost = async (app, source, post, plan, images) => {
  let { changes, uses } = await gallery(app, source, post, plan, images)
  let [story, events] = await Promise.all([
    news(app, source, post, plan, uses),
    projectEvents(app, source, plan.events, images, uses),
  ])
  return [...changes, story, ...events]
}

export let retractPost = async ({ app, call, source, kept }) => {
  let held = await find(app, 'facebook_news', source)
  let changes = held
    ? [row(held.entity.eid, {
      facebook_news: { withdrawn: true },
      website_news: { hidden: true },
    })]
    : []
  return await apply(app, [
    await guard(source, kept.facebook_post.revision, {
      facebook_review: { problem: 'This post was removed from Facebook.' },
    }),
    ...changes,
  ], call)
}
