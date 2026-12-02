import type { ReactNode } from 'react'
import { Card, Head } from '@yaks/ui'

export let SectionHead = (
  { title, eyebrow, actions }: {
    title: string
    eyebrow?: string
    actions?: ReactNode
  },
) => (
  <Card.Head className='Atlas_SectionHead'>
    <div>
      {eyebrow && <Head.Eyebrow>{eyebrow}</Head.Eyebrow>}
      <Card.Title>{title}</Card.Title>
    </div>
    {actions && <Card.Actions>{actions}</Card.Actions>}
  </Card.Head>
)
