import logoImg from '../assets/logo';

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
      <img src={logoImg} alt="" width={size} height={size} className="shrink-0 rounded-[22%]" aria-hidden="true" />
      {showWordmark && (
        <div
          className="flex flex-col items-start text-left leading-none"
          
        >
          <span
            className="whitespace-nowrap pl-[0.32em] text-[19px] tracking-[0.32em] text-black"
            style={{ fontFamily: "'Marcellus', 'Cinzel', Georgia, serif" }}
          >
            VYNTHERY<span className="text-[#2563eb]">X</span>
          </span>
          <span className="mt-1.5 whitespace-nowrap pl-[0.30em] text-[7px] font-light uppercase tracking-[0.30em] text-slate-500">
            Infinite Engineering
          </span>
        </div>
      )}
    </div>
  );
}
