import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import AskLauncher from "@/components/landing/AskLauncher";
import AskTeki from "@/components/landing/AskTeki";
import AuthCta from "@/components/landing/AuthCta";
import { BookingShot, DepositShot } from "@/components/landing/ClinicShots";
import LandingNav from "@/components/landing/LandingNav";
import RotatingWord from "@/components/landing/RotatingWord";
import Spotlight from "@/components/landing/Spotlight";
import { Icon, type IconName } from "@/components/ui";
import { TekiLockup, TekiMark } from "@/components/brand/Logo";

export const metadata: Metadata = {
  title: "TEKI · The knowledge interface for your code",
  description:
    "TEKI reads your GitHub repositories, answers questions with links to the exact lines, keeps every project in one place, and lets your whole team, sales included, ask what you've already built.",
  openGraph: {
    title: "TEKI · The knowledge interface for your code",
    description: "Answers about your code, grounded in the source. Projects, scope-of-work checks and past-work search for engineers and sales.",
  },
};

const HERO_WORDS = ["codebase", "projects", "past work", "SOWs", "team's code"];

const MODELS = ["Claude", "OpenAI", "Gemini", "Mistral", "Groq", "DeepSeek", "xAI Grok", "OpenRouter", "Together AI", "Ollama", "LM Studio", "Any OpenAI-compatible API"];

const FACTS: { value: string; label: string }[] = [
  { value: "11+", label: "AI providers, bring your own key" },
  { value: "R/O", label: "read-only GitHub access" },
  { value: "25", label: "repositories per project" },
  { value: "4", label: "team roles, viewer to owner" },
];

const BENTO: { icon: IconName; title: string; body: string; span: string; accent: string; demo?: ReactNode }[] = [
  {
    icon: "search",
    title: "Answers grounded in the source",
    body: "TEKI searches and reads the real code before it answers, and links every claim to the exact lines on GitHub, pinned to the commit it read.",
    span: "md:col-span-2",
    accent: "from-brand-500/25",
    demo: (
      <div className="mt-5 space-y-1.5 rounded-xl border border-l-line bg-l-panel p-3 font-mono text-[11px] text-l-muted">
        <div>
          <span className="text-emerald-500">✓</span> search_code <span className="text-l-faint">&quot;refund&quot;</span> → 6 hits in shop-api
        </div>
        <div>
          <span className="text-emerald-500">✓</span> read_file <span className="text-l-accent">src/payments/refund.ts:18-64</span>
        </div>
        <div>
          <span className="text-emerald-500">✓</span> read_file <span className="text-l-accent">src/orders/status.ts:90-112</span>
        </div>
        <div className="text-l-text">
          → answer with 3 citations<span className="teki-caret" />
        </div>
      </div>
    ),
  },
  {
    icon: "layers",
    title: "Have we built this before?",
    body: "Search every past project by meaning, not just keywords. TEKI shows the matching project with its screenshots, live links and repos.",
    span: "",
    accent: "from-brand-500/25",
  },
  {
    icon: "chart",
    title: "Scope of work, checked against code",
    body: "Upload a SOW and TEKI reports what's implemented, partial or missing, or finds which features already exist in your other repositories.",
    span: "",
    accent: "from-brand-400/25",
  },
  {
    icon: "folder",
    title: "Every project in one place",
    body: "Repositories (each on its own branch), live links, SOWs, screenshots and documents together, so TEKI knows the whole picture when you ask.",
    span: "md:col-span-2",
    accent: "from-brand-500/25",
    demo: (
      <div className="mt-5 grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-3">
        {[
          ["repo", "web-app · main"],
          ["repo", "api · develop"],
          ["globe", "app.client.com"],
          ["file", "SOW v2.pdf"],
          ["image", "checkout.png"],
          ["lock", "Restricted"],
        ].map(([icon, label]) => (
          <div key={label} className="flex items-center gap-1.5 truncate rounded-lg border border-l-line bg-l-panel px-2 py-1.5 text-l-muted">
            <Icon name={icon as IconName} size={11} className="shrink-0 text-l-accent" />
            <span className="truncate">{label}</span>
          </div>
        ))}
      </div>
    ),
  },
  {
    icon: "users",
    title: "Built for teams",
    body: "Organizations with owner, admin, member and viewer roles. Invite by email, restrict sensitive projects, keep chats private.",
    span: "",
    accent: "from-emerald-500/20",
  },
  {
    icon: "sparkle",
    title: "Your model, your key",
    body: "Claude, GPT, Gemini, open models via OpenRouter or Groq, or local with Ollama. Keys stay in your browser.",
    span: "",
    accent: "from-amber-500/20",
  },
  {
    icon: "help",
    title: "Ask about TEKI, inside TEKI",
    body: "Confused by a setting? Ask the built-in help. It knows your workspace, role and setup and gives click-by-click steps.",
    span: "",
    accent: "from-sky-500/20",
  },
];

