import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { open } from './helpers'

const SCREENS = ['/', '/log', '/flocks', '/sales', '/sale/new', '/health', '/growth', '/stock', '/finance', '/budget', '/budget/plan', '/budget/housing', '/budget/whatif', ...['operations', 'register', 'mortality', 'growth', 'feed', 'health', 'eggs', 'stock', 'sales', 'pnl', 'batch_pnl', 'budget'].map((r) => `/reports/${r}`), '/settings', '/more']
/** One flock with weighings and one without. */
const growthPages = async (page: import('@playwright/test').Page) => { await page.goto('/#/growth'); return page.locator('main a.item').evaluateAll((all) => all.slice(0, 2).map((a) => a.getAttribute('href')!.slice(1))) }
for (const lang of ['en', 'sw'] as const) {
  test(`every screen in ${lang}: fits a small phone, no errors, accessible`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await open(page, lang)
    await page.getByRole('button', { name: lang === 'en' ? 'Try the demo farm' : 'Jaribu shamba la mfano' }).click()
    await expect(page.locator('.house')).toHaveCount(4)
    await expect(page.locator('.demo')).toBeVisible()
    const flock = (await page.locator('.house').last().getAttribute('href'))!.slice(1)
    await page.goto('/#/log')
    const log = (await page.locator('main .item').first().getAttribute('href'))!.slice(1)
    const problems: string[] = []
    for (const s of [...SCREENS, flock, log, flock.replace('flock', 'health'), ...(await growthPages(page))]) {
      await page.goto(`/#${s}`)
      await expect(page.locator('h1')).toBeVisible()
      await page.waitForTimeout(80)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (over > 0) problems.push(`${s}: ${over}px too wide`)
      const { violations } = await new AxeBuilder({ page }).analyze()
      for (const v of violations) problems.push(`${s}: ${v.id} ${v.nodes[0]!.html.slice(0, 140)}`)
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${lang}${s.replace(/\/[0-9a-f-]{36}/, '').replaceAll('/', '_')}.png`, fullPage: true })
    }
    expect(problems).toEqual([])
    expect(errors).toEqual([])
  })
}
