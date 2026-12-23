// Checks authored Boxwire diagrams, draws each as a light and a dark SVG beside its file, and prints the
// link that opens it in Boxwire. If any file has an error, it prints them all, writes nothing and exits 1.
//   node scripts/boxwire-render.mjs path/to/a.boxwire-diagram.json [more files]
// --paper '#ffffff,#0d1117'  page colours for light and dark (these are GitHub's); default: Boxwire's own
// --link-only                check and print the link, but don't draw
// Drawing goes through the app's own SVG export in a headless Chrome (CHROME=path to use another one), because
// only a browser can measure text; it needs a connection for the Inter font.

import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as absolute } from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { deflateRawSync } from 'node:zlib'
import { parseImport, reportText } from '../src/products/boxwire/author/import.js'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const USAGE = "Usage: node scripts/boxwire-render.mjs FILE... [--paper '#ffffff,#0d1117'] [--link-only]"
const linkOf = (text) => 'https://www.kushaldhakla.com/products/boxwire#diagram=' + deflateRawSync(text, { level: 9 }).toString('base64url')

const MODULES = ['author/import.js', 'editor/editor.js', 'export/svg.js', 'core/text.js', 'render/theme.js'].map((path) => `/src/products/boxwire/${path}`)

// Runs in Chrome.
const PAGE = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/fonts.css"><script type="module">
  let answer
  try {
    const [{ parseImport }, { createEditor }, { embedFontCss, exportSvg }, { FONTS }, { THEMES }] = await Promise.all(${JSON.stringify(MODULES)}.map((path) => import(path)))
    const { texts, letters, paper } = await (await fetch('job')).json()
    // boxes are sized around their text, so the fonts have to be there before anything is measured
    const fontCss = await embedFontCss(letters + letters.toUpperCase())
    const missing = Object.values(FONTS).map((stack) => stack.split(',')[0].replaceAll('"', '')).filter((family) => !fontCss.includes(family))
    if (missing.length) throw new Error('The font ' + missing.join(' and ') + " couldn't be loaded. Check the connection.")
    const sheet = new CSSStyleSheet() // not a <style>: the export would find these faces and embed them twice
    sheet.replaceSync(fontCss)
    document.adoptedStyleSheets = [sheet]
    await Promise.all([...document.fonts].map((font) => font.load()))
    answer = { drawings: [] }
    for (const text of texts) {
      const { errors, warnings, board } = parseImport(text)
      const drawing = { errors, warnings }
      answer.drawings.push(drawing)
      if (errors.length) continue
      const editor = createEditor(board)
      for (const theme of ['light', 'dark']) drawing[theme] = await exportSvg(editor, { theme: { ...THEMES[theme], ...(paper && { paper: paper[theme] }) } })
    }
  } catch (error) {
    answer = { error: error.message }
  }
  await fetch('answer', { method: 'POST', body: JSON.stringify(answer) })
</script>`

/** What PAGE answers for these files: { drawings } or { error }. */
async function draw(texts, paper) {
  if (!existsSync(CHROME)) return { error: `Google Chrome isn't at ${CHROME}. Set CHROME to its path, or use --link-only.` }
  const { createServer } = await import('vite')
  const temp = mkdtempSync(join(tmpdir(), 'boxwire-render-'))
  const { promise, resolve } = Promise.withResolvers()
  const letters = texts.join().replace(/\\u([\da-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
  // Other accounts on this machine can reach the server and see Chrome's arguments, but can't read the temporary
  // folder. So the page has a secret address, and Chrome gets it from a file there.
  const secret = randomUUID()
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), configFile: false, cacheDir: join(temp, 'vite'), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null }, optimizeDeps: { entries: MODULES.map((path) => path.slice(1)) },
    plugins: [{
      name: 'boxwire-render',
      configureServer: (server) => void server.middlewares.use((req, res, next) => {
        if (req.url === `/${secret}/page`) res.setHeader('content-type', 'text/html').end(PAGE)
        else if (req.url === `/${secret}/job`) res.end(JSON.stringify({ texts, letters, paper }))
        else if (req.url === `/${secret}/answer`) {
          const parts = []
          req.on('data', (part) => parts.push(part)).on('end', () => { res.end(); resolve(JSON.parse(Buffer.concat(parts))) })
        } else next()
      }),
    }],
  })
  await vite.listen()
  const start = join(temp, 'start.html')
  writeFileSync(start, `<script>location = 'http://127.0.0.1:${vite.httpServer.address().port}/${secret}/page'</script>`)
  const chrome = spawn(CHROME, ['--headless=new', `--user-data-dir=${join(temp, 'chrome')}`, '--no-first-run', pathToFileURL(start).href], { stdio: 'ignore' })
  const closed = new Promise((done) => chrome.on('exit', done).on('error', done))
  closed.then(() => resolve({ error: 'Chrome closed before the drawing was done.' }))
  const timer = setTimeout(() => resolve({ error: 'Chrome gave no answer within 60 seconds.' }), 60000)
  const answer = await promise
  clearTimeout(timer)
  chrome.kill()
  await Promise.all([closed, vite.close()])
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  return answer
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

let options, files
try {
  ({ values: options, positionals: files } = parseArgs({ allowPositionals: true, options: { paper: { type: 'string' }, 'link-only': { type: 'boolean' } } }))
} catch (error) {
  fail(`${error.message}\n${USAGE}`)
}
const [, light, dark] = /^(#[\da-f]{6}),(#[\da-f]{6})$/i.exec(options.paper ?? '') ?? []
if (!files.length || (options.paper !== undefined && !light)) fail(USAGE)

let reports = files.map((file) => {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch (error) {
    return { file, errors: [{ message: error.message }], warnings: [] }
  }
  const report = parseImport(text, { measure: () => 0 }) // sizes are checked in Chrome, with the real fonts
  if (report.kind === 'board' && !report.errors.length) report.errors.push({ message: 'This is a saved board. Only "boxwire-diagram" files can be drawn.' })
  return { ...report, file, text }
})
const pictureOf = (file) => file.replace(/(\.boxwire-diagram)?\.jsonc?$/, '')
if (!options['link-only']) {
  const drawnFrom = new Map()
  for (const { file, errors } of reports) {
    const picture = absolute(pictureOf(file)), other = drawnFrom.get(picture)
    if (other && absolute(other) !== absolute(file)) errors.push({ message: `Its pictures would replace those of ${other}. Rename one of the two files.` })
    drawnFrom.set(picture, other ?? file)
  }
}
const failed = () => reports.some((report) => report.errors.length)
if (!failed() && !options['link-only']) {
  const { error, drawings } = await draw(reports.map((report) => report.text), light && { light, dark })
  if (error) fail(error)
  reports = reports.map(({ file, text }, i) => ({ file, text, ...drawings[i] }))
}
for (const report of reports) {
  console.log(`== ${report.file}`)
  if (report.errors.length || report.warnings.length) console.log(reportText(report))
  if (failed()) continue
  for (const theme of ['light', 'dark'].filter((name) => report[name])) {
    const path = `${pictureOf(report.file)}.${theme}.svg`
    writeFileSync(path, report[theme].svg + '\n')
    console.log(`${path} (${report[theme].width}×${report[theme].height})`)
  }
  console.log(linkOf(report.text))
}
process.exitCode = failed() ? 1 : 0
