import { expect, test } from '@playwright/test'
import { createFarm, offlineReady, open, signIn, uniquePhone } from './helpers'

// Found on a real phone: Android pauses a window in the background. If that window had just begun a read,
// the browser made every other KukuPro window wait up to a minute for it, at each save.
test('a window left in the background does not hold up the one in use', async ({ browser }) => {
  const phone = uniquePhone()
  const first = await browser.newContext()
  const a = await first.newPage()
  await open(a)
  await createFarm(a, 'Shamba la Mbali')
  await a.goto('/#/settings')
  await signIn(a, phone)
  await expect(a.locator('.pill', { hasText: 'Synced' })).toBeVisible()
  await first.close()

  const context = await browser.newContext()
  const behind = await context.newPage()
  // While `paused`, any read this window begins stays open, as in a window the phone has paused.
  // Set before the page loads: the database layer keeps its own copy of this function.
  await behind.addInitScript(() => {
    const begin = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = begin.apply(this, args)
      if ((window as unknown as { paused?: boolean }).paused) { tx.objectStore(tx.objectStoreNames[0]!).count(); const until = performance.now() + 20_000; while (performance.now() < until); }
      return tx
    }
  })
  await open(behind)
  await offlineReady(behind)
  await behind.evaluate(() => {
    const w = window as unknown as { away: boolean }
    w.away = true
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (w.away ? 'hidden' : 'visible') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => w.away })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await behind.waitForTimeout(500)
  await behind.evaluate(() => { (window as unknown as { paused: boolean }).paused = true })

  const page = await context.newPage()
  await open(page)
  await page.getByRole('button', { name: 'Sign in to an existing farm' }).click()
  await signIn(page, phone)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 8_000 })

  // Back in front, it catches up by itself.
  await behind.evaluate(() => { Object.assign(window, { away: false, paused: false }); document.dispatchEvent(new Event('visibilitychange')) })
  await expect(behind.getByRole('heading', { name: 'Overview' })).toBeVisible({ timeout: 8_000 })
  await context.close()
})

test('the first screen says what happens after signing in', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Sign in to an existing farm' }).click()
  let fail = true
  await page.route('**/rest/v1/rpc/my_farms', (r) => (fail ? r.abort() : r.continue()))
  await signIn(page, uniquePhone())
  await expect(page.getByText('could not be fetched')).toBeVisible()
  fail = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByText('no farm is linked to this number')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Set up my farm' })).toBeVisible()
})

test('leaving the app halfway through a form and coming back loses nothing', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Shamba')
  await page.getByRole('link', { name: /Layers house/ }).click()
  await page.getByRole('button', { name: 'Record arrival' }).click()
  await page.getByLabel('Birds received alive').fill('250')
  const show = (visible: boolean) => page.evaluate((v) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') })
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v })
    document.dispatchEvent(new Event('visibilitychange'))
  }, visible)
  await show(false)
  await page.waitForTimeout(500)
  await show(true)
  await expect(page.getByLabel('Birds received alive')).toHaveValue('250')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('main')).toContainText('250')
})
