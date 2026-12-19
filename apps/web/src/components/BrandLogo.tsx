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

export function VyntrixLogo({
  size = 32,
  showWordmark = true,
}: {
  size?: number;
  showWordmark?: boolean;
}) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="vy-grad" x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#22D3EE" />
            <stop offset="55%" stopColor="#6366F1" />
            <stop offset="100%" stopColor="#8B5CF6" />
          </linearGradient>
        </defs>
        <rect
          x="2"
          y="2"
          width="36"
          height="36"
          rx="10"
          fill="#0C1220"
          stroke="url(#vy-grad)"
          strokeWidth="1.5"
        />
        <path
          d="M11 12L20 29L29 12"
          stroke="url(#vy-grad)"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M15.5 12L20 20.5L24.5 12"
          stroke="#E2E8F0"
          strokeOpacity="0.7"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="20" cy="29" r="2.2" fill="#22D3EE" />
        <circle cx="11" cy="12" r="2" fill="#22D3EE" />
        <circle cx="29" cy="12" r="2" fill="#8B5CF6" />
      </svg>
      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span className="font-display text-base font-bold tracking-[0.14em] text-slate-100">
            VYNTRIX
          </span>
          <span className="font-mono text-[9px] tracking-[0.1em] text-cyan-400/80 uppercase mt-0.5">
            Infinite Engineering
          </span>
        </div>
      )}
    </div>
  );
}
