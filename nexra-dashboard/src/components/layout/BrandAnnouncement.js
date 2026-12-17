import { html, useState } from '../../utils/htm.js';
import { Icon } from '../ui/Icon.js';

const SESSION_KEY = 'coforme_login_session';

const getDismissKey = () => {
    try {
        let sessionId = window.sessionStorage.getItem(SESSION_KEY);
        if (!sessionId) {
            sessionId = window.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
            window.sessionStorage.setItem(SESSION_KEY, sessionId);
        }
        return `coforme_brand_announcement_dismissed:${sessionId}`;
    } catch (_) {
        return 'coforme_brand_announcement_dismissed';
    }
};

export const BrandAnnouncement = () => {
    const dismissKey = getDismissKey();
    const [dismissed, setDismissed] = useState(() => {
        try {
            return window.sessionStorage.getItem(getDismissKey()) === 'true';
        } catch (_) {
            return false;
        }
    });
    const [expanded, setExpanded] = useState(false);

    if (dismissed) return null;

    const dismiss = () => {
        try { window.sessionStorage.setItem(dismissKey, 'true'); } catch (_) {}
        setDismissed(true);
    };

    return html`
        <div className="relative z-[49] border-b border-blue-200/70 bg-gradient-to-r from-blue-50 via-white to-cyan-50 px-3 py-2 text-slate-700 shadow-sm dark:border-blue-900/50 dark:from-slate-950 dark:via-midnight-900 dark:to-blue-950/50 dark:text-blue-100">
            <div className="mx-auto flex max-w-[1400px] items-center gap-2.5 text-[11px] leading-4 sm:gap-3 sm:text-xs">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm dark:bg-blue-500" aria-hidden="true">
                    <${Icon} name="sparkles" size=${13} />
                </div>
                <p className=${`min-w-0 flex-1 ${expanded ? 'whitespace-normal' : 'truncate sm:whitespace-normal sm:line-clamp-2'}`}>
                    <strong className="font-black text-slate-900 dark:text-white">We have a new name.</strong>
                    <span className="ml-1"><strong className="font-black text-blue-700 dark:text-blue-300">COFORME</strong> is our new identity, with the same platform, services, and commitment to keeping you connected.</span>
                </p>
                ${!expanded && html`
                    <button type="button" onClick=${() => setExpanded(true)} className="shrink-0 text-[10px] font-black text-blue-700 underline underline-offset-2 sm:hidden dark:text-blue-300">
                        Read more
                    </button>
                `}
                ${expanded && html`
                    <button type="button" onClick=${dismiss} className="shrink-0 rounded-full p-1 text-slate-400 transition hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white" aria-label="Dismiss Coforme announcement">
                        <${Icon} name="x" size=${14} />
                    </button>
                `}
                ${!expanded && html`
                    <button type="button" onClick=${dismiss} className="hidden shrink-0 rounded-full p-1 text-slate-400 transition hover:bg-black/5 hover:text-slate-700 dark:hover:bg-white/10 dark:hover:text-white sm:block" aria-label="Dismiss Coforme announcement">
                    <${Icon} name="x" size=${14} />
                    </button>
                `}
            </div>
        </div>
    `;
};
