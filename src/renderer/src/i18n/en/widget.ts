export const prefixes = ['widget']

/** The iPhone's widget and Control Center control, which read them by key from their own string catalog (scripts/i18n/apple.ts). */
export const messages = {
  'widget.today.name': "Today's Note",
  'widget.today.description': "Opens today's note in Devot.",
  'widget.today.label': 'Today',
  'widget.today.title': "Open Today's Note",
  'widget.note.title': 'Note Shortcut',
  'widget.note.description': 'Open a note using its Devot link.',
  'widget.note.link': 'Note link (devot://note/…)',
  'widget.note.caption': 'Display name',
  'widget.note.setup': 'Edit this widget to paste a note link.',
} as const
