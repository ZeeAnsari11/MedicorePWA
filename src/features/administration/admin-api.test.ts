import { describe, expect, it } from 'vitest'
import { effectiveRoleId, matches, moduleGroups, roleNameProblem, roleUpdate, setMenus, toggleKey, userCreateBody, userProblems, userUpdateBody, type AdminUser, type PermissionModule, type Role, type UserValues } from './admin-api'

const sale: PermissionModule = { key: 'sales', label: 'Sales', group: 'Sales', actions: [{ key: 'read', label: 'Read' }, { key: 'create', label: 'Create' }, { key: 'view_cp', label: 'CP', menu: 'View CP' }] }
const cust: PermissionModule = { key: 'customers', label: 'Customers', group: 'Parties', actions: [{ key: 'read', label: 'Read' }] }

describe('roles and users (same rules as the web app)', () => {
  it('ticking a menu grants its plain actions, not the own-menu ones; unticking drops all', () => {
    expect(setMenus([], [sale], true).sort()).toEqual(['sales:create', 'sales:read'])
    expect(setMenus([], [sale, cust], true, true).sort()).toEqual(['customers:read', 'sales:create', 'sales:read', 'sales:view_cp'])
    expect(setMenus(['sales:read', 'sales:create', 'sales:view_cp', 'customers:read'], [sale], false)).toEqual(['customers:read'])
    expect(toggleKey(['a'], 'b', true)).toEqual(['a', 'b'])
    expect(toggleKey(['a', 'b'], 'a', false)).toEqual(['b'])
    expect(moduleGroups([sale, cust, { ...sale, key: 'x' }])).toEqual(['Sales', 'Parties'])
  })

  it('validates role names and sends only changed fields', () => {
    expect(roleNameProblem(' ')).toBe('Name is required')
    expect(roleNameProblem('a')).toBe('Name must be at least 2 characters')
    expect(roleNameProblem('Manager')).toBeNull()
    const role: Role = { id: 'r', name: 'Manager', allowedModules: ['a'], isActive: true }
    expect(roleUpdate(role, { name: 'Manager', description: '', allowedModules: ['a', 'b'] })).toEqual({ allowedModules: ['a', 'b'] })
    expect(roleUpdate(role, { name: 'Boss', description: 'x', allowedModules: [] })).toEqual({ name: 'Boss', description: 'x', allowedModules: [] })
  })

  const v: UserValues = { username: 'ali.hamza', fullName: 'Ali Hamza', phone: '', city: 'Lahore', address: 'Street 1', password: '', tenantRole: 'TENANT_USER', roleId: 'r1', branchId: 'b1' }
  it('validates a user form', () => {
    expect(userProblems(v, 'create')).toEqual({})
    expect(userProblems({ ...v, username: 'a b' }, 'create').username).toMatch(/Only letters/)
    expect(userProblems({ ...v, username: 'ab' }, 'create').username).toMatch(/at least 3/)
    expect(userProblems({ ...v, username: '' }, 'edit')).toEqual({})
    expect(userProblems({ ...v, city: ' ', address: '', branchId: '', fullName: '' }, 'edit')).toEqual({ city: 'City is required', address: 'Address is required', branchId: 'Branch is required', fullName: 'Full name is required' })
  })
  it('a typed password needs 6 characters; left blank the server generates one', () => {
    expect(userProblems({ ...v, password: '12345' }, 'create').password).toMatch(/at least 6/)
    expect(userProblems({ ...v, password: 'secret1' }, 'create')).toEqual({})
    expect(userProblems({ ...v, password: '123' }, 'edit')).toEqual({})
    expect(userCreateBody(v).password).toBeUndefined()
    expect(userCreateBody({ ...v, password: ' secret1 ' }).password).toBe('secret1')
  })
  it('an admin has no role', () => {
    expect(effectiveRoleId({ tenantRole: 'TENANT_SUPER_ADMIN', roleId: 'r1' })).toBeNull()
    expect(userCreateBody({ ...v, tenantRole: 'TENANT_SUPER_ADMIN' }).roleId).toBeUndefined()
    expect(userCreateBody({ ...v, city: ' Lahore ' })).toMatchObject({ city: 'Lahore', roleId: 'r1', phone: undefined })
  })
  it('sends only the changed user fields', () => {
    const user: AdminUser = { id: 'u', username: 'ali.hamza', fullName: 'Ali Hamza', city: 'Lahore', address: 'Street 1', status: 'ACTIVE', tenantRole: 'TENANT_USER', roleId: 'r1', branchId: 'b1' }
    expect(userUpdateBody(user, v)).toEqual({})
    expect(userUpdateBody(user, { ...v, city: 'Karachi', roleId: null, phone: '0300' })).toEqual({ city: 'Karachi', roleId: null, phone: '0300' })
    expect(userUpdateBody(user, { ...v, tenantRole: 'TENANT_SUPER_ADMIN' })).toEqual({ tenantRole: 'TENANT_SUPER_ADMIN', roleId: null })
  })
  it('searches fields', () => {
    expect(matches('ali', 'Ali Hamza', undefined)).toBe(true)
    expect(matches('zz', 'Ali')).toBe(false)
    expect(matches('', 'x')).toBe(true)
  })
})
