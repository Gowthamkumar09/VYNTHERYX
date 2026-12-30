export type NavSection =
  | 'overview'
  | 'global_intel'
  | 'cognitive'
  | 'thinkspace'
  | 'create_app'
  | 'library'
  | 'workforce'
  | 'missions'
  | 'mission_control'
  | 'observability'
  | 'issue_scout'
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
    <div className="flex w-full items-center select-none" aria-label="VYNTHERYX — Infinite Engineering">
      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_6px_18px_rgba(0,229,160,0.22)]"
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
          <linearGradient id="vy-mint" x1="50" y1="12" x2="32" y2="52" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#b8ffe3" />
            <stop offset="52%" stopColor="#00e5a0" />
            <stop offset="100%" stopColor="#00875f" />
          </linearGradient>
        </defs>
        <path d="M13 14 L27.2 14 L32 34.5 L28.6 43.5 Z" fill="url(#vy-platinum)" />
        <path d="M51 14 L39.5 14 L32 34.5 L35.4 43.5 Z" fill="url(#vy-mint)" />
        <path d="M28.6 43.5 L32 34.5 L35.4 43.5 L32 51 Z" fill="none" />
        <path d="M32 39.2 L34.6 43.5 L32 47.8 L29.4 43.5 Z" fill="#00e5a0" />
        <path d="M32 39.2 L34.6 43.5 L32 43.5 Z" fill="#eafff6" />
      </svg>
      {showWordmark && (
        <div
          className="flex flex-1 flex-col items-center text-center leading-none"
          style={{ paddingRight: size }}
        >
          <span
            className="whitespace-nowrap pl-[0.32em] text-[19px] tracking-[0.32em] text-[#f2f0ea]"
            style={{ fontFamily: "'Marcellus', 'Cinzel', Georgia, serif" }}
          >
            VYNTHERY<span className="text-[#00e5a0]">X</span>
          </span>
          <span className="mt-1.5 whitespace-nowrap pl-[0.30em] text-[7px] font-light uppercase tracking-[0.30em] text-[#a7abb6]">
            Infinite Engineering
          </span>
        </div>
      )}
    </div>
  );
}
