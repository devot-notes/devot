export const prefixes = ['browserExtensions']

export const messages = {
  'browserExtensions.clipper': 'Web Clipper',
  'browserExtensions.connectionHint': 'This connection works independently of the local HTTP API.',
  'browserExtensions.disconnect': 'Disconnect',
  'browserExtensions.pairTitle': 'Connect Web Clipper?',
  'browserExtensions.pairDetail':
    'Only connect if the extension shows {pairingCode}. It can see notebook names and save new clips, but cannot read your notes. This replaces any previous clipper connection.',
  'browserExtensions.connect': 'Connect',
  'browserExtensions.connected': 'Web Clipper connected.',
  'browserExtensions.connectFailed':
    'Could not connect Web Clipper. Check that port 27485 is free and try again.',
  'browserExtensions.title': 'Browser Extensions',
  'browserExtensions.hint':
    'Only registered extensions may use this API. Copy the origin from the clipper settings. Changes apply immediately.',
  'browserExtensions.empty': 'No browser extensions registered.',
  'browserExtensions.origin': 'Extension origin',
  'browserExtensions.placeholder': 'chrome-extension://\u2026 or moz-extension://\u2026',
  'browserExtensions.add': 'Add Extension',
  'browserExtensions.remove': 'Remove',
  'browserExtensions.removeOrigin': 'Remove {origin}',
  'browserExtensions.invalid':
    'Enter up to eight extension origins, without a trailing slash, path or port.',
} as const
