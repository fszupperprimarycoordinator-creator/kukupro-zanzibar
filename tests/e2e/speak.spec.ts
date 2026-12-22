import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { arrive, createFarm, offlineReady, open } from './helpers'

/** A stand-in for the browser's speech recognition: says one line, or fails, when told to. */
const microphone = (page: Page) => page.addInitScript(() => {
  const w = window as never as Record<string, unknown>
  const log: string[] = []
  class Fake {
    lang = ''; onresult: ((e: unknown) => void) | null = null; onerror: ((e: unknown) => void) | null = null; onend: (() => void) | null = null
    start() { log.push(`start ${this.lang}`); w.mic = this }
    stop() { this.onend?.() }
    abort() { log.push('abort') }
    say(text: string) { this.onresult?.({ results: [Object.assign([{ transcript: text }], { isFinal: true })] }) }
    fail(error: string) { this.onerror?.({ error }); this.onend?.() }
  }
  w.micLog = log; w.SpeechRecognition = w.webkitSpeechRecognition = Fake
})
const mic = (page: Page, how: 'say' | 'fail', what: string) => page.evaluate(([h, x]) => (window as never as { mic: Record<string, (s: string) => void> }).mic[h!]!(x!), [how, what])
const log = (page: Page) => page.evaluate(() => (window as never as { micLog: string[] }).micLog)

test('a spoken sentence fills in the log after consent, and saves nothing by itself', async ({ page }) => {
  await microphone(page)
  await open(page)
  await createFarm(page, 'Voice farm')
  await arrive(page, 'Layer', 100)
  await page.goto('/#/log')
  await page.getByRole('button', { name: 'SW, Kiswahili' }).click()
  await page.getByRole('button', { name: 'Sema au andika sentensi' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toContainText('Google')
  await expect(sheet.getByRole('button', { name: 'Sema sasa' })).toHaveCount(0)
  await sheet.getByRole('button', { name: /Nakubali/ }).click()
  await sheet.getByRole('button', { name: 'Sema sasa' }).click()
  await mic(page, 'fail', 'not-allowed')
  await expect(sheet.getByRole('alert')).toContainText('Maikrofoni imezuiwa')
  await sheet.getByRole('button', { name: 'Sema sasa' }).click()
  await mic(page, 'say', 'kuku watatu wamekufa mayai 80 yamepasuka mawili banda 5')
  await sheet.getByRole('button', { name: 'Nimemaliza' }).click()
  expect(await log(page)).toEqual(['start sw-TZ', 'start sw-TZ'])
  await expect(sheet.locator('dl')).toContainText('Vifo3')
  await expect(sheet).toContainText('Hazikutumika: 5')
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/speak-sw.png` })
  await sheet.getByRole('button', { name: 'Weka kwenye fomu' }).click()
  await expect(page.getByLabel('Vifo', { exact: true })).toHaveValue('3')
  await expect(page.getByLabel('Jumla', { exact: true })).toHaveValue('80')
  await expect(page.locator('main')).toContainText('Bado haijahifadhiwa')
  const saved = () => page.evaluate(() => new Promise<number>((ok) => { void indexedDB.databases().then((all) => { const r = indexedDB.open(all.find((d) => d.name?.startsWith('kukupro'))!.name!); r.onsuccess = () => { const q = r.result.transaction('daily_flock_logs').objectStore('daily_flock_logs').count(); q.onsuccess = () => { ok(q.result); r.result.close() } } }) }))
  expect(await saved()).toBe(0)
  await page.getByRole('button', { name: 'Kagua na uhifadhi' }).click()
  await expect(page.getByRole('heading', { name: 'Je, hii ni sahihi?' })).toBeVisible()
  await expect(page.locator('main')).toContainText('kuku watatu wamekufa')
  expect(await saved()).toBe(0)
  await page.getByRole('button', { name: 'Hifadhi', exact: true }).click()
  await expect.poll(saved).toBe(1)
})

test('typing a sentence works offline, and closing the sheet stops listening', async ({ page, context }) => {
  await microphone(page)
  await open(page)
  await createFarm(page, 'Quiet farm')
  await arrive(page, 'Broiler', 100)
  await offlineReady(page)
  await page.goto('/#/log')
  await page.getByRole('button', { name: 'Speak or type a sentence' }).click()
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: /I agree/ }).click()
  await sheet.getByRole('button', { name: 'Speak now' }).click()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  expect(await log(page)).toEqual(['start en-GB', 'abort'])
  await context.setOffline(true)
  await page.getByRole('button', { name: 'Speak or type a sentence' }).click()
  await expect(sheet).toContainText('Speaking needs the internet')
  await sheet.getByLabel('Your sentence').fill('no birds died')
  await expect(sheet).toContainText('no figures were taken')
  // Broilers lay no eggs here, so those stay out.
  await sheet.getByLabel('Your sentence').fill('two birds died yesterday, 10 eggs')
  await expect(sheet).toContainText('another day')
  await expect(sheet).toContainText('Not used: Eggs')
  await sheet.getByRole('button', { name: 'Put it in the form' }).click()
  await expect(page.getByLabel('Deaths', { exact: true })).toHaveValue('2')
  await page.getByRole('button', { name: 'Speak or type a sentence' }).click()
  await sheet.getByRole('button', { name: 'Stop using the microphone' }).click()
  await expect(sheet.getByRole('button', { name: /I agree/ })).toBeVisible()
})
