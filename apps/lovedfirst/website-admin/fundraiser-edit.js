import { InputError } from './fields.js'
import { editor, el, patch } from './fields.js'
import {
  cents,
  check,
  copy,
  heading,
  input,
  instant,
  limits,
  local,
  moneyField,
  priceFields,
  unit,
} from './fundraiser-fields.js'

let mediaPhotos = '.lovedfirst_media.kind=Photo&.lovedfirst_media&.limit=1000'

let zones = ['America/Detroit', 'Africa/Kampala', 'UTC']
let location = (event) => {
  let zone = event?.zone || zones[0]
  return [
    input('starts', local(event?.starts, zone), {
      type: 'datetime-local',
    }),
    input('ends', local(event?.ends, zone), {
      type: 'datetime-local',
    }),
    input('zone', zone, {
      options: [
        ...new Set([zone, ...zones, ...Intl.supportedValuesOf('timeZone')]),
      ],
    }),
    input('place', event?.place, {
      maxLength: 250,
      placeholder: 'placeHint',
    }),
    input('latitude', event?.latitude, {
      type: 'number',
      step: 'any',
      min: -90,
      max: 90,
    }),
    input('longitude', event?.longitude, {
      type: 'number',
      step: 'any',
      min: -180,
      max: 180,
    }),
  ]
}

let content = (row) => [
  input('title', row?.fundraiser_page?.title, {
    required: true,
    maxLength: 160,
    placeholder: 'titleHint',
  }),
  input('description', row?.fundraiser_page?.body, {
    area: true,
    rows: 5,
    required: true,
    maxLength: 12000,
    placeholder: 'descriptionHint',
  }),
]

let importedFields = (row) =>
  row?.facebook_event
    ? [
      moneyField('listedPrice', row.facebook_event.price, false),
      input('raised', row.facebook_event.raised, { maxLength: 250 }),
    ]
    : []

let importedChanges = (row, data) =>
  row?.facebook_event
    ? {
      facebook_event: {
        price: data.listedPrice ? cents(data.listedPrice) : null,
        raised: data.raised || null,
        missing: [],
      },
    }
    : {}

let pageOf = (data) => ({ title: data.title, body: data.description })

let photoFields = (photos, attached, share) => {
  let selected = new Set(
    attached.map((row) => row.lovedfirst_event_photo.media),
  )
  let select = el(
    'select',
    { name: 'share', cls: 'Field' },
    el('option', { text: copy('defaultShare'), value: '' }),
    ...photos.map(({ entity, lovedfirst_media: photo }) =>
      el('option', { value: entity.eid, text: photo.title || photo.alt })
    ),
  )
  select.value = share || ''
  let gallery = el(
    'div',
    { cls: 'Fundraisers_Photos' },
    ...photos.map(({ entity, lovedfirst_media: photo }) =>
      el(
        'label',
        { cls: 'Fundraisers_PhotosLabel' },
        el('input', {
          name: 'photo:' + entity.eid,
          type: 'checkbox',
          checked: selected.has(entity.eid),
        }),
        photo.title || photo.alt,
      )
    ),
  )
  return [
    heading('eventPhotos'),
    el('p', {
      cls: 'Status',
      text: copy(photos.length ? 'photoHelp' : 'noPhotos'),
    }),
    el('label', { cls: 'Editor_Field' }, copy('shareImage'), select),
    ...(photos.length ? [gallery] : []),
  ]
}

let photosOf = (data, event, attached) => {
  let selected = new Set(
    Object.keys(data).filter((key) => key.startsWith('photo:')).map((key) =>
      key.slice(6)
    ),
  )
  let existing = new Set(
    attached.map((row) => row.lovedfirst_event_photo.media),
  )
  return [
    ...attached.filter((row) => !selected.has(row.lovedfirst_event_photo.media))
      .map(({ entity }) => patch(entity.eid, 'tombstone', {})),
    ...[...selected].filter((media) => !existing.has(media))
      .map((media) =>
        patch(crypto.randomUUID(), 'lovedfirst_event_photo', { event, media })
      ),
  ]
}

