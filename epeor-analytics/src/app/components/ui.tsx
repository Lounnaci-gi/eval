"use client";
import React, { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ChevronDown, Calendar, MapPin } from "lucide-react";
import { useTranslation } from "react-i18next";

export function BackButton({
  onClick,
  children,
  className = "",
  title,
  ariaLabel,
}: {
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`mb-4 inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2 text-start text-sm font-bold leading-tight text-brand-700 shadow-sm transition-colors hover:border-brand-300 hover:bg-brand-100 active:bg-brand-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 ${className}`}
      title={title}
      aria-label={ariaLabel}
    >
      <ArrowLeft size={17} aria-hidden="true" className="shrink-0 rtl:rotate-180" />
      <span>{children}</span>
    </button>
  );
}

export function BackToDashboardButton({
  onClick,
  className = "",
}: {
  onClick: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <BackButton onClick={onClick} className={className}>
      {t("dashboard.backToDashboard")}
    </BackButton>
  );
}

// ─── MultiSelectDropdown ──────────────────────────────────────────────────────

export function MultiSelectDropdown({
  label,
  options,
  selected,
  onChange,
  placeholder,
}: {
  label: string;
  options: string[];
  selected: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const updatePos = () => {
    const btn = buttonRef.current;
    if (!btn) return setPos(null);
    const rect = btn.getBoundingClientRect();
    setPos({ top: rect.bottom + window.scrollY, left: rect.left + window.scrollX, width: rect.width });
  };

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onPointer = (e: PointerEvent) => {
      const menu = menuRef.current;
      const btn = buttonRef.current;
      if (menu && btn && !menu.contains(e.target as Node) && !btn.contains(e.target as Node)) setOpen(false);
    };
    const onScroll = () => updatePos();
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('resize', onScroll);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('resize', onScroll);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const toggle = (v: string) => {
    if (selected.includes(v)) onChange(selected.filter(x => x !== v));
    else onChange([...selected, v]);
  };

  const labelText = selected.length === 0
    ? (placeholder || t("common.allOptions"))
    : selected.length === 1
      ? selected[0]
      : t("common.selectedCount", { count: selected.length });

  const menu = pos ? (
    <div
      ref={menuRef}
      style={{ position: 'absolute', top: pos.top - 4, left: pos.left, width: pos.width, zIndex: 9999 }}
    >
      <div className="filter-menu max-h-52 overflow-y-auto rounded-xl border border-[#E4E7EC] bg-white p-3 shadow-lg">
        {options.map(o => (
          <label key={o} className="flex min-h-9 items-center gap-2 py-1.5 text-sm sm:text-xs text-[#101828]" onClick={e => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={selected.includes(o)}
              onChange={(e) => { e.stopPropagation(); toggle(o); }}
              className="h-4 w-4 rounded border-[#D0D5DD] text-brand-600 focus:ring-brand-500"
            />
            <span>{o}</span>
          </label>
        ))}
        <div className="mt-2 flex gap-2 justify-end">
          <button onClick={() => { onChange([]); }} className="text-[10px] font-bold text-brand-600 hover:text-brand-800" type="button">{t("common.clear")}</button>
          <button onClick={() => setOpen(false)} className="text-[10px] text-[#475467]" type="button">{t("common.close")}</button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => { setOpen(o => !o); if (!open) setTimeout(updatePos, 0); }}
        onFocus={() => { setOpen(true); setTimeout(updatePos, 0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setOpen(true); setTimeout(updatePos, 0); }
        }}
        className="filter-trigger flex w-full min-h-10 items-center justify-between gap-2 px-3 py-2 sm:px-4 bg-[#F9FAFB] border border-[#E4E7EC] rounded-lg text-xs font-semibold"
      >
        <span className="min-w-0 flex-1 truncate text-left">
          <span className="font-black">{label}</span>
          <span className="ml-2 font-normal text-[#475467]">{labelText}</span>
        </span>
        <ChevronDown size={14} className="shrink-0 text-[#98A2B3]" />
      </button>
      {open && pos && createPortal(menu, document.body)}
    </div>
  );
}

// ─── FrenchDateInput ─────────────────────────────────────────────────────────

export function FrenchDateInput({
  label,
  value,
  onChange,
  className,
}: {
  label?: string;
  value: string;
  onChange: (v: string) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const defaultClass = 'block w-full min-w-0 sm:w-32 bg-white border border-[#E4E7EC] rounded-lg px-3 py-2.5 text-sm sm:text-xs font-semibold text-[#101828] outline-none focus:ring-2 focus:ring-brand-500';
  const formatDisplay = (raw: string) => {
    if (!raw) return '—';
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      return raw.replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1');
    }
    return raw;
  };

  const toIsoDate = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    if (digits.length !== 8) return null;

    const day = Number(digits.slice(0, 2));
    const month = Number(digits.slice(2, 4));
    const year = Number(digits.slice(4, 8));

    if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1900) return null;

    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;

    return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
  };

  const [manualValue, setManualValue] = useState(() => formatDisplay(value));

  useEffect(() => {
    setManualValue(formatDisplay(value));
  }, [value]);

  // Convert focus classes to peer-focus classes to style the custom container when the actual input is focused
  const cleanedClass = (className ?? defaultClass)
    .replace(/\bfocus:ring-2\b/g, 'peer-focus:ring-2')
    .replace(/\bfocus:ring-brand-500\b/g, 'peer-focus:ring-brand-500');

  const handleTextChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.length <= 2
      ? digits
      : digits.length <= 4
        ? `${digits.slice(0, 2)}/${digits.slice(2)}`
        : `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;

    setManualValue(formatted);

    const iso = toIsoDate(formatted);
    if (iso) {
      onChange(iso);
    } else if (!formatted.trim()) {
      onChange('');
    }
  };

  return (
    <div>
      {label && <div className="text-[11px] font-black text-[#475467] mb-1">{label}</div>}
      <div className="relative">
        <input
          type="date"
          ref={inputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="absolute inset-0 opacity-0 pointer-events-none w-0 h-0 z-0"
          aria-label={label ? t("common.selectDate", { label }) : t("common.selectDateGeneric")}
          tabIndex={-1}
        />
        <input
          type="text"
          value={manualValue}
          onChange={(e) => handleTextChange(e.target.value)}
          placeholder="dd/mm/yyyy"
          inputMode="numeric"
          className={`${cleanedClass} relative z-20 cursor-text pe-8`}
          aria-label={label ? t("common.enterDate", { label }) : t("common.enterDateGeneric")}
        />
        <button
          type="button"
          onClick={() => {
            try {
              inputRef.current?.showPicker();
            } catch {}
          }}
          className="absolute end-1 top-1/2 z-30 flex h-9 w-9 -translate-y-1/2 items-center justify-center text-[#98A2B3] hover:text-[#475467] transition-colors"
          aria-label={label ? t("common.chooseDate", { label }) : t("common.chooseDateGeneric")}
        >
          <Calendar size={16} />
        </button>
      </div>
    </div>
  );
}

// ─── SecteurDropdown ─────────────────────────────────────────────────────────

export function SecteurDropdown({
  sectors,
  selectedSecteur,
  onSelect,
  uniteLabel,
  loading = false,
  allowAll = true,
}: {
  sectors: { code: string; libelle: string }[];
  selectedSecteur: string;
  onSelect: (code: string) => void;
  uniteLabel?: string;
  loading?: boolean;
  allowAll?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const currentLabel = loading
    ? t("common.loadingCenters")
    : selectedSecteur
      ? (sectors.find(s => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
      : (allowAll ? `${t("common.allCenters")}${uniteLabel ? ` — ${uniteLabel}` : ''}` : t("common.selectCenter"));

  return (
    <div ref={ref} className="relative w-full sm:w-auto max-w-full">
      <button
        type="button"
        disabled={loading}
        onClick={() => !loading && setOpen(o => !o)}
        className="filter-trigger flex w-full sm:w-auto items-center gap-2 ps-4 pe-3 py-2.5 bg-white border border-[#E4E7EC] rounded-lg text-xs font-semibold text-[#344054] hover:border-brand-500 hover:text-brand-700 transition-colors min-w-0 sm:min-w-[200px] max-w-full justify-between disabled:opacity-60 disabled:cursor-wait"
      >
        <span className="flex min-w-0 items-center gap-2">
          <MapPin size={14} className={`shrink-0 ${selectedSecteur ? 'text-[#245A83]' : 'text-[#98A2B3]'}`} />
          <span className={`min-w-0 truncate ${selectedSecteur ? 'text-brand-700 font-bold' : ''}`}>{currentLabel}</span>
        </span>
        <ChevronDown size={14} className="text-[#98A2B3] shrink-0" />
      </button>

      {open && (
        <div className="filter-menu absolute top-full inset-x-0 sm:inset-x-auto sm:start-0 mt-2 w-full sm:w-64 bg-white border border-[#E4E7EC] rounded-xl shadow-xl z-50 overflow-hidden max-h-[min(70vh,20rem)] overflow-y-auto">
          {allowAll && (
            <>
              <button
                type="button"
                onClick={() => { onSelect(''); setOpen(false); }}
                className={`w-full text-left px-4 py-3 text-xs font-bold flex items-center gap-2 transition-colors ${
                  !selectedSecteur
                    ? 'bg-blue-50 text-[#245A83]'
                    : 'text-[#344054] hover:bg-[#F9FAFB]'
                }`}
              >
                <span className="w-5 h-5 rounded-lg bg-slate-100 text-slate-600 flex items-center justify-center text-[9px] font-black shrink-0">
                  ✦
                </span>
                {t("common.allCenters")}{uniteLabel ? ` — ${uniteLabel}` : ''}
              </button>
              <div className="border-t border-[#F2F4F7]" />
            </>
          )}
          {sectors.length === 0 && !loading && (
            <p className="px-4 py-3 text-xs text-[#667085] font-medium">
              {t("common.noCentersLoaded")}
            </p>
          )}
          {sectors.map(s => (
            <button
              key={s.code}
              type="button"
              onClick={() => { onSelect(s.code); setOpen(false); }}
              className={`w-full text-left px-4 py-3 text-xs font-bold flex items-center gap-2 transition-colors ${
                selectedSecteur === s.code
                  ? 'bg-blue-50 text-[#245A83]'
                  : 'text-[#344054] hover:bg-[#F9FAFB]'
              }`}
            >
              <span className="w-5 h-5 rounded-lg bg-blue-50 text-[#245A83] flex items-center justify-center text-[9px] font-black shrink-0">
                {s.code}
              </span>
              {s.libelle}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
