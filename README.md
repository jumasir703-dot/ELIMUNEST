# ELIMUNEST

Multi-tenant school management platform built with React 19, Vite, Tailwind CSS 4, Express (`server.ts`), and a tenant-partitioned in-memory snapshot store (`server/store.ts`).

## Accrual Financial Statements (inside Finance & Accounting)

An optional, per-tenant **Financial Statements** sub-tab inside **Finance & Accounting** that adds accrual-based annual financial statements without modifying existing cash-and-invoice books (`src/lib/accounting.ts`, `FinancialBooksPanel.tsx`).

### Cash-Flow Method & Formulas

The Statement of Cash Flows uses the **Indirect Method**, calculated in integer minor units (cents) inside the pure engine `src/lib/financialStatements.ts`:

- **Operating Cash Flow** = `Net Surplus + Δ Accumulated Depreciation (non-cash add-back) − Δ Receivables − Δ Inventory − Δ Other Assets + Δ Payables + Δ Accruals`
- **Investing Cash Flow** = `−(Closing PPE Cost − Opening PPE Cost)`
- **Financing Cash Flow** = `(Closing Borrowings − Opening Borrowings) + Reserve Adjustments`
- **Closing Cash** = `Opening Cash + Operating CF + Investing CF + Financing CF`

Four live balance checks run automatically on every change:

1. **Performance Surplus Check**: `Revenue + Gains − Expenses − Depreciation = Net Surplus`
2. **Balance Sheet Check**: `Total Assets = Total Liabilities + Net Assets`
3. **Cash Tie-Out Check**: `Closing Cash (Cash Flow) = Cash & Bank (Financial Position)`
4. **Net Assets Tie-Out Check**: `Closing Net Assets (Changes in Net Assets) = Net Assets (Financial Position)`

Approval and Final PDF export remain blocked until all four checks pass (draft PDF exports carry a `DRAFT` watermark).

### How to Enable Per Tenant

The add-on is **disabled by default** on every tenant (`tenant.accrualStatementsEnabled = false`). When disabled, the sub-tab is hidden and `/api/finance/statements/*` returns `403`.

- **Developer Console**: Open a tenant's management drawer and click **Enable Financial Statements Add-On** (calls `PUT /api/dev/tenants/:id/financial-statements`).
- **School Settings (Super Admin / Developer)**: Toggle **Accrual Financial Statements** under Settings (calls `PUT /api/tenants/:id/financial-statements`).

### How to Add a New Tracker or Note

1. Add the record interface in `src/shared/types.ts` and register the collection key in `server/lib/databasePartitions.ts` (`TenantScopedCollections`, `TENANT_COLLECTION_KEYS`, `createEmptyCollections`, `reassembleDatabaseState`).
2. Add the array normalization, workspace sanitization (`[]` for non-finance roles), tenant deletion cleanup, and CRUD store methods in `server/store.ts` (logging every write via `appendFinanceAudit`).
3. Add a strict Zod schema in `server/lib/validationSchemas.ts` and wire `GET/POST/DELETE` routes in `server.ts` using `rejectFsMassAssignment` and `getTenantId(req)`.
4. Extend `buildFinancialStatementsReport` in `src/lib/financialStatements.ts` to compute totals and connect the new `FsNoteItem['source']` value so Notes update automatically.
5. Add the sub-tab panel inside `src/components/financialStatements/FsNotesTrackersView.tsx` and cover it in `tests/financial-statements-engine.test.ts` and `tests/financial-statements-routes.test.ts`.
