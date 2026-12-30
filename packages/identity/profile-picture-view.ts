/** The profile picture and its separate crop editor, outside the account Save form. */
import { createElement as h, type ReactElement } from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Form } from '@yaks/ui/Form'
import { Identity } from '@yaks/ui/Identity'
import { CROP } from '@yaks/platform/profile-picture'
import { said } from '@yaks/dashboard/page-parts'

let pick = (id: string, label: string, capture?: string) =>
  h(
    Button,
    { as: 'label', htmlFor: id },
    label,
    h('input', {
      id,
      type: 'file',
      accept: 'image/*',
      capture,
      className: 'ProfilePicture_File',
      'data-picture-file': '',
    }),
  )

let slider = (name: string, label: string, value: string) =>
  h(
    Form.Field,
    null,
    h(Form.Label, { htmlFor: `profile-picture-${name}` }, label),
    h('input', {
      id: `profile-picture-${name}`,
      type: 'range',
      name,
      min: '0',
      max: '100',
      defaultValue: value,
    }),
  )

let camera = () =>
  h(
    'div',
    {
      hidden: true,
      'data-picture-camera': '',
      'data-kept': '',
      className: 'ProfilePicture_Camera',
    },
    h('video', {
      className: 'ProfilePicture_Video',
      muted: true,
      playsInline: true,
      autoPlay: true,
      'aria-label': 'Camera preview',
    }),
    h(
      Form.Actions,
      null,
      h(
        Button,
        { type: 'button', mod: 'go', 'data-picture-snap': '' },
        'Capture photo',
      ),
      h(Button, { type: 'button', 'data-picture-camera-close': '' }, 'Cancel'),
    ),
  )

let editor = () =>
  h(
    Form,
    {
      className: 'ProfilePicture_Editor',
      hidden: true,
      'data-picture-editor': '',
      'data-kept': '',
    },
    h('canvas', {
      className: 'ProfilePicture_Preview',
      width: CROP,
      height: CROP,
      role: 'img',
      'aria-label': 'Circular crop preview',
    }),
    slider('zoom', 'Zoom', '0'),
    slider('x', 'Horizontal position', '50'),
    slider('y', 'Vertical position', '50'),
    h(
      Form.Actions,
      null,
      h(Button, { mod: 'go', type: 'submit' }, 'Save picture'),
      h(Button, { type: 'button', 'data-picture-cancel': '' }, 'Cancel'),
    ),
  )

/** The picture is saved on its own; cropping never changes the profile's name or settings. */
export let pictureCard = (
  person: string,
  name: string,
  picture?: string,
): ReactElement =>
  h(
    Card,
    {
      title: 'Profile picture',
      'data-picture-card': '',
      'data-key': 'profile-picture',
    },
    h(
      Identity.Avatar,
      { mod: 'large', person, picture, 'aria-hidden': true },
      (name.trim()[0] ?? '?').toUpperCase(),
    ),
    h(
      Form.Actions,
      null,
      pick('profile-picture-upload', 'Upload picture'),
      h(
        'span',
        { className: 'ProfilePicture_Native' },
        pick('profile-picture-camera', 'Take photo', 'user'),
      ),
      h(Button, {
        type: 'button',
        className: 'ProfilePicture_Webcam',
        'data-picture-webcam': '',
      }, 'Take photo'),
      h(Button, {
        type: 'button',
        mod: 'quiet',
        hidden: !picture,
        'data-picture-remove': '',
      }, 'Remove picture'),
    ),
    camera(),
    editor(),
    h('div', { 'data-kept': '' }, said()),
  )
