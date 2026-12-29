// Events keep the UI current. An independent sample catches even a lost event or listener.
// Never acknowledge a revision from a narrow patch, which can miss a concurrent write.
export function followLibraryRevision(read: () => Promise<string>, reload: () => void) {
  let previous: string | undefined
  let blind = false
  let stopped = false
  let reading = false
  const sample = async () => {
    if (stopped || reading) return
    reading = true
    try {
      const revision = await read()
      if (stopped) return
      if (blind || (previous !== undefined && previous !== revision)) reload()
      previous = revision
      blind = false
    } catch {
      blind = true
    } finally {
      reading = false
    }
  }
  const visible = () => {
    if (!document.hidden) void sample()
  }
  void sample()
  const timer = setInterval(visible, 60000)
  window.addEventListener('focus', visible)
  document.addEventListener('visibilitychange', visible)
  return () => {
    stopped = true
    clearInterval(timer)
    window.removeEventListener('focus', visible)
    document.removeEventListener('visibilitychange', visible)
  }
}
