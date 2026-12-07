"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Printer } from "lucide-react";
import {
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiUrl } from "../lib/api";
import { BackButton } from "./ui";
import { escapeHtml } from "../../lib/escape";
import "../../lib/i18n";

const METER_STATUS_KEYS: Record<string, string> = {
    '10': 'running',
    '11': 'noWater',
    '12': 'unusedLine',
    '13': 'indexExceeded',
    '14': 'meterCut',
    '15': 'well',
    '16': 'landLot',
    '17': 'closedNiche',
    '18': 'uninhabitedHouse',
    '19': 'unusedLine',
    '20': 'stopped',
    '21': 'brokenClock',
    '22': 'waterShortage',
    '30': 'noMeter',
    '40': 'cancelled',
    '41': 'unconnected',
};

function meterStatusLabel(etatcpt: string, etatLabel: string | undefined, t: (key: string) => string) {
  const statusKey = METER_STATUS_KEYS[etatcpt];
  return statusKey ? t(`nominativeTable.meterStatus.${statusKey}`) : etatLabel || etatcpt || '—';
}

function etatBadge(etatcpt: string, etatLabel: string | undefined, t: (key: string) => string) {
  const label = meterStatusLabel(etatcpt, etatLabel, t);
  const leading = (etatcpt || '').charAt(0);
  switch (leading) {
    case '1': // 10-19: active states
      return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">{label}</span>;
    case '2': // 20-29: stopped states
      return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200 whitespace-nowrap">{label}</span>;
    case '3': // 30-39: no meter
      return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 text-teal-700 border border-teal-200 whitespace-nowrap">{label}</span>;
    case '4': // 40-49: cancelled
      return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap">{label}</span>;
    default:
      return <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-slate-50 text-slate-500 border border-slate-200 whitespace-nowrap">{label}</span>;
  }
}

