import apiClient from '../api/client.js';
import { html, useEffect, useState } from '../utils/htm.js';
import { Card, Icon } from '../components/ui/index.js';

export const ReviewPage = () => {
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [roleTitle, setRoleTitle] = useState('');
    const [isPublic, setIsPublic] = useState(true);
    const [featured, setFeatured] = useState([]);
    const [submitted, setSubmitted] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        apiClient.get('/reviews/featured')
            .then(res => setFeatured(res.data || []))
            .catch(() => {});
    }, []);

    useEffect(() => {
        const root = document.querySelector('[data-review-page]');
        if (!root) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const textNodes = [];
        while (walker.nextNode()) textNodes.push(walker.currentNode);
        textNodes.forEach((node) => {
            node.nodeValue = node.nodeValue.replaceAll('NEXRA', 'COFORME').replaceAll('Nexra', 'Coforme');
        });
    }, []);

    const submit = async (event) => {
        event.preventDefault();
        if (!rating || comment.trim().length < 2) { setError('Please choose a rating and share a short experience.'); return; }
        setSaving(true); setError('');
        try { await apiClient.post('/reviews', { rating, comment: comment.trim(), display_name: displayName.trim() || null, role_title: roleTitle.trim() || null, is_public: isPublic }); setSubmitted(true); }
        catch (err) { setError(err.response?.data?.detail || 'We could not submit your review.'); }
        finally { setSaving(false); }
    };

    return html`
        <div data-review-page="true" className="mx-auto max-w-5xl space-y-8 pb-8">
            <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-primary-700 via-primary-600 to-cyan-600 p-6 text-white shadow-xl sm:p-10"><div className="relative max-w-2xl"><span className="text-xs font-black uppercase tracking-[.25em] text-primary-100">Your voice shapes COFORME</span><h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">Tell us about your experience.</h1><p className="mt-3 text-sm leading-7 text-primary-50 sm:text-base">Share a sentence or two about how COFORME helps your business communicate. Your feedback helps us keep improving.</p></div></section>
            <div className="grid gap-6 lg:grid-cols-[1.05fr_.95fr]"><${Card} className="p-5 sm:p-7">${submitted ? html`<div className="py-10 text-center"><div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 text-emerald-600"><${Icon} name="check" size=${30} /></div><h2 className="mt-5 text-xl font-black text-gray-900 dark:text-white">Thank you for sharing.</h2><p className="mt-2 text-sm leading-6 text-gray-500">Your review has been sent for approval.</p></div>` : html`<form onSubmit=${submit} className="space-y-5"><div><h2 className="text-lg font-black text-gray-900 dark:text-white">Leave a review</h2><p className="mt-1 text-sm text-gray-500">How would you rate NEXRA?</p></div><div className="flex gap-2">${[1,2,3,4,5].map(value => html`<button key=${value} type="button" onClick=${() => setRating(value)} className=${`text-4xl transition-transform hover:scale-110 ${value <= rating ? 'text-amber-400' : 'text-gray-300 dark:text-midnight-700'}`} aria-label=${`${value} stars`}>★</button>`)}</div><div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-bold text-gray-700 dark:text-gray-200">Display name<input required maxLength="120" value=${displayName} onInput=${e => setDisplayName(e.target.value)} placeholder="e.g. Ama Mensah" className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm font-normal outline-none focus:border-primary-500 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label><label className="block text-sm font-bold text-gray-700 dark:text-gray-200">Role or title<span className="ml-1 text-xs font-normal text-gray-400">optional</span><input maxLength="120" value=${roleTitle} onInput=${e => setRoleTitle(e.target.value)} placeholder="e.g. Operations Manager" className="mt-2 w-full rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm font-normal outline-none focus:border-primary-500 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white" /></label></div><label className="block text-sm font-bold text-gray-700 dark:text-gray-200">Your experience<textarea required maxLength="500" rows="6" value=${comment} onInput=${e => setComment(e.target.value)} placeholder="For example: NEXRA makes it easy for us to reach customers quickly..." className="mt-2 w-full resize-none rounded-2xl border border-gray-200 bg-gray-50 p-4 text-sm font-normal outline-none focus:border-primary-500 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"></textarea><span className="mt-1 block text-right text-[11px] font-normal text-gray-400">${comment.length}/500</span></label><label className="flex items-start gap-2 text-xs font-normal text-gray-500"><input type="checkbox" checked=${isPublic} onChange=${e => setIsPublic(e.target.checked)} className="mt-0.5 rounded border-gray-300 text-primary-600" />I’m happy for NEXRA to consider this testimonial for public use after approval.</label>${error && html`<p className="text-sm font-semibold text-red-500">${error}</p>`}<button disabled=${saving} className="w-full rounded-xl bg-primary-600 px-5 py-3 text-sm font-black text-white">${saving ? 'Submitting...' : 'Submit review'}</button></form>`}</${Card}><div className="space-y-4"><div><h2 className="text-lg font-black text-gray-900 dark:text-white">What clients are saying</h2><p className="mt-1 text-sm text-gray-500">Approved testimonials from the NEXRA community.</p></div>${featured.length === 0 ? html`<${Card} className="p-6 text-sm text-gray-500">Be one of the first clients to share your experience.</${Card}>` : featured.map((review, index) => html`<${Card} key=${index} className="p-5"><div className="flex gap-1 text-amber-400">${[1,2,3,4,5].map(star => html`<span key=${star} className=${star <= review.rating ? '' : 'text-gray-300'}>★</span>`)}</div><p className="mt-3 text-sm leading-6 text-gray-600 dark:text-gray-300">“${review.comment}”</p><p className="mt-3 text-xs font-bold text-gray-500">${review.display_name || 'Verified NEXRA Client'}${review.role_title ? ` · ${review.role_title}` : ''}</p></${Card}>`)}</div></div>
        </div>
    `;
};
