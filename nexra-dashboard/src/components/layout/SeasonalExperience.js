import { html, useEffect, useState } from '../../utils/htm.js';
import apiClient from '../../api/client.js';

const snowflakes = [
    { left: '4%', size: 9, delay: '-2s', duration: '12s', opacity: 0.42 },
    { left: '12%', size: 7, delay: '-7s', duration: '15s', opacity: 0.28 },
    { left: '23%', size: 11, delay: '-4s', duration: '14s', opacity: 0.34 },
    { left: '37%', size: 8, delay: '-10s', duration: '17s', opacity: 0.32 },
    { left: '51%', size: 10, delay: '-1s', duration: '13s', opacity: 0.3 },
    { left: '64%', size: 7, delay: '-8s', duration: '16s', opacity: 0.4 },
    { left: '76%', size: 12, delay: '-5s', duration: '18s', opacity: 0.26 },
    { left: '88%', size: 8, delay: '-12s', duration: '14s', opacity: 0.36 },
    { left: '96%', size: 6, delay: '-3s', duration: '16s', opacity: 0.3 },
];

export const SeasonalExperience = () => {
    const [enabled, setEnabled] = useState(true);
    const month = new Date().getMonth();
    const isFestiveSeason = month === 10 || month === 11 || month === 0;

    useEffect(() => {
        apiClient.get('/public/settings')
            .then((response) => setEnabled(response.data?.seasonal_experience !== false))
            .catch(() => {});
    }, []);

    if (!isFestiveSeason || !enabled) return null;

    return html`
        <div className="contents">
            <style>
                ${`@keyframes nexra-snowfall {
                    0% { transform: translate3d(0, -12vh, 0) rotate(0deg); opacity: 0; }
                    12% { opacity: var(--flake-opacity); }
                    88% { opacity: var(--flake-opacity); }
                    100% { transform: translate3d(36px, 112vh, 0) rotate(180deg); opacity: 0; }
                }
                @keyframes nexra-festive-glow {
                    0%, 100% { opacity: .48; transform: scaleX(.92); }
                    50% { opacity: .9; transform: scaleX(1); }
                }
                .nexra-snowflake {
                    position: absolute;
                    top: 0;
                    color: #dbeafe;
                    text-shadow: 0 0 12px rgba(147, 197, 253, .7);
                    animation: nexra-snowfall var(--flake-duration) linear var(--flake-delay) infinite;
                    will-change: transform, opacity;
                }
                @media (max-width: 639px) {
                    .nexra-snowflake { font-size: 7px !important; opacity: .22 !important; }
                    .nexra-snowflake:nth-child(even) { display: none; }
                }
                .dark .nexra-snowflake { color: #bfdbfe; text-shadow: 0 0 14px rgba(96, 165, 250, .8); }
                .nexra-festive-glow { animation: nexra-festive-glow 4s ease-in-out infinite; }
                @media (prefers-reduced-motion: reduce) {
                    .nexra-snowflake, .nexra-festive-glow { animation: none; }
                    .nexra-snowflake { opacity: .35; }
                }
            `}
            </style>
            <div className="fixed inset-0 z-[5] overflow-hidden pointer-events-none" aria-hidden="true">
                ${snowflakes.map((flake, index) => html`
                    <span
                        key=${index}
                        className="nexra-snowflake"
                        style=${{
                            left: flake.left,
                            fontSize: `${flake.size}px`,
                            '--flake-delay': flake.delay,
                            '--flake-duration': flake.duration,
                            '--flake-opacity': flake.opacity,
                        }}
                    >
                        ❄
                    </span>
                `)}
            </div>
            <div className="fixed top-0 left-0 right-0 z-[45] h-1 pointer-events-none bg-gradient-to-r from-rose-500 via-amber-300 to-emerald-500 opacity-80 nexra-festive-glow" aria-hidden="true"></div>
            <div className="fixed bottom-0 left-0 right-0 z-[45] h-1 pointer-events-none bg-gradient-to-r from-emerald-500 via-amber-300 to-rose-500 opacity-70 nexra-festive-glow" aria-hidden="true"></div>
            <div className="fixed top-0 bottom-0 left-0 z-[45] w-1 pointer-events-none bg-gradient-to-b from-rose-500 via-amber-300 to-emerald-500 opacity-70 nexra-festive-glow" aria-hidden="true"></div>
            <div className="fixed top-0 bottom-0 right-0 z-[45] w-1 pointer-events-none bg-gradient-to-b from-emerald-500 via-amber-300 to-rose-500 opacity-70 nexra-festive-glow" aria-hidden="true"></div>
        </div>
    `;
};
