import {
  createBrandedWorksheetFromObjects,
  downloadExcelWorkbook,
} from './documentBranding';
import { minorToMajorUnits, type FsEngineReport } from './financialStatements';
import type { FsFundAccount, FsOpeningBalances, Tenant } from '../shared/types';

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'school'
  );
}

export async function downloadTrialBalanceTemplateExcel(
  tenant: Partial<Tenant>,
  funds: FsFundAccount[]
): Promise<string> {
  const defaultFundCode = funds[0]?.code || 'OPS';
  const defaultFundName = funds[0]?.name || 'Operations';
  const sampleRows = [
    {
      FundCode: defaultFundCode,
      FundName: defaultFundName,
      AccountCode: '4010',
      Description: 'Capitation Grant (Sample)',
      Category: 'revenue',
      NoteRef: '1',
      OriginalBudget: 0,
      Debit: 0,
      Credit: 100000,
      ComparativeAmount: 90000,
      CapitationPct: 100,
      Commitment: 0,
    },
    {
      FundCode: defaultFundCode,
      FundName: defaultFundName,
      AccountCode: '5010',
      Description: 'Electricity & Water (Sample)',
      Category: 'expense',
      NoteRef: '3',
      OriginalBudget: 120000,
      Debit: 100000,
      Credit: 0,
      ComparativeAmount: 85000,
      CapitationPct: 0,
      Commitment: 5000,
    },
  ];
  const ws = createBrandedWorksheetFromObjects(
    tenant,
    'Trial Balance Import Template',
    sampleRows,
    {
      subtitle:
        'Categories: revenue | gain | expense | depreciation_expense | cash | receivable | inventory | other_asset | ppe_cost | accumulated_depreciation | payable | accrual | borrowing | opening_net_assets | reserve_adjustment. Amounts in major units (e.g. KES).',
      colWidths: [14, 20, 14, 34, 24, 10, 16, 14, 14, 18, 14, 14],
    }
  );
  const fileName = `${slugify(tenant.slug || tenant.name || 'school')}-trial-balance-template.xlsx`;
  return downloadExcelWorkbook([{ ...ws, name: 'Trial Balance' }], fileName);
}

