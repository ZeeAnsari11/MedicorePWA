import type { NavItem } from '@/app/nav-config'

const paths: Record<NavItem['icon'], string> = {
  home: 'M3 11l9-8 9 8M5 10v10h14V10',
  sales: 'M6 6h15l-2 9H8L6 3H3M9 20h.01M18 20h.01',
  pending: 'M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z',
  inventory: 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10',
  customers: 'M16 11a4 4 0 10-8 0 4 4 0 008 0zM4 21c0-4 3.6-6 8-6s8 2 8 6',
  more: 'M4 7h16M4 12h16M4 17h16',
  new: 'M12 5v14M5 12h14',
}

export function Icon({ name, className }: { name: NavItem['icon']; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className={className ?? 'h-6 w-6'}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