let registration = (offer) => {
  let toggle = check('hasTickets', !!offer)
  let set = el('fieldset', {
    cls: 'Editor_Form Fundraisers_Ticket',
    disabled: !offer,
  }, ...limits(offer))
  toggle.addEventListener('change', (event) => {
    set.disabled = !event.target.checked
    set.hidden = set.disabled
  })
  set.hidden = set.disabled
  set.querySelector('[name="capacity"]').required = true
  return [toggle, set]
}

export let editEvent = async (store, row, changed) => {
  let id = row?.entity.eid ?? crypto.randomUUID()
  let [photos, attached] = await Promise.all([
    store.readOnce(mediaPhotos),
    row
      ? store.readOnce(
        '.lovedfirst_event_photo.event=' + id +
          '&.lovedfirst_event_photo&.limit=1000',
      )
      : [],
  ])
  let event = row?.lovedfirst_event
  editor(
    copy(row ? 'editEvent' : 'newEvent'),
    [
      ...content(row),
      ...importedFields(row),
      ...location(event),
      ...photoFields(photos, attached, event?.share),
      heading('registration'),
      ...registration(row?.fundraiser_offer),
    ],
    copy('save'),
    async (data) => {
      let starts = data.starts ? instant(data.starts, data.zone) : null
      let ends = data.ends ? instant(data.ends, data.zone) : null
      if (ends && (!starts || ends <= starts)) {
        throw new InputError(copy('dateOrder'))
      }
      if (!!data.latitude !== !!data.longitude) {
        throw new InputError(copy('mapPair'))
      }
      if (data.hasTickets && !starts) throw new InputError(copy('ticketDate'))
      let offer = data.hasTickets
        ? {
          page: id,
          name: data.ticketName,
          ...priceFields(data),
          names: Number(data.names),
          closes: starts,
        }
        : null
      await store.apply([
        {
          entity: { eid: id },
          fundraiser_page: pageOf(data),
          ...importedChanges(row, data),
          lovedfirst_event: {
            starts,
            ends,
            zone: data.zone,
            place: data.place || null,
            share: data.share || null,
            latitude: data.latitude ? Number(data.latitude) : null,
            longitude: data.longitude ? Number(data.longitude) : null,
          },
          ...(offer || row?.fundraiser_offer
            ? { fundraiser_offer: offer }
            : {}),
        },
        ...photosOf(data, id, attached),
      ])
      changed()
    },
  )
}

export let editCampaign = (store, row, changed) =>
  editor(
    copy(row ? 'editCampaign' : 'newCampaign'),
    [
      ...content(row),
      ...importedFields(row),
      input('goal', unit(row?.lovedfirst_campaign.goal_cents), {
        type: 'number',
        min: .01,
        step: '.01',
      }),
      check('showNames', !!row?.lovedfirst_campaign.show_names),
    ],
    copy('save'),
    async (data) => {
      await store.apply({
        entity: { eid: row?.entity.eid ?? crypto.randomUUID() },
        fundraiser_page: pageOf(data),
        ...importedChanges(row, data),
        lovedfirst_campaign: {
          goal_cents: data.goal ? cents(data.goal) : null,
          show_names: data.showNames === 'yes',
        },
      })
      changed()
    },
  )

export let editItem = (store, page, row, changed) => {
  let offer = row?.fundraiser_offer
  let price = moneyField('price', offer?.price_cents)
  price.querySelector('input').min = '0.50'
  return editor(
    copy(row ? 'editItem' : 'newItem'),
    [
      input('itemName', offer?.name, {
        required: true,
        maxLength: 160,
        placeholder: 'itemNameHint',
      }),
      price,
      moneyField('gift', offer?.gift_cents),
      input('itemCapacity', offer?.capacity, {
        type: 'number',
        min: 0,
        max: 100000,
        step: 1,
      }),
      input('engravingLimit', offer?.inscription_limit, {
        type: 'number',
        min: 1,
        max: 200,
        step: 1,
        required: true,
      }),
      check('test', !!offer?.test),
    ],
    copy('save'),
    async (data) => {
      await store.apply(
        patch(row?.entity.eid ?? crypto.randomUUID(), 'fundraiser_offer', {
          ...priceFields({ ...data, capacity: data.itemCapacity }),
          page,
          name: data.itemName,
          inscription_limit: Number(data.engravingLimit),
        }),
      )
      changed()
    },
  )
}