export async function downloadFinancialStatementExcel(
  tenant: Partial<Tenant>,
  report: FsEngineReport,
  statement:
    | 'all'
    | 'performance'
    | 'position'
    | 'changes'
    | 'cash-flow'
    | 'budget'
    | 'notes'
): Promise<string> {
  const cur = report.currency;
  const include = (k: typeof statement) => statement === 'all' || statement === k;
  const sheets: Array<{ name: string; rows: Array<Array<string | number>>; colWidths?: Array<{ wch: number }> }> = [];

  if (include('performance')) {
    const rows = [
      ...report.performance.revenueLines.map((l) => ({
        Section: 'Revenue',
        Account: l.accountCode,
        Description: l.label,
        Note: l.noteRef,
        Fund: l.fundName,
        [`Current_${cur}`]: minorToMajorUnits(l.currentAmount),
        [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount),
      })),
      ...report.performance.gainLines.map((l) => ({
        Section: 'Gains',
        Account: l.accountCode,
        Description: l.label,
        Note: l.noteRef,
        Fund: l.fundName,
        [`Current_${cur}`]: minorToMajorUnits(l.currentAmount),
        [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount),
      })),
      ...report.performance.expenseLines.map((l) => ({
        Section: 'Operating Expense',
        Account: l.accountCode,
        Description: l.label,
        Note: l.noteRef,
        Fund: l.fundName,
        [`Current_${cur}`]: minorToMajorUnits(l.currentAmount),
        [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount),
      })),
      ...report.performance.depreciationLines.map((l) => ({
        Section: 'Depreciation',
        Account: l.accountCode,
        Description: l.label,
        Note: l.noteRef,
        Fund: l.fundName,
        [`Current_${cur}`]: minorToMajorUnits(l.currentAmount),
        [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount),
      })),
      {
        Section: 'Summary',
        Account: '',
        Description: 'Net Surplus / (Deficit)',
        Note: '',
        Fund: '',
        [`Current_${cur}`]: minorToMajorUnits(report.performance.netSurplus),
        [`Comparative_${cur}`]: minorToMajorUnits(report.performance.comparativeNetSurplus),
      },
    ];
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Statement of Financial Performance', rows, {
        subtitle: `FY ${report.financialYear.label} | As at ${report.asAtDate}`,
        colWidths: [18, 12, 34, 8, 18, 16, 16],
      }),
      name: 'Performance',
    });
  }

  if (include('position')) {
    const rows = [
      ...report.position.cashLines.map((l) => ({ Section: 'Cash & Bank', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      ...report.position.receivableLines.map((l) => ({ Section: 'Receivables', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      ...report.position.inventoryLines.map((l) => ({ Section: 'Inventory', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      ...report.position.otherAssetLines.map((l) => ({ Section: 'Other Assets', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      { Section: 'Non-Current', Description: 'Net Property, Plant & Equipment', Note: '', [`Current_${cur}`]: minorToMajorUnits(report.position.netPpe), [`Comparative_${cur}`]: 0 },
      { Section: 'TOTAL', Description: 'Total Assets', Note: '', [`Current_${cur}`]: minorToMajorUnits(report.position.totalAssets), [`Comparative_${cur}`]: minorToMajorUnits(report.position.comparativeTotalAssets) },
      ...report.position.payableLines.map((l) => ({ Section: 'Payables', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      ...report.position.accrualLines.map((l) => ({ Section: 'Accruals', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      ...report.position.borrowingLines.map((l) => ({ Section: 'Borrowings', Description: l.label, Note: l.noteRef, [`Current_${cur}`]: minorToMajorUnits(l.currentAmount), [`Comparative_${cur}`]: minorToMajorUnits(l.comparativeAmount) })),
      { Section: 'Net Assets', Description: 'Total Net Assets', Note: '', [`Current_${cur}`]: minorToMajorUnits(report.position.netAssets), [`Comparative_${cur}`]: minorToMajorUnits(report.position.comparativeNetAssets) },
      { Section: 'TOTAL', Description: 'Total Liabilities & Net Assets', Note: '', [`Current_${cur}`]: minorToMajorUnits(report.position.totalLiabilitiesAndNetAssets), [`Comparative_${cur}`]: minorToMajorUnits(report.position.comparativeTotalAssets) },
    ];
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Statement of Financial Position', rows, {
        subtitle: `As at ${report.asAtDate}`,
        colWidths: [16, 36, 8, 16, 16],
      }),
      name: 'Position',
    });
  }

  if (include('changes')) {
    const rows = [
      { Component: 'Opening Net Assets', [`Current_${cur}`]: minorToMajorUnits(report.changesInNetAssets.openingNetAssets) },
      { Component: 'Net Surplus / (Deficit)', [`Current_${cur}`]: minorToMajorUnits(report.changesInNetAssets.netSurplus) },
      { Component: 'Reserve Adjustments', [`Current_${cur}`]: minorToMajorUnits(report.changesInNetAssets.reserveAdjustments) },
      { Component: 'Closing Net Assets', [`Current_${cur}`]: minorToMajorUnits(report.changesInNetAssets.closingNetAssets) },
    ];
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Changes in Net Assets', rows, {
        subtitle: `FY ${report.financialYear.label}`,
        colWidths: [34, 18],
      }),
      name: 'Net Assets',
    });
  }

  if (include('cash-flow')) {
    const rows = [
      { Item: 'Net Surplus', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.netSurplus) },
      { Item: 'Add back: Depreciation', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.nonCashDepreciation) },
      { Item: 'Change in Receivables', [`Amount_${cur}`]: minorToMajorUnits(-report.cashFlow.deltaReceivables) },
      { Item: 'Change in Inventory', [`Amount_${cur}`]: minorToMajorUnits(-report.cashFlow.deltaInventory) },
      { Item: 'Change in Other Assets', [`Amount_${cur}`]: minorToMajorUnits(-report.cashFlow.deltaOtherAssets) },
      { Item: 'Change in Payables', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.deltaPayables) },
      { Item: 'Change in Accruals', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.deltaAccruals) },
      { Item: 'Operating Cash Flow', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.operatingCashFlow) },
      { Item: 'Investing Cash Flow', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.investingCashFlow) },
      { Item: 'Financing Cash Flow', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.financingCashFlow) },
      { Item: 'Opening Cash', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.openingCash) },
      { Item: 'Closing Cash', [`Amount_${cur}`]: minorToMajorUnits(report.cashFlow.closingCash) },
    ];
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Statement of Cash Flows (Indirect Method)', rows, {
        subtitle: `FY ${report.financialYear.label}`,
        colWidths: [34, 18],
      }),
      name: 'Cash Flow',
    });
  }

  if (include('budget')) {
    const rows = report.budgetVsActual.rows.map((r) => ({
      Fund: r.fundName,
      Code: r.fundCode,
      Budget: minorToMajorUnits(r.effectiveBudget),
      Actual: minorToMajorUnits(r.actualSpent),
      Commitments: minorToMajorUnits(r.commitments),
      Variance: minorToMajorUnits(r.variance),
      UtilizationPct: r.utilizationPct,
    }));
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Budget vs Actual', rows, {
        subtitle: `FY ${report.financialYear.label}`,
        colWidths: [24, 10, 16, 16, 16, 16, 14],
      }),
      name: 'Budget vs Actual',
    });
  }

  if (include('notes')) {
    const rows = report.computedNotes.map((n) => ({
      Note: n.noteNumber,
      Title: n.title,
      Source: n.source,
      [`Current_${cur}`]: minorToMajorUnits(n.computedAmount),
      [`Comparative_${cur}`]: minorToMajorUnits(n.comparativeAmount),
      Variance: n.trackerVariance !== undefined ? minorToMajorUnits(n.trackerVariance) : 0,
    }));
    sheets.push({
      ...createBrandedWorksheetFromObjects(tenant, 'Notes to Financial Statements', rows, {
        subtitle: `FY ${report.financialYear.label}`,
        colWidths: [10, 32, 22, 16, 16, 14],
      }),
      name: 'Notes',
    });
  }

  const fileName = `${slugify(tenant.slug || tenant.name || 'school')}-statements-${slugify(report.financialYear.label)}-${statement}.xlsx`;
  return downloadExcelWorkbook(sheets, fileName);
}

