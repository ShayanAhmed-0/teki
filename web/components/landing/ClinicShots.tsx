/**
 * Illustrative "screenshots" of the example client app on the landing page (Brightsmile, a fictional dental clinic):
 * the booking screen and the card-deposit checkout. Drawn as SVG so they stay crisp at any thumbnail size and need no
 * image files. Light UI with the clinic's own teal, so they read as a client's product, not TEKI.
 */
import type { ReactNode } from "react";

const TEAL = "#0d9488";
const TEAL_SOFT = "#ccfbf1";
const INK = "#0f172a";
const GREY = "#64748b";
const LINE = "#e2e8f0";
const SOFT = "#f1f5f9";

function Frame({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 320 200"
      preserveAspectRatio="xMidYMin slice"
      role="img"
      aria-label={label}
      className={className}
      style={{ fontFamily: "var(--font-geist-sans), system-ui, sans-serif", display: "block" }}
    >
      <rect width="320" height="200" fill="#ffffff" />
      {/* Clinic site header */}
      <rect width="320" height="30" fill="#ffffff" />
      <line x1="0" y1="30" x2="320" y2="30" stroke={LINE} />
      <circle cx="18" cy="15" r="7" fill={TEAL} />
      <path d="M14.5 13.5c0-1.6 1.2-2.6 2.2-2.6.7 0 1 .4 1.3.4s.6-.4 1.3-.4c1 0 2.2 1 2.2 2.6 0 2-1 4.6-1.9 4.6-.8 0-.7-2-1.6-2s-.8 2-1.6 2c-.9 0-1.9-2.6-1.9-4.6z" fill="#ffffff" />
      <text x="30" y="18.5" fontSize="10" fontWeight="700" fill={INK}>
        Brightsmile
      </text>
      <text x="214" y="18.5" fontSize="7.5" fill={GREY}>
        Services
      </text>
      <text x="252" y="18.5" fontSize="7.5" fill={GREY}>
        Dentists
      </text>
      <text x="290" y="18.5" fontSize="7.5" fontWeight="600" fill={TEAL}>
        Book
      </text>
      {children}
    </svg>
  );
}

/** Booking: pick a dentist, a day and a time slot. */
export function BookingShot({ className }: { className?: string }) {
  const days = ["Mon 11", "Tue 12", "Wed 13", "Thu 14", "Fri 15"];
  const slots = ["09:00", "09:30", "10:00", "10:30", "11:00", "13:30", "14:00", "15:30"];
  return (
    <Frame label="Example client app: Brightsmile clinic booking screen" className={className}>
      <text x="16" y="50" fontSize="12" fontWeight="700" fill={INK}>
        Book an appointment
      </text>
      <circle cx="22" cy="65" r="5.5" fill="#cbd5e1" />
      <text x="32" y="67.5" fontSize="7.5" fill={GREY}>
        Dr. Amira Patel · General dentist
      </text>
      {days.map((d, i) => {
        const on = i === 3;
        return (
          <g key={d}>
            <rect x={16 + i * 58} y="76" width="52" height="24" rx="6" fill={on ? TEAL : SOFT} />
            <text x={42 + i * 58} y="91" fontSize="7.5" fontWeight={on ? 700 : 500} fill={on ? "#ffffff" : INK} textAnchor="middle">
              {d}
            </text>
          </g>
        );
      })}
      {slots.map((t, i) => {
        const on = t === "10:30";
        const taken = t === "09:30" || t === "14:00";
        const x = 16 + (i % 4) * 74;
        const y = 110 + Math.floor(i / 4) * 26;
        return (
          <g key={t}>
            <rect x={x} y={y} width="66" height="20" rx="6" fill={on ? TEAL_SOFT : "#ffffff"} stroke={on ? TEAL : LINE} />
            <text x={x + 33} y={y + 13.5} fontSize="8" fontWeight={on ? 700 : 500} fill={on ? TEAL : taken ? "#cbd5e1" : INK} textAnchor="middle" textDecoration={taken ? "line-through" : undefined}>
              {t}
            </text>
          </g>
        );
      })}
      <text x="16" y="186" fontSize="7" fill={GREY}>
        $50 deposit to confirm
      </text>
      <rect x="214" y="172" width="90" height="21" rx="6" fill={TEAL} />
      <text x="259" y="185.5" fontSize="8" fontWeight="700" fill="#ffffff" textAnchor="middle">
        Continue
      </text>
    </Frame>
  );
}

/** Checkout: visit summary, card field and the deposit button. */
export function DepositShot({ className }: { className?: string }) {
  return (
    <Frame label="Example client app: Brightsmile clinic deposit checkout" className={className}>
      <text x="16" y="50" fontSize="12" fontWeight="700" fill={INK}>
        Confirm your visit
      </text>
      <rect x="16" y="60" width="288" height="44" rx="8" fill="#f8fafc" stroke={LINE} />
      <text x="26" y="78" fontSize="9" fontWeight="700" fill={INK}>
        Check-up &amp; clean
      </text>
      <text x="26" y="92" fontSize="7.5" fill={GREY}>
        Thu 14 Nov · 10:30 · Dr. Patel
      </text>
      <text x="294" y="85" fontSize="9" fontWeight="700" fill={TEAL} textAnchor="end">
        $50 deposit
      </text>
      <text x="16" y="120" fontSize="7.5" fill={GREY}>
        Card details
      </text>
      <rect x="16" y="125" width="288" height="25" rx="6" fill="#ffffff" stroke="#cbd5e1" />
      <rect x="24" y="132.5" width="17" height="11" rx="2" fill="#1e293b" />
      <rect x="27" y="135.5" width="5" height="4" rx="1" fill="#fbbf24" />
      <text x="48" y="141" fontSize="8" fill={INK}>
        4242 4242 4242 4242
      </text>
      <text x="296" y="141" fontSize="7.5" fill={GREY} textAnchor="end">
        12 / 28 · CVC
      </text>
      <rect x="16" y="158" width="288" height="22" rx="6" fill={TEAL} />
      <text x="160" y="172" fontSize="8.5" fontWeight="700" fill="#ffffff" textAnchor="middle">
        Pay $50 deposit
      </text>
      <text x="160" y="192" fontSize="6.5" fill={GREY} textAnchor="middle">
        Fully refunded if you cancel at least 24h before.
      </text>
    </Frame>
  );
}
