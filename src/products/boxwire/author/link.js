// A diagram inside a link: `/products/boxwire#diagram=<data>`, where <data> is the file's UTF-8 text as raw
// DEFLATE in base64url. A browser never sends what follows `#`, so opening a link uploads nothing.

import { parseImport } from './import.js'
import { FORMAT, LIMITS } from './vocabulary.js'

const PREFIX = '#diagram='
export const isLink = (hash) => hash.startsWith(PREFIX)

async function unpack(data) {
  const bytes = Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const parts = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const utf8 = new TextDecoder('utf-8', { fatal: true })
  let text = '', size = 0
  for (;;) {
    const { done, value } = await parts.read()
    if (done) return text + utf8.decode()
    size += value.length
    if (size > LIMITS.bytes) {
      parts.cancel().catch(() => {})
      return null // a small link can unpack to gigabytes: stop at the limit, not after it
    }
    text += utf8.decode(value, { stream: true })
  }
}

/** The report of parseImport for the diagram in a link's hash. Never throws: a bad link is reported like a bad file. */
export async function readLink(hash, opts) {
  const fail = (message) => ({ kind: 'diagram', errors: [{ path: '', message }], warnings: [] })
  let text
  try {
    text = await unpack(hash.slice(PREFIX.length))
  } catch {
    return fail('The link is damaged or incomplete. Copy the whole link again.')
  }
  if (text === null) return fail(`The diagram in the link is larger than ${LIMITS.bytes / 1024 / 1024} MB.`)
  const report = parseImport(text, opts)
  return report.kind === 'diagram' ? report : fail(`The link doesn't hold a "${FORMAT}" file.`)
}
