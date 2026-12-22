import { expect, type Page } from '@playwright/test'
export async function open(page: Page, lang: 'en' | 'sw' = 'en') {
  await page.addInitScript((l) => { if (!localStorage.getItem('lang')) localStorage.setItem('lang', l) }, lang)
  await page.goto('/')
}
export async function createFarm(page: Page, name: string) {
  await page.getByRole('button', { name: 'Set up my farm' }).click()
  await page.getByLabel('Farm name').fill(name)
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Create farm' }).click()
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
}
export async function arrive(page: Page, house: string, birds: number) {
  await page.getByRole('link', { name: new RegExp(house) }).click()
  await page.getByRole('button', { name: 'Record arrival' }).click()
  await page.getByLabel('Birds received alive').fill(String(birds))
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}
export async function logDeaths(page: Page, deaths: number, eggs = 0) {
  await page.getByRole('link', { name: 'Record today' }).first().click()
  const feed = page.getByRole('heading', { name: 'Which flock?' })
  if (await feed.isVisible()) await page.locator('main .item').first().click()
  await page.getByLabel('Deaths', { exact: true }).fill(String(deaths))
  if (eggs) await page.getByLabel('Total collected').fill(String(eggs))
  await page.getByRole('button', { name: 'Check and save' }).click()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Round saved' })).toBeVisible()
}
export async function signIn(page: Page, phone: string) {
  await page.getByLabel('Phone').fill(phone)
  await page.getByRole('button', { name: 'Send code' }).click()
  await page.getByLabel('Code from SMS').fill('123456')
  await page.getByRole('button', { name: 'Confirm' }).click()
}
export const offlineReady = (page: Page) => page.evaluate(async () => { await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller && !(await caches.keys()).length) await new Promise((r) => setTimeout(r, 100)) })
export const uniquePhone = () => `+2557${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`
