"use client";

import { useEffect, useRef, type ReactNode } from "react";

export function Sheet({ title, onClose, children, footer, hidden }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; hidden?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("[autofocus], input, select, textarea, button");
    first?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); prev?.focus?.(); };
  }, []);
  return (
    <div className="scrim" hidden={hidden} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="sheet-h">
          <h2>{title}</h2>
          <button className="icon-btn" type="button" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="sheet-b">{children}</div>
        {footer && <div className="sheet-f">{footer}</div>}
      </div>
    </div>
  );
}

/** A button that needs a second tap within a few seconds, used for deletes. */
export function ConfirmButton({ label, confirmLabel, onConfirm, className = "btn danger", disabled }: { label: string; confirmLabel: string; onConfirm(): void; className?: string; disabled?: boolean }) {
  const armedRef = useRef<number | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => () => { if (armedRef.current) window.clearTimeout(armedRef.current); }, []);
  return (
    <button
      ref={btn}
      type="button"
      className={className}
      disabled={disabled}
      onClick={() => {
        const b = btn.current!;
        if (b.dataset.armed === "1") { onConfirm(); return; }
        b.dataset.armed = "1"; b.textContent = confirmLabel; b.classList.add("armed");
        armedRef.current = window.setTimeout(() => { b.dataset.armed = ""; b.textContent = label; b.classList.remove("armed"); }, 3500);
      }}
    >
      {label}
    </button>
  );
}
