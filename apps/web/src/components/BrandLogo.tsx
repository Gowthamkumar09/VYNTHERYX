export type NavSection =
  | 'overview'
  | 'global_intel'
  | 'cognitive'
  | 'thinkspace'
  | 'create_app'
  | 'library'
  | 'workforce'
  | 'missions'
  | 'automation'
  | 'bugs'
  | 'github'
  | 'ecosystem'
  | 'deployment'
  | 'history'
  | 'growth'
  | 'memory'
  | 'settings';

export function VyntheryxLogo({
  size = 32,
  showWordmark = true,
}: {
  size?: number;
  showWordmark?: boolean;
}) {
  return (
    <div className="flex items-center gap-3 select-none" aria-label="VYNTHERYX — Infinite Engineering">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_6px_18px_rgba(212,175,95,0.18)]"
        role="img"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="vy-obsidian" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#17181c" />
            <stop offset="52%" stopColor="#050506" />
            <stop offset="100%" stopColor="#101014" />
          </linearGradient>
          <linearGradient id="vy-platinum" x1="14" y1="12" x2="32" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="55%" stopColor="#c9ccd4" />
            <stop offset="100%" stopColor="#7e828d" />
          </linearGradient>
          <linearGradient id="vy-champagne" x1="50" y1="12" x2="32" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#f6e3b4" />
            <stop offset="52%" stopColor="#d4af5f" />
            <stop offset="100%" stopColor="#8a6a2f" />
          </linearGradient>
        </defs>
        <rect x="2" y="2" width="60" height="60" rx="17" fill="url(#vy-obsidian)" />
        <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="16.25" fill="none" stroke="#d4af5f" strokeOpacity="0.38" />
        <path d="M14 9.5 A24.5 24.5 0 0 1 50 9.5" stroke="#e8cf94" strokeOpacity="0.55" strokeLinecap="round" />
        <path d="M50 54.5 A24.5 24.5 0 0 1 14 54.5" stroke="#c9ccd4" strokeOpacity="0.32" strokeLinecap="round" />
        <path d="M13 14 L27.2 14 L32 34.5 L28.6 43.5 Z" fill="url(#vy-platinum)" />
        <path d="M51 14 L39.5 14 L32 34.5 L35.4 43.5 Z" fill="url(#vy-champagne)" />
        <path d="M28.6 43.5 L32 34.5 L35.4 43.5 L32 51 Z" fill="#0a0a0c" />
        <path d="M32 39.2 L34.6 43.5 L32 47.8 L29.4 43.5 Z" fill="#e8cf94" />
        <path d="M32 39.2 L34.6 43.5 L32 43.5 Z" fill="#fff3d6" />
      </svg>
      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span
            className="text-[19px] tracking-[0.32em] text-[#f2f0ea]"
            style={{ fontFamily: "'Marcellus', 'Cinzel', Georgia, serif" }}
          >
            VYNTHERY<span className="text-[#d4af5f]">X</span>
          </span>
          <span className="mt-1.5 flex items-center gap-1.5 text-[8px] font-light uppercase tracking-[0.42em] text-[#a7abb6]">
            <span className="h-px w-3 bg-gradient-to-r from-transparent to-[#d4af5f]/70" />
            Infinite Engineering
          </span>
        </div>
      )}
    </div>
  );
}
