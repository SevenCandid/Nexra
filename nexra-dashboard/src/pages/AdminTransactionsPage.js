import { html, useState, useEffect, useCallback } from '../utils/htm.js';
import apiClient from '../api/client.js';
import { Modal } from '../components/ui/Modal.js';

const SOURCE_LABELS = {
    paystack: { label: 'Paystack', color: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' },
    admin: { label: 'Admin', color: 'bg-violet-100 text-violet-700 dark:bg-violet-900/40 dark:text-violet-300' },
    platform: { label: 'Platform Expense', color: 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300' },
};

const CATEGORY_LABELS = {
    paystack_topup: { label: 'Paystack Top-Up', icon: '💳' },
    topup: { label: 'Manual Top-Up', icon: '➕' },
    admin_adjustment: { label: 'Admin Adjustment', icon: '🛠' },
    manual_deduction: { label: 'Manual Deduction', icon: '➖' },
    subscription_renewal: { label: 'Plan Renewal', icon: '🔄' },
    plan_purchase: { label: 'Plan Purchase', icon: '📦' },
    platform_expense: { label: 'Platform Expense', icon: '🏦' },
};

const STATUS_STYLES = {
    success: 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300',
    failed: 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300',
    abandoned: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
};

function formatDate(dt) {
    if (!dt) return '—';
    const d = new Date(dt);
    return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function StatCard({ label, value, sub, accent }) {
    return html`
        <div className="bg-white dark:bg-midnight-900 rounded-2xl p-5 border border-gray-100 dark:border-midnight-800 flex flex-col gap-1 shadow-sm">
            <p className="text-xs font-bold uppercase tracking-widest text-gray-400 dark:text-midnight-500">${label}</p>
            <p className="text-3xl font-black ${accent || 'text-gray-900 dark:text-white'}">${value}</p>
            ${sub ? html`<p className="text-xs text-gray-400 dark:text-midnight-500">${sub}</p>` : null}
        </div>
    `;
}

const AdjustBalanceModal = ({ isOpen, onClose, onSuccess, showToast }) => {
    const [organizations, setOrganizations] = useState([]);
    const [loadingOrgs, setLoadingOrgs] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [formData, setFormData] = useState({
        organization_id: '',
        amount: '',
        description: ''
    });

    useEffect(() => {
        if (isOpen) {
            setFormData({ organization_id: '', amount: '', description: '' });
            fetchOrganizations();
        }
    }, [isOpen]);

    const fetchOrganizations = async () => {
        setLoadingOrgs(true);
        try {
            const res = await apiClient.get('/platform/organizations?limit=200');
            setOrganizations(res.data.items || []);
        } catch (err) {
            showToast && showToast('Failed to load organizations', 'error');
        } finally {
            setLoadingOrgs(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!formData.organization_id || !formData.amount || !formData.description) {
            showToast && showToast('Please fill all fields', 'error');
            return;
        }

        setSubmitting(true);
        try {
            await apiClient.post(`/billing/admin/adjust-balance?organization_id=${formData.organization_id}&amount=${formData.amount}&description=${encodeURIComponent(formData.description)}`);
            showToast && showToast('Balance adjusted successfully', 'success');
            onSuccess();
            onClose();
        } catch (err) {
            showToast && showToast(err?.response?.data?.detail || 'Failed to adjust balance', 'error');
        } finally {
            setSubmitting(false);
        }
    };

    return html`
        <${Modal} isOpen=${isOpen} onClose=${onClose} title="Adjust Balance">
            <form onSubmit=${handleSubmit} className="space-y-4">
                <div>
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1">Organization</label>
                    <select
                        required
                        value=${formData.organization_id}
                        onChange=${e => setFormData({ ...formData, organization_id: e.target.value })}
                        disabled=${loadingOrgs || submitting}
                        className="w-full px-4 py-2.5 bg-gray-50 dark:bg-midnight-900 border border-gray-200 dark:border-midnight-700 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-all dark:text-white"
                    >
                        <option value="">Select an organization...</option>
                        ${organizations.map(org => html`
                            <option key=${org.id} value=${org.id}>${org.name} (ID: ${org.id})</option>
                        `)}
                    </select>
                </div>
                <div>
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1">Amount (GHS)</label>
                    <input
                        type="number"
                        step="0.01"
                        required
                        placeholder="e.g. 50.00 or -20.00"
                        value=${formData.amount}
                        onChange=${e => setFormData({ ...formData, amount: e.target.value })}
                        disabled=${submitting}
                        className="w-full px-4 py-2.5 bg-gray-50 dark:bg-midnight-900 border border-gray-200 dark:border-midnight-700 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-all dark:text-white"
                    />
                    <p className="mt-1 text-xs text-gray-500 dark:text-midnight-400">Use negative values to deduct credit.</p>
                </div>
                <div>
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1">Description</label>
                    <textarea
                        required
                        placeholder="Reason for adjustment..."
                        value=${formData.description}
                        onChange=${e => setFormData({ ...formData, description: e.target.value })}
                        disabled=${submitting}
                        rows="3"
                        className="w-full px-4 py-2.5 bg-gray-50 dark:bg-midnight-900 border border-gray-200 dark:border-midnight-700 rounded-xl focus:ring-2 focus:ring-primary-500 focus:border-primary-500 outline-none transition-all dark:text-white resize-none"
                    ></textarea>
                </div>
                <div className="pt-4 flex justify-end gap-3 border-t border-gray-100 dark:border-midnight-800">
                    <button
                        type="button"
                        onClick=${onClose}
                        disabled=${submitting}
                        className="px-5 py-2.5 text-sm font-semibold text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-midnight-800 rounded-xl transition-colors"
                    >Cancel</button>
                    <button
                        type="submit"
                        disabled=${submitting}
                        className="px-5 py-2.5 text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white rounded-xl transition-colors flex items-center gap-2"
                    >
                        ${submitting ? 'Processing...' : 'Submit Adjustment'}
                    </button>
                </div>
            </form>
        </${Modal}>
    `;
};

const ExpenseModal = ({ isOpen, onClose, onSuccess, showToast }) => {
    const [form, setForm] = useState({ amount: '', vendor: 'Arkesel', expense_type: 'provider_credits', purchase_date: '2026-06-03', invoice_reference: '', invoice_url: '', notes: '' });
    const [saving, setSaving] = useState(false);
    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
            await apiClient.post('/billing/admin/expenses', { ...form, amount: Number(form.amount), purchase_date: `${form.purchase_date}T00:00:00` });
            showToast('Platform expense recorded', 'success');
            onSuccess();
            onClose();
        } catch (err) {
            showToast(err?.response?.data?.detail || 'Failed to record expense', 'error');
        } finally { setSaving(false); }
    };
    return html`
        <${Modal} isOpen=${isOpen} onClose=${onClose} title="Record Platform Expense">
            <form onSubmit=${submit} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Amount (GHS)<input required type="number" min="0.01" step="0.01" value=${form.amount} onChange=${e => setForm({ ...form, amount: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label>
                    <label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Purchase date<input required type="date" value=${form.purchase_date} onChange=${e => setForm({ ...form, purchase_date: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label>
                </div>
                <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Vendor<input required value=${form.vendor} onChange=${e => setForm({ ...form, vendor: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Expense type<select value=${form.expense_type} onChange=${e => setForm({ ...form, expense_type: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"><option value="provider_credits">Provider credits</option><option value="software">Software</option><option value="marketing">Marketing</option><option value="operations">Operations</option><option value="other">Other</option></select></label></div>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Invoice reference<input value=${form.invoice_reference} onChange=${e => setForm({ ...form, invoice_reference: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Invoice URL<input type="url" value=${form.invoice_url} onChange=${e => setForm({ ...form, invoice_url: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Notes<textarea value=${form.notes} onChange=${e => setForm({ ...form, notes: e.target.value })} rows="2" className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"></textarea></label>
                <div className="flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-midnight-800"><button type="button" onClick=${onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-gray-500">Cancel</button><button disabled=${saving} className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white">${saving ? 'Saving...' : 'Record expense'}</button></div>
            </form>
        </${Modal}>
    `;
};

const ProviderCreditModal = ({ isOpen, onClose, onSuccess, showToast, reconcile = false }) => {
    const [form, setForm] = useState({ credits: '', amount: '', purchase_date: new Date().toISOString().slice(0, 10), notes: '', threshold: '500', balance: '', reason: '' });
    const [saving, setSaving] = useState(false);
    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
            const payload = reconcile
                ? { balance: Number(form.balance), reason: form.reason }
                : { credits: Number(form.credits), amount: form.amount ? Number(form.amount) : null, purchase_date: `${form.purchase_date}T00:00:00`, notes: form.notes, threshold: Number(form.threshold) };
            await apiClient.post(`/admin/provider-credits/${reconcile ? 'reconcile' : 'purchase'}`, payload);
            showToast(reconcile ? 'Provider estimate reconciled' : 'Provider credits added', 'success');
            onSuccess(); onClose();
        } catch (err) { showToast(err?.response?.data?.detail || 'Could not save provider credits', 'error'); }
        finally { setSaving(false); }
    };
    return html`
        <${Modal} isOpen=${isOpen} onClose=${onClose} title=${reconcile ? 'Reconcile Provider Credits' : 'Add Arkesel Credits'}>
            <form onSubmit=${submit} className="space-y-4">
                ${reconcile ? html`
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Current provider balance<input required type="number" min="0" value=${form.balance} onChange=${e => setForm({ ...form, balance: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label>
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Reason<textarea required value=${form.reason} onChange=${e => setForm({ ...form, reason: e.target.value })} rows="3" className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"></textarea></label>
                ` : html`
                    <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">SMS credits<input required type="number" min="1" value=${form.credits} onChange=${e => setForm({ ...form, credits: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Amount (GHS)<input type="number" min="0" step="0.01" value=${form.amount} onChange=${e => setForm({ ...form, amount: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label></div>
                    <div className="grid grid-cols-2 gap-3"><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Purchase date<input required type="date" value=${form.purchase_date} onChange=${e => setForm({ ...form, purchase_date: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label><label className="text-sm font-semibold text-gray-700 dark:text-gray-300">Low-credit alert at<input required type="number" min="0" value=${form.threshold} onChange=${e => setForm({ ...form, threshold: e.target.value })} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label></div>
                    <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Notes<textarea value=${form.notes} onChange=${e => setForm({ ...form, notes: e.target.value })} rows="2" className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"></textarea></label>
                `}
                <div className="flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-midnight-800"><button type="button" onClick=${onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-gray-500">Cancel</button><button disabled=${saving} className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white">${saving ? 'Saving...' : 'Save'}</button></div>
            </form>
        </${Modal}>
    `;
};

const AccountingClassModal = ({ isOpen, onClose, showToast }) => {
    const [organizations, setOrganizations] = useState([]);
    const [organizationId, setOrganizationId] = useState('');
    const [accountingClass, setAccountingClass] = useState('internal');
    const [saving, setSaving] = useState(false);
    useEffect(() => {
        if (isOpen) apiClient.get('/platform/organizations?limit=200').then(res => setOrganizations(res.data.items || [])).catch(() => showToast('Failed to load organizations', 'error'));
    }, [isOpen]);
    const submit = async (event) => {
        event.preventDefault();
        setSaving(true);
        try {
            await apiClient.put(`/billing/admin/organizations/${organizationId}/accounting-class`, { accounting_class: accountingClass });
            showToast('Accounting classification updated', 'success');
            onClose();
        } catch (err) { showToast(err?.response?.data?.detail || 'Failed to classify organization', 'error'); }
        finally { setSaving(false); }
    };
    return html`
        <${Modal} isOpen=${isOpen} onClose=${onClose} title="Classify Organization">
            <form onSubmit=${submit} className="space-y-4">
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Organization<select required value=${organizationId} onChange=${e => setOrganizationId(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"><option value="">Select organization...</option>${organizations.map(org => html`<option key=${org.id} value=${org.id}>${org.name}</option>`)}</select></label>
                <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300">Accounting class<select value=${accountingClass} onChange=${e => setAccountingClass(e.target.value)} className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"><option value="client">Client revenue</option><option value="internal">Internal use</option><option value="test">Test account</option></select></label>
                <p className="text-xs text-gray-500">Internal and test accounts remain visible operationally, but are excluded from client-profit reporting.</p>
                <div className="flex justify-end gap-3 border-t border-gray-100 pt-4 dark:border-midnight-800"><button type="button" onClick=${onClose} className="rounded-xl px-4 py-2.5 text-sm font-semibold text-gray-500">Cancel</button><button disabled=${saving} className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white">${saving ? 'Saving...' : 'Save classification'}</button></div>
            </form>
        </${Modal}>
    `;
};

export const AdminTransactionsPage = ({ showToast }) => {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [timeFilter, setTimeFilter] = useState('monthly');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [filter, setFilter] = useState('all');
    const [search, setSearch] = useState('');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
    const [isClassModalOpen, setIsClassModalOpen] = useState(false);
    const [providerCredits, setProviderCredits] = useState(null);
    const [providerModal, setProviderModal] = useState(null);

    const fetchProviderCredits = useCallback(async () => {
        try { const res = await apiClient.get('/admin/provider-credits'); setProviderCredits(res.data); } catch (err) { setProviderCredits(null); }
    }, []);

    const fetchTransactions = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            let url = '/billing/admin/transactions?';
            if (timeFilter === 'daily') url += 'days=1';
            else if (timeFilter === 'weekly') url += 'days=7';
            else if (timeFilter === 'monthly') url += 'days=30';
            else if (timeFilter === 'all_time') url += 'all_time=true';
            else if (timeFilter === 'custom') {
                if (startDate) url += `&start_date=${startDate}T00:00:00Z`;
                if (endDate) url += `&end_date=${endDate}T23:59:59Z`;
            }
            
            const res = await apiClient.get(url);
            setData(res.data);
        } catch (err) {
            setError(err?.response?.data?.detail || 'Failed to load transactions.');
        } finally {
            setLoading(false);
        }
    }, [timeFilter, startDate, endDate]);

    const exportTransactions = async () => {
        try {
            const params = new URLSearchParams();
            if (timeFilter === 'all_time') params.set('all_time', 'true');
            else if (timeFilter === 'custom') { if (startDate) params.set('start_date', `${startDate}T00:00:00Z`); if (endDate) params.set('end_date', `${endDate}T23:59:59Z`); }
            else params.set('days', timeFilter === 'daily' ? '1' : timeFilter === 'weekly' ? '7' : '30');
            const res = await apiClient.get(`/billing/admin/transactions/export?${params.toString()}`, { responseType: 'blob' });
            const url = URL.createObjectURL(res.data);
            const link = document.createElement('a'); link.href = url; link.download = 'coforme-financial-ledger.csv'; link.click(); URL.revokeObjectURL(url);
            showToast && showToast('Financial ledger exported', 'success');
        } catch (err) { showToast && showToast(err?.response?.data?.detail || 'Failed to export ledger', 'error'); }
    };

    useEffect(() => { fetchTransactions(); fetchProviderCredits(); }, [fetchTransactions, fetchProviderCredits]);

    const transactions = data?.transactions || [];

    const filtered = transactions.filter(tx => {
        if (filter !== 'all' && tx.source !== filter) return false;
        if (categoryFilter !== 'all' && tx.category !== categoryFilter) return false;
        if (search) {
            const q = search.toLowerCase();
            return (
                (tx.reference || '').toLowerCase().includes(q) ||
                (tx.customer_email || '').toLowerCase().includes(q) ||
                (tx.customer_name || '').toLowerCase().includes(q) ||
                (tx.organization_name || '').toLowerCase().includes(q) ||
                (tx.description || '').toLowerCase().includes(q)
            );
        }
        return true;
    });

    const totalGHS = filtered
        .filter(tx => tx.type === 'credit' && tx.status === 'success')
        .reduce((sum, tx) => sum + (tx.amount || 0), 0);

    const successCount = filtered.filter(tx => tx.status === 'success').length;

    return html`
        <div className="max-w-7xl mx-auto space-y-6">
            <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                    <h1 className="text-2xl font-black text-gray-900 dark:text-white">Transaction Ledger</h1>
                    <p className="text-sm text-gray-500 dark:text-midnight-400 mt-0.5">All Paystack payments and admin-credited transactions</p>
                </div>
                <div className="flex flex-col gap-2 items-end">
                    <div className="flex items-center gap-3">
                        <select
                            value=${timeFilter}
                            onChange=${e => setTimeFilter(e.target.value)}
                            className="px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-midnight-700 bg-white dark:bg-midnight-900 text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                        >
                            <option value="daily">Daily</option>
                            <option value="weekly">Weekly</option>
                            <option value="monthly">Monthly</option>
                            <option value="all_time">All Time</option>
                            <option value="custom">Date Range</option>
                        </select>
                        <button
                            onClick=${exportTransactions}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl transition-colors"
                        >Export CSV</button>
                        <button
                            onClick=${() => setIsClassModalOpen(true)}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-700 hover:bg-slate-800 text-white rounded-xl transition-colors"
                        >Classify Account</button>
                        <button
                            onClick=${() => setIsExpenseModalOpen(true)}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-xl transition-colors"
                        >+ Record Expense</button>
                        <button
                            onClick=${() => setIsModalOpen(true)}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-violet-600 hover:bg-violet-700 text-white rounded-xl transition-colors"
                        >+ Adjust Balance</button>
                        <button
                            onClick=${fetchTransactions}
                            className="flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-primary-600 hover:bg-primary-700 text-white rounded-xl transition-colors"
                        >Refresh</button>
                    </div>
                    ${timeFilter === 'custom' ? html`
                        <div className="flex items-center gap-2 mt-2">
                            <input 
                                type="date" 
                                value=${startDate} 
                                onChange=${e => setStartDate(e.target.value)}
                                className="px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-midnight-700 bg-white dark:bg-midnight-900 text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                            />
                            <span className="text-gray-400">to</span>
                            <input 
                                type="date" 
                                value=${endDate} 
                                onChange=${e => setEndDate(e.target.value)}
                                className="px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-midnight-700 bg-white dark:bg-midnight-900 text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                            />
                        </div>
                    ` : null}
                </div>
            </div>

            ${loading ? html`
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    ${[1,2,3,4].map(i => html`<div key=${i} className="bg-white dark:bg-midnight-900 rounded-2xl p-5 border border-gray-100 dark:border-midnight-800 h-24 animate-pulse" />`)}
                </div>
            ` : html`
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    <${StatCard} label="Total Transactions" value=${data?.total ?? 0} sub="in selected period" />
                    <${StatCard} label="Paystack Payments" value=${data?.paystack_count ?? 0} sub="live from API" accent="text-emerald-600 dark:text-emerald-400" />
                    <${StatCard} label="Admin Credited" value=${data?.admin_count ?? 0} sub="manual & plan renewals" accent="text-violet-600 dark:text-violet-400" />
                    <${StatCard} label="Platform Expenses" value=${'GH₵ ' + filtered.filter(tx => tx.source === 'platform').reduce((sum, tx) => sum + (tx.amount || 0), 0).toFixed(2)} sub="provider and operating costs" accent="text-rose-600 dark:text-rose-400" />
                    <${StatCard} label="Total Credited" value=${'GH₵ ' + totalGHS.toFixed(2)} sub="${successCount} successful" accent="text-primary-600 dark:text-primary-400" />
                </div>
            `}

            ${data?.paystack_error ? html`
                <div className="flex items-center gap-3 px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl text-sm text-amber-700 dark:text-amber-400">
                    ⚠️ Paystack: ${data.paystack_error}
                </div>
            ` : null}

            <div className="bg-white dark:bg-midnight-900 rounded-2xl border border-gray-100 dark:border-midnight-800 p-5 shadow-sm">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div><p className="text-xs font-bold uppercase tracking-widest text-gray-400 dark:text-midnight-500">Arkesel provider estimate</p><p className="mt-1 text-3xl font-black ${providerCredits && providerCredits.balance <= providerCredits.threshold ? 'text-rose-600' : 'text-primary-600 dark:text-primary-400'}">${providerCredits ? Number(providerCredits.balance || 0).toLocaleString() : '—'} <span className="text-sm font-semibold text-gray-400">SMS credits</span></p><p className="mt-1 text-xs text-gray-500 dark:text-midnight-400">Consumed on provider acceptance, not merely when a campaign starts.</p></div>
                    <div className="flex gap-2"><button onClick=${() => setProviderModal('purchase')} className="rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white">+ Add credits</button><button onClick=${() => setProviderModal('reconcile')} className="rounded-xl border border-gray-200 dark:border-midnight-700 px-4 py-2.5 text-sm font-semibold text-gray-700 dark:text-gray-300">Reconcile</button></div>
                </div>
                ${providerCredits ? html`<div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-sm"><div><span className="text-gray-400">Purchased</span><strong className="block text-gray-800 dark:text-white">${Number(providerCredits.total_purchased || 0).toLocaleString()}</strong></div><div><span className="text-gray-400">Consumed</span><strong className="block text-gray-800 dark:text-white">${Number(providerCredits.total_consumed || 0).toLocaleString()}</strong></div><div><span className="text-gray-400">Reversed</span><strong className="block text-gray-800 dark:text-white">${Number(providerCredits.total_reversed || 0).toLocaleString()}</strong></div><div><span className="text-gray-400">Alert threshold</span><strong className="block text-gray-800 dark:text-white">${Number(providerCredits.threshold || 0).toLocaleString()}</strong></div></div>` : null}
            </div>

            <div className="bg-white dark:bg-midnight-900 rounded-2xl border border-gray-100 dark:border-midnight-800 p-4 flex flex-wrap gap-3 items-center">
                <div className="flex-1 min-w-52 relative">
                    <input
                        type="text"
                        placeholder="Search by reference, email, org…"
                        value=${search}
                        onInput=${e => setSearch(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-midnight-700 bg-gray-50 dark:bg-midnight-800 text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                </div>
                <div className="flex rounded-xl overflow-hidden border border-gray-200 dark:border-midnight-700 text-sm">
                    ${['all', 'paystack', 'admin'].map(s => html`
                        <button key=${s} onClick=${() => setFilter(s)}
                            className="px-4 py-2 font-medium transition-colors ${filter === s ? 'bg-primary-600 text-white' : 'bg-white dark:bg-midnight-900 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-midnight-800'}"
                        >${s === 'all' ? 'All Sources' : s === 'paystack' ? '💳 Paystack' : '🛠 Admin'}</button>
                    `)}
                </div>
                <select value=${categoryFilter} onChange=${e => setCategoryFilter(e.target.value)}
                    className="px-3 py-2 text-sm rounded-xl border border-gray-200 dark:border-midnight-700 bg-white dark:bg-midnight-900 text-gray-700 dark:text-gray-300 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                    <option value="all">All Categories</option>
                    <option value="paystack_topup">Paystack Top-Up</option>
                    <option value="topup">Manual Top-Up</option>
                    <option value="admin_adjustment">Admin Adjustment</option>
                    <option value="subscription_renewal">Plan Renewal</option>
                    <option value="manual_deduction">Manual Deduction</option>
                    <option value="plan_purchase">Plan Purchase</option>
                    <option value="platform_expense">Platform Expense</option>
                </select>
            </div>

            <div className="bg-white dark:bg-midnight-900 rounded-2xl border border-gray-100 dark:border-midnight-800 overflow-hidden shadow-sm">
                ${loading ? html`
                    <div className="flex flex-col items-center justify-center py-20 gap-3">
                        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
                        <p className="text-sm text-gray-400 dark:text-midnight-500">Loading transactions…</p>
                    </div>
                ` : error ? html`
                    <div className="flex flex-col items-center justify-center py-20 gap-3 text-red-500">
                        <p className="font-semibold">${error}</p>
                    </div>
                ` : filtered.length === 0 ? html`
                    <div className="flex flex-col items-center justify-center py-20 gap-3 text-gray-400 dark:text-midnight-500">
                        <p className="font-semibold text-base">No transactions found</p>
                        <p className="text-sm">Try widening the date range or clearing filters.</p>
                    </div>
                ` : html`
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-gray-100 dark:border-midnight-800">
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Date</th>
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Reference</th>
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Source</th>
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Category</th>
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Customer / Org</th>
                                    <th className="px-5 py-3 text-right text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Amount (GHS)</th>
                                    <th className="px-5 py-3 text-left text-xs font-bold uppercase tracking-wider text-gray-400 dark:text-midnight-500">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50 dark:divide-midnight-800">
                                ${filtered.map(tx => {
                                    const srcStyle = SOURCE_LABELS[tx.source] || SOURCE_LABELS.admin;
                                    const catMeta = CATEGORY_LABELS[tx.category] || { label: tx.category, icon: '•' };
                                    const statusStyle = STATUS_STYLES[tx.status] || STATUS_STYLES.abandoned;
                                    const isDebit = tx.type === 'debit';
                                    return html`
                                        <tr key=${tx.id} className="hover:bg-gray-50 dark:hover:bg-midnight-800/50 transition-colors">
                                            <td className="px-5 py-3.5 text-gray-500 dark:text-midnight-400 whitespace-nowrap">${formatDate(tx.created_at)}</td>
                                            <td className="px-5 py-3.5 max-w-xs">
                                                <p className="font-mono text-xs text-gray-700 dark:text-gray-300 truncate" title=${tx.reference}>${tx.reference}</p>
                                            </td>
                                            <td className="px-5 py-3.5">
                                                <span className="px-2.5 py-1 rounded-lg text-xs font-semibold ${srcStyle.color}">${srcStyle.label}</span>
                                            </td>
                                            <td className="px-5 py-3.5 text-gray-700 dark:text-gray-300">
                                                <span title=${tx.description}>${catMeta.icon} ${catMeta.label}</span>
                                            </td>
                                            <td className="px-5 py-3.5">
                                                ${tx.customer_email ? html`
                                                    <p className="text-gray-700 dark:text-gray-300 font-medium">${tx.customer_name || tx.customer_email}</p>
                                                    <p className="text-xs text-gray-400 dark:text-midnight-500">${tx.customer_email}</p>
                                                ` : tx.organization_name ? html`
                                                    <p className="text-gray-700 dark:text-gray-300 font-medium">${tx.organization_name}</p>
                                                    <p className="text-xs text-gray-400 dark:text-midnight-500">Org #${tx.organization_id}</p>
                                                ` : html`<span className="text-gray-300 dark:text-midnight-600">—</span>`}
                                            </td>
                                            <td className="px-5 py-3.5 text-right">
                                                <span className="font-bold text-base ${isDebit ? 'text-red-500' : 'text-emerald-600 dark:text-emerald-400'}">
                                                    ${isDebit ? '−' : '+'}GH₵ ${tx.amount?.toFixed(2)}
                                                </span>
                                            </td>
                                            <td className="px-5 py-3.5">
                                                <span className="px-2.5 py-1 rounded-lg text-xs font-semibold capitalize ${statusStyle}">${tx.status}</span>
                                            </td>
                                        </tr>
                                    `;
                                })}
                            </tbody>
                        </table>
                    </div>
                    <div className="px-5 py-3 border-t border-gray-100 dark:border-midnight-800 text-xs text-gray-400 dark:text-midnight-500">
                        Showing ${filtered.length} of ${transactions.length} transactions
                    </div>
                `}
            </div>
            <${AdjustBalanceModal} isOpen=${isModalOpen} onClose=${() => setIsModalOpen(false)} onSuccess=${fetchTransactions} showToast=${showToast} />
            <${ExpenseModal} isOpen=${isExpenseModalOpen} onClose=${() => setIsExpenseModalOpen(false)} onSuccess=${fetchTransactions} showToast=${showToast} />
            <${AccountingClassModal} isOpen=${isClassModalOpen} onClose=${() => setIsClassModalOpen(false)} showToast=${showToast} />
            <${ProviderCreditModal} isOpen=${providerModal === 'purchase'} onClose=${() => setProviderModal(null)} onSuccess=${fetchProviderCredits} showToast=${showToast} />
            <${ProviderCreditModal} isOpen=${providerModal === 'reconcile'} reconcile=${true} onClose=${() => setProviderModal(null)} onSuccess=${fetchProviderCredits} showToast=${showToast} />
        </div>
    `;
};
