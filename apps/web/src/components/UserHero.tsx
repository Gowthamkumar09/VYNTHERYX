import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, Check, Eye, EyeOff, Github,
  Play, Zap, ShieldCheck, Rocket,
} from "lucide-react";
import orbImg from "../assets/orb";
import logoImg from "../assets/logo";

type View = "home" | "login" | "signup";

const NAV = ["Platform", "Agents", "About", "Insights", "Contact"] as const;

const FEATURES = [
  { label: "Autonomous", num: "/01", detail: "Missions run end to end — planned, built, and checked without hand-holding." },
  { label: "25 Agents", num: "/02", detail: "A 25-agent engineering organisation, each specialist owning its part of the build." },
  { label: "Proven builds", num: "/03", detail: "Done means proven: tests pass and the change is verified, not just claimed." },
];

const PROOF = [
  { status: "DONE", title: "Add structured logging", issue: "Issue #54" },
  { status: "DONE", title: "Fix JavaScript test", issue: "Issue #53" },
  { status: "DONE", title: "Improve Mission Control error messages", issue: "Issue #51" },
  { status: "QUEUED", title: "Add security check for leaked secrets", issue: "Issue #52" },
  { status: "DONE", title: "Find duplicate code and remove safely", issue: "Issue #31" },
];

/** The clean chrome-and-lime orb on its own — no mockup, no text in the image. */
function Orb({ className = "", tilt = 0 }: { className?: string; tilt?: number }) {
  return (
    <div className={`pointer-events-none relative ${className}`} aria-hidden="true">
      <div
        className="orb-mask absolute inset-0 transition-transform duration-700"
        style={{ transform: `rotate(${tilt}deg) scale(${1.07 + Math.abs(tilt) * 0.012})` }}
      >
        <img
          src={orbImg}
          alt=""
          className="h-full w-full select-none object-contain mix-blend-multiply"
          draggable={false}
        />
      </div>
    </div>
  );
}

function Header({
  view, go, onPlatform, onAgents,
}: {
  view: View;
  go: (v: View) => void;
  onPlatform: () => void;
  onAgents: () => void;
}) {
  const [activeNav, setActiveNav] = useState("");
  const [scrolled, setScrolled] = useState(false);
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const y = window.scrollY;
        setScrolled(y > 24);
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        setProgress(Math.min(1, y / max));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, []);
  // Every option goes somewhere real (same destinations as dashboard topnav):
  // Platform/Agents open the live app, About/Insights the public pages,
  // Contact the GitHub repo. No scroll-only or dead buttons.
  const NAV_HREF: Record<string, string> = {
    About: "/about.html",
    Insights: "/features.html",
    Contact: "https://github.com/Gowthamkumar09/VYNTHERYX",
  };
  const navBtn = (n: string, cls: string) => {
    const className = `${cls} text-center ${activeNav === n ? "bg-white shadow-sm" : ""}`;
    if (n === "Platform" || n === "Agents") {
      return (
        <button
          key={n}
          onClick={() => { setActiveNav(n); (n === "Platform" ? onPlatform : onAgents)(); }}
          aria-current={activeNav === n ? "true" : undefined}
          className={className}
        >
          {n}
        </button>
      );
    }
    const external = NAV_HREF[n].startsWith("http");
    return (
      <a
        key={n}
        href={NAV_HREF[n]}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        onClick={() => setActiveNav(n)}
        aria-current={activeNav === n ? "true" : undefined}
        className={className}
      >
        {n}
      </a>
    );
  };
  return (
    <header
      data-safe-area-sticky-top
      style={{ top: "var(--safe-area-inset-top)" }}
      className={`sticky z-40 px-4 pt-4 transition-all duration-500 sm:px-8 sm:pt-6 ${scrolled ? "border-b border-white/70 bg-white/40 shadow-[inset_0_1px_0_rgba(255,255,255,.95),0_16px_44px_rgba(16,18,22,.14)] backdrop-blur-[32px] backdrop-saturate-[1.8]" : "border-b border-transparent"}`}
    >
      <div className="absolute inset-x-0 bottom-0 h-[2px] origin-left bg-[var(--lime-deep)] transition-transform duration-150" style={{ transform: `scaleX(${progress})` }} aria-hidden="true" />
      <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-2 sm:gap-3">
        <nav className="hidden items-center gap-1 rounded-2xl bg-[var(--mist)] p-2 lg:flex" aria-label="Main">
          {NAV.map((n) => navBtn(n, "rounded-xl px-5 py-2.5 text-[15px] font-medium transition hover:bg-white hover:shadow-sm xl:px-7"))}
        </nav>

        {/* compact mark only — the full name is the hero word below, shown once */}
        <button
          onClick={() => go("home")}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--lime)] transition hover:bg-[var(--ink)] hover:text-[var(--lime)] lg:hidden"
          aria-label="VYNTHERYX home"
        >
          <img src={logoImg} alt="" className="h-full w-full rounded-full object-cover" />
        </button>

        <div className="flex shrink-0 items-center gap-3 sm:gap-5">
          <button
            onClick={() => go("login")}
            className={`text-sm font-medium transition hover:opacity-60 sm:text-[15px] ${view === "login" ? "underline underline-offset-4" : ""}`}
          >
            Login
          </button>
          <button
            onClick={() => go("signup")}
            className="group flex items-center gap-1.5 whitespace-nowrap rounded-2xl bg-[var(--mist)] px-3.5 py-3 text-sm font-medium transition hover:bg-[var(--ink)] hover:text-white sm:gap-2 sm:px-6 sm:py-4 sm:text-[15px]"
          >
            Get Started
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </button>
        </div>
      </div>

      <nav
        className="mx-auto mt-3 flex max-w-[1500px] gap-1 overflow-x-auto rounded-2xl bg-[var(--mist)] p-1.5 lg:hidden"
        aria-label="Main"
      >
        {NAV.map((n) => navBtn(n, "flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition hover:bg-white"))}
      </nav>
    </header>
  );
}

