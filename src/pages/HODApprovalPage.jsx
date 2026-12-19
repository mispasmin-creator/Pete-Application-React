import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ShieldCheck, CheckCircle, AlertCircle, RefreshCw, Check, X, Clock, History, Eye, FileText, ExternalLink, Search, Filter, Ban } from 'lucide-react';
import { api } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { filterByAccess, getEntryAccessParams } from '../utils/entryAccess';
import { isHodRole } from '../utils/pageAccess';
import { toViewUrl } from '../utils/driveUrl';
import { formatMDY, formatPlannedDate } from '../utils/dateFormat';
import Pagination, { usePagination } from '../components/Pagination';

const requestedAmount = entry => Number(entry.debitAmount > 0 ? entry.debitAmount : entry.creditAmount);

export default function HODApprovalPage() {
  const { user, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState('pending'); // 'pending' | 'history'
  const [entries, setEntries] = useState([]);
  const [hodUsers, setHodUsers] = useState([]);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [assigningPt, setAssigningPt] = useState(false);
  const [actionLoading, setActionLoading] = useState(null);
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [hodRemark, setHodRemark] = useState('');
  const [selectedHod, setSelectedHod] = useState('');
  const [hodError, setHodError] = useState('');
  const [approvedAmount, setApprovedAmount] = useState('');
  const [approvalError, setApprovalError] = useState('');
  const [search, setSearch] = useState('');
  const [groupHeadFilter, setGroupHeadFilter] = useState('All');
  const [firmNameFilter, setFirmNameFilter] = useState('All');
  const [userNameFilter, setUserNameFilter] = useState('All');
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkHods, setBulkHods] = useState(null);
  const [bulkAmounts, setBulkAmounts] = useState(new Map());
  const [bulkSaving, setBulkSaving] = useState(false);

  const fetchEntries = useCallback(async (force = false) => {
    setLoading(true);
    const params = { limit: 100000, ...getEntryAccessParams(user, isAdmin) };
    const show = res => {
      setEntries(res.entries.filter(e => e.status !== 'Approved' && e.status !== 'Rejected' && !e.actual1));
      setHistoryEntries(res.entries.filter(e => e.status === 'Approved' || e.status === 'Rejected' || Boolean(e.actual1)));
    };
    const cached = force !== true && api.getCachedEntries(params);
    if (cached) {
      show(cached);
      setLoading(false);
    }
    try {
      const [res, usersRes] = await Promise.all([
        api.getEntries({ ...params, force: force === true }),
        api.getUsers({ force: force === true }),
      ]);
      setHodUsers(usersRes.success ? usersRes.users.filter(account =>
        account.status === 'Active' && isHodRole(account.role)
      ).map(({ name, username, firmName }) => ({ name, username, firmName })) : []);
      if (res.success && res.entries) show(res);
    } catch (err) {
      console.error('Failed to load HOD approval entries:', err);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), type === 'error' ? 10000 : 3000);
  };

  const handleMissingPtNumbers = async () => {
    setAssigningPt(true);
    try {
      const result = await api.assignMissingPtNumbers();
      await fetchEntries(true);
      showToast(result.success ? `${result.assigned} missing PT numbers saved.` : result.error, result.success ? 'success' : 'error');
    } catch {
      showToast('Could not save PT numbers. Please retry.', 'error');
    } finally {
      setAssigningPt(false);
    }
  };

  const handleApprove = async (entry, customRemark = '') => {
    const hod = hodUsers.find(account => account.username === selectedHod && filterByAccess([entry], getEntryAccessParams(account)).length > 0);
    if (!hod || !(hod.name || hod.username)) {
      setHodError('Select HOD Name before approving or rejecting this entry.');
      return;
    }
    setHodError('');
    const amount = Number(approvedAmount);
    const requested = entry.debitAmount > 0 ? entry.debitAmount : entry.creditAmount;
    if (!Number.isFinite(amount) || amount <= 0 || amount > requested || Math.abs(amount * 100 - Math.round(amount * 100)) > 0.000001) {
      setApprovalError('Enter an amount greater than zero, up to the requested amount, with at most 2 decimal places.');
      return;
    }
    setApprovalError('');
    setActionLoading(entry.id);
    try {
      const remarkToUse = customRemark || hodRemark || '';
      const res = await api.approveEntry({
        id: entry.id,
        rowIndex: entry._rowIndex,
        status: 'Approved',
        approvedAmount: amount,
        hodName: hod.name || hod.username,
        remark: remarkToUse
      });
      if (res.success) {
        showToast('Entry approved successfully!');
        setHistoryEntries(prev => [{ ...entry, ...res.entry, status: 'Approved', remarks: res.entry?.remark1 || remarkToUse || entry.remarks, actionTime: new Date().toLocaleTimeString() }, ...prev]);
        setEntries(prev => prev.filter(e => e.id !== entry.id));
        setSelectedEntry(null);
      } else {
        showToast(res.error || 'Failed to approve entry', 'error');
      }
    } catch (err) {
      showToast(err.message || 'An error occurred while approving.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const handleReject = async (entry, customRemark = '') => {
    const hod = hodUsers.find(account => account.username === selectedHod && filterByAccess([entry], getEntryAccessParams(account)).length > 0);
    if (!hod || !(hod.name || hod.username)) {
      setHodError('Select HOD Name before approving or rejecting this entry.');
      return;
    }
    setHodError('');
    setActionLoading(entry.id);
    try {
      const remarkToUse = customRemark || hodRemark || '';
      const res = await api.rejectEntry({
        id: entry.id,
        rowIndex: entry._rowIndex,
        status: 'Rejected',
        hodName: hod.name || hod.username,
        remark: remarkToUse
      });
      if (res.success) {
        showToast('Entry rejected successfully!', 'error');
        setSelectedEntry(null);
        setHistoryEntries(prev => [{ ...entry, hodName: hod.name || hod.username, status: 'Rejected', remarks: remarkToUse || entry.remarks, actionTime: new Date().toLocaleTimeString() }, ...prev]);
        setEntries(prev => prev.filter(e => e.id !== entry.id));
      } else {
        showToast(res.error || 'Failed to reject entry', 'error');
      }
    } catch (err) {
      showToast(err.message || 'An error occurred while rejecting.', 'error');
    } finally {
      setActionLoading(null);
    }
  };

  const formatCurrency = (amount) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(amount || 0);
  };

  const availableHods = selectedEntry ? hodUsers.filter(hod =>
    filterByAccess([selectedEntry], getEntryAccessParams(hod)).length > 0
  ) : [];

  const allGroupHeads = [...new Set([...entries, ...historyEntries].map(e => e.groupHead))].filter(Boolean);
  const allFirmNames = [...new Set([...entries, ...historyEntries].map(e => e.firmName))].filter(Boolean);
  const allUserNames = [...new Set([...entries, ...historyEntries].map(e => e.name))].filter(Boolean);

  const applyFilters = (list) => list.filter(e => {
    const s = search.trim().toLowerCase();
    const matchesSearch = !s || (
      (e.ptNo && e.ptNo.toLowerCase().includes(s)) ||
      (e.firmName && e.firmName.toLowerCase().includes(s)) ||
      (e.reason && e.reason.toLowerCase().includes(s)) ||
      (e.groupHead && e.groupHead.toLowerCase().includes(s)) ||
      (e.personName && e.personName.toLowerCase().includes(s)) ||
      (e.name && e.name.toLowerCase().includes(s)) ||
      (e.remarks && e.remarks.toLowerCase().includes(s))
    );
    const matchesGroupHead = groupHeadFilter === 'All' || e.groupHead === groupHeadFilter;
    const matchesFirm = firmNameFilter === 'All' || e.firmName === firmNameFilter;
    const matchesUser = userNameFilter === 'All' || e.name === userNameFilter;
    return matchesSearch && matchesGroupHead && matchesFirm && matchesUser;
  });

  const filteredEntries = applyFilters(entries);
  const filteredHistoryEntries = applyFilters(historyEntries);
  const bulkEntries = filteredEntries.filter(entry => selectedIds.has(entry.id));
  const bulkSelectionCount = activeTab === 'pending' ? bulkEntries.length : 0;
  const bulkButtonDisabled = bulkSelectionCount < 2 || loading || assigningPt || bulkSaving;
  const bulkButtonHint = activeTab !== 'pending' ? 'Select entries in Pending Approvals'
    : loading || assigningPt || bulkSaving ? 'Please wait'
    : bulkSelectionCount < 2 ? 'Select at least 2 entries' : undefined;
  const allSelected = filteredEntries.length > 0 && bulkEntries.length === filteredEntries.length;
  const bulkGroups = new Map();
  if (bulkHods) {
    for (const entry of bulkEntries) {
      if (!bulkGroups.has(entry.firmName)) {
        bulkGroups.set(entry.firmName, hodUsers.filter(hod =>
          filterByAccess([entry], getEntryAccessParams(hod)).length > 0
        ));
      }
    }
  }
  const getBulkHod = (firm, options) => options.length === 1
    ? options[0]
    : options.find(hod => hod.username === bulkHods.get(firm));
  const getBulkAmount = entry => bulkAmounts.get(entry.id) ?? String(requestedAmount(entry));
  const bulkAmountMissing = bulkHods && bulkEntries.some(entry =>
    Number(entry.debitAmount ?? 0) === 0 && Number(entry.creditAmount ?? 0) === 0
  );
  const bulkAmountExceedsLimit = bulkHods && bulkEntries.some(entry =>
    Number(getBulkAmount(entry)) > requestedAmount(entry)
  );
  const validBulkAmount = entry => {
    const amount = Number(getBulkAmount(entry));
    return Number.isFinite(amount) && amount > 0 && amount <= requestedAmount(entry) &&
      Math.abs(amount * 100 - Math.round(amount * 100)) <= 0.000001;
  };
  const canApproveBulk = bulkEntries.length >= 2 && !bulkAmountMissing &&
    bulkEntries.every(validBulkAmount) &&
    [...bulkGroups].every(([firm, options]) => getBulkHod(firm, options));
  const bulkTotals = bulkHods ? bulkEntries.reduce((totals, entry) => {
    totals.debit += Number(entry.debitAmount) || 0;
    totals.credit += Number(entry.creditAmount) || 0;
    totals.approved += Number(getBulkAmount(entry)) || 0;
    return totals;
  }, { debit: 0, credit: 0, approved: 0 }) : null;

  const handleBulkApprove = async () => {
    if (!canApproveBulk || bulkSaving) return;
    setBulkSaving(true);
    const approved = [];
    let firstError = '';
    try {
      // Approval updates a shared local entries cache, so save each entry in order.
      for (const entry of bulkEntries) {
        const hod = getBulkHod(entry.firmName, bulkGroups.get(entry.firmName));
        try {
          const amount = Number(getBulkAmount(entry));
          const response = await api.approveEntry({
            id: entry.id,
            rowIndex: entry._rowIndex,
            status: 'Approved',
            ...(amount < requestedAmount(entry) && { approvedAmount: amount }),
            hodName: hod.name || hod.username,
            remark: entry.remark1 || ''
          });
          if (!response.success) throw new Error(response.error || 'Approval failed.');
          approved.push({
            ...entry,
            ...response.entry,
            status: 'Approved',
            remarks: response.entry?.remark1 || entry.remarks,
            actionTime: new Date().toLocaleTimeString()
          });
        } catch (error) {
          firstError ||= `${entry.ptNo || entry.id}: ${error.message}`;
        }
      }
      const approvedIds = new Set(approved.map(entry => entry.id));
      setEntries(previous => previous.filter(entry => !approvedIds.has(entry.id)));
      setHistoryEntries(previous => [...approved, ...previous]);
      setSelectedIds(previous => new Set([...previous].filter(id => !approvedIds.has(id))));
      const failed = bulkEntries.length - approved.length;
      showToast(failed
        ? `${approved.length} approved, ${failed} failed. ${firstError}`
        : `${approved.length} entries approved.`, failed ? 'error' : 'success');
    } finally {
      setBulkSaving(false);
      setBulkHods(null);
    }
  };

  const filterKey = [search, groupHeadFilter, firmNameFilter, userNameFilter].join('|');
  const pendingPager = usePagination(filteredEntries, 15, filterKey);
  const historyPager = usePagination(filteredHistoryEntries, 15, filterKey);

  return (
    <div className="space-y-6 pb-8">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white/80 p-5 rounded-2xl border border-slate-200 backdrop-blur-md shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 text-amber-500" />
            HOD Approval
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Review and approve or reject newly created petty cash entries.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[...entries, ...historyEntries].some(entry => !entry.ptNo) && (
            <button
              onClick={handleMissingPtNumbers}
              disabled={assigningPt || loading || bulkSaving}
              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 rounded-xl text-xs font-semibold disabled:opacity-50"
            >
              {assigningPt ? 'Saving PT Numbers...' : 'Generate Missing PT Numbers'}
            </button>
          )}
          <button
            onClick={() => fetchEntries(true)}
            disabled={assigningPt || loading || bulkSaving}
            className="flex items-center gap-2 bg-white hover:bg-slate-50 text-slate-600 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors border border-slate-200 shadow-sm"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-emerald-600' : ''}`} />
            Refresh Data
          </button>
        </div>
      </div>

      {/* TABS NAVIGATION */}
      <div className="flex border-b border-slate-200 space-x-4">
        <button
          onClick={() => setActiveTab('pending')}
          className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 flex items-center space-x-2 ${activeTab === 'pending'
            ? 'border-emerald-500 text-emerald-600'
            : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
        >
          <Clock className="w-4 h-4" />
          <span>Pending Approvals</span>
          <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] bg-amber-100 text-amber-700 font-extrabold">
            {entries.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab('history')}
          className={`pb-3 px-4 text-xs font-bold transition-all border-b-2 flex items-center space-x-2 ${activeTab === 'history'
            ? 'border-emerald-500 text-emerald-600'
            : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
        >
          <History className="w-4 h-4" />
          <span>Approval History</span>
          <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-700 font-extrabold">
            {historyEntries.length}
          </span>
        </button>
      </div>

      {/* SEARCH & FILTER BAR */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-sm">
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search firm, reason, person, remark..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setSelectedIds(new Set()); }}
              className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 rounded-xl pl-10 pr-4 py-2.5 text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>
          {/* Firm Name Filter */}
          <div className="relative sm:w-44 flex items-center">
            <Filter className="w-4 h-4 text-emerald-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={firmNameFilter}
              onChange={(e) => { setFirmNameFilter(e.target.value); setSelectedIds(new Set()); }}
              className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 rounded-xl pl-10 pr-3 py-2.5 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Firms</option>
              {allFirmNames.map(f => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </div>
          {/* User Name Filter */}
          <div className="relative sm:w-44 flex items-center">
            <Filter className="w-4 h-4 text-emerald-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={userNameFilter}
              onChange={(e) => { setUserNameFilter(e.target.value); setSelectedIds(new Set()); }}
              className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 rounded-xl pl-10 pr-3 py-2.5 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Users</option>
              {allUserNames.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>
          {/* Group Head Filter */}
          <div className="relative sm:w-44 flex items-center">
            <Filter className="w-4 h-4 text-emerald-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={groupHeadFilter}
              onChange={(e) => { setGroupHeadFilter(e.target.value); setSelectedIds(new Set()); }}
              className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 rounded-xl pl-10 pr-3 py-2.5 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Group Heads</option>
              {allGroupHeads.map(gh => (
                <option key={gh} value={gh}>{gh}</option>
              ))}
            </select>
          </div>
          <span className="inline-flex w-44 shrink-0" title={bulkButtonHint}>
            <button
              type="button"
              disabled={bulkButtonDisabled}
              onClick={() => {
                setBulkAmounts(new Map());
                setBulkHods(new Map());
              }}
              className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-600 bg-emerald-600 px-3 py-2.5 text-xs font-bold text-white enabled:hover:bg-emerald-700 disabled:pointer-events-none disabled:border-slate-200 disabled:bg-slate-200 disabled:text-slate-600"
            >
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
              Bulk Approval ({bulkSelectionCount})
            </button>
          </span>
        </div>
      </div>

      {/* TOAST */}
      {toast.show && createPortal(
        <div role={toast.type === 'error' ? 'alert' : 'status'} className={`fixed bottom-4 right-4 md:bottom-10 md:right-10 max-w-[calc(100vw-2rem)] flex items-center gap-2 px-4 py-3 rounded-xl shadow-2xl z-[10000] animate-slide-up border ${toast.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
          {toast.type === 'success' ? <CheckCircle className="w-5 h-5" /> : <AlertCircle className="w-5 h-5" />}
          <p className="text-sm font-medium">{toast.message}</p>
        </div>, document.body
      )}

      {/* PENDING APPROVALS TABLE */}
      {activeTab === 'pending' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-md overflow-hidden">
          <div className="overflow-x-auto max-h-[calc(100vh-280px)] min-h-[380px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 shadow-sm">
                <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label="Select all filtered pending PTs across pages"
                        checked={allSelected}
                        ref={input => { if (input) input.indeterminate = bulkEntries.length > 0 && !allSelected; }}
                        disabled={loading || bulkSaving || filteredEntries.length === 0}
                        onChange={event => setSelectedIds(new Set(event.target.checked ? filteredEntries.map(entry => entry.id) : []))}
                      />
                      PT No
                    </label>
                  </th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Firm Name</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Name (User / Person)</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Date</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Planned 1</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Debit (Out)</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Credit (In)</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Reason</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Group Head</th>
                  <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Photo</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Running Balance</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Remark</th>
                  <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loading ? (
                  <tr>
                    <td colSpan={13} className="py-12 text-center text-slate-500 align-middle">
                      <div className="inline-flex items-center space-x-2">
                        <div className="w-4 h-4 border-2 border-amber-500/30 border-t-amber-500 rounded-full animate-spin" />
                        <span>Loading HOD approval entries...</span>
                      </div>
                    </td>
                  </tr>
                ) : filteredEntries.length > 0 ? (
                  pendingPager.pageItems.map((entry) => {
                    const isCredit = entry.creditAmount > 0;
                    return (
                      <tr
                        key={entry.id}
                        className={`hover:bg-slate-50/50 transition-colors ${isCredit ? 'hover:bg-emerald-50/40' : 'hover:bg-rose-50/40'
                          }`}
                      >
                        <td className="py-3.5 px-4 font-semibold text-emerald-700 whitespace-nowrap align-middle">
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              aria-label={`Select PT ${entry.ptNo || entry.id}`}
                              checked={selectedIds.has(entry.id)}
                              disabled={bulkSaving}
                              onChange={event => {
                                const checked = event.target.checked;
                                setSelectedIds(previous => {
                                  const next = new Set(previous);
                                  if (checked) next.add(entry.id);
                                  else next.delete(entry.id);
                                  return next;
                                });
                              }}
                            />
                            {entry.ptNo || '-'}
                          </label>
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap align-middle">
                          {entry.firmName || '-'}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                          <p className="font-semibold text-slate-900 text-xs">{entry.name || '-'}</p>
                          <p className="text-[10px] text-slate-400 mt-0.5">{entry.personName || ''}</p>
                        </td>
                        <td className="py-3.5 px-4 font-medium text-slate-700 whitespace-nowrap align-middle">
                          {formatMDY(entry.date)}
                        </td>
                        <td className="py-3.5 px-4 font-medium text-slate-700 whitespace-nowrap align-middle">
                          {formatPlannedDate(entry.planned1)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-rose-500 whitespace-nowrap align-middle tabular-nums">
                          {entry.debitAmount > 0 ? formatCurrency(entry.debitAmount) : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-right font-bold text-emerald-500 whitespace-nowrap align-middle tabular-nums">
                          {entry.creditAmount > 0 ? formatCurrency(entry.creditAmount) : '-'}
                        </td>
                        <td className="py-3.5 px-4 text-slate-700 max-w-xs truncate align-middle">
                          {entry.reason || '-'}
                        </td>
                        <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap align-middle">
                          {entry.groupHead || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-center align-middle">
                          {(() => {
                            if (!entry.photoUrl) return <span className="text-slate-400">-</span>;
                            const firstUrl = toViewUrl(entry.photoUrl.split(',')[0].trim());
                            if (!firstUrl) return <span className="text-slate-400">-</span>;

                            const isPdf = firstUrl.toLowerCase().includes('.pdf') || firstUrl.includes('application/pdf');
                            const isDriveLink = firstUrl.startsWith('http://') || firstUrl.startsWith('https://');

                            if (isPdf) {
                              return (
                                <a
                                  href={firstUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center space-x-1 px-2.5 py-1 bg-rose-50 border border-rose-200 text-rose-600 rounded-lg text-xs font-bold hover:bg-rose-100 transition-colors shadow-sm"
                                  title="Open PDF Document"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  <span>PDF</span>
                                </a>
                              );
                            }

                            if (isDriveLink) {
                              return (
                                <a
                                  href={firstUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center space-x-1 px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-lg text-xs font-bold hover:bg-emerald-100 transition-colors shadow-sm"
                                  title="View Attachment"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>View</span>
                                </a>
                              );
                            }

                            return (
                              <a href={firstUrl} target="_blank" rel="noopener noreferrer" className="inline-block">
                                <img
                                  src={firstUrl}
                                  alt="Receipt"
                                  className="w-8 h-8 rounded-lg object-cover border border-slate-200 shadow-sm hover:scale-110 transition-transform"
                                />
                              </a>
                            );
                          })()}
                        </td>
                        <td className="py-3.5 px-4 text-right font-medium text-slate-700 whitespace-nowrap align-middle tabular-nums">
                          {formatCurrency(entry.runningBalance)}
                        </td>
                        <td title={entry.remarks || undefined} className="py-3.5 px-4 text-slate-500 max-w-xs truncate align-middle">
                          {entry.remarks || '-'}
                        </td>
                        <td className="py-3.5 px-4 text-center align-middle">
                          <button
                            disabled={selectedIds.has(entry.id)}
                            onClick={() => {
                              setSelectedEntry(entry);
                              setHodRemark('');
                              const matchingHods = hodUsers.filter(hod =>
                                filterByAccess([entry], getEntryAccessParams(hod)).length > 0
                              );
                              setSelectedHod(matchingHods.length === 1 ? matchingHods[0].username : '');
                              setHodError('');
                              setApprovedAmount(String(entry.debitAmount > 0 ? entry.debitAmount : entry.creditAmount));
                              setApprovalError('');
                            }}
                            className="px-3.5 py-1.5 enabled:bg-gradient-to-r from-amber-500 to-amber-600 enabled:hover:from-amber-400 enabled:hover:to-amber-500 text-white font-bold rounded-lg text-xs flex items-center space-x-1.5 shadow-sm transition-all mx-auto disabled:bg-slate-200 disabled:text-slate-600 disabled:cursor-not-allowed"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Action</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td colSpan={13} className="py-12 text-center text-slate-500 text-xs align-middle">
                      No pending entries found for HOD approval.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination pager={pendingPager} />
        </div>
      )}

      {/* APPROVAL HISTORY TABLE */}
      {activeTab === 'history' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-md overflow-hidden">
          <div className="overflow-x-auto max-h-[calc(100vh-280px)] min-h-[380px] overflow-y-auto">
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 z-20 bg-slate-100 shadow-sm">
                <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">PT No</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Firm Name</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Name (User / Person)</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Date</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Planned 1</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Debit (Out)</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Credit (In)</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Reason</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Group Head</th>
                  <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Photo</th>
                  <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Running Balance</th>
                  <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Remark</th>
                  <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {filteredHistoryEntries.length > 0 ? (
                  historyPager.pageItems.map((entry, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                      <td className="py-3.5 px-4 font-semibold text-emerald-700 whitespace-nowrap align-middle">
                        {entry.ptNo || '-'}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap align-middle">
                        {entry.firmName || '-'}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap align-middle">
                        <p className="font-semibold text-slate-900 text-xs">{entry.name || '-'}</p>
                        <p className="text-[10px] text-slate-400 mt-0.5">{entry.personName || ''}</p>
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-700 whitespace-nowrap align-middle">
                        {formatMDY(entry.date)}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-700 whitespace-nowrap align-middle">
                        {formatPlannedDate(entry.planned1)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold text-rose-500 whitespace-nowrap align-middle tabular-nums">
                        {entry.debitAmount > 0 ? formatCurrency(entry.debitAmount) : '-'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-bold text-emerald-500 whitespace-nowrap align-middle tabular-nums">
                        {entry.creditAmount > 0 ? formatCurrency(entry.creditAmount) : '-'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 max-w-xs truncate align-middle">
                        {entry.reason || '-'}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-700 whitespace-nowrap align-middle">
                        {entry.groupHead || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-center align-middle">
                        {(() => {
                          if (!entry.photoUrl) return <span className="text-slate-400">-</span>;
                          const firstUrl = toViewUrl(entry.photoUrl.split(',')[0].trim());
                          if (!firstUrl) return <span className="text-slate-400">-</span>;

                          const isPdf = firstUrl.toLowerCase().includes('.pdf') || firstUrl.includes('application/pdf');
                          const isDriveLink = firstUrl.startsWith('http://') || firstUrl.startsWith('https://');

                          if (isPdf) {
                            return (
                              <a
                                href={firstUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center space-x-1 px-2.5 py-1 bg-rose-50 border border-rose-200 text-rose-600 rounded-lg text-xs font-bold hover:bg-rose-100 transition-colors shadow-sm"
                                title="Open PDF Document"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>PDF</span>
                              </a>
                            );
                          }

                          if (isDriveLink) {
                            return (
                              <a
                                href={firstUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center space-x-1 px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-lg text-xs font-bold hover:bg-emerald-100 transition-colors shadow-sm"
                                title="View Attachment"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>View</span>
                              </a>
                            );
                          }

                          return (
                            <a href={firstUrl} target="_blank" rel="noopener noreferrer" className="inline-block">
                              <img
                                src={firstUrl}
                                alt="Receipt"
                                className="w-8 h-8 rounded-lg object-cover border border-slate-200 shadow-sm hover:scale-110 transition-transform"
                              />
                            </a>
                          );
                        })()}
                      </td>
                      <td className="py-3.5 px-4 text-right font-medium text-slate-700 whitespace-nowrap align-middle tabular-nums">
                        {formatCurrency(entry.runningBalance)}
                      </td>
                      <td title={entry.remarks || undefined} className="py-3.5 px-4 text-slate-500 max-w-xs truncate align-middle">
                        {entry.remarks || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-center align-middle">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold ${entry.status === 'Approved' ? 'bg-emerald-100 text-emerald-700 border border-emerald-200' : 'bg-rose-100 text-rose-700 border border-rose-200'
                          }`}>
                          {entry.status}
                        </span>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={13} className="py-12 text-center text-slate-500 text-xs align-middle">
                      No approval history records available yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <Pagination pager={historyPager} />
        </div>
      )}

      {bulkHods && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-md">
          <div role="dialog" aria-modal="true" aria-labelledby="bulk-approval-title" className="bg-white border border-slate-200 w-full max-w-6xl max-h-[90vh] flex flex-col gap-4 rounded-2xl p-4 sm:p-6">
            <h3 id="bulk-approval-title" className="text-base font-bold text-slate-900">
              Bulk Approval ({bulkEntries.length} PETE)
            </h3>
            <div className="min-h-0 w-full overflow-y-auto rounded-xl border border-slate-200">
              <table className="w-full table-fixed border-separate border-spacing-0 text-left text-[10px] sm:text-[11px] [overflow-wrap:anywhere] [&_th]:px-1 [&_td]:px-1 sm:[&_th]:px-2 sm:[&_td]:px-2">
                <colgroup>
                  <col className="w-[5%]" />
                  <col className="w-[8%]" />
                  <col className="w-[9%]" />
                  <col className="w-[11%]" />
                  <col className="w-[10%]" />
                  <col className="w-[11%]" />
                  <col className="w-[11%]" />
                  <col className="w-[13%]" />
                  <col className="w-[10%]" />
                  <col className="w-[12%]" />
                </colgroup>
                <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                  <tr>
                    <th scope="col" className="px-3 py-3 text-center">S. No.</th>
                    <th scope="col" className="px-3 py-3">PT No</th>
                    <th scope="col" className="px-3 py-3">Date</th>
                    <th scope="col" className="px-3 py-3">Person Name</th>
                    <th scope="col" className="px-2 py-3">Firm Name</th>
                    <th scope="col" className="py-3 text-right sm:whitespace-nowrap">Debit Amount</th>
                    <th scope="col" className="py-3 text-right sm:whitespace-nowrap">Credit Amount</th>
                    <th scope="col" className="px-3 py-3">Reason</th>
                    <th scope="col" className="px-3 py-3">Group Head</th>
                    <th scope="col" className="px-3 py-3 text-right">Approved Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {bulkEntries.map((entry, index) => (
                    <tr key={entry.id} className="text-slate-700 [&>td]:align-middle [&>td]:border-b [&>td]:border-slate-100">
                      <td className="px-3 py-2.5 text-center tabular-nums">{index + 1}</td>
                      <td className="px-3 py-2.5 font-semibold text-emerald-700">{entry.ptNo || '-'}</td>
                      <td className="px-3 py-2.5">{formatMDY(entry.date)}</td>
                      <td className="px-3 py-2.5">{entry.personName || '-'}</td>
                      <td className="px-2 py-2.5">{entry.firmName || '-'}</td>
                      <td className="py-2.5 text-center tabular-nums sm:whitespace-nowrap">{entry.debitAmount ? formatCurrency(entry.debitAmount) : '-'}</td>
                      <td className="py-2.5 text-center tabular-nums sm:whitespace-nowrap">{entry.creditAmount ? formatCurrency(entry.creditAmount) : '-'}</td>
                      <td className="px-3 py-2.5">{entry.reason || '-'}</td>
                      <td className="px-3 py-2.5">{entry.groupHead || '-'}</td>
                      <td className="px-3 py-2.5 text-right">
                        <input
                          type="number"
                          min="0.01"
                          max={requestedAmount(entry)}
                          step="0.01"
                          value={getBulkAmount(entry)}
                          aria-label={`Approved amount for PT ${entry.ptNo || index + 1}`}
                          aria-invalid={!validBulkAmount(entry)}
                          aria-describedby="bulk-amount-help"
                          disabled={bulkSaving}
                          onChange={event => {
                            const amount = event.target.value;
                            setBulkAmounts(previous => new Map(previous).set(entry.id, amount));
                          }}
                          className={`w-full min-w-0 [appearance:textfield] rounded-lg border px-2 py-1.5 text-left tabular-nums outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none ${validBulkAmount(entry) ? 'border-slate-300 focus:border-emerald-500' : 'border-red-600 focus:border-red-600 focus:ring-1 focus:ring-red-600'}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 z-10 bg-slate-100 font-bold text-slate-900">
                  <tr>
                    <th scope="row" colSpan={5} className="border-t border-slate-200 px-3 py-3">Total PETE ({bulkEntries.length})</th>
                    <td className="border-t border-slate-200 py-3 text-right tabular-nums sm:whitespace-nowrap">{formatCurrency(bulkTotals.debit)}</td>
                    <td className="border-t border-slate-200 py-3 text-right tabular-nums sm:whitespace-nowrap">{formatCurrency(bulkTotals.credit)}</td>
                    <td colSpan={2} className="border-t border-slate-200" />
                    <td className="border-t border-slate-200 px-3 py-3 text-right tabular-nums">{formatCurrency(bulkTotals.approved)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p id="bulk-amount-help" className="text-xs text-slate-600">
              Enter an amount from ₹0.01 up to the requested amount. A partial approval closes the remaining amount.
            </p>
            <div className="grid max-h-[20vh] shrink-0 gap-3 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
              {[...bulkGroups].map(([firm, options]) => (
                <label key={firm} className="block text-xs font-bold text-slate-700">
                  HOD Name · {firm || 'No firm'}
                  <select
                    value={getBulkHod(firm, options)?.username || ''}
                    onChange={event => {
                      const username = event.target.value;
                      setBulkHods(previous => new Map(previous).set(firm, username));
                    }}
                    disabled={bulkSaving || options.length <= 1}
                    className="mt-1 block w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 text-sm"
                  >
                    {options.length !== 1 && <option value="">{options.length ? 'Select HOD Name' : 'No HOD assigned'}</option>}
                    {options.map(hod => <option key={hod.username} value={hod.username}>{hod.name || hod.username}</option>)}
                  </select>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={bulkSaving} onClick={() => setBulkHods(null)} className="px-4 py-2 text-xs font-bold">
                Cancel
              </button>
              <button
                type="button"
                disabled={!canApproveBulk || bulkSaving}
                onClick={handleBulkApprove}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold disabled:cursor-not-allowed ${bulkAmountMissing || bulkAmountExceedsLimit ? 'bg-red-100 text-red-800' : 'bg-emerald-600 text-white disabled:bg-slate-200 disabled:text-slate-600'}`}
              >
                {(bulkAmountMissing || bulkAmountExceedsLimit) && <Ban aria-hidden="true" className="w-4 h-4" />}
                {bulkSaving ? 'Approving…' : bulkAmountMissing ? 'Debit & Credit Missing' : bulkAmountExceedsLimit ? 'Amount Exceeds Limit' : `Approve ${bulkEntries.length} PETE`}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* REVIEW & APPROVAL MODAL */}
      {selectedEntry && createPortal(
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 sm:p-6 bg-slate-900/60 backdrop-blur-md overflow-y-auto">
          <div className="bg-white border border-slate-200 w-full max-w-lg md:max-w-2xl rounded-2xl p-6 md:p-8 shadow-2xl space-y-5 relative my-auto max-h-[85vh] overflow-y-auto">

            {/* MODAL HEADER */}
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-amber-500" />
                <span>Review Entry Details</span>
              </h3>
              <button onClick={() => setSelectedEntry(null)} disabled={actionLoading === selectedEntry.id} className="text-slate-400 hover:text-slate-900">✕</button>
            </div>

            {/* ENTRY DETAILS GRID */}
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div><span className="text-slate-500 font-medium">PT No:</span> <p className="font-bold text-emerald-700 mt-0.5">{selectedEntry.ptNo || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Firm Name:</span> <p className="font-bold text-slate-900 mt-0.5">{selectedEntry.firmName || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Date:</span> <p className="font-bold text-slate-900 mt-0.5">{formatMDY(selectedEntry.date)}</p></div>
              <div><span className="text-slate-500 font-medium">Planned 1:</span> <p className="font-bold text-slate-900 mt-0.5">{formatPlannedDate(selectedEntry.planned1)}</p></div>
              <div><span className="text-slate-500 font-medium">Debit Amount (Out):</span> <p className="font-extrabold text-rose-500 mt-0.5">{selectedEntry.debitAmount > 0 ? formatCurrency(selectedEntry.debitAmount) : '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Credit Amount (In):</span> <p className="font-extrabold text-emerald-600 mt-0.5">{selectedEntry.creditAmount > 0 ? formatCurrency(selectedEntry.creditAmount) : '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Group Head:</span> <p className="font-semibold text-slate-900 mt-0.5">{selectedEntry.groupHead || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Running Balance:</span> <p className="font-bold text-slate-900 mt-0.5">{formatCurrency(selectedEntry.runningBalance)}</p></div>
              <div className="col-span-2"><span className="text-slate-500 font-medium">Reason / Description:</span> <p className="font-semibold text-slate-800 mt-0.5">{selectedEntry.reason || '-'}</p></div>
            </div>

            {/* PHOTO PREVIEW IF AVAILABLE */}
            {selectedEntry.photoUrl && (
              <div>
                {(() => {
                  const firstUrl = toViewUrl(selectedEntry.photoUrl.split(',')[0].trim());
                  const isPdf = firstUrl.toLowerCase().includes('.pdf') || firstUrl.includes('application/pdf');
                  const isDriveLink = firstUrl.startsWith('http://') || firstUrl.startsWith('https://');

                  if (isPdf) {
                    return (
                      <a
                        href={firstUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center space-x-2 px-4 py-2 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-100 transition-colors shadow-sm"
                      >
                        <FileText className="w-4 h-4" />
                        <span>View Attachment</span>
                      </a>
                    );
                  }

                  if (isDriveLink) {
                    return (
                      <a
                        href={firstUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center space-x-2 px-4 py-2 bg-emerald-50 border border-emerald-200 text-emerald-600 rounded-xl text-xs font-bold hover:bg-emerald-100 transition-colors shadow-sm"
                      >
                        <ExternalLink className="w-4 h-4" />
                        <span>View Attachment</span>
                      </a>
                    );
                  }

                  return (
                    <a href={firstUrl} target="_blank" rel="noopener noreferrer">
                      <img src={firstUrl} alt="Receipt" className="w-16 h-16 rounded-xl object-cover border border-slate-200 shadow-sm" />
                    </a>
                  );
                })()}
              </div>
            )}

            <div>
              <label htmlFor="hod-name" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                HOD Name *
              </label>
              <select
                id="hod-name"
                required
                value={selectedHod}
                onChange={event => { setSelectedHod(event.target.value); setHodError(''); }}
                disabled={actionLoading === selectedEntry.id || availableHods.length === 1}
                aria-invalid={Boolean(hodError)}
                aria-describedby={hodError ? 'hod-name-error' : 'hod-name-help'}
                className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 rounded-xl px-4 py-2.5 text-sm text-slate-900 outline-none"
              >
                {availableHods.length !== 1 && <option value="">Select HOD Name</option>}
                {availableHods.map(hod => <option key={hod.username} value={hod.username}>{hod.name || hod.username}</option>)}
              </select>
              <p id="hod-name-help" className="mt-1.5 text-xs text-slate-500">
                {availableHods.length === 1 ? ' ' : availableHods.length > 1 ? '  ' : 'No HOD is assigned to this firm in the Login sheet.'}
              </p>
              {hodError && <p id="hod-name-error" role="alert" className="mt-1.5 text-xs text-rose-600">{hodError}</p>}
            </div>

            <div>
              <label htmlFor="hod-approved-amount" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Approved Amount (INR) *
              </label>
              <input
                id="hod-approved-amount"
                type="number"
                min="0.01"
                max={selectedEntry.debitAmount > 0 ? selectedEntry.debitAmount : selectedEntry.creditAmount}
                step="0.01"
                value={approvedAmount}
                onChange={event => { setApprovedAmount(event.target.value); setApprovalError(''); }}
                disabled={actionLoading === selectedEntry.id}
                aria-invalid={Boolean(approvalError)}
                aria-describedby={approvalError ? 'hod-amount-error' : 'hod-amount-help'}
                className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-900 outline-none"
              />
              <p id="hod-amount-help" className="mt-1.5 text-xs text-slate-500">  </p>
              {approvalError && <p id="hod-amount-error" role="alert" className="mt-1.5 text-xs text-rose-600">{approvalError}</p>}
            </div>

            {/* REMARK INPUT */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                HOD Remark / Note (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Approved for payment..."
                value={hodRemark}
                onChange={(e) => setHodRemark(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 rounded-xl px-4 py-2.5 text-xs text-slate-900 placeholder-slate-400 outline-none transition-all"
              />
            </div>

            {/* MODAL ACTIONS */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-end space-x-3">
              <button
                onClick={() => {
                  handleReject(selectedEntry, hodRemark);
                }}
                disabled={actionLoading === selectedEntry.id}
                className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl text-xs font-bold transition-colors flex items-center space-x-1"
              >
                <X className="w-4 h-4" />
                <span>{actionLoading === selectedEntry.id ? 'Saving...' : 'Reject'}</span>
              </button>

              <button
                onClick={() => {
                  handleApprove(selectedEntry, hodRemark);
                }}
                disabled={actionLoading === selectedEntry.id}
                className="px-5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow-sm transition-all disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>{actionLoading === selectedEntry.id ? 'Saving...' : 'Approve'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
