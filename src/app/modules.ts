/**
 * Every screen of the web app (apps/web nav-config.ts + deep screens), with the same permission keys.
 * `anyOf` = any one key shows the entry (admins see everything). `built: false` screens open a placeholder until
 * their module is implemented, so nothing is silently missing from the menu.
 */
export type ModuleEntry = { to: string; label: string; group: string; anyOf?: string[]; built: boolean }

export const MODULES: ModuleEntry[] = [
  { to: '/', label: 'Dashboard', group: 'Overview', anyOf: ['dashboard:read'], built: false },
  { to: '/accounting', label: 'Accounting', group: 'Accounting', anyOf: ['acc_overview:read'], built: false },
  { to: '/accounting/customer-ledger', label: 'Customer Ledger', group: 'Accounting', anyOf: ['acc_customer_ledger:read'], built: false },
  { to: '/accounting/vendor-ledger', label: 'Vendor Ledger', group: 'Accounting', anyOf: ['acc_vendor_ledger:read'], built: false },
  { to: '/accounting/receipts', label: 'Sale Receipts', group: 'Accounting', anyOf: ['acc_payments:read'], built: false },
  { to: '/accounting/payments', label: 'Payments', group: 'Accounting', anyOf: ['acc_payments:read'], built: false },
  { to: '/accounting/expenses', label: 'Expenses', group: 'Accounting', anyOf: ['acc_expenses:read'], built: false },
  { to: '/accounting/returns', label: 'Returns', group: 'Accounting', anyOf: ['acc_returns:read'], built: false },
  { to: '/accounting/general-ledger', label: 'Journal Ledger', group: 'Accounting', anyOf: ['acc_general_ledger:read'], built: false },
  { to: '/accounting/journal-entries', label: 'General Receipts', group: 'Accounting', anyOf: ['acc_journal_entries:read'], built: false },
  { to: '/accounting/loans', label: 'Loans', group: 'Accounting', anyOf: ['acc_loans:read'], built: false },
  { to: '/accounting/assets', label: 'Fixed Assets', group: 'Accounting', anyOf: ['acc_assets:read'], built: false },
  { to: '/accounting/profit-loss', label: 'Profit & Loss', group: 'Accounting', anyOf: ['acc_profit_loss:read'], built: false },
  { to: '/accounting/balance-sheet', label: 'Balance Sheet', group: 'Accounting', anyOf: ['acc_balance_sheet:read'], built: false },
  { to: '/accounting/cash-flow', label: 'Cash Flow', group: 'Accounting', anyOf: ['acc_cash_flow:read'], built: false },
  { to: '/manufacturers', label: 'Manufacturers', group: 'Catalog', anyOf: ['manufacturers:read'], built: true },
  { to: '/vendors', label: 'Vendors', group: 'Catalog', anyOf: ['vendors:read'], built: true },
  { to: '/vendors/products', label: 'Vendor products', group: 'Catalog', anyOf: ['vendors:read'], built: true },
  { to: '/products', label: 'Products', group: 'Catalog', anyOf: ['products:read'], built: true },
  { to: '/purchases', label: 'Purchases', group: 'Operations', anyOf: ['purchases:read'], built: false },
  { to: '/inventory', label: 'Inventory', group: 'Operations', anyOf: ['inventory:read'], built: false },
  { to: '/sales', label: 'Sales', group: 'Operations', anyOf: ['sales:read'], built: true },
  { to: '/sales/process-orders', label: 'Process Orders', group: 'Operations', anyOf: ['process_orders:read'], built: false },
  { to: '/delivery-challans', label: 'Delivery Challan', group: 'Operations', anyOf: ['delivery_challan:read'], built: false },
  { to: '/sales/cash-receipt', label: 'Cash Receipt', group: 'Operations', anyOf: ['cash_receipt:read', 'cash_payment:read'], built: false },
  { to: '/sales/cash-receipt-transactions', label: 'Cash Receipt Transactions', group: 'Operations', anyOf: ['cash_receipt:read', 'cash_payment:read'], built: false },
  { to: '/customers', label: 'Customers', group: 'Operations', anyOf: ['customers:read'], built: true },
  { to: '/reports/ssr', label: 'SSR', group: 'Reports', anyOf: ['ssr:read'], built: false },
  { to: '/reports/claim-bonus', label: 'Bonus Claim', group: 'Reports', anyOf: ['claim_bonus:read'], built: false },
  { to: '/reports/claim-discount', label: 'Discount Claim', group: 'Reports', anyOf: ['claim_discount:read'], built: false },
  { to: '/administration/branches', label: 'Branches', group: 'Administration', anyOf: ['branches:read'], built: true },
  { to: '/administration/roles', label: 'Roles', group: 'Administration', anyOf: ['roles:read'], built: false },
  { to: '/administration/users', label: 'Users', group: 'Administration', anyOf: ['users:read'], built: false },
  { to: '/administration/permissions', label: 'Permissions', group: 'Administration', anyOf: ['permissions:read'], built: false },
  { to: '/configurations', label: 'Configurations', group: 'Administration', anyOf: ['configurations:read'], built: false },
  { to: '/locations', label: 'Cities & Territories', group: 'Administration', anyOf: ['locations:read'], built: true },
]
