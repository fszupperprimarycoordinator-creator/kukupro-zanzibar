import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { arrive, createFarm, offlineReady, open, signIn, uniquePhone } from './helpers'

const main = (page: Page) => page.locator('main')
const dialog = (page: Page) => page.getByRole('dialog')
const save = async (page: Page, name = 'Save') => { await dialog(page).getByRole('button', { name, exact: true }).click(); await expect(dialog(page)).toHaveCount(0) }
/** A large photo with a hidden location block, as a phone camera makes it. */
async function cameraPhoto(page: Page): Promise<Buffer> {
  const jpeg = Buffer.from(await page.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 3000; c.height = 2000
    const x = c.getContext('2d')!; x.fillStyle = '#4a7'; x.fillRect(0, 0, 3000, 2000)
    return [...new Uint8Array(await (await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/jpeg', 0.5))).arrayBuffer())]
  }))
  const hidden = Buffer.from('Exif\0\0GPS-SECRET-LOCATION'), size = hidden.length + 2
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, size >> 8, size & 255]), hidden, jpeg.subarray(2)])
}

test('tasks: add, finish, repeat, correct', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Task farm')
  await page.goto('/#/tasks')
  await main(page).getByRole('button', { name: 'New task' }).click()
  await page.getByLabel('What needs doing?').fill('Clean drinkers')
  await page.getByLabel(/^Repeat after/).fill('3')
  await expect(dialog(page)).toContainText('Only the owner and managers see it')
  await save(page)
  await page.goto('/#/')
  await expect(main(page)).toContainText('Clean drinkers')
  await page.goto('/#/tasks')
  await main(page).getByRole('button', { name: 'Mark done: Clean drinkers' }).click()
  await expect(dialog(page)).toContainText('Next due')
  await save(page, 'Mark done')
  await expect(page.getByRole('heading', { name: 'Coming up' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Do now' })).toHaveCount(0)
  await main(page).getByRole('link', { name: /Clean drinkers/ }).first().click()
  await main(page).getByRole('button', { name: /^Correct/ }).click()
  await page.getByLabel(/^Reason/).fill('Not finished')
  await dialog(page).getByRole('button').last().click()
  await expect(main(page)).toContainText('Not done yet')
})

test('a photo: hidden location removed, taken offline, opened on another phone, then removed', async ({ browser }) => {
  const owner = uniquePhone()
  const phone = async () => { const c = await browser.newContext(); const p = await c.newPage(); await open(p); return { c, p } }
  const a = await phone()
  await createFarm(a.p, 'Photo farm')
  await arrive(a.p, 'Layers house', 100)
  const flock = a.p.url()
  await a.p.goto('/#/settings')
  await signIn(a.p, owner)
  await expect(a.p.locator('.pill', { hasText: 'Synced' })).toBeVisible()

  const photo = await cameraPhoto(a.p)
  expect(photo.includes('GPS-SECRET')).toBe(true)
  await offlineReady(a.p)
  await a.c.setOffline(true)
  await a.p.goto(flock)
  await a.p.getByRole('button', { name: 'Add photo or document' }).click()
  await a.p.getByLabel('Photo or PDF').setInputFiles({ name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('no picture') })
  await expect(dialog(a.p)).toContainText('This file cannot be read')
  await a.p.getByLabel('Photo or PDF').setInputFiles({ name: 'IMG.jpg', mimeType: 'image/jpeg', buffer: photo })
  await expect(dialog(a.p).getByAltText('Chosen photo')).toBeVisible()
  await a.p.getByLabel(/^Name/).fill('Wet litter')
  await save(a.p)
  await a.p.getByRole('link', { name: /Wet litter/ }).click()
  await expect(main(a.p)).toContainText('On this phone only')
  await a.c.setOffline(false)
  await expect(a.p.locator('.pill', { hasText: 'Synced' })).toBeVisible()
  await expect(main(a.p)).not.toContainText('On this phone only')

  const b = await phone()
  await b.p.getByRole('button', { name: 'Sign in to an existing farm' }).click()
  await signIn(b.p, owner)
  await expect(b.p.locator('.house')).toHaveCount(4)
  await b.p.goto('/#/documents')
  await b.p.getByRole('link', { name: /Wet litter/ }).click()
  await expect(main(b.p)).toContainText('not on this phone')
  await b.p.getByRole('button', { name: /^Download/ }).click()
  const picture = b.p.getByAltText('Wet litter')
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight])).toEqual([1600, 1067])
  const got = b.p.waitForEvent('download')
  await b.p.getByRole('button', { name: 'Share' }).click()
  const file = await readFile(await (await got).path())
  expect(file.includes('GPS-SECRET')).toBe(false)
  expect(file.includes('Exif')).toBe(false)

  await b.p.getByRole('button', { name: 'Remove' }).click()
  await b.p.getByLabel(/^Reason/).fill('Blurred')
  // "Synced" can still be showing from before, so wait for the removal itself to be sent.
  const sent = b.p.waitForResponse((r) => r.url().includes('/push_ops') && r.ok())
  await dialog(b.p).getByRole('button', { name: 'Remove' }).click()
  await expect(main(b.p)).toContainText('No photos or documents yet')
  await sent
  await expect(b.p.locator('.pill', { hasText: 'Synced' })).toBeVisible()
  await a.p.goto('/#/settings')
  await a.p.getByRole('button', { name: 'Sync now' }).click()
  await a.p.goto('/#/documents')
  await expect(main(a.p)).toContainText('No photos or documents yet')
})
