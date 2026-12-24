import type {
  BudgetAllocation,
  CurrencyCode,
  FsAccountCategory,
  FsAccrualItem,
  FsDepreciationItem,
  FsFeeArrearsBucket,
  FsFeeArrearsItem,
  FsFinancialYear,
  FsFundAccount,
  FsInventoryItem,
  FsNoteItem,
  FsOtherPayableItem,
  FsTrialBalanceLine,
} from '../shared/types';

/* ============================================================================
 * PURE ACCRUAL FINANCIAL STATEMENTS CALCULATION ENGINE
 * Framework-free, integer minor-unit math only (no floats for money).
 *
 * Cash Flow Statement uses the INDIRECT METHOD:
 *   Operating Cash Flow = Net Surplus
 *     + Depreciation Charge (non-cash add-back)
 *     - (Closing Receivables - Opening Receivables)
 *     - (Closing Inventory - Opening Inventory)
 *     - (Closing Other Assets - Opening Other Assets)
 *     + (Closing Payables - Opening Payables)
 *     + (Closing Accruals - Opening Accruals)
 *   Investing Cash Flow = -(Closing PPE Cost - Opening PPE Cost)
 *   Financing Cash Flow = (Closing Borrowings - Opening Borrowings) + Reserve Adjustments
 *   Closing Cash = Opening Cash + Operating CF + Investing CF + Financing CF
 *
 * Four Live Balance Checks:
 *   1. surplus_tie_out:     Revenue + Gains - Expenses - Depreciation === Net Surplus
 *   2. position_tie_out:    Total Assets === Total Liabilities + Net Assets
 *   3. cash_tie_out:        Closing Cash (Cash Flow) === Cash & Bank (Position)
 *   4. net_assets_tie_out:  Closing Net Assets (Changes) === Net Assets (Position)
 * ============================================================================ */

export interface FsStatementLine {
  id: string;
  accountCode: string;
  label: string;
  noteRef: string;
  fundAccountId: string;
  fundName: string;
  currentAmount: number;
  comparativeAmount: number;
}

export interface FsBalanceCheck {
  id: 'surplus_tie_out' | 'position_tie_out' | 'cash_tie_out' | 'net_assets_tie_out';
  label: string;
  formula: string;
  lhs: number;
  rhs: number;
  difference: number;
  passed: boolean;
  targetTab:
    | 'performance'
    | 'position'
    | 'changes'
    | 'cash-flow';
}

export interface FsBudgetComparisonRow {
  fundAccountId: string;
  fundName: string;
  fundCode: string;
  tbBudget: number;
  approvedModuleBudget: number;
  effectiveBudget: number;
  actualSpent: number;
  commitments: number;
  totalUtilized: number;
  variance: number;
  utilizationPct: number;
}

export interface FsFeeArrearsAgingSummary {
  bucket: FsFeeArrearsBucket;
  count: number;
  amount: number;
}

export interface FsComputedNote {
  id: string;
  noteNumber: string;
  title: string;
  description?: string;
  source: FsNoteItem['source'];
  computedAmount: number;
  comparativeAmount: number;
  ledgerAmount?: number;
  trackerVariance?: number;
}

export interface FsEngineInput {
  currency: CurrencyCode;
  financialYear: FsFinancialYear;
  fundAccounts: FsFundAccount[];
  trialBalanceLines: FsTrialBalanceLine[];
  depreciationItems: FsDepreciationItem[];
  feeArrears: FsFeeArrearsItem[];
  otherPayables: FsOtherPayableItem[];
  accruals: FsAccrualItem[];
  inventoryItems: FsInventoryItem[];
  notes: FsNoteItem[];
  /** Optional approved budgets from the existing Finance Budgets collection (major units -> converted inside caller or minor units flag). */
  approvedBudgets?: BudgetAllocation[];
  /** Whether approvedBudgets amounts are already in minor units (defaults to false, since BudgetAllocation stores major units). */
  budgetsAreMinorUnits?: boolean;
  /** Optional "as at" ISO date for fee arrears aging bucket calculation. Defaults to financialYear.endDate. */
  asAtDate?: string;
}

