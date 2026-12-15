import apiClient from '../api/client.js';
import { html, useState } from '../utils/htm.js';
import { Modal } from './ui/Modal.js';

export const FeedbackModal = ({ isOpen, onClose, onSubmitted }) => {
    const [rating, setRating] = useState(0);
    const [comment, setComment] = useState('');
    const [isPublic, setIsPublic] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const close = () => {
        localStorage.setItem('nexra_feedback_dismissed_until', String(Date.now() + 30 * 24 * 60 * 60 * 1000));
        onClose();
    };

    const submit = async (event) => {
        event.preventDefault();
        if (!rating || comment.trim().length < 2) { setError('Please choose a rating and add a short comment.'); return; }
        setSaving(true); setError('');
        try {
            await apiClient.post('/reviews', { rating, comment: comment.trim(), is_public: isPublic });
            localStorage.setItem('nexra_feedback_dismissed_until', String(Date.now() + 180 * 24 * 60 * 60 * 1000));
            onSubmitted?.(); onClose();
        } catch (err) { setError(err.response?.data?.detail || 'We could not submit your feedback.'); }
        finally { setSaving(false); }
    };

    return html`
        <${Modal} isOpen=${isOpen} onClose=${close} title="How is COFORME working for you?">
            <form onSubmit=${submit} className="space-y-5">
                <p className="text-sm leading-relaxed text-gray-500 dark:text-midnight-400">Your honest feedback helps us make sending SMS simpler and more reliable.</p>
                <div><p className="mb-2 text-sm font-bold text-gray-700 dark:text-gray-200">Your rating</p><div className="flex gap-2" role="radiogroup" aria-label="Rating">${[1,2,3,4,5].map(value => html`<button key=${value} type="button" onClick=${() => setRating(value)} className=${`text-3xl transition-transform hover:scale-110 ${value <= rating ? 'text-amber-400' : 'text-gray-300 dark:text-midnight-700'}`} aria-label=${`${value} star${value > 1 ? 's' : ''}`}>★</button>`)}</div></div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-200">Tell us in a sentence or two<textarea required maxLength="500" rows="4" value=${comment} onInput=${e => setComment(e.target.value)} placeholder="What has your experience been like?" className="mt-2 w-full resize-none rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm font-normal outline-none focus:border-primary-500 dark:border-midnight-700 dark:bg-midnight-900 dark:text-white"></textarea><span className="mt-1 block text-right text-[11px] font-normal text-gray-400">${comment.length}/500</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-500 dark:text-midnight-400"><input type="checkbox" checked=${isPublic} onChange=${e => setIsPublic(e.target.checked)} className="mt-0.5 rounded border-gray-300 text-primary-600" />Allow COFORME to feature this review publicly after approval.</label>
                ${error && html`<p className="text-sm font-semibold text-red-500">${error}</p>`}
                <div className="flex items-center justify-between border-t border-gray-100 pt-4 dark:border-midnight-800"><button type="button" onClick=${close} className="text-sm font-semibold text-gray-500">Not now</button><button disabled=${saving} className="rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-white">${saving ? 'Sending...' : 'Share feedback'}</button></div>
            </form>
        </${Modal}>
    `;
};
