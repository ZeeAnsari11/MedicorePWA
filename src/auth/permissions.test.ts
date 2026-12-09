import { can, canAny, hasAnyModule, isAdmin, isOrderBooker } from './permissions'

const user = (permissions: string[], tenantRole: 'TENANT_USER' | 'TENANT_SUPER_ADMIN' = 'TENANT_USER') => ({
  tenantRole,
  permissions,
})

describe('permissions', () => {
  it('admins bypass every check', () => {
    expect(isAdmin(user([], 'TENANT_SUPER_ADMIN'))).toBe(true)
    expect(can(user([], 'TENANT_SUPER_ADMIN'), 'anything:else')).toBe(true)
    expect(hasAnyModule(user([], 'TENANT_SUPER_ADMIN'))).toBe(true)
  })

  it('non-admins need the exact key', () => {
    const u = user(['sales:read'])
    expect(can(u, 'sales:read')).toBe(true)
    expect(can(u, 'sales:create')).toBe(false)
    expect(canAny(u, ['sales:create', 'sales:read'])).toBe(true)
    expect(canAny(u, ['purchases:read'])).toBe(false)
  })

  it('no :read anywhere means no modules', () => {
    expect(hasAnyModule(user(['sales:create']))).toBe(false)
    expect(hasAnyModule(user(['customers:read']))).toBe(true)
    expect(hasAnyModule(null)).toBe(false)
  })

  it('order booker is a behaviour: non-admin without sales:view_all', () => {
    expect(isOrderBooker(user(['sales:create']))).toBe(true)
    expect(isOrderBooker(user(['sales:create', 'sales:view_all']))).toBe(false)
    expect(isOrderBooker(user([], 'TENANT_SUPER_ADMIN'))).toBe(false)
  })
})
