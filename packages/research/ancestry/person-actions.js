import { Menu, menus } from '@yaks/ui/parts'
import { Fragment, h, render } from 'preact'

let menuId = 'person-actions-menu'

let PersonActions = ({ id, self, mine, writable, permalink, ancestors }) => {
  let action = (idOfAction, label) =>
    h(Menu.Item, {
      type: 'button',
      role: 'menuitem',
      'data-action': idOfAction,
      'data-id': id,
    }, label)
  let link = (href, label) =>
    h(Menu.Item, { as: 'a', href, role: 'menuitem' }, label)
  return h(
    Fragment,
    null,
    h(
      'button',
      { type: 'button', className: 'primary', 'data-focus': id },
      'Their tree',
    ),
    writable &&
      h(
        'button',
        { type: 'button', 'data-action': 'edit', 'data-id': id },
        'Edit',
      ),
    h(Menu.Trigger, {
      type: 'button',
      'aria-label': 'More person actions',
      'aria-haspopup': 'menu',
      'aria-controls': menuId,
      'aria-expanded': 'false',
      'data-menu-trigger': menuId,
    }, 'More'),
    mine && h('span', { className: 'tag ok' }, 'Your profile'),
    h(
      Menu,
      {
        id: menuId,
        className: 'person-action-menu',
        mod: 'float',
        role: 'menu',
        'aria-label': 'Person actions',
        hidden: true,
      },
      link(ancestors, 'Ancestors'),
      self && !mine && action('pathme', 'How are we related?'),
      link(permalink, 'Permalink'),
      writable && h(
        Fragment,
        null,
        h(Menu.Rule, { role: 'separator' }),
        action('addchild', 'Add child'),
        action('addparent', 'Add parent'),
        action('addspouse', 'Add spouse'),
        action('addchildlink', 'Link existing child'),
        action('rel', 'Add relationship'),
        action('event', 'Add life event'),
        !mine && action('self', 'This is me'),
      ),
    ),
  )
}

export let personActions = () => {
  let controller
  let clear = () => controller?.abort()
  let show = (host, props) => {
    render(h(PersonActions, props), host)
    controller = new AbortController()
    menus(host.ownerDocument, controller.signal)
  }
  return { clear, show }
}
