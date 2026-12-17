import { html, useState, useEffect } from '../utils/htm.js';
import { Icon } from './ui/Icon.js';
import { Badge } from './ui/Badge.js';
import { Button } from './ui/Button.js';
import apiClient from '../api/client.js';

const STATUS_BADGE = {
    delivered:     { variant: 'success', label: 'Delivered' },
    submitted:     { variant: 'info',    label: 'Submitted' },
    pending:       { variant: 'warning', label: 'Pending' },
    processing:    { variant: 'warning', label: 'Processing' },
    failed:        { variant: 'danger',  label: 'Failed' },
    not_delivered: { variant: 'danger',  label: 'Not Delivered' },
};

const FAILED_STATUSES = ['failed', 'not_delivered'];
const PAGE_SIZE = 50;

export const RecipientsDrawer = ({ campaign, onClose }) => {
    const [recipients, setRecipients] = useState([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(0);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState(new Set());
    const [retryingIds, setRetryingIds] = useState(new Set());
    const [retryingAll, setRetryingAll] = useState(false);
    const [retryingSelected, setRetryingSelected] = useState(false);
    const [successIds, setSuccessIds] = useState(new Set());
    const [statusFilter, setStatusFilter] = useState('all');
    const [stats, setStats] = useState({ total: 0, pending: 0, submitted: 0, delivered: 0, failed: 0 });
    const [exporting, setExporting] = useState(null);
    const [timeZone, setTimeZone] = useState(() => localStorage.getItem('coforme_timezone') || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');

    const isOpen = !!campaign;

    useEffect(() => {
        if (!campaign) return;
        setPage(0);
        setSearch('');
        setSelected(new Set());
        setStatusFilter('all');
    }, [campaign?.id]);

    useEffect(() => {
        if (!campaign) return;
        fetchRecipients();
    }, [campaign?.id, page, statusFilter]);

    useEffect(() => {
        if (!campaign) return;
        const handleRealtimeUpdate = () => {
            fetchRecipients(true);
            fetchStats();
        };
        window.addEventListener('nexra:update', handleRealtimeUpdate);
        return () => window.removeEventListener('nexra:update', handleRealtimeUpdate);
    }, [campaign?.id, page, statusFilter]);

    useEffect(() => {
        if (!campaign) return;
        fetchStats();
        const interval = window.setInterval(() => {
            fetchRecipients(true);
            fetchStats();
        }, 15000);
        return () => window.clearInterval(interval);
    }, [campaign?.id, statusFilter]);

    const fetchStats = async () => {
        try {
            const res = await apiClient.get(`/campaigns/${campaign.id}/stats`);
            setStats(res.data || {});
        } catch (e) {
            console.error('Failed to fetch recipient stats', e);
        }
    };

    const fetchRecipients = async (silent = false) => {
        if (!silent) setLoading(true);
        try {
            const params = { skip: page * PAGE_SIZE, limit: PAGE_SIZE };
            if (statusFilter === 'pending') params.status = 'pending,processing';
            if (statusFilter === 'submitted') params.status = 'submitted';
            if (statusFilter === 'delivered') params.status = 'delivered';
            if (statusFilter === 'failed') params.status = 'failed,not_delivered';
            const res = await apiClient.get(`/campaigns/${campaign.id}/recipients`, { params });
            setRecipients(res.data.items || []);
            setTotal(res.data.total || 0);
            setSelected(new Set());
        } catch (e) {
            console.error('Failed to fetch recipients', e);
        } finally {
            setLoading(false);
        }
    };

    const failedRecipients = recipients.filter(r => FAILED_STATUSES.includes(r.status));

    const filtered = search
        ? recipients.filter(r =>
            r.phone.includes(search) ||
            (r.name && r.name.toLowerCase().includes(search.toLowerCase()))
          )
        : recipients;

    const totalPages = Math.ceil(total / PAGE_SIZE);

    const toggleSelect = (id) => {
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectAllFailed = () => {
        const failedIds = filtered
            .filter(r => FAILED_STATUSES.includes(r.status))
            .map(r => r.id);
        const allSelected = failedIds.every(id => selected.has(id));
        setSelected(prev => {
            const next = new Set(prev);
            if (allSelected) failedIds.forEach(id => next.delete(id));
            else failedIds.forEach(id => next.add(id));
            return next;
        });
    };

    const flashSuccess = (ids) => {
        setSuccessIds(new Set(ids));
        setTimeout(() => setSuccessIds(new Set()), 2500);
    };

    const retrySingle = async (msg) => {
        setRetryingIds(prev => new Set([...prev, msg.id]));
        try {
            await apiClient.post(`/campaigns/${campaign.id}/messages/${msg.id}/retry`);
            flashSuccess([msg.id]);
            await fetchRecipients(true);
        } catch (e) {
            console.error('Retry failed', e);
        } finally {
            setRetryingIds(prev => { const n = new Set(prev); n.delete(msg.id); return n; });
        }
    };

    const retrySelected = async () => {
        if (selected.size === 0) return;
        setRetryingSelected(true);
        try {
            await apiClient.post(`/campaigns/${campaign.id}/messages/retry-selected`, {
                message_ids: [...selected]
            });
            flashSuccess([...selected]);
            await fetchRecipients(true);
        } catch (e) {
            console.error('Batch retry failed', e);
        } finally {
            setRetryingSelected(false);
        }
    };

    const retryAllFailed = async () => {
        setRetryingAll(true);
        try {
            await apiClient.post(`/campaigns/${campaign.id}/retry`);
            flashSuccess(failedRecipients.map(r => r.id));
            await fetchRecipients(true);
        } catch (e) {
            console.error('Retry all failed', e);
        } finally {
            setRetryingAll(false);
        }
    };

    const getInitial = (r) => {
        if (r.name) return r.name.charAt(0).toUpperCase();
        return r.phone.slice(-2);
    };

    const getAvatarColor = (str) => {
        const colors = [
            'bg-violet-100 text-violet-600 dark:bg-violet-900/30 dark:text-violet-400',
            'bg-sky-100 text-sky-600 dark:bg-sky-900/30 dark:text-sky-400',
            'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/30 dark:text-emerald-400',
            'bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400',
            'bg-rose-100 text-rose-600 dark:bg-rose-900/30 dark:text-rose-400',
            'bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400',
        ];
        let hash = 0;
        for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash);
        return colors[Math.abs(hash) % colors.length];
    };

    const statusInfo = (status) => STATUS_BADGE[status] || { variant: 'default', label: status || 'Unknown' };

    const exportFilter = statusFilter === 'pending'
        ? 'pending,processing'
        : statusFilter === 'failed'
            ? 'failed,not_delivered'
            : statusFilter === 'all' ? '' : statusFilter;

    const downloadExport = async (format) => {
        setExporting(format);
        try {
            const response = await apiClient.get(`/campaigns/${campaign.id}/recipients/export`, {
                params: { export_format: format, status_filter: exportFilter },
                responseType: 'blob',
            });
            const url = window.URL.createObjectURL(response.data);
            const link = document.createElement('a');
            link.href = url;
            const extension = format === 'xlsx' ? 'xlsx' : format;
            link.download = `${campaign.name || 'campaign'}-${statusFilter}.${extension}`.replace(/[^a-z0-9._-]/gi, '-');
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (e) {
            console.error(`Failed to export ${format} recipient report`, e);
        } finally {
            setExporting(null);
        }
    };

    const formatTimestamp = (value) => {
        if (!value) return '';
        try {
            return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
        } catch (_) {
            return new Date(value).toLocaleString();
        }
    };

    const updateTimeZone = (value) => {
        setTimeZone(value);
        localStorage.setItem('coforme_timezone', value);
    };

    const failedInView = filtered.filter(r => FAILED_STATUSES.includes(r.status));
    const allFailedSelected = failedInView.length > 0 && failedInView.every(r => selected.has(r.id));
    const someFailedSelected = failedInView.some(r => selected.has(r.id));

    return html`
        <div>
            <!-- Backdrop -->
            <div
                onClick=${onClose}
                className=${`fixed inset-0 z-40 bg-midnight-950/30 backdrop-blur-sm transition-opacity duration-300 ${isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
            ></div>

            <!-- Centered recipient panel -->
            <div
                className=${`fixed inset-0 m-auto w-[calc(100%-1.5rem)] max-w-6xl h-[min(90vh,900px)] z-50 flex flex-col bg-white dark:bg-midnight-950 rounded-3xl shadow-2xl border border-gray-100 dark:border-midnight-800 overflow-hidden transition-all duration-300 ease-out ${isOpen ? 'opacity-100 scale-100' : 'opacity-0 scale-95 pointer-events-none'}`}
            >
                <!-- Header -->
                <div className="flex items-start justify-between p-5 border-b border-gray-100 dark:border-midnight-800">
                    <div>
                        <h2 className="text-base font-black text-gray-900 dark:text-white">Recipients</h2>
                        ${campaign && html`
                            <p className="text-xs text-gray-500 dark:text-midnight-400 mt-0.5 font-medium truncate max-w-[260px]">${campaign.name}</p>
                        `}
                        <p className="text-[11px] text-primary-600 dark:text-primary-400 font-bold mt-1">${total} recipients in this group</p>
                    </div>
                    <button
                        onClick=${onClose}
                        className="p-2 rounded-xl text-gray-400 hover:bg-gray-100 dark:hover:bg-midnight-800 hover:text-gray-600 transition-all"
                    >
                        <${Icon} name="x" size=${18} />
                    </button>
                </div>

                <!-- Status groups, retry actions, and search -->
                <div className="p-4 space-y-3 border-b border-gray-50 dark:border-midnight-800/50 flex-shrink-0">
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        ${[
                            { key: 'all', label: 'All', value: stats.total ?? total, tone: 'text-gray-700 dark:text-gray-200' },
                            { key: 'pending', label: 'Pending', value: stats.pending ?? 0, tone: 'text-amber-600 dark:text-amber-400' },
                            { key: 'submitted', label: 'Submitted / Delivering', value: stats.submitted ?? 0, tone: 'text-blue-600 dark:text-blue-400' },
                            { key: 'delivered', label: 'Delivered', value: stats.delivered ?? 0, tone: 'text-emerald-600 dark:text-emerald-400' },
                            { key: 'failed', label: 'Failed', value: stats.failed ?? 0, tone: 'text-rose-600 dark:text-rose-400' },
                        ].map(group => html`
                            <button key=${group.key} type="button" onClick=${() => { setStatusFilter(group.key); setPage(0); setSelected(new Set()); }} className=${`rounded-xl border px-3 py-2 text-left transition-all ${statusFilter === group.key ? 'border-primary-500 bg-primary-50 dark:border-primary-500 dark:bg-primary-900/20' : 'border-gray-100 bg-gray-50 hover:border-gray-200 dark:border-midnight-800 dark:bg-midnight-900/60'}`}>
                                <span className="block truncate text-[10px] font-black uppercase tracking-wide text-gray-400 dark:text-midnight-500">${group.label}</span>
                                <span className=${`mt-0.5 block text-lg font-black ${group.tone}`}>${Number(group.value || 0).toLocaleString()}</span>
                            </button>
                        `)}
                    </div>
                    ${failedRecipients.length > 0 && html`
                        <div className="flex items-center gap-2">
                            <!-- Select All Failed checkbox -->
                            <label className="flex items-center gap-2 cursor-pointer flex-1 min-w-0">
                                <input
                                    type="checkbox"
                                    checked=${allFailedSelected}
                                    ref=${el => { if (el) el.indeterminate = !allFailedSelected && someFailedSelected; }}
                                    onChange=${toggleSelectAllFailed}
                                    className="w-4 h-4 rounded border-gray-300 text-rose-500 cursor-pointer accent-rose-500"
                                />
                                <span className="text-xs font-semibold text-gray-600 dark:text-midnight-300 truncate">
                                    ${failedInView.length} failed on this page
                                </span>
                            </label>

                            <!-- Retry Selected -->
                            ${selected.size > 0 && html`
                                <${Button}
                                    size="sm"
                                    onClick=${retrySelected}
                                    disabled=${retryingSelected}
                                    className="flex items-center gap-1.5 text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-white border-none rounded-xl px-3 py-1.5 flex-shrink-0 shadow-sm"
                                >
                                    ${retryingSelected
                                        ? html`<div className="animate-spin rounded-full h-3 w-3 border-2 border-white/30 border-t-white"></div>`
                                        : html`<${Icon} name="refresh-cw" size=${12} />`
                                    }
                                    Retry ${selected.size}
                                </${Button}>
                            `}

                            <!-- Retry All Failed -->
                            <${Button}
                                size="sm"
                                onClick=${retryAllFailed}
                                disabled=${retryingAll}
                                className="flex items-center gap-1.5 text-[11px] font-bold bg-rose-500 hover:bg-rose-600 text-white border-none rounded-xl px-3 py-1.5 flex-shrink-0 shadow-sm"
                            >
                                ${retryingAll
                                    ? html`<div className="animate-spin rounded-full h-3 w-3 border-2 border-white/30 border-t-white"></div>`
                                    : html`<${Icon} name="refresh-cw" size=${12} />`
                                }
                                Retry All
                            </${Button}>
                        </div>
                    `}

                    <!-- Search -->
                    <div className="relative">
                        <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
                            <${Icon} name="search" size=${15} className="text-gray-400" />
                        </div>
                        <input
                            type="text"
                            placeholder="Filter by name or number…"
                            value=${search}
                            onInput=${e => setSearch(e.target.value)}
                            className="w-full pl-9 pr-4 py-2 text-sm bg-gray-50 dark:bg-midnight-900 border border-gray-100 dark:border-midnight-800 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500/20 focus:border-primary-500 transition-all"
                        />
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <span className="mr-auto text-[10px] font-bold uppercase tracking-wide text-gray-400">Download this group</span>
                        <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                            Time zone
                            <select value=${timeZone} onChange=${e => updateTimeZone(e.target.value)} className="max-w-[150px] rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-[10px] font-semibold normal-case text-gray-600 outline-none dark:border-midnight-700 dark:bg-midnight-900 dark:text-gray-300">
                                <option value=${Intl.DateTimeFormat().resolvedOptions().timeZone}>Device default</option>
                                <option value="UTC">UTC</option>
                                <option value="Africa/Accra">Accra</option>
                                <option value="Africa/Lagos">Lagos</option>
                                <option value="Europe/London">London</option>
                                <option value="America/New_York">New York</option>
                                <option value="Asia/Dubai">Dubai</option>
                            </select>
                        </label>
                        <${Button} size="sm" variant="secondary" onClick=${() => downloadExport('csv')} disabled=${!!exporting} className="rounded-xl text-[11px] font-bold">
                            ${exporting === 'csv' ? 'Preparing...' : html`<${Icon} name="download" size=${13} /> CSV`}
                        </${Button}>
                        <${Button} size="sm" variant="secondary" onClick=${() => downloadExport('pdf')} disabled=${!!exporting} className="rounded-xl text-[11px] font-bold">
                            ${exporting === 'pdf' ? 'Preparing...' : html`<${Icon} name="file-text" size=${13} /> PDF`}
                        </${Button}>
                        <${Button} size="sm" variant="secondary" onClick=${() => downloadExport('xlsx')} disabled=${!!exporting} className="rounded-xl text-[11px] font-bold">
                            ${exporting === 'xlsx' ? 'Preparing...' : html`<${Icon} name="download" size=${13} /> Excel`}
                        </${Button}>
                    </div>
                </div>

                <!-- Recipient List -->
                <div className="flex-1 overflow-y-auto custom-scrollbar">
                    ${loading ? html`
                        <div className="flex flex-col gap-3 p-4">
                            ${[...Array(8)].map((_, i) => html`
                                <div key=${i} className="animate-pulse flex items-center gap-3 p-3">
                                    <div className="w-4 h-4 rounded bg-gray-100 dark:bg-midnight-800 flex-shrink-0"></div>
                                    <div className="w-9 h-9 rounded-full bg-gray-100 dark:bg-midnight-800 flex-shrink-0"></div>
                                    <div className="flex-1 space-y-2">
                                        <div className="h-3 bg-gray-100 dark:bg-midnight-800 rounded w-3/4"></div>
                                        <div className="h-2.5 bg-gray-100 dark:bg-midnight-800 rounded w-1/2"></div>
                                    </div>
                                    <div className="h-5 w-16 bg-gray-100 dark:bg-midnight-800 rounded-full"></div>
                                </div>
                            `)}
                        </div>
                    ` : filtered.length === 0 ? html`
                        <div className="flex flex-col items-center justify-center h-48 text-center px-8">
                            <${Icon} name="users" size=${32} className="text-gray-200 dark:text-midnight-700 mb-3" />
                            <p className="text-sm font-bold text-gray-900 dark:text-white">No recipients found</p>
                            <p className="text-xs text-gray-400 mt-1">Try adjusting your search filter.</p>
                        </div>
                    ` : html`
                        <ul className="divide-y divide-gray-50 dark:divide-midnight-800/50">
                            ${filtered.map((r, idx) => {
                                const si = statusInfo(r.status);
                                const avatarCls = getAvatarColor(r.phone);
                                const isFailed = FAILED_STATUSES.includes(r.status);
                                const isChecked = selected.has(r.id);
                                const isRetrying = retryingIds.has(r.id);
                                const isSuccess = successIds.has(r.id);

                                return html`
                                    <li
                                        key=${idx}
                                        className=${`flex items-center gap-3 px-4 py-3 transition-colors ${isSuccess ? 'bg-emerald-50 dark:bg-emerald-900/10' : isChecked ? 'bg-rose-50/40 dark:bg-rose-900/10' : 'hover:bg-gray-50/50 dark:hover:bg-midnight-900/30'}`}
                                    >
                                        <!-- Checkbox (only for failed) -->
                                        <div className="w-4 flex-shrink-0">
                                            ${isFailed && html`
                                                <input
                                                    type="checkbox"
                                                    checked=${isChecked}
                                                    onChange=${() => toggleSelect(r.id)}
                                                    className="w-4 h-4 rounded border-gray-300 cursor-pointer accent-rose-500"
                                                />
                                            `}
                                        </div>

                                        <!-- Avatar -->
                                        <div className=${`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 font-bold text-xs ${isSuccess ? 'bg-emerald-100 text-emerald-600' : avatarCls}`}>
                                            ${isSuccess
                                                ? html`<${Icon} name="check" size=${14} />`
                                                : getInitial(r)
                                            }
                                        </div>

                                        <!-- Name / Phone -->
                                        <div className="flex-1 min-w-0">
                                            ${r.name
                                                ? html`<p className="text-sm font-semibold text-gray-900 dark:text-white truncate">${r.name}</p>`
                                                : html`<p className="text-sm font-semibold text-gray-400 dark:text-midnight-500 truncate">Unknown Contact</p>`
                                            }
                                            <p className="text-xs text-gray-400 dark:text-midnight-500 font-mono mt-0.5">${r.phone}</p>
                                            ${r.delivered_at && html`<p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-0.5">Delivered ${formatTimestamp(r.delivered_at)}</p>`}
                                            ${!r.delivered_at && r.sent_at && html`<p className="text-[10px] text-gray-400 dark:text-midnight-500 mt-0.5">Sent ${formatTimestamp(r.sent_at)}</p>`}
                                            ${r.error_message && html`
                                                <p className="text-[10px] text-rose-400 mt-0.5 truncate" title=${r.error_message}>${r.error_message}</p>
                                            `}
                                        </div>

                                        <!-- Status + Retry -->
                                        <div className="flex items-center gap-2 flex-shrink-0">
                                            <${Badge} variant=${si.variant} className="text-[10px]">${si.label}</${Badge}>
                                            ${isFailed && html`
                                                <button
                                                    onClick=${() => retrySingle(r)}
                                                    disabled=${isRetrying}
                                                    title="Retry this message"
                                                    className="p-1 rounded-lg text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-900/20 hover:text-rose-600 transition-all disabled:opacity-40"
                                                >
                                                    ${isRetrying
                                                        ? html`<div className="animate-spin rounded-full h-3.5 w-3.5 border-2 border-rose-300 border-t-rose-600"></div>`
                                                        : html`<${Icon} name="refresh-cw" size=${13} />`
                                                    }
                                                </button>
                                            `}
                                        </div>
                                    </li>
                                `;
                            })}
                        </ul>
                    `}
                </div>

                <!-- Pagination Footer -->
                ${totalPages > 1 && !loading && html`
                    <div className="flex items-center justify-between p-4 border-t border-gray-100 dark:border-midnight-800 bg-white dark:bg-midnight-950 flex-shrink-0">
                        <p className="text-xs text-gray-500">
                            <span className="font-bold text-gray-900 dark:text-white">${page * PAGE_SIZE + 1}–${Math.min((page + 1) * PAGE_SIZE, total)}</span> of ${total}
                        </p>
                        <div className="flex gap-2">
                            <button
                                onClick=${() => setPage(p => Math.max(0, p - 1))}
                                disabled=${page === 0}
                                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-midnight-800 disabled:opacity-30 transition-all"
                            >
                                <${Icon} name="chevron-left" size=${16} />
                            </button>
                            <button
                                onClick=${() => setPage(p => Math.min(totalPages - 1, p + 1))}
                                disabled=${page >= totalPages - 1}
                                className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-midnight-800 disabled:opacity-30 transition-all"
                            >
                                <${Icon} name="chevron-right" size=${16} />
                            </button>
                        </div>
                    </div>
                `}
            </div>
        </div>
    `;
};
