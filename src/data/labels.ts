import type { Translate } from '../i18n'
import type { FarmDraft } from './commands'
import { GROUPS, type Group } from '../domain/schemas'

/** Names given to the first houses and stock items, in the language used during set-up. They can be renamed. */
export const labelsFor = (t: Translate): Pick<FarmDraft, 'houseNames' | 'labels'> => ({
  houseNames: Object.fromEntries(GROUPS.map((g) => [g, t('default.house', { group: t(`grp.${g}`) })])) as Record<Group, string>,
  labels: { eggs: t('default.eggs'), feeds: [t('default.feed_starter'), t('default.feed_grower'), t('default.feed_layer')], budget: t('default.budget'), bag: t('default.bag'), tray: t('default.tray') },
})