const SALES_STEPS: { phase: string; title: string; ask: string; body: string }[] = [
  {
    phase: "Before the call",
    title: "Find your closest past work",
    ask: "Have we built online booking with card deposits for a clinic?",
    body: "TEKI searches every past project by meaning and brings back the best matches with screenshots and live links you can show the prospect.",
  },
  {
    phase: "On the call",
    title: "Answer technical questions with confidence",
    ask: "Does our booking system handle several locations?",
    body: "Answers come from the actual code, so you don't promise something your team hasn't built, or turn down something it already has.",
  },
  {
    phase: "Scoping",
    title: "Check their requirements against your code",
    ask: "Which of these requirements do we already have?",
    body: "Upload the prospect's requirements or your draft SOW. TEKI shows what already exists in your repositories and what's new work, so estimates start from facts.",
  },
  {
    phase: "Signed",
    title: "Hand over with the full picture",
    ask: "Set up the project: SOW, links, repositories.",
    body: "Create the client's project in TEKI. Developers start from the same picture the client was sold, and can ask about it on day one.",
  },
];

const STEPS: { icon: IconName; title: string; body: string }[] = [
  { icon: "github", title: "Connect GitHub", body: "Install the TEKI GitHub App on the accounts and organizations you choose. Read-only, nothing else." },
  { icon: "sparkle", title: "Pick your model", body: "Choose a provider and paste your key. It stays in your browser; the server never stores it." },
  { icon: "users", title: "Bring your team", body: "Create an organization, invite people by email, and set up projects with their repos and SOWs." },
  { icon: "chat", title: "Ask anything", body: "Plain-language questions, answered from the code, with every source one click away." },
];

const USE_CASES = [
  { tag: "Onboarding", q: "How do I run this locally, and which files should I read first?" },
  { tag: "Sales & scoping", q: "Have we built a booking calendar with Stripe deposits before?" },
  { tag: "Delivery", q: "Which items in this SOW are still missing from the code?" },
  { tag: "Debugging", q: "Where could a duplicate charge come from when a webhook retries?" },
  { tag: "Architecture", q: "How do the API, the worker and the database fit together?" },
  { tag: "Review", q: "Which endpoints skip the auth middleware, and why?" },
];

const SECURITY: { title: string; body: string }[] = [
  { title: "Read-only by design", body: "The GitHub App asks only for read access to code and metadata. TEKI can't push, merge or change anything." },
  { title: "Keys stay with you", body: "Model API keys live in your browser and go only with your own requests. They're never saved on the server." },
  { title: "Secrets stay hidden", body: "Files that look like secrets, such as .env files, private keys and credentials, are never shown to the model." },
  { title: "Access you control", body: "Each organization sees only its own repositories and projects. Restrict a project to the people who need it." },
];