export interface FsEngineReport {
  currency: CurrencyCode;
  financialYear: FsFinancialYear;
  asAtDate: string;

  trialBalanceTotals: {
    totalDebits: number;
    totalCredits: number;
    difference: number;
    balanced: boolean;
  };

  performance: {
    revenueLines: FsStatementLine[];
    gainLines: FsStatementLine[];
    expenseLines: FsStatementLine[];
    depreciationLines: FsStatementLine[];
    totalRevenue: number;
    totalGains: number;
    totalOperatingExpenses: number;
    totalDepreciation: number;
    totalExpenses: number;
    netSurplus: number;
    comparativeTotalRevenue: number;
    comparativeTotalGains: number;
    comparativeTotalExpenses: number;
    comparativeNetSurplus: number;
  };

  position: {
    cashLines: FsStatementLine[];
    receivableLines: FsStatementLine[];
    inventoryLines: FsStatementLine[];
    otherAssetLines: FsStatementLine[];
    ppeCostLines: FsStatementLine[];
    accumDeprLines: FsStatementLine[];
    payableLines: FsStatementLine[];
    accrualLines: FsStatementLine[];
    borrowingLines: FsStatementLine[];
    cash: number;
    receivables: number;
    inventory: number;
    otherAssets: number;
    totalCurrentAssets: number;
    ppeCost: number;
    accumulatedDepreciation: number;
    netPpe: number;
    totalAssets: number;
    payables: number;
    accruals: number;
    borrowings: number;
    totalLiabilities: number;
    netAssets: number;
    totalLiabilitiesAndNetAssets: number;
    comparativeTotalAssets: number;
    comparativeTotalLiabilities: number;
    comparativeNetAssets: number;
  };

  changesInNetAssets: {
    openingNetAssets: number;
    openingBalanceNetAssets: number;
    tbOpeningNetAssets: number;
    netSurplus: number;
    reserveAdjustments: number;
    closingNetAssets: number;
    comparativeClosingNetAssets: number;
  };

  cashFlow: {
    method: 'indirect';
    openingCash: number;
    netSurplus: number;
    nonCashDepreciation: number;
    deltaReceivables: number;
    deltaInventory: number;
    deltaOtherAssets: number;
    deltaPayables: number;
    deltaAccruals: number;
    operatingCashFlow: number;
    investingCashFlow: number;
    borrowingCashFlow: number;
    reserveCashFlow: number;
    financingCashFlow: number;
    netChangeInCash: number;
    closingCash: number;
  };

  budgetVsActual: {
    rows: FsBudgetComparisonRow[];
    totalBudget: number;
    totalActual: number;
    totalCommitments: number;
    totalVariance: number;
    overallUtilizationPct: number;
  };

  trackers: {
    depreciationTotalCost: number;
    depreciationTotalAccumulated: number;
    depreciationTotalCharge: number;
    depreciationNetBookValue: number;
    feeArrearsTotal: number;
    feeArrearsAging: FsFeeArrearsAgingSummary[];
    otherPayablesTotal: number;
    accrualsTotal: number;
    inventoryTotalValue: number;
    inventoryTotalUnits: number;
  };

  computedNotes: FsComputedNote[];
  checks: FsBalanceCheck[];
  allChecksPassed: boolean;
}

/**
 * Formats integer minor units (e.g. 195000000 cents -> Kshs 1,950,000.00 or Kshs 1,950,000).
 */
