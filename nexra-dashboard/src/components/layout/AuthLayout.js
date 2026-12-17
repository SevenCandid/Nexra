import { html, useState, useEffect, useRef, useMemo, useCallback } from '../../utils/htm.js';
import { Icon, Button, Badge, Card, Modal, Skeleton, Input, Dropdown } from '../ui/index.js';
import { useAuth } from '../../context/index.js';

export const AuthLayout = ({ children, isLogin, loginType, isTransitioning = false }) => {
    const subtitle = isLogin
        ? (loginType === 'master' ? 'Master Control — Restricted Access' : 'Staff Portal — Authenticated Access Only')
        : 'Platform Staff Registration';

    return html`
        <div className="h-[100dvh] w-full bg-white dark:bg-midnight-950 overflow-hidden flex items-center justify-center p-4">
            ${isTransitioning && html`<div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-white/95 dark:bg-midnight-950/95 backdrop-blur-md" role="status" aria-live="polite" aria-label="Loading COFORME"><img src="assets/coforme%20full_dark.png" alt="COFORME" className="relative z-10 h-12 sm:h-14 w-auto object-contain drop-shadow-lg" /><div className="mt-6 flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-primary-500 animate-bounce"></span><span className="h-2 w-2 rounded-full bg-primary-500 animate-bounce [animation-delay:150ms]"></span><span className="h-2 w-2 rounded-full bg-primary-500 animate-bounce [animation-delay:300ms]"></span></div><p className="mt-3 text-xs font-semibold tracking-wide text-gray-500 dark:text-gray-400">Preparing your workspace...</p></div>`}
            <div className="w-full max-w-md space-y-8 animate-pop-in">
                <div className="text-center">
                <img src="assets/coforme%20full_dark.png" className="h-16 w-auto mx-auto mb-4" alt="COFORME" />
                    <h1 className="text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                        COFORME <span className="text-primary-600">Admin</span>
                    </h1>
                    <p className="text-gray-500 dark:text-midnight-400 mt-2">
                        ${subtitle}
                    </p>
                </div>
                <${Card} className="p-8 shadow-2xl relative overflow-hidden">
                    <div className="absolute top-0 left-0 w-full h-1 bg-primary-600"></div>
                    ${children}
                </${Card}>
                <p className="text-center text-xs text-gray-400">
                    Protected by COFORME Security Stack v2.0
                </p>
            </div>
        </div>
    `;
};
