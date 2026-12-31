export type InvoiceRemarksConfig = { total: number; enabled: number; allEnabled: boolean; branchEnabled: boolean }
export type InvoiceBalanceConfig = { total: number; enabled: number; allEnabled: boolean; branchEnabled: boolean }
/** Highest TP Sale (default): every unit sells at the highest TP among the product's batches in stock. Batch Wise: each batch sells at its own TP, CP and DP. */
export type SaleRateMode = 'HIGHEST_TP' | 'BATCH_WISE'
export type ConfigBranch = { id: string; name: string; isMain?: boolean; cpPercentEnabled?: boolean; cpPercent?: number; expiryAlertEnabled?: boolean; expiryAlertDays?: number; showInvoiceRemarks?: boolean; vendorPaymentMode?: 'INVOICE_WISE' | 'LUMP_SUM'; allowPaidPurchaseEdit?: boolean; saleRateMode?: SaleRateMode; invoiceNotes?: string; invoiceRemarks?: string; invoiceNotes2?: string; stampTitle?: string; stampName?: string; hasStampImage?: boolean }

/** Calculate CP / TP on %: on by default with 15%, per branch. */
export const cpSettings = (b?: ConfigBranch) => ({ enabled: b?.cpPercentEnabled ?? true, percent: b?.cpPercent ?? 15 })
/** Expiring in X days: on by default with 30 days, per branch. */
export const expirySettings = (b?: ConfigBranch) => ({ enabled: b?.expiryAlertEnabled ?? true, days: b?.expiryAlertDays ?? 30 })

export const percentValid = (text: string) => { const n = Number(text); return text.trim() !== '' && n >= 0 && n <= 100 }
export const daysValid = (text: string) => { const n = Number(text); return text.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 365 }

/** Admins pick a branch (the main one by default); branch users are locked to their own. */
export const configBranchId = (admin: boolean, picked: string | null, branches: ConfigBranch[], ownBranchId?: string | null) =>
  admin ? (picked ?? (branches.find((b) => b.isMain) ?? branches[0])?.id ?? null) : (ownBranchId ?? null)
