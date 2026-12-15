import { html, useEffect, useState } from '../utils/htm.js';
import { Icon } from './ui/Icon.js';
import apiClient from '../api/client.js';

const ornaments = [
    { left: '18%', top: '24%', color: 'bg-amber-300', delay: '0s' },
    { left: '44%', top: '43%', color: 'bg-rose-400', delay: '-1.2s' },
    { left: '67%', top: '27%', color: 'bg-emerald-300', delay: '-2.1s' },
    { left: '76%', top: '63%', color: 'bg-amber-200', delay: '-.6s' },
];

export const HolidayHero = () => {
    const [enabled, setEnabled] = useState(true);

    useEffect(() => {
        apiClient.get('/public/settings')
            .then((response) => setEnabled(response.data?.seasonal_experience !== false))
            .catch(() => {});
    }, []);

    if (!enabled) return null;

    return html`
    <div className="nexra-holiday-hero relative overflow-hidden rounded-[1.5rem] sm:rounded-[1.75rem] border border-emerald-300/20 dark:border-emerald-200/10 shadow-xl shadow-emerald-950/10 min-h-[184px] sm:min-h-[210px]">
        <style>
            ${`@keyframes nexra-hero-glow {
                0%, 100% { transform: translate3d(0, 0, 0) scale(1); opacity: .6; }
                50% { transform: translate3d(-12px, 8px, 0) scale(1.08); opacity: .9; }
            }
            @keyframes nexra-light-pulse {
                0%, 100% { opacity: .45; transform: scale(.88); }
                50% { opacity: 1; transform: scale(1.15); }
            }
            @keyframes nexra-tree-sway {
                0%, 100% { transform: rotate(-1deg); }
                50% { transform: rotate(1deg); }
            }
            .nexra-hero-glow { animation: nexra-hero-glow 7s ease-in-out infinite; }
            .nexra-light { animation: nexra-light-pulse 2.4s ease-in-out infinite; animation-delay: var(--light-delay); }
            .nexra-tree { animation: nexra-tree-sway 5s ease-in-out infinite; transform-origin: 50% 100%; }
            @media (max-width: 639px) {
                .nexra-holiday-art { opacity: .24; right: -1.6rem; top: 1.15rem; transform: scale(.72); transform-origin: top right; }
                .nexra-holiday-copy { max-width: 88%; }
            }
            @media (prefers-reduced-motion: reduce) {
                .nexra-hero-glow, .nexra-light, .nexra-tree { animation: none; }
            }`}
        </style>

        <div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_20%,rgba(255,255,255,.18),transparent_28%),linear-gradient(115deg,#082f28_0%,#0f513c_48%,#721c37_100%)]"></div>
        <div className="nexra-hero-glow absolute -right-16 -top-24 h-72 w-72 rounded-full bg-amber-300/25 blur-3xl"></div>
        <div className="absolute -bottom-24 -left-10 h-48 w-72 rounded-full bg-rose-400/15 blur-3xl"></div>

        <div className="relative z-10 flex min-h-[184px] sm:min-h-[210px] items-center gap-4 px-4 py-5 sm:justify-between sm:px-8 sm:py-7">
            <div className="nexra-holiday-copy relative z-10 max-w-[88%] sm:max-w-[58%]">
                <div className="mb-2.5 flex items-center gap-2 text-amber-200 sm:mb-3">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/15 ring-1 ring-white/20">
                        <${Icon} name="sparkles" size=${14} />
                    </span>
                    <span className="text-[9px] font-black uppercase tracking-[0.28em]">COFORME Holiday Season</span>
                </div>
                <h2 className="max-w-md text-[1.35rem] font-black leading-[1.05] tracking-tight text-white sm:text-3xl">Make every message feel like a gift.</h2>
                <p className="mt-2 max-w-sm text-[10px] leading-relaxed text-emerald-50/75 sm:text-sm">Reach your customers with a little extra warmth this festive season.</p>
                <div className="mt-3 flex flex-wrap gap-2 sm:mt-4">
                    <a href="#/campaigns/create" className="inline-flex items-center gap-1.5 rounded-xl bg-amber-300 px-2.5 py-2 text-[9px] font-black uppercase tracking-wider text-emerald-950 shadow-lg shadow-amber-950/20 transition-transform hover:-translate-y-0.5 sm:px-3 sm:text-[10px]">
                        <${Icon} name="send" size=${13} />
                        Create campaign
                    </a>
                    <a href="#/pricing" className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-2.5 py-2 text-[9px] font-black uppercase tracking-wider text-white ring-1 ring-white/20 transition-colors hover:bg-white/20 sm:px-3 sm:text-[10px]">
                        View wallet
                    </a>
                </div>
            </div>

            <div className="nexra-holiday-art pointer-events-none absolute right-0 top-0 h-44 w-44 shrink-0 sm:relative sm:right-auto sm:top-auto sm:block sm:h-44 sm:w-44">
                <div className="absolute right-0 top-2 h-36 w-36 rounded-full border border-amber-200/30 bg-white/5 shadow-[0_0_60px_rgba(253,230,138,.18)]"></div>
                <div className="absolute right-10 top-1 text-amber-200/80"><${Icon} name="snowflake" size=${22} /></div>
                <div className="nexra-tree absolute bottom-1 right-8 text-emerald-100 drop-shadow-[0_10px_20px_rgba(0,0,0,.25)]">
                    <${Icon} name="tree-pine" size=${126} strokeWidth=${1.2} />
                </div>
                ${ornaments.map((ornament) => html`
                    <span
                        key=${ornament.left}
                        className=${`nexra-light absolute h-3.5 w-3.5 rounded-full ${ornament.color} shadow-[0_0_14px_currentColor]`}
                        style=${{ left: ornament.left, top: ornament.top, '--light-delay': ornament.delay }}
                    ></span>
                `)}
                <div className="absolute bottom-3 right-1 flex h-11 w-12 rotate-[-7deg] items-center justify-center rounded-lg bg-rose-400 text-white shadow-lg shadow-rose-950/30">
                    <${Icon} name="gift" size=${25} />
                </div>
            </div>
        </div>
    </div>
`;
};
