/**
 * Every screen of the web app (apps/web nav-config.ts + deep screens), with the same permission keys.
 * `anyOf` = any one key shows the entry (admins see everything). `built: false` screens open a placeholder until
 * their module is implemented, so nothing is silently missing from the menu.
 */
export type ModuleEntry = { to: string; label: string; group: string; anyOf?: string[]; built: boolean }

export const MODULES: ModuleEntry[] = [
  { to: '/', label: 'Overview', group: 'Overview', anyOf: ['dashboard:read'], built: true },
  { to: '/accounting', label: 'Dashboard', group: 'Overview', anyOf: ['acc_overview:read'], built: true },
  { to: '/accounting/customer-ledger', label: 'Customer Ledger', group: 'Finance & Accounting', anyOf: ['acc_customer_ledger:read'], built: true },
  { to: '/accounting/vendor-ledger', label: 'Vendor Ledger', group: 'Finance & Accounting', anyOf: ['acc_vendor_ledger:read'], built: true },
  { to: '/accounting/receipts', label: 'Sale Receipts', group: 'Finance & Accounting', anyOf: ['acc_payments:read'], built: true },
  { to: '/accounting/payments', label: 'Payments', group: 'Finance & Accounting', anyOf: ['acc_payments:read'], built: true },
  { to: '/accounting/expenses', label: 'Expenses', group: 'Finance & Accounting', anyOf: ['acc_expenses:read'], built: true },
  { to: '/accounting/returns', label: 'Returns', group: 'Operations', anyOf: ['acc_returns:read'], built: true },
  { to: '/accounting/general-ledger', label: 'Journal Ledger', group: 'Finance & Accounting', anyOf: ['acc_general_ledger:read'], built: true },
  { to: '/accounting/journal-entries', label: 'General Receipts', group: 'Finance & Accounting', anyOf: ['acc_journal_entries:read'], built: true },
  { to: '/accounting/loans', label: 'Loans', group: 'Finance & Accounting', anyOf: ['acc_loans:read'], built: true },
  { to: '/accounting/assets', label: 'Fixed Assets', group: 'Finance & Accounting', anyOf: ['acc_assets:read'], built: true },
  { to: '/accounting/profit-loss', label: 'Profit & Loss', group: 'Finance & Accounting', anyOf: ['acc_profit_loss:read'], built: true },
  { to: '/accounting/balance-sheet', label: 'Balance Sheet', group: 'Finance & Accounting', anyOf: ['acc_balance_sheet:read'], built: true },
  { to: '/accounting/cash-flow', label: 'Cash Flow', group: 'Finance & Accounting', anyOf: ['acc_cash_flow:read'], built: true },
  { to: '/manufacturers', label: 'Manufacturers', group: 'Catalog & Masters', anyOf: ['manufacturers:read'], built: true },
  { to: '/vendors', label: 'Vendors', group: 'Catalog & Masters', anyOf: ['vendors:read'], built: true },
  { to: '/vendors/products', label: 'Vendor products', group: 'Catalog & Masters', anyOf: ['vendors:read'], built: true },
  { to: '/products', label: 'Products', group: 'Catalog & Masters', anyOf: ['products:read'], built: true },
  { to: '/purchases', label: 'Purchases', group: 'Operations', anyOf: ['purchases:read'], built: true },
  { to: '/inventory', label: 'Inventory', group: 'Operations', anyOf: ['inventory:read'], built: true },
  { to: '/sales', label: 'Sales', group: 'Operations', anyOf: ['sales:read'], built: true },
  { to: '/sales/process-orders', label: 'Process Orders', group: 'Operations', anyOf: ['process_orders:read'], built: true },
  { to: '/delivery-challans', label: 'Delivery Challan', group: 'Operations', anyOf: ['delivery_challan:read'], built: true },
  { to: '/sales/cash-receipt', label: 'Cash Receipt', group: 'Operations', anyOf: ['cash_receipt:read', 'cash_payment:read'], built: true },
  { to: '/sales/cash-receipt-transactions', label: 'Cash Receipt Transactions', group: 'Operations', anyOf: ['cash_receipt:read', 'cash_payment:read'], built: true },
  { to: '/customers', label: 'Customers', group: 'Catalog & Masters', anyOf: ['customers:read'], built: true },
  { to: '/reports/ssr', label: 'SSR', group: 'Reports & Insights', anyOf: ['ssr:read'], built: true },
  { to: '/reports/claim-bonus', label: 'Bonus Claim', group: 'Reports & Insights', anyOf: ['claim_bonus:read'], built: true },
  { to: '/reports/claim-discount', label: 'Discount Claim', group: 'Reports & Insights', anyOf: ['claim_discount:read'], built: true },
  { to: '/administration/branches', label: 'Branches', group: 'Administration', anyOf: ['branches:read'], built: true },
  { to: '/administration/roles', label: 'Roles', group: 'Administration', anyOf: ['roles:read'], built: true },
  { to: '/administration/users', label: 'Users', group: 'Administration', anyOf: ['users:read'], built: true },
  { to: '/administration/permissions', label: 'Permissions', group: 'Administration', anyOf: ['permissions:read'], built: true },
  { to: '/configurations', label: 'Configurations', group: 'Administration', anyOf: ['configurations:read'], built: true },
  { to: '/locations', label: 'Cities & Territories', group: 'Catalog & Masters', anyOf: ['locations:read'], built: true },
]

/** Sidebar section order (same as the web sidebar). */
export const GROUP_ORDER = ['Overview', 'Operations', 'Catalog & Masters', 'Reports & Insights', 'Finance & Accounting', 'Administration']

/** Order of the screens inside the sidebar (same as the web sidebar); screens not listed follow, in module order. */
export const ITEM_ORDER = [
  '/', '/accounting',
  '/sales', '/sales/process-orders', '/delivery-challans', '/purchases', '/inventory', '/accounting/returns', '/sales/cash-receipt', '/sales/cash-receipt-transactions',
  '/products', '/manufacturers', '/vendors', '/vendors/products', '/customers', '/locations',
  '/reports/ssr', '/reports/claim-bonus', '/reports/claim-discount',
  '/accounting/customer-ledger', '/accounting/vendor-ledger', '/accounting/receipts', '/accounting/payments', '/accounting/journal-entries', '/accounting/expenses', '/accounting/general-ledger', '/accounting/loans', '/accounting/assets', '/accounting/profit-loss', '/accounting/balance-sheet', '/accounting/cash-flow',
  '/administration/branches', '/administration/roles', '/administration/users', '/administration/permissions', '/configurations',
]
