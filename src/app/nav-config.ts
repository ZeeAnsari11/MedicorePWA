/**
 * Navigation is declared here once. `requires` is a `module:action` permission key checked in F3
 * (admins bypass; hidden when the user lacks it). Until F3 every item is visible.
 */
export type NavItem = {
  to: string
  label: string
  icon: 'home' | 'sales' | 'pending' | 'inventory' | 'customers' | 'more' | 'new'
  requires?: string
  /** Drawn as the round raised button in the middle of the bar (the quick "New sale"). */
  fab?: boolean
}

export const primaryNav: NavItem[] = [
  { to: '/', label: 'Home', icon: 'home', requires: 'dashboard:read' },
  { to: '/sales', label: 'Sales', icon: 'sales', requires: 'sales:read' },
  { to: '/sales/new', label: 'New sale', icon: 'new', requires: 'sales:create', fab: true },
  { to: '/sales/pending-orders', label: 'Pending', icon: 'pending', requires: 'pending_orders:read' },
  { to: '/inventory', label: 'Stock', icon: 'inventory', requires: 'inventory:read' },
]
