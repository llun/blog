// Reads the site's own exported HTML by scanning for tags rather than with
// regular expressions: the input is our markup, not untrusted HTML, and a scan
// can't miss a variant of a tag the way a pattern can.

// Drops each element named in `names` (script, style) with its content and,
// with `comments`, every <!-- comment -->. One pass from left to right, as a
// browser reads them, so a comment that mentions <style> hides nothing else.
export const withoutElements = (html, names, { comments = false } = {}) => {
  // ASCII only: lowercasing İ adds a character and would shift positions
  const lower = html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())
  const kinds = names.map((name) => ({ open: `<${name}`, close: `</${name}` }))
  if (comments) kinds.push({ open: '<!--', close: '-->', comment: true })
  const next = new Map()
  const find = (open, from) => {
    const known = next.get(open)
    if (known !== undefined && (known < 0 || known >= from)) return known
    const found = lower.indexOf(open, from)
    next.set(open, found)
    return found
  }
  let result = ''
  let position = 0
  while (position < html.length) {
    let start = -1
    let kind = null
    for (const candidate of kinds) {
      const found = find(candidate.open, position)
      if (found >= 0 && (start < 0 || found < start)) {
        start = found
        kind = candidate
      }
    }
    if (start < 0) break
    result += html.slice(position, start)
    if (kind.comment) {
      const end = lower.indexOf(kind.close, start + kind.open.length)
      position = end < 0 ? html.length : end + kind.close.length
      continue
    }
    const close = lower.indexOf(kind.close, start)
    if (close < 0) return result
    const end = lower.indexOf('>', close)
    position = end < 0 ? html.length : end + 1
  }
  return result + html.slice(position)
}

// The text between tags, with a space for each tag
export const withoutTags = (html) => {
  let result = ''
  let position = 0
  while (position < html.length) {
    const start = html.indexOf('<', position)
    if (start < 0) break
    result += `${html.slice(position, start)} `
    const end = html.indexOf('>', start)
    position = end < 0 ? html.length : end + 1
  }
  return result + html.slice(position)
}
