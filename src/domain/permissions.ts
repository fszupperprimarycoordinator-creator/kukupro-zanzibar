import type { Role } from './schemas'

/**
 * Interface permissions. The server enforces the same matrix with row-level
 * security (supabase/migrations/0002_security.sql); this copy only decides what
 * to show. tests/integration/roles.test.ts checks the server side.
 */
export type Permission =
  | 'farm.edit' | 'flock.read' | 'flock.manage' | 'log.write' | 'weigh.write' | 'stock.read' | 'stock.manage'
  | 'health.signs' | 'health.advise' | 'health.treat' | 'health.void'
  | 'tasks.manage' | 'docs.manage'
  | 'sales' | 'finance' | 'team' | 'audit'

const MATRIX: Record<Role, readonly Permission[]> = {
  owner: ['farm.edit', 'flock.read', 'flock.manage', 'log.write', 'weigh.write', 'stock.read', 'stock.manage', 'health.signs', 'health.advise', 'health.treat', 'health.void', 'tasks.manage', 'docs.manage', 'sales', 'finance', 'team', 'audit'],
  manager: ['flock.read', 'flock.manage', 'log.write', 'weigh.write', 'stock.read', 'stock.manage', 'health.signs', 'health.advise', 'health.treat', 'health.void', 'tasks.manage', 'docs.manage', 'sales'],
  worker: ['flock.read', 'log.write', 'weigh.write', 'health.signs'],
  vet: ['flock.read', 'health.signs', 'health.advise', 'health.treat'],
  buyer: [],
  sysadmin: [],
}
export function can(role: Role | null, permission: Permission): boolean {
  return role !== null && MATRIX[role].includes(permission)
}
