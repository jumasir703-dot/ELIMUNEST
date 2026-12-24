import type {
  CurrencyCode,
  FsAccrualItem,
  FsApprovalRecord,
  FsDepreciationItem,
  FsFeeArrearsItem,
  FsFinancialYear,
  FsFundAccount,
  FsInventoryItem,
  FsNoteItem,
  FsOtherPayableItem,
  FsTrialBalanceLine,
  Tenant,
  UserRole,
} from '../../shared/types';
import type { FsEngineReport } from '../../lib/financialStatements';

export type FsTabId =
  | 'dashboard'
  | 'performance'
  | 'position'
  | 'changes'
  | 'cash-flow'
  | 'budget'
  | 'notes'
  | 'trial-balance'
  | 'report'
  | 'settings';

export interface FsBundlePayload {
  financialYears: FsFinancialYear[];
  fundAccounts: FsFundAccount[];
  trialBalanceLines: FsTrialBalanceLine[];
  depreciationItems: FsDepreciationItem[];
  feeArrears: FsFeeArrearsItem[];
  otherPayables: FsOtherPayableItem[];
  accruals: FsAccrualItem[];
  inventoryItems: FsInventoryItem[];
  notes: FsNoteItem[];
  approvals: FsApprovalRecord[];
  lastBackupAt?: string | null;
  backupOverdueDays?: number;
  backupOverdue?: boolean;
}

export interface FsSharedViewProps {
  tenant: Tenant;
  currency: CurrencyCode;
  currentRole: UserRole;
  bundle: FsBundlePayload;
  activeYear: FsFinancialYear;
  activeApproval: FsApprovalRecord | null;
  report: FsEngineReport;
  canEdit: boolean;
  canApprove: boolean;
  canReopen: boolean;
  isLocked: boolean;
  onNavigateTab: (tab: FsTabId) => void;
  onReload: () => Promise<void>;
  onNotify: (title: string, tone?: 'success' | 'error') => void;
}
