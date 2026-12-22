import { expect, test, type Page } from '@playwright/test'
import { arrive, createFarm, open } from './helpers'

const save = async (page: Page) => { await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0) }
test('feed conversion stays hidden until the data allows it (test 13)', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Growth farm')
  await arrive(page, 'Broiler', 100)
  await page.goto('/#/growth')
  await page.locator('main').getByRole('link', { name: /BRO-/ }).click()
  await page.getByRole('button', { name: 'Record weighing' }).click()

  // One by one, in grams; a kilogram figure typed as grams is caught.
  await page.getByText('One by one', { exact: true }).click()
  await page.getByLabel('Weight of each bird').fill('1.2 1.3')
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('grams or kilograms')
  await page.getByLabel('Weight of each bird').fill('1000 1000 1000 1000 1000 1000 1000 1000\n800 1200')
  await expect(page.getByRole('dialog')).toContainText('10 birds, average 1.00 kg')
  await save(page)
  await expect(page.locator('main')).toContainText('1.00 kg')
  await expect(page.locator('main')).toContainText('80%')
  await expect(page.locator('main')).toContainText('Not enough data. Two weighings on different days are needed.')
  await expect(page.getByText('Liveweight FCR', { exact: true })).toHaveCount(0)

  // Together in a crate.
  await page.getByRole('button', { name: 'Record weighing' }).click()
  await page.getByLabel('Birds weighed').fill('10')
  await page.getByLabel('Total weight (kg)').fill('12.5')
  await page.getByLabel('Empty crate (kg)').fill('2.5')
  await expect(page.getByRole('dialog')).toContainText('average 1.00 kg')
  await save(page)
  await page.getByRole('button', { name: /^Correct/ }).first().click()
  await page.getByRole('dialog').getByRole('textbox').fill('typed twice')
  await page.getByRole('dialog').getByRole('button').last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('main')).toContainText('10 birds weighed')

  // A target needs a source, and the example is labelled as one.
  await page.goto('/#/growth')
  await page.getByRole('button', { name: 'Add target' }).click()
  await page.getByRole('button', { name: 'Fill in the example for broilers' }).click()
  await save(page)
  await expect(page.locator('main')).toContainText('Example, not verified')
})