function Home({ go, goSection }: { go: (v: View) => void; goSection: (id: string) => void }) {
  const [active, setActive] = useState(0);
  const heroRef = useRef<HTMLElement>(null);
  const [sp, setSp] = useState(0); // hero scroll progress 0..1

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const hero = heroRef.current;
        if (!hero || reduced) return;
        const h = Math.max(1, hero.offsetHeight * 0.85);
        // fade starts only after real scrolling — name is fully opaque at the top
        setSp(Math.min(1, Math.max(0, (window.scrollY - 24) / h)));
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    const io = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && e.target.classList.add("in")),
      { threshold: 0.12 },
    );
    document.querySelectorAll(".reveal").forEach((el) => io.observe(el));
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); io.disconnect(); };
  }, []);

  const WORD = "VYNTHERYX.".split("");
  return (
    <main>
      {/* ---------- HERO ---------- */}
      <section ref={heroRef} className="relative overflow-x-clip">
        <h1
          className="hero-word display relative z-10 whitespace-nowrap px-4 pt-8 text-center text-[clamp(2.35rem,11.4vw,12rem)] sm:pt-12"
          style={{
            opacity: Math.max(0, 1 - sp * 1.25),
            transform: `translateY(${sp * -70}px) scale(${1 - sp * 0.1})`,
            filter: `blur(${sp * 7}px)`,
          }}
        >
          {WORD.map((ch, i) => (
            <span
              key={i}
              className="hero-letter"
              style={{
                transform: `translateY(${sp * (26 + i * 7)}px) rotate(${sp * (i - 4) * 2.4}deg)`,
                opacity: Math.max(0, 1 - sp * (1.05 + i * 0.04)),
              }}
            >
              {ch}
            </span>
          ))}
        </h1>

        <div
          className="relative -mt-[7vw] rounded-t-[2rem] bg-[var(--mist)] sm:-mt-[5.5vw]"
          style={{ transform: `translateY(${sp * -34}px)` }}
        >
          {/* soft backdrop washes */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-t-[2rem]" aria-hidden="true">
            <div className="absolute -left-32 top-1/3 h-96 w-96 rounded-full bg-[var(--lime)] opacity-20 blur-3xl" />
            <div className="absolute -right-24 top-10 h-80 w-80 rounded-full bg-white opacity-80 blur-3xl" />
          </div>

          <div className="relative mx-auto grid max-w-[1500px] grid-cols-2 px-5 pb-10 pt-16 sm:px-10 sm:pt-20 lg:min-h-[640px] lg:pb-16 lg:pt-24">
            {/* left: agents online */}
            <div className="rise2 relative z-20 self-start">
              <div className="flex items-center gap-3">
                <div className="flex -space-x-2.5" aria-hidden="true">
                  {["#20242c", "#8b93a1", "#c9d64f"].map((c, i) => (
                    <span
                      key={c}
                      className="grid h-9 w-9 place-items-center rounded-full border-2 border-[var(--mist)] text-[10px] font-bold text-white sm:h-11 sm:w-11"
                      style={{ background: `linear-gradient(145deg, ${c}, #454b57)` }}
                    >
                      {["A1", "A7", "A25"][i]}
                    </span>
                  ))}
                </div>
                <span className="display text-3xl sm:text-4xl">25+</span>
              </div>
              <p className="mt-2 max-w-[150px] text-sm leading-snug text-[var(--muted)]">
                Autonomous agents online
              </p>
            </div>

            {/* right: feature index */}
            <div className="rise2 relative z-20 self-start justify-self-end text-right">
              <ul>
                {FEATURES.map((f, i) => (
                  <li key={f.num}>
                    <button
                      onClick={() => setActive(i)}
                      aria-pressed={active === i}
                      className={`group flex w-full items-baseline justify-end gap-3 py-1 text-sm transition sm:text-[15px] ${
                        active === i ? "font-semibold text-[var(--ink)]" : "text-[var(--muted)] hover:text-[var(--ink)]"
                      }`}
                    >
                      <span className={`h-2 w-2 shrink-0 translate-y-[-1px] rounded-full transition ${active === i ? "bg-[var(--lime-deep)]" : "bg-transparent group-hover:bg-[var(--line)]"}`} />
                      {f.label}
                      <span className="mono text-xs">{f.num}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <p key={active} className="rise ml-auto mt-3 hidden max-w-[260px] text-sm leading-snug text-[var(--muted)] md:block">
                {FEATURES[active].detail}
              </p>
            </div>

            {/* center: the orb — floaty animates transform, so it must sit
                on an inner wrapper or it overrides the -translate-x-1/2
                that centers the absolutely positioned outer wrapper */}
            <div className="relative z-10 col-span-2 mx-auto -mt-2 w-[min(82vw,520px)] lg:absolute lg:left-1/2 lg:top-[4%] lg:-mt-0 lg:w-[min(37vw,540px)] lg:-translate-x-1/2">
              <div style={{ transform: `translateY(${sp * 90}px) scale(${1 + sp * 0.07})`, opacity: Math.max(0, 1 - sp * 0.55) }}>
                <div className="floaty">
                  <Orb className="aspect-square w-full" tilt={(active - 1) * 3} />
                </div>
              </div>
            </div>

            {/* bottom-left copy */}
            <div className="rise3 relative z-20 col-span-2 mt-2 max-w-md self-end sm:col-span-1 lg:mt-0">
              <p className="text-xl font-medium leading-[1.25] tracking-tight sm:text-2xl">
                The autonomous AI software engineering organisation that ships proven code. No fake-done.
              </p>
              <p className="mt-4 tracking-[.35em] text-[var(--muted)]" aria-hidden="true">....................</p>
              <a
                href="https://github.com/Gowthamkumar09/VYNTHERYX"
                target="_blank"
                rel="noopener noreferrer"
                className="mt-4 inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-white px-4 py-2 text-sm font-semibold transition hover:bg-[var(--ink)] hover:text-white"
              >
                <Github className="h-4 w-4" /> View on GitHub
              </a>
              <p className="mt-3 text-sm leading-snug text-[var(--muted)] md:hidden">{FEATURES[active].detail}</p>
            </div>

            {/* bottom-right lime circle */}
            <div className="relative z-20 col-span-2 mt-8 flex justify-end self-end sm:col-span-1 sm:mt-0">
              <a
                href="/evidence-gate.html"
                aria-label="See proof — evidence gate"
                className="group grid h-36 w-36 shrink-0 place-items-center rounded-full bg-[var(--lime)] text-[15px] font-semibold transition duration-300 hover:scale-105 hover:bg-[var(--ink)] hover:text-[var(--lime)] sm:h-44 sm:w-44 lg:h-52 lg:w-52"
              >
                <span className="flex items-center gap-2">
                  <Play className="h-4 w-4 fill-current transition-transform group-hover:scale-125" />
                  See proof
                </span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* ---------- PROOF / PLATFORM ---------- */}
      <section id="proof" className="reveal mx-auto max-w-[1500px] px-5 py-16 sm:px-10 sm:py-24">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 className="display text-[clamp(2.2rem,6vw,4.5rem)]">Proof, not<br />promises.</h2>
          <p className="mono text-sm text-[var(--muted)]">MISSION HISTORY — FROM MISSION CONTROL</p>
        </div>
        <ul className="mt-10 divide-y divide-[var(--line)] border-y border-[var(--line)]">
          {PROOF.map((p) => (
            <li key={p.issue}>
              <a href={`https://github.com/Gowthamkumar09/VYNTHERYX/issues/${p.issue.replace("Issue #", "")}`} target="_blank" rel="noopener noreferrer" className="group flex flex-wrap items-center gap-x-5 gap-y-1 py-5 transition hover:bg-[var(--mist)] sm:px-4">
              <span className={`mono rounded-full px-3 py-1 text-[11px] font-medium ${p.status === "DONE" ? "bg-[var(--lime)]" : "bg-[var(--mist2)] text-[var(--muted)]"}`}>
                {p.status}
              </span>
              <span className="min-w-0 flex-1 text-lg font-medium tracking-tight [overflow-wrap:anywhere] sm:text-xl">{p.title}</span>
              <span className="mono text-sm text-[var(--muted)]">{p.issue}</span>
              {p.status === "DONE" && <Check className="h-5 w-5 text-[var(--lime-deep)]" />}
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section id="platform" className="reveal bg-[var(--ink)] text-white">
        <div className="mx-auto grid max-w-[1500px] gap-10 px-5 py-16 sm:px-10 sm:py-24 lg:grid-cols-3">
          {[
            { id: "agents", icon: Zap, title: "25 specialist agents", body: "Describe a mission. The organisation plans it as a DAG, assigns specialists, and executes in parallel." },
            { id: "about", icon: ShieldCheck, title: "Verified, then done", body: "Every mission closes with proof — tests, checks, and a record in Mission Control. No fake-done." },
            { id: "insights", icon: Rocket, title: "From issue to build", body: "GitHub issues become missions, missions become proven builds, and you watch it happen live." },
          ].map((c) => (
            <article key={c.id} id={c.id} className="rounded-3xl bg-white/[.06] p-7 transition hover:bg-white/[.1]">
              <c.icon className="h-7 w-7 text-[var(--lime)]" />
              <h3 className="mt-5 text-2xl font-bold tracking-tight">{c.title}</h3>
              <p className="mt-2 leading-relaxed text-white/65">{c.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section id="contact" className="reveal mx-auto max-w-[1500px] px-5 py-16 text-center sm:px-10 sm:py-24">
        <h2 className="display text-[clamp(2.4rem,8vw,6.5rem)]">Give it a mission.</h2>
        <button
          onClick={() => go("signup")}
          className="group mx-auto mt-8 flex items-center gap-3 rounded-full bg-[var(--lime)] px-8 py-4 text-base font-semibold transition hover:bg-[var(--ink)] hover:text-[var(--lime)]"
        >
          Get Started
          <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
        </button>
        <p className="mono mt-14 text-xs text-[var(--muted)]">© VYNTHERYX — INFINITE ENGINEERING</p>
      </section>
    </main>
  );
}

/* ---------------- shared form bits ---------------- */

function Field({
  label, error, children,
}: {
  label: string; error?: string; children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mono text-[11px] font-medium uppercase tracking-[.14em] text-[var(--muted)]">{label}</span>
      <span className="mt-1.5 block">{children}</span>
      {error && <span className="mt-1.5 block text-sm font-medium text-red-600">{error}</span>}
    </label>
  );
}

const inputCls =
  "w-full rounded-2xl border border-[var(--line)] bg-[var(--mist)] px-4 py-3.5 text-base transition placeholder:text-[#a6a9ae] focus:border-[var(--ink)] focus:bg-white";

function PasswordInput({
  value, onChange, placeholder, autoComplete,
}: {
  value: string; onChange: (v: string) => void; placeholder: string; autoComplete: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <span className="relative block">
      <input
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        className={`${inputCls} pr-12`}
      />
      <button
        type="button"
        onClick={() => setShow(!show)}
        aria-label={show ? "Hide password" : "Show password"}
        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-[var(--muted)] transition hover:bg-white hover:text-[var(--ink)]"
      >
        {show ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
      </button>
    </span>
  );
}

const emailOk = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

function AuthShell({
  go, heading, sub, children, side,
}: {
  go: (v: View) => void;
  heading: string;
  sub: string;
  children: React.ReactNode;
  side: React.ReactNode;
}) {
  return (
    <main className="relative overflow-x-clip px-4 pb-16 pt-6 sm:px-8">
      <div className="pointer-events-none absolute inset-x-0 bottom-0 top-40 rounded-t-[2rem] bg-[var(--mist)]" aria-hidden="true" />
      <div className="relative mx-auto grid max-w-[1300px] items-center gap-10 pt-4 lg:grid-cols-[1.05fr_1fr] lg:pt-10">
        <div className="rise relative order-2 lg:order-1">
          <h1 className="display relative z-10 text-[clamp(2.8rem,7vw,5.6rem)]">{heading}</h1>
          <p className="relative z-10 mt-4 max-w-md text-lg leading-snug text-[var(--muted)]">{sub}</p>
          <div className="floaty relative z-0 mx-auto -mt-6 w-[min(80vw,460px)] lg:mx-0">
            <Orb className="aspect-square w-full" />
          </div>
          <div className="relative z-10">{side}</div>
        </div>
        <div className="rise2 relative order-1 lg:order-2">{children}</div>
      </div>
      <button
        onClick={() => go("home")}
        className="relative mx-auto mt-10 flex items-center gap-2 text-sm font-medium text-[var(--muted)] transition hover:text-[var(--ink)]"
      >
        <ArrowLeft className="h-4 w-4" /> Back to home
      </button>
    </main>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <p role="status" className="rise rounded-2xl bg-[var(--lime)]/50 px-4 py-3 text-sm font-medium leading-snug">
      {text}
    </p>
  );
}

/* ---------------- login ---------------- */

function Login({ go, onPlatform }: { go: (v: View) => void; onPlatform: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    const e: typeof errors = {};
    if (!emailOk(email)) e.email = "Enter a valid email address.";
    if (!password) e.password = "Enter your password.";
    setErrors(e);
    if (Object.keys(e).length) { setNotice(""); return; }
    setBusy(true);
    try {
      const r = await fetch("/api/v1/public/login", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-VYNTHERYX-Public": "1" }, body: JSON.stringify({ email, password }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d.error || "Sign-in failed") + " — if you registered before a redeploy, free-host accounts reset; tap Get Started to create it again.");
      onPlatform();
    } catch (err) { setNotice(err instanceof Error ? err.message : "Sign-in failed"); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell
      go={go}
      heading="Welcome back."
      sub="Sign in to Mission Control and see what your 25 agents shipped while you were away."
      side={
        <p className="mono text-xs text-[var(--muted)]">25+ AUTONOMOUS AGENTS ONLINE</p>
      }
    >
      <form onSubmit={(ev) => { ev.preventDefault(); void submit(); }} className="relative rounded-[2rem] bg-white p-6 shadow-[0_24px_70px_rgba(16,18,22,.10)] sm:p-9">
        <h2 className="text-2xl font-bold tracking-tight">Login</h2>
        <div className="mt-6 grid gap-4">
          <Field label="Email" error={errors.email}>
            <input
              type="email" value={email} autoComplete="email" placeholder="you@company.com"
              onChange={(e) => setEmail(e.target.value)} className={inputCls}
            />
          </Field>
          <Field label="Password" error={errors.password}>
            <PasswordInput value={password} onChange={setPassword} placeholder="Your password" autoComplete="current-password" />
          </Field>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button" onClick={() => setRemember(!remember)} aria-pressed={remember}
              className="flex items-center gap-2 text-sm font-medium"
            >
              <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${remember ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--lime)]" : "border-[var(--line)] bg-white"}`}>
                {remember && <Check className="h-3.5 w-3.5" />}
              </span>
              Remember me
            </button>
            <button
              type="button"
              onClick={() => setNotice(emailOk(email) ? "Password reset email is not connected yet — create a new account with Get Started, or contact via GitHub (Contact above)." : "Enter your email above first, then tap Forgot password.")}
              className="text-sm font-medium underline underline-offset-4 hover:opacity-60"
            >
              Forgot password?
            </button>
          </div>
          {notice && <Notice text={notice} />}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="group absolute -bottom-9 right-6 grid h-[104px] w-[104px] place-items-center rounded-full bg-[var(--lime)] text-sm font-bold shadow-lg transition hover:scale-105 hover:bg-[var(--ink)] hover:text-[var(--lime)] disabled:opacity-60 sm:-right-8 sm:bottom-10 sm:h-32 sm:w-32"
        >
          <span className="flex flex-col items-center gap-1">
            <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
            {busy ? "Signing in…" : "Sign in"}
          </span>
        </button>

        <div className="mt-8 flex items-center gap-4 text-xs text-[var(--muted)]">
          <span className="h-px flex-1 bg-[var(--line)]" /> OR CONTINUE WITH <span className="h-px flex-1 bg-[var(--line)]" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 pr-28 sm:pr-24">
          <button type="button"
            onClick={() => setNotice("Design preview — Google sign-in is not connected yet.")}
            className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--line)] py-3.5 font-semibold transition hover:border-[var(--ink)]"
          >
            <span className="display text-lg" aria-hidden="true">G</span> Google
          </button>
          <button type="button"
            onClick={() => setNotice("Design preview — GitHub sign-in is not connected yet.")}
            className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--line)] py-3.5 font-semibold transition hover:border-[var(--ink)]"
          >
            <Github className="h-5 w-5" /> GitHub
          </button>
        </div>
        <p className="mt-7 pr-28 text-sm text-[var(--muted)] sm:pr-24">
          New to VYNTHERYX?{" "}
          <button type="button" onClick={() => go("signup")} className="font-semibold text-[var(--ink)] underline underline-offset-4">
            Get Started
          </button>
        </p>
      </form>
    </AuthShell>
  );
}

/* ---------------- get started ---------------- */

function Signup({ go, onPlatform }: { go: (v: View) => void; onPlatform: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const slug = useMemo(
    () => workspace.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "your-workspace",
    [workspace],
  );
  const strength = useMemo(() => {
    let s = 0;
    if (password.length >= 10) s++;
    if (password.length >= 12) s++;
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) s++;
    if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) s++;
    return s;
  }, [password]);
  const strengthLabel = ["", "Weak", "Okay", "Strong", "Excellent"][strength];

  const submit = async () => {
    if (busy) return;
    const e: Record<string, string> = {};
    if (!name.trim()) e.name = "Enter your full name.";
    if (!emailOk(email)) e.email = "Enter a valid work email.";
    if (!workspace.trim()) e.workspace = "Name your workspace.";
    if (password.length < 10) e.password = "Use at least 10 characters.";
    setErrors(e);
    if (Object.keys(e).length) { setNotice(""); return; }
    setBusy(true);
    try {
      const r = await fetch("/api/v1/public/register", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json", "X-VYNTHERYX-Public": "1" }, body: JSON.stringify({ email, name: name.trim() || workspace.trim(), password }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Account creation failed");
      onPlatform();
    } catch (err) { setNotice(err instanceof Error ? err.message : "Account creation failed"); }
    finally { setBusy(false); }
  };

  return (
    <AuthShell
      go={go}
      heading="Create your workspace."
      sub="Name it, and your 25-agent engineering organisation is ready for its first mission."
      side={
        <ul className="grid gap-3">
          {[
            [Rocket, "Deploy in minutes", "From sign-up to first mission, fast."],
            [ShieldCheck, "Code you can trust", "Proven builds only. No fake-done."],
            [Zap, "Scale when you do", "25 agents today, more as missions grow."],
          ].map(([Icon, t, b]) => {
            const I = Icon as typeof Rocket;
            return (
              <li key={t as string} className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--lime)]">
                  <I className="h-5 w-5" />
                </span>
                <span>
                  <span className="block font-bold tracking-tight">{t as string}</span>
                  <span className="block text-sm text-[var(--muted)]">{b as string}</span>
                </span>
              </li>
            );
          })}
        </ul>
      }
    >
      <form onSubmit={(ev) => { ev.preventDefault(); void submit(); }} className="relative rounded-[2rem] bg-white p-6 shadow-[0_24px_70px_rgba(16,18,22,.10)] sm:p-9">
        <h2 className="text-2xl font-bold tracking-tight">Get Started</h2>
        <div className="mt-6 grid gap-4">
          <Field label="Full name" error={errors.name}>
            <input value={name} autoComplete="name" placeholder="Your name"
              onChange={(e) => setName(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Work email" error={errors.email}>
            <input type="email" value={email} autoComplete="email" placeholder="you@company.com"
              onChange={(e) => setEmail(e.target.value)} className={inputCls} />
          </Field>
          <Field label="Workspace name" error={errors.workspace}>
            <input value={workspace} placeholder="e.g. VYNTHERYX Core"
              onChange={(e) => setWorkspace(e.target.value)} className={inputCls} />
          </Field>
          <p className="mono -mt-1 text-xs text-[var(--muted)] [overflow-wrap:anywhere]">
            vyntheryx.app/w/{slug}
          </p>
          <Field label="Password" error={errors.password}>
            <PasswordInput value={password} onChange={setPassword} placeholder="10+ characters" autoComplete="new-password" />
          </Field>
          <div aria-live="polite">
            <div className="flex gap-1.5" aria-hidden="true">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={`h-1.5 flex-1 rounded-full transition ${i < strength ? "bg-[var(--lime-deep)]" : "bg-[var(--mist2)]"}`} />
              ))}
            </div>
            <p className="mt-1.5 text-xs font-medium text-[var(--muted)]">
              {password ? `Password strength: ${strengthLabel}` : "Mix length, cases, numbers and symbols."}
            </p>
          </div>
          {notice && <Notice text={notice} />}
        </div>

        <button
          type="submit"
          disabled={busy}
          className="group absolute -bottom-9 right-6 grid h-[104px] w-[104px] place-items-center rounded-full bg-[var(--lime)] px-3 text-center text-sm font-bold leading-tight shadow-lg transition hover:scale-105 hover:bg-[var(--ink)] hover:text-[var(--lime)] disabled:opacity-60 sm:-right-8 sm:bottom-10 sm:h-32 sm:w-32"
        >
          <span className="flex flex-col items-center gap-1">
            {busy ? "Creating…" : "Create account"}
            <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
          </span>
        </button>

        <p className="mt-7 pr-28 text-sm text-[var(--muted)] sm:pr-24">
          Already have a workspace?{" "}
          <button type="button" onClick={() => go("login")} className="font-semibold text-[var(--ink)] underline underline-offset-4">
            Login
          </button>
        </p>
      </form>
    </AuthShell>
  );
}

/* ---------------- app ---------------- */

export function UserHero({ onPlatform, onAgents }: { onPlatform: () => void; onAgents: () => void }) {
  const [view, setView] = useState<View>("home");

  const go = (v: View) => {
    setView(v);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const goSection = (id: string) => {
    if (view !== "home") {
      setView("home");
      window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }), 60);
    } else {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div
      data-safe-area-inset-root
      className="vy-user-hero min-h-screen overflow-x-clip bg-white"
      style={{ boxSizing: "border-box", paddingTop: "var(--safe-area-inset-top)" }}
    >
      <Header view={view} go={go} onPlatform={onPlatform} onAgents={onAgents} />
      {view === "home" && <Home go={go} goSection={goSection} />}
      {view === "login" && <Login go={go} onPlatform={onPlatform} />}
      {view === "signup" && <Signup go={go} onPlatform={onPlatform} />}
    </div>
  );
}
