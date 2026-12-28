import React from 'react';
import type { AppView } from '../types';
import { useI18n } from '../i18n';

interface SidebarProps {
  currentView: AppView;
  setView: (view: AppView) => void;
  isOpen?: boolean;
  hiddenWide?: boolean;
  overlayWide?: boolean;
  onClose?: () => void;
  onOpenLiveAi: () => void;
  liveAiActive?: boolean;
}

type SvgProps = React.SVGProps<SVGSVGElement>;

const icon = (paths: React.ReactNode) =>
  function Icon({ className }: SvgProps) {
    return (
      <svg
        className={className}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {paths}
      </svg>
    );
  };

const HomeIcon = icon(
  <>
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    <polyline points="9 22 9 12 15 12 15 22" />
  </>
);
const UserIcon = icon(
  <>
    <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
    <circle cx="12" cy="7" r="4" />
  </>
);
const ChatIcon = icon(<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />);
const NotesIcon = icon(
  <>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="8" y1="13" x2="16" y2="13" />
    <line x1="8" y1="17" x2="13" y2="17" />
  </>
);
const FileIcon = icon(
  <>
    <path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
    <polyline points="13 2 13 9 20 9" />
  </>
);
const StatsIcon = icon(
  <>
    <line x1="18" y1="20" x2="18" y2="10" />
    <line x1="12" y1="20" x2="12" y2="4" />
    <line x1="6" y1="20" x2="6" y2="16" />
  </>
);
const MicIcon = icon(
  <>
    <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4m-4 0h8" />
  </>
);
const SettingsIcon = icon(
  <>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </>
);

const VIEWS: { id: AppView; label: string; Icon: React.FC<SvgProps> }[] = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'profile', label: 'Profile', Icon: UserIcon },
  { id: 'chat', label: 'Assistant', Icon: ChatIcon },
  { id: 'notes', label: 'Editor', Icon: NotesIcon },
  { id: 'documents', label: 'Documents', Icon: FileIcon },
  { id: 'daily-summary', label: 'Daily Summary', Icon: StatsIcon },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
];

export const Sidebar: React.FC<SidebarProps> = ({
  currentView,
  setView,
  isOpen = false,
  hiddenWide = false,
  overlayWide = false,
  onClose,
  onOpenLiveAi,
  liveAiActive = false,
}) => {
  const { t } = useI18n();
  return (
    <aside
      aria-label="Main menu"
      className={`fixed ${overlayWide ? '' : 'lg:relative'} top-0 left-0 h-full w-64 flex-shrink-0 bg-white dark:bg-slate-950 border-r border-gray-200 dark:border-slate-800 ${overlayWide ? 'shadow-xl' : ''} z-40 transition-transform duration-300 ease-in-out ${
        isOpen ? 'translate-x-0' : '-translate-x-full'
      } ${hiddenWide ? 'lg:hidden' : overlayWide ? '' : 'lg:translate-x-0'}`}
    >
      <div className="flex h-full flex-col pt-3 pb-6">
        <div className="px-4 mb-4 shrink-0">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-primary-600 flex items-center justify-center text-white font-black text-sm">MC</div>
            <span className="font-black uppercase tracking-wider text-gray-800 dark:text-white text-sm">My Court</span>
          </div>
        </div>
        <nav className="flex-1 min-h-0 px-3 overflow-y-auto">
          <div className="min-h-full flex flex-col justify-center space-y-2 pt-2 pb-32">
          {VIEWS.map((v) => {
            const active = currentView === v.id;
            return (
              <button
                key={v.id}
                onClick={() => {
                  setView(v.id);
                  onClose?.();
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-colors ring-1 ${
                  active
                    ? 'bg-primary-50 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 ring-primary-500'
                    : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 ring-transparent'
                }`}
              >
                <v.Icon className={`w-5 h-5 shrink-0 ${active ? 'text-primary-600 dark:text-primary-400' : 'text-gray-400'}`} />
                <span>{t(`sidebar.${v.id}`) === `sidebar.${v.id}` ? v.label : t(`sidebar.${v.id}`)}</span>
              </button>
            );
          })}
          </div>
        </nav>

        <div className="px-3 pt-3 mt-3 shrink-0 border-t border-gray-200 dark:border-slate-800">
          <button
            onClick={() => {
              onOpenLiveAi();
              onClose?.();
            }}
            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-semibold transition-colors ring-1 ${
              liveAiActive
                ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300 ring-emerald-500'
                : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-slate-800 ring-transparent'
            }`}
          >
            <MicIcon className="w-5 h-5 shrink-0" />
            <span className="flex-1 text-left">Live AI (voice)</span>
            <span
              className={`h-2 w-2 rounded-full ${liveAiActive ? 'bg-emerald-500 animate-pulse' : 'bg-gray-300 dark:bg-slate-600'}`}
              aria-hidden
            />
          </button>
        </div>
      </div>
    </aside>
  );
};
