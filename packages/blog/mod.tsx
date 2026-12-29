// Static reader pages and their metadata. A site can supply its own frame.
import type { ReactElement, ReactNode } from 'react'
import { markup } from '@yaks/html'
import { parse, reactNode, render, Site } from '@yaks/markdown'
import { Body, Button, Chip } from '@yaks/ui/parts'
import css from './blog.css' with { type: 'text' }
import { type Blog, feedAt, indexAt, postAt, titleOf, web } from './paths.ts'
import type { Post } from './posts.ts'
export { type Blog } from './paths.ts'
export { type Post, POSTED, published, type Row } from './posts.ts'
export { feed } from './feed.ts'

export type Frame = (page: {
  head: ReactNode
  blog: Blog
  children: ReactNode
}) => ReactElement

export let reader: Frame = ({ head, blog, children }) => (
  <html lang='en'>
    <head>{head}</head>
    <body>
      <header className='Blog_Site'>
        <Body.Link href={indexAt(blog)}>{blog.name}</Body.Link>
      </header>
      <main>{children}</main>
    </body>
  </html>
)

let head = (blog: Blog, post?: Post) => {
  let title = post?.title ?? 'Blog'
  let description = post?.summary ?? blog.description
  let url = post ? postAt(blog, post.slug) : indexAt(blog)
  let image = post ? `${url}.png` : web(blog, blog.image)
  return (
    <>
      <meta charSet='utf-8' />
      <meta name='viewport' content='width=device-width, initial-scale=1' />
      <title>
        {!post && titleOf(blog) == blog.name
          ? blog.name
          : `${title} · ${blog.name}`}
      </title>
      <meta name='description' content={description} />
      <link rel='canonical' href={url} />
      <link
        rel='alternate'
        type='application/atom+xml'
        title={titleOf(blog)}
        href={feedAt(blog)}
      />
      <meta property='og:type' content={post ? 'article' : 'website'} />
      <meta property='og:site_name' content={blog.name} />
      <meta property='og:url' content={url} />
      <meta property='og:title' content={title} />
      <meta property='og:description' content={description} />
      {image && (
        <>
          <meta property='og:image' content={image} />
          <meta name='twitter:card' content='summary_large_image' />
        </>
      )}
      {post && (
        <>
          <meta property='og:image:width' content='1200' />
          <meta property='og:image:height' content='630' />
          <meta property='article:published_time' content={post.at} />
          <meta property='article:modified_time' content={post.updated} />
          <script
            type='application/ld+json'
            dangerouslySetInnerHTML={{
              __html: JSON.stringify({
                '@context': 'https://schema.org',
                '@type': 'BlogPosting',
                headline: title,
                description,
                url,
                image,
                datePublished: post.at,
                dateModified: post.updated,
                publisher: { '@type': 'Organization', name: blog.name },
              }).replaceAll('<', '\\u003c'),
            }}
          />
        </>
      )}
      {blog.sheet && <link rel='stylesheet' href={web(blog, blog.sheet)} />}
      <style>{css}</style>
    </>
  )
}

let date = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'long',
  timeZone: 'UTC',
})
let Meta = ({ post }: { post: Post }) => (
  <div className='Blog_Meta'>
    {post.kind && <Chip>{post.kind}</Chip>}
    <time dateTime={post.at}>{date.format(new Date(post.at))}</time>
  </div>
)
let Title = ({ children }: { children: ReactNode }) => (
  <h1 className='Title Title-page'>{children}</h1>
)
let classes: Record<string, string> = {
  p: 'Prose_Text',
  h2: 'Prose_Heading Blog_Heading',
  a: 'Prose_Link',
  li: 'Prose_Item Blog_Item',
  code: 'Prose_Code Blog_Code',
  blockquote: 'Blog_Quote',
  ul: 'Blog_List Blog_Bullets',
  ol: 'Blog_List Blog_Steps',
}
let Lead = (
  { blog, post, preview = false }: {
    blog: Blog
    post: Post
    preview?: boolean
  },
) => {
  let image = web(blog, post.image)
  let clip = web(blog, post.clip)
  if (clip && !preview) {
    return (
      <video
        className='Blog_Lead'
        src={clip}
        poster={image}
        aria-label={post.alt}
        controls
        preload='metadata'
      />
    )
  }
  return image
    ? (
      <img
        className='Blog_Lead'
        src={image}
        alt={post.alt ?? ''}
        loading={preview ? 'lazy' : 'eager'}
      />
    )
    : null
}
let Index = ({ blog, posts }: { blog: Blog; posts: readonly Post[] }) => (
  <div className='Page Prose Blog'>
    <div className='Prose_Head'>
      <Title>Blog</Title>
      <p className='Prose_Text'>{blog.description}</p>
    </div>
    {posts.length
      ? (
        <ol className='Blog_Posts'>
          {posts.map((post) => (
            <li className='Blog_PostsItem' key={post.slug}>
              <Lead blog={blog} post={post} preview />
              <Meta post={post} />
              <h2 className='Blog_PostsTitle'>
                <Body.Link href={postAt(blog, post.slug)}>
                  {post.title}
                </Body.Link>
              </h2>
              <p className='Prose_Text'>{post.summary}</p>
            </li>
          ))}
        </ol>
      )
      : <p className='Prose_Text'>No posts yet.</p>}
    <p className='Prose_Text'>
      <Body.Link href={feedAt(blog)}>Follow by feed</Body.Link>
    </p>
  </div>
)
let Article = ({ blog, post }: { blog: Blog; post: Post }) => (
  <article className='Page Prose Blog'>
    <p className='Blog_Back'>
      <Body.Link href={indexAt(blog)}>Blog</Body.Link>
    </p>
    <div className='Prose_Head'>
      <Meta post={post} />
      <Title>{post.title}</Title>
    </div>
    {(post.image || post.clip) && (
      <div className='Blog_Media'>
        <Lead blog={blog} post={post} />
      </div>
    )}
    {render<ReactElement>(
      parse(post.body, { breaks: false }),
      (tag, props, ...children) =>
        reactNode(
          tag,
          classes[tag] ? { ...props, class: classes[tag] } : props,
          ...children,
        ),
      { site: [new URL(blog.base).host] },
    )}
    {post.action && web(blog, post.href) && (
      <p className='Blog_Action'>
        <Button href={web(blog, post.href)} mod='go'>{post.action}</Button>
      </p>
    )}
  </article>
)

let document = (blog: Blog, frame: Frame, children: ReactNode, post?: Post) =>
  `<!doctype html>\n${
    markup(
      <Site.Provider value={[new URL(blog.base).host]}>
        {frame({ head: head(blog, post), blog, children })}
      </Site.Provider>,
    )
  }`

/** Draws the blog index from the public projection. */
export let index = (
  blog: Blog,
  posts: readonly Post[],
  frame: Frame = reader,
): string => document(blog, frame, <Index blog={blog} posts={posts} />)

/** Draws a post from the public projection. */
export let article = (blog: Blog, post: Post, frame: Frame = reader): string =>
  document(blog, frame, <Article blog={blog} post={post} />, post)
