import type { Group, SiteObjectKind } from '../../domain/schemas'
import type { FlockFacts, SiteState } from '../../domain/layout'
import type { Attention } from '../../domain/attention'

/** Birds drawn in one house. The screen says how many real birds each one stands for. */
export const MAX_DRAWN = 120
/** One thing on the site, ready to draw. The map, the list and the 3D view all use it. Centimetres and degrees, as stored. */
export interface SiteItem {
  id: string; kind: SiteObjectKind; houseId: string | null; group: Group | null
  title: string
  /** Lines under the name on the map and in 3D. */
  short: string[]
  color: string; state: SiteState; birds: number; nests: boolean
  x: number; y: number; width: number; depth: number; turn: number
  flocks: FlockFacts[]; alerts: Attention[]
}
export interface SiteModel { width: number; depth: number; items: SiteItem[] }
