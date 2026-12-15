import apiClient from '../api/client.js';
import { html, useEffect, useState } from '../utils/htm.js';
import { Card, Icon } from '../components/ui/index.js';
import { useToast } from '../context/index.js';

export const ReviewsPage = () => {
    const { showToast } = useToast();
    const [reviews, setReviews] = useState([]);
    const [loading, setLoading] = useState(true);
    const load = () => apiClient.get('/reviews/admin').then(res => setReviews(res.data || [])).catch(() => showToast('Failed to load reviews', 'error')).finally(() => setLoading(false));
    useEffect(() => {
        load();
    }, []);
    const moderate = async (review, status, isPublic = review.is_public, isFeatured = review.is_featured) => {
        try { await apiClient.put(`/reviews/admin/${review.id}`, { status, is_public: isPublic, is_featured: isFeatured }); showToast('Review updated', 'success'); load(); }
        catch (err) { showToast(err.response?.data?.detail || 'Failed to update review', 'error'); }
    };
    return html`
        <div className="space-y-6 p-1 sm:p-2">
            <div><h1 className="text-2xl font-black text-gray-900 dark:text-white">Client Reviews</h1><p className="mt-1 text-sm text-gray-500 dark:text-midnight-400">Moderate client feedback before it appears publicly.</p></div>
            ${loading ? html`<${Card} className="p-8 text-center text-sm text-gray-500">Loading reviews...</${Card}>` : reviews.length === 0 ? html`<${Card} className="p-10 text-center"><${Icon} name="message-circle" size=${42} className="mx-auto mb-3 text-gray-300" /><p className="font-semibold text-gray-500">No reviews yet</p></${Card}>` : html`
                <div className="grid gap-4">${reviews.map(review => html`
                    <${Card} key=${review.id} className="p-5">
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between"><div><div className="flex items-center gap-1 text-amber-400">${[1,2,3,4,5].map(star => html`<span key=${star} className=${star <= review.rating ? '' : 'text-gray-300 dark:text-midnight-700'}>★</span>`)}</div><p className="mt-3 text-sm leading-6 text-gray-700 dark:text-gray-200">“${review.comment}”</p><p className="mt-3 text-xs font-bold text-gray-600 dark:text-gray-300">${review.display_name || 'No public name provided'}${review.role_title ? ` · ${review.role_title}` : ''}</p><p className="mt-1 text-xs text-gray-400">${review.organization_name || 'Organization'} · Account: ${review.user_name || review.user_email || 'Client'} · ${new Date(review.created_at).toLocaleDateString('en-GB')}</p></div><div className="flex flex-wrap items-center gap-2"><span className=${`rounded-full px-3 py-1 text-xs font-bold capitalize ${review.status === 'approved' ? 'bg-emerald-100 text-emerald-700' : review.status === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>${review.status}</span>${review.status !== 'approved' && html`<button onClick=${() => moderate(review, 'approved', review.is_public, false)} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white">Approve</button>`}${review.status === 'approved' && html`<button onClick=${() => moderate(review, 'approved', !review.is_public, review.is_featured)} className="rounded-lg bg-primary-600 px-3 py-2 text-xs font-bold text-white">${review.is_public ? 'Make private' : 'Publish'}</button><button onClick=${() => moderate(review, 'approved', true, !review.is_featured)} className="rounded-lg bg-amber-500 px-3 py-2 text-xs font-bold text-white">${review.is_featured ? 'Unfeature' : 'Feature'}</button>`}<button onClick=${() => moderate(review, 'rejected')} className="rounded-lg border border-red-200 px-3 py-2 text-xs font-bold text-red-600">Reject</button></div></div>
                    </${Card}>
                `)}</div>
            `}
        </div>
    `;
};
