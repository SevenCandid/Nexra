import { html, useState, useEffect } from '../../utils/htm.js';
import { useAuth } from '../../contexts/AuthContext.js';
import apiClient from '../../api/client.js';
import { Sidebar } from './Sidebar.js';
import { Header } from './Header.js';
import { MobileNav } from './MobileNav.js';
import { QuickSendModal } from '../QuickSendModal.js';
import { CompleteProfileModal } from '../CompleteProfileModal.js';
import { ReportBugModal } from '../ReportBugModal.js';
import { AnnouncementBanner } from './AnnouncementBanner.js';
import { SeasonalExperience } from './SeasonalExperience.js';
import { CommandPalette } from '../ui/CommandPalette.js';
import { Icon } from '../ui/Icon.js';
import { FeedbackModal } from '../FeedbackModal.js';
import { BrandAnnouncement } from './BrandAnnouncement.js';

export const DashboardLayout = ({ children, currentPage, onNavigate }) => {
    const { logout } = useAuth();
    const [user, setUser] = useState(null);
    const [balance, setBalance] = useState({ wallet: 0, subscription: 0 });
    const [notifications, setNotifications] = useState([]);
    const [isQuickSendOpen, setIsQuickSendOpen] = useState(false);
    const [isBugReportOpen, setIsBugReportOpen] = useState(false);
    const [isFeedbackOpen, setIsFeedbackOpen] = useState(false);
    const [headerOverride, setHeaderOverride] = useState(null);
    const [isNavVisible, setIsNavVisible] = useState(true);
    const [lastScrollY, setLastScrollY] = useState(0);
    const [maintenanceMode, setMaintenanceMode] = useState(false);
    const [maintenancePointer, setMaintenancePointer] = useState({ x: -100, y: -100, active: false });

    const handleScroll = (e) => {
        const currentScrollY = e.target.scrollTop;
        if (currentScrollY > lastScrollY && currentScrollY > 50) {
            setIsNavVisible(false);
        } else if (currentScrollY < lastScrollY) {
            setIsNavVisible(true);
        }
        setLastScrollY(currentScrollY);
    };

    const fetchUserData = async () => {
        try {
            const res = await apiClient.get('/auth/me');
            setUser(res.data);
            fetchWallet();
            fetchNotifications();
        } catch (err) {
            console.error('Core data fetch failed');
        }
    };

    useEffect(() => {
        apiClient.get('/public/settings').then((res) => setMaintenanceMode(res.data?.maintenance_mode === true)).catch(() => {});
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reducedMotion) return undefined;
        const movePointer = (event) => setMaintenancePointer({ x: event.clientX, y: event.clientY, active: true });
        const moveTouch = (event) => {
            const touch = event.touches?.[0];
            if (touch) setMaintenancePointer({ x: touch.clientX, y: touch.clientY, active: true });
        };
        window.addEventListener('pointermove', movePointer, { passive: true });
        window.addEventListener('touchmove', moveTouch, { passive: true });
        const handleOverride = (e) => setHeaderOverride(e.detail);
        window.addEventListener('nexra:header-override', handleOverride);
        return () => {
            window.removeEventListener('pointermove', movePointer);
            window.removeEventListener('touchmove', moveTouch);
            window.removeEventListener('nexra:header-override', handleOverride);
        };
    }, []);

    useEffect(() => {
        fetchUserData();
        const interval = setInterval(fetchUserData, 60000); // Slower fallback refresh (1m)
        
        // WebSocket Connection for Real-time Updates
        const token = localStorage.getItem('access_token');
        if (token) {
            const apiBase = window.__NEXRA_API_URL__ || 'https://nexra-api.onrender.com';
            const wsBase = apiBase.replace(/^https/, 'wss').replace(/^http/, 'ws');
            let socket;
            let reconnectTimer;
            let reconnectDelay = 2000;
            let disposed = false;
            const connectSocket = () => {
                if (disposed) return;
                socket = new WebSocket(`${wsBase}/ws/${token}`);
                socket.onopen = () => { reconnectDelay = 2000; console.log('COFORME Pulse Connected'); };
                socket.onclose = () => {
                    if (!disposed) {
                        reconnectTimer = setTimeout(connectSocket, reconnectDelay);
                        reconnectDelay = Math.min(reconnectDelay * 2, 30000);
                    }
                };
                socket.onerror = () => socket.close();
            };
            connectSocket();
            socket.onmessage = (event) => {
                try {
                    const msg = JSON.parse(event.data);
                    if (['message_updated', 'plan_updated', 'balance_updated'].includes(msg.type)) {
                        fetchUserData();
                        // Broadcast to child pages
                        window.dispatchEvent(new CustomEvent('nexra:update', { detail: msg }));
                    }
                } catch (e) { console.warn('COFORME Pulse message ignored:', e); }
            };
            return () => {
                disposed = true;
                clearInterval(interval);
                clearTimeout(reconnectTimer);
                socket?.close();
            };
        }

        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        if (!user) return;
        const dismissedUntil = Number(localStorage.getItem('nexra_feedback_dismissed_until') || 0);
        if (dismissedUntil > Date.now()) return;
        const timer = setTimeout(() => setIsFeedbackOpen(true), 5000);
        return () => clearTimeout(timer);
    }, [user]);

    const fetchWallet = async () => {
        try {
            const res = await apiClient.get('/billing/balance');
            setBalance({ 
                wallet: res.data.balance,
                subscription: res.data.subscription_credits 
            });
        } catch (error) {
            console.error('Wallet fetch failed');
        }
    };

    const fetchNotifications = async () => {
        try {
            const res = await apiClient.get('/notifications');
            setNotifications(res.data);
        } catch (error) {
            console.error('Notifications fetch failed');
        }
    };

    const handleMarkRead = async (id) => {
        try {
            await apiClient.post(`/notifications/${id}/read`);
            fetchNotifications();
        } catch (error) {
            console.error('Failed to mark as read');
        }
    };

    const handleMarkAllRead = async () => {
        try {
            await apiClient.post('/notifications/read-all');
            fetchNotifications();
        } catch (error) {
            console.error('Failed to mark all as read');
        }
    };

    const pageInfo = {
        dashboard: { title: 'Pulse', subtitle: `Welcome back, ${user?.full_name?.split(' ')[0] || user?.full_name || 'User'}. Here is your overview.` },
        campaigns: { title: 'Campaigns', subtitle: 'Manage your SMS campaigns' },
        'campaigns/create': { title: 'Create Campaign', subtitle: 'Set up your new SMS broadcast' },
        contacts: { title: 'Contacts', subtitle: 'Manage your audience' },
        messages: { title: 'Message History', subtitle: 'Track your sent and received SMS' },
        pricing: { title: 'Wallet & Credits', subtitle: 'Manage your balance and view transaction history' },
        settings: { title: 'Settings', subtitle: 'Manage your account and preferences' },
        'sender-ids': { title: 'Sender IDs', subtitle: 'Manage your verified sending names' },
        'sender-ids-verify': { title: 'Sender ID Verification', subtitle: 'Upload supporting documents for review' },
        templates: { title: 'Templates', subtitle: 'Manage your reusable message templates' },
        help: { title: 'Help Center', subtitle: 'Everything you need to know about COFORME' },
        'api-docs': { title: 'Developer API', subtitle: 'Integrate COFORME into your own applications' },
        'admin-reports': { title: 'Business Overview', subtitle: 'Platform-wide financial health and metrics' },
        'admin-transactions': { title: 'Transaction Ledger', subtitle: 'All Paystack payments and admin-credited transactions' },
        review: { title: 'Review COFORME', subtitle: 'Share your experience with the platform' },
    };

    const routeKey = currentPage === 'sender-ids' && window.location.hash.includes('/verify/')
        ? 'sender-ids-verify'
        : currentPage;
    const baseInfo = pageInfo[routeKey] || { title: 'Pulse', subtitle: '' };
    
    const title = headerOverride?.title || baseInfo.title;
    const subtitle = headerOverride?.subtitle !== undefined ? headerOverride.subtitle : baseInfo.subtitle;
    const onBack = headerOverride?.onBack;

    const isAdmin = user?.role === 'superadmin' || user?.role === 'staff';

    return html`
        <div className="flex flex-col h-[100dvh] overflow-hidden bg-[#f8fafc] dark:bg-midnight-950 transition-colors">
            ${maintenanceMode && !isAdmin && html`<div className="pointer-events-none fixed z-[110] transition-opacity duration-300" style=${{ left: `${maintenancePointer.x}px`, top: `${maintenancePointer.y}px`, opacity: maintenancePointer.active ? 1 : 0 }}><span className="absolute -left-16 top-1/2 h-px w-16 origin-right -rotate-12 bg-gradient-to-l from-[#8db1ff]/70 to-transparent"></span><span className="absolute -left-11 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-[#5eead4]/80 shadow-[0_0_16px_5px_rgba(94,234,212,.45)] transition-transform duration-300" style=${{ transform: 'translate(-18px, -50%) scale(.65)' }}></span><span className="absolute -left-7 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-[#8db1ff]/80 shadow-[0_0_18px_5px_rgba(141,177,255,.4)] transition-transform duration-200" style=${{ transform: 'translate(-10px, -50%) scale(.8)' }}></span><span className="absolute -left-3 top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border border-[#ffc129]/70 bg-[#ffc129]/20 shadow-[0_0_20px_6px_rgba(255,193,41,.3)] transition-transform duration-150" style=${{ transform: 'translate(-4px, -50%) scale(.9)' }}></span><div className="-ml-4 -mt-4 h-8 w-8 rounded-full border border-[#ffc129]/80 bg-[#2453d4]/30 shadow-[0_0_30px_10px_rgba(37,83,212,.3)]"></div><span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-[#ffc129] shadow-[0_0_16px_5px_rgba(255,193,41,.6)]"></span><span className="absolute -bottom-1 -left-1 h-1.5 w-1.5 rounded-full bg-[#5eead4]"></span><span className="absolute -left-20 -top-8 h-10 w-10 rounded-full border border-[#5eead4]/30 animate-ping"></span></div>`}
            ${maintenanceMode && !isAdmin && html`<div className="fixed inset-0 z-[100] min-h-[100dvh] overflow-hidden bg-[#071323] text-white"><div className="absolute inset-0 bg-[radial-gradient(circle_at_18%_15%,rgba(37,83,212,.34),transparent_32%),radial-gradient(circle_at_82%_78%,rgba(255,193,41,.16),transparent_28%)]"></div><div className="absolute left-[8%] top-[18%] h-2 w-2 rounded-full bg-[#ffc129] shadow-[0_0_22px_8px_rgba(255,193,41,.25)] animate-pulse"></div><div className="absolute right-[15%] top-[28%] h-1.5 w-1.5 rounded-full bg-[#5eead4] shadow-[0_0_18px_6px_rgba(94,234,212,.22)] animate-ping"></div><div className="absolute bottom-[20%] left-[20%] h-1.5 w-1.5 rounded-full bg-[#8db1ff] animate-pulse"></div><div className="relative flex min-h-[100dvh] items-center justify-center px-6 py-12"><div className="w-full max-w-2xl text-center"><div className="mb-10 flex justify-center"><div className="relative flex h-28 w-28 items-center justify-center rounded-[2rem] border border-white/15 bg-white/10 shadow-[0_20px_80px_rgba(37,83,212,.35)] backdrop-blur-xl"><img src="assets/coforme%20icon.png" alt="COFORME" className="h-20 w-20 rounded-2xl object-contain" /><span className="absolute -inset-3 rounded-[2.4rem] border border-[#8db1ff]/30 animate-[spin_8s_linear_infinite]"></span><span className="absolute -inset-7 rounded-[3rem] border border-dashed border-[#ffc129]/25 animate-[spin_14s_linear_infinite_reverse]"></span></div></div><p className="mb-4 text-xs font-black uppercase tracking-[.35em] text-[#ffc129]">A quick upgrade in progress</p><h1 className="text-4xl font-black tracking-tight sm:text-6xl">We’ll be right back.</h1><p className="mx-auto mt-5 max-w-lg text-base leading-7 text-blue-100/75 sm:text-lg">COFORME is getting a little better behind the scenes. Your account, messages, contacts, and wallet are safe while we make these improvements.</p><div className="mx-auto mt-10 flex max-w-sm items-center gap-3 rounded-full border border-white/10 bg-white/[.06] px-5 py-3 text-left backdrop-blur-md"><span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#5eead4] opacity-75"></span><span className="relative inline-flex h-3 w-3 rounded-full bg-[#5eead4]"></span></span><span className="text-sm font-semibold text-blue-50">Preparing a smoother experience for you</span></div><div className="mt-12 flex justify-center gap-2"><span className="h-2 w-2 rounded-full bg-[#ffc129] animate-bounce"></span><span className="h-2 w-2 rounded-full bg-[#8db1ff] animate-bounce [animation-delay:150ms]"></span><span className="h-2 w-2 rounded-full bg-[#5eead4] animate-bounce [animation-delay:300ms]"></span></div></div></div></div>`}
            <${SeasonalExperience} />
            <${BrandAnnouncement} />
            <${AnnouncementBanner} />
            <div className="flex-1 flex min-h-0 relative">
                <${Sidebar} currentPage=${currentPage} onNavigate=${onNavigate} onReportIssue=${() => setIsBugReportOpen(true)} />

                <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
                    <${Header} 
                    user=${user} 
                    balance=${balance.wallet} 
                    onLogout=${logout} 
                    title=${title} 
                    subtitle=${subtitle} 
                    onBack=${onBack}
                    onQuickSend=${() => setIsQuickSendOpen(true)}
                    notifications=${notifications}
                    onMarkRead=${handleMarkRead}
                    onMarkAllRead=${handleMarkAllRead}
                    onReportIssue=${() => setIsBugReportOpen(true)}
                    isVisible=${isNavVisible}
                />
                
                <main 
                    className="flex-1 p-4 lg:p-6 pb-28 lg:pb-6 pt-20 lg:pt-4 overflow-y-auto custom-scrollbar"
                    onScroll=${handleScroll}
                >
                    <div className="mb-4 lg:hidden">
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                                ${onBack && html`
                                    <button onClick=${onBack} className="p-2 -ml-2 text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-midnight-800 rounded-xl transition-colors shrink-0">
                                        <${Icon} name="arrow-left" size=${24} />
                                    </button>
                                `}
                                <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white truncate leading-tight tracking-tight">${title}</h1>
                            </div>
                            ${currentPage === 'dashboard' && html`
                                <button 
                                    onClick=${() => setIsQuickSendOpen(true)}
                                    className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/30 dark:text-primary-400 font-bold text-[11px] sm:text-xs shrink-0 hover:bg-primary-200 dark:hover:bg-primary-900/50 transition-colors shadow-sm"
                                >
                                    <${Icon} name="zap" size=${14} />
                                    Quick Send
                                </button>
                            `}
                        </div>
                        ${subtitle && html`
                            <p className="text-gray-500 dark:text-midnight-400 mt-1 sm:mt-1.5 text-xs sm:text-sm font-medium pr-2 w-full break-words truncate">${subtitle}</p>
                        `}
                    </div>

                    ${children}

                    <footer className="mt-8 pt-6 border-t border-gray-200 dark:border-midnight-800 flex justify-center pb-4">
                        <p className="text-sm text-gray-500 dark:text-midnight-400">
                            Powered by <a href="https://veroseven.netlify.app" target="_blank" rel="noopener noreferrer" className="font-semibold text-primary-600 dark:text-primary-500 hover:text-orange-500 dark:hover:text-orange-400 transition-colors">VeroSeven</a>
                        </p>
                    </footer>
                </main>

                <${MobileNav} currentPage=${currentPage} onNavigate=${onNavigate} onReportIssue=${() => setIsBugReportOpen(true)} isVisible=${isNavVisible} />

                <${QuickSendModal} 
                    isOpen=${isQuickSendOpen} 
                    onClose=${() => setIsQuickSendOpen(false)} 
                    user=${user}
                    onSent=${() => {
                        window.dispatchEvent(new CustomEvent('nexra:update', { detail: { type: 'message_updated' } }));
                        fetchWallet();
                        fetchNotifications();
                    }}
                />

                <${CompleteProfileModal}
                    user=${user}
                    onComplete=${() => {
                        fetchUserData();
                    }}
                />

                <${ReportBugModal}
                    isOpen=${isBugReportOpen}
                    onClose=${() => setIsBugReportOpen(false)}
                />

                <${FeedbackModal}
                    isOpen=${isFeedbackOpen}
                    onClose=${() => setIsFeedbackOpen(false)}
                    onSubmitted=${() => setIsFeedbackOpen(false)}
                />

                <${CommandPalette} />
            </div>
        </div>
    </div>
    `;
};
