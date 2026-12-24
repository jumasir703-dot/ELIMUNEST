import { describe, expect, it } from 'vitest';
import {
  buildFinancialStatementsReport,
  computeFeeArrearsBucket,
  formatMinorUnits,
  majorToMinorUnits,
  minorToMajorUnits,
} from '../src/lib/financialStatements';
import { buildSampleFinancialStatementsBundle } from '../server/seedFinancialStatements';

describe('Financial Statements calculation engine', () => {
  it('reconciles the balanced FY 2025/26 sample bundle with exact headline targets', () => {
    const bundle = buildSampleFinancialStatementsBundle('tenant-demo');
    const report = buildFinancialStatementsReport({
      currency: 'KES',
      financialYear: bundle.financialYears[0],
      fundAccounts: bundle.fundAccounts,
      trialBalanceLines: bundle.trialBalanceLines,
      depreciationItems: bundle.depreciationItems,
      feeArrears: bundle.feeArrears,
      otherPayables: bundle.otherPayables,
      accruals: bundle.accruals,
      inventoryItems: bundle.inventoryItems,
      notes: bundle.notes,
    });

    // Exact headline figures in integer minor units (cents)
    expect(report.performance.netSurplus).toBe(228_000_000); // 2,280,000
    expect(report.position.netAssets).toBe(740_000_000); // 7,400,000
    expect(report.cashFlow.closingCash).toBe(195_000_000); // 1,950,000
    expect(report.position.cash).toBe(195_000_000);
    expect(report.trialBalanceTotals.balanced).toBe(true);
    expect(report.trialBalanceTotals.totalDebits).toBe(report.trialBalanceTotals.totalCredits);

    // All 4 live balance checks pass
    expect(report.allChecksPassed).toBe(true);
    expect(report.checks).toHaveLength(4);
    for (const check of report.checks) {
      expect(check.passed).toBe(true);
      expect(check.difference).toBe(0);
    }

    // Indirect cash flow method checks
    expect(report.cashFlow.method).toBe('indirect');
    expect(report.cashFlow.operatingCashFlow).toBe(245_000_000);
    expect(report.cashFlow.investingCashFlow).toBe(-170_000_000);
    expect(report.cashFlow.financingCashFlow).toBe(0);
  });

  it('auto-updates tracker-fed notes and flags ledger variance when tracker changes', () => {
    const bundle = buildSampleFinancialStatementsBundle('tenant-demo');
    const modifiedInventory = [
      ...bundle.inventoryItems,
      {
        id: 'inv-extra',
        tenantId: 'tenant-demo',
        financialYearId: bundle.financialYears[0].id,
        itemName: 'Extra Textbooks',
        category: 'Books',
        unit: 'pcs',
        qtyOnHand: 10,
        unitCost: 50_000, // 500.00 -> total +5,000.00
        updatedAt: '2026-06-30T00:00:00.000Z',
      },
    ];
    const report = buildFinancialStatementsReport({
      currency: 'KES',
      financialYear: bundle.financialYears[0],
      fundAccounts: bundle.fundAccounts,
      trialBalanceLines: bundle.trialBalanceLines,
      depreciationItems: bundle.depreciationItems,
      feeArrears: bundle.feeArrears,
      otherPayables: bundle.otherPayables,
      accruals: bundle.accruals,
      inventoryItems: modifiedInventory,
      notes: bundle.notes,
    });
    const invNote = report.computedNotes.find((n) => n.source === 'inventory_tracker');
    expect(invNote).toBeDefined();
    expect(invNote!.trackerVariance).toBe(500_000);
  });

  it('detects deliberately unbalanced trial balance and reports exact difference', () => {
    const bundle = buildSampleFinancialStatementsBundle('tenant-demo');
    const unbalancedLines = bundle.trialBalanceLines.map((line, idx) =>
      idx === 0 ? { ...line, debit: line.debit + 123_450 } : line
    );
    const report = buildFinancialStatementsReport({
      currency: 'KES',
      financialYear: bundle.financialYears[0],
      fundAccounts: bundle.fundAccounts,
      trialBalanceLines: unbalancedLines,
      depreciationItems: bundle.depreciationItems,
      feeArrears: bundle.feeArrears,
      otherPayables: bundle.otherPayables,
      accruals: bundle.accruals,
      inventoryItems: bundle.inventoryItems,
      notes: bundle.notes,
    });

    expect(report.trialBalanceTotals.balanced).toBe(false);
    expect(report.allChecksPassed).toBe(false);
    const posCheck = report.checks.find((c) => c.id === 'position_tie_out')!;
    expect(posCheck.passed).toBe(false);
    expect(Math.abs(posCheck.difference)).toBe(123_450);
  });

  it('computes fee arrears aging buckets accurately and converts minor/major units cleanly', () => {
    expect(computeFeeArrearsBucket('2026-06-15', '2026-06-30')).toBe('0-30');
    expect(computeFeeArrearsBucket('2026-05-15', '2026-06-30')).toBe('31-60');
    expect(computeFeeArrearsBucket('2026-04-15', '2026-06-30')).toBe('61-90');
    expect(computeFeeArrearsBucket('2026-01-01', '2026-06-30')).toBe('90+');

    expect(majorToMinorUnits('1,950,000.50')).toBe(195_000_050);
    expect(minorToMajorUnits(195_000_050)).toBe(1_950_000.5);
    expect(formatMinorUnits(195_000_000, 'KES')).toContain('1,950,000');
  });
});
