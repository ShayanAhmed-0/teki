"use client";

/**
 * Dark, keyboard-accessible dropdown used instead of native <select> (whose option list is drawn by the OS and
 * can't be themed). The menu is a popover in the browser's top layer, so it shows above <dialog> modals and is never
 * clipped by scrolling containers.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./ui";

export interface SelectOption<T extends string = string> {
  value: T;
  label: ReactNode;
  /** Secondary line under the label. */
  hint?: ReactNode;
  icon?: IconName;
  disabled?: boolean;
  /** Text used for type-ahead (defaults to the label when it's a string). */
  text?: string;
}

type Size = "xs" | "sm" | "md";

const TRIGGER: Record<Size, string> = {
  md: "rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 hover:border-zinc-700",
  sm: "rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs text-zinc-200 hover:border-zinc-700",
  xs: "rounded-md px-1.5 py-0.5 text-[11px] text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200",
};

export function Select<T extends string>({
  value,
  options,
  onChange,
  placeholder = "Select…",
  size = "md",
  className = "",
  menuClassName = "",
  disabled,
  loading,
  onOpen,
  title,
  ariaLabel,
  mono,
  renderValue,
}: {
  value: T | "" | null;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  size?: Size;
  /** Extra classes for the trigger (width etc.). */
  className?: string;
  menuClassName?: string;
  disabled?: boolean;
  /** Shows a loading row in the menu (e.g. options fetched on open). */
  loading?: boolean;
  /** Called when the menu opens (lazy-load options). */
  onOpen?: () => void;
  title?: string;
  ariaLabel?: string;
  /** Monospace text (branch names). */
  mono?: boolean;
  /** Custom content for the trigger. */
  renderValue?: (selected: SelectOption<T> | undefined) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth: number; maxHeight: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const id = useId();
  const selected = options.find((o) => o.value === value);

  function place() {
    const r = trigger.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 8;
    const above = r.top - 8;
    const want = Math.min(320, Math.max(below, above));
    const up = below < 200 && above > below;
    const menuH = Math.min(want, menu.current?.scrollHeight ?? want);
    setPos({
      top: up ? r.top - 4 - menuH : r.bottom + 4,
      left: Math.max(8, Math.min(r.left, window.innerWidth - Math.max(r.width, 180) - 8)),
      minWidth: r.width,
      maxHeight: want,
    });
  }

  function openMenu() {
    if (disabled) return;
    onOpen?.();
    const i = options.findIndex((o) => o.value === value);
    setActive(i >= 0 ? i : options.findIndex((o) => !o.disabled));
    setOpen(true);
  }

  function close(focusTrigger = true) {
    setOpen(false);
    if (focusTrigger) trigger.current?.focus();
  }

  function choose(o: SelectOption<T> | undefined) {
    if (!o || o.disabled) return;
    close();
    if (o.value !== value) onChange(o.value);
  }

  // Show the menu in the top layer and position it next to the trigger.
  useLayoutEffect(() => {
    const m = menu.current;
    if (!m) return;
    if (open) {
      if (!m.matches(":popover-open")) m.showPopover();
      place();
    } else if (m.matches(":popover-open")) {
      m.hidePopover();
    }
  }, [open, options.length, loading]);

  // Close on outside click, scroll outside the menu, or resize.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !trigger.current?.contains(t)) close(false);
    };
    const onScroll = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) close(false);
    };
    const onResize = () => close(false);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  // Keep the active option in view.
  useEffect(() => {
    if (open && active >= 0) menu.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function move(delta: number) {
    if (!options.length) return;
    let i = active;
    for (let n = 0; n < options.length; n++) {
      i = (i + delta + options.length) % options.length;
      if (!options[i]!.disabled) break;
    }
    setActive(i);
  }

  function typeAhead(key: string) {
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + key.toLowerCase(), at: now };
    const q = typed.current.text;
    const i = options.findIndex((o) => !o.disabled && (o.text ?? (typeof o.label === "string" ? o.label : "")).toLowerCase().startsWith(q));
    if (i >= 0) setActive(i);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault(); // don't close the surrounding dialog
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(options.findIndex((o) => !o.disabled));
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(options.length - 1 - [...options].reverse().findIndex((o) => !o.disabled));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      choose(options[active]);
    } else if (e.key === "Tab") {
      close(false);
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeAhead(e.key);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
        className={`flex min-w-0 items-center gap-1.5 text-left outline-none transition focus-visible:ring-2 focus-visible:ring-brand-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${TRIGGER[size]} ${open ? "border-brand-500/60" : ""} ${className}`}
      >
        {selected?.icon && <Icon name={selected.icon} size={size === "md" ? 14 : 12} className="shrink-0 text-zinc-500" />}
        <span className={`min-w-0 flex-1 truncate ${mono ? "font-mono" : ""} ${selected ? "" : "text-zinc-500"}`}>
          {renderValue ? renderValue(selected) : (selected?.label ?? placeholder)}
        </span>
        <Icon name="chevronDown" size={size === "md" ? 14 : 12} className={`shrink-0 text-zinc-500 transition ${open ? "rotate-180" : ""}`} />
      </button>
      <div
        ref={menu}
        id={id}
        popover="manual"
        role="listbox"
        onKeyDown={onKeyDown}
        style={{ top: pos?.top ?? 0, left: pos?.left ?? 0, right: "auto", bottom: "auto", margin: 0, ...(pos ? { minWidth: pos.minWidth, maxHeight: pos.maxHeight } : {}) }}
        className={`teki-scroll fixed max-w-[min(26rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 p-1 text-zinc-200 shadow-2xl shadow-black/60 ${menuClassName}`}
      >
        {options.map((o, i) => {
          const isSel = o.value === value;
          return (
            <button
              key={o.value || `__${i}`}
              type="button"
              role="option"
              aria-selected={isSel}
              data-index={i}
              disabled={o.disabled}
              tabIndex={-1}
              onMouseEnter={() => !o.disabled && setActive(i)}
              onClick={() => choose(o)}
              className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm disabled:cursor-default disabled:opacity-40 ${
                i === active && !o.disabled ? "bg-zinc-800/80" : ""
              } ${isSel ? "text-zinc-100" : "text-zinc-300"}`}
            >
              {o.icon && <Icon name={o.icon} size={14} className="mt-0.5 shrink-0 text-zinc-500" />}
              <span className="min-w-0 flex-1">
                <span className={`block truncate ${mono ? "font-mono text-xs" : ""}`}>{o.label}</span>
                {o.hint && <span className="mt-0.5 block text-[11px] leading-snug text-zinc-500">{o.hint}</span>}
              </span>
              <Icon name="check" size={13} className={`mt-0.5 shrink-0 text-brand-300 ${isSel ? "" : "invisible"}`} />
            </button>
          );
        })}
        {loading && <div className="px-2.5 py-1.5 text-xs text-zinc-500">Loading…</div>}
        {!loading && options.length === 0 && <div className="px-2.5 py-1.5 text-xs text-zinc-500">Nothing to choose from</div>}
      </div>
    </>
  );
}
