import { expect, test, type Page } from '@playwright/test'
import { createFarm, open } from './helpers'

const main = (page: Page) => page.locator('main')
const save = async (page: Page) => { await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0) }
test('supplier, order, part delivery on credit, payment', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Order farm')
  await page.goto('/#/purchases')
  await expect(main(page)).toContainText('The app suggests none')
  await page.getByRole('button', { name: 'Add supplier' }).click()
  await page.getByLabel('Name').fill('Test mill')
  await page.getByLabel('Feed', { exact: true }).check()
  await save(page)
  await expect(page.getByRole('heading', { name: 'Test mill' })).toBeVisible()

  await main(page).getByRole('link', { name: 'New order' }).click()
  await expect(page.getByLabel('Supplier', { exact: true })).toHaveValue(/.+/)
  await page.getByLabel('Item', { exact: true }).selectOption({ index: 1 })
  await page.getByLabel('Quantity').fill('10')
  await expect(main(page)).toContainText('1 without a price')
  await page.getByLabel(/^Price per/).fill('60000')
  await expect(main(page)).toContainText('Order total: TZS 600,000')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(main(page)).toContainText('Waiting for delivery')

  // Paid in advance: covers the first delivery, and the rest stays with the supplier.
  await page.getByRole('button', { name: 'Pay in advance' }).click()
  await page.getByLabel(/^Amount/).fill('30000')
  await save(page)
  await expect(main(page)).toContainText('Not used yet: TZS 30,000')

  await page.getByRole('button', { name: 'Record delivery' }).click()
  await page.getByLabel(/^Arrived/).fill('4')
  await expect(page.getByRole('dialog').locator('fieldset input').nth(1)).toHaveValue('240000')
  await page.getByLabel(/^Delivery charge/).fill('10000')
  await expect(page.getByRole('dialog')).toContainText('Invoice total: TZS 250,000')
  await expect(page.getByRole('dialog')).toContainText('Left to pay: TZS 220,000')
  await save(page)
  await expect(main(page)).toContainText('Partly received')
  await expect(main(page)).toContainText('received: 4')
  await expect(main(page)).toContainText('Not used yet: TZS 0')

  await main(page).getByRole('link', { name: 'Test mill' }).click()
  await page.getByRole('button', { name: 'Pay supplier' }).click()
  await page.getByLabel(/^Amount/).fill('50000')
  await save(page)
  await expect(main(page)).toContainText('170,000')
  await page.goto('/#/stock')
  await main(page).locator('a.item').first().click()
  await expect(main(page)).toContainText('On order')
})
