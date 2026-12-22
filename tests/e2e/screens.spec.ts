import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { open } from './helpers'

const SCREENS = ['/', '/log', '/flocks', '/sales', '/sale/new', '/health', '/growth', '/farm', '/farm/edit', '/market', '/weather', '/reports/market', '/tasks', '/documents', '/purchases', '/order/new', '/supplier/none', '/stock', '/finance', '/budget', '/budget/actual', '/budget/plan', '/budget/housing', '/budget/whatif', ...['operations', 'register', 'mortality', 'growth', 'feed', 'health', 'eggs', 'stock', 'purchases', 'sales', 'pnl', 'batch_pnl', 'budget', 'forecast', 'tasks', 'documents'].map((r) => `/reports/${r}`), '/settings', '/more']
/** Pages reached from a list: one flock with weighings and one without; every demo supplier and order. */
const links = async (page: import('@playwright/test').Page, list: string, max: number) => { await page.goto(`/#/${list}`); await page.locator('main a.item').first().waitFor(); return page.locator('main a.item').evaluateAll((all, n) => all.slice(0, n).map((a) => a.getAttribute('href')!.slice(1)), max) }
// Two halves, so they can run at the same time.
for (const lang of ['en', 'sw'] as const) for (const half of [0, 1]) {
  test(`every screen in ${lang}, half ${half + 1}: fits a small phone, no errors, accessible`, async ({ page }) => {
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
    const all = [...SCREENS, flock, log, flock.replace('flock', 'health'), ...(await links(page, 'growth', 2)), ...(await links(page, 'purchases', 20)), ...(await links(page, 'documents', 5)), ...(await page.goto('/#/tasks'), await page.locator('main a[href^="#/task/"]').first().waitFor(), await page.locator('main a[href^="#/task/"]').evaluateAll((all) => all.slice(0, 2).map((x) => x.getAttribute('href')!.slice(1))))]
    for (const s of all.filter((_, i) => i % 2 === half)) {
      await page.goto(`/#${s}`)
      await expect(page.locator('h1')).toBeVisible()
      await page.waitForTimeout(80)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (over > 0) problems.push(`${s}: ${over}px too wide`)
      const { violations } = await new AxeBuilder({ page }).analyze()
      for (const v of violations) problems.push(`${s}: ${v.id} ${v.nodes[0]!.html.slice(0, 140)}`)
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${lang}${s.replace(/\/[0-9a-f-]{36}/, '').replaceAll('/', '_')}-${all.indexOf(s)}.png`, fullPage: true })
    }
    expect(problems).toEqual([])
    expect(errors).toEqual([])
  })
}
