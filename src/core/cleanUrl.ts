export function cleanUrl(url: URL): string {
  // Firefox content scripts can get non-iterable keys. Collect before deleting.
  const tracking = new Set<string>()
  url.searchParams.forEach((_, key) => {
    if (/^(utm_.*|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|_ga|_gl|igshid)$/i.test(key))
      tracking.add(key)
  })
  for (const key of tracking) url.searchParams.delete(key)
  return url.href
}
