/**
 * Navigation is declared here once. `requires` is a `module:action` permission key checked in F3
 * (admins bypass; hidden when the user lacks it). Until F3 every item is visible.
 */
export type NavItem = {
  to: string
  label: string
  icon: 'home' | 'sales' | 'inventory' | 'customers' | 'more'
  requires?: string
}

export const primaryNav: NavItem[] = [
  { to: '/', label: 'Home', icon: 'home', requires: 'dashboard:read' },
  { to: '/sales', label: 'Sales', icon: 'sales', requires: 'sales:read' },
  { to: '/inventory', label: 'Stock', icon: 'inventory', requires: 'inventory:read' },
  { to: '/customers', label: 'Customers', icon: 'customers', requires: 'customers:read' },
  { to: '/more', label: 'More', icon: 'more' },
]