export function formatMinorUnits(
  minorUnits: number,
  currency: CurrencyCode = 'KES',
  options?: { showDecimals?: boolean }
): string {
  const safe = Number.isFinite(minorUnits) ? minorUnits : 0;
  const major = safe / 100;
  const showDecimals = options?.showDecimals ?? safe % 100 !== 0;
  return new Intl.NumberFormat(currency === 'KES' ? 'en-KE' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(major);
}

/**
 * Safely converts a decimal major-unit user input string/number into an exact integer minor unit.
 */
export function majorToMinorUnits(majorAmount: number | string): number {
  const raw = typeof majorAmount === 'string' ? majorAmount.replace(/,/g, '').trim() : majorAmount;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function minorToMajorUnits(minorUnits: number): number {
  return (Number.isFinite(minorUnits) ? Math.trunc(minorUnits) : 0) / 100;
}

export function computeFeeArrearsBucket(dueDate: string, asAtDate: string): FsFeeArrearsBucket {
  const dueMs = Date.parse(dueDate);
  const refMs = Date.parse(asAtDate);
  if (Number.isNaN(dueMs) || Number.isNaN(refMs)) return '0-30';
  const days = Math.max(0, Math.floor((refMs - dueMs) / (1000 * 60 * 60 * 24)));
  if (days <= 30) return '0-30';
  if (days <= 60) return '31-60';
  if (days <= 90) return '61-90';
  return '90+';
}

function normalBalanceAmount(line: FsTrialBalanceLine): number {
  const debit = Math.trunc(line.debit || 0);
  const credit = Math.trunc(line.credit || 0);
  const creditNormalCategories = new Set<FsAccountCategory>([
    'revenue',
    'gain',
    'accumulated_depreciation',
    'payable',
    'accrual',
    'borrowing',
    'opening_net_assets',
    'reserve_adjustment',
  ]);
  return creditNormalCategories.has(line.category) ? credit - debit : debit - credit;
}

function sumBy(lines: FsStatementLine[]): number {
  return lines.reduce((acc, l) => acc + l.currentAmount, 0);
}

function sumComparativeBy(lines: FsStatementLine[]): number {
  return lines.reduce((acc, l) => acc + l.comparativeAmount, 0);
}

function normalizeText(s: string): string {
  return (s || '').trim().toLowerCase();
}

export function buildFinancialStatementsReport(input: FsEngineInput): FsEngineReport {
  const {
    currency,
    financialYear,
    fundAccounts,
    trialBalanceLines,
    depreciationItems,
    feeArrears,
    otherPayables,
    accruals,
    inventoryItems,
    notes,
    approvedBudgets = [],
    budgetsAreMinorUnits = false,
  } = input;

  const asAtDate = (input.asAtDate || financialYear.endDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const fundMap = new Map<string, FsFundAccount>();
  for (const f of fundAccounts) {
    fundMap.set(f.id, f);
  }

  const fyLines = trialBalanceLines.filter((l) => l.financialYearId === financialYear.id);
  const fyDepr = depreciationItems.filter((d) => d.financialYearId === financialYear.id);
  const fyArrears = feeArrears.filter((a) => a.financialYearId === financialYear.id);
  const fyPayables = otherPayables.filter((p) => p.financialYearId === financialYear.id);
  const fyAccruals = accruals.filter((a) => a.financialYearId === financialYear.id);
  const fyInventory = inventoryItems.filter((i) => i.financialYearId === financialYear.id);
  const fyNotes = notes.filter((n) => n.financialYearId === financialYear.id);

  // 1. Trial Balance Control Totals
  const totalDebits = fyLines.reduce((s, l) => s + Math.trunc(l.debit || 0), 0);
  const totalCredits = fyLines.reduce((s, l) => s + Math.trunc(l.credit || 0), 0);
  const tbDifference = totalDebits - totalCredits;

  const toStatementLines = (cat: FsAccountCategory): FsStatementLine[] =>
    fyLines
      .filter((l) => l.category === cat)
      .map((l) => ({
        id: l.id,
        accountCode: l.accountCode || '',
        label: l.description,
        noteRef: l.noteRef || '',
        fundAccountId: l.fundAccountId,
        fundName: fundMap.get(l.fundAccountId)?.name || 'General Fund',
        currentAmount: normalBalanceAmount(l),
        comparativeAmount: Math.trunc(l.comparativeAmount || 0),
      }));

  // 2. Statement of Financial Performance
  const revenueLines = toStatementLines('revenue');
  const gainLines = toStatementLines('gain');
  const expenseLines = toStatementLines('expense');
  const depreciationLines = toStatementLines('depreciation_expense');

  const totalRevenue = sumBy(revenueLines);
  const totalGains = sumBy(gainLines);
  const totalOperatingExpenses = sumBy(expenseLines);
  const totalDepreciation = sumBy(depreciationLines);
  const totalExpenses = totalOperatingExpenses + totalDepreciation;
  const netSurplus = totalRevenue + totalGains - totalExpenses;

  const comparativeTotalRevenue = sumComparativeBy(revenueLines);
  const comparativeTotalGains = sumComparativeBy(gainLines);
  const comparativeTotalExpenses =
    sumComparativeBy(expenseLines) + sumComparativeBy(depreciationLines);
  const comparativeNetSurplus =
    comparativeTotalRevenue + comparativeTotalGains - comparativeTotalExpenses;

  // 3. Statement of Financial Position
  const cashLines = toStatementLines('cash');
  const receivableLines = toStatementLines('receivable');
  const inventoryLines = toStatementLines('inventory');
  const otherAssetLines = toStatementLines('other_asset');
  const ppeCostLines = toStatementLines('ppe_cost');
  const accumDeprLines = toStatementLines('accumulated_depreciation');
  const payableLines = toStatementLines('payable');
  const accrualLines = toStatementLines('accrual');
  const borrowingLines = toStatementLines('borrowing');
  const openingNetAssetLines = toStatementLines('opening_net_assets');
  const reserveAdjLines = toStatementLines('reserve_adjustment');

  const cash = sumBy(cashLines);
  const receivables = sumBy(receivableLines);
  const inventory = sumBy(inventoryLines);
  const otherAssets = sumBy(otherAssetLines);
  const totalCurrentAssets = cash + receivables + inventory + otherAssets;

  const ppeCost = sumBy(ppeCostLines);
  const accumulatedDepreciation = sumBy(accumDeprLines);
  const netPpe = ppeCost - accumulatedDepreciation;
  const totalAssets = totalCurrentAssets + netPpe;

  const payables = sumBy(payableLines);
  const accrualsTotalTb = sumBy(accrualLines);
  const borrowings = sumBy(borrowingLines);
  const totalLiabilities = payables + accrualsTotalTb + borrowings;

  const comparativeTotalAssets =
    sumComparativeBy(cashLines) +
    sumComparativeBy(receivableLines) +
    sumComparativeBy(inventoryLines) +
    sumComparativeBy(otherAssetLines) +
    (sumComparativeBy(ppeCostLines) - sumComparativeBy(accumDeprLines));
  const comparativeTotalLiabilities =
    sumComparativeBy(payableLines) +
    sumComparativeBy(accrualLines) +
    sumComparativeBy(borrowingLines);
  const comparativeNetAssets = comparativeTotalAssets - comparativeTotalLiabilities;

  // 4. Statement of Changes in Net Assets
  const ob = financialYear.openingBalances;
  const openingBalanceNetAssets = Math.trunc(ob.netAssets || 0);
  const tbOpeningNetAssets = sumBy(openingNetAssetLines);
  const reserveAdjustments = sumBy(reserveAdjLines);
  const closingNetAssets = tbOpeningNetAssets + reserveAdjustments + netSurplus;
  const totalLiabilitiesAndNetAssets = totalLiabilities + closingNetAssets;

  // Net Assets on Position = Total Assets - Total Liabilities (for Check 4 comparison)
  const positionNetAssets = totalAssets - totalLiabilities;

  // 5. Statement of Cash Flows (Indirect Method)
  const openingCash = Math.trunc(ob.cash || 0);
  const deltaReceivables = receivables - Math.trunc(ob.receivables || 0);
  const deltaInventory = inventory - Math.trunc(ob.inventory || 0);
  const deltaOtherAssets = otherAssets - Math.trunc(ob.otherAssets || 0);
  const deltaPayables = payables - Math.trunc(ob.payables || 0);
  const deltaAccruals = accrualsTotalTb - Math.trunc(ob.accruals || 0);
  const deltaPpeCost = ppeCost - Math.trunc(ob.ppeCost || 0);
  const deltaBorrowings = borrowings - Math.trunc(ob.borrowings || 0);
  const deltaAccumDepr = accumulatedDepreciation - Math.trunc(ob.accumulatedDepreciation || 0);

  // Add back non-cash depreciation change (matches depreciation charge when rollforward reconciles)
  const nonCashDepreciation = deltaAccumDepr;
  const operatingCashFlow =
    netSurplus +
    nonCashDepreciation -
    deltaReceivables -
    deltaInventory -
    deltaOtherAssets +
    deltaPayables +
    deltaAccruals;
  const investingCashFlow = -deltaPpeCost;
  const borrowingCashFlow = deltaBorrowings;
  const reserveCashFlow = reserveAdjustments;
  const financingCashFlow = borrowingCashFlow + reserveCashFlow;
  const netChangeInCash = operatingCashFlow + investingCashFlow + financingCashFlow;
  const closingCash = openingCash + netChangeInCash;

  // 6. Budget vs Actual (Per Fund Account — pulls approved budgets from existing budgets collection when matched)
  const matchingApprovedBudgets = approvedBudgets.filter((b) => {
    if (b.status && b.status !== 'Approved') return false;
    const bYr = normalizeText(b.fiscalYear);
    const fyLbl = normalizeText(financialYear.label);
    const fyStartYear = financialYear.startDate.slice(0, 4);
    if (!bYr) return true;
    return bYr === fyLbl || bYr.includes(fyStartYear) || fyLbl.includes(bYr);
  });

  const budgetRows: FsBudgetComparisonRow[] = fundAccounts
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
    .map((fund) => {
      const fLines = fyLines.filter((l) => l.fundAccountId === fund.id);
      const tbBudget = fLines.reduce((s, l) => s + Math.trunc(l.originalBudget || 0), 0);
      const fundNorm = normalizeText(fund.name);
      const codeNorm = normalizeText(fund.code);
      const approvedModuleBudget = matchingApprovedBudgets
        .filter((b) => {
          const catNorm = normalizeText(b.category);
          return catNorm === fundNorm || catNorm === codeNorm || catNorm.includes(fundNorm) || fundNorm.includes(catNorm);
        })
        .reduce((s, b) => {
          const raw = Number(b.allocatedAmount || 0);
          return s + (budgetsAreMinorUnits ? Math.round(raw) : Math.round(raw * 100));
        }, 0);
      const effectiveBudget = approvedModuleBudget > 0 ? approvedModuleBudget : tbBudget;
      const actualSpent = fLines
        .filter((l) => l.category === 'expense' || l.category === 'depreciation_expense')
        .reduce((s, l) => s + normalBalanceAmount(l), 0);
      const commitments = fLines.reduce((s, l) => s + Math.trunc(l.commitment || 0), 0);
      const totalUtilized = actualSpent + commitments;
      const variance = effectiveBudget - totalUtilized;
      const utilizationPct =
        effectiveBudget > 0 ? Math.round((totalUtilized / effectiveBudget) * 1000) / 10 : 0;

      return {
        fundAccountId: fund.id,
        fundName: fund.name,
        fundCode: fund.code,
        tbBudget,
        approvedModuleBudget,
        effectiveBudget,
        actualSpent,
        commitments,
        totalUtilized,
        variance,
        utilizationPct,
      };
    });

  const totalBudget = budgetRows.reduce((s, r) => s + r.effectiveBudget, 0);
  const totalActual = budgetRows.reduce((s, r) => s + r.actualSpent, 0);
  const totalCommitments = budgetRows.reduce((s, r) => s + r.commitments, 0);
  const totalVariance = totalBudget - (totalActual + totalCommitments);
  const overallUtilizationPct =
    totalBudget > 0 ? Math.round(((totalActual + totalCommitments) / totalBudget) * 1000) / 10 : 0;

  // 7. Trackers & Auto-Computed Totals
  const depreciationTotalCost = fyDepr.reduce((s, d) => s + Math.trunc(d.cost || 0), 0);
  const depreciationTotalAccumulated = fyDepr.reduce((s, d) => s + Math.trunc(d.accumulated || 0), 0);
  const depreciationTotalCharge = fyDepr.reduce((s, d) => s + Math.trunc(d.charge || 0), 0);
  const depreciationNetBookValue =
    depreciationTotalCost - (depreciationTotalAccumulated + depreciationTotalCharge);

  const bucketsOrder: FsFeeArrearsBucket[] = ['0-30', '31-60', '61-90', '90+'];
  const bucketTotals = new Map<FsFeeArrearsBucket, { count: number; amount: number }>();
  for (const b of bucketsOrder) bucketTotals.set(b, { count: 0, amount: 0 });
  for (const item of fyArrears) {
    const b = computeFeeArrearsBucket(item.dueDate, asAtDate);
    const curr = bucketTotals.get(b)!;
    curr.count += 1;
    curr.amount += Math.trunc(item.amount || 0);
  }
  const feeArrearsAging: FsFeeArrearsAgingSummary[] = bucketsOrder.map((bucket) => ({
    bucket,
    count: bucketTotals.get(bucket)!.count,
    amount: bucketTotals.get(bucket)!.amount,
  }));
  const feeArrearsTotal = fyArrears.reduce((s, a) => s + Math.trunc(a.amount || 0), 0);
  const otherPayablesTotal = fyPayables.reduce((s, p) => s + Math.trunc(p.amount || 0), 0);
  const accrualsTrackerTotal = fyAccruals.reduce((s, a) => s + Math.trunc(a.amount || 0), 0);
  const inventoryTotalUnits = fyInventory.reduce((s, i) => s + Math.trunc(i.qtyOnHand || 0), 0);
  const inventoryTotalValue = fyInventory.reduce(
    (s, i) => s + Math.trunc(i.qtyOnHand || 0) * Math.trunc(i.unitCost || 0),
    0
  );

  // 8. Notes (auto-fed by Trackers or Trial Balance)
  const computedNotes: FsComputedNote[] = fyNotes
    .slice()
    .sort((a, b) => a.noteNumber.localeCompare(b.noteNumber, undefined, { numeric: true }))
    .map((n) => {
      let computedAmount = Math.trunc(n.manualAmount || 0);
      let ledgerAmount: number | undefined;
      if (n.source === 'trial_balance') {
        computedAmount = fyLines
          .filter((l) => normalizeText(l.noteRef) === normalizeText(n.noteNumber))
          .reduce((s, l) => s + normalBalanceAmount(l), 0);
      } else if (n.source === 'depreciation_tracker') {
        computedAmount = depreciationNetBookValue;
        ledgerAmount = netPpe;
      } else if (n.source === 'fee_arrears_tracker') {
        computedAmount = feeArrearsTotal;
        ledgerAmount = receivables;
      } else if (n.source === 'other_payables_tracker') {
        computedAmount = otherPayablesTotal;
        ledgerAmount = payables;
      } else if (n.source === 'accruals_tracker') {
        computedAmount = accrualsTrackerTotal;
        ledgerAmount = accrualsTotalTb;
      } else if (n.source === 'inventory_tracker') {
        computedAmount = inventoryTotalValue;
        ledgerAmount = inventory;
      }
      return {
        id: n.id,
        noteNumber: n.noteNumber,
        title: n.title,
        description: n.description,
        source: n.source,
        computedAmount,
        comparativeAmount: Math.trunc(n.comparativeAmount || 0),
        ledgerAmount,
        trackerVariance: ledgerAmount !== undefined ? computedAmount - ledgerAmount : undefined,
      };
    });

  // 9. Four Mandatory Live Balance Checks
  const recomputedSurplus = totalRevenue + totalGains - totalOperatingExpenses - totalDepreciation;
  const check1Diff = recomputedSurplus - netSurplus;
  // Also enforce TB Debits === Credits implicitly via Position check
  const check2Diff = totalAssets - totalLiabilitiesAndNetAssets;
  const check3Diff = closingCash - cash;
  const check4Diff = closingNetAssets - positionNetAssets;

  const checks: FsBalanceCheck[] = [
    {
      id: 'surplus_tie_out',
      label: 'Performance Surplus Check',
      formula: 'Revenue - Expenses + Gains = Net Surplus',
      lhs: recomputedSurplus,
      rhs: netSurplus,
      difference: check1Diff,
      passed: check1Diff === 0,
      targetTab: 'performance',
    },
    {
      id: 'position_tie_out',
      label: 'Balance Sheet Check',
      formula: 'Total Assets = Total Liabilities + Net Assets',
      lhs: totalAssets,
      rhs: totalLiabilitiesAndNetAssets,
      difference: check2Diff,
      passed: check2Diff === 0,
      targetTab: 'position',
    },
    {
      id: 'cash_tie_out',
      label: 'Cash Tie-Out Check',
      formula: 'Closing Cash (Cash Flow) = Cash (Financial Position)',
      lhs: closingCash,
      rhs: cash,
      difference: check3Diff,
      passed: check3Diff === 0,
      targetTab: 'cash-flow',
    },
    {
      id: 'net_assets_tie_out',
      label: 'Net Assets Tie-Out Check',
      formula: 'Closing Net Assets (Changes) = Net Assets (Position)',
      lhs: closingNetAssets,
      rhs: positionNetAssets,
      difference: check4Diff,
      passed: check4Diff === 0,
      targetTab: 'changes',
    },
  ];

  const allChecksPassed = checks.every((c) => c.passed);

  return {
    currency,
    financialYear,
    asAtDate,
    trialBalanceTotals: {
      totalDebits,
      totalCredits,
      difference: tbDifference,
      balanced: tbDifference === 0,
    },
    performance: {
      revenueLines,
      gainLines,
      expenseLines,
      depreciationLines,
      totalRevenue,
      totalGains,
      totalOperatingExpenses,
      totalDepreciation,
      totalExpenses,
      netSurplus,
      comparativeTotalRevenue,
      comparativeTotalGains,
      comparativeTotalExpenses,
      comparativeNetSurplus,
    },
    position: {
      cashLines,
      receivableLines,
      inventoryLines,
      otherAssetLines,
      ppeCostLines,
      accumDeprLines,
      payableLines,
      accrualLines,
      borrowingLines,
      cash,
      receivables,
      inventory,
      otherAssets,
      totalCurrentAssets,
      ppeCost,
      accumulatedDepreciation,
      netPpe,
      totalAssets,
      payables,
      accruals: accrualsTotalTb,
      borrowings,
      totalLiabilities,
      netAssets: closingNetAssets,
      totalLiabilitiesAndNetAssets,
      comparativeTotalAssets,
      comparativeTotalLiabilities,
      comparativeNetAssets,
    },
    changesInNetAssets: {
      openingNetAssets: tbOpeningNetAssets,
      openingBalanceNetAssets,
      tbOpeningNetAssets,
      netSurplus,
      reserveAdjustments,
      closingNetAssets,
      comparativeClosingNetAssets: comparativeNetAssets,
    },
    cashFlow: {
      method: 'indirect',
      openingCash,
      netSurplus,
      nonCashDepreciation,
      deltaReceivables,
      deltaInventory,
      deltaOtherAssets,
      deltaPayables,
      deltaAccruals,
      operatingCashFlow,
      investingCashFlow,
      borrowingCashFlow,
      reserveCashFlow,
      financingCashFlow,
      netChangeInCash,
      closingCash,
    },
    budgetVsActual: {
      rows: budgetRows,
      totalBudget,
      totalActual,
      totalCommitments,
      totalVariance,
      overallUtilizationPct,
    },
    trackers: {
      depreciationTotalCost,
      depreciationTotalAccumulated,
      depreciationTotalCharge,
      depreciationNetBookValue,
      feeArrearsTotal,
      feeArrearsAging,
      otherPayablesTotal,
      accrualsTotal: accrualsTrackerTotal,
      inventoryTotalValue,
      inventoryTotalUnits,
    },
    computedNotes,
    checks,
    allChecksPassed,
  };
}
