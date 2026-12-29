/**
 * A private desk for a public blog: the posts, and a form to write one. The
 * platform draws the public pages, feed and link cards from the posted rows
 * (@yaks/blog). What is typed is kept as a draft until the store has it.
 *
 * @module
 */
import './kit.js'
import { h, render } from 'preact'
import { useState } from 'preact/hooks'
import { Button, Card, Empty, Form, Notice, Rows } from '@yaks/ui'
import {
  Answer,
  type Bundle,
  Fields,
  type FieldSpec,
  putValue,
  Submit,
  useAnswered,
} from '@yaks/ux'
import { redrawn } from './picture.ts'
import { owed, type Post, rowOf, type Values, valuesOf } from './post.ts'

// client.js is served beside the page, so its address is resolved at runtime.
let { default: app, apply, drafts, upload } = await import(
  new URL('api/client.js', document.baseURI).href
)
let desk = drafts()
let POSTS = '.post&?doc&?posted'
let at = (slug = '') =>
  new URL(`blog${slug && `/${slug}`}`, document.baseURI).href

let fields: FieldSpec[] = [
  {
    path: ['title'],
    label: 'Title',
    placeholder: 'What the post is called',
    kind: 'text',
    required: true,
  },
  {
    path: ['kind'],
    label: 'Label',
    placeholder: 'News',
    kind: 'text',
    hint: 'A word or two shown above the title, such as News or Recipes.',
  },
  {
    path: ['summary'],
    label: 'Summary',
    placeholder: 'One or two sentences about the post',
    kind: 'lines',
    required: true,
    hint:
      'Shown in the list of posts, in search results and under a shared link.',
  },
  { path: ['image'], label: 'Picture', kind: 'file' },
  {
    path: ['alt'],
    label: 'What the picture shows',
    placeholder: 'A garden bed in spring',
    kind: 'text',
    hint: 'Read aloud to people who can’t see it.',
  },
  {
    path: ['body'],
    label: 'Post',
    placeholder: 'Write the post',
    kind: 'lines',
    required: true,
    hint:
      'Markdown: ## starts a heading, and [words](address) makes a link. A picture goes in Picture, above.',
  },
  {
    path: ['action'],
    label: 'Button at the end',
    placeholder: 'Read the guide',
    kind: 'text',
  },
  {
    path: ['href'],
    label: 'Where the button goes',
    placeholder: 'https://example.com/guide',
    kind: 'text',
    type: 'url',
  },
  {
    path: ['slug'],
    label: 'Address',
    placeholder: 'my-first-post',
    kind: 'text',
    hint:
      'The last part of the post’s web address. Left empty, it is made from the title.',
  },
]

