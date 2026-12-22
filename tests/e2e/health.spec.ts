import { expect, test, type Page } from '@playwright/test'
import { arrive, createFarm, logDeaths, open } from './helpers'

const save = async (page: Page) => { await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0) }
test('a medicine blocks sales until its label period is entered and over (test 15)', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Health farm')
  await arrive(page, 'Layers', 100)
  await page.goto('/#/')
  await page.goto('/#/flocks')
  await page.getByRole('link', { name: /LAY-/ }).first().click()
  await page.getByRole('link', { name: 'Health', exact: true }).click()

  // Nothing is pre-filled: the period starts as "not known yet".
  await page.getByRole('button', { name: 'Record medicine or vaccine' }).click()
  await page.getByLabel('Product name on the label').fill('Test product')
  await expect(page.getByText('cannot be sold until the days are entered')).toBeVisible()
  await save(page)
  await expect(page.getByText(/birds and eggs not for sale, waiting time not entered/)).toBeVisible()

  const sell = async () => {
    await page.goto('/#/sale/new')
    await page.getByLabel('Product').selectOption({ label: 'Live birds' })
    await page.getByLabel('Quantity (birds)').or(page.getByLabel(/^Quantity/)).first().fill('2')
    await page.getByLabel('Unit price (TZS)').fill('9000')
  }
  await sell()
  await expect(page.getByRole('alert')).toContainText('until the waiting time for Test product is entered')
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()

  await page.goto('/#/health')
  await page.getByRole('button', { name: 'Enter waiting time' }).click()
  const meat = page.getByRole('group', { name: 'Birds and meat' })
  const egg = page.getByRole('group', { name: 'Eggs' })
  await meat.getByText('Days are stated').click()
  await page.getByLabel('Days to wait before selling birds').fill('0')
  await egg.getByText('Days are stated').click()
  await page.getByLabel('Days to wait before selling eggs').fill('4')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Which label')
  await page.getByLabel(/Which label/).fill('Test label')
  await save(page)

  // Birds may now be sold; eggs collected today may not.
  await sell()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('heading', { name: /^Receipt/ })).toBeVisible()
  await page.goto('/#/')
  await logDeaths(page, 0, 60)
  await page.goto('/#/sale/new')
  await page.getByLabel(/^Quantity/).fill('1')
  await page.getByLabel('Unit price (TZS)').fill('9000')
  await expect(page.getByRole('alert')).toContainText('Only 0 eggs may be sold')
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled()
  await page.goto('/#/')
  await page.getByRole('link', { name: /60 eggs in stock must not be sold/ }).click()
  await page.getByRole('button', { name: 'Record as discarded' }).click()
  await save(page)
  await expect(page.getByRole('heading', { name: 'Eggs that must not be sold' })).toHaveCount(0)
})
