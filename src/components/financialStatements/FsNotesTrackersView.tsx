import { useState } from 'react';
import { Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { saasApi } from '../../lib/api';
import {
  computeFeeArrearsBucket,
  formatMinorUnits,
  majorToMinorUnits,
  minorToMajorUnits,
} from '../../lib/financialStatements';
import type { FsNoteSource } from '../../shared/types';
import type { FsSharedViewProps } from './types';

type TrackerSubTab = 'notes' | 'depreciation' | 'arrears' | 'payables' | 'accruals' | 'inventory';

export function FsNotesTrackersView({
  tenant,
  currency,
  bundle,
  activeYear,
  report,
  canEdit,
  isLocked,
  onReload,
  onNotify,
}: FsSharedViewProps) {
  const [subTab, setSubTab] = useState<TrackerSubTab>('notes');
  const [busy, setBusy] = useState(false);
  const writable = canEdit && !isLocked;
  const fmt = (minor: number) => formatMinorUnits(minor, currency);

  // Editing IDs per tab
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingDepId, setEditingDepId] = useState<string | null>(null);
  const [editingArrId, setEditingArrId] = useState<string | null>(null);
  const [editingPayId, setEditingPayId] = useState<string | null>(null);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [editingInvId, setEditingInvId] = useState<string | null>(null);

  // Forms
  const [depForm, setDepForm] = useState({ assetName: '', category: 'Buildings', cost: '', ratePct: '10', accumulated: '0', charge: '' });
  const [arrForm, setArrForm] = useState({ referenceLabel: '', classLabel: '', amount: '', dueDate: activeYear.endDate });
  const [payForm, setPayForm] = useState({ creditor: '', description: '', amount: '', dueDate: activeYear.endDate });
  const [accForm, setAccForm] = useState({ description: '', category: 'Utilities', amount: '', periodEnd: activeYear.endDate });
  const [invForm, setInvForm] = useState({ itemName: '', category: 'Stationery', unit: 'pcs', qtyOnHand: '1', unitCost: '' });
  const [noteForm, setNoteForm] = useState({ noteNumber: '', title: '', source: 'manual' as FsNoteSource, manualAmount: '0', comparativeAmount: '0' });

  const fyDep = bundle.depreciationItems.filter((i) => i.financialYearId === activeYear.id);
  const fyArr = bundle.feeArrears.filter((i) => i.financialYearId === activeYear.id);
  const fyPay = bundle.otherPayables.filter((i) => i.financialYearId === activeYear.id);
  const fyAcc = bundle.accruals.filter((i) => i.financialYearId === activeYear.id);
  const fyInv = bundle.inventoryItems.filter((i) => i.financialYearId === activeYear.id);
  const fyNotes = bundle.notes.filter((n) => n.financialYearId === activeYear.id);

  const runAction = async (fn: () => Promise<void>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      await onReload();
      onNotify(okMsg);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Operation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncArrears = () =>
    runAction(async () => {
      await saasApi.syncFsFeeArrears(tenant.id, activeYear.id);
    }, 'Synced fee arrears references from unpaid invoices (zero student PII copied).');

  const tabs: Array<{ id: TrackerSubTab; label: string; count: number }> = [
    { id: 'notes', label: 'Notes', count: report.computedNotes.length },
    { id: 'depreciation', label: 'Depreciation', count: fyDep.length },
    { id: 'arrears', label: 'Fee Arrears', count: fyArr.length },
    { id: 'payables', label: 'Other Payables', count: fyPay.length },
    { id: 'accruals', label: 'Accruals', count: fyAcc.length },
    { id: 'inventory', label: 'Inventory', count: fyInv.length },
  ];

  const resetNoteForm = () => {
    setEditingNoteId(null);
    setNoteForm({ noteNumber: '', title: '', source: 'manual', manualAmount: '0', comparativeAmount: '0' });
  };

  const resetDepForm = () => {
    setEditingDepId(null);
    setDepForm({ assetName: '', category: 'Buildings', cost: '', ratePct: '10', accumulated: '0', charge: '' });
  };

  const resetArrForm = () => {
    setEditingArrId(null);
    setArrForm({ referenceLabel: '', classLabel: '', amount: '', dueDate: activeYear.endDate });
  };

  const resetPayForm = () => {
    setEditingPayId(null);
    setPayForm({ creditor: '', description: '', amount: '', dueDate: activeYear.endDate });
  };

  const resetAccForm = () => {
    setEditingAccId(null);
    setAccForm({ description: '', category: 'Utilities', amount: '', periodEnd: activeYear.endDate });
  };

  const resetInvForm = () => {
    setEditingInvId(null);
    setInvForm({ itemName: '', category: 'Stationery', unit: 'pcs', qtyOnHand: '1', unitCost: '' });
  };

  return (
    <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4 dark:border-slate-800">
        <div>
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            Notes &amp; Supporting Trackers — {activeYear.label}
          </h3>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Trackers automatically recalculate linked Notes and surface any variance against the Trial Balance.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                subTab === t.id
                  ? 'bg-blue-600 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              {t.label} ({t.count})
            </button>
          ))}
        </div>
      </div>

      {/* NOTES */}
      {subTab === 'notes' && (
        <div className="space-y-4">
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAction(async () => {
                  await saasApi.upsertFsNote(tenant.id, {
                    id: editingNoteId || undefined,
                    financialYearId: activeYear.id,
                    noteNumber: noteForm.noteNumber.trim(),
                    title: noteForm.title.trim(),
                    source: noteForm.source,
                    manualAmount: majorToMinorUnits(noteForm.manualAmount),
                    comparativeAmount: majorToMinorUnits(noteForm.comparativeAmount),
                  });
                  resetNoteForm();
                }, editingNoteId ? 'Note updated.' : 'Note saved.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-7 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="No." value={noteForm.noteNumber} onChange={(e) => setNoteForm({ ...noteForm, noteNumber: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required placeholder="Title" value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950" />
              <select value={noteForm.source} onChange={(e) => setNoteForm({ ...noteForm, source: e.target.value as FsNoteSource })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950">
                <option value="manual">Manual</option>
                <option value="trial_balance">Trial Balance</option>
                <option value="depreciation_tracker">Depreciation Tracker</option>
                <option value="fee_arrears_tracker">Fee Arrears Tracker</option>
                <option value="other_payables_tracker">Other Payables Tracker</option>
                <option value="accruals_tracker">Accruals Tracker</option>
                <option value="inventory_tracker">Inventory Tracker</option>
              </select>
              <input type="number" step="0.01" placeholder="Manual Amt" value={noteForm.manualAmount} disabled={noteForm.source !== 'manual'} onChange={(e) => setNoteForm({ ...noteForm, manualAmount: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950" />
              <input type="number" step="0.01" placeholder="Comparative" value={noteForm.comparativeAmount} onChange={(e) => setNoteForm({ ...noteForm, comparativeAmount: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="inline-flex flex-1 items-center justify-center gap-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                  <Plus className="h-3.5 w-3.5" /> {editingNoteId ? 'Update' : 'Add'}
                </button>
                {editingNoteId && (
                  <button type="button" onClick={resetNoteForm} title="Cancel edit" className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600">
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[660px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr>
                  <th className="px-3 py-2">Note</th>
                  <th className="px-3 py-2">Title</th>
                  <th className="px-3 py-2">Source</th>
                  <th className="px-3 py-2 text-right">Computed</th>
                  <th className="px-3 py-2 text-right">Comparative</th>
                  <th className="px-3 py-2 text-right">Ledger Variance</th>
                  {writable && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {report.computedNotes.map((n) => (
                  <tr key={n.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-mono font-semibold">{n.noteNumber}</td>
                    <td className="px-3 py-2 font-medium">{n.title}</td>
                    <td className="px-3 py-2 text-slate-500">{n.source.replace(/_/g, ' ')}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums">{fmt(n.computedAmount)}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-500">{fmt(n.comparativeAmount)}</td>
                    <td className={`px-3 py-2 text-right font-mono tabular-nums ${n.trackerVariance ? 'font-semibold text-amber-600' : 'text-emerald-600'}`}>
                      {n.trackerVariance === undefined ? '—' : n.trackerVariance === 0 ? 'Matched' : fmt(n.trackerVariance)}
                    </td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit note"
                            onClick={() => {
                              const raw = fyNotes.find((item) => item.id === n.id);
                              setEditingNoteId(n.id);
                              setNoteForm({
                                noteNumber: n.noteNumber,
                                title: n.title,
                                source: n.source,
                                manualAmount: String(minorToMajorUnits(raw?.manualAmount || 0)),
                                comparativeAmount: String(minorToMajorUnits(n.comparativeAmount || 0)),
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete note" onClick={() => runAction(() => saasApi.deleteFsNote(tenant.id, n.id).then(() => {}), 'Note deleted.')} className="text-slate-400 hover:text-rose-600">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* DEPRECIATION */}
      {subTab === 'depreciation' && (
        <div className="space-y-4">
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const costM = majorToMinorUnits(depForm.cost);
                const rate = Number(depForm.ratePct) || 0;
                const chargeM = depForm.charge ? majorToMinorUnits(depForm.charge) : Math.round((costM * rate) / 100);
                runAction(async () => {
                  await saasApi.upsertFsDepreciation(tenant.id, {
                    id: editingDepId || undefined,
                    financialYearId: activeYear.id,
                    assetName: depForm.assetName.trim(),
                    category: depForm.category.trim() || 'General',
                    cost: costM,
                    ratePct: rate,
                    accumulated: majorToMinorUnits(depForm.accumulated),
                    charge: chargeM,
                  });
                  resetDepForm();
                }, editingDepId ? 'Asset updated.' : 'Asset added to depreciation schedule.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-7 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="Asset name" value={depForm.assetName} onChange={(e) => setDepForm({ ...depForm, assetName: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Category" value={depForm.category} onChange={(e) => setDepForm({ ...depForm, category: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" step="0.01" placeholder="Cost" value={depForm.cost} onChange={(e) => setDepForm({ ...depForm, cost: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="number" step="0.1" placeholder="Rate %" value={depForm.ratePct} onChange={(e) => setDepForm({ ...depForm, ratePct: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="number" step="0.01" placeholder="Opening Accum." value={depForm.accumulated} onChange={(e) => setDepForm({ ...depForm, accumulated: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="flex-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{editingDepId ? 'Update' : 'Add'}</button>
                {editingDepId && <button type="button" onClick={resetDepForm} className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr>
                  <th className="px-3 py-2">Asset</th>
                  <th className="px-3 py-2 text-right">Cost</th>
                  <th className="px-3 py-2 text-right">Rate</th>
                  <th className="px-3 py-2 text-right">Accumulated</th>
                  <th className="px-3 py-2 text-right">Charge</th>
                  <th className="px-3 py-2 text-right">NBV</th>
                  {writable && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {fyDep.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-medium">{d.assetName} <span className="ml-1 text-[10px] text-slate-400">{d.category}</span></td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(d.cost)}</td>
                    <td className="px-3 py-2 text-right font-mono">{d.ratePct}%</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(d.accumulated)}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(d.charge)}</td>
                    <td className="px-3 py-2 text-right font-mono font-semibold">{fmt(d.cost - d.accumulated - d.charge)}</td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit asset"
                            onClick={() => {
                              setEditingDepId(d.id);
                              setDepForm({
                                assetName: d.assetName,
                                category: d.category,
                                cost: String(minorToMajorUnits(d.cost)),
                                ratePct: String(d.ratePct),
                                accumulated: String(minorToMajorUnits(d.accumulated)),
                                charge: String(minorToMajorUnits(d.charge)),
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete asset" onClick={() => runAction(() => saasApi.deleteFsDepreciation(tenant.id, d.id).then(() => {}), 'Asset deleted.')} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800/40">
                  <td className="px-3 py-2">Totals</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.depreciationTotalCost)}</td>
                  <td />
                  <td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.depreciationTotalAccumulated)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.depreciationTotalCharge)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.depreciationNetBookValue)}</td>
                  {writable && <td />}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FEE ARREARS */}
      {subTab === 'arrears' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-4">
              {report.trackers.feeArrearsAging.map((b) => (
                <div key={b.bucket} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-800/50">
                  <div className="text-[11px] font-semibold text-slate-500">{b.bucket} days ({b.count})</div>
                  <div className="mt-1 font-mono text-sm font-bold">{fmt(b.amount)}</div>
                </div>
              ))}
            </div>
            {writable && (
              <button
                type="button"
                disabled={busy}
                onClick={handleSyncArrears}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync from Fees
              </button>
            )}
          </div>
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAction(async () => {
                  await saasApi.upsertFsFeeArrears(tenant.id, {
                    id: editingArrId || undefined,
                    financialYearId: activeYear.id,
                    referenceLabel: arrForm.referenceLabel.trim(),
                    classLabel: arrForm.classLabel.trim() || 'General',
                    amount: majorToMinorUnits(arrForm.amount),
                    dueDate: arrForm.dueDate,
                  });
                  resetArrForm();
                }, editingArrId ? 'Arrears entry updated.' : 'Arrears entry added.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-5 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="Ref (no student PII)" value={arrForm.referenceLabel} onChange={(e) => setArrForm({ ...arrForm, referenceLabel: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Class / Grade" value={arrForm.classLabel} onChange={(e) => setArrForm({ ...arrForm, classLabel: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" step="0.01" placeholder="Amount" value={arrForm.amount} onChange={(e) => setArrForm({ ...arrForm, amount: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="date" value={arrForm.dueDate} onChange={(e) => setArrForm({ ...arrForm, dueDate: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="flex-1 rounded bg-slate-900 px-2 py-1.5 text-xs font-semibold text-white dark:bg-slate-700">{editingArrId ? 'Update' : 'Add Ref'}</button>
                {editingArrId && <button type="button" onClick={resetArrForm} className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr>
                  <th className="px-3 py-2">Reference</th>
                  <th className="px-3 py-2">Class</th>
                  <th className="px-3 py-2">Due Date</th>
                  <th className="px-3 py-2">Bucket</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  {writable && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {fyArr.map((a) => (
                  <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-mono">{a.referenceLabel}</td>
                    <td className="px-3 py-2">{a.classLabel}</td>
                    <td className="px-3 py-2 font-mono">{a.dueDate}</td>
                    <td className="px-3 py-2 font-semibold">{computeFeeArrearsBucket(a.dueDate, report.asAtDate)} days</td>
                    <td className="px-3 py-2 text-right font-mono">{fmt(a.amount)}</td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit arrears ref"
                            onClick={() => {
                              setEditingArrId(a.id);
                              setArrForm({
                                referenceLabel: a.referenceLabel,
                                classLabel: a.classLabel,
                                amount: String(minorToMajorUnits(a.amount)),
                                dueDate: a.dueDate,
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete arrears entry" onClick={() => runAction(() => saasApi.deleteFsFeeArrears(tenant.id, a.id).then(() => {}), 'Arrears entry deleted.')} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OTHER PAYABLES */}
      {subTab === 'payables' && (
        <div className="space-y-4">
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAction(async () => {
                  await saasApi.upsertFsOtherPayable(tenant.id, {
                    id: editingPayId || undefined,
                    financialYearId: activeYear.id,
                    creditor: payForm.creditor.trim(),
                    description: payForm.description.trim() || 'Trade payable',
                    amount: majorToMinorUnits(payForm.amount),
                    dueDate: payForm.dueDate,
                  });
                  resetPayForm();
                }, editingPayId ? 'Payable updated.' : 'Payable saved.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-5 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="Creditor / Supplier" value={payForm.creditor} onChange={(e) => setPayForm({ ...payForm, creditor: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Description" value={payForm.description} onChange={(e) => setPayForm({ ...payForm, description: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" step="0.01" placeholder="Amount" value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="date" value={payForm.dueDate} onChange={(e) => setPayForm({ ...payForm, dueDate: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="flex-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white">{editingPayId ? 'Update' : 'Add Payable'}</button>
                {editingPayId && <button type="button" onClick={resetPayForm} className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr><th className="px-3 py-2">Creditor</th><th className="px-3 py-2">Description</th><th className="px-3 py-2">Due Date</th><th className="px-3 py-2 text-right">Amount</th>{writable && <th className="px-3 py-2 text-right">Actions</th>}</tr>
              </thead>
              <tbody>
                {fyPay.map((p) => (
                  <tr key={p.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-medium">{p.creditor}</td><td className="px-3 py-2">{p.description}</td><td className="px-3 py-2 font-mono">{p.dueDate}</td><td className="px-3 py-2 text-right font-mono">{fmt(p.amount)}</td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit payable"
                            onClick={() => {
                              setEditingPayId(p.id);
                              setPayForm({
                                creditor: p.creditor,
                                description: p.description,
                                amount: String(minorToMajorUnits(p.amount)),
                                dueDate: p.dueDate || activeYear.endDate,
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete payable" onClick={() => runAction(() => saasApi.deleteFsOtherPayable(tenant.id, p.id).then(() => {}), 'Payable deleted.')} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800/40"><td colSpan={3} className="px-3 py-2">Total Other Payables</td><td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.otherPayablesTotal)}</td>{writable && <td />}</tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ACCRUALS */}
      {subTab === 'accruals' && (
        <div className="space-y-4">
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAction(async () => {
                  await saasApi.upsertFsAccrual(tenant.id, {
                    id: editingAccId || undefined,
                    financialYearId: activeYear.id,
                    description: accForm.description.trim(),
                    category: accForm.category.trim() || 'Accrued Expense',
                    amount: majorToMinorUnits(accForm.amount),
                    periodEnd: accForm.periodEnd,
                  });
                  resetAccForm();
                }, editingAccId ? 'Accrual updated.' : 'Accrual saved.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-6 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="Description" value={accForm.description} onChange={(e) => setAccForm({ ...accForm, description: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Category" value={accForm.category} onChange={(e) => setAccForm({ ...accForm, category: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" step="0.01" placeholder="Amount" value={accForm.amount} onChange={(e) => setAccForm({ ...accForm, amount: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input type="date" value={accForm.periodEnd} onChange={(e) => setAccForm({ ...accForm, periodEnd: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="flex-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white">{editingAccId ? 'Update' : 'Add'}</button>
                {editingAccId && <button type="button" onClick={resetAccForm} className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr><th className="px-3 py-2">Description</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">Period End</th><th className="px-3 py-2 text-right">Amount</th>{writable && <th className="px-3 py-2 text-right">Actions</th>}</tr>
              </thead>
              <tbody>
                {fyAcc.map((a) => (
                  <tr key={a.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-medium">{a.description}</td><td className="px-3 py-2">{a.category}</td><td className="px-3 py-2 font-mono">{a.periodEnd}</td><td className="px-3 py-2 text-right font-mono">{fmt(a.amount)}</td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit accrual"
                            onClick={() => {
                              setEditingAccId(a.id);
                              setAccForm({
                                description: a.description,
                                category: a.category,
                                amount: String(minorToMajorUnits(a.amount)),
                                periodEnd: a.periodEnd,
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete accrual" onClick={() => runAction(() => saasApi.deleteFsAccrual(tenant.id, a.id).then(() => {}), 'Accrual deleted.')} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800/40"><td colSpan={3} className="px-3 py-2">Total Accruals</td><td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.accrualsTotal)}</td>{writable && <td />}</tr>
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INVENTORY */}
      {subTab === 'inventory' && (
        <div className="space-y-4">
          {writable && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runAction(async () => {
                  await saasApi.upsertFsInventory(tenant.id, {
                    id: editingInvId || undefined,
                    financialYearId: activeYear.id,
                    itemName: invForm.itemName.trim(),
                    category: invForm.category.trim() || 'Stores',
                    unit: invForm.unit.trim() || 'pcs',
                    qtyOnHand: Math.max(0, Math.round(Number(invForm.qtyOnHand) || 0)),
                    unitCost: majorToMinorUnits(invForm.unitCost),
                  });
                  resetInvForm();
                }, editingInvId ? 'Inventory item updated.' : 'Inventory item saved.');
              }}
              className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-7 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <input required placeholder="Item name" value={invForm.itemName} onChange={(e) => setInvForm({ ...invForm, itemName: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Category" value={invForm.category} onChange={(e) => setInvForm({ ...invForm, category: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input placeholder="Unit" value={invForm.unit} onChange={(e) => setInvForm({ ...invForm, unit: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" min="0" placeholder="Qty" value={invForm.qtyOnHand} onChange={(e) => setInvForm({ ...invForm, qtyOnHand: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <input required type="number" step="0.01" placeholder="Unit cost" value={invForm.unitCost} onChange={(e) => setInvForm({ ...invForm, unitCost: e.target.value })} className="rounded border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-950" />
              <div className="flex gap-1">
                <button type="submit" disabled={busy} className="flex-1 rounded bg-blue-600 px-2 py-1.5 text-xs font-semibold text-white">{editingInvId ? 'Update' : 'Add'}</button>
                {editingInvId && <button type="button" onClick={resetInvForm} className="rounded border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600"><X className="h-3.5 w-3.5" /></button>}
              </div>
            </form>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase text-slate-500 dark:bg-slate-800/60">
                <tr><th className="px-3 py-2">Item</th><th className="px-3 py-2">Category</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Unit Cost</th><th className="px-3 py-2 text-right">Value (Qty × Cost)</th>{writable && <th className="px-3 py-2 text-right">Actions</th>}</tr>
              </thead>
              <tbody>
                {fyInv.map((i) => (
                  <tr key={i.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="px-3 py-2 font-medium">{i.itemName}</td><td className="px-3 py-2">{i.category}</td><td className="px-3 py-2 text-right font-mono">{i.qtyOnHand} {i.unit}</td><td className="px-3 py-2 text-right font-mono">{fmt(i.unitCost)}</td><td className="px-3 py-2 text-right font-mono font-semibold">{fmt(i.qtyOnHand * i.unitCost)}</td>
                    {writable && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            title="Edit item"
                            onClick={() => {
                              setEditingInvId(i.id);
                              setInvForm({
                                itemName: i.itemName,
                                category: i.category,
                                unit: i.unit,
                                qtyOnHand: String(i.qtyOnHand),
                                unitCost: String(minorToMajorUnits(i.unitCost)),
                              });
                            }}
                            className="text-slate-400 hover:text-blue-600"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button type="button" title="Delete item" onClick={() => runAction(() => saasApi.deleteFsInventory(tenant.id, i.id).then(() => {}), 'Inventory item deleted.')} className="text-slate-400 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-200 bg-slate-50 font-bold dark:border-slate-700 dark:bg-slate-800/40"><td colSpan={4} className="px-3 py-2">Total Inventory Value</td><td className="px-3 py-2 text-right font-mono">{fmt(report.trackers.inventoryTotalValue)}</td>{writable && <td />}</tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
