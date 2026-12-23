import { spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readLink } from '../src/products/boxwire/author/link.js'

const script = fileURLToPath(new URL('./boxwire-render.mjs', import.meta.url))
const GOOD = `{
  // comments are allowed
  "format": "boxwire-diagram", "version": 1, "name": "Café → 日本",
  "nodes": [{ "id": "a", "kind": "service", "label": "A" }]
}
`
const BAD = GOOD.replace('"service"', '"servce"')

describe('boxwire-render', () => {
  let dir
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'boxwire-render-test-')) })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const file = (name, text) => { writeFileSync(join(dir, name), text); return join(dir, name) }
  // there is no Chrome at this path, so a run that gets as far as drawing fails
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, CHROME: join(dir, 'no-chrome') } })
    return { status, stdout, stderr }
  }

  it('prints a link that opens exactly the file, without Chrome', async () => {
    const { status, stdout } = run('--link-only', file('a.boxwire-diagram.json', GOOD))
    expect(status).toBe(0)
    const link = new URL(/https:\S+/.exec(stdout)[0])
    expect(link.origin + link.pathname).toBe('https://www.kushaldhakla.com/products/boxwire')
    expect(await readLink(link.hash, { measure: () => 0 })).toMatchObject({ errors: [], source: GOOD })
    expect(readdirSync(dir)).toEqual(['a.boxwire-diagram.json'])
  })

  it("prints every file's problems with their paths and draws nothing", () => {
    const { status, stdout } = run(file('good.json', GOOD), file('bad.json', BAD), file('board.json', '{"format":"boxwire"}'), file('text.json', 'hello'), join(dir, 'missing.json'))
    expect(status).toBe(1)
    expect(stdout).toContain('error nodes[0].kind: unknown kind "servce". Did you mean "service"?')
    expect(stdout).toContain("The file isn't valid JSON")
    expect(stdout).toContain('no such file')
    expect(stdout).not.toContain('https:')
    expect(readdirSync(dir).filter((f) => f.endsWith('.svg'))).toEqual([])
  })

  it('refuses two files whose pictures would have the same name', () => {
    const [a, b] = [file('flow.boxwire-diagram.json', GOOD), file('flow.json', GOOD)]
    const { status, stdout } = run(a, b)
    expect(status).toBe(1)
    expect(stdout).toContain(`Its pictures would replace those of ${a}`)
    expect(run(a, a).stderr).toContain("Google Chrome isn't at") // the same file twice is no clash
    expect(run('--link-only', a, b).status).toBe(0)
  })

  it("gives the diagrams only to the browser it started, and doesn't show the way to them in its arguments", () => {
    // stands in for Chrome: follows the start page, then asks for the job with and without the secret part of the address
    const chrome = file('chrome.mjs', `#!${process.execPath}
      import { readFileSync, writeFileSync } from 'node:fs'
      const page = /http:[^'"]+/.exec(readFileSync(new URL(process.argv.at(-1)), 'utf8'))[0]
      const get = async (path) => (await fetch(new URL(path, page))).text()
      writeFileSync(${JSON.stringify(join(dir, 'seen.json'))}, JSON.stringify({ args: process.argv.join(' '), page, job: await get('job'), others: await Promise.all(['/job', '/__job', '/'].map(get)) }))
    `)
    chmodSync(chrome, 0o755)
    const { stderr } = spawnSync(process.execPath, [script, file('a.json', GOOD.replace('"A"', '"\\u0142"'))], { encoding: 'utf8', env: { ...process.env, CHROME: chrome } })
    expect(stderr).toContain('Chrome closed before the drawing was done.')
    const { args, page, job, others } = JSON.parse(readFileSync(join(dir, 'seen.json'), 'utf8'))
    expect(args).not.toContain(new URL(page).host)
    expect(args).not.toContain('--remote-debugging-port') // that would let them read the page through Chrome
    expect(JSON.parse(job).letters).toContain('ł') // written as an escape, but its font has to be loaded
    expect(others.join()).not.toContain('boxwire-diagram')
  }, 20000)

  it('says when Chrome is missing', () => {
    const { status, stderr } = run(file('a.json', GOOD))
    expect(status).toBe(1)
    expect(stderr).toContain(`Google Chrome isn't at ${join(dir, 'no-chrome')}`)
  })

  it.each([[[]], [['--paper', 'white', 'a.json']], [['--papr', '#ffffff,#0d1117', 'a.json']]])('explains itself when called with %j', (args) => {
    const { status, stderr } = run(...args)
    expect(status).toBe(1)
    expect(stderr).toContain('Usage: node scripts/boxwire-render.mjs')
  })
})
