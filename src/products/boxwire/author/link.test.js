import { Buffer } from 'node:buffer'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { isLink, readLink } from './link.js'

const measure = (s) => s.length * 8
const read = (hash) => readLink(hash, { measure })
const link = (text) => '#diagram=' + deflateRawSync(text).toString('base64url')
const text = '{\n  // kept as written\n  "format": "boxwire-diagram", "version": 1, "name": "Zahlung – 支払い",\n  "nodes": [{ "id": "a", "kind": "service", "label": "naïve ☕" }, { "id": "b", "kind": "cache" }],\n  "edges": [{ "from": "a", "to": "b" }],\n}\n'

describe('diagram links', () => {
  it('opens the diagram in the link, with its exact text as the source', async () => {
    const r = await read(link(text))
    expect(r.errors).toEqual([])
    expect(r.name).toBe('Zahlung – 支払い')
    expect(r.source).toBe(text)
    expect(Object.keys(r.doc)).toHaveLength(3)
  })

  it('leaves every other address alone', () => {
    expect(isLink(link(text))).toBe(true)
    for (const hash of ['', '#', '#top', '#diagrams=abc']) expect(isLink(hash), hash).toBe(false)
  })

  it('reports a cut, altered or empty link instead of throwing', async () => {
    const good = link(text)
    for (const hash of [good.slice(0, -20), good.slice(0, 60), good.replace('=', '=%'), '#diagram=', '#diagram=AAAA', link(Buffer.from([0xff, 0xfe, 0x22]))]) {
      expect((await read(hash)).errors[0].message, hash).toMatch(/damaged or incomplete/)
    }
  })

  it('reports the diagram\'s own mistakes with their paths', async () => {
    const r = await read(link('{"format":"boxwire-diagram","version":1,"nodes":[{"id":"a","kind":"servce"}]}'))
    expect(r.errors[0].path).toBe('nodes[0].kind')
  })

  it('takes authored diagrams only', async () => {
    for (const other of ['{"format":"boxwire","version":1}', '[]', 'flowchart LR\n a --> b']) {
      expect((await read(link(other))).errors[0].message, other).toMatch(/doesn't hold/)
    }
  })

  it('stops unpacking at the size limit', async () => {
    const bomb = link(Buffer.alloc(200 * 1024 * 1024))
    expect(bomb.length).toBeLessThan(400 * 1024)
    const t = performance.now()
    expect((await read(bomb)).errors[0].message).toMatch(/larger than 5 MB/)
    expect(performance.now() - t).toBeLessThan(1000)
  })
})
