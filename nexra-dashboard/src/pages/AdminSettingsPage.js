import apiClient from '../api/client.js';
import { html, useEffect, useState } from '../utils/htm.js';
import { Card, Button, Icon } from '../components/ui/index.js';
import { useAuth, useToast } from '../context/index.js';

const eventLabels = {
    landing_get_started: 'Get started',
    landing_sign_in: 'Sign in',
    landing_support_us: 'Support us',
};

export const AdminSettingsPage = () => {
    const { user, logout } = useAuth();
    const { showToast } = useToast();
    const [seasonalEnabled, setSeasonalEnabled] = useState(true);
    const [maintenanceEnabled, setMaintenanceEnabled] = useState(false);
    const [eventSummary, setEventSummary] = useState({ counts: {}, total: 0, window_days: 30 });
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        Promise.all([
            apiClient.get('/admin/settings'),
            apiClient.get('/admin/landing-events/summary'),
        ]).then(([settings, events]) => {
            setSeasonalEnabled(settings.data?.seasonal_experience !== false);
            setMaintenanceEnabled(settings.data?.maintenance_mode === true);
            setEventSummary(events.data || { counts: {}, total: 0, window_days: 30 });
        }).catch((error) => {
            showToast(error.response?.data?.detail || 'Failed to load admin settings', 'error');
        }).finally(() => setLoading(false));
    }, []);

    const toggleSeasonalExperience = async () => {
        const nextValue = !seasonalEnabled;
        setSaving(true);
        try {
            await apiClient.put('/admin/settings/seasonal', { enabled: nextValue });
            setSeasonalEnabled(nextValue);
            showToast(`Seasonal experience ${nextValue ? 'enabled' : 'disabled'}`, 'success');
        } catch (error) {
            showToast(error.response?.data?.detail || 'Failed to update seasonal experience', 'error');
        } finally {
            setSaving(false);
        }
    };

    const toggleMaintenance = async () => {
        const nextValue = !maintenanceEnabled;
        setSaving(true);
        try {
            await apiClient.put('/admin/settings/maintenance', { enabled: nextValue });
            setMaintenanceEnabled(nextValue);
            showToast(`Maintenance mode ${nextValue ? 'enabled' : 'disabled'}`, 'success');
        } catch (error) { showToast(error.response?.data?.detail || 'Failed to update maintenance mode', 'error'); }
        finally { setSaving(false); }
    };

    if (loading) {
        return html`<div className="p-6 text-sm text-gray-500 dark:text-gray-400">Loading settings...</div>`;
    }

    return html`
        <div className="space-y-6 p-1 sm:p-2">
            <${Card} className="p-5 sm:p-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-start gap-4">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-100 text-primary-600 dark:bg-primary-900/30 dark:text-primary-300">
                            <${Icon} name="sparkles" size=${22} />
                        </div>
                        <div>
                            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Seasonal experience</h2>
                            <p className="mt-1 max-w-xl text-sm text-gray-500 dark:text-gray-400">Show or hide seasonal decorations across the client app and public landing page.</p>
                        </div>
                    </div>
                    <button
                        type="button"
                        disabled=${saving}
                        onClick=${toggleSeasonalExperience}
                        className=${`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors ${seasonalEnabled ? 'bg-primary-600' : 'bg-gray-300 dark:bg-midnight-700'} ${saving ? 'cursor-wait opacity-60' : ''}`}
                        aria-label="Toggle seasonal experience"
                        aria-pressed=${seasonalEnabled}
                    >
                        <span className=${`inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${seasonalEnabled ? 'translate-x-7' : 'translate-x-1'}`}></span>
                    </button>
                </div>
            </${Card}>

            <${Card} className="p-5 sm:p-6">
                <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                    <div><h2 className="text-lg font-bold text-gray-900 dark:text-white">Maintenance mode</h2><p className="mt-1 max-w-xl text-sm text-gray-500 dark:text-gray-400">Show a controlled maintenance notice to client accounts while updates are in progress. Superadmins can still access the platform.</p></div>
                    <button type="button" disabled=${saving} onClick=${toggleMaintenance} className=${`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors ${maintenanceEnabled ? 'bg-amber-500' : 'bg-gray-300 dark:bg-midnight-700'}`} aria-pressed=${maintenanceEnabled}><span className=${`inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${maintenanceEnabled ? 'translate-x-7' : 'translate-x-1'}`}></span></button>
                </div>
            </${Card}>

            <${Card} className="p-5 sm:p-6">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <h2 className="text-lg font-bold text-gray-900 dark:text-white">Landing conversion events</h2>
                        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">CTA interactions recorded in the last ${eventSummary.window_days || 30} days.</p>
                    </div>
                    <span className="rounded-full bg-primary-50 px-3 py-1 text-sm font-bold text-primary-700 dark:bg-primary-900/30 dark:text-primary-300">${eventSummary.total || 0} total</span>
                </div>
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                    ${Object.entries(eventLabels).map(([key, label]) => html`
                        <div key=${key} className="rounded-xl border border-gray-100 bg-gray-50 p-4 dark:border-midnight-800 dark:bg-midnight-900/60">
                            <p className="text-xs font-bold uppercase tracking-wider text-gray-400">${label}</p>
                            <p className="mt-2 text-2xl font-black text-gray-900 dark:text-white">${eventSummary.counts?.[key] || 0}</p>
                        </div>
                    `)}
                </div>
            </${Card}>

            <${Card} className="p-5 sm:p-6">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                        <h2 className="text-lg font-bold text-gray-900 dark:text-white">${user?.full_name}</h2>
                        <p className="text-sm uppercase tracking-widest text-gray-500">${user?.role}</p>
                    </div>
                    <${Button} variant="danger" onClick=${logout}>
                        <${Icon} name="log-out" size=${18} />
                        Sign Out
                    </${Button}>
                </div>
            </${Card}>
        </div>
    `;
};
