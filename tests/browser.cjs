const { chromium } = require('playwright')
const { strict: assert } = require('node:assert')
const fs = require('node:fs'),
  path = require('node:path')
const root = path.resolve(__dirname, '../web')
const server = require('node:http').createServer((req, res) => {
  let name = req.url.replace(/^\/tage\//, '') || 'index.html'
  const target = path.resolve(root, name)
  if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) {
    res.writeHead(404)
    res.end()
    return
  }
  const mime = {
    js: 'application/javascript',
    css: 'text/css',
    html: 'text/html',
    svg: 'image/svg+xml',
    webmanifest: 'application/manifest+json',
    webp: 'image/webp',
    png: 'image/png',
    woff2: 'font/woff2',
  }
  res.setHeader('content-type', mime[name.split('.').pop()] || 'text/plain')
  fs.createReadStream(target).pipe(res)
})
async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH || undefined,
    headless: true,
  })
  const ctx = await browser.newContext({
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    viewport: { width: 390, height: 844 },
    acceptDownloads: true,
  })
  const page = await ctx.newPage(),
    errors = []
  page.setDefaultTimeout(5000)
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  const act = (a) =>
    page
      .locator('[data-a="' + a + '"]')
      .first()
      .click()
  const closed = () => page.locator('#modal').waitFor({ state: 'hidden' })
  const confirm = async () => {
    await page.locator('#confirm [value=yes]').click()
    await closed()
  }
  const wait = (selector) => page.waitForSelector(selector)
  const form = (k, v) => page.fill('#' + k, v)
  const submit = () => page.locator('[form=editor]').click()
  const save = async () => {
    await submit()
    await closed()
  }
  const upload = (value) =>
    page.setInputFiles('#import', {
      name: 'data.json',
      mimeType: 'application/json',
      buffer: Buffer.from(value),
    })
  const capture = async (name, fullPage = false) => {
    if (process.env.PREVIEW)
      await page.screenshot({ path: path.join(process.env.PREVIEW, name + '.png'), fullPage })
  }
  try {
    // Existing Pages users have path-scoped localStorage and often no background image.
    const legacy = await browser.newPage()
    await legacy.addInitScript(() => {
      const key = 'tageszaehler:' + encodeURIComponent('/tage/') + ':'
      const item = {
        id: 'legacy',
        name: 'Umzug',
        kind: 'all-day',
        date: '2034-01-03',
        time: '',
        timeZone: '',
        disambiguation: '',
        refDate: '',
        desc: '',
        units: ['days'],
        img: null,
      }
      localStorage.setItem(key + 'events', JSON.stringify([item]))
      localStorage.setItem(key + 'view', 'compact')
    })
    await legacy.goto('http://127.0.0.1:' + server.address().port + '/tage/')
    assert.equal(await legacy.innerText('.compact .name', { timeout: 10000 }), 'Umzug')
    assert.equal(await legacy.locator('article').count(), 1)
    await legacy.close()
    await page.goto('http://127.0.0.1:' + server.address().port + '/tage/')
    await wait('.hero')
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await page.clock.setFixedTime(new Date('2026-12-21T11:00:00Z'))
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (width === 390) await capture('mobile')
      if (width === 1440) await capture('pc', true)
    }
    await form('query', 'Stadtpark')
    assert.equal(await page.locator('article').count(), 1)
    await act('filter')
    await page.click('[data-value=all-day]')
    await wait('.empty')
    await act('reset')
    await act('compact')
    await wait('.compact')
    await act('cards')
    await page.setViewportSize({ width: 390, height: 844 })
    await act('new')
    await submit()
    await wait('#issue')
    await form('name', 'Herbst <Test>')
    await form('date', '2026-03-29')
    await form('time', '02:30:00')
    await submit()
    assert.match(await page.innerText('#issue'), /Zeitumstellung/)
    await form('date', '2026-10-25')
    await wait('#overlap')
    await page.selectOption('#which', 'later')
    await capture('editor')
    await page.reload()
    await act('draft')
    assert.equal(await page.inputValue('#name'), 'Herbst <Test>')
    await page
      .locator('#editor details')
      .last()
      .locator('summary')
      .click()
      .catch(() => {})
    if (!(await page.locator('#url').isVisible()))
      await page.locator('#editor details').last().locator('summary').click()
    await page.setInputFiles('#file', path.join(root, 'assets/party.webp'))
    await wait('#preview img')
    await save()
    await wait('.tile')
    assert.equal(await page.locator('article').count(), 1)
    await page.reload()
    await wait('.tile img')
    await act('detail')
    await act('edit')
    await form('name', 'Winter')
    await save()
    await wait('.tile')
    await act('calc')
    await form('start', '2035-09-11')
    await form('end', '2035-09-09')
    assert.match(await page.innerText('#answer'), /Rückwärts/)
    await page.reload()
    await act('calc')
    assert.equal(await page.inputValue('#end'), '2035-09-09')
    await act('settings')
    await page.click('[data-value=green]')
    await wait('html[data-accent="green"]')
    await page.click('[data-value=dark]')
    await wait('html[data-mode="dark"]')
    const dl = page.waitForEvent('download')
    await act('full')
    const text = fs.readFileSync(await (await dl).path(), 'utf8')
    assert.equal(JSON.parse(text).data.events[0].name, 'Winter')
    await upload('[]fail')
    await wait('#toast')
    await act('home')
    assert.equal(await page.locator('.name').innerText(), 'Winter')
    await act('detail')
    await act('delete')
    await confirm()
    await wait('.empty')
    await act('settings')
    await act('rescue')
    await page.selectOption('#copy', '1')
    await act('test')
    await act('adopt')
    await confirm()
    await wait('.tile')
    await act('settings')
    await upload(text)
    await act('adopt')
    await confirm()
    await wait('.tile')
    await ctx.setOffline(true)
    await page.reload()
    await wait('.tile')
    assert.equal(await page.locator('.name').innerText(), 'Winter')
    assert.equal(await page.getAttribute('html', 'data-mode'), 'dark')
    await act('settings')
    await act('purge')
    await page.check('#removeActive')
    await page.check('#removeCopies')
    await act('erase')
    await confirm()
    await page.waitForSelector('#modal', { state: 'hidden' })
    await act('home')
    await wait('.empty')
    await page.clock.setFixedTime(new Date('2032-05-01T10:00:00Z'))
    await act('new')
    await form('name', 'Start')
    await form('date', '2032-05-01')
    await form('time', '12:00:03')
    await save()
    await wait('.hero')
    await page.clock.setFixedTime(new Date('2032-05-01T10:00:04Z'))
    await wait('.tile')
    assert.match(await page.innerText('.tile .count'), /Seit.*1 Sekunde/)
    assert.deepEqual(errors, [])
    console.log(
      'OK: Navigation, responsive Layouts, Filter, Editor, Sommerzeit, Entwurf, Bild, Bearbeiten, Rechner, Darstellung, Löschung, Import, Rettung und Offline-Neustart',
    )
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-900))
    await capture('error')
    throw e
  } finally {
    await browser.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => server.close())
