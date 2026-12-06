'use strict'
;(() => {
  devot.commands.handle('insert-timestamp', async () => {
    const selection = await devot.note.selection()
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ')
    await devot.note.insert(stamp, { replacing: selection.text })
  })

  devot.commands.handle('upper-case', async () => {
    const selection = await devot.note.selection()
    if (!selection.text) return
    await devot.note.insert(selection.text.toUpperCase(), { replacing: selection.text })
  })

  devot.preview.handle('starter-callout', (source) => {
    const trimmed = source.trim()
    if (!trimmed) return null
    return trimmed
      .split('\n')
      .map((line) => `> ${line}`)
      .join('\n')
  })
})()
