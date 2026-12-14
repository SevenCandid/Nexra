import { html } from '../../utils/htm.js';
import { Icon } from '../ui/Icon.js';

export const MobileNav = ({ currentPage, onNavigate, onReportIssue, isVisible = true }) => {
    const handleReportIssue = () => {
        if (typeof onReportIssue === 'function') onReportIssue();
    };
    const navItems = [
        { id: 'dashboard', label: 'Pulse', icon: 'home' },
        { id: 'campaigns', label: 'Campaigns', icon: 'send' },
        { id: 'contacts', label: 'Contacts', icon: 'users' },
        { id: 'sender-ids', label: 'Sender ID', icon: 'pen-tool' },
        { id: 'messages', label: 'Messages', icon: 'message-square' },
        { id: 'review', label: 'Review', icon: 'star', isReview: true }
    ];

    return html`
        <nav className=${`fixed left-1/2 w-[95%] max-w-sm glass rounded-2xl lg:hidden z-40 shadow-2xl transition-all duration-300 transform -translate-x-1/2 ${isVisible ? 'bottom-4 opacity-100 translate-y-0' : 'bottom-4 opacity-0 translate-y-[150%]'}`}>
            <div className="flex justify-around p-1 overflow-x-auto no-scrollbar">
                ${navItems.map((item) => html`
                    <button
                        key=${item.id}
                        onClick=${() => onNavigate(item.id)}
                        className="flex-1 min-w-[3.5rem] flex flex-col items-center py-1.5 rounded-xl transition-all ${item.isReview ? 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20' : currentPage === item.id ? 'text-primary-600 dark:text-primary-400 bg-primary-50/50 dark:bg-primary-900/20 shadow-sm' : 'text-gray-500 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-midnight-900/30'}"
                    >
                        <${Icon} name=${item.icon} size=${18} />
                        <span className="text-[9px] mt-0.5 font-bold uppercase tracking-wider">${item.label}</span>
                    </button>
                `)}
                <button
                    type="button"
                    onClick=${handleReportIssue}
                    aria-label="Report an issue"
                    title="Report an issue"
                    className="flex-1 min-w-[3.5rem] flex flex-col items-center py-1.5 rounded-xl transition-all text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20"
                >
                    <${Icon} name="alert-triangle" size=${18} />
                    <span className="text-[9px] mt-0.5 font-bold uppercase tracking-wider">Report</span>
                </button>
            </div>
        </nav>
    `;
};
