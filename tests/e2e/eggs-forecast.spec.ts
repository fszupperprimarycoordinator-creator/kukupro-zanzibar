import { expect, test } from '@playwright/test'
import { arrive, createFarm, logDeaths, open } from './helpers'

test('weigh eggs, correct it, and see money beside the plan', async ({ page }) => {
  await open(page)
  await createFarm(page, 'Egg farm')
  await arrive(page, 'Layers', 100)
  const main = page.locator('main'), dialog = page.getByRole('dialog')
  await page.goto('/#/growth')
  await main.getByRole('link', { name: /LAY-/ }).click()
  // Nothing about eggs until the flock lays.
  await expect(page.getByRole('button', { name: 'Record weighing' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Weigh eggs' })).toHaveCount(0)

  await page.goto('/#/')
  await logDeaths(page, 0, 80)
  await page.goto('/#/growth')
  await main.getByRole('link', { name: /LAY-/ }).click()
  await page.getByRole('button', { name: 'Weigh eggs' }).click()
  await dialog.getByLabel('Total weight (g)').fill('1.9')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('grams')
  await dialog.getByLabel('Total weight (g)').fill('1900')
  await dialog.getByLabel('Empty tray (g)').fill('70')
  await expect(dialog).toContainText('61.0 g per egg')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(main).toContainText('61.0 g per egg')
  await expect(main).toContainText('It needs 7 days')
  await main.getByRole('listitem').filter({ hasText: 'g per egg' }).getByRole('button', { name: /^Correct/ }).click()
  await dialog.getByRole('textbox').fill('Wrong tray')
  await dialog.getByRole('button', { name: /Correct|Save/ }).click()
  await expect(dialog).toHaveCount(0)
  await expect(main).toContainText('Weigh at least 10 eggs.')

  await page.evaluate(() => { location.hash = '#/budget/actual' })
  await expect(main).toContainText('Start-up money')
  await expect(main).toContainText('The first month ends on')
})
