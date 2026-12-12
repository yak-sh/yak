import { Fragment, h } from 'preact'
import kitDerived from '@yaks/ui/derived.css' with { type: 'text' }
import kitBase from '@yaks/ui/base.css' with { type: 'text' }
import kitSurface from '@yaks/ui/Surface.css' with { type: 'text' }
import kitSkip from '@yaks/ui/Skip.css' with { type: 'text' }
import kitButton from '@yaks/ui/Button.css' with { type: 'text' }
import kitField from '@yaks/ui/Field.css' with { type: 'text' }
import kitSelect from '@yaks/ui/Select.css' with { type: 'text' }
import kitForm from '@yaks/ui/Form.css' with { type: 'text' }
import kitCheck from '@yaks/ui/Check.css' with { type: 'text' }
import kitDrop from '@yaks/ui/Drop.css' with { type: 'text' }
import kitNotice from '@yaks/ui/Notice.css' with { type: 'text' }
import kitErrorNotice from '@yaks/ui/ErrorNotice.css' with { type: 'text' }
import kitRows from '@yaks/ui/Rows.css' with { type: 'text' }
import kitCard from '@yaks/ui/Card.css' with { type: 'text' }
import kitCards from '@yaks/ui/Cards.css' with { type: 'text' }
import kitEmpty from '@yaks/ui/Empty.css' with { type: 'text' }
import kitBody from '@yaks/ui/Body.css' with { type: 'text' }
import kitIcon from '@yaks/ui/Icon.css' with { type: 'text' }
import kitIconButton from '@yaks/ui/IconButton.css' with { type: 'text' }
import kitLightbox from '@yaks/ui/Lightbox.css' with { type: 'text' }
import kitPills from '@yaks/ui/Pills.css' with { type: 'text' }
import kitAttachments from '@yaks/ui/Attachments.css' with { type: 'text' }
import kitTranscript from '@yaks/ui/Transcript.css' with { type: 'text' }
import kitComposer from '@yaks/ui/Composer.css' with { type: 'text' }
import skin from './skin.css' with { type: 'text' }
import site from './site.css' with { type: 'text' }
import studio from './studio.css' with { type: 'text' }

let theme = 'look/spellbound.css'
let ui = '__packages/@yaks/ui/'

// Keep the theme's relative font URLs in the release stylesheet. The rest
// of the cascade can paint from the page's own bytes.
let parts = {
  [ui + 'derived.css']: kitDerived,
  [ui + 'base.css']: kitBase,
  [ui + 'Surface.css']: kitSurface,
  [ui + 'Skip.css']: kitSkip,
  [ui + 'Button.css']: kitButton,
  [ui + 'Field.css']: kitField,
  [ui + 'Select.css']: kitSelect,
  [ui + 'Form.css']: kitForm,
  [ui + 'Check.css']: kitCheck,
  [ui + 'Drop.css']: kitDrop,
  [ui + 'Notice.css']: kitNotice,
  [ui + 'ErrorNotice.css']: kitErrorNotice,
  [ui + 'Rows.css']: kitRows,
  [ui + 'Card.css']: kitCard,
  [ui + 'Cards.css']: kitCards,
  [ui + 'Empty.css']: kitEmpty,
  [ui + 'Body.css']: kitBody,
  [ui + 'Icon.css']: kitIcon,
  [ui + 'IconButton.css']: kitIconButton,
  [ui + 'Lightbox.css']: kitLightbox,
  [ui + 'Pills.css']: kitPills,
  [ui + 'Attachments.css']: kitAttachments,
  [ui + 'Transcript.css']: kitTranscript,
  [ui + 'Composer.css']: kitComposer,
  'look/skin.css': skin,
  'look/site.css': site,
  'look/studio.css': studio,
}
let rules = Object.values(parts).join('\n')

export let stylesheets = [theme, ...Object.keys(parts)]

export let styleLinks = (href: (path: string) => string) =>
  h(
    Fragment,
    {},
    h('link', { rel: 'stylesheet', href: href(theme) }),
    h('style', { dangerouslySetInnerHTML: { __html: rules } }),
  )