let Editor = (
  { post, posts, done }: { post?: Post; posts: Post[]; done: () => void },
) => {
  let [e, setE] = useState<Bundle>()
  let eid = post?.entity.eid
  let live = !!post?.posted
  // What the pressed button makes of the post, over the form's values.
  let write = async (v: Values, posted?: { at: string } | null) => {
    try {
      await apply([{
        ...rowOf(eid ?? '$post', v),
        ...posted === undefined ? {} : { posted },
      }])
    } catch (err) {
      return (err as Error).message
    }
  }
  return h(Submit<object>, {
    at: eid ?? 'new',
    place: `blog:${eid ?? 'new'}`,
    drafts: desk,
    e,
    onChange: setE,
    initial: () => valuesOf(post),
    // Kept private here; the publisher makes it public with its post.
    upload: async (_at, _path, file) => {
      let picture
      try {
        picture = await redrawn(file)
      } catch {
        return `${file.name} could not be opened as a picture. Choose a JPEG or PNG.`
      }
      let { eid } = await upload(picture, { name: 'picture.jpg' })
      return { value: `./api/blob/${eid}` }
    },
    send: (_at, { posted, ...v }) =>
      write(v, posted as { at: string } | null | undefined),
    render: ({ state, change, send, file }) => {
      let values = state.values ?? valuesOf(post)
      let save = async (posted?: { at: string } | null) => {
        if (state.sending) return
        let no = owed(
          values,
          posts,
          eid,
          posted === undefined ? live : !!posted,
        )
        if (no) return change({ said: no })
        change({ sending: true, said: undefined })
        let said = await send(
          'post',
          posted === undefined ? values : { ...values, posted },
        )
        change({ sending: false, said })
        if (said == null) done()
      }
      let press = (words: string, act: () => void, mod?: string) =>
        h(
          Button,
          { type: 'button', mod, disabled: state.sending, onClick: act },
          words,
        )
      return h(
        Form,
        {
          onSubmit: (ev: Event) => {
            ev.preventDefault()
            void save()
          },
          noValidate: true,
        },
        h(Fields, {
          at: eid ?? 'new',
          fields,
          values,
          disabled: state.sending,
          onChange: (path, value) =>
            change({ values: putValue(values, path, value), said: undefined }),
          onFile: (path, chosen) => void file(path, chosen),
        }),
        state.said
          ? h(Notice, { mod: 'negative', role: 'alert' }, state.said)
          : null,
        h(
          Form.Actions,
          {},
          live ? press('Save changes', () => void save(), 'go') : press(
            'Publish',
            () => void save({ at: new Date().toISOString() }),
            'go',
          ),
          live
            ? press('Unpublish', () => void save(null))
            : press('Save draft', () => void save()),
          press('Back to posts', done, 'quiet'),
        ),
      )
    },
  })
}

let day = (at?: string) =>
  at ? new Date(at).toLocaleDateString(undefined, { dateStyle: 'medium' }) : ''

let List = ({ posts, open }: { posts: Post[]; open: (eid: string) => void }) =>
  h(
    Rows,
    {},
    posts.toSorted((a, b) =>
      (b.posted?.at ?? '~').localeCompare(a.posted?.at ?? '~')
    ).map((p) =>
      h(
        Rows.Item,
        { key: p.entity.eid },
        h(
          Rows.Main,
          {},
          h(Rows.Name, { mod: 'wrap' }, p.doc?.title || 'Untitled'),
          h(
            Rows.Meta,
            {},
            p.posted ? `Published ${day(p.posted.at)}` : 'Draft',
          ),
        ),
        h(
          Rows.Actions,
          {},
          p.posted
            ? h(Button, { mod: 'quiet', href: at(p.post?.slug) }, 'View')
            : null,
          h(
            Button,
            { type: 'button', onClick: () => open(p.entity.eid) },
            'Edit',
          ),
        ),
      )
    ),
  )

let Desk = () => {
  let answered = useAnswered(app, POSTS)
  let [open, setOpen] = useState<string>()
  let posts = answered.rows as unknown as Post[]
  let post = posts.find((p) => p.entity.eid == open)
  let live = posts.some((p) => p.posted)
  let done = () => setOpen(undefined)
  return h(
    'div',
    { class: 'Desk' },
    h(
      Card,
      {
        title: open ? post ? 'Edit post' : 'New post' : 'Posts',
        titleAs: 'h1',
        actions: open ? null : [
          live
            ? h(Card.Action, { key: 'view', href: at() }, 'View blog')
            : null,
          h(Card.Action, {
            key: 'new',
            type: 'button',
            onClick: () => setOpen('new'),
          }, 'New post'),
        ],
      },
      open ? h(Editor, { key: open, post, posts, done }) : h(Answer<Bundle>, {
        answered,
        empty: [
          h(Empty.Title, { key: 'title' }, 'No posts yet'),
          h('p', { key: 'body' }, 'Drafts stay private until published.'),
        ],
        failed: 'The posts could not load.',
        children: (rows) =>
          h(List, { posts: rows as unknown as Post[], open: setOpen }),
      }),
    ),
  )
}

render(h(Desk, {}), document.getElementById('app')!)