export function NominativeTable({ subscribers, loading, accentColor = "blue", consecutiveEtatColumn, selectedNumabs = [], onSelectedNumabsChange, printedSubscribersRef, onInvoiceViewChange, showInstitution = false }: { subscribers: any[]; loading: boolean; accentColor?: string; consecutiveEtatColumn?: { field: string; label: string; activeClass: string; hoverClass: string }; selectedNumabs?: string[]; onSelectedNumabsChange?: (numabs: string[]) => void; printedSubscribersRef?: any; onInvoiceViewChange?: (viewing: boolean) => void; showInstitution?: boolean }) {
  const { t, i18n } = useTranslation();
  const [hoveredSub, setHoveredSub] = useState<any>(null);
  const [mousePos, setMousePos] = useState({ x: 0, y: 0 });
  const [isViewingInvoices, setIsViewingInvoices] = useState(false);

  const handleInvoiceViewChange = (viewing: boolean) => {
    setIsViewingInvoices(viewing);
    if (onInvoiceViewChange) onInvoiceViewChange(viewing);
  };

  const accentMap: any = {
    blue: { spinner: "border-[#245A83]", badge: "bg-blue-50 text-[#245A83] border-blue-200", dot: "bg-[#245A83]" },
    rose: { spinner: "border-rose-500", badge: "bg-rose-50 text-rose-600 border-rose-200", dot: "bg-rose-500" },
    amber: { spinner: "border-amber-500", badge: "bg-amber-50 text-amber-600 border-amber-200", dot: "bg-amber-500" },
    cyan: { spinner: "border-cyan-500", badge: "bg-cyan-50 text-cyan-600 border-cyan-200", dot: "bg-cyan-500" },
  };
  const style = accentMap[accentColor] || accentMap.blue;
  void style;

  return (
    <div className="overflow-x-auto table-scroll relative">
      {/* Hover Tooltip Card — hidden while the invoice panel is open */}
      {hoveredSub && !isViewingInvoices && (
        <div
          className="fixed z-[9999] pointer-events-none transition-opacity duration-150"
          style={{
            top: Math.max(8, Math.min(mousePos.y + 18, (typeof window !== 'undefined' ? window.innerHeight : 800) - 340)),
            left: Math.max(8, Math.min(mousePos.x + 18, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 340)),
          }}
        >
          <div className="bg-white rounded-2xl shadow-2xl border border-[#E4E7EC] p-5 w-[min(20rem,calc(100vw-2rem))]">
            <div className="flex items-center gap-3 mb-4 pb-4 border-b border-[#F2F4F7]">
              <div className={`p-2.5 rounded-xl border ${style.badge}`}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-black text-[#101828] text-sm truncate">{hoveredSub.name}</p>
                <p className="text-[11px] font-bold text-[#667085] mt-0.5">N° {hoveredSub.numab}</p>
              </div>
              <div className={`w-2 h-2 rounded-full flex-shrink-0 ${style.dot}`}></div>
            </div>
            <div className="space-y-2.5">
              <div className="flex justify-between items-start gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider whitespace-nowrap">{t("nominativeTable.address")}</span>
                <span className="text-[12px] font-medium text-[#475467] text-right leading-tight">
                  {[hoveredSub.adresse, hoveredSub.bloc ? `Bl. ${hoveredSub.bloc}` : '', hoveredSub.ndom ? `N°${hoveredSub.ndom}` : ''].filter(Boolean).join(' · ') || '—'}
                </span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.tour")}</span>
                <span className="text-[12px] font-bold text-[#245A83]">{hoveredSub.tournee ? `T-${hoveredSub.tournee}` : '—'}</span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.serialNumber")}</span>
                <span className="text-[12px] font-medium text-[#475467]">{hoveredSub.numser || '—'}</span>
              </div>
              {hoveredSub.nouvelx != null && (
                <div className="flex justify-between items-center gap-3">
                  <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.newIndex")}</span>
                  <span className="text-[12px] font-bold text-[#101828]">{hoveredSub.nouvelx.toLocaleString(i18n.language)}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.type")}</span>
                <span className="text-[12px] font-medium text-[#475467] text-right">{hoveredSub.type || '—'}</span>
              </div>
              <div className="flex justify-between items-center gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.state")}</span>
                <span className="text-[12px]">{etatBadge(hoveredSub.etatcpt, hoveredSub.etat_label, t)}</span>
              </div>
              {consecutiveEtatColumn && (
                <div className="flex justify-between items-center gap-3">
                  <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{consecutiveEtatColumn.label}</span>
                  <span className={`text-[12px] font-black ${consecutiveEtatColumn.hoverClass}`}>{hoveredSub[consecutiveEtatColumn.field] ?? 0}</span>
                </div>
              )}
              <div className="flex justify-between items-center gap-3">
                <span className="text-[10px] font-bold text-[#98A2B3] uppercase tracking-wider">{t("nominativeTable.orderNumber")}</span>
                <span className="text-[12px] font-medium text-[#475467]">{hoveredSub.numordre || '—'}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="p-12 flex justify-center items-center">
          <div className="spinner-premium" style={{ width: 32, height: 32 }}></div>
        </div>
      ) : (
        <PaginatedNominativeTable subscribers={subscribers} style={style} setHoveredSub={setHoveredSub} setMousePos={setMousePos} consecutiveEtatColumn={consecutiveEtatColumn} selectedNumabs={selectedNumabs} onSelectedNumabsChange={onSelectedNumabsChange} printedSubscribersRef={printedSubscribersRef} onInvoiceViewChange={handleInvoiceViewChange} showInstitution={showInstitution} />
      )}
    </div>
  );
}


function PaginatedNominativeTable({ subscribers, style, setHoveredSub, setMousePos, consecutiveEtatColumn, selectedNumabs = [], onSelectedNumabsChange, printedSubscribersRef, onInvoiceViewChange, showInstitution = false }: any) {
  const { t, i18n } = useTranslation();
  void style;
  const ITEMS_PER_PAGE = 20;
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<string>('numab');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [filterText, setFilterText] = useState('');
  const [etatFilter, setEtatFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [tourneeFilter, setTourneeFilter] = useState('ALL');
  const subscriberSearchRef = useRef<HTMLInputElement | null>(null);
  const [selectedSubForInvoices, setSelectedSubForInvoices] = useState<any>(null);
  const [invoices, setInvoices] = useState<any[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [invoicePage, setInvoicePage] = useState(1);
  const [invoiceFilter, setInvoiceFilter] = useState<'ALL' | 'PAID' | 'UNPAID'>('ALL');
  const [invoiceChartTab, setInvoiceChartTab] = useState<'amount' | 'volume'>('amount');
  const [hoveredInvoicePeriod, setHoveredInvoicePeriod] = useState<string | null>(null);
  const INVOICES_PER_PAGE = 20;

  useEffect(() => {
    const applyQueuedSearch = () => {
      try {
      const queuedSearch = window.sessionStorage.getItem('epeor:subscriber-search');
      if (queuedSearch === null) return;
      window.sessionStorage.removeItem('epeor:subscriber-search');
      setFilterText(queuedSearch);
      requestAnimationFrame(() => subscriberSearchRef.current?.focus());
      } catch {
        // The subscriber list remains usable when session storage is unavailable.
      }
    };

    applyQueuedSearch();
    window.addEventListener('epeor:subscriber-search', applyQueuedSearch);
    return () => window.removeEventListener('epeor:subscriber-search', applyQueuedSearch);
  }, []);

  const handleRowClick = async (sub: any) => {
    setSelectedSubForInvoices(sub);
    setHoveredInvoicePeriod(null);
    if (onInvoiceViewChange) onInvoiceViewChange(true);
    setLoadingInvoices(true);
    setInvoicePage(1);
    try {
      const res = await fetch(apiUrl(`/abonne_factures?numab=${sub.numab}`));
      const data = await res.json();
      setInvoices(data || []);
    } catch (e) {
      console.error(e);
      setInvoices([]);
    }
    setLoadingInvoices(false);
  };

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  const etatOptions = Array.from(new Set<string>(subscribers.map((sub: any) => String(sub.etat_label || sub.etatcpt || '').trim()).filter((value: string) => Boolean(value)))).sort((a: string, b: string) => a.localeCompare(b, 'fr'));
  const typeOptions = Array.from(new Set<string>(subscribers.map((sub: any) => String(sub.type || '').trim()).filter((value: string) => Boolean(value)))).sort((a: string, b: string) => a.localeCompare(b, 'fr'));
  const tourneeOptions = Array.from(new Set<string>(subscribers.map((sub: any) => String(sub.tournee || '').trim()).filter((value: string) => Boolean(value)))).sort((a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true }));

  const filtered = subscribers.filter((sub: any) => {
    const subEtat = String(sub.etat_label || sub.etatcpt || '').trim();
    const subType = String(sub.type || '').trim();
    const subTournee = String(sub.tournee || '').trim();
    if (etatFilter !== 'ALL' && subEtat !== etatFilter) return false;
    if (typeFilter !== 'ALL' && subType !== typeFilter) return false;
    if (tourneeFilter !== 'ALL' && subTournee !== tourneeFilter) return false;
    if (!filterText) return true;
    const q = filterText.toLowerCase();
    return (
      (sub.numab || '').toLowerCase().includes(q) ||
      (sub.name || '').toLowerCase().includes(q) ||
      (sub.adresse || '').toLowerCase().includes(q) ||
      (sub.numser || '').toLowerCase().includes(q) ||
      (sub.type || '').toLowerCase().includes(q) ||
      (sub.institution || '').toLowerCase().includes(q) ||
      (sub.etat_label || '').toLowerCase().includes(q) ||
      (sub.tournee || '').toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered].sort((a: any, b: any) => {
    if (consecutiveEtatColumn && sortKey === consecutiveEtatColumn.field) {
      const na = Number(a[consecutiveEtatColumn.field]) || 0;
      const nb = Number(b[consecutiveEtatColumn.field]) || 0;
      const cmp = na - nb;
      return sortDir === 'asc' ? cmp : -cmp;
    }
    const va = (a[sortKey] ?? '').toString().toLowerCase();
    const vb = (b[sortKey] ?? '').toString().toLowerCase();
    const cmp = va.localeCompare(vb, 'fr', { numeric: true });
    return sortDir === 'asc' ? cmp : -cmp;
  });

  useEffect(() => {
    if (printedSubscribersRef) {
      printedSubscribersRef.current = sorted;
    }
  }, [sorted, printedSubscribersRef]);

  if (selectedSubForInvoices) {
    const formatYMD = (d: string) => {
      if (!d || d.length !== 8) return d;
      return `${d.substring(6, 8)}-${d.substring(4, 6)}-${d.substring(0, 4)}`;
    };

    const formatDatFact = (d: string, p: string) => {
      if (!d || d.length !== 8) return d;
      const year = d.substring(0, 4);
      const month = d.substring(4, 6);

      const numP = Number(p);
      if (numP === 3) {
        const quarter = { "03": 1, "06": 2, "09": 3, "12": 4 }[month];
        if (quarter) return `${t("meterReading.quarter", { ordinal: quarter })} ${year}`;
      }

      return `${month}-${year}`;
    };

    const formatInvoiceRef = (d: string, type: string) => {
      if (!d || d.length !== 8) return `---/${type || ''}`;
      const year = d.substring(0, 4);
      const month = d.substring(4, 6);
      return `${month}-${year}/${type || ''}`;
    };

    const formatModalite = (m: string) => {
      if (!m) return '---';
      const mod = m.trim().toUpperCase();
      const map: Record<string, string> = {
        ES: "cash",
        VB: "bankTransfer",
        VP: "postalTransfer",
        CB: "bankCheck",
        CP: "postalCheck",
        PT: "terminalPayment",
        EP: "onlinePayment",
        MP: "mobilePayment",
      };
      return map[mod] ? t(`nominativeTable.paymentMethods.${map[mod]}`) : mod;
    };

    const filteredInvoices = invoices
      .filter((inv: any) => {
        const isPaid = inv.DATREG && inv.DATREG.trim() !== '' && inv.DATREG !== '00000000' && inv.DATREG !== '19000101';
        if (invoiceFilter === 'PAID') return isPaid;
        if (invoiceFilter === 'UNPAID') return !isPaid;
        return true;
      })
      .sort((a: any, b: any) => {
        const da = a.DATFACT || '';
        const db = b.DATFACT || '';
        return da.localeCompare(db);
      });

    const totals = filteredInvoices.reduce((acc: any, inv: any) => {
      const isPaid = inv.DATREG && inv.DATREG.trim() !== '' && inv.DATREG !== '00000000' && inv.DATREG !== '19000101';
      const amount = parseFloat(inv.MONTTC) || 0;
      if (isPaid) {
        acc.paidAmount += amount;
        acc.paidCount += 1;
      } else {
        acc.unpaidAmount += amount;
        acc.unpaidCount += 1;
      }
      return acc;
    }, { paidAmount: 0, paidCount: 0, unpaidAmount: 0, unpaidCount: 0 });

    const invoiceChartData = filteredInvoices.map((inv: any) => ({
      period: formatDatFact(inv.DATFACT, inv.PERIODE),
      type: inv.TYPE || t("nominativeTable.invoice"),
      amount: Number(inv.MONTTC) || 0,
      volume: Number(inv.QTE) || 0,
    }));
    const isAmountChart = invoiceChartTab === 'amount';
    const chartDataKey = isAmountChart ? 'amount' : 'volume';
    const chartName = isAmountChart ? t("nominativeTable.amountTtc") : t("nominativeTable.waterVolume");
    const chartUnit = isAmountChart ? 'DA' : 'm³';
    const chartColor = isAmountChart ? '#245A83' : '#0F766E';

    const parseInvoiceDate = (value: unknown) => {
      const rawDate = String(value ?? '').trim();
      const match = rawDate.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
      if (!match || rawDate === '00000000' || rawDate === '19000101') return null;
      const [, year, month, day] = match;
      const timestamp = Date.UTC(Number(year), Number(month) - 1, Number(day));
      const dateValue = new Date(timestamp);
      if (dateValue.getUTCFullYear() !== Number(year) || dateValue.getUTCMonth() !== Number(month) - 1 || dateValue.getUTCDate() !== Number(day)) return null;
      return timestamp;
    };
    const now = new Date();
    const todayTimestamp = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const paymentDelayByInvoice = new Map<any, number | null>();
    for (const invoice of invoices) {
      const issuedAt = parseInvoiceDate(invoice.DATSAISIE);
      const registeredAt = parseInvoiceDate(invoice.DATREG);
      const isPaid = registeredAt !== null;
      const endDate = isPaid ? registeredAt : todayTimestamp;
      paymentDelayByInvoice.set(
        invoice,
        issuedAt === null ? null : Math.max(0, Math.floor((endDate - issuedAt) / 86_400_000))
      );
    }
    const analyzedPaymentDelays = Array.from(paymentDelayByInvoice.values())
      .filter((delay): delay is number => delay !== null);
    const averageInvoiceDelay = analyzedPaymentDelays.length
      ? analyzedPaymentDelays.reduce((sum, delay) => sum + delay, 0) / analyzedPaymentDelays.length
      : null;
    const maximumInvoiceDelay = analyzedPaymentDelays.length
      ? Math.max(...analyzedPaymentDelays)
      : null;
    const paymentRhythm = averageInvoiceDelay === null
      ? 0
      : averageInvoiceDelay <= 30
        ? 1
        : averageInvoiceDelay <= 40
          ? 2
          : averageInvoiceDelay <= 50
            ? 3
            : averageInvoiceDelay <= 60
              ? 4
              : 5;
    const paymentRhythmLabel = paymentRhythm === 0
      ? t("nominativeTable.insufficientData")
      : paymentRhythm === 5 && averageInvoiceDelay! > 90
        ? t("nominativeTable.reluctantPayerOver90")
        : [
          t("nominativeTable.paymentRhythm.good"),
          t("nominativeTable.paymentRhythm.moderate"),
          t("nominativeTable.paymentRhythm.late"),
          t("nominativeTable.paymentRhythm.poor"),
          t("nominativeTable.paymentRhythm.reluctant"),
        ][paymentRhythm - 1];
    const paymentRhythmClass = paymentRhythm === 0
      ? 'border-slate-200 bg-slate-100 text-slate-700'
      : [
      'border-emerald-200 bg-emerald-50 text-emerald-700',
      'border-sky-200 bg-sky-50 text-sky-700',
      'border-amber-200 bg-amber-50 text-amber-700',
      'border-rose-200 bg-rose-50 text-rose-700',
        'border-red-300 bg-red-100 text-red-800',
      ][paymentRhythm - 1];
    const historyPaidCount = invoices.filter((inv: any) => {
      const rawDate = String(inv.DATREG ?? '').trim();
      return rawDate !== '' && rawDate !== '00000000' && rawDate !== '19000101';
    }).length;
    const handlePrintInvoices = async () => {
      const jsPDF = (await import('jspdf')).default;
      const { default: autoTable } = await import('jspdf-autotable');
      const doc = new jsPDF("p", "pt", "a4");
      const pageWidth = doc.internal.pageSize.width;

      // HEADER
      const loadImage = (url: string): Promise<HTMLImageElement> => {
        return new Promise((resolve, reject) => {
          const img = new Image();
          img.src = url;
          img.onload = () => resolve(img);
          img.onerror = (e) => reject(e);
        });
      };

      try {
        const logoImg = await loadImage("/ade.png");
        doc.addImage(logoImg, "PNG", 40, 25, 150, 40);
      } catch (e) {
        console.error("Failed to load logo, falling back to text:", e);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(16);
        doc.setTextColor(13, 131, 222);
        doc.text("Algérienne Des Eaux", 40, 40);
      }

      // TITLE
      doc.setFont("helvetica", "bold");
      doc.setFontSize(11);
      doc.setTextColor(16, 24, 40);
      doc.text(t("nominativeTable.invoiceHistory").toLocaleUpperCase(i18n.language), pageWidth / 2, 45, { align: 'center' });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(71, 84, 103);
      doc.text(`${t("nominativeTable.unit")} : 26 - MEDEA`, pageWidth - 40, 35, { align: 'right' });
      doc.text(`${t("nominativeTable.center")} : S02 - BERROUAGHIA`, pageWidth - 40, 47, { align: 'right' });

      // SUBSCRIBER INFO BOX
      doc.setDrawColor(228, 231, 236);
      doc.setFillColor(249, 250, 251);
      doc.roundedRect(40, 105, pageWidth - 80, 75, 5, 5, 'FD');

      doc.setFontSize(9);
      doc.setTextColor(102, 112, 133);
      doc.text(`${t("nominativeTable.subscriber")} :`, 50, 125);
      doc.text(`${t("nominativeTable.reference")} :`, 50, 140);
      doc.text(`${t("nominativeTable.address")} :`, 50, 155);
      doc.text(`${t("nominativeTable.type")} :`, 50, 170);

      doc.text(`${t("nominativeTable.tour")} :`, pageWidth / 2 + 20, 125);
      doc.text(`${t("nominativeTable.state")} :`, pageWidth / 2 + 20, 140);
      doc.text(`${t("nominativeTable.meter")} :`, pageWidth / 2 + 20, 155);

      doc.setTextColor(16, 24, 40);
      doc.setFont("helvetica", "normal");
      doc.text(selectedSubForInvoices.name || '---', 105, 125);
      doc.text(selectedSubForInvoices.numab || '---', 105, 140);
      const addr = [selectedSubForInvoices.adresse, selectedSubForInvoices.bloc ? `Bl. ${selectedSubForInvoices.bloc}` : '', selectedSubForInvoices.ndom ? `N°${selectedSubForInvoices.ndom}` : ''].filter(Boolean).join(' · ') || '---';
      doc.text(addr, 105, 155);
      doc.text(selectedSubForInvoices.type || '---', 105, 170);

      doc.text(selectedSubForInvoices.tournee ? `T-${selectedSubForInvoices.tournee}` : '---', pageWidth / 2 + 80, 125);
      const etatLabel = meterStatusLabel(selectedSubForInvoices.etatcpt, selectedSubForInvoices.etat_label, t);
      doc.text(etatLabel, pageWidth / 2 + 80, 140);
      doc.text(selectedSubForInvoices.numser || '---', pageWidth / 2 + 80, 155);

      // FILTER & SUMMARY INFO
      doc.setFont("helvetica", "bold");
      doc.setTextColor(102, 112, 133);
      doc.text(`${t("nominativeTable.filter")} : ${invoiceFilter === 'ALL' ? t("nominativeTable.allInvoices") : invoiceFilter === 'PAID' ? t("nominativeTable.paidInvoices") : t("nominativeTable.unpaidInvoices")}`, 40, 205);

      const formatPDFNumber = (num: number) => num.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202F/g, ' ').replace(/\s/g, ' ');

      const totalTtc = filteredInvoices.reduce((acc: number, inv: any) => acc + (parseFloat(inv.MONTTC) || 0), 0);
      doc.text(`${t("nominativeTable.total")} : ${formatPDFNumber(totalTtc)} DA (${filteredInvoices.length} ${t("nominativeTable.invoices")})`, pageWidth - 40, 205, { align: 'right' });

      // TABLE
      const tableColumn = [t("nominativeTable.date"), t("nominativeTable.reference"), t("nominativeTable.type"), `${t("nominativeTable.amount")} (DA)`, t("nominativeTable.paymentDate"), t("nominativeTable.paymentMethod"), t("nominativeTable.status"), t("nominativeTable.receiptOrCheck")];
      const tableRows: any[] = [];

      filteredInvoices.forEach((inv: any) => {
        const isPaid = inv.DATREG && inv.DATREG.trim() !== '' && inv.DATREG !== '00000000' && inv.DATREG !== '19000101';
        tableRows.push([
          formatDatFact(inv.DATFACT, inv.PERIODE),
          formatInvoiceRef(inv.DATFACT, inv.TYPE),
          inv.TYPE || '---',
          formatPDFNumber(parseFloat(inv.MONTTC)),
          isPaid ? formatYMD(inv.DATREG) : '---',
          formatModalite(inv.MODALITE),
          isPaid ? t("nominativeTable.paid") : t("nominativeTable.unpaid"),
          (inv.NUMREC || inv.CHEQUE) ? `${inv.NUMREC || ''} ${inv.CHEQUE || ''}`.trim() : '---'
        ]);
      });

      autoTable(doc, {
        head: [tableColumn],
        body: tableRows,
        foot: [
          [t("nominativeTable.paidTotal"), "", "", `${formatPDFNumber(totals.paidAmount)} DA`, "", "", `${totals.paidCount} ${t("nominativeTable.invoiceAbbreviation")}`, ""],
          [t("nominativeTable.unpaidTotal"), "", "", `${formatPDFNumber(totals.unpaidAmount)} DA`, "", "", `${totals.unpaidCount} ${t("nominativeTable.invoiceAbbreviation")}`, ""]
        ],
        showFoot: 'lastPage',
        startY: 215,
        theme: 'grid',
        styles: { fontSize: 8, font: 'helvetica' },
        headStyles: { fillColor: [13, 131, 222], textColor: 255, fontStyle: 'bold' },
        footStyles: { fillColor: [245, 247, 250], textColor: [16, 24, 40], fontStyle: 'bold' },
        columnStyles: {
          2: { halign: 'right' },
          3: { halign: 'center' },
          5: { halign: 'center' }
        },
        alternateRowStyles: { fillColor: [249, 250, 251] },
      });

      doc.autoPrint();
      const blobUrl = String(doc.output('bloburl'));
      const printWindow = window.open(blobUrl, '_blank');
      if (!printWindow) {
        alert(t("nominativeTable.allowPopupsToPrint"));
        URL.revokeObjectURL(blobUrl);
        return;
      }
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
    };

    return (
      <div className="bg-white flex flex-col animate-in fade-in duration-300">
        <div className="p-6 border-b border-[#F2F4F7] flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-[#F9FAFB]">
          <BackButton
            onClick={() => { setSelectedSubForInvoices(null); if (onInvoiceViewChange) onInvoiceViewChange(false); }}
            className="mb-0 self-start"
          >
            {t("nominativeTable.backToList")}
          </BackButton>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="invoice-filter" className="text-[11px] font-bold text-[#667085] uppercase tracking-wider">{t("nominativeTable.filter")} :</label>
            <div className="relative">
              <select
                id="invoice-filter"
                value={invoiceFilter}
                onChange={(e) => { setInvoiceFilter(e.target.value as any); setInvoicePage(1); }}
                className="pl-3 pr-9 py-1.5 bg-white border border-[#D0D5DD] rounded-lg text-xs font-bold text-[#101828] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#245A83]/20 focus:border-[#245A83] transition-all cursor-pointer appearance-none"
              >
                <option value="ALL">{t("nominativeTable.allInvoices")}</option>
                <option value="PAID">{t("nominativeTable.paidInvoices")}</option>
                <option value="UNPAID">{t("nominativeTable.unpaidInvoices")}</option>
              </select>
              <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-[#667085]">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
              </div>
            </div>

            <div className="h-6 w-px bg-[#E4E7EC] mx-1"></div>

            <button
              onClick={handlePrintInvoices}
              disabled={filteredInvoices.length === 0}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#D0D5DD] rounded-lg text-xs font-bold text-[#475467] hover:bg-gray-50 hover:text-[#101828] transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              title={t("nominativeTable.printList")}
            >
              <Printer size={14} /> {t("nominativeTable.print")}
            </button>
          </div>
        </div>

        <section className="grid grid-cols-2 gap-3 border-b border-[#F2F4F7] bg-white px-4 py-4 sm:grid-cols-4 sm:px-6">
          <div>
            <span className="block text-xs font-semibold text-[#667085]">{t("nominativeTable.subscriberCode")}</span>
            <strong className="text-sm text-[#101828]">{selectedSubForInvoices.numab || '—'}</strong>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="block text-xs font-semibold text-[#667085]">{t("nominativeTable.companyName")}</span>
            <strong className="break-words text-sm text-[#101828]">
              {selectedSubForInvoices.raisonSociale || selectedSubForInvoices.raison_sociale || selectedSubForInvoices.name || '—'}
            </strong>
          </div>
          <div>
            <span className="block text-xs font-semibold text-[#667085]">{t("nominativeTable.block")}</span>
            <strong className="text-sm text-[#101828]">{selectedSubForInvoices.bloc || '—'}</strong>
          </div>
          <div>
            <span className="block text-xs font-semibold text-[#667085]">{t("nominativeTable.homeNumber")}</span>
            <strong className="text-sm text-[#101828]">{selectedSubForInvoices.ndom || '—'}</strong>
          </div>
        </section>

        {!loadingInvoices && (
          <section aria-label={t("nominativeTable.paymentRegularity")} className="border-b border-[#F2F4F7] bg-[#FCFCFD] px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-sm font-black text-[#101828]">{t("nominativeTable.paymentRegularity")}</h3>
                <span className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-black ${paymentRhythmClass}`}>
                  {paymentRhythmLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="block text-[#667085]">{t("nominativeTable.paidInvoices")}</span>
                  <strong className="text-[#101828]">{historyPaidCount} / {invoices.length}</strong>
                </div>
                <div>
                  <span className="block text-[#667085]">{t("nominativeTable.analyzedInvoices")}</span>
                  <strong className="text-[#101828]">{analyzedPaymentDelays.length} / {invoices.length}</strong>
                </div>
                <div>
                  <span className="block text-[#667085]">{t("nominativeTable.averageDelay")}</span>
                  <strong className="text-[#101828]">{averageInvoiceDelay === null ? '—' : t("nominativeTable.days", { count: Math.round(averageInvoiceDelay) })}</strong>
                </div>
                <div>
                  <span className="block text-[#667085]">{t("nominativeTable.maximumDelay")}</span>
                  <strong className="text-[#101828]">{maximumInvoiceDelay === null ? '—' : t("nominativeTable.days", { count: maximumInvoiceDelay })}</strong>
                </div>
              </div>
            </div>
          </section>
        )}

        <div className="flex-1 overflow-x-auto p-0">
          {loadingInvoices ? (
            <div className="flex justify-center items-center py-20">
              <div className="spinner-premium" style={{ width: 40, height: 40 }}></div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F9FAFB] text-[#475467] text-[11px] uppercase tracking-wider font-bold">
                  <th className="px-6 py-5 border-b border-[#F2F4F7]">{t("nominativeTable.period")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7]">{t("nominativeTable.reference")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7]">{t("nominativeTable.type")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.amountTtc")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.delaySinceEntry")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.paymentDate")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.paymentMethod")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-center">{t("nominativeTable.status")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.receiptNumber")}</th>
                  <th className="px-6 py-5 border-b border-[#F2F4F7] text-right">{t("nominativeTable.checkOrDepositNumber")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F7]">
                {filteredInvoices.length > 0 ? filteredInvoices.slice((invoicePage - 1) * INVOICES_PER_PAGE, invoicePage * INVOICES_PER_PAGE).map((inv: any, i: number) => {
                  const isPaid = inv.DATREG && inv.DATREG.trim() !== '' && inv.DATREG !== '00000000' && inv.DATREG !== '19000101';
                  const paymentDelay = paymentDelayByInvoice.get(inv);
                  return (
                    <tr
                      key={i}
                      onMouseEnter={() => setHoveredInvoicePeriod(formatDatFact(inv.DATFACT, inv.PERIODE))}
                      onMouseLeave={() => setHoveredInvoicePeriod(null)}
                      className={`transition-colors ${hoveredInvoicePeriod === formatDatFact(inv.DATFACT, inv.PERIODE) ? 'bg-signal-50' : 'hover:bg-[#F9FAFB]'}`}
                    >
                      <td className="px-6 py-4 font-bold text-[13px] text-[#101828]">{formatDatFact(inv.DATFACT, inv.PERIODE)}</td>
                      <td className="px-6 py-4 font-medium text-[13px] text-[#245A83] font-mono">{formatInvoiceRef(inv.DATFACT, inv.TYPE)}</td>
                      <td className="px-6 py-4 font-medium text-[13px] text-[#667085]">{inv.TYPE || '---'}</td>
                      <td className="px-6 py-4 font-black text-[13px] text-[#101828] text-right">{inv.MONTTC.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DA</td>
                      <td className="px-6 py-4 font-bold text-[12px] text-right text-[#475467]">
                        {paymentDelay === null || paymentDelay === undefined
                          ? '—'
                          : `${t("nominativeTable.daysShort", { count: paymentDelay })}${isPaid ? '' : ` · ${t("nominativeTable.inProgress")}`}`}
                      </td>
                      <td className="px-6 py-4 font-medium text-[13px] text-[#475467] text-right">{isPaid ? formatYMD(inv.DATREG) : '---'}</td>
                      <td className="px-6 py-4 font-medium text-[13px] text-[#667085] text-right">{formatModalite(inv.MODALITE)}</td>
                      <td className="px-6 py-4 text-center">
                        {isPaid ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-600 border border-emerald-100 uppercase">{t("nominativeTable.paid")}</span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-600 border border-rose-100 uppercase">{t("nominativeTable.unpaid")}</span>
                        )}
                      </td>
                      <td className="px-6 py-4 font-mono text-[12px] text-[#667085] text-right">{inv.NUMREC || '---'}</td>
                      <td className="px-6 py-4 font-mono text-[12px] text-[#667085] text-right">{String(inv.CHEQUE ?? '').trim() || '---'}</td>
                    </tr>
                  )
                }) : (
                  <tr>
                    <td colSpan={10} className="px-6 py-12 text-center text-[#667085] font-medium">{t("nominativeTable.noInvoicesForFilter")}</td>
                  </tr>
                )}
              </tbody>
              {filteredInvoices.length > 0 && (
                <tfoot>
                  <tr className="bg-emerald-50/40 font-bold border-t border-[#E4E7EC]">
                    <td colSpan={3} className="px-6 py-4 text-xs font-bold text-emerald-800 uppercase tracking-wider">{t("nominativeTable.paidTotal")}</td>
                    <td className="px-6 py-4 text-right text-[13px] font-black text-emerald-700 font-mono whitespace-nowrap">
                      {totals.paidAmount.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DA
                    </td>
                    <td colSpan={6} className="px-6 py-4 text-left text-xs text-emerald-600 font-medium">
                      {t("nominativeTable.invoiceCount", { count: totals.paidCount })}
                    </td>
                  </tr>
                  <tr className="bg-rose-50/40 font-bold border-t border-[#E4E7EC]">
                    <td colSpan={3} className="px-6 py-4 text-xs font-bold text-rose-800 uppercase tracking-wider">{t("nominativeTable.unpaidTotal")}</td>
                    <td className="px-6 py-4 text-right text-[13px] font-black text-rose-700 font-mono whitespace-nowrap">
                      {totals.unpaidAmount.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} DA
                    </td>
                    <td colSpan={6} className="px-6 py-4 text-left text-xs text-rose-600 font-medium">
                      {t("nominativeTable.invoiceCount", { count: totals.unpaidCount })}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </div>

        {/* Invoice Pagination Footer */}
        {filteredInvoices.length > 0 && !loadingInvoices && (
          <div className="pagination-footer rounded-b-2xl border-t border-[#F2F4F7] bg-[#F9FAFB] px-4 py-4 sm:px-6">
            <p className="min-w-0 text-xs font-bold text-[#667085]">
              Affichage {(invoicePage - 1) * INVOICES_PER_PAGE + 1}–{Math.min(invoicePage * INVOICES_PER_PAGE, filteredInvoices.length)} sur{" "}
              <span className="text-[#101828]">{filteredInvoices.length}</span> factures
            </p>
            <div className="pagination-controls">
              <button
                onClick={() => setInvoicePage(p => Math.max(1, p - 1))}
                disabled={invoicePage === 1}
                className="shrink-0 whitespace-nowrap rounded-xl border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-bold transition-colors hover:bg-[#F2F4F7] disabled:opacity-40 sm:px-4"
              >
                ← Précédent
              </button>
              <span className="shrink-0 whitespace-nowrap px-2 py-2 text-center text-xs font-bold text-[#475467] sm:px-4">
                Page {invoicePage} / {Math.max(1, Math.ceil(filteredInvoices.length / INVOICES_PER_PAGE))}
              </span>
              <button
                onClick={() => setInvoicePage(p => Math.min(Math.ceil(filteredInvoices.length / INVOICES_PER_PAGE), p + 1))}
                disabled={invoicePage === Math.max(1, Math.ceil(filteredInvoices.length / INVOICES_PER_PAGE))}
                className="shrink-0 whitespace-nowrap rounded-xl border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-bold transition-colors hover:bg-[#F2F4F7] disabled:opacity-40 sm:px-4"
              >
                Suivant →
              </button>
            </div>
          </div>
        )}

        {filteredInvoices.length > 0 && !loadingInvoices && (
          <section className="border-t border-[#F2F4F7] p-4 sm:p-6">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-black text-[#101828]">
                  {t("nominativeTable.evolutionOf")} {isAmountChart ? t("nominativeTable.amount") : t("nominativeTable.waterVolume")}
                </h3>
                <p className="mt-1 text-xs font-medium text-[#667085]">
                  {t("nominativeTable.byInvoicePoints", { count: filteredInvoices.length })}
                </p>
              </div>
              <div role="tablist" aria-label={t("nominativeTable.metricToDisplay")} className="inline-flex w-fit rounded-lg border border-[#E4E7EC] bg-[#F9FAFB] p-1">
                <button
                  id="invoice-chart-amount-tab"
                  type="button"
                  role="tab"
                  aria-selected={isAmountChart}
                  aria-controls="invoice-chart-panel"
                  onClick={() => setInvoiceChartTab('amount')}
                  className={`rounded-md px-3 py-2 text-xs font-bold transition-colors ${isAmountChart ? 'bg-white text-[#245A83] shadow-sm' : 'text-[#667085] hover:text-[#101828]'}`}
                >
                  {t("nominativeTable.amount")} (DA)
                </button>
                <button
                  id="invoice-chart-volume-tab"
                  type="button"
                  role="tab"
                  aria-selected={!isAmountChart}
                  aria-controls="invoice-chart-panel"
                  onClick={() => setInvoiceChartTab('volume')}
                  className={`rounded-md px-3 py-2 text-xs font-bold transition-colors ${!isAmountChart ? 'bg-white text-[#0F766E] shadow-sm' : 'text-[#667085] hover:text-[#101828]'}`}
                >
                  {t("nominativeTable.volume")} (m³)
                </button>
              </div>
            </div>
            <div id="invoice-chart-panel" role="tabpanel" aria-labelledby={isAmountChart ? 'invoice-chart-amount-tab' : 'invoice-chart-volume-tab'} className="overflow-x-auto">
              <div style={{ minWidth: Math.max(680, invoiceChartData.length * 52) }}>
                <ResponsiveContainer width="100%" height={320} minWidth={0}>
                  <ComposedChart
                    data={invoiceChartData}
                    margin={{ top: 8, right: 12, left: 8, bottom: 8 }}
                    onMouseMove={(state: any) => setHoveredInvoicePeriod(typeof state?.activeLabel === 'string' ? state.activeLabel : null)}
                    onMouseLeave={() => setHoveredInvoicePeriod(null)}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F2F4F7" />
                    <XAxis
                      dataKey="period"
                      interval={Math.max(0, Math.ceil(invoiceChartData.length / 12) - 1)}
                      tick={{ fontSize: 10, fill: '#667085' }}
                      tickMargin={10}
                    />
                    <YAxis
                      yAxisId={chartDataKey}
                      tickFormatter={(value) => Number(value).toLocaleString(i18n.language)}
                      tick={{ fontSize: 10, fill: '#667085' }}
                      width={72}
                    />
                    <Tooltip
                      labelFormatter={(label, payload) => {
                        const invoiceType = payload?.[0]?.payload?.type;
                        return invoiceType ? `${label} · ${invoiceType}` : label;
                      }}
                      formatter={(value) => [
                        `${Number(value ?? 0).toLocaleString(i18n.language, { maximumFractionDigits: 2 })} ${chartUnit}`,
                        chartName,
                      ]}
                    />
                    <Brush dataKey="period" height={22} stroke="#98A2B3" travellerWidth={10} />
                    {hoveredInvoicePeriod && (
                      <ReferenceLine x={hoveredInvoicePeriod} stroke="#C66A3D" strokeDasharray="4 4" />
                    )}
                    <Line
                      yAxisId={chartDataKey}
                      type="monotone"
                      dataKey={chartDataKey}
                      name={chartName}
                      stroke={chartColor}
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: chartColor }}
                      activeDot={{ r: 5 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        )}
      </div>
    );
  }

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * ITEMS_PER_PAGE;
  const pageItems = sorted.slice(start, start + ITEMS_PER_PAGE);
  const selectedSubscribers = sorted.filter((sub: any) => selectedNumabs.includes(sub.numab));

  const handlePrintSelected = () => {
    if (selectedSubscribers.length === 0) return;

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
    alert(t("nominativeTable.allowPopupsToPrint"));
      return;
    }

    const cell = (value: unknown) => escapeHtml(String(value ?? "—"));
    const rowsHtml = selectedSubscribers.map((sub: any) => `
      <tr>
        <td>${cell(sub.numab)}</td>
        <td>${cell(sub.name)}</td>
        <td>${cell([sub.adresse, sub.bloc ? `Bl. ${sub.bloc}` : "", sub.ndom ? `N°${sub.ndom}` : ""].filter(Boolean).join(" · ") || "—")}</td>
        <td>${cell(sub.tournee ? `T-${sub.tournee}` : "—")}</td>
        <td>${cell(sub.numser)}</td>
        <td>${cell(sub.nouvelx !== undefined ? Number(sub.nouvelx).toLocaleString("fr-FR") : "—")}</td>
        <td>${cell(sub.type)}</td>
        <td>${cell(meterStatusLabel(sub.etatcpt, sub.etat_label, t))}</td>
      </tr>
    `).join("");

    printWindow.document.write(`
      <!DOCTYPE html>
      <html lang="${i18n.language}" dir="${i18n.language.startsWith("ar") ? "rtl" : "ltr"}">
        <head>
          <meta charset="utf-8" />
          <title>${t("nominativeTable.selectedSubscribers")}</title>
          <style>
            body { font-family: 'Manrope', 'Segoe UI', sans-serif; color: #101828; margin: 24px; font-size: 11px; }
            .print-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 2px solid #F2F4F7; padding-bottom: 16px; margin-bottom: 18px; }
            .logo-section { display: flex; align-items: center; gap: 12px; }
            .logo-section img { height: 40px; width: auto; object-fit: contain; }
            .brand-name { color: #245A83; font-size: 14px; font-weight: 900; }
            .company-name { color: #667085; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
            .title-section { text-align: right; }
            h1 { font-size: 18px; margin: 0 0 6px; }
            p { color: #667085; margin: 0; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #D0D5DD; padding: 7px; text-align: left; }
            th { background: #F2F4F7; }
            tr { page-break-inside: avoid; }
            @media print { body { margin: 12mm; } }
          </style>
        </head>
        <body>
          <div class="print-header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="${t("nominativeTable.logoAlt")}" />
              <div>
                <div class="brand-name">HydroPilot</div>
                <div class="company-name">Algérienne Des Eaux</div>
              </div>
            </div>
            <div class="title-section">
              <h1>${t("nominativeTable.selectedSubscribers")}</h1>
              <p>${t("nominativeTable.subscriberCount", { count: selectedSubscribers.length.toLocaleString(i18n.language) })}</p>
              <p>${t("nominativeTable.editionDate")} : ${new Date().toLocaleDateString(i18n.language)}</p>
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>${t("nominativeTable.subscriberCode")}</th><th>${t("nominativeTable.companyName")}</th><th>${t("nominativeTable.address")}</th><th>${t("nominativeTable.tour")}</th>
                <th>${t("nominativeTable.serialNumber")}</th><th>${t("nominativeTable.newIndex")}</th><th>${t("nominativeTable.type")}</th><th>${t("nominativeTable.state")}</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };

  // Sortable header cell
  const Th = ({ label, field, align = 'left', px = 'px-6' }: { label: string; field: string; align?: string; px?: string }) => {
    const active = sortKey === field;
    return (
      <th
        className={`${px} py-5 ${align === 'right' ? 'text-right' : ''} cursor-pointer select-none group`}
        onClick={() => handleSort(field)}
      >
        <span className="inline-flex items-center gap-1.5">
          {align === 'right' && (
            <span className={`text-[10px] transition-colors ${active ? 'text-[#245A83]' : 'text-[#D0D5DD] group-hover:text-[#98A2B3]'}`}>
              {active ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
            </span>
          )}
          <span className={`transition-colors ${active ? 'text-[#245A83]' : 'group-hover:text-[#101828]'}`}>{label}</span>
          {align !== 'right' && (
            <span className={`text-[10px] transition-colors ${active ? 'text-[#245A83]' : 'text-[#D0D5DD] group-hover:text-[#98A2B3]'}`}>
              {active ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
            </span>
          )}
        </span>
      </th>
    );
  };

  return (
    <>
      <div className="p-4 border-b border-[#F2F4F7] bg-white flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-[#667085]">
            {t("nominativeTable.state")}
            <select value={etatFilter} onChange={(e) => { setEtatFilter(e.target.value); setPage(1); }} className="min-h-10 min-w-40 rounded-xl border border-[#E4E7EC] bg-white px-3 py-2 text-xs font-semibold normal-case tracking-normal text-[#101828] outline-none focus:border-[#245A83] focus:ring-2 focus:ring-[#245A83]/20">
              <option value="ALL">{t("nominativeTable.allStates")}</option>
              {etatOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-[#667085]">
            {t("nominativeTable.subscriptionType")}
            <select value={typeFilter} onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }} className="min-h-10 min-w-48 rounded-xl border border-[#E4E7EC] bg-white px-3 py-2 text-xs font-semibold normal-case tracking-normal text-[#101828] outline-none focus:border-[#245A83] focus:ring-2 focus:ring-[#245A83]/20">
              <option value="ALL">{t("nominativeTable.allTypes")}</option>
              {typeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-[#667085]">
            {t("nominativeTable.tour")}
            <select value={tourneeFilter} onChange={(e) => { setTourneeFilter(e.target.value); setPage(1); }} className="min-h-10 min-w-36 rounded-xl border border-[#E4E7EC] bg-white px-3 py-2 text-xs font-semibold normal-case tracking-normal text-[#101828] outline-none focus:border-[#245A83] focus:ring-2 focus:ring-[#245A83]/20">
              <option value="ALL">{t("nominativeTable.allTours")}</option>
              {tourneeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
            </select>
          </label>
        </div>
        <button
          type="button"
          onClick={handlePrintSelected}
          disabled={selectedSubscribers.length === 0}
          className="no-print inline-flex min-h-10 items-center justify-center gap-2 px-4 py-2 bg-[#245A83] hover:bg-[#1F4D70] active:scale-95 text-white rounded-xl text-xs font-bold transition-all shadow-sm disabled:bg-[#D0D5DD] disabled:text-[#667085] disabled:shadow-none disabled:cursor-not-allowed"
          title={selectedSubscribers.length > 0 ? t("nominativeTable.printSelectedOnly") : t("nominativeTable.selectToPrint")}
        >
          <Printer size={14} />
          {t("nominativeTable.printSelection", { count: selectedSubscribers.length })}
        </button>
      </div>
      <div className="table-scroll">
      <table className="w-full min-w-[72rem] text-left">
        <thead>
          <tr className="bg-[#F9FAFB] text-[#475467] text-[11px] uppercase tracking-wider font-bold">
            <th className="px-4 py-5 text-center">
              <input
                type="checkbox"
                checked={pageItems.length > 0 && pageItems.every((s: any) => selectedNumabs.includes(s.numab))}
                onChange={(e) => {
                  if (onSelectedNumabsChange) {
                    if (e.target.checked) {
                      onSelectedNumabsChange([...selectedNumabs, ...pageItems.map((s: any) => s.numab).filter((n: string) => !selectedNumabs.includes(n))]);
                    } else {
                      onSelectedNumabsChange(selectedNumabs.filter((n: string) => !pageItems.map((s: any) => s.numab).includes(n)));
                    }
                  }
                }}
                className="w-4 h-4 rounded border-[#D0D5DD] text-[#245A83] focus:ring-2 focus:ring-[#245A83]/20 cursor-pointer"
              />
            </th>
            <Th label={t("nominativeTable.subscriberCode")} field="numab" />
            <Th label={t("nominativeTable.companyName")} field="name" />
            <Th label={t("nominativeTable.address")} field="adresse" />
            <Th label={t("nominativeTable.tour")} field="tournee" />
            <Th label={t("nominativeTable.block")} field="bloc" px="px-4" />
            <Th label={t("nominativeTable.homeNumber")} field="ndom" px="px-4" />
            <Th label={t("nominativeTable.serialNumber")} field="numser" />
            <Th label={t("nominativeTable.newIndex")} field="nouvelx" align="right" />
            <Th label={t("nominativeTable.subscriptionType")} field="type" />
            {showInstitution && <Th label={t("nominativeTable.institution")} field="institution" />}
            <Th label={t("nominativeTable.state")} field="etat_label" />
            {consecutiveEtatColumn && (
              <Th label={consecutiveEtatColumn.label} field={consecutiveEtatColumn.field} align="right" />
            )}
            <Th label={t("nominativeTable.orderNumber")} field="numordre" align="right" />
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F2F4F7]">
          {pageItems.length > 0 ? pageItems.map((sub: any, i: number) => (
            <tr
              key={i}
              className="hover:bg-[#F9FAFB] transition-colors"
              onMouseEnter={(e) => { setHoveredSub(sub); setMousePos({ x: e.clientX, y: e.clientY }); }}
              onMouseMove={(e) => setMousePos({ x: e.clientX, y: e.clientY })}
              onMouseLeave={() => setHoveredSub(null)}
            >
              <td className="px-4 py-4 text-center" onClick={(e) => e.stopPropagation()}>
                <input
                  type="checkbox"
                  checked={selectedNumabs.includes(sub.numab)}
                  onChange={(e) => {
                    e.stopPropagation();
                    if (onSelectedNumabsChange) {
                      if (e.target.checked) {
                        onSelectedNumabsChange([...selectedNumabs, sub.numab]);
                      } else {
                        onSelectedNumabsChange(selectedNumabs.filter((n: string) => n !== sub.numab));
                      }
                    }
                  }}
                  className="w-4 h-4 rounded border-[#D0D5DD] text-[#245A83] focus:ring-2 focus:ring-[#245A83]/20 cursor-pointer"
                />
              </td>
              <td className="px-6 py-4 font-black text-[13px] text-[#101828] whitespace-nowrap cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.numab}</td>
              <td className="px-6 py-4 font-medium text-[13px] text-[#101828] min-w-[200px] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.name}</td>
              <td className="px-6 py-4 font-medium text-[13px] text-[#667085] min-w-[200px] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.adresse}</td>
              <td className="px-6 py-4 font-bold text-[13px] text-[#245A83] whitespace-nowrap cursor-pointer" onClick={() => handleRowClick(sub)}>T-{sub.tournee}</td>
              <td className="px-4 py-4 font-medium text-[13px] text-[#667085] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.bloc}</td>
              <td className="px-4 py-4 font-medium text-[13px] text-[#667085] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.ndom}</td>
              <td className="px-6 py-4 font-medium text-[13px] text-[#475467] whitespace-nowrap cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.numser}</td>
              <td className="px-6 py-4 font-bold text-[13px] text-[#101828] text-right cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.nouvelx != null ? Number(sub.nouvelx).toLocaleString(i18n.language) : '—'}</td>
              <td className="px-6 py-4 font-medium text-[13px] text-[#667085] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.type}</td>
              {showInstitution && <td className="px-6 py-4 font-medium text-[13px] text-[#475467] min-w-[200px] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.institution || '—'}</td>}
              <td className="px-6 py-4 cursor-pointer" onClick={() => handleRowClick(sub)}>{etatBadge(sub.etatcpt, sub.etat_label, t)}</td>
              {consecutiveEtatColumn && (
                <td className="px-6 py-4 text-right cursor-pointer" onClick={() => handleRowClick(sub)}>
                  <span className={`inline-flex items-center justify-center min-w-[2rem] px-2 py-0.5 rounded-lg text-[12px] font-black border ${
                    (sub[consecutiveEtatColumn.field] ?? 0) > 0
                      ? consecutiveEtatColumn.activeClass
                      : 'text-[#98A2B3] border-transparent'
                  }`}>
                    {sub[consecutiveEtatColumn.field] ?? 0}
                  </span>
                </td>
              )}
              <td className="px-6 py-4 text-right font-medium text-[13px] text-[#475467] cursor-pointer" onClick={() => handleRowClick(sub)}>{sub.numordre}</td>
            </tr>
          )) : (
            <tr>
              <td colSpan={consecutiveEtatColumn ? 13 : 12} className="px-8 py-8 text-center text-[#667085] font-medium">{t("nominativeTable.noSubscribers")}</td>
            </tr>
          )}
        </tbody>
      </table>
      </div>

      {/* Pagination footer */}
      {total > 0 && (
        <div className="pagination-footer border-t border-[#F2F4F7] bg-[#F9FAFB] px-4 py-4 sm:px-6">
          <p className="min-w-0 text-xs font-bold text-[#667085]">
            {t("nominativeTable.showingRange", { start: (start + 1).toLocaleString(i18n.language), end: Math.min(start + ITEMS_PER_PAGE, total).toLocaleString(i18n.language), total: total.toLocaleString(i18n.language) })}
            {sortKey && <span className="ml-2 text-[#245A83]">· {t("nominativeTable.sortedBy", { field: sortKey, direction: sortDir === 'asc' ? '↑ ASC' : '↓ DESC' })}</span>}
          </p>
          <div className="pagination-controls">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={safePage === 1}
              className="shrink-0 whitespace-nowrap rounded-xl border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-bold transition-colors hover:bg-[#F2F4F7] disabled:opacity-40 sm:px-4"
            >
              ← {t("nominativeTable.previous")}
            </button>
            <span className="shrink-0 whitespace-nowrap px-2 py-2 text-center text-xs font-bold text-[#475467] sm:px-4">
              {t("nominativeTable.page", { page: safePage, pages: totalPages })}
            </span>
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={safePage === totalPages}
              className="shrink-0 whitespace-nowrap rounded-xl border border-[#D0D5DD] bg-white px-3 py-2 text-xs font-bold transition-colors hover:bg-[#F2F4F7] disabled:opacity-40 sm:px-4"
            >
              {t("nominativeTable.next")} →
            </button>
          </div>
        </div>
      )}

    </>
  );
}