const FAQ: { q: string; a: string }[] = [
  { q: "Can TEKI change my code?", a: "No. TEKI has read-only access. When you ask for a change, it explains what to edit and where, with code, and you decide what to do." },
  {
    q: "Can sales people use TEKI without reading code?",
    a: "Yes. They ask in plain language (\"have we built this before?\", \"do we support X?\") and get answers with the matching projects, screenshots and links. Give them the viewer role to ask and browse, or member if they'll also set up new client projects.",
  },
  {
    q: "Which AI models can I use?",
    a: "Anthropic Claude, OpenAI, Google Gemini, Mistral, Groq, DeepSeek, xAI, Together AI, OpenRouter, any OpenAI-compatible endpoint, and local models through Ollama or LM Studio. The model needs to support tool calling.",
  },
  { q: "How do teams work?", a: "Create an organization, connect your company's GitHub accounts to it, and invite people by email as owner, admin, member or viewer. Projects and SOWs are shared; chats stay private to each person." },
  { q: "What's a project in TEKI?", a: "A project groups one piece of work: its repositories, live links, scope-of-work documents, screenshots and files. TEKI uses it to answer questions and to find similar work you've done before." },
  { q: "Does it work with private repositories?", a: "Yes. Install the TEKI GitHub App on the private repositories (or the whole account or organization) you want it to read." },
  { q: "How current is the code it reads?", a: "Each question reads the latest commit of the branch you picked, so answers reflect the code as it is now." },
];

function Eyebrow({ index, children }: { index?: string; children: ReactNode }) {
  return (
    <div className="inline-flex items-center gap-2 font-mono text-[11px] tracking-[0.3em] text-l-accent uppercase">
      {index && <span className="rounded border border-brand-400/30 px-1.5 py-0.5 tracking-normal text-l-accent/80">{index}</span>}
      <span className="h-px w-6 bg-gradient-to-r from-transparent to-brand-400" />
      {children}
      <span className="h-px w-6 bg-gradient-to-l from-transparent to-brand-400" />
    </div>
  );
}

function Section({ id, index, eyebrow, title, intro, children }: { id?: string; index?: string; eyebrow: string; title: ReactNode; intro?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="relative scroll-mt-28 px-6 py-24 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <div className="teki-reveal mx-auto max-w-2xl text-center">
          <Eyebrow index={index}>{eyebrow}</Eyebrow>
          <h2 className="mt-4 text-3xl font-semibold tracking-tight text-l-fg sm:text-5xl">{title}</h2>
          {intro && <p className="mt-5 text-base leading-relaxed text-l-muted">{intro}</p>}
        </div>
        <div className="teki-reveal mt-14 sm:mt-16">{children}</div>
      </div>
    </section>
  );
}