export async function downloadFullFinancialStatementsBackupExcel(
  tenant: Partial<Tenant>,
  bundle: {
    financialYears: Array<{
      id: string;
      label: string;
      startDate: string;
      endDate: string;
      status: string;
      openingBalances: FsOpeningBalances;
    }>;
    fundAccounts: FsFundAccount[];
    trialBalanceLines: Array<{
      financialYearId: string;
      fundAccountId: string;
      accountCode: string;
      description: string;
      noteRef: string;
      category: string;
      originalBudget: number;
      debit: number;
      credit: number;
      comparativeAmount: number;
      capitationPct: number;
      commitment: number;
    }>;
    depreciationItems: Array<{
      financialYearId: string;
      assetName: string;
      category: string;
      cost: number;
      ratePct: number;
      accumulated: number;
      charge: number;
    }>;
    feeArrears: Array<{
      financialYearId: string;
      referenceLabel: string;
      classLabel: string;
      amount: number;
      dueDate: string;
      source: string;
    }>;
    otherPayables: Array<{
      financialYearId: string;
      creditor: string;
      description: string;
      amount: number;
      dueDate?: string;
    }>;
    accruals: Array<{
      financialYearId: string;
      description: string;
      category: string;
      amount: number;
      periodEnd: string;
    }>;
    inventoryItems: Array<{
      financialYearId: string;
      itemName: string;
      category: string;
      unit: string;
      qtyOnHand: number;
      unitCost: number;
    }>;
    notes: Array<{
      financialYearId: string;
      noteNumber: string;
      title: string;
      source: string;
      manualAmount: number;
      comparativeAmount: number;
    }>;
    approvals: Array<{
      financialYearId: string;
      status: string;
      locked: boolean;
      preparedBy?: string;
      preparedAt?: string;
      approvedBy?: string;
      approvedAt?: string;
      reopenedBy?: string;
      reopenReason?: string;
    }>;
  }
): Promise<string> {
  const fyMap = new Map(bundle.financialYears.map((y) => [y.id, y.label]));
  const fundMap = new Map(bundle.fundAccounts.map((f) => [f.id, f.name]));
  const exportedAt = new Date().toISOString().slice(0, 10);

  const sheets = [
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Financial Years',
        bundle.financialYears.map((y) => ({
          Label: y.label,
          StartDate: y.startDate,
          EndDate: y.endDate,
          Status: y.status,
          OpeningCash: minorToMajorUnits(y.openingBalances.cash || 0),
          OpeningReceivables: minorToMajorUnits(y.openingBalances.receivables || 0),
          OpeningInventory: minorToMajorUnits(y.openingBalances.inventory || 0),
          OpeningOtherAssets: minorToMajorUnits(y.openingBalances.otherAssets || 0),
          OpeningPpeCost: minorToMajorUnits(y.openingBalances.ppeCost || 0),
          OpeningAccumDepr: minorToMajorUnits(y.openingBalances.accumulatedDepreciation || 0),
          OpeningPayables: minorToMajorUnits(y.openingBalances.payables || 0),
          OpeningAccruals: minorToMajorUnits(y.openingBalances.accruals || 0),
          OpeningBorrowings: minorToMajorUnits(y.openingBalances.borrowings || 0),
          OpeningNetAssets: minorToMajorUnits(y.openingBalances.netAssets || 0),
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Financial Years',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Fund Accounts',
        bundle.fundAccounts.map((f) => ({
          Code: f.code,
          Name: f.name,
          Description: f.description || '',
          SortOrder: f.sortOrder,
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Funds',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Trial Balance Lines',
        bundle.trialBalanceLines.map((l) => ({
          FinancialYear: fyMap.get(l.financialYearId) || l.financialYearId,
          Fund: fundMap.get(l.fundAccountId) || l.fundAccountId,
          AccountCode: l.accountCode,
          Description: l.description,
          NoteRef: l.noteRef,
          Category: l.category,
          OriginalBudget: minorToMajorUnits(l.originalBudget),
          Debit: minorToMajorUnits(l.debit),
          Credit: minorToMajorUnits(l.credit),
          ComparativeAmount: minorToMajorUnits(l.comparativeAmount),
          CapitationPct: l.capitationPct,
          Commitment: minorToMajorUnits(l.commitment),
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Trial Balance',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Depreciation Schedule',
        bundle.depreciationItems.map((d) => ({
          FinancialYear: fyMap.get(d.financialYearId) || d.financialYearId,
          Asset: d.assetName,
          Category: d.category,
          Cost: minorToMajorUnits(d.cost),
          RatePct: d.ratePct,
          Accumulated: minorToMajorUnits(d.accumulated),
          Charge: minorToMajorUnits(d.charge),
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Depreciation',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Fee Arrears References',
        bundle.feeArrears.map((a) => ({
          FinancialYear: fyMap.get(a.financialYearId) || a.financialYearId,
          Reference: a.referenceLabel,
          Class: a.classLabel,
          Amount: minorToMajorUnits(a.amount),
          DueDate: a.dueDate,
          Source: a.source,
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt} | Reference-only (no student PII)` }
      ),
      name: 'Fee Arrears',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Other Payables',
        bundle.otherPayables.map((p) => ({
          FinancialYear: fyMap.get(p.financialYearId) || p.financialYearId,
          Creditor: p.creditor,
          Description: p.description,
          Amount: minorToMajorUnits(p.amount),
          DueDate: p.dueDate || '',
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Other Payables',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Accruals',
        bundle.accruals.map((a) => ({
          FinancialYear: fyMap.get(a.financialYearId) || a.financialYearId,
          Description: a.description,
          Category: a.category,
          Amount: minorToMajorUnits(a.amount),
          PeriodEnd: a.periodEnd,
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Accruals',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Inventory',
        bundle.inventoryItems.map((i) => ({
          FinancialYear: fyMap.get(i.financialYearId) || i.financialYearId,
          Item: i.itemName,
          Category: i.category,
          Unit: i.unit,
          QtyOnHand: i.qtyOnHand,
          UnitCost: minorToMajorUnits(i.unitCost),
          Value: minorToMajorUnits(i.qtyOnHand * i.unitCost),
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Inventory',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Notes & Approvals',
        bundle.notes.map((n) => ({
          FinancialYear: fyMap.get(n.financialYearId) || n.financialYearId,
          NoteNumber: n.noteNumber,
          Title: n.title,
          Source: n.source,
          ManualAmount: minorToMajorUnits(n.manualAmount),
          ComparativeAmount: minorToMajorUnits(n.comparativeAmount),
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Notes',
    },
    {
      ...createBrandedWorksheetFromObjects(
        tenant,
        'Sign-Off & Approvals',
        bundle.approvals.map((a) => ({
          FinancialYear: fyMap.get(a.financialYearId) || a.financialYearId,
          Status: a.status,
          Locked: a.locked ? 'Yes' : 'No',
          PreparedBy: a.preparedBy || '',
          PreparedAt: a.preparedAt || '',
          ApprovedBy: a.approvedBy || '',
          ApprovedAt: a.approvedAt || '',
          ReopenedBy: a.reopenedBy || '',
          ReopenReason: a.reopenReason || '',
        })),
        { subtitle: `Full Tenant Backup | ${exportedAt}` }
      ),
      name: 'Approvals',
    },
  ];

  const fileName = `${slugify(tenant.slug || tenant.name || 'school')}-financial-statements-backup-${exportedAt}.xlsx`;
  return downloadExcelWorkbook(sheets, fileName);
}

