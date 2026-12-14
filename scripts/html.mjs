// Reads the site's own exported HTML by scanning for tags rather than with
// regular expressions: the input is our markup, not untrusted HTML, and a scan
// can't miss a variant of a tag the way a pattern can.

// Drops each element named in `names` (script, style) with its content
export const withoutElements = (html, names) => {
  const lower = html.toLowerCase()
  const next = new Map()
  const find = (name, from) => {
    const known = next.get(name)
    if (known !== undefined && (known < 0 || known >= from)) return known
    const found = lower.indexOf(`<${name}`, from)
    next.set(name, found)
    return found
  }
  let result = ''
  let position = 0
  while (position < html.length) {
    let start = -1
    let name = ''
    for (const candidate of names) {
      const found = find(candidate, position)
      if (found >= 0 && (start < 0 || found < start)) {
        start = found
        name = candidate
      }
    }
    if (start < 0) break
    result += html.slice(position, start)
    const close = lower.indexOf(`</${name}`, start)
    if (close < 0) return result
    const end = lower.indexOf('>', close)
    position = end < 0 ? html.length : end + 1
  }
  return result + html.slice(position)
}

// Drops <!-- comments -->
export const withoutComments = (html) => {
  let result = ''
  let position = 0
  while (position < html.length) {
    const start = html.indexOf('<!--', position)
    if (start < 0) break
    result += html.slice(position, start)
    const end = html.indexOf('-->', start + 4)
    position = end < 0 ? html.length : end + 3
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