/** Illustrative product window (static markup, not a screenshot), tilted in 3D. Always dark, like the app itself. */
function ProductPreview() {
  return (
    <div className="relative mx-auto max-w-6xl [perspective:1600px]">
      <div className="absolute -inset-10 -z-10 rounded-[3rem] bg-gradient-to-b from-brand-600/30 via-brand-600/10 to-transparent blur-3xl" />
      <div className="teki-scan relative overflow-hidden rounded-2xl border border-white/10 bg-zinc-950 shadow-2xl shadow-brand-950/40 ring-1 ring-white/5 transition duration-700 [transform:rotateX(14deg)_scale(0.96)] hover:[transform:rotateX(0deg)_scale(1)]">
        <div className="flex items-center gap-2 border-b border-white/5 px-4 py-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-rose-500/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-amber-400/70" />
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/70" />
          <span className="ml-3 font-mono text-[11px] text-zinc-500">teki · Acme Studio</span>
        </div>
        <div className="flex">
          <div className="hidden w-52 shrink-0 flex-col gap-1 border-r border-white/5 p-3 text-xs md:flex">
            <div className="mb-1 rounded-md border border-white/5 bg-zinc-900 px-2 py-1.5 text-zinc-300">
              <div className="truncate">Acme Studio</div>
              <div className="text-[10px] text-zinc-500">Team organization · Admin</div>
            </div>
            <div className="mb-2 rounded-md bg-brand-600 px-2 py-1.5 text-center font-medium text-white">+ New chat</div>
            <div className="px-1 py-1 text-[10px] tracking-wide text-zinc-600 uppercase">Projects</div>
            <div className="rounded-md px-2 py-1.5 text-zinc-400">▢ Brightsmile clinic</div>
            <div className="rounded-md px-2 py-1.5 text-zinc-400">▢ Northwind store</div>
            <div className="px-1 pt-2 pb-1 text-[10px] tracking-wide text-zinc-600 uppercase">Today</div>
            <div className="rounded-md bg-zinc-800/80 px-2 py-1.5 text-zinc-200">Booking with deposits?</div>
            <div className="rounded-md px-2 py-1.5 text-zinc-500">Failed payment retries</div>
          </div>
          <div className="min-w-0 flex-1 space-y-4 p-5 text-left text-sm">
            <div className="ml-auto w-fit max-w-md rounded-2xl rounded-br-md bg-zinc-800/70 px-4 py-2.5 text-zinc-100 ring-1 ring-white/10">
              Have we built appointment booking with card deposits before?
            </div>
            <div className="flex gap-3">
              <TekiMark size={28} decorative className="mt-0.5" />
              <div className="min-w-0 flex-1 space-y-3">
                <div className="rounded-xl border border-white/5 bg-zinc-900/50 px-3 py-2 font-mono text-[11px] text-zinc-400">
                  <div><span className="text-emerald-400">●</span> search_projects “appointment booking deposit”</div>
                  <div><span className="text-emerald-400">●</span> search_code “deposit” in brightsmile-api</div>
                </div>
                <p className="leading-relaxed text-zinc-300">
                  Yes: <b className="text-zinc-100">Brightsmile clinic</b> (2025). Patients pick a dentist and a time slot and pay a deposit by card. The deposit is a Stripe
                  PaymentIntent created at booking{" "}
                  <span className="rounded-md border border-brand-500/30 bg-brand-500/10 px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap text-brand-300">booking.ts:41-77</span>, refunded on
                  cancellation within 24h{" "}
                  <span className="rounded-md border border-brand-500/30 bg-brand-500/10 px-1.5 py-0.5 font-mono text-[11px] whitespace-nowrap text-brand-300">refunds.ts:12-30</span>.
                </p>
                <div className="flex flex-wrap gap-2">
                  <BookingShot className="h-[90px] w-36 overflow-hidden rounded-lg border border-white/10" />
                  <DepositShot className="h-[90px] w-36 overflow-hidden rounded-lg border border-white/10" />
                  <div className="flex items-center rounded-lg border border-white/10 px-2.5 text-[11px] text-brand-300">↗ clinic.example.com</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <p className="mt-4 text-center text-xs text-l-faint">Illustration of a TEKI chat with example projects.</p>
    </div>
  );
}

