// Rotating circular wordmark, inspired by the operator's Canva
// "coming soon" reference: the name itself orbits like a ring.
// Pure SVG + CSS animation (CSP-safe, no inline script); the spin
// stops under prefers-reduced-motion via .vy-ring-spin in index.css.
export function RotatingRing({ size = 220 }: { size?: number }) {
  return (
    <div
      className="vy-ring"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg viewBox="0 0 200 200" className="vy-ring-spin" role="presentation">
        <defs>
          <path
            id="vy-ring-path"
            d="M 100,100 m -78,0 a 78,78 0 1,1 156,0 a 78,78 0 1,1 -156,0"
          />
        </defs>
        <circle cx="100" cy="100" r="58" className="vy-ring-orbit" />
        <text className="vy-ring-text">
          <textPath href="#vy-ring-path" textLength="486" lengthAdjust="spacingAndGlyphs">
            VYNTHERYX ✳ INFINITE ENGINEERING ✳ 25 AGENTS ✳
          </textPath>
        </text>
      </svg>
      <span className="vy-ring-core">V</span>
    </div>
  );
}
