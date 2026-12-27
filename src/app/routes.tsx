import type { ReactNode } from 'react'
import { Navigate, type RouteObject } from 'react-router'
import AuthGate from '@/auth/AuthGate'
import { useAuth } from '@/auth/auth-store'
import { can, hasAnyModule } from '@/auth/permissions'
import RequirePermission from '@/auth/RequirePermission'
import { EmptyState } from '@/components/ui/States'
import BranchesPage from '@/features/branches/BranchesPage'
import CustomersPage from '@/features/customers/CustomersPage'
import LocationsPage from '@/features/locations/LocationsPage'
import ManufacturersPage from '@/features/manufacturers/ManufacturersPage'
import ProductsPage from '@/features/products/ProductsPage'
import DeliveryChallansPage from '@/features/delivery-challans/DeliveryChallansPage'
import ProcessOrdersPage from '@/features/process-orders/ProcessOrdersPage'
import CashReceiptPage from '@/features/cash-receipt/CashReceiptPage'
import CashReceiptTransactionsPage from '@/features/cash-receipt/CashReceiptTransactionsPage'
import { CustomerLedgerPage, GeneralLedgerPage, VendorLedgerPage } from '@/features/accounting/LedgerPages'
import { SaleReceiptsPage, VendorPaymentsPage } from '@/features/accounting/PaymentsPages'
import { ExpenseCategoriesPage, ExpensesPage } from '@/features/accounting/ExpensesPages'
import { AccountingOverviewPage, GeneralReceiptsPage } from '@/features/accounting/JournalPages'
import { ReturnsPage } from '@/features/accounting/ReturnsPage'
import { BalanceSheetPage, CashFlowPage, ProfitLossPage } from '@/features/accounting/ReportsPages'
import { FixedAssetsPage } from '@/features/accounting/AssetsPage'
import { LoansPage } from '@/features/accounting/LoansPage'
import { ClaimDetailPage, ClaimReportPage, ClaimsListPage } from '@/features/claims/ClaimsPages'
import { DashboardPage } from '@/features/dashboard/DashboardPage'
import { SsrPage } from '@/features/ssr/SsrPage'
import { RolesPage } from '@/features/administration/RolesPage'
import { UsersPage } from '@/features/administration/UsersPage'
import { ConfigurationsPage } from '@/features/configurations/ConfigurationsPage'
import InventoryPage from '@/features/inventory/InventoryPage'
import EditPurchasePage from '@/features/purchases/EditPurchasePage'
import NewPurchasePage from '@/features/purchases/NewPurchasePage'
import PurchasesPage from '@/features/purchases/PurchasesPage'
import EditSalePage from '@/features/sales/EditSalePage'
import EditPendingOrderPage from '@/features/sales/EditPendingOrderPage'
import EditQueuedOrderPage from '@/features/sales/EditQueuedOrderPage'
import PendingOrdersPage from '@/features/sales/PendingOrdersPage'
import NewSalePage from '@/features/sales/NewSalePage'
import SalesPage from '@/features/sales/SalesPage'
import VendorsPage from '@/features/vendors/VendorsPage'
import { MODULES } from './modules'
import MorePage from '@/pages/MorePage'
import NotFound from '@/pages/NotFound'
import SyncCenterPage from '@/pages/SyncCenterPage'
import { ModulePlaceholder } from '@/pages/Placeholder'
import { primaryNav } from './nav-config'
import Shell from './Shell'

/** Home needs dashboard:read; otherwise send the user to the first screen they may open. */
function HomeRoute() {
  const { record } = useAuth()
  if (can(record, 'dashboard:read')) return <DashboardPage />
  const first = primaryNav.find((i) => i.requires && !i.fab && i.to !== '/' && can(record, i.requires))
  if (first) return <Navigate to={first.to} replace />
  if (!hasAnyModule(record)) {
    return <EmptyState title="No modules assigned" hint="Ask an administrator to give your account access." />
  }
  return <ModulePlaceholder title="Home" />
}

const guarded = (keys: string[], el: ReactNode) => <RequirePermission keys={keys}>{el}</RequirePermission>