/** Illustrative "prospect brief" a salesperson builds with TEKI before a call (example data). */
function ProspectBrief() {
  return (
    <div className="relative">
      <div className="absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-br from-brand-500/15 via-brand-500/10 to-brand-300/10 blur-2xl" />
      <div className="teki-card teki-scan relative overflow-clip p-5 sm:p-6">
        <div className="teki-hud absolute inset-2" />
        <div className="flex items-center justify-between gap-3 font-mono text-[10px] tracking-[0.2em] text-l-faint uppercase">
          <span className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-brand-400 shadow-[0_0_8px_rgb(2_119_189_/_0.4)]" />
            Prospect brief
          </span>
          <span>Lakeside Dental · 3 clinics</span>
        </div>

        <div className="mt-5 ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-l-surface px-3.5 py-2 text-sm text-l-fg ring-1 ring-l-line-strong">
          They want online booking with deposits for 3 clinics. Have we done this?
        </div>

        <div className="mt-4 rounded-xl border border-l-line bg-l-panel p-3.5">
          <div className="font-mono text-[10px] tracking-[0.2em] text-l-accent uppercase">Closest past work</div>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <div className="flex gap-1.5">
              <BookingShot className="h-[60px] w-24 overflow-hidden rounded-md border border-l-line" />
              <DepositShot className="h-[60px] w-24 overflow-hidden rounded-md border border-l-line" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-l-fg">Brightsmile clinic · 2025</div>
              <div className="text-xs text-l-accent">↗ clinic.example.com</div>
            </div>
          </div>
        </div>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3.5">
            <div className="font-mono text-[10px] tracking-[0.2em] text-emerald-500 uppercase">Already built</div>
            <ul className="mt-2 space-y-1.5 text-xs text-l-text">
              {["Time-slot booking", "Card deposits (Stripe)", "Refund on cancellation"].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <Icon name="check" size={12} className="shrink-0 text-emerald-500" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] p-3.5">
            <div className="font-mono text-[10px] tracking-[0.2em] text-amber-500 uppercase">New work</div>
            <ul className="mt-2 space-y-1.5 text-xs text-l-text">
              {["Several locations", "Per-clinic staff calendars"].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <Icon name="plus" size={12} className="shrink-0 text-amber-500" />
                  {t}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-brand-400/20 bg-brand-500/[0.07] p-3.5 text-xs leading-relaxed text-l-text">
          <Icon name="zap" size={14} className="mt-0.5 shrink-0 text-l-accent" />
          <span>
            <b className="text-l-fg">Talking point:</b> we&apos;ve shipped this booking and deposit flow before; running it across several clinics is the main new piece.
          </span>
        </div>
      </div>
      <p className="mt-3 text-center text-xs text-l-faint">Illustration with example data.</p>
    </div>
  );
}

export default function LandingPage() {
  return (
    <div className="teki-landing teki-scroll relative h-full overflow-x-hidden overflow-y-auto scroll-smooth">
      <Spotlight />

      <LandingNav />

      {/* Hero */}
      <section className="relative -mt-16 flex min-h-svh flex-col justify-center overflow-clip px-6 pt-28 pb-16">
        <div className="pointer-events-none absolute inset-0">
          <div className="teki-fiber" />
          <div className="teki-aurora top-[10%] right-[-10%] h-[34rem] w-[34rem] bg-brand-700/25" />
          <div className="teki-aurora bottom-[-25%] left-[-10%] h-[30rem] w-[30rem] bg-zinc-500/10 [animation-delay:-9s]" />
          <div className="teki-stars" />
          <div className="teki-grid-floor" />
          <div className="teki-scanlines" />
        </div>

        <div className="relative mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div className="text-center lg:text-left">
            <div className="inline-flex items-center gap-2 rounded-full border border-brand-400/25 bg-brand-500/5 px-3 py-1 font-mono text-[11px] tracking-wider text-l-accent uppercase backdrop-blur">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_rgb(52_211_153)]" />
              Technically Eligible Knowledge Interface
            </div>
            <h1 className="mt-7 text-[2.75rem] leading-[1.05] font-semibold tracking-tight text-l-fg sm:text-6xl xl:text-7xl">
              <span className="sr-only">Ask your codebase, projects and past work anything.</span>
              <span aria-hidden>
                Ask your
                <br />
                <RotatingWord words={HERO_WORDS} className="teki-shimmer pb-[0.08em]" />
                <br />
                anything.
              </span>
            </h1>
            <p className="mx-auto mt-7 max-w-xl text-lg leading-relaxed text-l-muted lg:mx-0">
              TEKI reads your GitHub repositories, answers with links to the exact lines, keeps every project in one place, and tells your engineers and your sales team
              what you&apos;ve already built.
            </p>
            <div className="mt-9 flex flex-col items-center gap-3 sm:flex-row sm:justify-center lg:justify-start">
              <AuthCta variant="hero" />
              <a
                href="#sales"
                className="flex items-center gap-2 rounded-xl border border-l-line-strong bg-l-surface px-5 py-3 text-sm font-medium text-l-text backdrop-blur transition hover:border-brand-400/50 hover:bg-brand-500/10"
              >
                <Icon name="briefcase" size={15} className="text-l-accent" /> See how sales uses it
              </a>
            </div>
            <div className="mt-10 grid grid-cols-2 gap-3 text-left sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
              {FACTS.map((f) => (
                <div key={f.label} className="relative rounded-lg bg-l-surface px-3 py-2.5 backdrop-blur">
                  <div className="teki-hud absolute inset-0 [--s:9px]" />
                  <div className="font-mono text-lg font-semibold text-l-fg">{f.value}</div>
                  <div className="text-[11px] leading-snug text-l-faint">{f.label}</div>
                </div>
              ))}
            </div>
          </div>

          <div id="ask" className="relative scroll-mt-28">
            <div className="teki-orbit h-[115%] w-[115%]" />
            <div className="teki-orbit teki-orbit-rev h-[135%] w-[135%]" />
            <div className="teki-float relative">
              <AskTeki />
            </div>
            <p className="relative mt-3 text-center font-mono text-[10px] tracking-wider text-l-faint uppercase">Live demo · no sign-in needed</p>
          </div>
        </div>
      </section>

      {/* Models marquee */}
      <section className="relative border-y border-l-line bg-l-surface py-8">
        <div className="mb-4 text-center font-mono text-[11px] tracking-[0.25em] text-l-faint uppercase">Works with the model you already use</div>
        <div className="overflow-clip [mask-image:linear-gradient(to_right,transparent,black_12%,black_88%,transparent)]">
          <div className="teki-marquee gap-3">
            {[...MODELS, ...MODELS].map((m, i) => (
              <span key={i} className="mx-1.5 shrink-0 rounded-full border border-l-line-strong bg-l-panel px-4 py-1.5 text-sm whitespace-nowrap text-l-text">
                {m}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* Product preview */}
      <section className="relative overflow-x-clip px-6 pt-28 pb-10">
        <div className="teki-reveal mx-auto mb-14 max-w-2xl text-center">
          <Eyebrow index="01">In action</Eyebrow>
          <h2 className="mt-4 text-3xl font-semibold tracking-tight text-l-fg sm:text-5xl">
            From question to <span className="teki-shimmer">proof</span> in seconds
          </h2>
        </div>
        <div className="teki-reveal">
          <ProductPreview />
        </div>
      </section>

      {/* Bento features */}
      <Section
        id="features"
        index="02"
        eyebrow="Capabilities"
        title={
          <>
            Like asking the engineer <span className="teki-shimmer">who wrote it</span>
          </>
        }
        intro="Engineers lose hours digging through unfamiliar code and old projects. TEKI does the digging and shows its work."
      >
        <div className="grid gap-4 md:grid-cols-3">
          {BENTO.map((b) => (
            <div key={b.title} className={`teki-card group overflow-clip p-6 ${b.span}`}>
              <div className={`pointer-events-none absolute -top-24 -right-24 h-56 w-56 rounded-full bg-gradient-to-br ${b.accent} to-transparent opacity-60 blur-2xl transition group-hover:opacity-100`} />
              <div className="relative">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-l-line-strong bg-l-surface text-l-accent shadow-[inset_0_1px_0_rgb(255_255_255_/_0.06)]">
                  <Icon name={b.icon} size={18} />
                </div>
                <h3 className="mt-5 text-base font-semibold text-l-fg">{b.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-l-muted">{b.body}</p>
                {b.demo}
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* For sales */}
      <section id="sales" className="relative scroll-mt-28 overflow-clip px-6 py-24 sm:py-28">
        <div className="pointer-events-none absolute inset-0">
          <div className="teki-aurora top-[10%] right-[-10%] h-[30rem] w-[30rem] bg-brand-700/15" />
        </div>
        <div className="relative mx-auto max-w-6xl">
          <div className="teki-reveal mx-auto max-w-2xl text-center">
            <Eyebrow index="03">For sales teams</Eyebrow>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight text-l-fg sm:text-5xl">
              Walk into every prospect call <span className="teki-shimmer">already knowing</span>
            </h2>
            <p className="mt-5 text-base leading-relaxed text-l-muted">
              Your sales people don&apos;t need to read code. They ask TEKI in plain language and find out what your team has already built, with screenshots and live
              links to show, before they promise anything.
            </p>
          </div>

          <div className="teki-reveal mt-14 grid items-start gap-10 sm:mt-16 lg:grid-cols-[1.1fr_1fr]">
            <ol className="relative space-y-4">
              <div className="pointer-events-none absolute top-6 bottom-6 left-[1.15rem] w-px bg-gradient-to-b from-brand-400/60 via-brand-400/40 to-brand-300/0" />
              {SALES_STEPS.map((s, i) => (
                <li key={s.title} className="relative flex gap-4">
                  <span className="relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-brand-400/40 bg-l-bg font-mono text-xs font-semibold text-l-accent shadow-[0_0_18px_rgb(2_119_189_/_0.17)]">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div className="teki-card min-w-0 flex-1 p-5">
                    <div className="font-mono text-[10px] tracking-[0.2em] text-l-accent uppercase">{s.phase}</div>
                    <h3 className="mt-1.5 text-base font-semibold text-l-fg">{s.title}</h3>
                    <div className="mt-3 flex items-start gap-2 rounded-lg border border-l-line bg-l-panel px-3 py-2 font-mono text-[11px] text-l-text">
                      <span className="text-l-accent">›</span>
                      <span>{s.ask}</span>
                    </div>
                    <p className="mt-3 text-sm leading-relaxed text-l-muted">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="lg:sticky lg:top-32">
              <ProspectBrief />
              <div className="mt-6 rounded-2xl border border-l-line bg-l-surface p-5 text-sm leading-relaxed text-l-muted">
                <div className="flex items-center gap-2 font-semibold text-l-fg">
                  <Icon name="users" size={15} className="text-l-accent" /> Setting up your sales team
                </div>
                <p className="mt-2">
                  Invite them to your organization as <b className="text-l-text">viewers</b> to ask and browse, or as <b className="text-l-text">members</b> if they&apos;ll also
                  create projects for new clients. Restrict confidential client projects to the people who need them.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <Section id="how" index="04" eyebrow="How it works" title="Online in four steps">
        <div className="relative">
        {/* Connector behind the step icons (desktop only), from the first icon's centre to the last one's. */}
        <div className="teki-beam pointer-events-none absolute top-6 right-[12.5%] left-[12.5%] hidden h-px bg-gradient-to-r from-brand-400/50 via-brand-400/60 to-brand-400/50 md:block" />
        <ol className="relative grid gap-10 md:grid-cols-4 md:gap-6">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative text-center">
              <div className="relative mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-brand-400/30 bg-l-bg-2 text-l-accent shadow-[0_0_25px_rgb(2_119_189_/_0.17)]">
                <Icon name={s.icon} size={20} />
                <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-brand-600 font-mono text-[10px] font-bold text-white">
                  {i + 1}
                </span>
              </div>
              <h3 className="mt-5 text-base font-semibold text-l-fg">{s.title}</h3>
              <p className="mx-auto mt-2 max-w-60 text-sm leading-relaxed text-l-muted">{s.body}</p>
            </li>
          ))}
        </ol>
        </div>
      </Section>

      {/* Use cases */}
      <Section index="05" eyebrow="Use cases" title="Questions TEKI is good at" intro="From the first day on a codebase to the next client proposal.">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {USE_CASES.map((u) => (
            <div key={u.q} className="teki-card p-5">
              <div className="font-mono text-[10px] tracking-[0.2em] text-l-accent uppercase">{u.tag}</div>
              <p className="mt-2.5 text-sm leading-relaxed text-l-text">“{u.q}”</p>
            </div>
          ))}
        </div>
      </Section>

      {/* Security */}
      <section id="security" className="relative scroll-mt-28 px-6 py-24 sm:py-28">
        <div className="teki-reveal relative mx-auto max-w-6xl overflow-clip rounded-3xl border border-l-line-strong bg-gradient-to-br from-l-surface via-l-bg-2 to-l-bg p-8 sm:p-12">
          <div className="teki-hud absolute inset-3" />
          <div className="pointer-events-none absolute -top-32 -left-32 h-80 w-80 rounded-full bg-emerald-500/10 blur-3xl" />
          <div className="relative grid items-start gap-12 lg:grid-cols-[1fr_1.4fr]">
            <div>
              <Eyebrow index="06">Security & privacy</Eyebrow>
              <h2 className="mt-4 text-3xl font-semibold tracking-tight text-l-fg sm:text-4xl">Built to be trusted with your code</h2>
              <p className="mt-4 text-sm leading-relaxed text-l-muted">
                TEKI reads your code to answer you, and that&apos;s all. Access is read-only, keys never leave your browser, and every organization is isolated.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {SECURITY.map((s) => (
                <div key={s.title} className="rounded-2xl border border-l-line bg-l-panel p-5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-l-fg">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-500 ring-1 ring-emerald-400/25">
                      <Icon name="lock" size={13} />
                    </span>
                    {s.title}
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-l-muted">{s.body}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <Section id="faq" index="07" eyebrow="FAQ" title="Questions, answered" intro="Something else? Ask TEKI directly at the top of the page.">
        <div className="mx-auto max-w-3xl space-y-3">
          {FAQ.map((f) => (
            <details key={f.q} className="group teki-card px-6 py-5 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-left text-base font-medium text-l-fg">
                {f.q}
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-l-line-strong text-l-muted transition group-open:rotate-45 group-open:border-brand-400/40 group-open:text-l-accent">
                  <Icon name="plus" size={15} />
                </span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-l-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </Section>

      {/* Final CTA */}
      <section className="px-6 pb-28">
        <div className="teki-reveal relative mx-auto max-w-4xl overflow-clip rounded-3xl border border-brand-400/25 px-8 py-20 text-center">
          <div className="teki-hud absolute inset-3" />
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgb(2_119_189_/_0.11),transparent_65%)]" />
          <div className="teki-orbit h-[30rem] w-[30rem]" />
          <div className="teki-orbit teki-orbit-rev h-[20rem] w-[20rem]" />
          <div className="relative">
            <h2 className="text-4xl font-semibold tracking-tight text-l-fg sm:text-5xl">
              Stop digging. <span className="teki-shimmer">Start asking.</span>
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-l-muted">Connect a repository and ask your first question in a few minutes.</p>
            <div className="mt-9 flex justify-center">
              <AuthCta variant="footer" />
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-l-line px-6 py-10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 text-sm text-l-faint sm:flex-row">
          <div className="flex items-center gap-3">
            <TekiLockup height={16} />
            <span>Technically Eligible Knowledge Interface</span>
          </div>
          <div className="flex flex-wrap justify-center gap-6">
            <a href="#ask" className="hover:text-l-fg">Ask TEKI</a>
            <a href="#features" className="hover:text-l-fg">Features</a>
            <a href="#sales" className="hover:text-l-fg">For sales</a>
            <a href="#security" className="hover:text-l-fg">Security</a>
            <Link href="/login" className="hover:text-l-fg">Sign in</Link>
          </div>
        </div>
      </footer>

      <AskLauncher />
    </div>
  );
}
