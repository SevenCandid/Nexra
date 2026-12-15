import { html } from './utils/htm.js';
import { AuthProvider } from './contexts/AuthContext.js';
import { ToastProvider, useToast } from './contexts/ToastContext.js';
import { App } from './pages/App.js';

const { createRoot } = window.ReactDOM;

let deferredInstallPrompt = null;
const showInstallPrompt = () => {
    if (!deferredInstallPrompt || document.querySelector('[data-nexra-install-prompt]')) return;
    const dismissedUntil = Number(localStorage.getItem('nexra_install_dismissed_until') || 0);
    if (Date.now() < dismissedUntil) return;
    const banner = document.createElement('aside');
    banner.dataset.nexraInstallPrompt = 'true';
    banner.className = 'fixed bottom-5 left-4 right-4 sm:left-auto sm:right-6 sm:w-[360px] z-[2000] rounded-2xl border border-blue-200 bg-white p-4 text-slate-900 shadow-2xl';
    banner.innerHTML = '<div class="flex items-start gap-3"><div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white font-black">C</div><div class="min-w-0 flex-1"><p class="text-sm font-black">Install COFORME</p><p class="mt-1 text-xs leading-5 text-slate-500">Use the platform like an app for faster access.</p><div class="mt-3 flex gap-2"><button data-install-action="install" class="rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">Install app</button><button data-install-action="dismiss" class="rounded-lg px-3 py-2 text-xs font-bold text-slate-500">Not now</button></div></div><button data-install-action="dismiss" aria-label="Close install prompt" class="text-slate-400">&times;</button></div>';
    document.body.appendChild(banner);
    banner.querySelectorAll('[data-install-action="dismiss"]').forEach((button) => button.addEventListener('click', () => {
        localStorage.setItem('nexra_install_dismissed_until', String(Date.now() + 3 * 24 * 60 * 60 * 1000));
        banner.remove();
    }));
    banner.querySelector('[data-install-action="install"]').addEventListener('click', async () => {
        const promptEvent = deferredInstallPrompt;
        banner.remove();
        deferredInstallPrompt = null;
        await promptEvent.prompt();
        await promptEvent.userChoice;
    });
};
window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    setTimeout(showInstallPrompt, 12000);
});
window.addEventListener('appinstalled', () => document.querySelector('[data-nexra-install-prompt]')?.remove());

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('./service-worker.js', { scope: './' }).catch((error) => {
            console.warn('COFORME PWA registration unavailable:', error);
        });
    });
}

const hideSplashScreen = () => {
    const splash = document.getElementById('splash-screen');
    if (splash) {
        document.body.classList.add('app-ready');
        setTimeout(() => splash.remove(), 500); 
    }
};

const root = createRoot(document.getElementById('root'));
root.render(html`
    <${AuthProvider}>
        <${ToastProvider}>
            <${App} />
        </${ToastProvider}>
    </${AuthProvider}>
`);

// Give the splash screen animation roughly 1s to play out before the app removes it.
setTimeout(() => {
    hideSplashScreen();
}, 1000);
setTimeout(showInstallPrompt, 20000);
