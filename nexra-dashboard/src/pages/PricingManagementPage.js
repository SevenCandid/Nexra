import apiClient from '../api/client.js';
import { html, useState, useEffect } from '../utils/htm.js';
import { Icon, Button, Badge, Card, Modal, Skeleton, ConfirmModal, Input } from '../components/ui/index.js';
import { useToast, useAuth } from '../context/index.js';

const slugify = (val) =>
    (val || '')
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

const emptyPlanForm = {
    name: '',
    slug: '',
    monthly_price: '100.00',
    monthly_credits: '100.00',
    sms_rate: '0.0500',
    max_users: '10',
    pricing_model: 'hybrid',
    tps_limit: '25',
    api_access: true,
    webhook_support: false,
    subtitle: '',
    highlightsText: '',
    is_active: true,
};

export const PricingManagementPage = () => {
    const { user } = useAuth();
    const { showToast } = useToast();

    const [activeTab, setActiveTab] = useState('plans'); // 'plans' | 'clients'
    const [plans, setPlans] = useState([]);
    const [plansLoading, setPlansLoading] = useState(true);

    const [orgs, setOrgs] = useState([]);
    const [orgsTotal, setOrgsTotal] = useState(0);
    const [orgSearch, setOrgSearch] = useState('');
    const [orgsPage, setOrgsPage] = useState(0);
    const [orgsLoading, setOrgsLoading] = useState(false);
    const ORGS_PAGE_SIZE = 20;

    // Plan modal state
    const [planModal, setPlanModal] = useState({ open: false, mode: 'create', plan: null });
    const [planForm, setPlanForm] = useState(emptyPlanForm);
    const [slugEdited, setSlugEdited] = useState(false);
    const [creditsEdited, setCreditsEdited] = useState(false);
    const [savingPlan, setSavingPlan] = useState(false);

    // Custom org rate modal state
    const [rateModal, setRateModal] = useState({ open: false, org: null });
    const [customRateInput, setCustomRateInput] = useState('');
    const [savingRate, setSavingRate] = useState(false);

    // Delete confirm state
    const [confirmDelete, setConfirmDelete] = useState({ open: false, plan: null });

    const fetchPlans = async () => {
        setPlansLoading(true);
        try {
            const res = await apiClient.get('/billing/admin/plans');
            setPlans(Array.isArray(res.data) ? res.data : []);
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to load plans', 'error');
        } finally {
            setPlansLoading(false);
        }
    };

    const fetchOrgs = async (pageNum = orgsPage, search = orgSearch) => {
        setOrgsLoading(true);
        try {
            const params = { skip: pageNum * ORGS_PAGE_SIZE, limit: ORGS_PAGE_SIZE };
            if (search && search.trim()) params.q = search.trim();
            const res = await apiClient.get('/platform/organizations', { params });
            setOrgs(res.data?.items || []);
            setOrgsTotal(res.data?.total || 0);
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to load organizations', 'error');
        } finally {
            setOrgsLoading(false);
        }
    };

    useEffect(() => {
        fetchPlans();
        fetchOrgs(0, '');
    }, []);

    useEffect(() => {
        if (activeTab === 'clients') {
            fetchOrgs(orgsPage, orgSearch);
        }
    }, [activeTab]);

    const openCreateModal = () => {
        setPlanForm(emptyPlanForm);
        setSlugEdited(false);
        setCreditsEdited(false);
        setPlanModal({ open: true, mode: 'create', plan: null });
    };

    const openEditModal = (plan) => {
        const features = plan.features || {};
        setPlanForm({
            name: plan.name || '',
            slug: plan.slug || '',
            monthly_price: String(Number(plan.monthly_price || 0).toFixed(2)),
            monthly_credits: String(Number(plan.monthly_credits || 0).toFixed(2)),
            sms_rate: String(Number(plan.sms_rate || 0).toFixed(4)),
            max_users: String(plan.max_users || 5),
            pricing_model: plan.pricing_model || 'hybrid',
            tps_limit: String(features.tps_limit ?? 5),
            api_access: features.api_access !== undefined ? Boolean(features.api_access) : true,
            webhook_support: Boolean(features.webhook_support),
            subtitle: features.subtitle || '',
            highlightsText: Array.isArray(features.highlights) ? features.highlights.join('\n') : '',
            is_active: plan.is_active !== undefined ? Boolean(plan.is_active) : true,
        });
        setSlugEdited(true);
        setCreditsEdited(true);
        setPlanModal({ open: true, mode: 'edit', plan });
    };

    const handleNameChange = (value) => {
        setPlanForm((prev) => ({
            ...prev,
            name: value,
            slug: !slugEdited && planModal.mode === 'create' ? slugify(value) : prev.slug,
        }));
    };

    const handlePriceChange = (value) => {
        setPlanForm((prev) => ({
            ...prev,
            monthly_price: value,
            monthly_credits:
                !creditsEdited && prev.pricing_model !== 'payg'
                    ? value
                    : prev.monthly_credits,
        }));
    };

    const handleSavePlan = async (e) => {
        e.preventDefault();
        const rate = parseFloat(planForm.sms_rate);
        const price = parseFloat(planForm.monthly_price);
        const credits = parseFloat(planForm.monthly_credits);
        if (isNaN(rate) || rate <= 0) {
            showToast('SMS rate must be greater than 0', 'error');
            return;
        }
        if (isNaN(price) || price < 0) {
            showToast('Monthly price must be 0 or greater', 'error');
            return;
        }
        if (isNaN(credits) || credits < 0) {
            showToast('Monthly credits must be 0 or greater', 'error');
            return;
        }

        const highlights = planForm.highlightsText
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean);

        const body = {
            name: planForm.name.trim(),
            monthly_price: price,
            monthly_credits: credits,
            sms_rate: rate,
            max_users: parseInt(planForm.max_users, 10) || 5,
            pricing_model: planForm.pricing_model,
            tps_limit: parseInt(planForm.tps_limit, 10) || 5,
            api_access: planForm.api_access,
            webhook_support: planForm.webhook_support,
            subtitle: planForm.subtitle.trim(),
            highlights,
            is_active: planForm.is_active,
        };

        setSavingPlan(true);
        try {
            if (planModal.mode === 'create') {
                if (planForm.slug.trim()) body.slug = planForm.slug.trim();
                await apiClient.post('/billing/admin/plans', body);
                showToast(`Plan "${body.name}" created`, 'success');
            } else {
                await apiClient.put(`/billing/admin/plans/${planModal.plan.id}`, body);
                showToast(`Plan "${body.name}" updated`, 'success');
            }
            setPlanModal({ open: false, mode: 'create', plan: null });
            await Promise.all([fetchPlans(), fetchOrgs(orgsPage, orgSearch)]);
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to save plan', 'error');
        } finally {
            setSavingPlan(false);
        }
    };

    const handleDeletePlan = async () => {
        const target = confirmDelete.plan;
        if (!target) return;
        try {
            await apiClient.delete(`/billing/admin/plans/${target.id}`);
            showToast(`Plan "${target.name}" deleted`, 'success');
            setConfirmDelete({ open: false, plan: null });
            fetchPlans();
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to delete plan', 'error');
            setConfirmDelete({ open: false, plan: null });
        }
    };

    const openRateModal = (org) => {
        setRateModal({ open: true, org });
        setCustomRateInput(
            org.custom_sms_rate !== null && org.custom_sms_rate !== undefined
                ? String(Number(org.custom_sms_rate).toFixed(4))
                : String(Number(org.plan_rate || 0.08).toFixed(4))
        );
    };

    const handleSaveCustomRate = async (e) => {
        e.preventDefault();
        if (!rateModal.org) return;
        const val = parseFloat(customRateInput);
        if (isNaN(val) || val <= 0 || val > 10) {
            showToast('Enter a valid SMS rate between 0.0001 and 10.0000 GHS', 'error');
            return;
        }
        setSavingRate(true);
        try {
            const res = await apiClient.put(`/billing/admin/organizations/${rateModal.org.id}/rate`, {
                custom_sms_rate: val,
            });
            showToast(res.data?.message || 'Custom SMS rate saved', 'success');
            setRateModal({ open: false, org: null });
            fetchOrgs(orgsPage, orgSearch);
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to save custom rate', 'error');
        } finally {
            setSavingRate(false);
        }
    };

    const handleResetCustomRate = async (org) => {
        setSavingRate(true);
        try {
            const res = await apiClient.put(`/billing/admin/organizations/${org.id}/rate`, {
                custom_sms_rate: null,
            });
            showToast(res.data?.message || 'Custom rate cleared', 'success');
            setRateModal({ open: false, org: null });
            fetchOrgs(orgsPage, orgSearch);
        } catch (err) {
            showToast(err.response?.data?.detail || 'Failed to clear custom rate', 'error');
        } finally {
            setSavingRate(false);
        }
    };

    const handleOrgSearchSubmit = (e) => {
        e.preventDefault();
        setOrgsPage(0);
        fetchOrgs(0, orgSearch);
    };

    const paygPlan = plans.find((p) => p.slug === 'payg');
    const activePlansCount = plans.filter((p) => p.is_active).length;
    const customOverrideCount = orgs.filter((o) => o.custom_sms_rate !== null && o.custom_sms_rate !== undefined).length;

    const previewCredits = parseFloat(planForm.monthly_credits) || 0;
    const previewRate = parseFloat(planForm.sms_rate) || 0;
    const previewSms = planForm.pricing_model !== 'payg' && previewRate > 0 ? Math.floor(previewCredits / previewRate) : 0;

    const orgTotalPages = Math.ceil(orgsTotal / ORGS_PAGE_SIZE);

    if (user?.role !== 'superadmin') {
        return html`
            <${Card} className="p-8 text-center">
                <p className="text-sm font-bold text-rose-500">Superadmin access is required to manage pricing and SMS rates.</p>
            </${Card}>
        `;
    }

    return html`
        <div className="space-y-6 fade-in max-w-6xl mx-auto pb-20">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <h2 className="text-2xl font-bold dark:text-white">Plans & SMS Rates</h2>
                    <p className="text-sm text-gray-500 dark:text-midnight-400 mt-1">
                        Edit SMS rates per plan, add custom plans, or override rates for specific clients.
                    </p>
                </div>
                <${Button} variant="primary" onClick=${openCreateModal} className="shrink-0">
                    <${Icon} name="plus" size=${16} />
                    Add New Plan
                </${Button}>
            </div>

            <!-- Summary KPIs -->
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <${Card} className="p-5">
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Pay As You Go Rate</p>
                    <p className="text-2xl font-black text-gray-900 dark:text-white mt-1">
                        GH₵ ${paygPlan ? Number(paygPlan.sms_rate).toFixed(4) : '0.0800'}
                        <span className="text-xs font-medium text-gray-400 ml-1">/ SMS</span>
                    </p>
                </${Card}>
                <${Card} className="p-5">
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Active Plans</p>
                    <p className="text-2xl font-black text-primary-600 dark:text-primary-400 mt-1">
                        ${activePlansCount} <span className="text-xs font-medium text-gray-400">of ${plans.length} total</span>
                    </p>
                </${Card}>
                <${Card} className="p-5">
                    <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">Client Rate Overrides</p>
                    <p className="text-2xl font-black text-amber-600 dark:text-amber-400 mt-1">
                        ${customOverrideCount} <span className="text-xs font-medium text-gray-400">on current page</span>
                    </p>
                </${Card}>
            </div>

            <!-- Sub-Tabs -->
            <div className="flex bg-gray-100 dark:bg-midnight-900/50 p-1 rounded-2xl w-full sm:w-fit">
                <button
                    onClick=${() => setActiveTab('plans')}
                    className=${`flex-1 sm:px-8 py-2.5 text-xs font-bold rounded-xl transition-all ${activeTab === 'plans' ? 'bg-white dark:bg-primary-600 text-primary-600 dark:text-white shadow-sm' : 'text-gray-500'}`}
                >
                    Subscription Plans & Rates
                </button>
                <button
                    onClick=${() => setActiveTab('clients')}
                    className=${`flex-1 sm:px-8 py-2.5 text-xs font-bold rounded-xl transition-all ${activeTab === 'clients' ? 'bg-white dark:bg-primary-600 text-primary-600 dark:text-white shadow-sm' : 'text-gray-500'}`}
                >
                    Client Custom Rates
                </button>
            </div>

            ${activeTab === 'plans' ? html`
                ${plansLoading ? html`
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        ${[1, 2, 3].map(i => html`
                            <${Card} key=${i} className="p-6 space-y-4">
                                <${Skeleton} className="h-5 w-1/2" />
                                <${Skeleton} className="h-8 w-2/3" />
                                <${Skeleton} className="h-20 w-full" />
                            </${Card}>
                        `)}
                    </div>
                ` : html`
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                        ${plans.map((plan) => {
                            const isPayg = plan.slug === 'payg' || plan.pricing_model === 'payg';
                            const features = plan.features || {};
                            return html`
                                <${Card} key=${plan.id} className=${`p-6 flex flex-col justify-between border ${!plan.is_active ? 'opacity-60 border-dashed' : ''}`}>
                                    <div>
                                        <div className="flex items-start justify-between gap-2 mb-4">
                                            <div>
                                                <div className="flex items-center gap-2">
                                                    <h3 className="text-lg font-bold text-gray-900 dark:text-white">${plan.name}</h3>
                                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-gray-100 dark:bg-midnight-800 text-gray-500">${plan.slug}</span>
                                                </div>
                                                ${features.subtitle && html`
                                                    <p className="text-xs text-gray-400 mt-0.5">${features.subtitle}</p>
                                                `}
                                            </div>
                                            <${Badge} variant=${plan.is_active ? 'success' : 'default'}>
                                                ${plan.is_active ? 'Active' : 'Hidden'}
                                            </${Badge}>
                                        </div>

                                        <div className="p-4 rounded-2xl bg-primary-50/70 dark:bg-primary-900/15 border border-primary-100 dark:border-primary-900/30 mb-4">
                                            <p className="text-[10px] font-bold text-primary-600 dark:text-primary-400 uppercase tracking-widest">SMS Rate</p>
                                            <p className="text-2xl font-black text-gray-900 dark:text-white mt-0.5">
                                                GH₵ ${Number(plan.sms_rate).toFixed(4)}
                                                <span className="text-xs font-semibold text-gray-500"> / SMS</span>
                                            </p>
                                        </div>

                                        <div className="space-y-2 text-xs mb-5">
                                            <div className="flex justify-between">
                                                <span className="text-gray-500">Monthly Price</span>
                                                <span className="font-bold text-gray-900 dark:text-white">
                                                    ${isPayg && Number(plan.monthly_price) === 0 ? 'Pay-per-use' : `GH₵ ${Number(plan.monthly_price).toFixed(2)}`}
                                                </span>
                                            </div>
                                            ${!isPayg && html`
                                                <div className="flex justify-between">
                                                    <span className="text-gray-500">Monthly Credits</span>
                                                    <span className="font-bold text-gray-900 dark:text-white">GH₵ ${Number(plan.monthly_credits).toFixed(2)}</span>
                                                </div>
                                                <div className="flex justify-between">
                                                    <span className="text-gray-500">Calculated SMS</span>
                                                    <span className="font-black text-emerald-600 dark:text-emerald-400">${Number(plan.estimated_sms || 0).toLocaleString()} SMS</span>
                                                </div>
                                            `}
                                            <div className="flex justify-between">
                                                <span className="text-gray-500">Limits</span>
                                                <span className="font-semibold text-gray-700 dark:text-gray-300">${plan.max_users} users · ${features.tps_limit ?? 5} TPS</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-gray-500">Clients on Plan</span>
                                                <span className="font-semibold text-gray-700 dark:text-gray-300">${plan.organization_count ?? 0} orgs</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="pt-4 border-t border-gray-100 dark:border-midnight-800 flex items-center gap-2">
                                        <${Button} variant="secondary" size="sm" className="flex-1" onClick=${() => openEditModal(plan)}>
                                            <${Icon} name="edit-3" size=${14} />
                                            Edit Rate & Plan
                                        </${Button}>
                                        ${plan.slug !== 'payg' && html`
                                            <${Button}
                                                variant="ghost"
                                                size="sm"
                                                className="h-9 w-9 !p-0 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/20"
                                                title=${(plan.organization_count || 0) > 0 ? 'Cannot delete plan with assigned organizations' : 'Delete Plan'}
                                                onClick=${() => setConfirmDelete({ open: true, plan })}
                                            >
                                                <${Icon} name="trash-2" size=${15} />
                                            </${Button}>
                                        `}
                                    </div>
                                </${Card}>
                            `;
                        })}
                    </div>
                `}
            ` : html`
                <!-- Client Custom Rates Tab -->
                <${Card} className="p-4 sm:p-6 space-y-4">
                    <form onSubmit=${handleOrgSearchSubmit} className="flex flex-col sm:flex-row gap-3">
                        <div className="flex-1">
                            <${Input}
                                placeholder="Search client organization by name or slug..."
                                value=${orgSearch}
                                onChange=${(e) => setOrgSearch(e.target.value)}
                            />
                        </div>
                        <${Button} type="submit" variant="primary" className="shrink-0">
                            <${Icon} name="search" size=${15} />
                            Search
                        </${Button}>
                        ${orgSearch && html`
                            <${Button}
                                type="button"
                                variant="ghost"
                                onClick=${() => {
                                    setOrgSearch('');
                                    setOrgsPage(0);
                                    fetchOrgs(0, '');
                                }}
                            >
                                Clear
                            </${Button}>
                        `}
                    </form>

                    ${orgsLoading ? html`
                        <div className="space-y-3 py-4">
                            ${[1, 2, 3, 4].map(i => html`<${Skeleton} key=${i} className="h-12 w-full rounded-xl" />`)}
                        </div>
                    ` : html`
                        <div className="overflow-x-auto">
                            <table className="w-full text-left min-w-[700px]">
                                <thead className="bg-gray-50 dark:bg-midnight-900/80 border-b border-gray-100 dark:border-midnight-800">
                                    <tr>
                                        <th className="px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Client / Organization</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Current Plan</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-widest">Effective Rate</th>
                                        <th className="px-4 py-3 text-[10px] font-bold text-gray-400 uppercase tracking-widest text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-midnight-800">
                                    ${orgs.length === 0 ? html`
                                        <tr><td colSpan="4" className="px-4 py-10 text-center text-gray-400 text-sm">No organizations found.</td></tr>
                                    ` : orgs.map((org) => {
                                        const hasCustom = org.custom_sms_rate !== null && org.custom_sms_rate !== undefined;
                                        return html`
                                            <tr key=${org.id} className="hover:bg-gray-50/50 dark:hover:bg-midnight-900/20">
                                                <td className="px-4 py-3.5">
                                                    <p className="text-sm font-bold text-gray-900 dark:text-white">${org.name}</p>
                                                    <p className="text-[11px] text-gray-400">${org.slug}</p>
                                                </td>
                                                <td className="px-4 py-3.5">
                                                    <span className="text-xs font-bold uppercase text-primary-600 bg-primary-50 dark:bg-primary-900/20 px-2 py-0.5 rounded">
                                                        ${org.plan_name || org.plan_slug}
                                                    </span>
                                                    <p className="text-[11px] text-gray-400 mt-1">Plan rate: GH₵ ${Number(org.plan_rate || 0.08).toFixed(4)}/SMS</p>
                                                </td>
                                                <td className="px-4 py-3.5">
                                                    <div className="flex items-center gap-2">
                                                        <span className=${`text-sm font-black ${hasCustom ? 'text-amber-600 dark:text-amber-400' : 'text-gray-900 dark:text-white'}`}>
                                                            GH₵ ${Number(org.effective_sms_rate || 0.08).toFixed(4)}
                                                        </span>
                                                        ${hasCustom ? html`
                                                            <${Badge} variant="warning">Custom</${Badge}>
                                                        ` : html`
                                                            <span className="text-[10px] text-gray-400">Plan default</span>
                                                        `}
                                                    </div>
                                                </td>
                                                <td className="px-4 py-3.5 text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        <${Button} size="sm" variant="secondary" onClick=${() => openRateModal(org)}>
                                                            <${Icon} name="sliders" size=${14} />
                                                            Set Rate
                                                        </${Button}>
                                                        ${hasCustom && html`
                                                            <${Button} size="sm" variant="ghost" className="text-gray-500" onClick=${() => handleResetCustomRate(org)}>
                                                                Reset
                                                            </${Button}>
                                                        `}
                                                    </div>
                                                </td>
                                            </tr>
                                        `;
                                    })}
                                </tbody>
                            </table>
                        </div>

                        ${orgTotalPages > 1 && html`
                            <div className="flex items-center justify-between pt-3 border-t border-gray-100 dark:border-midnight-800">
                                <span className="text-xs text-gray-500">
                                    Showing ${orgsPage * ORGS_PAGE_SIZE + 1}–${Math.min((orgsPage + 1) * ORGS_PAGE_SIZE, orgsTotal)} of ${orgsTotal}
                                </span>
                                <div className="flex gap-2">
                                    <${Button} size="sm" variant="secondary" disabled=${orgsPage === 0} onClick=${() => { const p = orgsPage - 1; setOrgsPage(p); fetchOrgs(p, orgSearch); }}>
                                        Previous
                                    </${Button}>
                                    <${Button} size="sm" variant="secondary" disabled=${orgsPage >= orgTotalPages - 1} onClick=${() => { const p = orgsPage + 1; setOrgsPage(p); fetchOrgs(p, orgSearch); }}>
                                        Next
                                    </${Button}>
                                </div>
                            </div>
                        `}
                    `}
                </${Card}>
            `}

            <!-- Create / Edit Plan Modal -->
            <${Modal}
                isOpen=${planModal.open}
                onClose=${() => setPlanModal({ open: false, mode: 'create', plan: null })}
                title=${planModal.mode === 'create' ? 'Create New Plan' : `Edit Plan — ${planModal.plan?.name}`}
            >
                <form onSubmit=${handleSavePlan} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <${Input}
                            label="Plan Name"
                            placeholder="e.g. Business 100"
                            value=${planForm.name}
                            onChange=${(e) => handleNameChange(e.target.value)}
                            required
                        />
                        <${Input}
                            label="Slug"
                            placeholder="e.g. business-100"
                            value=${planForm.slug}
                            disabled=${planModal.mode === 'edit'}
                            onChange=${(e) => {
                                setSlugEdited(true);
                                setPlanForm({ ...planForm, slug: slugify(e.target.value) });
                            }}
                        />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <${Input}
                            label="Plan Price (GHS)"
                            type="number"
                            step="0.01"
                            min="0"
                            value=${planForm.monthly_price}
                            onChange=${(e) => handlePriceChange(e.target.value)}
                            required
                        />
                        <${Input}
                            label="Credits Included (GHS)"
                            type="number"
                            step="0.01"
                            min="0"
                            value=${planForm.monthly_credits}
                            onChange=${(e) => {
                                setCreditsEdited(true);
                                setPlanForm({ ...planForm, monthly_credits: e.target.value });
                            }}
                            required
                        />
                        <${Input}
                            label="Rate / SMS (GHS)"
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            value=${planForm.sms_rate}
                            onChange=${(e) => setPlanForm({ ...planForm, sms_rate: e.target.value })}
                            required
                        />
                    </div>

                    ${planForm.pricing_model !== 'payg' && html`
                        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/15 border border-emerald-200 dark:border-emerald-900/30 flex items-center justify-between">
                            <div>
                                <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-widest">Calculated SMS Volume</p>
                                <p className="text-xs text-emerald-600/80 dark:text-emerald-400/70">
                                    GH₵ ${previewCredits.toFixed(2)} ÷ GH₵ ${previewRate > 0 ? previewRate.toFixed(4) : '0.0000'} per SMS
                                </p>
                            </div>
                            <span className="text-xl font-black text-emerald-700 dark:text-emerald-400">
                                ${previewSms.toLocaleString()} SMS
                            </span>
                        </div>
                    `}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div className="space-y-1.5">
                            <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-midnight-400 ml-1">Model</label>
                            <select
                                value=${planForm.pricing_model}
                                disabled=${planModal.plan?.slug === 'payg'}
                                onChange=${(e) => setPlanForm({ ...planForm, pricing_model: e.target.value })}
                                className="w-full px-3 py-2.5 bg-gray-50 dark:bg-midnight-900/50 text-gray-900 dark:text-white border border-gray-200 dark:border-midnight-800 rounded-xl text-sm outline-none"
                            >
                                <option value="hybrid">Hybrid (Sub + PAYG)</option>
                                <option value="subscription">Subscription</option>
                                <option value="payg">Pay As You Go</option>
                            </select>
                        </div>
                        <${Input}
                            label="Max Users"
                            type="number"
                            min="1"
                            value=${planForm.max_users}
                            onChange=${(e) => setPlanForm({ ...planForm, max_users: e.target.value })}
                            required
                        />
                        <${Input}
                            label="TPS Limit"
                            type="number"
                            min="1"
                            value=${planForm.tps_limit}
                            onChange=${(e) => setPlanForm({ ...planForm, tps_limit: e.target.value })}
                            required
                        />
                    </div>

                    <${Input}
                        label="Subtitle / Tagline"
                        placeholder="e.g. Ideal for growing enterprises"
                        value=${planForm.subtitle}
                        onChange=${(e) => setPlanForm({ ...planForm, subtitle: e.target.value })}
                    />

                    <div className="space-y-1.5">
                        <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-midnight-400 ml-1">
                            Feature Highlights (one per line)
                        </label>
                        <textarea
                            rows="3"
                            value=${planForm.highlightsText}
                            onChange=${(e) => setPlanForm({ ...planForm, highlightsText: e.target.value })}
                            placeholder=${'Priority Delivery Speed\nAdvanced Campaign Reports\nDedicated Support'}
                            className="w-full px-4 py-2.5 bg-gray-50 dark:bg-midnight-900/50 text-gray-900 dark:text-white border border-gray-200 dark:border-midnight-800 rounded-xl text-sm outline-none"
                        ></textarea>
                    </div>

                    <div className="flex flex-wrap gap-4 pt-1">
                        <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input
                                type="checkbox"
                                checked=${planForm.api_access}
                                onChange=${(e) => setPlanForm({ ...planForm, api_access: e.target.checked })}
                            />
                            API Access
                        </label>
                        <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input
                                type="checkbox"
                                checked=${planForm.webhook_support}
                                onChange=${(e) => setPlanForm({ ...planForm, webhook_support: e.target.checked })}
                            />
                            Webhook Support
                        </label>
                        <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300 cursor-pointer">
                            <input
                                type="checkbox"
                                checked=${planForm.is_active}
                                disabled=${planModal.plan?.slug === 'payg'}
                                onChange=${(e) => setPlanForm({ ...planForm, is_active: e.target.checked })}
                            />
                            Visible to Clients
                        </label>
                    </div>

                    <div className="pt-4 flex gap-3">
                        <${Button} type="button" variant="ghost" className="flex-1" onClick=${() => setPlanModal({ open: false, mode: 'create', plan: null })}>
                            Cancel
                        </${Button}>
                        <${Button} type="submit" variant="primary" className="flex-1" disabled=${savingPlan}>
                            ${savingPlan ? 'Saving...' : (planModal.mode === 'create' ? 'Create Plan' : 'Save Changes')}
                        </${Button}>
                    </div>
                </form>
            </${Modal}>

            <!-- Custom Client Rate Modal -->
            <${Modal}
                isOpen=${rateModal.open}
                onClose=${() => setRateModal({ open: false, org: null })}
                title="Set Client Custom SMS Rate"
            >
                ${rateModal.org && html`
                    <form onSubmit=${handleSaveCustomRate} className="space-y-4">
                        <div className="p-4 bg-primary-50 dark:bg-primary-900/15 rounded-2xl border border-primary-100 dark:border-primary-900/30 space-y-1">
                            <p className="text-sm font-bold text-gray-900 dark:text-white">${rateModal.org.name}</p>
                            <p className="text-xs text-gray-500">
                                Current Plan: <span className="font-bold uppercase">${rateModal.org.plan_name || rateModal.org.plan_slug}</span>
                                · Plan Default: <span className="font-bold">GH₵ ${Number(rateModal.org.plan_rate || 0.08).toFixed(4)} / SMS</span>
                            </p>
                        </div>

                        <${Input}
                            label="Custom Rate per SMS (GHS)"
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            max="10"
                            placeholder="e.g. 0.0400"
                            value=${customRateInput}
                            onChange=${(e) => setCustomRateInput(e.target.value)}
                            required
                        />

                        ${parseFloat(customRateInput) > 0 && html`
                            <p className="text-xs text-gray-500 px-1">
                                At <strong className="text-gray-900 dark:text-white">GH₵ ${parseFloat(customRateInput).toFixed(4)}/SMS</strong>,
                                GH₵ 100.00 buys <strong className="text-emerald-600">${Math.floor(100 / parseFloat(customRateInput)).toLocaleString()} SMS</strong>.
                            </p>
                        `}

                        <div className="pt-3 flex flex-wrap gap-2">
                            <${Button} type="button" variant="ghost" onClick=${() => setRateModal({ open: false, org: null })}>
                                Cancel
                            </${Button}>
                            ${rateModal.org.custom_sms_rate !== null && rateModal.org.custom_sms_rate !== undefined && html`
                                <${Button}
                                    type="button"
                                    variant="secondary"
                                    disabled=${savingRate}
                                    onClick=${() => handleResetCustomRate(rateModal.org)}
                                >
                                    Reset to Plan Default
                                </${Button}>
                            `}
                            <${Button} type="submit" variant="primary" className="flex-1" disabled=${savingRate}>
                                ${savingRate ? 'Saving...' : 'Save Custom Rate'}
                            </${Button}>
                        </div>
                    </form>
                `}
            </${Modal}>

            <${ConfirmModal}
                isOpen=${confirmDelete.open}
                onClose=${() => setConfirmDelete({ open: false, plan: null })}
                onConfirm=${handleDeletePlan}
                title="Delete Subscription Plan?"
                message=${`Are you sure you want to delete "${confirmDelete.plan?.name}"? This cannot be undone.`}
                variant="danger"
            />
        </div>
    `;
};