export const routes: RouteObject[] = [
  {
    path: '/',
    element: (
      <AuthGate>
        <Shell />
      </AuthGate>
    ),
    children: [
      { index: true, element: <HomeRoute /> },
      { path: 'sales', element: guarded(['sales:read'], <SalesPage />) },
      { path: 'sales/new', element: guarded(['sales:create'], <NewSalePage />) },
      { path: 'sales/pending-orders', element: guarded(['pending_orders:read'], <PendingOrdersPage />) },
      { path: 'sales/pending-orders/queued/:opId', element: guarded(['pending_orders:read'], <EditQueuedOrderPage />) },
      { path: 'sales/pending-orders/:id', element: guarded(['pending_orders:read'], <EditPendingOrderPage />) },
      { path: 'sales/:id/edit', element: guarded(['sales:edit_return'], <EditSalePage />) },
      { path: 'purchases', element: guarded(['purchases:read'], <PurchasesPage />) },
      { path: 'purchases/new', element: guarded(['purchases:create'], <NewPurchasePage />) },
      { path: 'purchases/:id/edit', element: guarded(['purchases:update'], <EditPurchasePage />) },
      { path: 'delivery-challans', element: guarded(['delivery_challan:read'], <DeliveryChallansPage />) },
      { path: 'sales/process-orders', element: guarded(['process_orders:read'], <ProcessOrdersPage />) },
      { path: 'sales/cash-receipt', element: guarded(['cash_receipt:read', 'cash_payment:read'], <CashReceiptPage />) },
      { path: 'sales/cash-receipt-transactions', element: guarded(['cash_receipt:read', 'cash_payment:read'], <CashReceiptTransactionsPage />) },
      { path: 'accounting/customer-ledger', element: guarded(['acc_customer_ledger:read'], <CustomerLedgerPage />) },
      { path: 'accounting/vendor-ledger', element: guarded(['acc_vendor_ledger:read'], <VendorLedgerPage />) },
      { path: 'accounting/general-ledger', element: guarded(['acc_general_ledger:read'], <GeneralLedgerPage />) },
      { path: 'accounting/receipts', element: guarded(['acc_payments:read'], <SaleReceiptsPage />) },
      { path: 'accounting/payments', element: guarded(['acc_payments:read'], <VendorPaymentsPage />) },
      { path: 'accounting/expenses', element: guarded(['acc_expenses:read'], <ExpensesPage />) },
      { path: 'accounting/expenses/categories', element: guarded(['acc_expenses:read'], <ExpenseCategoriesPage />) },
      { path: 'accounting', element: guarded(['acc_overview:read', 'acc_customer_ledger:read', 'acc_vendor_ledger:read', 'acc_payments:read', 'acc_expenses:read', 'acc_returns:read', 'acc_general_ledger:read', 'acc_journal_entries:read', 'acc_profit_loss:read', 'acc_loans:read', 'acc_assets:read', 'acc_cash_flow:read', 'acc_balance_sheet:read'], <AccountingOverviewPage />) },
      { path: 'accounting/journal-entries', element: guarded(['acc_journal_entries:read'], <GeneralReceiptsPage />) },
      { path: 'accounting/returns', element: guarded(['acc_returns:read'], <ReturnsPage />) },
      { path: 'accounting/cash-flow', element: guarded(['acc_cash_flow:read'], <CashFlowPage />) },
      { path: 'accounting/balance-sheet', element: guarded(['acc_balance_sheet:read'], <BalanceSheetPage />) },
      { path: 'accounting/profit-loss', element: guarded(['acc_profit_loss:read'], <ProfitLossPage />) },
      { path: 'accounting/assets', element: guarded(['acc_assets:read'], <FixedAssetsPage />) },
      { path: 'accounting/loans', element: guarded(['acc_loans:read'], <LoansPage />) },
      { path: 'reports/claim-bonus', element: guarded(['claim_bonus:read'], <ClaimReportPage kind="bonus" />) },
      { path: 'reports/claim-bonus/claims', element: guarded(['claim_bonus:read'], <ClaimsListPage kind="bonus" />) },
      { path: 'reports/claim-bonus/claims/:claimNumber', element: guarded(['claim_bonus:read'], <ClaimDetailPage kind="bonus" />) },
      { path: 'reports/claim-discount', element: guarded(['claim_discount:read'], <ClaimReportPage kind="discount" />) },
      { path: 'reports/claim-discount/claims', element: guarded(['claim_discount:read'], <ClaimsListPage kind="discount" />) },
      { path: 'reports/claim-discount/claims/:claimNumber', element: guarded(['claim_discount:read'], <ClaimDetailPage kind="discount" />) },
      { path: 'reports/ssr', element: guarded(['ssr:read'], <SsrPage />) },
      { path: 'administration/roles', element: guarded(['roles:read'], <RolesPage />) },
      { path: 'administration/users', element: guarded(['users:read'], <UsersPage />) },
      { path: 'configurations', element: guarded(['configurations:read'], <ConfigurationsPage />) },
      { path: 'inventory', element: guarded(['inventory:read'], <InventoryPage />) },
      { path: 'customers', element: guarded(['customers:read', 'sales:create'], <CustomersPage />) },
      { path: 'more', element: <MorePage /> },
      { path: 'manufacturers', element: guarded(['manufacturers:read'], <ManufacturersPage />) },
      { path: 'vendors', element: guarded(['vendors:read'], <VendorsPage />) },
      { path: 'products', element: guarded(['products:read'], <ProductsPage />) },
      { path: 'administration/branches', element: guarded(['branches:read'], <BranchesPage />) },
      { path: 'locations', element: guarded(['locations:read'], <LocationsPage />) },
      // Screens of the web app that are not built yet open a clearly-labelled placeholder (same permission gate).
      ...MODULES.filter((m) => !m.built && m.to !== '/' && !['/sales', '/inventory', '/purchases'].includes(m.to)).map((m) => ({
        path: m.to.slice(1),
        element: guarded(m.anyOf ?? [], <ModulePlaceholder title={m.label} />),
      })),
      { path: 'more/sync', element: <SyncCenterPage /> },
      { path: '*', element: <NotFound /> },
    ],
  },
]
