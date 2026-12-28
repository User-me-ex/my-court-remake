type IconProps = { className?: string };

const base = (d: string) => ({ className = 'w-5 h-5' }: IconProps) => (
  <svg xmlns="http://www.w3.org/2000/svg" className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export const MenuIcon = base('M4 6h16M4 12h16M4 18h16');
export const InfoIcon = base('M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z');
export const SparklesIcon = base('M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z');
export const SendIcon = base('M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z');
export const MicIcon = base('M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3zM19 10v2a7 7 0 01-14 0v-2M12 19v4m-4 0h8');
export const MicOffIcon = base('M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636');
export const XIcon = base('M18 6L6 18M6 6l12 12');
export const PaperclipIcon = base('M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48');
export const SpeakerOnIcon = base('M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z');
export const SpeakerOffIcon = base('M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15zM17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2');
export const GavelIcon = base('M13 10V3L4 14h7v7l9-11h-7zM6 5l3 3M3 3l3 3');
export const SearchIcon = base('M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z');
export const CopyIcon = base('M8 17.5V5a2 2 0 012-2h8a2 2 0 012 2v12.5a2 2 0 01-2 2h-8a2 2 0 01-2-2zM4 19V7a2 2 0 012-2');
export const CheckIcon = base('M20 6L9 17l-5-5');
export const TrashIcon = base('M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6h14z');
export const PlayIcon = base('M5 3l14 9-14 9V3z');
export const PauseIcon = base('M6 4h4v16H6zM14 4h4v16h-4z');
export const ClockIcon = base('M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z');
export const UsersIcon = base('M17 20v-1a4 4 0 00-4-4H7a4 4 0 00-4 4v1M10 12a4 4 0 100-8 4 4 0 000 8zm6-3a3 3 0 110-6 3 3 0 010 6z');
export const UserIcon = base('M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z');
export const FileIcon = base('M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8l-6-6zM14 2v6h6M16 13H8m8 4H8m2-8H8');
export const BookOpenIcon = base('M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253');
export const ShieldIcon = base('M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z');
export const EyeIcon = base('M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 100-6 3 3 0 000 6z');
export const EyeOffIcon = base('M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24M1 1l22 22');
export const SettingsIcon = base('M12 15a3 3 0 100-6 3 3 0 000 6zm7.5-3a7.9 7.9 0 00-.12-1.32l2.1-1.64-2-3.46-2.47 1a7.65 7.65 0 00-2.28-1.32L14.5 3h-5l-.23 2.26a7.65 7.65 0 00-2.28 1.32l-2.47-1-2 3.46 2.1 1.64a7.9 7.9 0 000 2.64l-2.1 1.64 2 3.46 2.47-1a7.65 7.65 0 002.28 1.32L9.5 21h5l.23-2.26a7.65 7.65 0 002.28-1.32l2.47 1 2-3.46-2.1-1.64c.08-.43.12-.87.12-1.32z');
export const DatabaseIcon = base('M12 8c4.97 0 9-1.343 9-3s-4.03-3-9-3-9 1.343-9 3 4.03 3 9 3zm9 0c0 1.657-4.03 3-9 3s-9-1.343-9-3m18 6c0 1.657-4.03 3-9 3s-9-1.343-9-3m9 9c4.97 0 9-1.343 9-3');
export const BotIcon = base('M12 8V4m0 0a2 2 0 100-4 2 2 0 000 4zM2 12h4a2 2 0 012 2v4a2 2 0 01-2 2H4a2 2 0 01-2-2v-6zm20 0h-4a2 2 0 00-2 2v4a2 2 0 002 2h2a2 2 0 002-2v-6zM8 14h8m-8 4h8');
export const PinIcon = base('M12 17v5m0-5l5.66-5.66a2 2 0 00.59-1.42V3H5.75v5.92a2 2 0 00.59 1.42L12 17z');
export const TagIcon = base('M20.59 13.41l-7.17 7.17a2 2 0 01-2.83 0L2 12V2h10l8.59 8.59a2 2 0 010 2.82zM7 7h.01');
export const EditIcon = base('M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z');
export const LockIcon = base('M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z');
export const KeyIcon = base('M21 2l-2 2m-7.61 7.61a5.5 5.5 0 11-7.778 7.778 5.5 5.5 0 017.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4');
export const FingerprintIcon = base('M12 11c0 5-2 9-4 9s-4-4-4-9a8 8 0 0116 0c0 3-.5 6-2 8m-4-8c0 4 1 7 2 8');
export const FaceScanIcon = base('M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2m0 8v2a2 2 0 01-2 2h-2m-8 0H6a2 2 0 01-2-2v-2m4-6a2 2 0 114 0 2 2 0 01-4 0z');
export const CameraIcon = base('M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2v11zM12 17a4 4 0 100-8 4 4 0 000 8z');
export const CrownIcon = base('M3 18h18v2H3v-2zm1-13l5 4 3-6 3 6 5-4-2 9H6l-2-9z');
export const DownIcon = base('M6 9l6 6 6-6');
export const QrCodeIcon = base('M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14h1v1h-1zM14 20h1v1h-1zM18 18h3v3h-3z');
export const BackIcon = base('M15 19l-7-7 7-7');
export const DownloadIcon = base('M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 11l5 5 5-5m-5 5V3');
export const UploadIcon = base('M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 9l5-5 5 5m-5-5v12');
export const VideoCameraIcon = base('M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14v-4zM3 6h12a2 2 0 012 2v8a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2z');
export const LeftIcon = base('M15 19l-7-7 7-7');
export const RightIcon = base('M9 5l7 7-7 7');
export const CheckCircleIcon = base('M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z');
export const CheckCircleOutlineIcon = base('M8 12l2 2 4-4m4 2a9 9 0 11-18 0 9 9 0 0118 0z');

export const ChatIcon = base('M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z');
export const PlusIcon = base('M12 5v14M5 12h14');
export const StopIcon = base('M6 6h12v12H6z');
export const HomeIcon = base('M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z');
export const CalendarIcon = base('M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z');
export const RefreshIcon = base('M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15');
export const ProfileIcon = UserIcon;
export const NotesIcon = base('M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253');
