import React, { useState, useEffect, useCallback } from 'react';
import { 
  FileCheck, 
  CheckCircle, 
  AlertCircle, 
  RefreshCw, 
  Check, 
  X, 
  Clock, 
  History, 
  Eye, 
  FileText, 
  ExternalLink,
  Search,
  Filter
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { api } from '../services/api';
import { getEntryAccessParams } from '../utils/entryAccess';
import { toViewUrl } from '../utils/driveUrl';
import { formatMDY, formatPlannedDate } from '../utils/dateFormat';
import Pagination, { usePagination } from '../components/Pagination';

export default function TallyEntryPage() {
  const { user, isAdmin } = useAuth();
  const [activeTab, setActiveTab] = useState('pending'); // 'pending' | 'history'
  const [entries, setEntries] = useState([]);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(null);
  const [toast, setToast] = useState({ show: false, message: '', type: 'success' });
  const [selectedEntry, setSelectedEntry] = useState(null);
  const [tallyRemark, setTallyRemark] = useState('');
  const [search, setSearch] = useState('');
  const [groupHeadFilter, setGroupHeadFilter] = useState('All');
  const [firmNameFilter, setFirmNameFilter] = useState('All');
  const [userNameFilter, setUserNameFilter] = useState('All');

  const fetchEntries = useCallback(async (force = false) => {
    setLoading(true);
    const params = { status: 'Approved', limit: 100000, ...getEntryAccessParams(user, isAdmin) };
    const show = res => {
        // HOD Approved entries only (Must be Approved by HOD)
        const approved = res.entries.filter(e => e.status === 'Approved');
        
        // Pending Tally Verification (Actual 2 is empty and Remark 2 is not Verified)
        const pending = approved.filter(e => !e.actual2 && e.remark2 !== 'Verified');
        // Tally Verified History
        const history = approved.filter(e => Boolean(e.actual2) || e.remark2 === 'Verified');

        setEntries(pending);
        setHistoryEntries(history);
    };
    const cached = force !== true && api.getCachedEntries(params);
    if (cached) {
      show(cached);
      setLoading(false);
    }
    try {
      const res = await api.getEntries({ ...params, force: force === true });
      if (res.success && res.entries) show(res);
    } catch (err) {
      console.error('Failed to load Tally entries:', err);
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    fetchEntries();
  }, [fetchEntries]);

  const showToast = (message, type = 'success') => {
    setToast({ show: true, message, type });
    setTimeout(() => setToast({ show: false, message: '', type: 'success' }), 3000);
  };

  const handleVerifyTally = async (entry, customRemark = '') => {
    setActionLoading(entry.id);
    try {
      const remarkToUse = customRemark || tallyRemark || 'Verified';
      const res = await api.verifyTallyEntry({
        id: entry.id,
        rowIndex: entry._rowIndex,
        remark2: remarkToUse
      });

      if (res.success) {
        showToast('Tally Entry verified successfully!');
        setHistoryEntries(prev => [
          { 
            ...entry, 
            actual2: new Date().toLocaleString(), 
            remark2: remarkToUse, 
            actionTime: new Date().toLocaleTimeString() 
          }, 
          ...prev
        ]);
        setEntries(prev => prev.filter(e => e.id !== entry.id));
      } else {
        showToast(res.error || 'Failed to verify entry in Tally', 'error');
      }
    } catch (err) {
      showToast('An error occurred while verifying.', 'error');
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

  const currentList = activeTab === 'pending' ? entries : historyEntries;
  const allGroupHeads = [...new Set([...entries, ...historyEntries].map(e => e.groupHead))].filter(Boolean);
  const allFirmNames = [...new Set([...entries, ...historyEntries].map(e => e.firmName))].filter(Boolean);
  const allUserNames = [...new Set([...entries, ...historyEntries].map(e => e.name))].filter(Boolean);

  const filteredList = currentList.filter(e => {
    const s = search.toLowerCase();
    const matchesSearch = !s || (
      (e.ptNo && e.ptNo.toLowerCase().includes(s)) ||
      (e.firmName && e.firmName.toLowerCase().includes(s)) ||
      (e.reason && e.reason.toLowerCase().includes(s)) ||
      (e.groupHead && e.groupHead.toLowerCase().includes(s)) ||
      (e.personName && e.personName.toLowerCase().includes(s)) ||
      (e.name && e.name.toLowerCase().includes(s))
    );
    const matchesGroupHead = groupHeadFilter === 'All' || e.groupHead === groupHeadFilter;
    const matchesFirm = firmNameFilter === 'All' || e.firmName === firmNameFilter;
    const matchesUser = userNameFilter === 'All' || e.name === userNameFilter;
    return matchesSearch && matchesGroupHead && matchesFirm && matchesUser;
  });

  const pager = usePagination(
    filteredList,
    15,
    [activeTab, search, groupHeadFilter, firmNameFilter, userNameFilter].join('|')
  );

  return (
    <div className="space-y-6 pb-12 animate-fade-in">
      {/* HEADER */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white/80 p-5 rounded-2xl border border-slate-200 backdrop-blur-md shadow-sm">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <FileCheck className="w-6 h-6 text-teal-600" />
            Tally Entry Verification
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">Verify and confirm HOD approved cash entries into Tally</p>
        </div>

        <div className="flex items-center space-x-3 w-full sm:w-auto justify-between sm:justify-end">
          <button
            onClick={() => fetchEntries(true)}
            className="p-2.5 bg-white hover:bg-slate-50 text-slate-600 rounded-xl border border-slate-200 transition-colors shadow-sm"
            title="Refresh List"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* TOAST MESSAGE */}
      {toast.show && (
        <div className={`p-4 rounded-2xl border flex items-center justify-between shadow-md transition-all ${
          toast.type === 'success' ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'
        }`}>
          <div className="flex items-center space-x-2">
            {toast.type === 'success' ? <CheckCircle className="w-5 h-5 text-emerald-500" /> : <AlertCircle className="w-5 h-5 text-rose-500" />}
            <span className="text-xs font-semibold">{toast.message}</span>
          </div>
          <button onClick={() => setToast({ show: false, message: '', type: 'success' })} className="text-xs text-slate-400 hover:text-slate-900">✕</button>
        </div>
      )}

      {/* TABS & SEARCH BAR */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
        {/* TABS */}
        <div className="flex items-center bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('pending')}
            className={`flex-1 sm:flex-initial px-5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center space-x-2 ${
              activeTab === 'pending'
                ? 'bg-white text-teal-700 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>Pending Verification ({entries.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('history')}
            className={`flex-1 sm:flex-initial px-5 py-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center space-x-2 ${
              activeTab === 'history'
                ? 'bg-white text-teal-700 shadow-sm'
                : 'text-slate-500 hover:text-slate-900'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Verification History ({historyEntries.length})</span>
          </button>
        </div>

        {/* SEARCH & FILTER */}
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative w-full sm:w-56">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search entries..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-teal-500 rounded-xl pl-10 pr-4 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>
          {/* Firm Name Filter */}
          <div className="relative w-full sm:w-40">
            <Filter className="w-4 h-4 text-teal-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={firmNameFilter}
              onChange={(e) => setFirmNameFilter(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-teal-500 rounded-xl pl-10 pr-3 py-2 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Firms</option>
              {allFirmNames.map(f => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
          </div>
          {/* User Name Filter */}
          <div className="relative w-full sm:w-40">
            <Filter className="w-4 h-4 text-teal-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={userNameFilter}
              onChange={(e) => setUserNameFilter(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-teal-500 rounded-xl pl-10 pr-3 py-2 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Users</option>
              {allUserNames.map(u => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          </div>
          {/* Group Head Filter */}
          <div className="relative w-full sm:w-40">
            <Filter className="w-4 h-4 text-teal-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={groupHeadFilter}
              onChange={(e) => setGroupHeadFilter(e.target.value)}
              className="w-full bg-slate-50 border border-slate-200 focus:border-teal-500 rounded-xl pl-10 pr-3 py-2 text-xs text-slate-900 outline-none"
            >
              <option value="All">All Group Heads</option>
              {allGroupHeads.map(gh => (
                <option key={gh} value={gh}>{gh}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* ENTRIES TABLE */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="overflow-x-auto max-h-[calc(100vh-280px)] min-h-[380px] overflow-y-auto">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-20 bg-slate-100 shadow-sm">
              <tr className="border-b border-slate-200 text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">PT No</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Firm Name</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Name (User / Person)</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Date</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Planned 2</th>
                <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Debit (Out)</th>
                <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Credit (In)</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Reason / Description</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Group Head</th>
                <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Receipt</th>
                <th className="py-3.5 px-4 text-right bg-slate-100 whitespace-nowrap align-middle">Balance</th>
                <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">HOD Remark</th>
                {activeTab === 'history' && <th className="py-3.5 px-4 bg-slate-100 whitespace-nowrap align-middle">Tally Voucher/Remark</th>}
                <th className="py-3.5 px-4 text-center bg-slate-100 whitespace-nowrap align-middle">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {loading ? (
                <tr>
                  <td colSpan={activeTab === 'history' ? 14 : 13} className="py-12 text-center text-slate-500 align-middle">
                    <div className="inline-flex items-center space-x-2">
                      <div className="w-4 h-4 border-2 border-teal-500/30 border-t-teal-500 rounded-full animate-spin" />
                      <span>Loading entries...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredList.length > 0 ? (
                pager.pageItems.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                    <td className="py-3.5 px-4 font-bold text-emerald-700 whitespace-nowrap align-middle">
                      {entry.ptNo || '-'}
                    </td>
                    <td className="py-3.5 px-4 font-bold text-slate-900 whitespace-nowrap align-middle">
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
                      {formatPlannedDate(entry.planned2)}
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
                              title="Open Google Drive File"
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
                    <td className="py-3.5 px-4 text-slate-600 max-w-xs truncate align-middle">
                      {entry.remark1 || entry.remarks || '-'}
                    </td>
                    {activeTab === 'history' && (
                      <td className="py-3.5 px-4 text-slate-700 font-semibold max-w-xs truncate align-middle">
                        {entry.remark2 || 'Verified'}
                      </td>
                    )}
                    <td className="py-3.5 px-4 text-center whitespace-nowrap align-middle">
                      {activeTab === 'pending' ? (
                        <button
                          onClick={() => {
                            setSelectedEntry(entry);
                            setTallyRemark('');
                          }}
                          className="px-3 py-1.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-teal-100 transition-all flex items-center space-x-1 mx-auto"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Verify Tally</span>
                        </button>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-700 border border-emerald-200">
                          Verified in Tally
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={activeTab === 'history' ? 14 : 13} className="py-12 text-center text-slate-400 text-xs align-middle">
                    No entries found in {activeTab === 'pending' ? 'Pending Tally Verification' : 'Verification History'}.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination pager={pager} />
      </div>

      {/* VERIFY TALLY ENTRY MODAL */}
      {selectedEntry && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 sm:p-6 bg-slate-900/50 backdrop-blur-md overflow-y-auto animate-fade-in">
          <div className="bg-white border border-slate-200 w-full max-w-lg md:max-w-2xl rounded-2xl p-6 md:p-8 shadow-2xl space-y-4 my-auto max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center space-x-2">
                <FileCheck className="w-5 h-5 text-teal-600" />
                <h3 className="text-base font-bold text-slate-900">Verify Tally Entry</h3>
              </div>
              <button onClick={() => setSelectedEntry(null)} className="text-slate-400 hover:text-slate-900">✕</button>
            </div>

            {/* ENTRY DETAILS GRID */}
            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 p-4 rounded-xl border border-slate-200">
              <div><span className="text-slate-500 font-medium">PT No:</span> <p className="font-bold text-emerald-700 mt-0.5">{selectedEntry.ptNo || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Firm Name:</span> <p className="font-bold text-slate-900 mt-0.5">{selectedEntry.firmName || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Date:</span> <p className="font-bold text-slate-900 mt-0.5">{formatMDY(selectedEntry.date)}</p></div>
              <div><span className="text-slate-500 font-medium">Planned 2:</span> <p className="font-bold text-slate-900 mt-0.5">{formatPlannedDate(selectedEntry.planned2)}</p></div>
              <div><span className="text-slate-500 font-medium">Debit Amount (Out):</span> <p className="font-extrabold text-rose-500 mt-0.5">{selectedEntry.debitAmount > 0 ? formatCurrency(selectedEntry.debitAmount) : '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Credit Amount (In):</span> <p className="font-extrabold text-emerald-600 mt-0.5">{selectedEntry.creditAmount > 0 ? formatCurrency(selectedEntry.creditAmount) : '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Group Head:</span> <p className="font-semibold text-slate-900 mt-0.5">{selectedEntry.groupHead || '-'}</p></div>
              <div><span className="text-slate-500 font-medium">Running Balance:</span> <p className="font-bold text-slate-900 mt-0.5">{formatCurrency(selectedEntry.runningBalance)}</p></div>
              <div className="col-span-2"><span className="text-slate-500 font-medium">Reason / Description:</span> <p className="font-semibold text-slate-800 mt-0.5">{selectedEntry.reason || '-'}</p></div>
              <div className="col-span-2"><span className="text-slate-500 font-medium">HOD Remark:</span> <p className="text-emerald-700 font-semibold mt-0.5">{selectedEntry.remark1 || selectedEntry.remarks || 'Approved by HOD'}</p></div>
            </div>

            {/* PHOTO PREVIEW IF AVAILABLE */}
            {selectedEntry.photoUrl && (
              <div>
                <span className="text-xs font-semibold text-slate-600 block mb-1.5">Attached Receipt / Document:</span>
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
                        <span>Open PDF Document in New Tab</span>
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
                        <span>Open Google Drive File</span>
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

            {/* TALLY REMARK / VOUCHER NO INPUT */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                Tally Voucher No. / Remark (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Voucher #1042 / Verified in Tally..."
                value={tallyRemark}
                onChange={(e) => setTallyRemark(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 focus:border-teal-500 focus:ring-1 focus:ring-teal-500 rounded-xl px-4 py-2.5 text-xs text-slate-900 placeholder-slate-400 outline-none transition-all"
              />
            </div>

            {/* MODAL ACTIONS */}
            <div className="pt-3 border-t border-slate-100 flex items-center justify-end space-x-3">
              <button
                onClick={() => setSelectedEntry(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-bold transition-colors"
              >
                Cancel
              </button>

              <button
                onClick={() => {
                  handleVerifyTally(selectedEntry, tallyRemark || 'Verified');
                  setSelectedEntry(null);
                }}
                disabled={actionLoading === selectedEntry.id}
                className="px-5 py-2.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white rounded-xl text-xs font-bold flex items-center space-x-1.5 shadow-md shadow-teal-200 transition-all disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>Verify Tally Entry</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
