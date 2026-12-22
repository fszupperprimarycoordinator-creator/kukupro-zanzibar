import { expect, test, type Page } from '@playwright/test'
import { arrive, createFarm, logDeaths, offlineReady, open, signIn, uniquePhone } from './helpers'

/** Runs a save and waits for its upload. The label alone can still say Synced for a moment after saving. */
async function uploaded(page: Page, save: () => Promise<void>) {
  const reply = page.waitForResponse((r) => r.url().endsWith('push_ops') && r.ok())
  await save()
  await reply
  await expect(page.locator('.pill', { hasText: 'Synced' })).toBeVisible()
}

test('two phones and a worker: offline, reconnect, conflict, limited access (tests 9, 10, 18)', async ({ browser }) => {
  const owner = uniquePhone(), worker = uniquePhone()
  const phone = async () => { const c = await browser.newContext(); const p = await c.newPage(); await open(p); return { c, p } }
  const a = await phone()
  await createFarm(a.p, 'Shared Farm')
  await arrive(a.p, 'Layers house', 1000)
  await a.p.goto('/#/settings')
  await signIn(a.p, owner)
  await expect(a.p.locator('.pill', { hasText: 'Synced' })).toBeVisible()

  const b = await phone()
  await b.p.getByRole('button', { name: 'Sign in to an existing farm' }).click()
  await signIn(b.p, owner)
  await expect(b.p.getByRole('link', { name: /Layers house/ }).locator('.n')).toHaveText('1,000')

  // Phone A works offline while phone B works online.
  await offlineReady(a.p)
  await a.c.setOffline(true)
  await a.p.goto('/#/')
  await logDeaths(a.p, 4)
  await expect(a.p.locator('.pill', { hasText: '1 to send' })).toBeVisible()
  await uploaded(b.p, () => logDeaths(b.p, 2))
  const rename = async (p: typeof a.p, name: string) => {
    await p.goto('/#/settings')
    await p.locator('.card', { hasText: 'Farm details' }).getByRole('button', { name: 'Edit' }).click()
    await p.getByLabel('Farm name').fill(name)
    await p.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(p.getByRole('dialog')).toHaveCount(0)
  }
  await uploaded(b.p, () => rename(b.p, 'Name from B'))
  await rename(a.p, 'Name from A')
  await a.c.setOffline(false)
  await expect(a.p.locator('.pill', { hasText: '1 need you' })).toBeVisible()
  await expect(a.p.getByRole('row', { name: /Name from A/ })).toContainText('Name from B')
  await a.p.getByRole('button', { name: 'Use theirs' }).click()
  await expect(a.p.locator('.pill', { hasText: 'Synced' })).toBeVisible()
  await expect(a.p.locator('.top strong')).toHaveText('Name from B')
  await a.p.goto('/#/')
  await expect(a.p.getByRole('link', { name: /Layers house/ }).locator('.n')).toHaveText('994')

  // A worker sees one house and no money.
  await a.p.goto('/#/settings')
  await a.p.getByRole('button', { name: 'Add person' }).click()
  await a.p.getByLabel('Name').fill('Asha')
  await a.p.getByLabel('Phone').fill(worker)
  await a.p.getByLabel('Layers house').check()
  await uploaded(a.p, () => a.p.getByRole('button', { name: 'Save', exact: true }).click())
  await expect(a.p.getByRole('dialog')).toHaveCount(0)
  const w = await phone()
  await w.p.getByRole('button', { name: 'Sign in to an existing farm' }).click()
  await signIn(w.p, worker)
  await expect(w.p.locator('.house')).toHaveCount(1)
  await expect(w.p.getByRole('link', { name: 'Sales' })).toHaveCount(0)
  await w.p.goto('/#/finance')
  await expect(w.p.getByText('You do not have access')).toBeVisible()
  await w.p.goto('/#/')
  await uploaded(w.p, () => logDeaths(w.p, 1))
  await a.p.getByRole('button', { name: 'Sync now' }).click()
  await a.p.goto('/#/')
  await expect(a.p.getByRole('link', { name: /Layers house/ }).locator('.n')).toHaveText('993')
})
