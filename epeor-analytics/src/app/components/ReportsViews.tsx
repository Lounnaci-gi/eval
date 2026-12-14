"use client";

import { useEffect, useState, Fragment } from "react";
import { useTranslation } from "react-i18next";
import { saveAs } from "file-saver";
import {
  ChevronRight, ChevronLeft, Search, Printer, FileText, FileSpreadsheet,
  MapPin, BarChart3, Users, UserX,
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, LabelList, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis,
  type TooltipValueType,
} from "recharts";
import { apiUrlObject } from "../lib/api";
import { formatPeriodLabel, appendSecteurParam, showAlert } from "./utils";
import { BackButton } from "./ui";
import { escapeHtml } from "../../lib/escape";

const getReportHtmlLanguage = (language: string) => {
  const isArabic = language.startsWith("ar");
  return `lang="${isArabic ? "ar" : "fr"}" dir="${isArabic ? "rtl" : "ltr"}"`;
};

export function CommuneDrillDownView({
  data,
  targetName,
  section,
  startDate,
  endDate,
  onClose,
  selectedSecteur = '',
}: any) {
  const { t, i18n } = useTranslation();
  const [communes, setCommunes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCommune, setSelectedCommune] = useState<any>(null);
  const [quartierSubscribers, setQuartierSubscribers] = useState<any[]>([]);
  const [quartierSubscribersLoading, setQuartierSubscribersLoading] = useState(false);
  const [quartierSubscribersError, setQuartierSubscribersError] = useState<string | null>(null);
  const [quartierPage, setQuartierPage] = useState(1);
  const QUARTIER_PAGE_SIZE = 20;

  const handleCommuneClick = async (commune: any) => {
    setSelectedCommune(commune);
    setQuartierPage(1);
    setQuartierSubscribersLoading(true);
    setQuartierSubscribersError(null);
    setQuartierSubscribers([]);

    try {
      const normalize = (value: any) =>
        String(value ?? '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/['’]/g, '')
          .replace(/[^a-zA-Z0-9]/g, '')
          .toLowerCase();

      const url = apiUrlObject('/creance_subscribers');
      if (startDate) url.searchParams.append('start_date', startDate.replace(/-/g, ''));
      if (endDate) url.searchParams.append('end_date', endDate.replace(/-/g, ''));
      if (targetName) url.searchParams.append('target_name', targetName);
      url.searchParams.append('column', 'creance');
      appendSecteurParam(url, selectedSecteur);

      const res = await fetch(url.toString());
      if (!res.ok) throw new Error(`Erreur HTTP ${res.status}`);
      const json = await res.json();
      if (json?.error) throw new Error(String(json.error));
      const subscribers = Array.isArray(json?.subscribers) ? json.subscribers : [];
      const targetCommuneId = String(commune?.id ?? '').trim();
      const targetCommuneName = String(commune?.name ?? '').trim();
      const targetCommuneVariants = new Set<string>([
        targetCommuneId,
        targetCommuneName,
        targetCommuneId.padStart(2, '0'),
      ].filter(Boolean).map(v => normalize(v)));

      setQuartierSubscribers(subscribers.filter((sub: any) => {
        const communeCandidates = [sub?.commune, sub?.libcom, sub?.commune_name, sub?.communeName, sub?.codcom, sub?.commune_code, sub?.communeCode];
        return communeCandidates.some((candidate) => {
          const value = String(candidate ?? '').trim();
          if (!value) return false;
          const current = normalize(value);
          return targetCommuneVariants.has(current)
            || (targetCommuneName && current.includes(normalize(targetCommuneName)))
            || (targetCommuneId && (value === targetCommuneId || value === targetCommuneId.padStart(2, '0')));
        });
      }));
    } catch {
      setQuartierSubscribers([]);
      setQuartierSubscribersError(t("reports.communeSubscribersLoadError", { defaultValue: "Impossible de charger les abonnés de cette commune." }));
    } finally {
      setQuartierSubscribersLoading(false);
    }
  };

  useEffect(() => {
    const normalizeString = (value: any) =>
      String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();

    const canonicalize = (value: any) => {
      const raw = normalizeString(value);
      const withoutPrefix = raw.replace(/^\d{1,2}:/, '');
      return withoutPrefix
        .replace(/[\/&]+/g, ' ')
        .replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    };

    const normalize = (list: any[]) => {
      return list.flatMap((row: any) => {
        const matches = Array.isArray(row.by_type) ? row.by_type : [];
        const matchingTypes = matches.filter((type: any) => {
          const sectionMatch = !section || normalizeString(type.section) === normalizeString(section);
          if (!sectionMatch) return false;
          const target = canonicalize(targetName);
          const candidates = [type.name, type.label, type.type_code];
          return candidates.some(candidate => canonicalize(candidate) === target);
        });
        if (matchingTypes.length === 0) return [];

        const sum = (key: string) => matchingTypes.reduce(
          (total: number, type: any) => total + (Number(type[key]) || 0),
          0
        );

        return [{
          ...row,
          ca_eau: sum('ca_eau'),
          ca_prestation: sum('ca_prestation'),
          ca: sum('ca'),
          recouvre: sum('recouvre'),
          creance: sum('creance'),
          sub_count: sum('sub_count'),
        }];
      });
    };

    if (data?.by_commune) {
      setCommunes(normalize(data.by_commune));
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    const url = apiUrlObject('/creance');
    if (startDate) url.searchParams.append('start_date', startDate.replace(/-/g, ''));
    if (endDate) url.searchParams.append('end_date', endDate.replace(/-/g, ''));
    appendSecteurParam(url, selectedSecteur);

    fetch(url.toString())
      .then(r => r.json())
      .then(json => {
        const rows = Array.isArray(json?.by_commune) ? json.by_commune : [];
        setCommunes(normalize(rows));
        setLoading(false);
      })
      .catch(() => {
        setError(t("reports.connectionError"));
        setLoading(false);
      });
  }, [data, targetName, section, startDate, endDate, selectedSecteur, t]);

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ') + '\u00A0DA';

  const filtered = communes.filter(c =>
    !search ||
    c.name?.toLowerCase().includes(search.toLowerCase()) ||
    c.id?.toLowerCase().includes(search.toLowerCase())
  );
  const communeTotals = filtered.reduce((totals: { ca_eau: number; ca_prestation: number; recouvre: number; creance: number; subscribers: number }, commune: any) => ({
    ca_eau: totals.ca_eau + (Number(commune.ca_eau) || 0),
    ca_prestation: totals.ca_prestation + (Number(commune.ca_prestation) || 0),
    recouvre: totals.recouvre + (Number(commune.recouvre) || 0),
    creance: totals.creance + (Number(commune.creance) || 0),
    subscribers: totals.subscribers + (Number(commune.sub_count) || 0),
  }), { ca_eau: 0, ca_prestation: 0, recouvre: 0, creance: 0, subscribers: 0 });

  const handlePrintCommunes = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("reports.allowPopups", { defaultValue: "Veuillez autoriser les fenêtres pop-up pour pouvoir imprimer." }), { title: t("reports.permissionRequired", { defaultValue: "Autorisation requise" }), icon: 'warning' });
      return;
    }

    const rows = filtered.map((commune: any) => `
      <tr>
        <td>${escapeHtml(commune.name || '')}</td>
        <td class="numeric">${escapeHtml(fmt(Number(commune.ca_eau) || 0))}</td>
        <td class="numeric">${escapeHtml(fmt(Number(commune.ca_prestation) || 0))}</td>
        <td class="numeric">${escapeHtml(fmt(Number(commune.recouvre) || 0))}</td>
        <td class="numeric">${escapeHtml(fmt(Number(commune.creance) || 0))}</td>
        <td class="numeric">${escapeHtml(Number(commune.sub_count) || 0)}</td>
      </tr>
    `).join('');

    printWindow.document.write(`<!doctype html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <meta charset="utf-8">
          <title>${escapeHtml(targetName ? `${targetName} ${t("reports.byCommune", { defaultValue: "par commune" })}` : t("reports.communeDetail", { defaultValue: "Détail par commune" }))}</title>
          <style>
            body { font-family: 'Manrope', 'Segoe UI', sans-serif; color: #101828; margin: 24px; }
            h1 { font-size: 20px; margin-bottom: 4px; }
            p { color: #667085; font-size: 12px; margin: 0 0 18px; }
            table { width: 100%; border-collapse: collapse; font-size: 11px; }
            th, td { padding: 8px; border: 1px solid #E4E7EC; text-align: left; }
            th { background: #F9FAFB; text-transform: uppercase; font-size: 9px; }
            .numeric { text-align: right; white-space: nowrap; }
            tfoot { font-weight: bold; background: #EFF6FF; }
            @media print { body { margin: 12mm; } }
          </style>
        </head>
        <body>
          <h1>${escapeHtml(targetName ? `${targetName} ${t("reports.byCommune", { defaultValue: "par commune" })}` : t("reports.communeDetail", { defaultValue: "Détail par commune" }))}</h1>
          <p>${t(filtered.length === 1 ? "reports.oneCommune" : "reports.manyCommunes", { defaultValue: `${filtered.length} commune${filtered.length === 1 ? "" : "s"}`, count: filtered.length })} · ${t("reports.printedOn", { defaultValue: "Imprimé le" })} ${new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</p>
          <table>
            <thead><tr><th>${t("reports.commune", { defaultValue: "Commune" })}</th><th>${t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th><th>${t("reports.serviceRevenue", { defaultValue: "CA Prestation" })}</th><th>${t("reports.recovery", { defaultValue: "Recouvrement" })}</th><th>${t("reports.debt", { defaultValue: "Créance" })}</th><th>${t("reports.subscribers", { defaultValue: "Abonnés" })}</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td>${t("reports.total", { defaultValue: "TOTAL" })}</td><td class="numeric">${escapeHtml(fmt(communeTotals.ca_eau))}</td><td class="numeric">${escapeHtml(fmt(communeTotals.ca_prestation))}</td><td class="numeric">${escapeHtml(fmt(communeTotals.recouvre))}</td><td class="numeric">${escapeHtml(fmt(communeTotals.creance))}</td><td class="numeric">${communeTotals.subscribers}</td></tr></tfoot>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>`);
    printWindow.document.close();
  };

  const handlePrintSubscribers = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("reports.allowPopups", { defaultValue: "Veuillez autoriser les fenêtres pop-up pour pouvoir imprimer." }), { title: t("reports.permissionRequired", { defaultValue: "Autorisation requise" }), icon: 'warning' });
      return;
    }

    const totalAmount = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.amount) || 0), 0);
    const totalCaEau = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.ca_eau) || 0), 0);
    const totalCaPrestation = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.ca_prestation) || 0), 0);
    const rows = quartierSubscribers.map((subscriber: any) => `
      <tr>
        <td>${escapeHtml(subscriber.numab || '')}</td>
        <td>${escapeHtml(subscriber.name || '')}</td>
        <td>${escapeHtml(subscriber.type_abonne || '—')}</td>
        <td class="numeric">${escapeHtml(fmt(Number(subscriber.ca_eau) || 0))}</td>
        <td class="numeric">${escapeHtml(fmt(Number(subscriber.ca_prestation) || 0))}</td>
        <td class="numeric">${escapeHtml(fmt(Number(subscriber.amount) || 0))}</td>
        <td class="numeric">${escapeHtml(Number(subscriber.count) || 0)}</td>
      </tr>
    `).join('');

    printWindow.document.write(`<!doctype html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <meta charset="utf-8">
          <title>${t("reports.concernedSubscribers", { defaultValue: "Abonnés concernés" })} - ${escapeHtml(selectedCommune?.name || '')}</title>
          <style>
            body { font-family: 'Manrope', 'Segoe UI', sans-serif; color: #101828; margin: 24px; }
            h1 { font-size: 20px; margin-bottom: 4px; }
            p { color: #667085; font-size: 12px; margin: 0 0 18px; }
            table { width: 100%; border-collapse: collapse; font-size: 11px; }
            th, td { padding: 8px; border: 1px solid #E4E7EC; text-align: left; }
            th { background: #F9FAFB; text-transform: uppercase; font-size: 9px; }
            .numeric { text-align: right; white-space: nowrap; }
            tfoot { font-weight: bold; background: #EFF6FF; }
            @media print { body { margin: 12mm; } }
          </style>
        </head>
        <body>
          <h1>${t("reports.concernedSubscribers", { defaultValue: "Abonnés concernés" })} — ${escapeHtml(selectedCommune?.name || '')}</h1>
          <p>${t("reports.subscriberCount", { defaultValue: "{{count}} abonné(s)", count: quartierSubscribers.length })} · ${t("reports.printedOn", { defaultValue: "Imprimé le" })} ${new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</p>
          <table>
            <thead><tr><th>${t("reports.subscriberCode", { defaultValue: "Code Abonné" })}</th><th>${t("reports.nameCompany", { defaultValue: "Nom / Raison sociale" })}</th><th>${t("reports.type", { defaultValue: "Type" })}</th><th>${t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th><th>${t("reports.serviceRevenue", { defaultValue: "CA Prestation" })}</th><th>${t("reports.debt", { defaultValue: "Créance" })}</th><th>${t("reports.operations", { defaultValue: "Opérations" })}</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="3">${t("reports.total", { defaultValue: "TOTAL" })}</td><td class="numeric">${escapeHtml(fmt(totalCaEau))}</td><td class="numeric">${escapeHtml(fmt(totalCaPrestation))}</td><td class="numeric">${escapeHtml(fmt(totalAmount))}</td><td class="numeric">${quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.count) || 0), 0)}</td></tr></tfoot>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>`);
    printWindow.document.close();
  };

  if (selectedCommune) {
    const quartierTotalPages = Math.max(1, Math.ceil(quartierSubscribers.length / QUARTIER_PAGE_SIZE));
    const quartierPagedSubscribers = quartierSubscribers.slice(
      (quartierPage - 1) * QUARTIER_PAGE_SIZE,
      quartierPage * QUARTIER_PAGE_SIZE
    );
    const totalCaEau = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.ca_eau) || 0), 0);
    const totalCaPrestation = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.ca_prestation) || 0), 0);
    const totalSubscriberAmount = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.amount) || 0), 0);
    const totalOperations = quartierSubscribers.reduce((total: number, subscriber: any) => total + (Number(subscriber.count) || 0), 0);

    return (
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden animate-in fade-in duration-300">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between p-4 sm:p-6 lg:p-8 pb-4 sm:pb-6 border-b border-[#F2F4F7] bg-gradient-to-r from-brand-50/60 to-white flex-shrink-0">
          <div>
            <BackButton onClick={() => setSelectedCommune(null)}>{t("reports.backToCommunes", { defaultValue: "Retour aux communes" })}</BackButton>
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border bg-brand-50 text-brand-600 border-brand-100">
                {selectedCommune.name}
              </span>
            </div>
            <h2 className="text-xl font-black text-[#101828] tracking-tight">{t("reports.concernedSubscribers", { defaultValue: "Abonnés concernés" })}</h2>
            <p className="text-sm text-[#667085] mt-1 font-medium">
              {quartierSubscribersLoading ? t("reports.loadingSubscribers", { defaultValue: "Chargement des abonnés..." }) : t("reports.subscriberFound", { defaultValue: "{{count}} abonné(s) trouvé(s)", count: quartierSubscribers.length })}
            </p>
          </div>
          <button
            type="button"
            onClick={handlePrintSubscribers}
            disabled={quartierSubscribersLoading || quartierSubscribers.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2.5 bg-brand-600 text-white rounded-xl text-xs font-black hover:bg-brand-700 active:scale-95 transition-all shadow-md shadow-brand-600/10 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Printer size={14} />
            {t("reports.print", { defaultValue: "Imprimer" })}
          </button>
        </div>

        <div className="overflow-auto">
          {quartierSubscribersLoading ? (
            <div className="flex flex-col items-center justify-center h-56 gap-4">
              <div className="spinner-premium" style={{ width: 40, height: 40 }} />
              <p className="text-sm font-medium text-[#667085]">{t("reports.loadingSubscribers", { defaultValue: "Chargement des abonnés..." })}</p>
            </div>
          ) : quartierSubscribersError ? (
            <div className="flex flex-col items-center justify-center h-56 gap-3">
              <p className="text-sm font-bold text-rose-600">{quartierSubscribersError}</p>
            </div>
          ) : quartierSubscribers.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-56 gap-3">
              <p className="text-sm font-medium text-[#667085]">{t("reports.noSubscribersForCommune", { defaultValue: "Aucun abonné trouvé pour cette commune." })}</p>
            </div>
          ) : (
            <>
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                    <th className="px-6 py-4">{t("reports.subscriberCode", { defaultValue: "Code Abonné" })}</th>
                    <th className="px-4 py-4">{t("reports.nameCompany", { defaultValue: "Nom / Raison sociale" })}</th>
                    <th className="px-4 py-4">{t("reports.type", { defaultValue: "Type" })}</th>
                    <th className="px-4 py-4 text-right">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                    <th className="px-4 py-4 text-right">{t("reports.serviceRevenue", { defaultValue: "CA Prestation" })}</th>
                    <th className="px-4 py-4 text-right">{t("reports.debt", { defaultValue: "Créance" })}</th>
                    <th className="px-4 py-4 text-right">{t("reports.operations", { defaultValue: "Opérations" })}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7]">
                  {quartierPagedSubscribers.map((subscriber: any) => (
                    <tr key={subscriber.numab || subscriber.name} className="hover:bg-brand-50/20 transition-colors">
                      <td className="px-6 py-3.5 text-sm font-semibold text-[#101828]">{subscriber.numab}</td>
                      <td className="px-4 py-3.5 text-sm font-medium text-[#101828]">{subscriber.name}</td>
                      <td className="px-4 py-3.5 text-xs font-bold text-[#475467]">{subscriber.type_abonne || '—'}</td>
                      <td className="px-4 py-3.5 text-right text-sm font-black text-blue-600 whitespace-nowrap">{fmt(subscriber.ca_eau || 0)}</td>
                      <td className="px-4 py-3.5 text-right text-sm font-black text-cyan-600 whitespace-nowrap">{fmt(subscriber.ca_prestation || 0)}</td>
                      <td className="px-4 py-3.5 text-right text-sm font-black text-rose-600 whitespace-nowrap">{fmt(subscriber.amount || 0)}</td>
                      <td className="px-4 py-3.5 text-right text-xs font-bold text-[#475467]">{subscriber.count || 0}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-blue-50/70 border-t-2 border-blue-100">
                    <td colSpan={3} className="px-6 py-4 text-sm font-black text-[#101828]">{t("reports.total", { defaultValue: "TOTAL" })}</td>
                    <td className="px-4 py-4 text-right text-sm font-black text-blue-700 whitespace-nowrap">{fmt(totalCaEau)}</td>
                    <td className="px-4 py-4 text-right text-sm font-black text-cyan-700 whitespace-nowrap">{fmt(totalCaPrestation)}</td>
                    <td className="px-4 py-4 text-right text-sm font-black text-rose-700 whitespace-nowrap">{fmt(totalSubscriberAmount)}</td>
                    <td className="px-4 py-4 text-right text-xs font-black text-[#475467]">{totalOperations}</td>
                  </tr>
                </tfoot>
              </table>

              <div className="pagination-footer px-4 py-4 sm:px-6 border-t border-[#F2F4F7] bg-[#F9FAFB]">
                <div className="text-[11px] font-semibold text-[#475467]">
                  {t("reports.paginationRange", { defaultValue: "Affichage {{start}}-{{end}} sur {{total}}", start: Math.min((quartierPage - 1) * QUARTIER_PAGE_SIZE + 1, quartierSubscribers.length), end: Math.min(quartierPage * QUARTIER_PAGE_SIZE, quartierSubscribers.length), total: quartierSubscribers.length })}
                </div>
                <div className="pagination-controls">
                  <button
                    type="button"
                    onClick={() => setQuartierPage(p => Math.max(1, p - 1))}
                    disabled={quartierPage === 1}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#D0D5DD] bg-white text-[#475467] disabled:opacity-40 disabled:cursor-not-allowed hover:border-brand-300 hover:text-brand-600 transition-colors"
                    aria-label={t("reports.previousPage", { defaultValue: "Page précédente" })}
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <span className="min-w-[72px] text-center text-xs font-black text-[#101828] border border-[#E4E7EC] bg-white rounded-lg px-3 py-2">
                    {String(quartierPage).padStart(2, '0')}/{String(quartierTotalPages).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuartierPage(p => Math.min(quartierTotalPages, p + 1))}
                    disabled={quartierPage >= quartierTotalPages}
                    className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#D0D5DD] bg-white text-[#475467] disabled:opacity-40 disabled:cursor-not-allowed hover:border-brand-300 hover:text-brand-600 transition-colors"
                    aria-label={t("reports.nextPage", { defaultValue: "Page suivante" })}
                  >
                    <ChevronRight size={15} />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden animate-in fade-in duration-300">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between p-4 sm:p-6 lg:p-8 pb-4 sm:pb-6 border-b border-[#F2F4F7] bg-gradient-to-r from-brand-50/60 to-white flex-shrink-0">
        <div className="min-w-0">
          <BackButton onClick={onClose}>{t("reports.backToVentilation", { defaultValue: "Retour à la ventilation" })}</BackButton>
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border bg-brand-50 text-brand-600 border-brand-100">
              {targetName ? `${targetName} ${t("reports.byCommune", { defaultValue: "par commune" })}` : t("reports.communeDetail", { defaultValue: "Détail par commune" })}
            </span>
            {section && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border bg-blue-50 text-blue-600 border-blue-100">
                {section}
              </span>
            )}
          </div>
          <h2 className="text-xl font-black text-[#101828] tracking-tight">{targetName ? `${targetName} ${t("reports.byCommune", { defaultValue: "par commune" })}` : t("reports.communeDetail", { defaultValue: "Détail par commune" })}</h2>
          <p className="text-sm text-[#667085] mt-1 font-medium">
            {loading ? t("reports.loading", { defaultValue: "Chargement..." }) : t("reports.communeFound", { defaultValue: "{{count}} commune(s) trouvée(s)", count: filtered.length })}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 px-4 sm:px-8 py-4 border-b border-[#F2F4F7] flex-shrink-0">
        <div className="relative flex-1">
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#98A2B3] pointer-events-none">
            <Search size={14} />
          </div>
          <input
            type="text"
            placeholder={t("reports.searchCommune", { defaultValue: "Rechercher une commune..." })}
            value={search}
            onChange={e => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-xs font-medium text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-300 focus:ring-2 focus:ring-brand-100/50 transition-all"
          />
        </div>
        <button
          type="button"
          onClick={handlePrintCommunes}
          disabled={loading || filtered.length === 0}
          className="inline-flex items-center gap-2 px-4 py-2.5 bg-brand-600 text-white rounded-xl text-xs font-black hover:bg-brand-700 active:scale-95 transition-all shadow-md shadow-brand-600/10 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Printer size={14} />
          {t("reports.print", { defaultValue: "Imprimer" })}
        </button>
      </div>

      <div className="overflow-auto">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-56 gap-4">
            <div className="spinner-premium" style={{ width: 40, height: 40 }} />
            <p className="text-sm font-medium text-[#667085]">{t("reports.loadingCommunes", { defaultValue: "Chargement des communes..." })}</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center h-56 gap-3">
            <p className="text-sm font-bold text-rose-600">{error}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 gap-3">
            <p className="text-sm font-medium text-[#667085]">{t("reports.noCommunesForCategory", { defaultValue: "Aucune commune trouvée pour cette catégorie." })}</p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                <th className="px-6 py-4">{t("reports.commune", { defaultValue: "Commune" })}</th>
                <th className="px-4 py-4 text-right">{t("reports.subscribers", { defaultValue: "Abonnés" })}</th>
                <th className="px-4 py-4 text-right">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th className="px-4 py-4 text-right">{t("reports.serviceRevenue", { defaultValue: "CA Prestation" })}</th>
                <th className="px-4 py-4 text-right">{t("reports.recovery", { defaultValue: "Recouvrement" })}</th>
                <th className="px-4 py-4 text-right">{t("reports.debt", { defaultValue: "Créance" })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7]">
              {filtered.map((commune: any) => (
                <tr
                  key={commune.id || commune.name}
                  className="hover:bg-brand-50/20 transition-colors cursor-pointer"
                  onClick={() => handleCommuneClick(commune)}
                >
                  <td className="px-6 py-3.5 text-sm font-semibold text-[#101828]">{commune.name}</td>
                  <td className="px-4 py-3.5 text-right text-xs font-bold text-[#475467]">{commune.sub_count || 0}</td>
                  <td className="px-4 py-3.5 text-right text-sm font-black text-blue-600 whitespace-nowrap">{fmt(commune.ca_eau || 0)}</td>
                  <td className="px-4 py-3.5 text-right text-sm font-black text-cyan-600 whitespace-nowrap">{fmt(commune.ca_prestation || 0)}</td>
                  <td className="px-4 py-3.5 text-right text-sm font-medium text-emerald-600 whitespace-nowrap">{fmt(commune.recouvre || 0)}</td>
                  <td className="px-4 py-3.5 text-right text-sm font-black text-rose-600 whitespace-nowrap">{fmt(commune.creance || 0)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-blue-50/70 border-t-2 border-blue-100">
                <td className="px-6 py-4 text-sm font-black text-[#101828]">{t("reports.total", { defaultValue: "TOTAL" })}</td>
                <td className="px-4 py-4 text-right text-xs font-black text-[#475467]">{communeTotals.subscribers}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-blue-700 whitespace-nowrap">{fmt(communeTotals.ca_eau)}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-cyan-700 whitespace-nowrap">{fmt(communeTotals.ca_prestation)}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-emerald-700 whitespace-nowrap">{fmt(communeTotals.recouvre)}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-rose-700 whitespace-nowrap">{fmt(communeTotals.creance)}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>
    </div>
  );
}

export function SubscriberDrillDownView({ targetName, column, startDate, endDate, onClose, selectedSecteur = '' }: any) {
  const { t, i18n } = useTranslation();
  const [subscribers, setSubscribers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  const COLUMN_LABELS: Record<string, string> = {
    ca_eau: 'CA Eau',
    ca_prestation: 'CA Prestation',
    ca: 'Total CA',
    ca_recouvre: 'CA Recouvré',
    recouvre: 'Encaissement',
    creance: 'Créance',
  };

  useEffect(() => {
    setLoading(true);
    setError(null);
    setSubscribers([]);
    const url = apiUrlObject('/creance_subscribers');
    if (startDate) url.searchParams.append('start_date', startDate);
    if (endDate) url.searchParams.append('end_date', endDate);
    if (targetName) url.searchParams.append('target_name', targetName);
    if (column) url.searchParams.append('column', column);
    appendSecteurParam(url, selectedSecteur);
    fetch(url.toString())
      .then(r => r.json())
      .then(data => {
        if (data.error) { setError(data.error); } else { setSubscribers(data.subscribers || []); }
        setLoading(false);
      })
      .catch(() => { setError(t("reports.connectionError", { defaultValue: "Erreur de connexion au serveur." })); setLoading(false); });
  }, [targetName, column, startDate, endDate, selectedSecteur, t]);

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ') + '\u00A0DA';

  const filtered = subscribers.filter(s =>
    !search ||
    s.numab?.toLowerCase().includes(search.toLowerCase()) ||
    s.name?.toLowerCase().includes(search.toLowerCase()) ||
    s.commune?.toLowerCase().includes(search.toLowerCase())
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const columnLabel = COLUMN_LABELS[column] || column;
  const subscriberTotals = filtered.reduce(
    (totals: { ca_eau: number; ca_prestation: number; amount: number; count: number }, subscriber: any) => ({
      ca_eau: totals.ca_eau + (Number(subscriber.ca_eau) || 0),
      ca_prestation: totals.ca_prestation + (Number(subscriber.ca_prestation) || 0),
      amount: totals.amount + (Number(subscriber.amount) || 0),
      count: totals.count + (Number(subscriber.count) || 0),
    }),
    { ca_eau: 0, ca_prestation: 0, amount: 0, count: 0 }
  );

  const exportCSV = () => {
    const header = [
      t("reports.subscriberCode", { defaultValue: "Code Abonné" }),
      t("reports.nameCompany", { defaultValue: "Nom / Raison Sociale" }),
      t("reports.commune", { defaultValue: "Commune" }),
      t("reports.subscriberType", { defaultValue: "Type Abonné" }),
      t("reports.waterRevenue", { defaultValue: "CA Eau" }),
      t("reports.serviceRevenue", { defaultValue: "CA Prestation" }),
      columnLabel,
      t("reports.operationCount", { defaultValue: "Nb Opérations" }),
    ];
    const rows = filtered.map((s: any) => [
      s.numab,
      s.name,
      s.commune,
      s.type_abonne,
      s.ca_eau,
      s.ca_prestation,
      s.amount,
      s.count,
    ]);
    const csv = [header, ...rows].map(r => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `abonnes_${targetName}_${column}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  return (
    <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden animate-in fade-in duration-300">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between p-4 sm:p-6 lg:p-8 pb-4 sm:pb-6 border-b border-[#F2F4F7] bg-gradient-to-r from-brand-50/60 to-white flex-shrink-0">
        <div className="min-w-0">
          <BackButton onClick={onClose}>{t("reports.backToDistribution", { defaultValue: "Retour à la répartition" })}</BackButton>
          <div className="flex items-center gap-2 mb-2 flex-wrap">
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border bg-brand-50 text-brand-600 border-brand-100">
              {t("reports.subscriberDetails", { defaultValue: "Détail Abonnés" })}
            </span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border bg-blue-50 text-blue-600 border-blue-100">
              {columnLabel}
            </span>
          </div>
          <h2 className="text-xl font-black text-[#101828] tracking-tight">{targetName}</h2>
          <p className="text-sm text-[#667085] mt-1 font-medium">
            {loading ? t("reports.loading", { defaultValue: "Chargement..." }) : t("reports.subscriberFound", { defaultValue: "{{count}} abonné(s) trouvé(s)", count: filtered.length })}
            {startDate ? ` · ${t("reports.from", { defaultValue: "du" })} ${startDate.slice(6,8)}/${startDate.slice(4,6)}/${startDate.slice(0,4)}` : ''}
            {endDate ? ` ${t("reports.to", { defaultValue: "au" })} ${endDate.slice(6,8)}/${endDate.slice(4,6)}/${endDate.slice(0,4)}` : ''}
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center px-4 sm:px-6 lg:px-8 py-4 border-b border-[#F2F4F7] flex-shrink-0">
        <div className="relative min-w-0 flex-1">
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#98A2B3] pointer-events-none">
            <Search size={14} />
          </div>
          <input
            type="text"
            placeholder={t("reports.searchSubscriberOrCommune", { defaultValue: "Rechercher par code abonné, nom ou commune..." })}
            value={search}
            onChange={e => { setSearch(e.target.value); setPage(1); }}
            className="w-full pl-9 pr-4 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-sm sm:text-xs font-medium text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-300 focus:ring-2 focus:ring-brand-100/50 transition-all"
          />
        </div>
        <button
          onClick={exportCSV}
          disabled={loading || filtered.length === 0}
          className="inline-flex min-h-10 shrink-0 items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-black hover:bg-emerald-700 active:scale-95 transition-all shadow-sm shadow-emerald-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <FileSpreadsheet size={13} />
          {t("reports.exportCsv", { defaultValue: "Exporter CSV" })}
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-56 gap-4">
            <div className="spinner-premium" style={{ width: 40, height: 40 }} />
            <p className="text-sm font-medium text-[#667085]">{t("reports.loadingSubscribers", { defaultValue: "Chargement des abonnés..." })}</p>
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center h-56 gap-3">
            <div className="w-12 h-12 bg-rose-50 rounded-full flex items-center justify-center">
              <UserX className="text-rose-500" size={24} />
            </div>
            <p className="text-sm font-bold text-rose-600">{error}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 gap-3">
            <div className="w-12 h-12 bg-slate-50 rounded-full flex items-center justify-center">
              <Users className="text-[#D0D5DD]" size={24} />
            </div>
            <p className="text-sm font-medium text-[#667085]">{t("reports.noSubscribersForFilter", { defaultValue: "Aucun abonné trouvé pour ce filtre." })}</p>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                <th className="px-6 py-4 w-12">#</th>
                <th className="px-4 py-4">{t("reports.subscriberCodeShort", { defaultValue: "Code Abonn." })}</th>
                <th className="px-4 py-4">{t("reports.nameCompany", { defaultValue: "Nom / Raison Sociale" })}</th>
                <th className="px-4 py-4">{t("reports.commune", { defaultValue: "Commune" })}</th>
                <th className="px-4 py-4">{t("reports.type", { defaultValue: "Type" })}</th>
                <th className="px-4 py-4 text-right text-blue-600">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th className="px-4 py-4 text-right text-cyan-600">{t("reports.serviceRevenue", { defaultValue: "CA Prestation" })}</th>
                <th className="px-4 py-4 text-right text-brand-600">{columnLabel}</th>
                <th className="px-6 py-4 text-right">{t("reports.operations", { defaultValue: "Opérations" })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7]">
              {paged.map((s: any, i: number) => (
                <tr key={s.numab} className="hover:bg-brand-50/20 transition-colors">
                  <td className="px-6 py-3.5 text-xs text-[#98A2B3] font-mono">{(page - 1) * PAGE_SIZE + i + 1}</td>
                  <td className="px-4 py-3.5">
                    <span className="font-mono text-[11px] font-bold text-[#101828] bg-[#F9FAFB] px-2 py-0.5 rounded border border-[#E4E7EC]">{s.numab}</span>
                  </td>
                  <td className="px-4 py-3.5 text-sm font-semibold text-[#101828]">{s.name}</td>
                  <td className="px-4 py-3.5 text-xs text-[#475467] font-medium">{s.commune}</td>
                  <td className="px-4 py-3.5 text-[11px] text-[#667085]">{s.type_abonne}</td>
                  <td className="px-4 py-3.5 text-right font-black text-sm text-blue-600 whitespace-nowrap">{fmt(s.ca_eau || 0)}</td>
                  <td className="px-4 py-3.5 text-right font-black text-sm text-cyan-600 whitespace-nowrap">{fmt(s.ca_prestation || 0)}</td>
                  <td className="px-4 py-3.5 text-right font-black text-sm text-brand-600 whitespace-nowrap">{fmt(s.amount)}</td>
                  <td className="px-6 py-3.5 text-right text-xs font-bold text-[#475467]">{s.count}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-blue-50/70 border-t-2 border-blue-100">
                <td colSpan={5} className="px-6 py-4 text-sm font-black text-[#101828]">
                  {t("reports.total")} — {t("reports.subscriberCount", { count: filtered.length })}
                </td>
                <td className="px-4 py-4 text-right text-sm font-black text-blue-700 whitespace-nowrap">{fmt(subscriberTotals.ca_eau)}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-cyan-700 whitespace-nowrap">{fmt(subscriberTotals.ca_prestation)}</td>
                <td className="px-4 py-4 text-right text-sm font-black text-brand-700 whitespace-nowrap">{fmt(subscriberTotals.amount)}</td>
                <td className="px-6 py-4 text-right text-xs font-black text-[#475467]">{subscriberTotals.count}</td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Pagination */}
      {!loading && !error && totalPages > 1 && (
        <div className="pagination-footer px-4 py-4 sm:px-8 border-t border-[#F2F4F7] bg-[#F9FAFB]/50 flex-shrink-0">
          <span className="text-xs text-[#667085] font-medium">
            {t("reports.paginationResults", { page, pages: totalPages, count: filtered.length })}
          </span>
          <div className="pagination-controls">
            <button
              disabled={page === 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD] disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
            >← {t("reports.previous")}</button>
            {Array.from({ length: Math.min(5, totalPages) }, (_, idx) => {
              let p: number;
              if (totalPages <= 5) p = idx + 1;
              else if (page <= 3) p = idx + 1;
              else if (page >= totalPages - 2) p = totalPages - 4 + idx;
              else p = page - 2 + idx;
              return (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  className={`w-8 h-8 rounded-lg text-xs font-bold transition-all active:scale-95 ${
                    page === p ? 'bg-brand-600 text-white shadow-sm' : 'text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD]'
                  }`}
                >{p}</button>
              );
            })}
            <button
              disabled={page === totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD] disabled:opacity-40 disabled:cursor-not-allowed transition-all active:scale-95"
            >{t("reports.next")} →</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CreanceVentilationView({
  ventilationData, setVentilationData, lastVentDate, setLastVentDate,
  ventilationFilter, setVentilationFilter, onGoToCalculation,
  selectedSecteur = '', sectors = [], endDate = ''
}: any) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dateArrete, setDateArrete] = useState(
    endDate || (lastVentDate ? lastVentDate.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3') : '')
  );
  const [expandedSections, setExpandedSections] = useState<string[]>(['EAU', 'PRESTATIONS']);
  const [communeDrillDown, setCommuneDrillDown] = useState<{targetName: string, section: string} | null>(null);

  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : null;

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, '\u00A0') + "\u00A0DA";

  const fmtNum = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { maximumFractionDigits: 0 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ');

  const formatVentDate = (d: string) =>
    d.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1').replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1');

  const toggleSection = (section: string) => {
    setExpandedSections(prev =>
      prev.includes(section) ? prev.filter(s => s !== section) : [...prev, section]
    );
  };

  const fetchVentilation = async (rawDate?: string) => {
    setLoading(true);
    setError(null);
    const ventDate = (rawDate || dateArrete || new Date().toISOString().split('T')[0]).replace(/-/g, '');
    setLastVentDate(ventDate);
    try {
      const ventUrl = apiUrlObject('/creance_detaillee');
      ventUrl.searchParams.set('date_arrete', ventDate);
      appendSecteurParam(ventUrl, selectedSecteur);
      const res = await fetch(ventUrl.toString());
      const d = await res.json();
      if (d?.error) {
        setError(d.error);
        setVentilationData([]);
      } else {
        setVentilationData(Array.isArray(d) ? d : []);
        setVentilationFilter('ALL');
      }
    } catch {
      setError(t("reports.connectionError"));
      setVentilationData([]);
    }
    setLoading(false);
  };

  const exportToExcel = async () => {
    try {
      const ExcelJS = (await import('exceljs')).default;
      const workbook = new ExcelJS.Workbook();
      const worksheet = workbook.addWorksheet("Ventilation");
      const formattedDate = formatVentDate(lastVentDate);
      const today = new Date();
      const printDate = `${today.getDate().toString().padStart(2, '0')}/${(today.getMonth() + 1).toString().padStart(2, '0')}/${today.getFullYear()}`;

      worksheet.addRow([]);
      worksheet.addRow([]);
      worksheet.addRow([]);
      worksheet.addRow([]);

      try {
        const response = await fetch('/ade.png');
        if (response.ok) {
          const arrayBuffer = await response.arrayBuffer();
          const imageId = workbook.addImage({ buffer: arrayBuffer, extension: 'png' });
          worksheet.addImage(imageId, { tl: { col: 0, row: 0 }, ext: { width: 100, height: 27 } });
        }
      } catch { /* logo optionnel */ }

      worksheet.mergeCells('C2:E2');
      const titleCell = worksheet.getCell('C2');
      titleCell.value = `${t("reports.stoppedDebtDistributionDetail", { defaultValue: "Détail Ventilation des Créances" })} — ${t("reports.stoppedAt", { defaultValue: "Arrêtées au {{date}}", date: formattedDate })}`;
      titleCell.font = { bold: true, size: 12 };
      titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
      worksheet.getCell('E4').value = `${t("reports.editedOn", { defaultValue: "Édité le" })} : ${printDate}`;
      worksheet.getCell('E4').alignment = { horizontal: 'right' };
      worksheet.addRow([]);

      const headerRow = worksheet.addRow([
        t("reports.section", { defaultValue: "Section" }),
        t("reports.type", { defaultValue: "Type" }),
        t("reports.designation", { defaultValue: "Désignation" }),
        t("reports.volume", { defaultValue: "Volume" }),
        t("reports.netDebtDa", { defaultValue: "Créance Nette (DA)" }),
      ]);
      headerRow.font = { bold: true };
      worksheet.getColumn(1).width = 25;
      worksheet.getColumn(2).width = 15;
      worksheet.getColumn(3).width = 40;
      worksheet.getColumn(4).width = 15;
      worksheet.getColumn(5).width = 25;

      const sections = ventilationFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [ventilationFilter];
      let globalTotalVolume = 0;
      let globalTotalCreance = 0;
      let currentRow = 7;

      sections.forEach(section => {
        const rows = ventilationData.filter((r: any) => r.SECTION === section);
        if (rows.length === 0) return;
        const subTotalCreance = rows.reduce((acc: number, r: any) => acc + r.CREANCE, 0);
        const subTotalVolume = rows.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0);
        globalTotalVolume += subTotalVolume;
        globalTotalCreance += subTotalCreance;
        rows.forEach((row: any, i: number) => {
          worksheet.addRow([i === 0 ? section : "", row.TYPE_CODE, row.CATEGORIE, row.NBR_FACTURES, row.CREANCE]);
        });
        if (rows.length > 1) {
          worksheet.mergeCells(`A${currentRow}:A${currentRow + rows.length - 1}`);
          worksheet.getCell(`A${currentRow}`).alignment = { vertical: 'middle', horizontal: 'center' };
          worksheet.getCell(`A${currentRow}`).font = { bold: true };
        }
        currentRow += rows.length;
        const subTotalRow = worksheet.addRow([`${t("reports.subtotal", { defaultValue: "Sous-total" })} ${section}`, '', '', subTotalVolume, subTotalCreance]);
        subTotalRow.font = { bold: true };
        worksheet.mergeCells(`A${currentRow}:C${currentRow}`);
        currentRow++;
      });

      const globalTotalRow = worksheet.addRow([t("reports.grandTotal", { defaultValue: "TOTAL GÉNÉRAL" }), '', '', globalTotalVolume, globalTotalCreance]);
      globalTotalRow.font = { bold: true };
      worksheet.mergeCells(`A${currentRow}:C${currentRow}`);

      const buffer = await workbook.xlsx.writeBuffer();
      saveAs(new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `ventilation_${lastVentDate || 'export'}.xlsx`);
    } catch {
      void showAlert(t("reports.excelExportError", { defaultValue: "Une erreur est survenue lors de l'exportation Excel." }), { icon: "error" });
    }
  };

  const exportToPDF = async () => {
    try {
      const jsPDF = (await import('jspdf')).default;
      const { default: autoTable } = await import('jspdf-autotable');
      const doc = new jsPDF();
      const formattedDate = formatVentDate(lastVentDate);
      const pageWidth = doc.internal.pageSize.width;
      doc.setFontSize(9.5);
      doc.setTextColor(16, 24, 40);
      doc.text(`${t("reports.stoppedDebtDistributionDetail", { defaultValue: "Détail Ventilation des Créances" })} — ${t("reports.stoppedAt", { defaultValue: "Arrêtées au {{date}}", date: formattedDate })}`, pageWidth / 2, 20, { align: 'center' });

      const bodyData: any[] = [];
      const sections = ventilationFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [ventilationFilter];
      let globalTotalVolume = 0;
      let globalTotalCreance = 0;

      sections.forEach(section => {
        const rows = ventilationData.filter((r: any) => r.SECTION === section);
        if (rows.length === 0) return;
        const subTotalCreance = rows.reduce((acc: number, r: any) => acc + r.CREANCE, 0);
        const subTotalVolume = rows.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0);
        globalTotalVolume += subTotalVolume;
        globalTotalCreance += subTotalCreance;
        rows.forEach((row: any, i: number) => {
          const rowData: any[] = [];
          if (i === 0) {
            rowData.push({
              content: section.split('').join('\n'),
              rowSpan: rows.length,
              styles: { halign: 'center', valign: 'middle', fontStyle: 'bold', fontSize: rows.length < 5 ? 5 : 8,
                textColor: section === 'EAU' ? [13, 131, 222] : [13, 148, 136] }
            });
          }
          rowData.push(
            { content: row.TYPE_CODE, styles: { halign: 'center', fontStyle: 'bold', textColor: [102, 112, 133] } },
            { content: row.CATEGORIE, styles: { textColor: [16, 24, 40] } },
            { content: fmtNum(row.NBR_FACTURES), styles: { halign: 'right', textColor: [71, 84, 103] } },
            { content: fmt(row.CREANCE), styles: { halign: 'right', fontStyle: 'bold', textColor: [16, 24, 40] } }
          );
          bodyData.push(rowData);
        });
        const fillColor: [number, number, number] = section === 'EAU' ? [239, 246, 255] : [240, 253, 250];
        bodyData.push([
          { content: `${t("reports.subtotal", { defaultValue: "Sous-total" })} ${section}`, colSpan: 3, styles: { fontStyle: 'bold', fillColor, textColor: [16, 24, 40] } },
          { content: fmtNum(subTotalVolume), styles: { fontStyle: 'bold', halign: 'right', fillColor, textColor: [71, 84, 103] } },
          { content: fmt(subTotalCreance), styles: { fontStyle: 'bold', halign: 'right', fillColor, textColor: [16, 24, 40] } }
        ]);
      });

      // Use a light background for the grand total to match subtotals (no dark background)
      const totalFill: [number, number, number] = [249, 250, 251];
      bodyData.push([
        { content: t("reports.grandTotal", { defaultValue: "TOTAL GÉNÉRAL" }), colSpan: 3, styles: { fontStyle: 'bold', fillColor: totalFill, textColor: [16, 24, 40] } },
        { content: fmtNum(globalTotalVolume), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [71, 84, 103] } },
        { content: fmt(globalTotalCreance), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [16, 24, 40] } }
      ]);

      autoTable(doc, {
        startY: 32,
        margin: { bottom: 12 },
        head: [[
          t("reports.section", { defaultValue: "Section" }),
          t("reports.type", { defaultValue: "Type" }),
          t("reports.designation", { defaultValue: "Désignation" }),
          t("reports.volume", { defaultValue: "Volume" }),
          t("reports.netDebt", { defaultValue: "Créance Nette" }),
        ]],
        body: bodyData,
        theme: 'grid',
        headStyles: { fillColor: [249, 250, 251], textColor: [71, 84, 103], fontStyle: 'bold', lineWidth: 0.1, lineColor: [228, 231, 236] },
        styles: { fontSize: 8.5, cellPadding: 3, lineColor: [242, 244, 247], lineWidth: 0.1 },
        columnStyles: { 0: { cellWidth: 25 }, 1: { cellWidth: 15 }, 2: { cellWidth: 'auto' }, 3: { cellWidth: 25 }, 4: { cellWidth: 35 } }
      });
      doc.save(`ventilation_${lastVentDate || 'export'}.pdf`);
    } catch {
      alert(t("reports.pdfExportError", { defaultValue: "Une erreur est survenue lors de l'exportation PDF." }));
    }
  };

  const handlePrint = () => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      alert(t("reports.allowPopups", { defaultValue: "Veuillez autoriser les fenêtres pop-up pour pouvoir imprimer." }));
      return;
    }

    const titleStr = t("reports.stoppedDebtDistributionDetail", { defaultValue: "Détail Ventilation des Créances Arrêtées" });
    const subTitleStr = secteurLabel
      ? `${t("reports.centerLabel", { defaultValue: "Centre :" })} ${secteurLabel}`
      : t("reports.entireUnit", { defaultValue: "Toute l'unité" });
    const dateStr = lastVentDate ? t("reports.stoppedAt", { defaultValue: "Arrêtées au {{date}}", date: formatVentDate(lastVentDate) }) : "";
    const printDate = new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", {
      hour: '2-digit',
      minute: '2-digit'
    });

    const activeSections = ventilationFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [ventilationFilter];

    let tableRowsHtml = "";

    activeSections.forEach(section => {
      const sectionRows = ventilationData.filter((r: any) => r.SECTION === section);
      if (sectionRows.length === 0) return;

      const subTotalCreance = sectionRows.reduce((acc: number, r: any) => acc + r.CREANCE, 0);
      const subTotalVolume = sectionRows.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0);

      const isEau = section === 'EAU';

      tableRowsHtml += `
        <tr class="group-header">
          <td colspan="5" style="padding: 8px 12px; font-weight: bold; background: ${isEau ? '#eff6ff' : '#f0fdf4'}; border-bottom: 1px solid #e2e8f0;">
            <span class="badge ${isEau ? 'badge-blue' : 'badge-green'}">${section}</span>
            <span style="margin-left: 6px; font-size: 9px; color: #475467;">(${sectionRows.length} types)</span>
          </td>
        </tr>
      `;

      sectionRows.forEach((row: any) => {
        tableRowsHtml += `
          <tr>
            <td style="padding: 6px 12px; font-family: monospace; font-size: 9px; font-weight: bold; color: #475467; border-bottom: 1px solid #f2f4f7;">${row.TYPE_CODE}</td>
            <td style="padding: 6px 12px; font-weight: bold; border-bottom: 1px solid #f2f4f7;">${row.CATEGORIE}</td>
            <td style="padding: 6px 12px; text-align: center; color: #667085; font-size: 8px; border-bottom: 1px solid #f2f4f7;">Code: ${row.ORDRE}</td>
            <td style="padding: 6px 12px; text-align: right; color: #475467; font-family: monospace; border-bottom: 1px solid #f2f4f7;">${fmtNum(row.NBR_FACTURES)}</td>
            <td style="padding: 6px 12px; text-align: right; font-weight: bold; color: #101828; font-family: monospace; border-bottom: 1px solid #f2f4f7;">${fmt(row.CREANCE)}</td>
          </tr>
        `;
      });

      tableRowsHtml += `
        <tr class="subtotal-row" style="background: #f8fafc; font-weight: bold; border-top: 1px solid #e2e8f0; border-bottom: 2px solid #cbd5e1;">
          <td colspan="3" style="padding: 8px 12px; text-transform: uppercase; font-size: 9px;">Sous-total ${section}</td>
          <td style="padding: 8px 12px; text-align: right; color: #475467; font-family: monospace;">${fmtNum(subTotalVolume)}</td>
          <td style="padding: 8px 12px; text-align: right; color: ${isEau ? '#1e40af' : '#0f766e'}; font-family: monospace;">${fmt(subTotalCreance)}</td>
        </tr>
      `;
    });

    if (ventilationFilter === 'ALL') {
      const globalTotalVolume = ventilationData.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0);
      const globalTotalCreance = ventilationData.reduce((acc: number, r: any) => acc + r.CREANCE, 0);
      tableRowsHtml += `
        <tr style="background: #f8fafc; color: #101828; font-weight: bold; font-size: 9.5px;">
          <td colspan="3" style="padding: 9px 12px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: none;">${t("reports.grandTotal", { defaultValue: "Total Général" })}</td>
          <td style="padding: 9px 12px; text-align: right; color: #475467; border-bottom: none; font-family: monospace;">${fmtNum(globalTotalVolume)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #101828; border-bottom: none; font-family: monospace;">${fmt(globalTotalCreance)}</td>
        </tr>
      `;
    }

    const htmlContent = `
      <!DOCTYPE html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <title>${titleStr}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            @page {
              size: portrait;
              margin: 10mm 12mm;
            }
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              color: #101828;
              margin: 0;
              font-size: 9px;
              line-height: 1.4;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .header {
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-bottom: 2px solid #F2F4F7;
              padding-bottom: 10px;
              margin-bottom: 12px;
            }
            .logo-section {
              display: flex;
              align-items: center;
              gap: 12px;
            }
            .logo-text {
              font-size: 14px;
              font-weight: 900;
              color: #245A83;
              letter-spacing: -0.5px;
              margin: 0;
            }
            .company-name {
              font-size: 8.5px;
              font-weight: 700;
              color: #667085;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              margin-top: 1px;
            }
            .title-section {
              text-align: right;
            }
            .title {
              font-size: 16px;
              font-weight: 900;
              color: #101828;
              margin: 0;
            }
            .subtitle {
              font-size: 9.5px;
              color: #667085;
              margin: 3px 0 0 0;
              font-weight: 500;
            }
            .meta-grid {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 10px;
              margin-bottom: 15px;
              background: #F9FAFB;
              border: 1px solid #E4E7EC;
              border-radius: 8px;
              padding: 8px 12px;
            }
            .meta-item {
              display: flex;
              flex-direction: column;
            }
            .meta-label {
              font-size: 8px;
              text-transform: uppercase;
              color: #667085;
              font-weight: 700;
              letter-spacing: 0.5px;
              margin-bottom: 2px;
            }
            .meta-value {
              font-size: 10px;
              font-weight: 700;
              color: #101828;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 15px;
              text-align: left;
            }
            th {
              background: #F9FAFB;
              color: #475467;
              font-size: 8px;
              font-weight: 700;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              padding: 7px 12px;
              border-bottom: 1px solid #F2F4F7;
            }
            td {
              border-bottom: 1px solid #F2F4F7;
              padding: 5px 12px;
              font-size: 9px;
            }
            .badge {
              display: inline-flex;
              align-items: center;
              padding: 1.5px 5px;
              border-radius: 3px;
              font-size: 8px;
              font-weight: bold;
              text-transform: uppercase;
            }
            .badge-blue {
              background-color: #dbeafe;
              color: #1e40af;
              border: 1px solid #bfdbfe;
            }
            .badge-green {
              background-color: #d1fae5;
              color: #065f46;
              border: 1px solid #a7f3d0;
            }
            .footer-info {
              display: flex;
              justify-content: space-between;
              align-items: center;
              color: #667085;
              font-size: 8px;
              border-top: 1px solid #F2F4F7;
              padding-top: 10px;
              margin-top: 20px;
            }
            @media print {
              body { margin: 20px; }
              .no-print { display: none; }
              tr { page-break-inside: avoid; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo-section">
              <div>
                <h1 class="logo-text">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</h1>
                <div class="company-name">${t("reports.algerianWaterCompany", { defaultValue: "Algérienne des Eaux" })}</div>
              </div>
            </div>
            <div class="title-section">
              <h2 class="title">${titleStr}</h2>
              <p class="subtitle">${t("reports.financialAnalysis", { defaultValue: "Analyses Financières" })}</p>
            </div>
          </div>

          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">${t("reports.scope", { defaultValue: "Périmètre" })}</span>
              <span class="meta-value">${subTitleStr}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("reports.closingDate", { defaultValue: "Date d'Arrêté" })}</span>
              <span class="meta-value">${dateStr || "—"}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("reports.printDate", { defaultValue: "Date d'édition" })}</span>
              <span class="meta-value">${printDate}</span>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 50px;">${t("reports.type", { defaultValue: "Type" })}</th>
                <th>${t("reports.designation", { defaultValue: "Désignation" })}</th>
                <th style="text-align: center; width: 60px;">${t("reports.order", { defaultValue: "Ordre" })}</th>
                <th style="text-align: right; width: 80px;">${t("reports.volume", { defaultValue: "Volume" })}</th>
                <th style="text-align: right; width: 120px;">${t("reports.netDebt", { defaultValue: "Créance Nette" })}</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
          </table>

          <div class="footer-info">
            <span>HydroPilot - ${t("reports.debtDistribution", { defaultValue: "Ventilation des créances" })}</span>
            <span>${t("reports.generatedAutomatically", { defaultValue: "Généré automatiquement" })}</span>
          </div>

          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
              }, 500);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  if (communeDrillDown) {
    return (
      <CommuneDrillDownView
        targetName={communeDrillDown.targetName}
        section={communeDrillDown.section}
        startDate={lastVentDate || ''}
        endDate={lastVentDate || ''}
        selectedSecteur={selectedSecteur}
        onClose={() => setCommuneDrillDown(null)}
      />
    );
  }

  if (!ventilationData.length && !loading && !lastVentDate) {
    return (
      <div className="bg-[#F9FAFB] border-2 border-dashed border-[#E4E7EC] rounded-[2rem] p-16 flex flex-col items-center text-center gap-6">
        <div className="w-20 h-20 bg-brand-50 rounded-full flex items-center justify-center border border-brand-100 shadow-inner">
          <BarChart3 className="text-brand-600" size={36} />
        </div>
        <div>
          <p className="text-lg font-black text-[#101828]">{t("reports.debtDistribution", { defaultValue: "Ventilation des créances" })}</p>
          <p className="text-sm text-[#667085] mt-2 max-w-md">
            {t("reports.launchFromSummary", { defaultValue: "Lancez un calcul depuis la Synthèse Globale, ou choisissez une date d'arrêté ci-dessous." })}
          </p>
        </div>
        <div className="flex flex-wrap items-end justify-center gap-3">
          <div className="space-y-1 text-left">
            <label className="text-[10px] font-bold text-[#98A2B3] uppercase px-1">{t("reports.closingDate", { defaultValue: "Date d’arrêté" })}</label>
            <input
              type="date"
              value={dateArrete}
              onChange={(e) => setDateArrete(e.target.value)}
              className="block w-full min-w-0 sm:w-auto bg-white border border-[#E4E7EC] rounded-xl px-4 py-2.5 text-sm sm:text-xs font-bold text-[#101828] outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <button
            type="button"
            onClick={() => fetchVentilation()}
            className="inline-flex min-h-11 items-center px-6 py-2.5 bg-brand-600 text-white rounded-xl text-sm sm:text-xs font-black hover:bg-brand-700 transition-all"
          >
            Calculer la ventilation
          </button>
        </div>
        <button
          type="button"
          onClick={onGoToCalculation}
          className="text-xs font-bold text-brand-600 hover:text-brand-800"
        >
          {t("reports.goToGlobalSummary", { defaultValue: "Aller à la Synthèse Globale" })} →
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-4 sm:gap-6">
        <div>
          <h3 className="text-lg sm:text-2xl font-black tracking-tight text-[#101828]">{t("reports.stoppedDebtDistributionDetail", { defaultValue: "Détail Ventilation des Créances Arrêtées" })}</h3>
          <p className="text-sm text-[#667085] mt-1 font-medium">
            {lastVentDate
              ? t("reports.stoppedAt", { defaultValue: "Arrêtées au {{date}}", date: formatVentDate(lastVentDate) })
              : t("reports.selectClosingDate", { defaultValue: "Sélectionnez une date d'arrêté pour recalculer" })}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <label className="text-[10px] font-bold text-[#98A2B3] uppercase px-1">{t("reports.closingDate", { defaultValue: "Date d’arrêté" })}</label>
            <input
              type="date"
              value={dateArrete}
              onChange={(e) => setDateArrete(e.target.value)}
              className="block w-full min-w-0 sm:w-auto bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl px-4 py-2.5 text-sm sm:text-xs font-bold text-[#101828] outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <button
            type="button"
            onClick={() => fetchVentilation()}
            disabled={loading}
            className="inline-flex min-h-11 items-center gap-2 px-5 py-2.5 bg-brand-600 text-white rounded-xl text-sm sm:text-xs font-black hover:bg-brand-700 disabled:opacity-50 transition-all"
          >
            <Search size={14} />
            {loading ? t("reports.calculating", { defaultValue: "Calcul…" }) : t("reports.recalculate", { defaultValue: "Recalculer" })}
          </button>
          <div className="flex bg-[#F2F4F7] p-1 rounded-xl gap-1 border border-[#E4E7EC]">
            {(['ALL', 'EAU', 'PRESTATIONS'] as const).map(f => (
              <button
                key={f}
                type="button"
                onClick={() => setVentilationFilter(f)}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-black transition-all ${
                  ventilationFilter === f ? 'bg-white text-brand-600 shadow-sm' : 'text-[#667085] hover:text-[#101828]'
                }`}
              >
                {f === 'ALL' ? t("reports.all", { defaultValue: "Tout" }) : f === 'EAU' ? t("reports.water", { defaultValue: "Eau" }) : t("reports.services", { defaultValue: "Prestations" })}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-rose-600 font-bold text-sm">{error}</div>
      )}

      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden">
        <div className="p-4 sm:p-6 lg:p-8 border-b border-[#F2F4F7] flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center bg-slate-50/50">
          <div className="min-w-0">
            <h4 className="text-lg sm:text-xl font-black tracking-tight text-[#101828] break-words">
              {t("reports.stoppedDebtDetailAt", { defaultValue: "Détail Ventilation des Créances Arrêtées au : {{date}}", date: lastVentDate ? formatVentDate(lastVentDate) : '—' })}
            </h4>
            <p className="text-sm text-[#667085] mt-1">
              {t("reports.section", { defaultValue: "Section" })} {ventilationFilter === 'ALL' ? t("reports.waterAndServices", { defaultValue: "Eau & Prestations" }) : ventilationFilter}
            </p>
          </div>
          {!loading && ventilationData.length > 0 && (
            <div className="flex flex-wrap gap-2 shrink-0">
              <button onClick={exportToExcel} className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-emerald-50 text-emerald-600 border border-emerald-100 rounded-xl text-xs font-black hover:bg-emerald-100 transition-all shadow-sm">
                <FileSpreadsheet size={14} /> Excel
              </button>
              <button onClick={exportToPDF} className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-rose-50 text-rose-600 border border-rose-100 rounded-xl text-xs font-black hover:bg-rose-100 transition-all shadow-sm">
                <FileText size={14} /> PDF
              </button>
              <button onClick={handlePrint} className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-slate-800 text-white border border-slate-700 rounded-xl text-xs font-black hover:bg-slate-900 transition-all shadow-sm">
                <Printer size={14} /> Imprimer
              </button>
            </div>
          )}
        </div>
        <div className="table-scroll overflow-x-auto">
          <table className="w-full text-left border-separate border-spacing-0">
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-[0.15em] font-black border-b border-[#E4E7EC]">
                <th className="px-8 py-5 border-b border-[#E4E7EC]">{t("reports.section", { defaultValue: "Section" })}</th>
                <th className="px-6 py-5 border-b border-[#E4E7EC]">{t("reports.type", { defaultValue: "Type" })}</th>
                <th className="px-6 py-5 border-b border-[#E4E7EC]">{t("reports.designation", { defaultValue: "Désignation" })}</th>
                <th className="px-6 py-5 text-right border-b border-[#E4E7EC]">{t("reports.volume", { defaultValue: "Volume" })}</th>
                <th className="px-8 py-5 text-right border-b border-[#E4E7EC]">{t("reports.netDebt", { defaultValue: "Créance Nette" })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7]">
              {loading ? (
                <tr><td colSpan={5} className="px-8 py-12 text-center text-sm font-bold text-[#667085]">{t("reports.loadingDetails", { defaultValue: "Chargement du détail…" })}</td></tr>
              ) : ventilationData.length > 0 ? (
                <>
                  {(ventilationFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [ventilationFilter]).map(section => {
                    const rows = ventilationData.filter((r: any) => r.SECTION === section);
                    if (rows.length === 0) return null;
                    const isExpanded = expandedSections.includes(section);
                    const subTotal = rows.reduce((acc: number, r: any) => acc + r.CREANCE, 0);
                    return (
                      <Fragment key={section}>
                        <tr
                          onClick={() => toggleSection(section)}
                          className={`${section === 'EAU' ? 'bg-blue-50/10' : 'bg-teal-50/10'} cursor-pointer hover:bg-slate-50 transition-colors border-y border-[#F2F4F7]`}
                        >
                          <td colSpan={5} className="px-8 py-3">
                            <div className="flex items-center gap-3">
                              <div className={`transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}>
                                <ChevronRight size={16} className="text-[#98A2B3]" />
                              </div>
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[9px] font-black uppercase border ${section === 'EAU' ? 'bg-blue-50 text-blue-600 border-blue-100' : 'bg-teal-50 text-teal-600 border-teal-100'}`}>
                                {section}
                              </span>
                              <span className="text-[11px] font-bold text-[#667085]">
                                {isExpanded ? t("reports.hideDetails", { defaultValue: "Masquer le détail" }) : t("reports.showDetailsCount", { defaultValue: "Afficher le détail ({{count}} lignes)", count: rows.length })}
                              </span>
                            </div>
                          </td>
                        </tr>
                        {isExpanded && rows.map((row: any, i: number) => (
                          <tr key={i} className="hover:bg-blue-50/20 transition-colors group">
                            {i === 0 ? (
                              <td rowSpan={rows.length} className={`px-5 py-8 text-center border-r border-[#F2F4F7] ${section === 'EAU' ? 'bg-blue-50/10' : 'bg-teal-50/10'}`}>
                                <div className="flex flex-col items-center justify-center h-full">
                                  <span className={`[writing-mode:vertical-lr] rotate-180 text-[13px] font-black uppercase tracking-[0.4em] ${section === 'EAU' ? 'text-blue-500' : 'text-teal-500'}`}>
                                    {section}
                                  </span>
                                </div>
                              </td>
                            ) : null}
                            <td className="px-6 py-4">
                              <span className="font-mono text-[11px] font-bold text-[#667085] bg-[#F2F4F7] px-1.5 py-0.5 rounded">{row.TYPE_CODE}</span>
                            </td>
                            <td className="px-6 py-4">
                              <div className="font-bold text-[13px] text-[#101828] uppercase tracking-tight">{row.CATEGORIE}</div>
                              <div className="text-[9px] text-[#98A2B3] font-medium uppercase mt-0.5">{t("reports.codeLabel", { defaultValue: "Code :" })} {row.ORDRE}</div>
                            </td>
                            <td className="px-6 py-4 text-right">
                              <div className="font-bold text-[13px] text-[#475467] font-mono tabular-nums">{fmtNum(row.NBR_FACTURES)}</div>
                            </td>
                            <td className="px-8 py-4 text-right">
                              <button
                                type="button"
                                onClick={() => setCommuneDrillDown({ targetName: row.CATEGORIE, section: row.SECTION })}
                                className="font-black text-[13px] text-[#101828] font-mono tracking-tighter hover:text-brand-600 hover:underline decoration-dotted underline-offset-2 transition-all"
                              >
                                {fmt(row.CREANCE)}
                              </button>
                            </td>
                          </tr>
                        ))}
                        <tr className={`${section === 'EAU' ? 'bg-blue-50/40' : 'bg-teal-50/40'} border-y border-[#F2F4F7]/50`}>
                          <td colSpan={3} className="px-8 py-4">
                            <div className="flex items-center gap-2">
                              <div className={`w-1 h-4 rounded-full ${section === 'EAU' ? 'bg-blue-400' : 'bg-teal-400'} opacity-50`}></div>
                              <span className="font-black text-[12px] text-[#101828] uppercase tracking-wider">{t("reports.subtotal", { defaultValue: "Sous-total" })} {section}</span>
                            </div>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <span className="font-black text-[13px] text-[#475467] font-mono">{fmtNum(rows.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0))}</span>
                          </td>
                          <td className="px-8 py-4 text-right">
                            <span className={`font-black text-[15px] ${section === 'EAU' ? 'text-blue-700' : 'text-teal-700'} font-mono tracking-tighter`}>{fmt(subTotal)}</span>
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                  {ventilationFilter === 'ALL' && (
                    <tr className="bg-slate-950 hover:!bg-slate-950 text-white relative z-20">
                      <td colSpan={3} className="px-8 py-7">
                        <div className="flex flex-col">
                          <span className="font-black uppercase tracking-[0.3em] text-[10px] text-slate-400 mb-1">{t("reports.consolidatedAnalysis", { defaultValue: "Analyse Consolidée" })}</span>
                          <span className="font-black text-lg text-white">{t("reports.totalDistributionDebt", { defaultValue: "Total Créance Ventilation" })}</span>
                        </div>
                      </td>
                      <td className="px-6 py-7 text-right align-bottom">
                        <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">{t("reports.globalVolume", { defaultValue: "Volume Global" })}</div>
                        <div className="font-black text-lg text-slate-200 font-mono">{fmtNum(ventilationData.reduce((acc: number, r: any) => acc + r.NBR_FACTURES, 0))}</div>
                      </td>
                      <td className="px-8 py-7 text-right align-bottom bg-white/5 border-l border-white/10">
                        <div className="text-[10px] font-bold text-blue-400 uppercase mb-1">{t("reports.totalDebtAtCutoff", { defaultValue: "Créance Totale Arrêtée" })}</div>
                        <div className="font-black text-2xl tracking-tighter text-white font-mono">{fmt(ventilationData.reduce((acc: number, r: any) => acc + r.CREANCE, 0))}</div>
                      </td>
                    </tr>
                  )}
                </>
              ) : (
                <tr>
                  <td colSpan={5} className="px-8 py-12 text-center text-sm font-bold text-[#667085]">
                    {t("reports.noDataRecalculate", { defaultValue: "Aucune donnée — lancez un calcul ou choisissez une autre date d'arrêté." })}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function CreanceRepartitionView({ data, typeSectionFilter, setTypeSectionFilter, onGoToCalculation, startDate, endDate, selectedSecteur = '', sectors = [] }: any) {
  const { t, i18n } = useTranslation();
  const [expandedTypes, setExpandedTypes] = useState<string[]>(['EAU', 'PRESTATIONS']);
  const [communeDrillDown, setCommuneDrillDown] = useState<{targetName: string, section: string} | null>(null);
  const [subscriberDrillDown, setSubscriberDrillDown] = useState<{targetName: string, section: string} | null>(null);
  const [activeView, setActiveView] = useState<'table' | 'chart'>('table');
  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : null;

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ') + "\u00A0DA";

  const typeRows = Array.isArray(data?.by_type) ? data.by_type : [];
  const chartData = (typeSectionFilter === 'ALL'
    ? typeRows
    : typeRows.filter((row: any) => row.section === typeSectionFilter))
    .map((row: any) => ({
      ...row,
      ca: Number(row.ca) || 0,
      ca_recouvre: Number(row.ca_recouvre) || 0,
      value: Number(row.creance) || 0,
    }))
    .filter((row: any) =>
      Number.isFinite(row.ca)
      && Number.isFinite(row.ca_recouvre)
      && Number.isFinite(row.value)
      && (row.ca !== 0 || row.ca_recouvre !== 0 || row.value !== 0)
    )
    .sort((a: any, b: any) => b.ca - a.ca);
  const chartTotal = chartData.reduce((total: number, row: any) => total + row.ca, 0);
  const chartRecoveredTotal = chartData.reduce((total: number, row: any) => total + row.ca_recouvre, 0);

  const toggleTypeSection = (section: string) => {
    setExpandedTypes(prev =>
      prev.includes(section) ? prev.filter(s => s !== section) : [...prev, section]
    );
  };

  const handlePrint = () => {
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      alert(t("reports.allowPopups", { defaultValue: "Veuillez autoriser les fenêtres pop-up pour pouvoir imprimer." }));
      return;
    }

    const formatDateStr = (d: string) => {
      if (!d) return "";
      const cleaned = d.trim();
      if (/^\d{8}$/.test(cleaned)) {
        return cleaned.substring(6, 8) + "-" + cleaned.substring(4, 6) + "-" + cleaned.substring(0, 4);
      }
      const parts = cleaned.split(/[-/]/);
      if (parts.length === 3 && parts[0].length === 4) {
        return parts[2] + "-" + parts[1] + "-" + parts[0];
      }
      return d;
    };

    const titleStr = t("reports.distributionBySubscriberType", { defaultValue: "Répartition par Type d'Abonné" });
    const subTitleStr = secteurLabel
      ? `${t("reports.centerLabel", { defaultValue: "Centre :" })} ${secteurLabel}`
      : t("reports.entireUnit", { defaultValue: "Toute l'unité" });
    const formattedStart = formatDateStr(startDate);
    const formattedEnd = formatDateStr(endDate);
    const dateStr = formattedStart && formattedEnd ? t("reports.periodRange", { defaultValue: "Période du {{start}} au {{end}}", start: formattedStart, end: formattedEnd }) : "";
    const printDate = new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", {
      hour: '2-digit',
      minute: '2-digit'
    });

    const activeSections = typeSectionFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [typeSectionFilter];

    let tableRowsHtml = "";

    activeSections.forEach(section => {
      const sectionRows = data.by_type.filter((t: any) => t.section === section);
      if (sectionRows.length === 0) return;

      const subTotalCaEau = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca_eau, 0);
      const subTotalCaPrest = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca_prestation, 0);
      const subTotalCa = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca, 0);
      const subTotalCaRecouvre = sectionRows.reduce((acc: number, curr: any) => acc + (curr.ca_recouvre || 0), 0);
      const subTotalRecouvre = sectionRows.reduce((acc: number, curr: any) => acc + curr.recouvre, 0);
      const subTotalCreance = sectionRows.reduce((acc: number, curr: any) => acc + curr.creance, 0);
      const subTotalSubCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.sub_count || 0), 0);
      const subTotalForfaitCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.forfait_count || 0), 0);
      const subTotalScCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.sc_count || 0), 0);
      const subTotalTaux = subTotalCa > 0 ? (subTotalCaRecouvre / subTotalCa * 100) : 0;

      const isEau = section === 'EAU';

      tableRowsHtml += `
        <tr class="group-header">
          <td colspan="13" style="padding: 8px 12px; font-weight: bold; background: ${isEau ? '#eff6ff' : '#f0fdf4'};">
            <span class="badge ${isEau ? 'badge-blue' : 'badge-green'}">${section}</span>
            <span style="margin-left: 6px; font-size: 9px; color: #475467;">${t("reports.subscriberTypesCount", { defaultValue: "{{count}} types d’abonnés", count: sectionRows.length })}</span>
          </td>
        </tr>
      `;

      sectionRows.forEach((t: any) => {
        tableRowsHtml += `
          <tr>
            <td style="padding: 5px 12px; font-family: monospace; font-size: 9px; font-weight: bold; color: #475467;">${t.type_code}</td>
            <td style="padding: 5px 12px; font-weight: bold;">${t.name}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #475467;">${t.sub_count || 0}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #e67e22;">${t.forfait_count || 0}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #7c3aed;">${t.sc_count || 0}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #e67e22;">${(t.sub_count > 0 ? (t.forfait_count / t.sub_count * 100) : 0).toFixed(2)}%</td>
            <td style="padding: 5px 12px; text-align: right; color: #245a83;">${fmt(t.ca_eau)}</td>
            <td style="padding: 5px 12px; text-align: right; color: #0891b2;">${fmt(t.ca_prestation)}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #4f46e5;">${fmt(t.ca)}</td>
            <td style="padding: 5px 12px; text-align: right; color: #0d9488;">${fmt(t.ca_recouvre || 0)}</td>
            <td style="padding: 5px 12px; text-align: right; color: #059669;">${fmt(t.recouvre)}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold; color: #e11d48;">${fmt(t.creance)}</td>
            <td style="padding: 5px 12px; text-align: right; font-weight: bold;">${t.taux.toFixed(2)}%</td>
          </tr>
        `;
      });

      tableRowsHtml += `
        <tr class="subtotal-row" style="background: #f8fafc; font-weight: bold; border-top: 1px solid #e2e8f0; border-bottom: 2px solid #cbd5e1;">
          <td colspan="2" style="padding: 8px 12px; text-transform: uppercase; font-size: 9px;">Sous-total ${section}</td>
          <td style="padding: 8px 12px; text-align: right; font-weight: bold; color: #475467;">${subTotalSubCount}</td>
          <td style="padding: 8px 12px; text-align: right; font-weight: bold; color: #e67e22;">${subTotalForfaitCount}</td>
          <td style="padding: 8px 12px; text-align: right; font-weight: bold; color: #7c3aed;">${subTotalScCount}</td>
          <td style="padding: 8px 12px; text-align: right; font-weight: bold; color: #e67e22;">${(subTotalSubCount > 0 ? (subTotalForfaitCount / subTotalSubCount * 100) : 0).toFixed(2)}%</td>
          <td style="padding: 8px 12px; text-align: right; color: #245a83;">${fmt(subTotalCaEau)}</td>
          <td style="padding: 8px 12px; text-align: right; color: #0891b2;">${fmt(subTotalCaPrest)}</td>
          <td style="padding: 8px 12px; text-align: right; color: #4f46e5;">${fmt(subTotalCa)}</td>
          <td style="padding: 8px 12px; text-align: right; color: #0d9488;">${fmt(subTotalCaRecouvre)}</td>
          <td style="padding: 8px 12px; text-align: right; color: #059669;">${fmt(subTotalRecouvre)}</td>
          <td style="padding: 8px 12px; text-align: right; color: #e11d48;">${fmt(subTotalCreance)}</td>
          <td style="padding: 8px 12px; text-align: right;">${subTotalTaux.toFixed(2)}%</td>
        </tr>
      `;
    });

    if (typeSectionFilter === 'ALL') {
      const totalTaux = data.total_ca > 0 ? (((data.total_ca_recouvre || 0) / data.total_ca) * 100) : 0;
      tableRowsHtml += `
        <tr style="background: #f1f5f9; color: #101828; font-weight: bold; font-size: 9.5px; border-top: 1px solid #94a3b8; border-bottom: 1px solid #94a3b8;">
          <td colspan="2" style="padding: 9px 12px; text-transform: uppercase; letter-spacing: 0.5px; border-bottom: none; color: #101828;">${t("reports.grandTotal", { defaultValue: "Total Général" })}</td>
          <td style="padding: 9px 12px; text-align: right; color: #475467; border-bottom: none;">${data.total_sub_count || 0}</td>
          <td style="padding: 9px 12px; text-align: right; color: #c2410c; border-bottom: none;">${data.total_forfait_count || 0}</td>
          <td style="padding: 9px 12px; text-align: right; color: #6d28d9; border-bottom: none;">${data.total_sc_count || 0}</td>
          <td style="padding: 9px 12px; text-align: right; color: #c2410c; border-bottom: none;">${(data.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2)}%</td>
          <td style="padding: 9px 12px; text-align: right; color: #1d4ed8; border-bottom: none;">${fmt(data.total_ca_eau)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #0e7490; border-bottom: none;">${fmt(data.total_ca_prestation)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #245a83; border-bottom: none;">${fmt(data.total_ca)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #0f766e; border-bottom: none;">${fmt(data.total_ca_recouvre || 0)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #065f46; border-bottom: none;">${fmt(data.total_recouvre)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #b91c1c; border-bottom: none;">${fmt(data.total_creance)}</td>
          <td style="padding: 9px 12px; text-align: right; color: #475467; border-bottom: none;">${totalTaux.toFixed(2)}%</td>
        </tr>
      `;
    }

    const htmlContent = `
      <!DOCTYPE html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <title>${titleStr}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            @page {
              size: landscape;
              margin: 10mm 12mm;
            }
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              color: #101828;
              margin: 0;
              font-size: 9px;
              line-height: 1.4;
              -webkit-print-color-adjust: exact;
              print-color-adjust: exact;
            }
            .header {
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-bottom: 2px solid #F2F4F7;
              padding-bottom: 10px;
              margin-bottom: 12px;
            }
            .logo-section {
              display: flex;
              align-items: center;
              gap: 12px;
            }
            .logo-text {
              font-size: 14px;
              font-weight: 900;
              color: #245A83;
              letter-spacing: -0.5px;
              margin: 0;
            }
            .company-name {
              font-size: 8.5px;
              font-weight: 700;
              color: #667085;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              margin-top: 1px;
            }
            .title-section {
              text-align: right;
            }
            .title {
              font-size: 16px;
              font-weight: 900;
              color: #101828;
              margin: 0;
            }
            .subtitle {
              font-size: 9.5px;
              color: #667085;
              margin: 3px 0 0 0;
              font-weight: 500;
            }
            .meta-grid {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 10px;
              margin-bottom: 15px;
              background: #F9FAFB;
              border: 1px solid #E4E7EC;
              border-radius: 8px;
              padding: 8px 12px;
            }
            .meta-item {
              display: flex;
              flex-direction: column;
            }
            .meta-label {
              font-size: 8px;
              text-transform: uppercase;
              color: #667085;
              font-weight: 700;
              letter-spacing: 0.5px;
              margin-bottom: 2px;
            }
            .meta-value {
              font-size: 10px;
              font-weight: 700;
              color: #101828;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-bottom: 15px;
              text-align: left;
            }
            th {
              background: #F9FAFB;
              color: #475467;
              font-size: 8px;
              font-weight: 700;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              padding: 7px 12px;
              border-bottom: 1px solid #F2F4F7;
            }
            td {
              border-bottom: 1px solid #F2F4F7;
              padding: 5px 12px;
              font-size: 9px;
            }
            .badge {
              display: inline-flex;
              align-items: center;
              padding: 1.5px 5px;
              border-radius: 3px;
              font-size: 8px;
              font-weight: bold;
              text-transform: uppercase;
            }
            .badge-blue {
              background-color: #dbeafe;
              color: #1e40af;
              border: 1px solid #bfdbfe;
            }
            .badge-green {
              background-color: #d1fae5;
              color: #065f46;
              border: 1px solid #a7f3d0;
            }
            .footer-info {
              display: flex;
              justify-content: space-between;
              align-items: center;
              color: #667085;
              font-size: 8px;
              border-top: 1px solid #F2F4F7;
              padding-top: 10px;
              margin-top: 20px;
            }
            @media print {
              body { margin: 20px; }
              .no-print { display: none; }
              tr { page-break-inside: avoid; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo-section">
              <div>
                <h1 class="logo-text">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</h1>
                <div class="company-name">${t("reports.algerianWaterCompany", { defaultValue: "Algérienne des Eaux" })}</div>
              </div>
            </div>
            <div class="title-section">
              <h2 class="title">${titleStr}</h2>
              <p class="subtitle">${t("reports.financialAnalysis", { defaultValue: "Analyses Financières" })}</p>
            </div>
          </div>

          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">${t("reports.scope", { defaultValue: "Périmètre" })}</span>
              <span class="meta-value">${subTitleStr}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("reports.period", { defaultValue: "Période" })}</span>
              <span class="meta-value">${dateStr || "Toutes les dates"}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("reports.printDate", { defaultValue: "Date d'édition" })}</span>
              <span class="meta-value">${printDate}</span>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 50px;">${t("reports.code", { defaultValue: "Code" })}</th>
                <th>${t("reports.subscriberType", { defaultValue: "Type d'Abonné" })}</th>
                <th style="text-align: right;">${t("reports.subscriberCountLabel", { defaultValue: "Nombre d'abonnés" })}</th>
                <th style="text-align: right; color: #e67e22;">${t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                <th style="text-align: right; color: #7c3aed;">${t("reports.withoutMeter", { defaultValue: "Sans Compteur" })}</th>
                <th style="text-align: right; color: #e67e22;">${t("reports.flatRateRate", { defaultValue: "Taux Forfait" })}</th>
                <th style="text-align: right;">${t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th style="text-align: right;">${t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                <th style="text-align: right;">${t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                <th style="text-align: right;">${t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })}</th>
                <th style="text-align: right;">${t("reports.collection", { defaultValue: "Encaissement" })}</th>
                <th style="text-align: right;">${t("reports.debt", { defaultValue: "Créance" })}</th>
                <th style="text-align: right; width: 80px;">${t("reports.recoveryRate", { defaultValue: "Taux Recov." })}</th>
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
            </tbody>
          </table>

          <div class="footer-info">
            <span>HydroPilot - ${t("reports.financialSystem", { defaultValue: "Système d'analyse financière" })}</span>
            <span>${t("reports.pageOfPages", { defaultValue: "Page 1 sur 1" })}</span>
          </div>

          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
              }, 500);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  if (!data || !data.by_type) {
    return (
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-12 text-center max-w-2xl mx-auto my-12 animate-in fade-in duration-300">
        <div className="w-20 h-20 bg-brand-50 rounded-full flex items-center justify-center mx-auto mb-6 border border-brand-100 shadow-inner">
          <BarChart3 className="text-brand-600" size={36} />
        </div>
        <h3 className="text-2xl font-black text-[#101828] mb-3">{t("reports.noDataAvailable", { defaultValue: "Aucune donnée disponible" })}</h3>
        <p className="text-sm text-[#667085] leading-relaxed max-w-md mx-auto mb-8 font-medium">
          {t("reports.noFinancialCalculations", { defaultValue: "Les calculs financiers n'ont pas encore été lancés pour la période actuelle. Veuillez vous rendre sur la Synthèse Globale pour charger les données." })}
        </p>
        <button
          onClick={onGoToCalculation}
          className="inline-flex items-center justify-center px-6 py-3.5 bg-brand-600 text-white rounded-2xl text-sm font-black hover:bg-brand-700 active:scale-95 transition-all shadow-lg shadow-brand-600/25 border border-brand-500/10"
        >
          {t("reports.goToGlobalSummary", { defaultValue: "Aller à la Synthèse Globale" })}
        </button>
      </div>
    );
  }

  if (communeDrillDown) {
    return (
      <CommuneDrillDownView
        data={data}
        targetName={communeDrillDown.targetName}
        section={communeDrillDown.section}
        startDate={startDate}
        endDate={endDate}
        selectedSecteur={selectedSecteur}
        onClose={() => setCommuneDrillDown(null)}
      />
    );
  }

  if (subscriberDrillDown) {
    return (
      <SubscriberDrillDownView
        targetName={subscriberDrillDown.targetName}
        column="creance"
        startDate={startDate}
        endDate={endDate}
        selectedSecteur={selectedSecteur}
        onClose={() => setSubscriberDrillDown(null)}
      />
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Filters and Context */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h3 className="text-lg sm:text-2xl font-black tracking-tight text-[#101828]">{t("reports.distributionBySubscriberType", { defaultValue: "Répartition par Type d'Abonné" })}</h3>
          <p className="text-sm text-[#667085] mt-1 font-medium">
            {secteurLabel
              ? t("reports.clickAmountForSubscribersAtCenter", { defaultValue: "Centre {{name}} — cliquez sur un montant pour le détail abonnés", name: secteurLabel })
              : t("reports.clickAmountForSubscribers", { defaultValue: "Cliquez sur un montant pour voir le détail des abonnés concernés" })}
          </p>
          {formatPeriodLabel(startDate, endDate) && (
            <p className="text-sm text-[#334155] mt-2 font-medium">{formatPeriodLabel(startDate, endDate)}</p>
          )}
        </div>
        
        {/* Modern Tab Filters & Print Button */}
        <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
          <div className="flex bg-[#F2F4F7] p-1.5 rounded-2xl gap-1 border border-[#E4E7EC]" role="tablist" aria-label={t("reports.distributionDisplay", { defaultValue: "Affichage de la répartition" })}>
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'table'}
              onClick={() => setActiveView('table')}
              className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all duration-200 border ${
                activeView === 'table'
                  ? 'bg-white text-brand-600 shadow-sm border-[#E4E7EC]/40'
                  : 'text-[#667085] border-transparent hover:text-[#101828]'
              }`}
            >
              Tableau
            </button>
          </div>
          <div className="flex flex-wrap bg-[#F2F4F7] p-1.5 rounded-2xl gap-1 border border-[#E4E7EC]">
            {[
              { id: 'ALL', label: 'Tous les Types' },
              { id: 'EAU', label: 'Eau Uniquement' },
              { id: 'PRESTATIONS', label: 'Prestations Uniquement' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setTypeSectionFilter(tab.id as any)}
                className={`min-h-10 px-3 sm:px-5 py-2.5 rounded-xl text-xs font-black transition-all duration-200 border ${
                  typeSectionFilter === tab.id
                    ? 'bg-white text-brand-600 shadow-sm border-[#E4E7EC]/40'
                    : 'text-[#667085] border-transparent hover:text-[#101828]'
                }`}
              >
                {tab.label}
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'chart'}
              onClick={() => setActiveView('chart')}
              className={`min-h-10 px-3 sm:px-5 py-2.5 rounded-xl text-xs font-black transition-all duration-200 border ${
                activeView === 'chart'
                  ? 'bg-white text-brand-600 shadow-sm border-[#E4E7EC]/40'
                  : 'text-[#667085] border-transparent hover:text-[#101828]'
              }`}
            >
              {t("reports.financialChart", { defaultValue: "Graphique financier" })}
            </button>
          </div>

          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 active:scale-95 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-brand-600/10 border border-brand-500/10 h-[38px]"
            title={t("reports.printTypeDistribution", { defaultValue: "Imprimer cette répartition par type d'abonné" })}
          >
            <Printer size={13} />
            <span>{t("reports.print", { defaultValue: "Imprimer" })}</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      {activeView === 'table' ? (
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden">
        <div className="table-scroll overflow-x-auto">
          <table className="w-full min-w-[80rem] text-left border-collapse">
            <thead>
              <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                <th className="px-4 sm:px-8 py-4 sm:py-5">{t("reports.section", { defaultValue: "Section" })}</th>
                <th className="px-6 py-5">{t("reports.type", { defaultValue: "Type" })}</th>
                <th className="px-8 py-5">{t("reports.subscriberType", { defaultValue: "Type d'Abonné" })}</th>
                <th className="px-6 py-5 text-right">{t("reports.subscriberCountLabel", { defaultValue: "Nombre d'abonnés" })}</th>
                <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                <th className="px-6 py-5 text-right text-violet-600">{t("reports.withoutMeter", { defaultValue: "Sans Compteur" })}</th>
                <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRateRate", { defaultValue: "Taux Forfait" })}</th>
                <th className="px-6 py-5 text-right">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th className="px-6 py-5 text-right">{t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                <th className="px-6 py-5 text-right">{t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                <th className="px-6 py-5 text-right text-teal-600">{t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })}</th>
                <th className="px-6 py-5 text-right text-emerald-600">{t("reports.collection", { defaultValue: "Encaissement" })}</th>
                <th className="px-6 py-5 text-right text-rose-600">{t("reports.debt", { defaultValue: "Créance" })}</th>
                <th className="px-8 py-5 text-right">{t("reports.recoveryRate", { defaultValue: "Taux Recov." })}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F4F7]">
              {(typeSectionFilter === 'ALL' ? ['EAU', 'PRESTATIONS'] : [typeSectionFilter]).map(section => {
                const sectionRows = data.by_type.filter((t: any) => t.section === section);
                if (sectionRows.length === 0) return null;

                const isExpanded = expandedTypes.includes(section);
                const subTotalCaEau = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca_eau, 0);
                const subTotalCaPrest = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca_prestation, 0);
                const subTotalCa = sectionRows.reduce((acc: number, curr: any) => acc + curr.ca, 0);
                const subTotalCaRecouvre = sectionRows.reduce((acc: number, curr: any) => acc + (curr.ca_recouvre || 0), 0);
                const subTotalRecouvre = sectionRows.reduce((acc: number, curr: any) => acc + curr.recouvre, 0);
                const subTotalCreance = sectionRows.reduce((acc: number, curr: any) => acc + curr.creance, 0);
                const subTotalTaux = subTotalCa > 0 ? (subTotalCaRecouvre / subTotalCa * 100) : 0;
                const subTotalSubCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.sub_count || 0), 0);
                const subTotalForfaitCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.forfait_count || 0), 0);
                const subTotalScCount = sectionRows.reduce((acc: number, curr: any) => acc + (curr.sc_count || 0), 0);

                const isEau = section === 'EAU';

                return (
                  <Fragment key={section}>
                    {/* Group Header Toggle */}
                    <tr
                      onClick={() => toggleTypeSection(section)}
                      className={`${isEau ? 'bg-blue-50/10' : 'bg-teal-50/10'} cursor-pointer hover:bg-slate-50/50 transition-colors border-y border-[#F2F4F7]`}
                    >
                      <td colSpan={13} className="px-8 py-4">
                        <div className="flex items-center gap-3">
                          <div className={`transition-transform duration-200 ${isExpanded ? 'rotate-90' : ''}`}>
                            <ChevronRight size={16} className="text-[#98A2B3]" />
                          </div>
                          <span className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[9px] font-black uppercase border ${isEau ? 'bg-blue-50 text-blue-600 border-blue-100' : 'bg-teal-50 text-teal-600 border-teal-100'}`}>
                            {section}
                          </span>
                          <span className="text-[11px] font-bold text-[#667085]">
                            {isExpanded ? t("reports.hideDetails", { defaultValue: "Masquer le détail" }) : t("reports.showDetailsTypes", { defaultValue: "Afficher le détail ({{count}} types d’abonnés)", count: sectionRows.length })}
                          </span>
                        </div>
                      </td>
                    </tr>

                    {/* Detail Rows */}
                    {isExpanded && sectionRows.map((row: any) => (
                      <tr
                        key={row.name}
                        onClick={() => setSubscriberDrillDown({ targetName: row.name, section })}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSubscriberDrillDown({ targetName: row.name, section });
                          }
                        }}
                        tabIndex={0}
                        title={t("reports.showSubscribersOf", { defaultValue: "Afficher les abonnés de {{name}}", name: row.name })}
                        className={`${isEau ? 'hover:bg-blue-50/30' : 'hover:bg-teal-50/30'} cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500`}
                      >
                        <td colSpan={3} className="px-8 py-4">
                          <span className="text-[12px] font-medium text-[#344054] pl-8">{row.name}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-bold text-[13px] text-[#475467]">{row.sub_count || 0}</td>
                        <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500">{row.forfait_count || 0}</td>
                        <td className="px-6 py-4 text-right font-bold text-[13px] text-violet-600">{row.sc_count || 0}</td>
                        <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500">
                          {(row.sub_count > 0 ? (row.forfait_count / row.sub_count * 100) : 0).toFixed(2)}%
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-[13px] text-blue-600 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-blue-50/60 hover:text-blue-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes", { defaultValue: "Voir les communes concernées" })}>{fmt(row.ca_eau)}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-[13px] text-cyan-600 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-cyan-50/60 hover:text-cyan-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes")}>{fmt(row.ca_prestation)}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-black text-[13px] text-brand-600 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-brand-50/60 hover:text-brand-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes")}>{fmt(row.ca)}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-[13px] text-teal-600 bg-teal-50/5 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-teal-50/60 hover:text-teal-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes")}>{fmt(row.ca_recouvre || 0)}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-[13px] text-emerald-600 bg-emerald-50/5 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-emerald-50/60 hover:text-emerald-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes")}>{fmt(row.recouvre)}</span>
                        </td>
                        <td className="px-6 py-4 text-right font-black text-[13px] text-rose-600 bg-rose-50/10 whitespace-nowrap">
                          <span className="cursor-pointer hover:bg-rose-50/60 hover:text-rose-700 underline decoration-dotted underline-offset-2 transition-all rounded px-1 py-0.5" onClick={(event) => { event.stopPropagation(); setCommuneDrillDown({ targetName: row.name, section }); }} title={t("reports.viewRelatedCommunes")}>{fmt(row.creance)}</span>
                        </td>
                        <td className="px-8 py-4 text-right font-black text-[13px] text-[#475467] whitespace-nowrap">{row.taux.toFixed(2)}%</td>
                      </tr>
                    ))}
 
                    {/* Section Subtotal Row */}
                    <tr className={`${isEau ? 'bg-blue-50/40' : 'bg-teal-50/40'} border-y border-[#F2F4F7]/50`}>
                      <td colSpan={3} className="px-8 py-4">
                        <div className="flex items-center gap-2">
                          <div className={`w-1 h-4 rounded-full ${isEau ? 'bg-blue-400' : 'bg-teal-400'} opacity-50`}></div>
                          <span className="font-black text-[12px] text-[#101828] uppercase tracking-wider">Sous-total {section}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-[#475467] font-mono whitespace-nowrap">
                        {subTotalSubCount}
                      </td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-orange-500 font-mono whitespace-nowrap">
                        {subTotalForfaitCount}
                      </td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-violet-600 font-mono whitespace-nowrap">
                        {subTotalScCount}
                      </td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-orange-500 font-mono whitespace-nowrap">
                        {(subTotalSubCount > 0 ? (subTotalForfaitCount / subTotalSubCount * 100) : 0).toFixed(2)}%
                      </td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-blue-600 font-mono whitespace-nowrap">{fmt(subTotalCaEau)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-cyan-600 font-mono whitespace-nowrap">{fmt(subTotalCaPrest)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-brand-600 font-mono whitespace-nowrap">{fmt(subTotalCa)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-teal-600 font-mono bg-white/5 whitespace-nowrap">{fmt(subTotalCaRecouvre)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-emerald-600 font-mono bg-white/5 whitespace-nowrap">{fmt(subTotalRecouvre)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-rose-600 font-mono bg-white/5 whitespace-nowrap">{fmt(subTotalCreance)}</td>
                      <td className="px-8 py-4 text-right font-black text-[13px] text-[#475467] font-mono whitespace-nowrap">{subTotalTaux.toFixed(2)}%</td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
            {typeSectionFilter === 'ALL' && (
              <tfoot className="sticky bottom-0 z-10">
                <tr className="bg-slate-900 text-white font-black shadow-[0_-4px_10px_rgba(0,0,0,0.1)]">
                   <td colSpan={3} className="px-8 py-5 text-sm uppercase tracking-widest">{t("reports.grandTotal")}</td>
                   <td className="px-6 py-5 text-right text-slate-300 font-mono whitespace-nowrap">{data.total_sub_count || 0}</td>
                   <td className="px-6 py-5 text-right text-orange-400 font-mono whitespace-nowrap">{data.total_forfait_count || 0}</td>
                   <td className="px-6 py-5 text-right text-violet-400 font-mono whitespace-nowrap">{data.total_sc_count || 0}</td>
                   <td className="px-6 py-5 text-right text-orange-400 font-mono whitespace-nowrap">
                     {(data.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2)}%
                   </td>
                   <td className="px-6 py-5 text-right text-blue-400 font-mono whitespace-nowrap">{fmt(data.total_ca_eau)}</td>
                   <td className="px-6 py-5 text-right text-cyan-400 font-mono whitespace-nowrap">{fmt(data.total_ca_prestation)}</td>
                   <td className="px-6 py-5 text-right text-brand-400 font-mono whitespace-nowrap">{fmt(data.total_ca)}</td>
                   <td className="px-6 py-5 text-right text-teal-400 font-mono bg-white/5 whitespace-nowrap">{fmt(data.total_ca_recouvre || 0)}</td>
                   <td className="px-6 py-5 text-right text-emerald-400 font-mono bg-white/5 whitespace-nowrap">{fmt(data.total_recouvre)}</td>
                   <td className="px-6 py-5 text-right text-rose-400 bg-white/5 font-mono whitespace-nowrap">{fmt(data.total_creance)}</td>
                   <td className="px-8 py-5 text-right text-slate-300 font-mono whitespace-nowrap">{(data.total_ca > 0 ? (((data.total_ca_recouvre || 0) / data.total_ca) * 100) : 0).toFixed(2)}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
      ) : (
        <section className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden">
          <div className="p-4 sm:p-6 lg:p-8 border-b border-[#F2F4F7] flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
            <div>
              <h4 className="text-xl font-black tracking-tight text-[#101828]">{t("reports.financialBySubscriberType", { defaultValue: "Analyse financière par Type d'Abonné" })}</h4>
              <p className="text-sm text-[#667085] mt-1 font-medium">
                {t("reports.chartInstructions", { defaultValue: "Survolez une barre pour consulter le montant, ou cliquez dessus pour afficher le détail." })}
              </p>
            </div>
            <div className="text-right space-y-1">
              <p className="text-[10px] font-black uppercase tracking-widest text-[#98A2B3]">{t("reports.totalRevenue", { defaultValue: "Chiffre d'affaire" })}</p>
              <p className="text-lg font-black text-brand-600">{fmt(chartTotal)}</p>
              <p className="text-[10px] font-black uppercase tracking-widest text-[#98A2B3]">{t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })}</p>
              <p className="text-sm font-black text-teal-600">{fmt(chartRecoveredTotal)}</p>
            </div>
          </div>
          {chartData.length > 0 ? (
            <div className="p-6 sm:p-8 bg-gradient-to-br from-[#F8FAFC] via-white to-[#F0FDFA]">
              <ResponsiveContainer width="100%" height={Math.max(360, chartData.length * 42)} minWidth={0}>
                <BarChart
                  data={chartData}
                  margin={{ top: 8, right: 24, left: 8, bottom: 56 }}
                  barCategoryGap={12}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#D9E2EC" />
                  <XAxis
                    dataKey="name"
                    interval={0}
                    angle={-30}
                    textAnchor="end"
                    height={72}
                    tick={{ fontSize: 11 }}
                  />
                  <YAxis
                    type="number"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(value) => Number(value).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                  />
                  <Tooltip
                    cursor={{ fill: '#E0F2FE' }}
                    labelFormatter={(label) => `Type : ${label}`}
                    formatter={(value, name) => [
                      fmt(Number(value ?? 0)),
                      name === 'ca'
                        ? t("reports.totalRevenue", { defaultValue: "Chiffre d'affaire" })
                        : name === 'ca_recouvre'
                          ? t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })
                          : t("reports.debt", { defaultValue: "Créance" }),
                    ]}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: 12 }}
                    formatter={(value) =>
                      value === 'ca'
                        ? t("reports.totalRevenue", { defaultValue: "Chiffre d'affaire" })
                        : value === 'ca_recouvre'
                          ? t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })
                          : t("reports.debt", { defaultValue: "Créance" })
                    }
                  />
                  <Bar
                    dataKey="ca"
                    name="ca"
                    fill="#2563EB"
                    fillOpacity={0.82}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="ca_recouvre"
                    name="ca_recouvre"
                    fill="#0D9488"
                    fillOpacity={0.92}
                    radius={[6, 6, 0, 0]}
                    maxBarSize={44}
                  />
                  <Bar
                    dataKey="value"
                    name={t("reports.debt", { defaultValue: "Créance" })}
                    radius={[6, 6, 0, 0]}
                    cursor="pointer"
                    onClick={(entry: any) => {
                      const row = entry?.payload ?? entry;
                      if (row?.name && row?.section) {
                        setCommuneDrillDown({ targetName: row.name, section: row.section });
                      }
                    }}
                  >
                    {chartData.map((row: any, index: number) => (
                      <Cell key={`${row.section}-${row.name}`} fill={index % 2 === 0 ? '#245A83' : '#147D78'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="p-12 text-center text-sm font-medium text-[#667085]">
              {t("reports.noDebtForFilter", { defaultValue: "Aucune créance à afficher pour le filtre sélectionné." })}
            </p>
          )}
        </section>
      )}
    </div>
  );
}


export function CreanceCommuneView({ data, onGoToCalculation, selectedSecteur = '', sectors = [], startDate = '', endDate = '' }: any) {
  const { t, i18n } = useTranslation();
  const [isTableCollapsed, setIsTableCollapsed] = useState(false);
  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : null;

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ') + "\u00A0DA";

  const handlePrint = () => {
    if (!data || !data.by_commune || data.by_commune.length === 0) return;
    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      alert(t("reports.allowPopups"));
      return;
    }

    const fmtP = (n: number) =>
      new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        .format(n).replace(/[\u202F\u00A0]/g, '\u00a0') + '\u00A0DA';

    const formatDateStr = (d: string) => {
      if (!d) return '';
      const cleaned = d.trim();
      if (/^\d{8}$/.test(cleaned))
        return cleaned.substring(6, 8) + '-' + cleaned.substring(4, 6) + '-' + cleaned.substring(0, 4);
      const parts = cleaned.split(/[-/]/);
      if (parts.length === 3 && parts[0].length === 4)
        return parts[2] + '-' + parts[1] + '-' + parts[0];
      return d;
    };

    const titleStr = t("reports.debtsByCommune");
    const subTitleStr = secteurLabel ? `${t("reports.centerLabel")} ${secteurLabel}` : t("reports.entireUnit");
    const formattedStart = formatDateStr(startDate);
    const formattedEnd = formatDateStr(endDate);
    const dateStr = formattedStart && formattedEnd ? t("reports.periodRange", { start: formattedStart, end: formattedEnd }) : '';
    const printDate = new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", { hour: '2-digit', minute: '2-digit' });

    let tableRowsHtml = '';
    data.by_commune.forEach((c: any) => {
      const taux = c.taux ?? 0;
      tableRowsHtml += `
        <tr class="commune-row">
          <td style="padding:5px 8px;font-weight:700;color:#101828;">${c.name}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#475467;">${c.sub_count || 0}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#e67e22;">${c.forfait_count || 0}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#7c3aed;">${c.sc_count || 0}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#e67e22;">${(c.sub_count > 0 ? (c.forfait_count / c.sub_count * 100) : 0).toFixed(2)}%</td>
          <td style="padding:5px 8px;text-align:right;color:#245a83;">${fmtP(c.ca_eau)}</td>
          <td style="padding:5px 8px;text-align:right;color:#0891b2;">${fmtP(c.ca_prestation)}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#245A83;">${fmtP(c.ca)}</td>
          <td style="padding:5px 8px;text-align:right;color:#0d9488;">${fmtP(c.ca_recouvre || 0)}</td>
          <td style="padding:5px 8px;text-align:right;color:#059669;">${fmtP(c.recouvre)}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#e11d48;">${fmtP(c.creance)}</td>
          <td style="padding:5px 8px;text-align:right;font-weight:700;color:#475467;">${taux.toFixed(2)}%</td>
        </tr>
        <tr class="sub-row">
          <td style="padding:3px 8px 3px 22px;font-size:8px;color:#245a83;">\u21b3\u00a0${t("reports.water")}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#475467;">${c.sub_count || 0}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#245a83;">${fmtP(c.ca_eau)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#1e40af;">${fmtP(c.ca_eau)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#0d9488;">${fmtP(c.ca_recouvre_eau || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#059669;">${fmtP(c.recouvre_eau || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#e11d48;">${fmtP(c.creance_eau || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#1d4ed8;">${(c.taux_eau ?? 0).toFixed(2)}%</td>
        </tr>
        <tr class="sub-row">
          <td style="padding:3px 8px 3px 22px;font-size:8px;color:#0891b2;">\u21b3\u00a0${t("reports.services")}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#94a3b8;">-</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#0891b2;">${fmtP(c.ca_prestation)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#164e63;">${fmtP(c.ca_prestation)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#0d9488;">${fmtP(c.ca_recouvre_prestation || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#059669;">${fmtP(c.recouvre_prestation || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#e11d48;">${fmtP(c.creance_prestation || 0)}</td>
          <td style="padding:3px 8px;text-align:right;font-size:8px;color:#0e7490;">${(c.taux_prestation ?? 0).toFixed(2)}%</td>
        </tr>
      `;
    });

    const totalTaux = data.total_ca > 0 ? (((data.total_ca_recouvre || 0) / data.total_ca) * 100) : 0;
    tableRowsHtml += `
      <tr style="background:#f1f5f9;color:#101828;font-weight:700;font-size:9px;border-top:1px solid #94a3b8;border-bottom:1px solid #94a3b8;">
        <td style="padding:8px;text-transform:uppercase;letter-spacing:0.5px;border-bottom:none;color:#101828;">${t("reports.grandTotal")}</td>
        <td style="padding:8px;text-align:right;color:#475467;border-bottom:none;">${data.total_sub_count || 0}</td>
        <td style="padding:8px;text-align:right;color:#c2410c;border-bottom:none;">${data.total_forfait_count || 0}</td>
        <td style="padding:8px;text-align:right;color:#6d28d9;border-bottom:none;">${data.total_sc_count || 0}</td>
        <td style="padding:8px;text-align:right;color:#c2410c;border-bottom:none;">${(data.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2)}%</td>
        <td style="padding:8px;text-align:right;color:#1d4ed8;border-bottom:none;">${fmtP(data.total_ca_eau)}</td>
        <td style="padding:8px;text-align:right;color:#0e7490;border-bottom:none;">${fmtP(data.total_ca_prestation)}</td>
        <td style="padding:8px;text-align:right;color:#245a83;border-bottom:none;">${fmtP(data.total_ca)}</td>
        <td style="padding:8px;text-align:right;color:#0f766e;border-bottom:none;">${fmtP(data.total_ca_recouvre || 0)}</td>
        <td style="padding:8px;text-align:right;color:#065f46;border-bottom:none;">${fmtP(data.total_recouvre)}</td>
        <td style="padding:8px;text-align:right;color:#b91c1c;border-bottom:none;">${fmtP(data.total_creance)}</td>
        <td style="padding:8px;text-align:right;color:#475467;border-bottom:none;">${totalTaux.toFixed(2)}%</td>
      </tr>
    `;

    const htmlContent = `
      <!DOCTYPE html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <title>${titleStr}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            @page { size: landscape; margin: 8mm 10mm; }
            * { box-sizing: border-box; }
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              color: #101828; margin: 0; font-size: 8.5px; line-height: 1.35;
              -webkit-print-color-adjust: exact; print-color-adjust: exact;
            }
            .header {
              display: flex; justify-content: space-between; align-items: center;
              border-bottom: 2px solid #F2F4F7; padding-bottom: 8px; margin-bottom: 10px;
            }
            .logo-text { font-size: 13px; font-weight: 900; color: #245A83; letter-spacing: -0.5px; margin: 0; }
            .company-name { font-size: 8px; font-weight: 700; color: #667085; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 1px; }
            .title-section { text-align: right; }
            .title { font-size: 15px; font-weight: 900; color: #101828; margin: 0; }
            .subtitle { font-size: 8.5px; color: #667085; margin: 2px 0 0 0; font-weight: 500; }
            .meta-grid {
              display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px;
              margin-bottom: 10px; background: #F9FAFB; border: 1px solid #E4E7EC;
              border-radius: 6px; padding: 6px 10px;
            }
            .meta-item { display: flex; flex-direction: column; }
            .meta-label { font-size: 7px; text-transform: uppercase; color: #667085; font-weight: 700; letter-spacing: 0.5px; margin-bottom: 1px; }
            .meta-value { font-size: 8.5px; font-weight: 700; color: #101828; }
            table { width: 100%; border-collapse: collapse; text-align: left; }
            th {
              background: #F9FAFB; color: #475467; font-size: 7px; font-weight: 700;
              text-transform: uppercase; letter-spacing: 0.4px; padding: 5px 8px;
              border-bottom: 1px solid #E4E7EC; white-space: nowrap;
            }
            td { border-bottom: 1px solid #F2F4F7; padding: 4px 8px; font-size: 8.5px; }
            .commune-row td { border-top: 1px solid #E4E7EC; }
            .sub-row { background: #fafafa; }
            .sub-row td { border-bottom: none; }
            .footer-info {
              display: flex; justify-content: space-between; align-items: center;
              color: #667085; font-size: 7.5px; border-top: 1px solid #F2F4F7;
              padding-top: 8px; margin-top: 15px;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div>
              <div class="logo-text">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</div>
              <div class="company-name">${t("reports.algerianWaterCompany")}</div>
            </div>
            <div class="title-section">
              <div class="title">${titleStr}</div>
              <div class="subtitle">${t("reports.financialAnalysis")}</div>
            </div>
          </div>
          <div class="meta-grid">
            <div class="meta-item"><span class="meta-label">${t("reports.scope")}</span><span class="meta-value">${subTitleStr}</span></div>
            <div class="meta-item"><span class="meta-label">${t("reports.period")}</span><span class="meta-value">${dateStr || '\u2014'}</span></div>
            <div class="meta-item"><span class="meta-label">${t("reports.printDate")}</span><span class="meta-value">${printDate}</span></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>${t("reports.commune", { defaultValue: "Commune" })}</th>
                <th style="text-align:right;color:#475467;">${t("reports.subscriberCountLabel")}</th>
                <th style="text-align:right;color:#e67e22;">${t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                <th style="text-align:right;color:#7c3aed;">${t("reports.withoutMeter", { defaultValue: "Sans Compteur" })}</th>
                <th style="text-align:right;color:#e67e22;">${t("reports.flatRateRate", { defaultValue: "Taux Forfait" })}</th>
                <th style="text-align:right;color:#245a83;">${t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th style="text-align:right;color:#0891b2;">${t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                <th style="text-align:right;">${t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                <th style="text-align:right;color:#0d9488;">${t("reports.recoveredRevenueShort", { defaultValue: "CA Recouv." })}</th>
                <th style="text-align:right;color:#059669;">${t("reports.collection", { defaultValue: "Encaissement" })}</th>
                <th style="text-align:right;color:#e11d48;">${t("reports.debt")}</th>
                <th style="text-align:right;">${t("reports.recoveryRatePercent", { defaultValue: "Taux Recov. (%)" })}</th>
              </tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
          <div class="footer-info">
            <span>HydroPilot — ${t("reports.financialAnalysis")} / ${t("reports.debtsByCommune")}</span>
            <span>${printDate}</span>
          </div>
          <script>window.onload=function(){setTimeout(function(){window.print();},500);};<\/script>
        </body>
      </html>
    `;
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  if (!data || !data.by_commune) {
    return (
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-12 text-center max-w-2xl mx-auto my-12 animate-in fade-in duration-300">
        <div className="w-20 h-20 bg-brand-50 rounded-full flex items-center justify-center mx-auto mb-6 border border-brand-100 shadow-inner">
          <MapPin className="text-brand-600" size={36} />
        </div>
        <h3 className="text-2xl font-black text-[#101828] mb-3">{t("reports.noDataAvailable", { defaultValue: "Aucune donnée disponible" })}</h3>
        <p className="text-sm text-[#667085] leading-relaxed max-w-md mx-auto mb-8 font-medium">
          {t("reports.noFinancialCalculations", { defaultValue: "Les calculs financiers n'ont pas encore été lancés pour la période actuelle. Veuillez vous rendre sur la Synthèse Globale pour charger les données." })}
        </p>
        <button
          onClick={onGoToCalculation}
          className="inline-flex items-center justify-center px-6 py-3.5 bg-brand-600 text-white rounded-2xl text-sm font-black hover:bg-brand-700 active:scale-95 transition-all shadow-lg shadow-brand-600/25 border border-brand-500/10"
        >
          {t("reports.goToGlobalSummary", { defaultValue: "Aller à la Synthèse Globale" })}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      {/* Header and Controls */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div>
          <h3 className="text-lg sm:text-2xl font-black tracking-tight text-[#101828]">{t("reports.distributionByCommune", { defaultValue: "Répartition par Commune" })}</h3>
          <p className="text-sm text-[#667085] mt-1 font-medium">
            {secteurLabel
              ? t("reports.centerData", { defaultValue: "Données du centre {{name}} (même périmètre que la synthèse)", name: secteurLabel })
              : t("reports.communeRevenueDetails", { defaultValue: "Détails du Chiffre d'Affaire Eau et Prestation par commune — toute l'unité" })}
          </p>
        </div>
        
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setIsTableCollapsed(!isTableCollapsed)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all shadow-sm active:scale-95 cursor-pointer border ${
              isTableCollapsed 
                ? 'bg-brand-600 text-white border-brand-700 hover:bg-brand-700' 
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {isTableCollapsed ? t("reports.expandTable", { defaultValue: "Déplier le Tableau" }) : t("reports.collapseTable", { defaultValue: "Plier le Tableau" })}
          </button>

          <div className="w-[1px] h-6 bg-[#E4E7EC] mx-1 hidden sm:block"></div>
          <button
            onClick={handlePrint}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#245A83] hover:bg-[#1F4D70] active:scale-95 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-blue-600/10 border border-blue-500/10"
            title={t("reports.printCommuneDistribution", { defaultValue: "Imprimer la répartition par commune" })}
          >
            <Printer size={13} />
            <span>{t("reports.print", { defaultValue: "Imprimer" })}</span>
          </button>
        </div>
      </div>

      {/* Table Container */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden">
        <div className={`transition-all duration-300 ease-in-out ${isTableCollapsed ? 'max-h-0 opacity-0 overflow-hidden' : 'max-h-[5000px] opacity-100'}`}>
          <div className="table-scroll overflow-x-auto">
            <table className="w-full min-w-[80rem] text-left border-collapse">
              <thead>
                <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                  <th className="px-4 sm:px-8 py-4 sm:py-5 text-center">{t("reports.commune", { defaultValue: "Commune" })}</th>
                  <th className="px-6 py-5 text-right">{t("reports.subscriberCountLabel", { defaultValue: "Nombre d'abonnés" })}</th>
                  <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                  <th className="px-6 py-5 text-right text-violet-600">{t("reports.withoutMeter", { defaultValue: "Sans Compteur" })}</th>
                  <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRateRate", { defaultValue: "Taux Forfait" })}</th>
                  <th className="px-6 py-5 text-right">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                  <th className="px-6 py-5 text-right">{t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                  <th className="px-6 py-5 text-right">{t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                  <th className="px-6 py-5 text-right text-teal-600">{t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })}</th>
                  <th className="px-6 py-5 text-right text-emerald-600">{t("reports.collection", { defaultValue: "Encaissement" })}</th>
                  <th className="px-6 py-5 text-right text-rose-600">{t("reports.debt", { defaultValue: "Créance" })}</th>
                  <th className="px-8 py-5 text-right">{t("reports.recoveryRatePercent", { defaultValue: "Taux Recov. (%)" })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F7]">
                 {data.by_commune.map((c: any, i: number) => {
                  return (
                    <tr key={c.id || i} className="hover:bg-[#F9FAFB] transition-colors group">
                      <td className="px-8 py-4 font-black text-sm text-[#101828] text-center">
                        {c.name}
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-[13px] text-[#475467]">{c.sub_count || 0}</td>
                      <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500">{c.forfait_count || 0}</td>
                      <td className="px-6 py-4 text-right font-bold text-[13px] text-violet-600">{c.sc_count || 0}</td>
                      <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500">
                        {(c.sub_count > 0 ? (c.forfait_count / c.sub_count * 100) : 0).toFixed(2)}%
                      </td>
                      <td className="px-6 py-4 text-right font-medium text-[13px] text-blue-600">{fmt(c.ca_eau)}</td>
                      <td className="px-6 py-4 text-right font-medium text-[13px] text-cyan-600">{fmt(c.ca_prestation)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-brand-600">{fmt(c.ca)}</td>
                      <td className="px-6 py-4 text-right font-medium text-[13px] text-teal-600 bg-teal-50/10">{fmt(c.ca_recouvre || 0)}</td>
                      <td className="px-6 py-4 text-right font-medium text-[13px] text-emerald-600 bg-emerald-50/10">{fmt(c.recouvre)}</td>
                      <td className="px-6 py-4 text-right font-black text-[13px] text-rose-600 bg-rose-50/30">{fmt(c.creance)}</td>
                      <td className="px-8 py-4 text-right font-black text-[13px] text-[#475467]">{c.taux.toFixed(2)}%</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="sticky bottom-0 z-10">
                <tr className="bg-slate-900 text-white font-black shadow-[0_-4px_10px_rgba(0,0,0,0.1)]">
                  <td className="px-8 py-5 text-sm uppercase tracking-widest">{t("reports.grandTotal", { defaultValue: "TOTAL GÉNÉRAL" })}</td>
                  <td className="px-6 py-5 text-right text-slate-300 font-mono">{data.total_sub_count || 0}</td>
                  <td className="px-6 py-5 text-right text-orange-400 font-mono">{data.total_forfait_count || 0}</td>
                  <td className="px-6 py-5 text-right text-violet-400 font-mono">{data.total_sc_count || 0}</td>
                  <td className="px-6 py-5 text-right text-orange-400 font-mono">
                    {(data.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2)}%
                  </td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-blue-400 font-mono">{fmt(data.total_ca_eau)}</td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-cyan-400 font-mono">{fmt(data.total_ca_prestation)}</td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-brand-400 font-mono">{fmt(data.total_ca)}</td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-teal-400 font-mono bg-white/5">{fmt(data.total_ca_recouvre || 0)}</td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-emerald-400 font-mono bg-white/5">{fmt(data.total_recouvre)}</td>
                  <td className="whitespace-nowrap px-3 py-5 text-right text-[11px] text-rose-400 bg-white/5 font-mono">{fmt(data.total_creance)}</td>
                  <td className="px-8 py-5 text-right text-slate-300 font-mono">{(data.total_ca > 0 ? (((data.total_ca_recouvre || 0) / data.total_ca) * 100) : 0).toFixed(2)}%</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}




export function BilanActiviteView({
  data,
  startDate = '',
  endDate = '',
  selectedSecteur = '',
  sectors = [],
}: any) {
  const { t, i18n } = useTranslation();
  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : t("reports.entireUnit", { defaultValue: "Toute l'unité" });

  const fmt = (n: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ');

  const communeRows = Array.isArray(data?.by_commune) ? data.by_commune : [];
  const secteurFieldNames = ['secteur', 'centre', 'center', 'SECTEUR', 'CENTRE', 'center_code'];
  const hasSecteurInfo = communeRows.some((row: any) =>
    secteurFieldNames.some((field) => String(row[field] ?? '').trim() !== '')
  );
  const filteredCommunes = selectedSecteur && hasSecteurInfo
    ? communeRows.filter((row: any) => secteurFieldNames.some((field) => String(row[field] ?? '').trim() === selectedSecteur))
    : communeRows;
  const processTypeRows = (rows: any[]) => {
    const grouped: Record<string, any> = {};
    const result: any[] = [];
    const autresTravauxCodes = new Set(["2", "4", "6", "7", "X", "B", "G", "D", "C", "A"]);

    for (const row of rows) {
      const code = String(row.type_code || row.type || "").trim().toUpperCase();
      if (autresTravauxCodes.has(code)) {
        const groupKey = "AUTRES_TRAVAUX";
        if (!grouped[groupKey]) {
          grouped[groupKey] = {
            ...row,
            type_code: "2/4/6/7/X/B/G/D/C/A",
            name: "AUTRES TRAVAUX",
            ca_eau: 0,
            ca_prestation: 0,
            ca: 0,
            ca_recouvre: 0,
            recouvre: 0,
            creance: 0,
            creance_resilie: 0,
            sub_count: 0,
            forfait_count: 0,
            sc_count: 0,
            resigned_count: 0,
            children: []
          };
        }
        grouped[groupKey].ca_eau += Number(row.ca_eau || 0);
        grouped[groupKey].ca_prestation += Number(row.ca_prestation || 0);
        grouped[groupKey].ca += Number(row.ca || row.ca_total || ((row.ca_eau || 0) + (row.ca_prestation || 0)) || 0);
        grouped[groupKey].ca_recouvre += Number(row.ca_recouvre || 0);
        grouped[groupKey].recouvre += Number(row.recouvre || row.encaissement || row.encaisse || row.encaissement_total || 0);
        grouped[groupKey].creance += Number(row.creance || 0);
        grouped[groupKey].creance_resilie += Number(row.creance_resilie || 0);
        grouped[groupKey].sub_count += Number(row.sub_count || 0);
        grouped[groupKey].forfait_count += Number(row.forfait_count || 0);
        grouped[groupKey].sc_count += Number(row.sc_count || 0);
        grouped[groupKey].resigned_count += Number(row.resigned_count || 0);
        grouped[groupKey].children.push({ ...row });
      } else {
        result.push({ ...row });
      }
    }

    if (grouped["AUTRES_TRAVAUX"]) {
      const g = grouped["AUTRES_TRAVAUX"];
      const totCa = g.ca;
      g.taux = totCa > 0 ? (g.ca_recouvre / totCa) * 100 : 0;
      g.children.sort((x: any, y: any) => {
        const ordX = Number(x.ordre || 0);
        const ordY = Number(y.ordre || 0);
        if (ordX !== ordY) return ordX - ordY;
        const nameX = String(x.name || "");
        const nameY = String(y.name || "");
        return nameX.localeCompare(nameY);
      });
      result.push(g);
    }

    result.sort((x: any, y: any) => {
      const secX = x.section === 'EAU' ? 0 : 1;
      const secY = y.section === 'EAU' ? 0 : 1;
      if (secX !== secY) return secX - secY;
      const ordX = Number(x.ordre || 0);
      const ordY = Number(y.ordre || 0);
      if (ordX !== ordY) return ordX - ordY;
      const nameX = String(x.name || "");
      const nameY = String(y.name || "");
      return nameX.localeCompare(nameY);
    });

    return result;
  };

  const [expandedGroupedTypes, setExpandedGroupedTypes] = useState<string[]>([]);
  const toggleGroupedType = (key: string) => {
    setExpandedGroupedTypes((prev) =>
      prev.includes(key) ? prev.filter((id) => id !== key) : [...prev, key]
    );
  };



  // Use global totals from data object, same as Synthèse Globale
  const totals = {
    ca_eau: data?.total_ca_eau || 0,
    ca_prestation: data?.total_ca_prestation || 0,
    ca: data?.total_ca || 0,
    encaissement: data?.total_recouvre || 0,
    recouvre: data?.total_ca_recouvre || 0,
    creance: data?.total_creance || 0,
    creance_resilie: data?.total_creance_resilie || 0,
  };

  const handlePrint = () => {
    if (!filteredCommunes.length) return;

    const fmtP = (n: number) =>
      new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        .format(n).replace(/[\u202F\u00A0]/g, '\u00a0');

    // Utiliser escapeHtml centralisé (&, <, >, ", ', /) — importé depuis lib/escape
    // (pas de rédéfinition locale incomplète)

    const formatDateStr = (d: string) => {
      if (!d) return '';
      const cleaned = d.trim();
      if (/^\d{8}$/.test(cleaned))
        return cleaned.substring(6, 8) + '-' + cleaned.substring(4, 6) + '-' + cleaned.substring(0, 4);
      const parts = cleaned.split(/[-/]/);
      if (parts.length === 3 && parts[0].length === 4)
        return parts[2] + '-' + parts[1] + '-' + parts[0];
      return d;
    };

    const buildDataCells = (row: any, opts: { bg?: string; fontSize?: string } = {}) => {
      const totCa = Number(row.ca || row.ca_total || row.CA || ((row.ca_eau || 0) + (row.ca_prestation || 0)) || 0);
      const totCaRecouvre = Number(row.ca_recouvre || 0);
      const encaisse = Number(row.recouvre || row.encaissement || row.encaisse || row.encaissement_total || 0);
      const creance = Number(row.creance || row.CREANCE || 0);
      const taux = totCa > 0 ? (totCaRecouvre / totCa) * 100 : 0;
      const subCount = row.sub_count || 0;
      const forfaitPct = subCount > 0 ? ((row.forfait_count || 0) / subCount * 100).toFixed(2) : '0.00';
      const fs = opts.fontSize || '7px';
      const bg = opts.bg || '';
      const base = `padding:2px 4px;text-align:right;font-size:${fs};white-space:nowrap;${bg}`;
      return `
        <td style="${base}font-weight:700;color:#475467;">${subCount}</td>
        <td style="${base}font-weight:700;color:#e67e22;">${row.forfait_count || 0}</td>
        <td style="${base}font-weight:700;color:#7c3aed;">${row.sc_count || 0}</td>
        <td style="${base}font-weight:700;color:#e67e22;">${forfaitPct}%</td>
        <td style="${base}font-weight:700;color:#ef4444;">${row.resigned_count || 0}</td>
        <td style="${base}font-weight:700;color:#b91c1c;">${fmtP(Number(row.creance_resilie || 0))}</td>
        <td style="${base}color:#245a83;">${fmtP(Number(row.ca_eau || 0))}</td>
        <td style="${base}color:#0891b2;">${fmtP(Number(row.ca_prestation || 0))}</td>
        <td style="${base}font-weight:700;color:#245A83;">${fmtP(totCa)}</td>
        <td style="${base}color:#0d9488;">${fmtP(totCaRecouvre)}</td>
        <td style="${base}color:#059669;">${fmtP(encaisse)}</td>
        <td style="${base}font-weight:700;color:#e11d48;">${fmtP(creance)}</td>
        <td style="${base}font-weight:700;color:#475467;">${taux.toFixed(2)}%</td>
      `;
    };

    const buildTypeCell = (type: any, level: 1 | 2 = 1) => {
      const name = escapeHtml(type.name || type.label || type.type || t("reports.subscriberType"));
      const code = type.type_code
        ? `<span style="font-family:monospace;font-size:5.5px;font-weight:700;color:#475467;background:#f1f5f9;padding:1px 3px;border-radius:2px;margin-right:2px;border:1px solid #e2e8f0;">${escapeHtml(type.type_code)}</span>`
        : '';
      const prefix = level === 2 ? '\u21b3 \u21b3' : '\u21b3';
      const pl = level === 2 ? 12 : 4;
      return `<td style="padding:2px 4px;font-size:6.5px;color:#475467;white-space:nowrap;padding-left:${pl}px;">${prefix} ${code}${name}</td>`;
    };

    let tableRowsHtml = '';
    filteredCommunes.forEach((c: any, i: number) => {
      const communeId = c.id || String(i);
      const communeName = escapeHtml(c.name || c.commune || c.NOM || '\u2014');
      const rawTypeRows = Array.isArray(c.by_type) ? c.by_type : Array.isArray(c.types) ? c.types : [];
      const typeRows = processTypeRows(rawTypeRows);

      const rowSpan = typeRows.length === 0
        ? 1
        : 1 + typeRows.reduce((acc: number, type: any) => {
            const isGrouped = type.type_code === '2/4/6/7/X/B/G/D/C/A';
            const isExpanded = isGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);
            const childCount = isExpanded && Array.isArray(type.children) ? type.children.length : 0;
            return acc + 1 + childCount;
          }, 0);

      const communeTd = (rs: number) =>
        `<td rowspan="${rs}" style="padding:4px 5px;font-weight:700;color:#101828;text-align:center;vertical-align:middle;border-right:1px solid #E4E7EC;background:#fff;font-size:7.5px;white-space:nowrap;">${communeName}</td>`;

      if (typeRows.length === 0) {
        tableRowsHtml += `<tr class="commune-row">${communeTd(1)}<td style="padding:2px 4px;font-size:7px;font-weight:700;color:#0369a1;background:#e0f2fe;">${t("reports.total", { defaultValue: "Total" })}</td>${buildDataCells(c, { bg: 'background:#f0f9ff;', fontSize: '7px' })}</tr>`;
        return;
      }

      const isFirstGrouped = typeRows[0].type_code === '2/4/6/7/X/B/G/D/C/A';
      const isFirstExpanded = isFirstGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);

      tableRowsHtml += `<tr class="commune-row">${communeTd(rowSpan)}${buildTypeCell(typeRows[0])}${buildDataCells(typeRows[0])}</tr>`;
      if (isFirstExpanded && Array.isArray(typeRows[0].children)) {
        typeRows[0].children.forEach((child: any) => {
          tableRowsHtml += `<tr class="sub-row">${buildTypeCell(child, 2)}${buildDataCells(child, { fontSize: '6.5px' })}</tr>`;
        });
      }
      typeRows.slice(1).forEach((type: any) => {
        const isGrouped = type.type_code === '2/4/6/7/X/B/G/D/C/A';
        const isExpanded = isGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);

        tableRowsHtml += `<tr class="type-row">${buildTypeCell(type)}${buildDataCells(type)}</tr>`;
        if (isExpanded && Array.isArray(type.children)) {
          type.children.forEach((child: any) => {
            tableRowsHtml += `<tr class="sub-row">${buildTypeCell(child, 2)}${buildDataCells(child, { fontSize: '6.5px' })}</tr>`;
          });
        }
      });
      tableRowsHtml += `<tr class="total-row"><td style="padding:2px 4px;font-size:7px;font-weight:700;color:#0369a1;background:#e0f2fe;text-transform:uppercase;">${t("reports.total", { defaultValue: "Total" })}</td>${buildDataCells(c, { bg: 'background:#e0f2fe;', fontSize: '7px' })}</tr>`;
    });

    const totalTaux = totals.ca > 0 ? ((totals.recouvre / totals.ca) * 100) : 0;
    const totalForfaitPct = (data?.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2);
    tableRowsHtml += `
      <tr style="background:#f1f5f9;color:#101828;font-weight:700;font-size:7px;border-top:1px solid #94a3b8;border-bottom:1px solid #94a3b8;">
        <td colspan="2" style="padding:6px 5px;text-transform:uppercase;letter-spacing:0.4px;white-space:nowrap;color:#101828;">${t("reports.grandTotal")}</td>
        <td style="padding:6px 4px;text-align:right;color:#475467;">${data?.total_sub_count || 0}</td>
        <td style="padding:6px 4px;text-align:right;color:#c2410c;">${data?.total_forfait_count || 0}</td>
        <td style="padding:6px 4px;text-align:right;color:#6d28d9;">${data?.total_sc_count || 0}</td>
        <td style="padding:6px 4px;text-align:right;color:#c2410c;">${totalForfaitPct}%</td>
        <td style="padding:6px 4px;text-align:right;color:#b91c1c;">${data?.total_resigned_count || 0}</td>
        <td style="padding:6px 4px;text-align:right;color:#b91c1c;">${fmtP(totals.creance_resilie)}</td>
        <td style="padding:6px 4px;text-align:right;color:#1d4ed8;">${fmtP(totals.ca_eau)}</td>
        <td style="padding:6px 4px;text-align:right;color:#0e7490;">${fmtP(totals.ca_prestation)}</td>
        <td style="padding:6px 4px;text-align:right;color:#245a83;">${fmtP(totals.ca)}</td>
        <td style="padding:6px 4px;text-align:right;color:#0f766e;">${fmtP(totals.recouvre)}</td>
        <td style="padding:6px 4px;text-align:right;color:#065f46;">${fmtP(totals.encaissement)}</td>
        <td style="padding:6px 4px;text-align:right;color:#9f1239;">${fmtP(totals.creance)}</td>
        <td style="padding:6px 4px;text-align:right;color:#475467;">${totalTaux.toFixed(2)}%</td>
      </tr>
    `;

    const titleStr = t("reports.activityReportAssociatedCommunes");
    const subTitleStr = selectedSecteur ? `${t("reports.centerLabel")} ${secteurLabel}` : t("reports.entireUnit");
    const formattedStart = formatDateStr(startDate);
    const formattedEnd = formatDateStr(endDate);
    const dateStr = formattedStart && formattedEnd ? t("reports.periodRange", { start: formattedStart, end: formattedEnd }) : '';
    const printDate = new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", { hour: '2-digit', minute: '2-digit' });
    const htmlContent = `
      <!DOCTYPE html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <title>${titleStr}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            @page { size: A4 landscape; margin: 8mm 10mm; }
            * { box-sizing: border-box; }
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
              color: #101828; margin: 0; font-size: 7px; line-height: 1.3;
              -webkit-print-color-adjust: exact; print-color-adjust: exact;
            }
            .header {
              display: flex; justify-content: space-between; align-items: center;
              border-bottom: 2px solid #F2F4F7; padding-bottom: 6px; margin-bottom: 8px;
            }
            .logo-section { display: flex; align-items: center; gap: 8px; }
            .logo-text { font-size: 12px; font-weight: 900; color: #245A83; letter-spacing: -0.5px; margin: 0; }
            .company-name { font-size: 7px; font-weight: 700; color: #667085; text-transform: uppercase; letter-spacing: 0.5px; margin-top: 1px; }
            .title-section { text-align: right; }
            .title { font-size: 13px; font-weight: 900; color: #101828; margin: 0; }
            .subtitle { font-size: 7.5px; color: #667085; margin: 2px 0 0 0; font-weight: 500; }
            .meta-grid {
              display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
              margin-bottom: 8px; background: #F9FAFB; border: 1px solid #E4E7EC;
              border-radius: 6px; padding: 5px 8px;
            }
            .meta-item { display: flex; flex-direction: column; }
            .meta-label { font-size: 6px; text-transform: uppercase; color: #667085; font-weight: 700; letter-spacing: 0.4px; margin-bottom: 1px; }
            .meta-value { font-size: 7.5px; font-weight: 700; color: #101828; }
            table { width: 100%; border-collapse: collapse; text-align: left; table-layout: auto; }
            th {
              background: #F9FAFB; color: #475467; font-size: 5.5px; font-weight: 700;
              text-transform: uppercase; letter-spacing: 0.3px; padding: 4px 4px;
              border-bottom: 1px solid #E4E7EC; white-space: nowrap;
            }
            td { border-bottom: 1px solid #F2F4F7; }
            .commune-row td { border-top: 1px solid #E4E7EC; }
            .sub-row { background: #fafafa; }
            .sub-row td { border-bottom: none; }
            .total-row td { background: #e0f2fe; border-top: 1px solid #7dd3fc; }
            .footer-info {
              display: flex; justify-content: space-between; align-items: center;
              color: #667085; font-size: 6.5px; border-top: 1px solid #F2F4F7;
              padding-top: 6px; margin-top: 10px;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="ADE Logo" style="height: 25px; width: auto;" />
              <div style="display: flex; flex-direction: column;">
                <div class="logo-text">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</div>
                <div class="company-name">${t("reports.algerianWaterCompany")}</div>
              </div>
            </div>
            <div class="title-section">
              <div class="title">${titleStr}</div>
              <div class="subtitle">${t("reports.financialAnalysis")}</div>
            </div>
          </div>
          <div class="meta-grid">
            <div class="meta-item"><span class="meta-label">${t("reports.scope")}</span><span class="meta-value">${escapeHtml(subTitleStr)}</span></div>
            <div class="meta-item"><span class="meta-label">${t("reports.period")}</span><span class="meta-value">${dateStr || '\u2014'}</span></div>
            <div class="meta-item"><span class="meta-label">${t("reports.printDate")}</span><span class="meta-value">${printDate}</span></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>${t("reports.commune", { defaultValue: "Commune" })}</th>
                <th>${t("reports.subscriberType")}</th>
                <th style="text-align:right;">${t("reports.subscriberCountLabel")}</th>
                <th style="text-align:right;color:#e67e22;">${t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                <th style="text-align:right;color:#7c3aed;">${t("reports.withoutMeter")}</th>
                <th style="text-align:right;color:#e67e22;">${t("reports.flatRateRate")}</th>
                <th style="text-align:right;color:#ef4444;">${t("reports.resigned")}</th>
                <th style="text-align:right;color:#b91c1c;">${t("reports.resignedDebtShort")}</th>
                <th style="text-align:right;color:#245a83;">${t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                <th style="text-align:right;color:#0891b2;">${t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                <th style="text-align:right;">${t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                <th style="text-align:right;color:#0d9488;">${t("reports.recoveredRevenueShort", { defaultValue: "CA Recouv." })}</th>
                <th style="text-align:right;color:#059669;">${t("reports.collection", { defaultValue: "Encaissement" })}</th>
                <th style="text-align:right;color:#e11d48;">${t("reports.debt")}</th>
                <th style="text-align:right;">${t("reports.recoveryRate", { defaultValue: "Taux Recov." })}</th>
              </tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
          <div class="footer-info">
            <span>HydroPilot — ${t("reports.activityReportAssociatedCommunes")} — ${t("reports.communeCount", { count: filteredCommunes.length })}</span>
            <span>${printDate}</span>
          </div>
        </body>
      </html>
    `;
    const printFrame = document.createElement('iframe');
    printFrame.setAttribute('aria-hidden', 'true');
    printFrame.style.position = 'fixed';
    printFrame.style.right = '0';
    printFrame.style.bottom = '0';
    printFrame.style.width = '1px';
    printFrame.style.height = '1px';
    printFrame.style.border = '0';
    printFrame.style.opacity = '0';
    printFrame.onload = () => {
      const frameWindow = printFrame.contentWindow;
      if (!frameWindow) {
        printFrame.remove();
        void showAlert(t("reports.printPreviewError", { defaultValue: "Impossible d'ouvrir l'aperçu d'impression." }), { icon: 'error' });
        return;
      }

      frameWindow.addEventListener('afterprint', () => printFrame.remove(), { once: true });
      frameWindow.focus();
      frameWindow.print();
    };
    printFrame.srcdoc = htmlContent;
    document.body.appendChild(printFrame);
  };

  const formatPDFInt = (n: number) => {
    return new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { maximumFractionDigits: 0 })
      .format(n)
      .replace(/[\u202F\u00A0\s]/g, ' ');
  };

  const formatPDFDec = (n: number) => {
    return new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0\s]/g, ' ');
  };

  const buildPdfDataCells = (row: any, isTotal: boolean = false, isChild: boolean = false) => {
    const totCa = Number(row.ca || row.ca_total || row.CA || ((row.ca_eau || 0) + (row.ca_prestation || 0)) || 0);
    const totCaRecouvre = Number(row.ca_recouvre || 0);
    const encaisse = Number(row.recouvre || row.encaissement || row.encaisse || row.encaissement_total || 0);
    const creance = Number(row.creance || row.CREANCE || 0);
    const taux = totCa > 0 ? (totCaRecouvre / totCa) * 100 : 0;
    const subCount = row.sub_count || 0;
    const forfaitPct = subCount > 0 ? ((row.forfait_count || 0) / subCount * 100).toFixed(2) : '0.00';

    const bgStyles = isTotal 
      ? { fillColor: [224, 242, 254] as [number, number, number] } // light blue #e0f2fe
      : isChild 
        ? { fillColor: [250, 250, 250] as [number, number, number] } // very light gray
        : {};

    return [
      { content: formatPDFInt(subCount), styles: { halign: 'right', fontStyle: 'bold', textColor: [71, 84, 103], ...bgStyles } },
      { content: formatPDFInt(row.forfait_count || 0), styles: { halign: 'right', fontStyle: 'bold', textColor: [194, 65, 12], ...bgStyles } },
      { content: formatPDFInt(row.sc_count || 0), styles: { halign: 'right', fontStyle: 'bold', textColor: [109, 40, 217], ...bgStyles } },
      { content: `${forfaitPct}%`, styles: { halign: 'right', fontStyle: 'bold', textColor: [194, 65, 12], ...bgStyles } },
      { content: formatPDFInt(row.resigned_count || 0), styles: { halign: 'right', fontStyle: 'bold', textColor: [185, 28, 28], ...bgStyles } },
      { content: formatPDFDec(Number(row.creance_resilie || 0)), styles: { halign: 'right', fontStyle: 'bold', textColor: [185, 28, 28], ...bgStyles } },
      { content: formatPDFDec(Number(row.ca_eau || 0)), styles: { halign: 'right', textColor: [29, 78, 216], ...bgStyles } },
      { content: formatPDFDec(Number(row.ca_prestation || 0)), styles: { halign: 'right', textColor: [14, 116, 144], ...bgStyles } },
      { content: formatPDFDec(totCa), styles: { halign: 'right', fontStyle: 'bold', textColor: [13, 131, 222], ...bgStyles } },
      { content: formatPDFDec(totCaRecouvre), styles: { halign: 'right', textColor: [15, 118, 110], ...bgStyles } },
      { content: formatPDFDec(encaisse), styles: { halign: 'right', textColor: [6, 95, 70], ...bgStyles } },
      { content: formatPDFDec(creance), styles: { halign: 'right', fontStyle: 'bold', textColor: [159, 18, 57], ...bgStyles } },
      { content: `${taux.toFixed(2)}%`, styles: { halign: 'right', fontStyle: 'bold', textColor: [71, 84, 103], ...bgStyles } }
    ];
  };

  const exportToPDF = async () => {
    try {
      const jsPDF = (await import('jspdf')).default;
      const { default: autoTable } = await import('jspdf-autotable');
      const doc = new jsPDF("l", "pt", "a4");
      const pageWidth = doc.internal.pageSize.width;
      
      // Title
      doc.setFontSize(12);
      doc.setTextColor(16, 24, 40);
      doc.text(t("reports.activityReportAssociatedCommunes", { defaultValue: "Bilan d'activité — Communes associées" }), pageWidth / 2, 25, { align: "center" });
      
      doc.setFontSize(8.5);
      doc.setTextColor(102, 112, 133);
      const subTitleStr = selectedSecteur
        ? "Centre : " + (sectors.find((s: any) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
        : t("reports.entireUnit", { defaultValue: "Toute l'unité" });
      
      const formatPeriodLabelText = (start: string, end: string) => {
        if (!start || !end) return '';
        return t("reports.periodRange", { defaultValue: "Période du {{start}} au {{end}}", start, end });
      };
      const periodStr = formatPeriodLabelText(startDate, endDate);
      const headerSub = periodStr ? `${subTitleStr} | ${periodStr}` : subTitleStr;
      doc.text(headerSub, pageWidth / 2, 40, { align: "center" });

      const bodyData: any[] = [];

      filteredCommunes.forEach((c: any, cIdx: number) => {
        const communeId = c.id || String(cIdx);
        const communeName = c.name || c.commune || c.NOM || '—';
        const rawTypeRows = Array.isArray(c.by_type) ? c.by_type : Array.isArray(c.types) ? c.types : [];
        const typeRows = processTypeRows(rawTypeRows);

        if (typeRows.length === 0) {
          bodyData.push([
            { content: communeName, styles: { fontStyle: 'bold', halign: 'center', valign: 'middle' } },
            { content: "Total", styles: { fontStyle: 'bold', fillColor: [240, 249, 255] } },
            ...buildPdfDataCells(c, true)
          ]);
          return;
        }

        let totalRows = 0;
        typeRows.forEach((type: any) => {
          const isGrouped = type.type_code === '2/4/6/7/X/B/G/D/C/A';
          const isExpanded = isGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);
          const childCount = isExpanded && Array.isArray(type.children) ? type.children.length : 0;
          totalRows += 1 + childCount;
        });
        totalRows += 1; // for total row

        const firstType = typeRows[0];
        const isFirstGrouped = firstType.type_code === '2/4/6/7/X/B/G/D/C/A';
        const isFirstExpanded = isFirstGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);

        const firstRowCells = [
          { content: communeName, rowSpan: totalRows, styles: { fontStyle: 'bold', halign: 'center', valign: 'middle' } },
          { content: (firstType.type_code ? `[${firstType.type_code}] ` : '') + (firstType.name || t("reports.subscriberType", { defaultValue: "Type d'Abonné" })), styles: { fontStyle: isFirstGrouped ? 'bold' : 'normal' } },
          ...buildPdfDataCells(firstType)
        ];
        bodyData.push(firstRowCells);

        if (isFirstExpanded && Array.isArray(firstType.children)) {
          firstType.children.forEach((child: any) => {
            bodyData.push([
              { content: `   ↳ [${child.type_code}] ${child.name || t("reports.subscriberType", { defaultValue: "Type d'Abonné" })}`, styles: { textColor: [102, 112, 133], fontSize: 7.5 } },
              ...buildPdfDataCells(child, false, true)
            ]);
          });
        }

        typeRows.slice(1).forEach((type: any) => {
          const isGrouped = type.type_code === '2/4/6/7/X/B/G/D/C/A';
          const isExpanded = isGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);

          bodyData.push([
            { content: (type.type_code ? `[${type.type_code}] ` : '') + (type.name || t("reports.subscriberType", { defaultValue: "Type d'Abonné" })), styles: { fontStyle: isGrouped ? 'bold' : 'normal' } },
            ...buildPdfDataCells(type)
          ]);

          if (isExpanded && Array.isArray(type.children)) {
            type.children.forEach((child: any) => {
              bodyData.push([
                { content: `   ↳ [${child.type_code}] ${child.name || t("reports.subscriberType", { defaultValue: "Type d'Abonné" })}`, styles: { textColor: [102, 112, 133], fontSize: 7.5 } },
                ...buildPdfDataCells(child, false, true)
              ]);
            });
          }
        });

        bodyData.push([
          { content: "TOTAL", styles: { fontStyle: 'bold', fillColor: [224, 242, 254] } },
          ...buildPdfDataCells(c, true)
        ]);
      });

      const totalTaux = totals.ca > 0 ? ((totals.recouvre / totals.ca) * 100) : 0;
      const totalForfaitPct = (data?.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2);
      const totalFill: [number, number, number] = [241, 245, 249];
      
      bodyData.push([
        { content: t("reports.grandTotal", { defaultValue: "TOTAL GÉNÉRAL" }), colSpan: 2, styles: { fontStyle: 'bold', fillColor: totalFill } },
        { content: formatPDFInt(data?.total_sub_count || 0), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [71, 84, 103] } },
        { content: formatPDFInt(data?.total_forfait_count || 0), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [194, 65, 12] } },
        { content: formatPDFInt(data?.total_sc_count || 0), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [109, 40, 217] } },
        { content: `${totalForfaitPct}%`, styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [194, 65, 12] } },
        { content: formatPDFInt(data?.total_resigned_count || 0), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [185, 28, 28] } },
        { content: formatPDFDec(totals.creance_resilie), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [185, 28, 28] } },
        { content: formatPDFDec(totals.ca_eau), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [29, 78, 216] } },
        { content: formatPDFDec(totals.ca_prestation), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [14, 116, 144] } },
        { content: formatPDFDec(totals.ca), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [13, 131, 222] } },
        { content: formatPDFDec(totals.recouvre), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [15, 118, 110] } },
        { content: formatPDFDec(totals.encaissement), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [6, 95, 70] } },
        { content: formatPDFDec(totals.creance), styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [159, 18, 57] } },
        { content: `${totalTaux.toFixed(2)}%`, styles: { fontStyle: 'bold', halign: 'right', fillColor: totalFill, textColor: [71, 84, 103] } }
      ]);

      autoTable(doc, {
        startY: 55,
        margin: { top: 40, bottom: 25, left: 15, right: 15 },
        head: [[
          { content: t("reports.commune", { defaultValue: "Commune" }), styles: { halign: 'center' } },
          t("reports.subscriberType", { defaultValue: "Type d'abonné" }),
          { content: t("reports.subscriberCountShort", { defaultValue: 'Nb. abonnés' }), styles: { halign: 'right' } },
          { content: t("reports.flatRate", { defaultValue: "Forfait" }), styles: { halign: 'right', textColor: [194, 65, 12] } },
          { content: 'Sans Cpt.', styles: { halign: 'right', textColor: [109, 40, 217] } },
          { content: 'Taux Forf.', styles: { halign: 'right', textColor: [194, 65, 12] } },
          { content: t("reports.resigned", { defaultValue: 'Résiliés' }), styles: { halign: 'right', textColor: [185, 28, 28] } },
          { content: t("reports.resignedDebtShort", { defaultValue: 'Cré. Rés.' }), styles: { halign: 'right', textColor: [185, 28, 28] } },
          { content: t("reports.waterRevenue", { defaultValue: "CA Eau" }), styles: { halign: 'right', textColor: [29, 78, 216] } },
          { content: t("reports.serviceRevenueShort", { defaultValue: "CA Prest." }), styles: { halign: 'right', textColor: [14, 116, 144] } },
          { content: t("reports.totalRevenue", { defaultValue: "Total CA" }), styles: { halign: 'right', textColor: [13, 131, 222] } },
          { content: t("reports.recoveredRevenueShort", { defaultValue: "CA Recouv." }), styles: { halign: 'right', textColor: [15, 118, 110] } },
          { content: t("reports.collection", { defaultValue: "Encaissement" }), styles: { halign: 'right', textColor: [6, 95, 70] } },
          { content: t("reports.debt", { defaultValue: 'Créance' }), styles: { halign: 'right', textColor: [159, 18, 57] } },
          { content: t("reports.recoveryRate", { defaultValue: "Taux Recov." }), styles: { halign: 'right' } }
        ]],
        body: bodyData,
        theme: 'grid',
        headStyles: { fillColor: [249, 250, 251], textColor: [71, 84, 103], fontStyle: 'bold', fontSize: 6.5, cellPadding: 3, lineWidth: 0.5, lineColor: [228, 231, 236] },
        styles: { fontSize: 6.8, cellPadding: 2.2, lineColor: [242, 244, 247], lineWidth: 0.5 },
        columnStyles: {
          0: { cellWidth: 70 },
          1: { cellWidth: 90 },
          2: { cellWidth: 40 },
          3: { cellWidth: 35 },
          4: { cellWidth: 35 },
          5: { cellWidth: 35 },
          6: { cellWidth: 35 },
          7: { cellWidth: 50 },
          8: { cellWidth: 50 },
          9: { cellWidth: 50 },
          10: { cellWidth: 55 },
          11: { cellWidth: 50 },
          12: { cellWidth: 50 },
          13: { cellWidth: 55 },
          14: { cellWidth: 40 }
        },
        didDrawPage: (dataDraw) => {
          doc.setFontSize(6.5);
          doc.setTextColor(102, 112, 133);
          const pageCount = doc.getNumberOfPages();
          doc.text(`Page ${dataDraw.pageNumber} sur ${pageCount}`, pageWidth - 40, doc.internal.pageSize.height - 15, { align: 'right' });
          doc.text(`HydroPilot — ${t("reports.activityReport", { defaultValue: "Bilan d'activité" })} — ${t("reports.generatedOn", { defaultValue: "Généré le" })} ${new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", { hour: '2-digit', minute: '2-digit' })}`, 25, doc.internal.pageSize.height - 15);
        }
      });

      doc.save(`bilan_activite_${selectedSecteur || 'tout'}_${new Date().toISOString().slice(0,10)}.pdf`);
    } catch (err) {
      console.error(err);
      alert(t("reports.pdfExportError", { defaultValue: "Une erreur est survenue lors de l'exportation PDF." }));
    }
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-300">
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-12 text-center">
        <h3 className="text-3xl font-black tracking-tight text-[#101828]">{t("reports.activityReport", { defaultValue: "Bilan d'activité" })}</h3>
        <p className="text-sm text-[#667085] mt-4 max-w-2xl mx-auto">
          {selectedSecteur ? `${t("reports.centerLabel", { defaultValue: "Centre :" })} ${secteurLabel}` : t("reports.activityOverview", { defaultValue: "Vue d’ensemble de l’activité financière." })}
        </p>
        {formatPeriodLabel(startDate, endDate) && (
          <p className="text-sm text-[#334155] mt-3 font-medium">{formatPeriodLabel(startDate, endDate)}</p>
        )}
      </div>

      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div>
            <h4 className="text-xl font-black text-[#101828]">{t("reports.associatedCommunes", { defaultValue: "Communes associées" })}</h4>
            <p className="text-sm text-[#667085] mt-2">
              {selectedSecteur
                ? t("reports.selectedCenterCommunes", { defaultValue: "Liste des communes du centre sélectionné." })
                : 'Liste des communes couvertes par l’analyse.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="text-right text-xs uppercase tracking-[0.24em] text-[#94A3B8] font-black">
              {filteredCommunes.length} commune{filteredCommunes.length > 1 ? 's' : ''}
            </div>
            {filteredCommunes.length > 0 && (
              <>
                <div className="w-[1px] h-6 bg-[#E4E7EC] hidden sm:block" />
                <button
                  type="button"
                  onClick={handlePrint}
                  className="flex items-center gap-2 px-4 py-2.5 bg-[#245A83] hover:bg-[#1F4D70] active:scale-95 text-white rounded-xl text-xs font-black transition-all shadow-md shadow-blue-600/10 border border-blue-500/10"
                  title={t("reports.printTableA4")}
                >
                  <Printer size={13} />
                  <span>{t("reports.print", { defaultValue: "Imprimer" })}</span>
                </button>
                <button
                  type="button"
                  onClick={exportToPDF}
                  className="flex items-center gap-2 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 active:scale-95 text-rose-600 border border-rose-100 rounded-xl text-xs font-black transition-all shadow-sm"
                  title={t("reports.exportPdf")}
                >
                  <FileText size={13} />
                  <span>{t("reports.exportPdf", { defaultValue: "Exporter PDF" })}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {filteredCommunes.length === 0 ? (
          <div className="rounded-[1.5rem] border border-dashed border-[#E4E7EC] bg-[#F8FAFC] p-8 text-center text-sm text-[#667085]">
            {selectedSecteur
              ? t("reports.noCommunesForCenter", { defaultValue: "Aucune commune associée à ce centre dans les données disponibles." })
              : t("reports.noCommunesForActivity", { defaultValue: "Aucune commune disponible pour le bilan d’activité." })}
          </div>
        ) : (
          <>
            <div className="table-scroll overflow-x-auto">
              <table className="w-max min-w-full text-left border-collapse text-xs sm:text-[11px] [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap [&_td>div]:flex-nowrap [&_td]:tabular-nums [&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-2">
                <thead>
                  <tr className="bg-[#F9FAFB] text-[#475467] text-[11px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                    <th className="px-3 py-2 text-center">{t("reports.commune", { defaultValue: "Commune" })}</th>
                    <th className="px-6 py-5">{t("reports.subscriberType", { defaultValue: "Type d'abonné" })}</th>
                    <th className="px-6 py-5 text-right">{t("reports.subscriberCountLabel", { defaultValue: "Nombre d'abonnés" })}</th>
                    <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRate", { defaultValue: "Forfait" })}</th>
                    <th className="px-6 py-5 text-right text-violet-600">{t("reports.withoutMeter", { defaultValue: "Sans Compteur" })}</th>
                    <th className="px-6 py-5 text-right text-orange-500">{t("reports.flatRateRate", { defaultValue: "Taux Forfait" })}</th>
                    <th className="px-6 py-5 text-right text-red-500">{t("reports.resignedCount", { defaultValue: "Nb. Résiliés" })}</th>
                    <th className="px-6 py-5 text-right text-red-700">{t("reports.resignedDebt", { defaultValue: "Créance Résilié" })}</th>
                    <th className="px-6 py-5 text-right">{t("reports.waterRevenue", { defaultValue: "CA Eau" })}</th>
                    <th className="px-6 py-5 text-right">{t("reports.serviceRevenueShort", { defaultValue: "CA Prest." })}</th>
                    <th className="px-6 py-5 text-right">{t("reports.totalRevenue", { defaultValue: "Total CA" })}</th>
                    <th className="px-6 py-5 text-right text-teal-600">{t("reports.recoveredRevenue", { defaultValue: "CA Recouvré" })}</th>
                    <th className="px-6 py-5 text-right text-emerald-600">{t("reports.collection", { defaultValue: "Encaissement" })}</th>
                    <th className="px-6 py-5 text-right text-rose-600">{t("reports.debt", { defaultValue: "Créance" })}</th>
                    <th className="px-8 py-5 text-right">{t("reports.recoveryRatePercent", { defaultValue: "Taux Recov. (%)" })}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7]">
                  {filteredCommunes.map((c: any, i: number) => {
                    const communeId = c.id || String(i);
                    const rawTypeRows = Array.isArray(c.by_type) ? c.by_type : Array.isArray(c.types) ? c.types : [];
                    const typeRows = processTypeRows(rawTypeRows);
                    const totCa = Number(c.ca || c.CA || c.ca_total || ((c.ca_eau || 0) + (c.ca_prestation || 0)) || 0);
                    const totCaRecouvre = Number(c.ca_recouvre || 0);
                    const taux = totCa > 0 ? (totCaRecouvre / totCa) * 100 : 0;

                    const totalRowsInGroup = 1 + typeRows.reduce((acc: number, type: any) => {
                      const isGrouped = type.type_code === "2/4/6/7/X/B/G/D/C/A";
                      const isExpanded = isGrouped && expandedGroupedTypes.includes(`${communeId}-AUTRES_TRAVAUX`);
                      const childCount = isExpanded && Array.isArray(type.children) ? type.children.length : 0;
                      return acc + 1 + childCount;
                    }, 0);

                    return (
                      <Fragment key={communeId}>
                        {/* Commune name row – spans all sub-rows + the Total row at the bottom */}
                        <tr className="hover:bg-[#F9FAFB] transition-colors">
                          <td
                            rowSpan={totalRowsInGroup}
                            className="px-8 py-4 font-black text-sm text-[#101828] text-center align-middle bg-white border-r border-[#F2F4F7]"
                          >
                            {c.name || c.commune || c.NOM || '—'}
                          </td>
                          {/* First type row cells inline (first type, if any) */}
                          {typeRows.length === 0 ? (
                            /* No types: show Total directly on the commune row */
                            <>
                              <td className="px-6 py-4 text-xs font-semibold text-sky-700 bg-sky-50">{t("reports.total", { defaultValue: "Total" })}</td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-[#475467] bg-sky-50">{c.sub_count || 0}</td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500 bg-sky-50">{c.forfait_count || 0}</td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-violet-600 bg-sky-50">{c.sc_count || 0}</td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-orange-500 bg-sky-50">
                                {(c.sub_count > 0 ? (c.forfait_count / c.sub_count * 100) : 0).toFixed(2)}%
                              </td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-red-500 bg-sky-50">{c.resigned_count || 0}</td>
                              <td className="px-6 py-4 text-right font-bold text-[13px] text-red-700 bg-sky-50">{fmt(Number(c.creance_resilie || 0))}</td>
                              <td className="px-6 py-4 text-right font-medium text-[13px] text-blue-600 bg-sky-50">{fmt(Number(c.ca_eau || 0))}</td>
                              <td className="px-6 py-4 text-right font-medium text-[13px] text-cyan-600 bg-sky-50">{fmt(Number(c.ca_prestation || 0))}</td>
                              <td className="px-6 py-4 text-right font-black text-[13px] text-brand-600 bg-sky-50">{fmt(totCa)}</td>
                              <td className="px-6 py-4 text-right font-medium text-[13px] text-teal-600 bg-sky-50">{fmt(totCaRecouvre)}</td>
                              <td className="px-6 py-4 text-right font-medium text-[13px] text-emerald-600 bg-sky-50">{fmt(Number(c.recouvre || c.encaissement || c.encaisse || c.encaissement_total || 0))}</td>
                              <td className="px-6 py-4 text-right font-black text-[13px] text-rose-600 bg-sky-50">{fmt(Number(c.creance || c.CREANCE || 0))}</td>
                              <td className="px-8 py-4 text-right font-black text-[13px] text-[#475467] bg-sky-50">{taux.toFixed(2)}%</td>
                            </>
                          ) : (() => {
                            /* Render first type row inline (shares the commune row) */
                            const type = typeRows[0];
                            const typeCaEau = Number(type.ca_eau || 0);
                            const typeCaPrest = Number(type.ca_prestation || 0);
                            const typeCaTotal = Number(type.ca || type.ca_total || ((type.ca_eau || 0) + (type.ca_prestation || 0)) || 0);
                            const typeCaRecouvre = Number(type.ca_recouvre || 0);
                            const typeEncaisse = Number(type.recouvre || type.encaissement || type.encaisse || type.encaissement_total || 0);
                            const typeCreance = Number(type.creance || 0);
                            const typeTaux = typeCaTotal > 0 ? (typeCaRecouvre / typeCaTotal) * 100 : 0;
                            const isGroupedRow = type.type_code === "2/4/6/7/X/B/G/D/C/A";
                            const groupKey = `${communeId}-AUTRES_TRAVAUX`;
                            const isGroupExpanded = expandedGroupedTypes.includes(groupKey);
                            return (
                              <>
                                <td className="px-6 py-3 text-xs font-semibold text-[#475467]">
                                  <div className={`flex items-center gap-1${isGroupedRow ? ' gap-2 cursor-pointer select-none' : ''}`}
                                    onClick={isGroupedRow ? () => toggleGroupedType(groupKey) : undefined}>
                                    {isGroupedRow && <ChevronRight size={12} className={`text-[#98A2B3] transition-transform ${isGroupExpanded ? 'rotate-90' : ''}`} />}
                                    <span>↳ </span>
                                    {type.type_code && (
                                      <span className="inline-flex items-center font-mono text-[10px] font-black text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 mr-2">
                                        {type.type_code}
                                      </span>
                                    )}
                                    <span className={isGroupedRow ? 'font-bold text-[#101828] hover:text-brand-600 transition-colors underline decoration-dotted' : ''}>
                                      {type.name || type.label || type.type || "Type d'Abonné"}
                                    </span>
                                  </div>
                                </td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-[#475467]">{type.sub_count || 0}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">{type.forfait_count || 0}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-violet-600">{type.sc_count || 0}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">
                                  {(type.sub_count > 0 ? (type.forfait_count / type.sub_count * 100) : 0).toFixed(2)}%
                                </td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-red-500">{type.resigned_count || 0}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-red-700">{fmt(Number(type.creance_resilie || 0))}</td>
                                <td className="px-6 py-3 text-right font-medium text-[12px] text-blue-600">{fmt(typeCaEau)}</td>
                                <td className="px-6 py-3 text-right font-medium text-[12px] text-cyan-600">{fmt(typeCaPrest)}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-brand-600">{fmt(typeCaTotal)}</td>
                                <td className="px-6 py-3 text-right font-medium text-[12px] text-teal-600 bg-teal-50/10">{fmt(typeCaRecouvre)}</td>
                                <td className="px-6 py-3 text-right font-medium text-[12px] text-emerald-600 bg-emerald-50/10">{fmt(typeEncaisse)}</td>
                                <td className="px-6 py-3 text-right font-bold text-[12px] text-rose-600 bg-rose-50/30">{fmt(typeCreance)}</td>
                                <td className="px-8 py-3 text-right font-bold text-[12px] text-[#475467]">{typeTaux.toFixed(2)}%</td>
                              </>
                            );
                          })()}
                        </tr>
                        {/* Remaining type rows (index >= 1) */}
                        {typeRows.slice(1).map((type: any, tIndex: number) => {
                          const typeCaEau = Number(type.ca_eau || 0);
                          const typeCaPrest = Number(type.ca_prestation || 0);
                          const typeCaTotal = Number(type.ca || type.ca_total || ((type.ca_eau || 0) + (type.ca_prestation || 0)) || 0);
                          const typeCaRecouvre = Number(type.ca_recouvre || 0);
                          const typeEncaisse = Number(type.recouvre || type.encaissement || type.encaisse || type.encaissement_total || 0);
                          const typeCreance = Number(type.creance || 0);
                          const typeTaux = typeCaTotal > 0 ? (typeCaRecouvre / typeCaTotal) * 100 : 0;
                          const isGroupedRow = type.type_code === "2/4/6/7/X/B/G/D/C/A";
                          const groupKey = `${communeId}-AUTRES_TRAVAUX`;
                          const isGroupExpanded = expandedGroupedTypes.includes(groupKey);
                          if (isGroupedRow) {
                            return (
                              <Fragment key={`${communeId}-type-${tIndex + 1}`}>
                                <tr className="bg-slate-50 hover:bg-slate-100/80 transition-colors">
                                  <td className="px-6 py-3 text-xs font-semibold text-[#475467]">
                                    <div className="flex items-center gap-2 cursor-pointer select-none" onClick={() => toggleGroupedType(groupKey)}>
                                      <ChevronRight size={12} className={`text-[#98A2B3] transition-transform ${isGroupExpanded ? 'rotate-90' : ''}`} />
                                      <span>↳ </span>
                                      {type.type_code && (
                                        <span className="inline-flex items-center font-mono text-[9px] font-black text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                                          {type.type_code}
                                        </span>
                                      )}
                                      <span className="font-bold text-[#101828] hover:text-brand-600 transition-colors underline decoration-dotted">{type.name}</span>
                                    </div>
                                  </td>
                                  <td className="px-6 py-3 text-right font-bold text-[12px] text-[#475467]">{type.sub_count || 0}</td>
                                  <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">{type.forfait_count || 0}</td>
                                  <td className="px-6 py-3 text-right font-bold text-[12px] text-violet-600">{type.sc_count || 0}</td>
                                 <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">
                                   {(type.sub_count > 0 ? (type.forfait_count / type.sub_count * 100) : 0).toFixed(2)}%
                                 </td>
                                 <td className="px-6 py-3 text-right font-bold text-[12px] text-red-500">{type.resigned_count || 0}</td>
                                 <td className="px-6 py-3 text-right font-bold text-[12px] text-red-700">{fmt(Number(type.creance_resilie || 0))}</td>
                                  <td className="px-6 py-3 text-right font-medium text-[12px] text-blue-600">{fmt(typeCaEau)}</td>
                                  <td className="px-6 py-3 text-right font-medium text-[12px] text-cyan-600">{fmt(typeCaPrest)}</td>
                                  <td className="px-6 py-3 text-right font-bold text-[12px] text-brand-600">{fmt(typeCaTotal)}</td>
                                  <td className="px-6 py-3 text-right font-medium text-[12px] text-teal-600 bg-teal-50/10">{fmt(typeCaRecouvre)}</td>
                                  <td className="px-6 py-3 text-right font-medium text-[12px] text-emerald-600 bg-emerald-50/10">{fmt(typeEncaisse)}</td>
                                  <td className="px-6 py-3 text-right font-bold text-[12px] text-rose-600 bg-rose-50/30">{fmt(typeCreance)}</td>
                                  <td className="px-8 py-3 text-right font-bold text-[12px] text-[#475467]">{typeTaux.toFixed(2)}%</td>
                                </tr>
                                {isGroupExpanded && Array.isArray(type.children) && type.children.map((child: any, cIdx: number) => {
                                  const childCaEau = Number(child.ca_eau || 0);
                                  const childCaPrest = Number(child.ca_prestation || 0);
                                  const childCaTotal = Number(child.ca || child.ca_total || ((child.ca_eau || 0) + (child.ca_prestation || 0)) || 0);
                                  const childCaRecouvre = Number(child.ca_recouvre || 0);
                                  const childEncaisse = Number(child.recouvre || child.encaissement || child.encaisse || child.encaissement_total || 0);
                                  const childCreance = Number(child.creance || 0);
                                  const childTaux = childCaTotal > 0 ? (childCaRecouvre / childCaTotal) * 100 : 0;
                                  return (
                                    <tr key={`${communeId}-child-${cIdx}`} className="bg-slate-100/30 hover:bg-slate-200/20 transition-colors">
                                      <td className="px-6 py-2.5 pl-14 text-xs font-semibold text-[#475467]">
                                        <div className="flex items-center gap-1">
                                          <span className="text-slate-400 mr-2">↳ ↳</span>
                                          {child.type_code && (
                                            <span className="inline-flex items-center font-mono text-[9px] font-black text-slate-500 bg-slate-200/50 px-1.5 py-0.5 rounded border border-slate-300/50">
                                              {child.type_code}
                                            </span>
                                          )}
                                          <span>{child.name || child.label || child.type || "Type d'Abonné"}</span>
                                        </div>
                                      </td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-[#475467]/80">{child.sub_count || 0}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-orange-500/80">{child.forfait_count || 0}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-violet-600/80">{child.sc_count || 0}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-orange-500/80">
                                        {(child.sub_count > 0 ? (child.forfait_count / child.sub_count * 100) : 0).toFixed(2)}%
                                      </td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-red-500/80">{child.resigned_count || 0}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-red-700/80">{fmt(Number(child.creance_resilie || 0))}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-blue-600/80">{fmt(childCaEau)}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-cyan-600/80">{fmt(childCaPrest)}</td>
                                      <td className="px-6 py-2.5 text-right font-bold text-[11px] text-brand-600/80">{fmt(childCaTotal)}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-teal-600/80 bg-teal-50/5">{fmt(childCaRecouvre)}</td>
                                      <td className="px-6 py-2.5 text-right font-medium text-[11px] text-emerald-600/80 bg-emerald-50/5">{fmt(childEncaisse)}</td>
                                      <td className="px-6 py-2.5 text-right font-bold text-[12px] text-rose-600/80 bg-rose-50/10">{fmt(childCreance)}</td>
                                      <td className="px-8 py-2.5 text-right font-bold text-[11px] text-[#475467]/80">{childTaux.toFixed(2)}%</td>
                                    </tr>
                                  );
                                })}
                              </Fragment>
                            );
                          }


                          return (
                            <tr key={`${communeId}-type-${tIndex + 1}`} className="bg-slate-50 hover:bg-slate-100/50 transition-colors">
                              <td className="px-6 py-3 text-xs font-semibold text-[#475467]">
                                <div className="flex items-center gap-1">
                                  <span>↳ </span>
                                  {type.type_code && (
                                    <span className="inline-flex items-center font-mono text-[10px] font-black text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200 mr-2">
                                      {type.type_code}
                                    </span>
                                  )}
                                  <span>{type.name || type.label || type.type || "Type d'Abonné"}</span>
                                </div>
                              </td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-[#475467]">{type.sub_count || 0}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">{type.forfait_count || 0}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-violet-600">{type.sc_count || 0}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-orange-500">
                                {(type.sub_count > 0 ? (type.forfait_count / type.sub_count * 100) : 0).toFixed(2)}%
                              </td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-red-500">{type.resigned_count || 0}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-red-700">{fmt(Number(type.creance_resilie || 0))}</td>
                              <td className="px-6 py-3 text-right font-medium text-[12px] text-blue-600">{fmt(typeCaEau)}</td>
                              <td className="px-6 py-3 text-right font-medium text-[12px] text-cyan-600">{fmt(typeCaPrest)}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-brand-600">{fmt(typeCaTotal)}</td>
                              <td className="px-6 py-3 text-right font-medium text-[12px] text-teal-600 bg-teal-50/10">{fmt(typeCaRecouvre)}</td>
                              <td className="px-6 py-3 text-right font-medium text-[12px] text-emerald-600 bg-emerald-50/10">{fmt(typeEncaisse)}</td>
                              <td className="px-6 py-3 text-right font-bold text-[12px] text-rose-600 bg-rose-50/30">{fmt(typeCreance)}</td>
                              <td className="px-8 py-3 text-right font-bold text-[12px] text-[#475467]">{typeTaux.toFixed(2)}%</td>
                            </tr>
                          );
                        })}
                        {/* Also render first type's expanded children if it was grouped */}
                        {typeRows.length > 0 && (() => {
                          const type = typeRows[0];
                          const isGroupedRow = type.type_code === "2/4/6/7/X/B/G/D/C/A";
                          const groupKey = `${communeId}-AUTRES_TRAVAUX`;
                          const isGroupExpanded = expandedGroupedTypes.includes(groupKey);
                          if (!isGroupedRow || !isGroupExpanded || !Array.isArray(type.children)) return null;
                          return type.children.map((child: any, cIdx: number) => {
                            const childCaEau = Number(child.ca_eau || 0);
                            const childCaPrest = Number(child.ca_prestation || 0);
                            const childCaTotal = Number(child.ca || child.ca_total || ((child.ca_eau || 0) + (child.ca_prestation || 0)) || 0);
                            const childCaRecouvre = Number(child.ca_recouvre || 0);
                            const childEncaisse = Number(child.recouvre || child.encaissement || child.encaisse || child.encaissement_total || 0);
                            const childCreance = Number(child.creance || 0);
                            const childTaux = childCaTotal > 0 ? (childCaRecouvre / childCaTotal) * 100 : 0;
                            return (
                              <tr key={`${communeId}-child0-${cIdx}`} className="bg-slate-100/30 hover:bg-slate-200/20 transition-colors">
                                <td className="px-6 py-2.5 pl-14 text-xs font-semibold text-[#475467]">
                                  <div className="flex items-center gap-1">
                                    <span className="text-slate-400 mr-2">↳ ↳</span>
                                    {child.type_code && (
                                      <span className="inline-flex items-center font-mono text-[9px] font-black text-slate-500 bg-slate-200/50 px-1.5 py-0.5 rounded border border-slate-300/50">
                                        {child.type_code}
                                      </span>
                                    )}
                                    <span>{child.name || child.label || child.type || "Type d'Abonné"}</span>
                                  </div>
                                </td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-[#475467]/80">{child.sub_count || 0}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-orange-500/80">{child.forfait_count || 0}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-violet-600/80">{child.sc_count || 0}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-orange-500/80">
                                  {(child.sub_count > 0 ? (child.forfait_count / child.sub_count * 100) : 0).toFixed(2)}%
                                </td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-red-500/80">{child.resigned_count || 0}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-red-700/80">{fmt(Number(child.creance_resilie || 0))}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-blue-600/80">{fmt(childCaEau)}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-cyan-600/80">{fmt(childCaPrest)}</td>
                                <td className="px-6 py-2.5 text-right font-bold text-[11px] text-brand-600/80">{fmt(childCaTotal)}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-teal-600/80 bg-teal-50/5">{fmt(childCaRecouvre)}</td>
                                <td className="px-6 py-2.5 text-right font-medium text-[11px] text-emerald-600/80 bg-emerald-50/5">{fmt(childEncaisse)}</td>
                                <td className="px-6 py-2.5 text-right font-bold text-[12px] text-rose-600/80 bg-rose-50/10">{fmt(childCreance)}</td>
                                <td className="px-8 py-2.5 text-right font-bold text-[11px] text-[#475467]/80">{childTaux.toFixed(2)}%</td>
                              </tr>
                            );
                          });
                        })()}
                        {/* Total row – at the bottom with sky-blue background */}
                        {typeRows.length > 0 && (
                          <tr className="bg-sky-100 hover:bg-sky-200/70 transition-colors border-t-2 border-sky-300">
                            <td className="px-6 py-4 text-xs font-black text-sky-700 uppercase tracking-wide">{t("reports.total", { defaultValue: "Total" })}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-sky-700">{c.sub_count || 0}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-orange-600">{c.forfait_count || 0}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-violet-700">{c.sc_count || 0}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-orange-600">
                              {(c.sub_count > 0 ? (c.forfait_count / c.sub_count * 100) : 0).toFixed(2)}%
                            </td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-red-600">{c.resigned_count || 0}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-red-700">{fmt(Number(c.creance_resilie || 0))}</td>
                            <td className="px-6 py-4 text-right font-medium text-[13px] text-blue-700">{fmt(Number(c.ca_eau || 0))}</td>
                            <td className="px-6 py-4 text-right font-medium text-[13px] text-cyan-700">{fmt(Number(c.ca_prestation || 0))}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-brand-700">{fmt(totCa)}</td>
                            <td className="px-6 py-4 text-right font-medium text-[13px] text-teal-700">{fmt(totCaRecouvre)}</td>
                            <td className="px-6 py-4 text-right font-medium text-[13px] text-emerald-700">{fmt(Number(c.recouvre || c.encaissement || c.encaisse || c.encaissement_total || 0))}</td>
                            <td className="px-6 py-4 text-right font-black text-[13px] text-rose-700">{fmt(Number(c.creance || c.CREANCE || 0))}</td>
                            <td className="px-8 py-4 text-right font-black text-[13px] text-sky-700">{taux.toFixed(2)}%</td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-10">
                  <tr className="bg-slate-900 text-white font-black shadow-[0_-4px_10px_rgba(0,0,0,0.1)]">
                    <td colSpan={2} className="px-8 py-5 text-sm uppercase tracking-widest">{t("reports.grandTotal")}</td>
                    <td className="px-6 py-5 text-right text-slate-300 font-mono">{data.total_sub_count || 0}</td>
                    <td className="px-6 py-5 text-right text-orange-400 font-mono">{data.total_forfait_count || 0}</td>
                    <td className="px-6 py-5 text-right text-violet-400 font-mono">{data.total_sc_count || 0}</td>
                    <td className="px-6 py-5 text-right text-orange-400 font-mono">{(data.total_sub_count > 0 ? (data.total_forfait_count / data.total_sub_count * 100) : 0).toFixed(2)}%</td>
                    <td className="px-6 py-5 text-right text-red-400 font-mono">{data.total_resigned_count || 0}</td>
                    <td className="px-6 py-5 text-right text-red-300 font-mono">{fmt(totals.creance_resilie)}</td>
                    <td className="px-6 py-5 text-right text-blue-400 font-mono">{fmt(totals.ca_eau)}</td>
                    <td className="px-6 py-5 text-right text-cyan-400 font-mono">{fmt(totals.ca_prestation)}</td>
                    <td className="px-6 py-5 text-right text-brand-400 font-mono">{fmt(totals.ca)}</td>
                    <td className="px-6 py-5 text-right text-teal-400 font-mono bg-white/5">{fmt(totals.recouvre)}</td>
                    <td className="px-6 py-5 text-right text-emerald-400 font-mono bg-white/5">{fmt(totals.encaissement)}</td>
                    <td className="px-6 py-5 text-right text-rose-400 bg-white/5 font-mono">{fmt(totals.creance)}</td>
                    <td className="px-8 py-5 text-right text-slate-300 font-mono">{(totals.ca > 0 ? ((totals.recouvre / totals.ca) * 100) : 0).toFixed(2)}%</td>
                  </tr>
                </tfoot>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  );
}

export function Type7SubscriberReport({
  data,
  startDate = '',
  endDate = '',
}: {
  data: any;
  startDate?: string;
  endDate?: string;
}) {
  const { t, i18n } = useTranslation();
  const groups = Array.isArray(data?.by_commune_type) ? data.by_commune_type : [];
  const [selectedSubscriber, setSelectedSubscriber] = useState<any>(null);
  const [subscriberInvoices, setSubscriberInvoices] = useState<any[]>([]);
  const [subscriberInvoicesLoading, setSubscriberInvoicesLoading] = useState(false);
  const [subscriberInvoicesError, setSubscriberInvoicesError] = useState<string | null>(null);

  useEffect(() => {
    const numab = String(selectedSubscriber?.numab || '').trim();
    const cutDate = String(selectedSubscriber?.datfact || '').trim();
    if (!numab || !cutDate) return;

    let active = true;
    const url = apiUrlObject('/abonne_factures');
    url.searchParams.set('numab', numab);
    url.searchParams.set('cut_date', cutDate);
    url.searchParams.set('start_date', startDate.replace(/-/g, ''));
    url.searchParams.set('end_date', endDate.replace(/-/g, ''));
    url.searchParams.set('commercial_detail', 'true');
    if (selectedSubscriber.settledPreviousCut) {
      url.searchParams.set('settled_previous_cut', 'true');
    }
    setSubscriberInvoices([]);
    setSubscriberInvoicesError(null);
    setSubscriberInvoicesLoading(true);

    fetch(url.toString(), { credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Erreur HTTP ${response.status}`);
        const result = await response.json();
        if (result?.error || !Array.isArray(result)) {
          throw new Error(String(result?.error || t("reports.invalidInvoiceResponse", { defaultValue: 'Réponse de factures invalide.' })));
        }
        if (active) setSubscriberInvoices(result);
      })
      .catch(() => {
        if (active) setSubscriberInvoicesError(t("reports.subscriberInvoicesLoadError", { defaultValue: 'Impossible de charger les factures de cet abonné.' }));
      })
      .finally(() => {
        if (active) setSubscriberInvoicesLoading(false);
      });

    return () => { active = false; };
  }, [selectedSubscriber?.numab, selectedSubscriber?.datfact, selectedSubscriber?.settledPreviousCut, startDate, endDate, t]);

  const communeGroups = groups.reduce((communes: any[], group: any) => {
    let communeGroup = communes.find((item) => item.commune_id === group.commune_id);
    if (!communeGroup) {
      communeGroup = { commune_id: group.commune_id, commune: group.commune, groups: [] };
      communes.push(communeGroup);
    }
    communeGroup.groups.push(group);
    return communes;
  }, []);
  const summarizeCommune = (communeGroup: any) => {
    const subscribersByNumab = new Map<string, any>();
    communeGroup.groups.forEach((group: any) => {
      (Array.isArray(group.subscribers) ? group.subscribers : []).forEach((subscriber: any) => {
        const numab = String(subscriber.numab || '');
        if (!subscribersByNumab.has(numab)) subscribersByNumab.set(numab, subscriber);
      });
    });
    const communeSubscribers = [...subscribersByNumab.values()];
    return {
      count: communeSubscribers.length,
      creance: communeSubscribers.reduce((total: number, subscriber: any) => total + Number(subscriber.creance || 0), 0),
      paidCount: communeSubscribers.filter((subscriber: any) => Number(subscriber.paid_amount || 0) > 0).length,
      paidAmount: communeSubscribers.reduce((total: number, subscriber: any) => total + Number(subscriber.paid_amount || 0), 0),
    };
  };
  const subscribers = groups.flatMap((group: any) =>
    (Array.isArray(group.subscribers) ? group.subscribers : []).map((subscriber: any) => ({
      ...subscriber,
      commune: group.commune,
      subscriberType: group.subscriber_type,
    }))
  );
  const periodCutInvoices = subscribers.flatMap((subscriber: any) =>
    (Array.isArray(subscriber.invoices) ? subscriber.invoices : []).map((invoice: any, index: number) => ({
      ...invoice,
      id: `${subscriber.numab}-${invoice.datfact}-${index}`,
      commune: subscriber.commune,
      subscriberType: subscriber.subscriberType,
      numab: subscriber.numab,
      name: subscriber.name,
      nom: subscriber.nom,
      prenom: subscriber.prenom,
      raisonSociale: subscriber.raison_sociale,
      address: subscriber.address,
      tournee: subscriber.tournee,
      bloc: subscriber.bloc,
      ndom: subscriber.ndom,
      creance: subscriber.creance,
      paidAmount: Number(subscriber.paid_amount || 0) + Number(subscriber.paid_amount_outside_period || 0),
      paidAmountInPeriod: subscriber.paid_amount,
      paidAmountOutsidePeriod: subscriber.paid_amount_outside_period,
      paidDate: subscriber.paid_date,
    }))
  ).map((invoice: any, order: number) => ({ ...invoice, order }));
  const previousCutSettlements = Array.isArray(data?.previous_cut_settlements)
    ? data.previous_cut_settlements
    : [];
  const previousCutInvoices = previousCutSettlements.map((subscriber: any, index: number) => ({
    id: `previous-cut-${subscriber.numab}-${subscriber.cut_date}-${index}`,
    datfact: subscriber.cut_date,
    commune: subscriber.commune || '',
    subscriberType: subscriber.subscriber_type || '',
    tournee: subscriber.tournee || '',
    bloc: subscriber.bloc || '',
    ndom: subscriber.ndom || '',
    numab: subscriber.numab,
    name: subscriber.name,
    nom: subscriber.nom,
    prenom: subscriber.prenom,
    raisonSociale: subscriber.raison_sociale,
    address: subscriber.address,
    creance: 0,
    paidAmount: subscriber.paid_amount,
    paidAmountInPeriod: subscriber.paid_amount,
    paidAmountOutsidePeriod: 0,
    paidDate: subscriber.paid_date,
    settledPreviousCut: Boolean(subscriber.settled_previous_cut),
    order: periodCutInvoices.length + index,
  }));
  const invoices = [...periodCutInvoices, ...previousCutInvoices];
  const [sortKey, setSortKey] = useState('commune');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [communeFilter, setCommuneFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [tourneeFilter, setTourneeFilter] = useState('');
  const [subscriberSearch, setSubscriberSearch] = useState('');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 30;
  const [paymentFilter, setPaymentFilter] = useState<
    'all' | 'unpaid' | 'in_period' | 'outside_period' | 'previous_cut_settled'
  >('all');
  const [selectedSubscribers, setSelectedSubscribers] = useState<Set<string>>(() => new Set());
  const handleInvoiceSort = (key: string) => {
    setPage(1);
    if (sortKey === key) {
      setSortDir((direction) => direction === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };
  const sortedInvoices = [...invoices].sort((a: any, b: any) => {
    let comparison = 0;
    if (sortKey === 'order' || sortKey === 'monttc' || sortKey === 'creance' || sortKey === 'paidAmount' || sortKey === 'paymentRate') {
      const getNumericValue = (invoice: any) => sortKey === 'order'
        ? invoice.order
        : sortKey === 'paymentRate'
          ? (Number(invoice.creance || 0) > 0
              ? Number(invoice.paidAmount || 0) / Number(invoice.creance)
              : 0)
          : Number(invoice[sortKey] || 0);
      const aValue = getNumericValue(a);
      const bValue = getNumericValue(b);
      comparison = aValue - bValue;
    } else if (sortKey === 'datfact') {
      comparison = String(a.datfact || '').localeCompare(String(b.datfact || ''));
    } else {
      comparison = String(a[sortKey] || '').localeCompare(String(b[sortKey] || ''), 'fr', { numeric: true });
    }
    return sortDir === 'asc' ? comparison : -comparison;
  });
  const normalizeSubscriberSearch = (value: unknown) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const searchTerm = normalizeSubscriberSearch(subscriberSearch).trim();
  const matchesSubscriberSearch = (invoice: any) => !searchTerm || [
    invoice.numab,
    invoice.name,
    invoice.nom,
    invoice.prenom,
    invoice.raisonSociale,
    `${invoice.prenom || ''} ${invoice.nom || ''}`,
    `${invoice.nom || ''} ${invoice.prenom || ''}`,
  ].some((value) => normalizeSubscriberSearch(value).includes(searchTerm));
  const matchesInvoiceFilters = (invoice: any) => (
    (!communeFilter || invoice.commune === communeFilter) &&
    (!typeFilter || invoice.subscriberType === typeFilter) &&
    (!tourneeFilter || String(invoice.tournee || '').trim() === tourneeFilter) &&
    matchesSubscriberSearch(invoice)
  );
  const hasInPeriodPayment = (invoice: any) =>
    !invoice.settledPreviousCut && Number(invoice.paidAmountInPeriod || 0) > 0;
  const hasOutsidePeriodPayment = (invoice: any) =>
    !invoice.settledPreviousCut && Number(invoice.paidAmountOutsidePeriod || 0) > 0;
  const matchingInvoices = sortedInvoices.filter(matchesInvoiceFilters);
  const previousCutSettledCount = matchingInvoices.filter(
    (invoice: any) => invoice.settledPreviousCut
  ).length;
  const unpaidInvoiceCount = matchingInvoices.filter(
    (invoice: any) => !invoice.settledPreviousCut &&
      !hasInPeriodPayment(invoice) &&
      !hasOutsidePeriodPayment(invoice)
  ).length;
  const inPeriodInvoiceCount = matchingInvoices.filter(
    hasInPeriodPayment
  ).length;
  const outsidePeriodInvoiceCount = matchingInvoices.filter(
    hasOutsidePeriodPayment
  ).length;
  const paymentFilterOptions = [
    { value: 'all', label: t("reports.allPayments", { defaultValue: 'Tous les règlements' }), count: matchingInvoices.length },
    { value: 'unpaid', label: t("reports.withoutPayment", { defaultValue: 'Sans règlement' }), count: unpaidInvoiceCount },
    { value: 'in_period', label: t("reports.paymentsInPeriod", { defaultValue: 'Règlements dans la période' }), count: inPeriodInvoiceCount },
    { value: 'outside_period', label: t("reports.paymentsOutsidePeriod", { defaultValue: 'Règlements hors période' }), count: outsidePeriodInvoiceCount },
    { value: 'previous_cut_settled', label: t("reports.previousCutsSettled", { defaultValue: 'Coupures antérieures réglées' }), count: previousCutSettledCount },
  ] as const;
  const activePaymentFilter = paymentFilterOptions.find((option) => option.value === paymentFilter)
    ?? paymentFilterOptions[0];
  const filteredInvoices = matchingInvoices.filter((invoice: any) => (
    paymentFilter === 'previous_cut_settled'
      ? invoice.settledPreviousCut
      : paymentFilter === 'unpaid'
      ? !invoice.settledPreviousCut &&
        !hasInPeriodPayment(invoice) &&
        !hasOutsidePeriodPayment(invoice)
      : paymentFilter === 'in_period'
        ? hasInPeriodPayment(invoice)
        : paymentFilter === 'outside_period'
          ? hasOutsidePeriodPayment(invoice)
          : true
  ));
  const pageCount = Math.max(1, Math.ceil(filteredInvoices.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageInvoices = filteredInvoices.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const filteredSubscriberIds = [...new Set(filteredInvoices.map((invoice: any) => String(invoice.numab)))];
  const selectedSubscriberRows = [...new Map(
    invoices
      .filter((invoice: any) => selectedSubscribers.has(String(invoice.numab)))
      .map((invoice: any) => [String(invoice.numab), invoice])
  ).values()];
  const allFilteredSubscribersSelected = filteredSubscriberIds.length > 0 &&
    filteredSubscriberIds.every((numab) => selectedSubscribers.has(numab));
  const toggleSubscriberSelection = (numab: string) => {
    setSelectedSubscribers((current) => {
      const next = new Set(current);
      if (next.has(numab)) next.delete(numab);
      else next.add(numab);
      return next;
    });
  };
  const toggleFilteredSubscribersSelection = () => {
    setSelectedSubscribers((current) => {
      const next = new Set(current);
      if (allFilteredSubscribersSelected) {
        filteredSubscriberIds.forEach((numab) => next.delete(numab));
      } else {
        filteredSubscriberIds.forEach((numab) => next.add(numab));
      }
      return next;
    });
  };
  const handlePrintSelectedSubscribers = () => {
    if (selectedSubscriberRows.length === 0) return;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("reports.allowPopups", { defaultValue: 'Veuillez autoriser les fenêtres pop-up pour pouvoir imprimer.' }), {
        title: t("reports.permissionRequired", { defaultValue: "Autorisation requise" }),
        icon: 'warning',
      });
      return;
    }

    const cell = (value: unknown) => escapeHtml(String(value ?? '—'));
    const totalCreance = selectedSubscriberRows.reduce(
      (total: number, subscriber: any) => total + Number(subscriber.creance || 0),
      0
    );
    const paidSubscriberRows = selectedSubscriberRows.filter(
      (subscriber: any) => !subscriber.settledPreviousCut
    );
    const totalPaidAmount = paidSubscriberRows.reduce(
      (total: number, subscriber: any) => total + Number(subscriber.paidAmount || 0),
      0
    );
    const outOfRangePaidSubscribers = paidSubscriberRows.filter(
      (subscriber: any) => Number(subscriber.paidAmountOutsidePeriod || 0) > 0
    );
    const inRangePaidSubscribers = paidSubscriberRows.filter(
      (subscriber: any) => Number(subscriber.paidAmountInPeriod || 0) > 0
    );
    const totalPaidOutsideRange = outOfRangePaidSubscribers.reduce(
      (total: number, subscriber: any) => total + Number(subscriber.paidAmountOutsidePeriod || 0),
      0
    );
    const totalPaidInsideRange = inRangePaidSubscribers.reduce(
      (total: number, subscriber: any) => total + Number(subscriber.paidAmountInPeriod || 0),
      0
    );
    const selectedPreviousCutSettlements = previousCutSettlements.filter(
      (subscriber: any) => selectedSubscribers.has(String(subscriber.numab))
    );
    const totalPreviousCutSettlements = selectedPreviousCutSettlements.reduce(
      (total: number, subscriber: any) => total + Number(subscriber.paid_amount || 0),
      0
    );
    const rows = selectedSubscriberRows.map((subscriber: any, index: number) => `
      <tr${subscriber.settledPreviousCut ? ' class="previous-cut-settlement"' : ''}>
        <td>${index + 1}</td>
        <td>${cell(subscriber.commune)}</td>
        <td>${cell(subscriber.subscriberType)}</td>
        <td>${cell(subscriber.tournee || '—')}</td>
        <td>${cell(subscriber.numab)}</td>
        <td>${cell(subscriber.name)}</td>
        <td>${cell(subscriber.address || '—')}</td>
        <td>${cell(subscriber.bloc || '—')}</td>
        <td>${cell(subscriber.ndom || '—')}</td>
        <td class="numeric">${cell(formatAmount(subscriber.creance))}</td>
        <td class="numeric">${subscriber.settledPreviousCut ? `<strong>${t("reports.previousCutSettled", { defaultValue: "Coupure antérieure réglée" })}</strong><br>` : ''}<span${Number(subscriber.paidAmountOutsidePeriod || 0) > 0 && Number(subscriber.paidAmountInPeriod || 0) === 0 ? ' class="outside-period-amount"' : ''}>${cell(formatAmount(subscriber.paidAmount))}</span>${Number(subscriber.paidAmountOutsidePeriod || 0) > 0 && Number(subscriber.paidAmountInPeriod || 0) > 0 ? `<br><span class="outside-period-amount">${t("reports.includingOutsidePeriod", { defaultValue: "Dont hors période :" })} ${cell(formatAmount(subscriber.paidAmountOutsidePeriod))}</span>` : ''}</td>
        <td>${cell(formatDate(subscriber.paidDate))}</td>
      </tr>
    `).join('');

    printWindow.document.write(`<!doctype html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <meta charset="utf-8">
          <title>${t("reports.selectedSubscribersCutsTitle", { defaultValue: "Abonnés sélectionnés — Répartition des Coupures & Rétablissements" })}</title>
          <style>
            body { font-family: 'Manrope', 'Segoe UI', sans-serif; color: #101828; margin: 24px; font-size: 9px; }
            .print-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 2px solid #F2F4F7; padding-bottom: 12px; margin-bottom: 14px; }
            .logo-section { display: flex; align-items: center; gap: 12px; }
            .logo-section img { height: 40px; width: auto; object-fit: contain; }
            .brand-name { color: #245A83; font-size: 14px; font-weight: 900; }
            .company-name { color: #667085; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
            .title-section { text-align: right; }
            h1 { font-size: 16px; margin: 0 0 6px; }
            p { color: #667085; margin: 3px 0; }
            table { width: 100%; border-collapse: collapse; font-size: 8px; }
            th, td { border: 1px solid #D0D5DD; padding: 5px; text-align: left; }
            th { background: #F9FAFB; text-transform: uppercase; font-size: 7px; }
            tfoot { font-weight: bold; background: #F9FAFB; }
            tfoot .out-of-range { background: #ECFDF3; color: #067647; }
            tfoot .in-range { background: #EFF6FF; color: #245A83; }
            tfoot .previous-cut-settlement { background: #F5F3FF; color: #5B21B6; }
            tbody .previous-cut-settlement { background: #F5F3FF; color: #5B21B6; }
            .outside-period-amount { color: #067647; }
            .numeric { text-align: right; white-space: nowrap; }
            tr { page-break-inside: avoid; }
            @page { size: A4 landscape; margin: 10mm; }
            @media print { body { margin: 0; } }
          </style>
        </head>
        <body>
          <div class="print-header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="Logo ADE">
              <div>
                <div class="brand-name">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</div>
                <div class="company-name">${t("reports.algerianWaterCompany", { defaultValue: "Algérienne Des Eaux" })}</div>
              </div>
            </div>
            <div class="title-section">
              <h1>${t("reports.cutsAndRestorations", { defaultValue: "Répartition des Coupures & Rétablissements" })}</h1>
              <p>${t("reports.selectedSubscribersLabel", { defaultValue: "Abonnés sélectionnés :" })} ${selectedSubscriberRows.length}</p>
              <p>${startDate || endDate ? `${t("reports.periodLabel", { defaultValue: "Période :" })} ${cell(startDate ? formatDate(startDate) : '—')} ${t("reports.to", { defaultValue: "au" })} ${cell(endDate ? formatDate(endDate) : '—')} · ` : ''}${t("reports.editedOn", { defaultValue: "Édité le" })} ${new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</p>
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>${t("reports.numberSymbol", { defaultValue: "N°" })}</th><th>${t("reports.commune", { defaultValue: "Commune" })}</th><th>${t("reports.type", { defaultValue: "Type" })}</th><th>${t("reports.tour", { defaultValue: "Tournée" })}</th><th>${t("reports.subscriberNumber", { defaultValue: "N° abonné" })}</th>
                <th>${t("reports.nameCompany", { defaultValue: "Nom / raison sociale" })}</th><th>${t("reports.address", { defaultValue: "Adresse" })}</th><th>${t("reports.block", { defaultValue: "Bloc" })}</th><th>${t("reports.ndom", { defaultValue: "Ndom" })}</th>
                <th>${t("reports.debt", { defaultValue: "Créance" })}</th><th>${t("reports.settledDebt", { defaultValue: "Créance réglée" })}</th><th>${t("reports.paymentDate", { defaultValue: "Date de règlement" })}</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
            <tfoot>
              <tr>
                <td colspan="4">${t("reports.grandTotal", { defaultValue: "Total général" })}</td>
                <td class="numeric">${selectedSubscriberRows.length}</td>
                <td colspan="4">${t("reports.selectedSubscriberCount", { defaultValue: "abonné(s) sélectionné(s)" })}</td>
                <td class="numeric">${cell(formatAmount(totalCreance))}</td>
                <td class="numeric">${cell(formatAmount(totalPaidAmount))}</td>
                <td>—</td>
              </tr>
              <tr class="out-of-range">
                <td colspan="4">${t("reports.paymentsOutsidePeriod", { defaultValue: "Règlements hors période" })}</td>
                <td class="numeric">${outOfRangePaidSubscribers.length}</td>
                <td colspan="5">${t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                <td class="numeric">${cell(formatAmount(totalPaidOutsideRange))}</td>
                <td>—</td>
              </tr>
              <tr class="in-range">
                <td colspan="4">${t("reports.paymentsInPeriod", { defaultValue: "Règlements dans la période" })}</td>
                <td class="numeric">${inRangePaidSubscribers.length}</td>
                <td colspan="5">${t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                <td class="numeric">${cell(formatAmount(totalPaidInsideRange))}</td>
                <td>—</td>
              </tr>
              <tr class="previous-cut-settlement">
                <td colspan="4">${t("reports.previousCutsSettled", { defaultValue: "Coupures antérieures réglées" })}</td>
                <td class="numeric">${selectedPreviousCutSettlements.length}</td>
                <td colspan="5">${t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                <td class="numeric">${cell(formatAmount(totalPreviousCutSettlements))}</td>
                <td>—</td>
              </tr>
            </tfoot>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  };
  const filteredCreanceTotal = [...new Map(
    filteredInvoices
      .filter((invoice: any) => !invoice.settledPreviousCut)
      .map((invoice: any) => [invoice.numab, Number(invoice.creance || 0)])
  ).values()].reduce((total, amount) => total + amount, 0);
  const filteredPaidAmountTotal = [...new Map(
    filteredInvoices
      .filter((invoice: any) => !invoice.settledPreviousCut)
      .map((invoice: any) => [invoice.numab, Number(invoice.paidAmount || 0)])
  ).values()].reduce((total, amount) => total + amount, 0);
  const filteredPreviousCutSettlements = [...new Map(
    filteredInvoices
      .filter((invoice: any) => invoice.settledPreviousCut)
      .map((invoice: any) => [invoice.numab, Number(invoice.paidAmount || 0)])
  ).entries()];
  const previousCutSettlementCount = filteredPreviousCutSettlements.length;
  const previousCutSettlementTotal = filteredPreviousCutSettlements
    .reduce((total, [, amount]) => total + amount, 0);
  const formatPaymentRate = (paidAmount: number, creance: number) => (
    creance > 0
      ? `${((paidAmount / creance) * 100).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} %`
      : '—'
  );
  const inRangePaidAmountsBySubscriber = new Map<string, number>();
  filteredInvoices.forEach((invoice: any) => {
    if (invoice.settledPreviousCut) return;
    const paidAmount = Number(invoice.paidAmountInPeriod || 0);
    if (paidAmount > 0) {
      inRangePaidAmountsBySubscriber.set(invoice.numab, paidAmount);
    }
  });
  const inRangePaidSubscriberCount = inRangePaidAmountsBySubscriber.size;
  const inRangePaidTotal = [...inRangePaidAmountsBySubscriber.values()]
    .reduce((total, amount) => total + amount, 0);
  const outOfRangePaidAmountsBySubscriber = new Map<string, number>();
  filteredInvoices.forEach((invoice: any) => {
    if (invoice.settledPreviousCut) return;
    const paidAmount = Number(invoice.paidAmountOutsidePeriod || 0);
    if (paidAmount > 0) {
      outOfRangePaidAmountsBySubscriber.set(invoice.numab, paidAmount);
    }
  });
  const outOfRangePaidSubscriberCount = outOfRangePaidAmountsBySubscriber.size;
  const outOfRangePaidTotal = [...outOfRangePaidAmountsBySubscriber.values()]
    .reduce((total, amount) => total + amount, 0);
  const filteredSubscriberCount = new Set(
    filteredInvoices
      .filter((invoice: any) => !invoice.settledPreviousCut)
      .map((invoice: any) => invoice.numab)
  ).size;
  const chartSubscribersByNumab = new Map<string, any>();
  filteredInvoices.forEach((invoice: any) => {
    const numab = String(invoice.numab || '');
    if (!chartSubscribersByNumab.has(numab)) chartSubscribersByNumab.set(numab, invoice);
  });
  const chartSubscribers = [...chartSubscribersByNumab.values()];
  const chartCurrentCutSubscribers = chartSubscribers.filter((subscriber: any) => !subscriber.settledPreviousCut);
  const chartPreviousCutSettlements = chartSubscribers.filter((subscriber: any) => subscriber.settledPreviousCut);
  const chartReceivableTotal = chartCurrentCutSubscribers.reduce(
    (total: number, subscriber: any) => total + Number(subscriber.creance || 0), 0
  );
  const chartPaidInPeriodTotal = chartCurrentCutSubscribers.reduce(
    (total: number, subscriber: any) => total + Number(subscriber.paidAmountInPeriod || 0), 0
  );
  const chartPaidOutsidePeriodTotal = chartCurrentCutSubscribers.reduce(
    (total: number, subscriber: any) => total + Number(subscriber.paidAmountOutsidePeriod || 0), 0
  );
  const chartRemainingTotal = Math.max(
    0,
    chartReceivableTotal - chartPaidInPeriodTotal - chartPaidOutsidePeriodTotal
  );
  const chartData = [
    {
      category: 'Créances',
      label: 'Créances et règlements de la période',
      paidInPeriod: chartPaidInPeriodTotal,
      paidInPeriodRate: formatPaymentRate(chartPaidInPeriodTotal, chartReceivableTotal),
      paidOutsidePeriod: chartPaidOutsidePeriodTotal,
      paidOutsidePeriodRate: formatPaymentRate(chartPaidOutsidePeriodTotal, chartReceivableTotal),
      remainingAmount: chartRemainingTotal,
      remainingRate: formatPaymentRate(chartRemainingTotal, chartReceivableTotal),
      previousCutAmount: 0,
      count: chartCurrentCutSubscribers.length,
    },
    {
      category: 'Antérieures réglées',
      label: 'Coupures antérieures réglées',
      paidInPeriod: 0,
      paidOutsidePeriod: 0,
      remainingAmount: 0,
      previousCutAmount: chartPreviousCutSettlements.reduce((total: number, subscriber: any) => total + Number(subscriber.paidAmount || 0), 0),
      count: chartPreviousCutSettlements.length,
    },
  ];
  const communeOptions: string[] = Array.from(
    new Set<string>(invoices.map((invoice: any) => String(invoice.commune || '')))
  ).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr'));
  const typeOptions: string[] = Array.from(
    new Set<string>(invoices.map((invoice: any) => String(invoice.subscriberType || '')))
  ).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr'));
  const tourneeOptions: string[] = Array.from(
    new Set<string>(invoices.map((invoice: any) => String(invoice.tournee || '').trim()))
  ).filter(Boolean).sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
  const sortableHeader = (label: string, key: string, align: 'left' | 'right' = 'left') => (
    <th className={`px-4 py-3 ${align === 'right' ? 'text-right' : ''}`}>
      <button
        type="button"
        onClick={() => handleInvoiceSort(key)}
        className={`inline-flex items-center gap-1.5 hover:text-[#245A83] ${align === 'right' ? 'ml-auto' : ''}`}
        aria-label={`Trier par ${label} ${sortKey === key ? (sortDir === 'asc' ? 'décroissant' : 'croissant') : ''}`}
      >
        {label}
        <span aria-hidden="true" className={sortKey === key ? 'text-[#245A83]' : 'text-[#98A2B3]'}>
          {sortKey === key ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
        </span>
      </button>
    </th>
  );
  const formatDate = (value: string) => {
    const date = String(value || '').trim();
    if (/^\d{8}$/.test(date)) return `${date.slice(6, 8)}/${date.slice(4, 6)}/${date.slice(0, 4)}`;
    if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
    return date || '—';
  };
  const formatAmount = (value: number) =>
    new Intl.NumberFormat(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(Number(value || 0))
      .replace(/[\u202F\u00A0]/g, ' ');
  const handlePrintSummary = () => {
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("reports.allowPopups"), {
        title: t("reports.permissionRequired", { defaultValue: "Autorisation requise" }),
        icon: 'warning',
      });
      return;
    }

    const cell = (value: unknown) => escapeHtml(String(value ?? '—'));
    const rows = communeGroups.flatMap((communeGroup: any) => {
      const communeSummary = summarizeCommune(communeGroup);
      const typeRows = communeGroup.groups.map((group: any, index: number) => {
        const creance = (Array.isArray(group.subscribers) ? group.subscribers : [])
          .reduce((total: number, subscriber: any) => total + Number(subscriber.creance || 0), 0);
        const communeCell = index === 0
          ? `<td class="commune-name" rowspan="${communeGroup.groups.length + 1}">${cell(communeGroup.commune)}</td>`
          : '';
        return `<tr>${communeCell}<td>${cell(group.subscriber_type)}</td><td class="numeric">${Number(group.count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(creance))}</td><td class="numeric">${Number(group.paid_with_cut_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(Number(group.paid_with_cut_amount || 0)))}</td></tr>`;
      });
      return [
        ...typeRows,
        `<tr class="subtotal"><td>${t("reports.subtotal", { defaultValue: "Sous-total" })}</td><td class="numeric">${communeSummary.count.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(communeSummary.creance))}</td><td class="numeric">${communeSummary.paidCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(communeSummary.paidAmount))}</td></tr>`,
      ];
    }).join('');
    const totalCreance = communeGroups.reduce(
      (total: number, communeGroup: any) => total + summarizeCommune(communeGroup).creance,
      0
    );
    const period = startDate || endDate
      ? `${t("reports.periodLabel", { defaultValue: "Période :" })} ${cell(startDate ? formatDate(startDate) : '—')} ${t("reports.to", { defaultValue: "au" })} ${cell(endDate ? formatDate(endDate) : '—')}`
      : t("reports.allDates", { defaultValue: "Toutes les dates" });

    printWindow.document.write(`<!doctype html>
      <html ${getReportHtmlLanguage(i18n.language)}>
        <head>
          <meta charset="utf-8">
          <title>${t("reports.commercialSummary", { defaultValue: "Bilan commercial — récapitulatif" })}</title>
          <style>
            body { font-family: 'Manrope', 'Segoe UI', sans-serif; color: #101828; margin: 24px; font-size: 9px; }
            .print-header { display: flex; justify-content: space-between; align-items: center; gap: 16px; border-bottom: 2px solid #F2F4F7; padding-bottom: 12px; margin-bottom: 14px; }
            .logo-section { display: flex; align-items: center; gap: 12px; }
            .logo-section img { height: 40px; width: auto; object-fit: contain; }
            .brand-name { color: #245A83; font-size: 14px; font-weight: 900; }
            .company-name { color: #667085; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; }
            .title-section { text-align: right; }
            h1 { font-size: 16px; margin: 0 0 6px; }
            p { color: #667085; margin: 3px 0; }
            table { width: 100%; border-collapse: collapse; font-size: 8px; }
            th, td { border: 1px solid #D0D5DD; padding: 5px; text-align: left; }
            th { background: #F9FAFB; text-transform: uppercase; font-size: 7px; }
            .commune-name { vertical-align: middle; font-weight: 700; white-space: nowrap; }
            .numeric { text-align: right; white-space: nowrap; }
            .subtotal { border-top: 2px solid #245A83; background-color: #EFF6FA; color: #245A83; font-weight: 700; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            .grand-total { border-top: 2px solid #173F5B; background-color: #245A83; color: #fff; font-weight: 900; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
            tr { page-break-inside: avoid; }
            @page { size: A4 landscape; margin: 10mm; }
            @media print {
              body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
              .subtotal { background-color: #EFF6FA !important; }
              .grand-total { background-color: #245A83 !important; color: #fff !important; }
              tr { page-break-inside: avoid; }
            }
          </style>
        </head>
        <body>
          <div class="print-header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="Logo ADE">
              <div>
                <div class="brand-name">${t("reports.hydropilot", { defaultValue: "HydroPilot" })}</div>
                <div class="company-name">${t("reports.algerianWaterCompany", { defaultValue: "Algérienne Des Eaux" })}</div>
              </div>
            </div>
            <div class="title-section">
              <h1>${t("reports.cutsAndRestorations", { defaultValue: "Répartition des Coupures & Rétablissements" })}</h1>
              <p>${t("reports.communeCount", { defaultValue: "{{count}} commune(s)", count: communeGroups.length })}</p>
              <p>${period} · ${t("reports.editedOn", { defaultValue: "Édité le" })} ${new Date().toLocaleDateString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</p>
            </div>
          </div>
          <table>
            <thead><tr><th>${t("reports.commune", { defaultValue: "Commune" })}</th><th>${t("reports.subscriberType", { defaultValue: "Type d’abonné" })}</th><th class="numeric">${t("reports.numberShort", { defaultValue: "Nbr" })}</th><th class="numeric">${t("reports.debts", { defaultValue: "Créances" })}</th><th class="numeric">${t("reports.numberShort", { defaultValue: "Nbr" })}</th><th class="numeric">${t("reports.payment", { defaultValue: "Règlement" })}</th></tr></thead>
            <tbody>${rows}<tr class="grand-total"><td colspan="2">${t("reports.grandTotal", { defaultValue: "Total général" })}</td><td class="numeric">${Number(data?.total_subscriber_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(totalCreance))}</td><td class="numeric">${Number(data?.total_paid_with_cut_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}</td><td class="numeric">${cell(formatAmount(Number(data?.total_paid_with_cut_amount || 0)))}</td></tr></tbody>
          </table>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>`);
    printWindow.document.close();
  };

  const formatInvoicePeriod = (invoice: any) => {
    const rawDate = String(invoice.DATFACT || '').trim();
    const match = rawDate.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
    if (!match) return rawDate || '—';
    const [, year, month] = match;
    if (Number(invoice.PERIODE) === 3) {
      const quarterByMonth: Record<string, string> = {
        '03': '1er Trim',
        '06': '2ème Trim',
        '09': '3ème Trim',
        '12': '4ème Trim',
      };
      if (quarterByMonth[month]) return `${quarterByMonth[month]} ${year}`;
    }
    return `${month}-${year}`;
  };
  const formatInvoiceDate = (value: unknown) => {
    const rawDate = String(value ?? '').trim();
    const match = rawDate.match(/^(\d{4})-?(\d{2})-?(\d{2})$/);
    if (!match || rawDate === '00000000' || rawDate === '19000101') return '—';
    return `${match[3]}/${match[2]}/${match[1]}`;
  };
  const formatInvoiceAmount = (value: unknown) =>
    `${Number(value || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}\u00A0DA`;
  const isInvoicePaid = (invoice: any) => {
    const paymentDate = String(invoice.DATREG || '').trim();
    return paymentDate !== '' && paymentDate !== '00000000' && paymentDate !== '19000101';
  };

  if (selectedSubscriber) {
    const sortedSubscriberInvoices = [...subscriberInvoices].sort((a, b) =>
      String(a.DATFACT || '').localeCompare(String(b.DATFACT || ''))
    );
    const receivableTotal = sortedSubscriberInvoices.reduce(
      (total, invoice) => total + (Number(invoice.creance) || 0),
      0
    );
    const paidInPeriodTotal = sortedSubscriberInvoices.reduce(
      (total, invoice) => total + (Number(invoice.paid_amount_in_period) || 0),
      0
    );
    const paidOutsidePeriodTotal = sortedSubscriberInvoices.reduce(
      (total, invoice) => total + (Number(invoice.paid_amount_outside_period) || 0),
      0
    );

    return (
      <section className="space-y-5 rounded-2xl border border-[#E4E7EC] bg-white p-4 shadow-sm sm:p-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2F4F7] pb-4">
          <div>
            <h3 className="text-lg font-black text-[#101828]">{t("reports.subscriberDebts", { defaultValue: "Créances de l’abonné" })}</h3>
            <p className="mt-1 text-sm text-[#667085]">
              {t("reports.tour", { defaultValue: "Tournée" })} : {selectedSubscriber.tournee || '—'} · {t("reports.unpaidDebtsAsOf", { defaultValue: "Créances impayées au" })} {formatDate(selectedSubscriber.datfact)}
            </p>
          </div>
          <BackButton onClick={() => setSelectedSubscriber(null)} className="mb-0 shrink-0">
            {t("reports.backToReport", { defaultValue: "Retour au bilan" })}
          </BackButton>
        </header>

        {!subscriberInvoicesLoading && !subscriberInvoicesError && (
          <div className="grid grid-cols-1 gap-3 border-b border-[#E4E7EC] pb-4 sm:grid-cols-4">
            <div>
              <span className="block text-xs font-semibold text-[#667085]">{t("reports.debtsAsOf", { defaultValue: "Créances au" })} {formatDate(selectedSubscriber.datfact)}</span>
              <strong className="text-lg font-black tabular-nums text-[#245A83]">{formatInvoiceAmount(receivableTotal)}</strong>
            </div>
            <div>
              <span className="block text-xs font-semibold text-[#667085]">{t("reports.paymentsInPeriod", { defaultValue: "Règlements dans la période" })}</span>
              <strong className="text-lg font-black tabular-nums text-[#245A83]">{formatInvoiceAmount(paidInPeriodTotal)}</strong>
            </div>
            <div>
              <span className="block text-xs font-semibold text-[#667085]">{t("reports.paymentsOutsidePeriod", { defaultValue: "Règlements hors période" })}</span>
              <strong className="text-lg font-black tabular-nums text-emerald-700">{formatInvoiceAmount(paidOutsidePeriodTotal)}</strong>
            </div>
            <div>
              <span className="block text-xs font-semibold text-[#667085]">{t("reports.paymentRate", { defaultValue: "Taux de règlement" })}</span>
              <strong className="text-lg font-black tabular-nums text-[#475467]">
                {formatPaymentRate(paidInPeriodTotal + paidOutsidePeriodTotal, receivableTotal)}
              </strong>
            </div>
          </div>
        )}

        {subscriberInvoicesLoading ? (
          <p role="status" className="py-10 text-center text-sm font-semibold text-[#667085]">{t("reports.loadingInvoices", { defaultValue: "Chargement des factures…" })}</p>
        ) : subscriberInvoicesError ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{subscriberInvoicesError}</p>
        ) : (
          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-xs font-black uppercase text-[#475467]">
                  <th className="px-4 py-3">{t("reports.subscriberNumber", { defaultValue: "N° abonné" })}</th>
                  <th className="px-4 py-3">{t("reports.nameCompany", { defaultValue: "Nom / raison sociale" })}</th>
                  <th className="px-4 py-3">{t("reports.address", { defaultValue: "Adresse" })}</th>
                  <th className="px-4 py-3">{t("reports.block", { defaultValue: "Bloc" })}</th>
                  <th className="px-4 py-3">{t("reports.ndom", { defaultValue: "Ndom" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.debt", { defaultValue: "Créance" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.settledDebt", { defaultValue: "Créance réglée" })}</th>
                  <th className="px-4 py-3">{t("reports.paymentDate", { defaultValue: "Date de règlement" })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F7]">
                {sortedSubscriberInvoices.map((invoice, index) => {
                  const paid = isInvoicePaid(invoice);
                  return (
                    <tr key={`${invoice.DATFACT}-${invoice.TYPE}-${index}`} className="hover:bg-[#F9FAFB]">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[#475467]">{selectedSubscriber.numab || '—'}</td>
                      <td className="min-w-48 px-4 py-3 font-semibold text-[#101828]">{selectedSubscriber.raisonSociale || selectedSubscriber.raison_sociale || selectedSubscriber.name || '—'}</td>
                      <td className="min-w-48 px-4 py-3 text-[#475467]">{selectedSubscriber.address || '—'}</td>
                      <td className="px-4 py-3 text-[#475467]">{selectedSubscriber.bloc || '—'}</td>
                      <td className="px-4 py-3 text-[#475467]">{selectedSubscriber.ndom || '—'}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-[#101828]">
                        <span className="block text-xs font-medium text-[#667085]">{formatInvoicePeriod(invoice)}</span>
                        {formatInvoiceAmount(invoice.creance)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">{formatInvoiceAmount(invoice.paid_amount)}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-[#475467]">{paid ? formatInvoiceDate(invoice.DATREG) : '—'}</td>
                    </tr>
                  );
                })}
                {sortedSubscriberInvoices.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-[#667085]">{t("reports.noInvoicesForSubscriber", { defaultValue: "Aucune facture trouvée pour cet abonné." })}</td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="space-y-5 rounded-2xl border border-[#E4E7EC] bg-white p-5 shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-xl font-black text-[#101828]">{t("reports.cutsAndRestorations", { defaultValue: "Répartition des Coupures & Rétablissements" })}</h3>
          <p className="mt-1 text-sm text-[#667085]">
            {t("reports.debtExcludingCutFees", { defaultValue: "Créance hors frais de coupure de la période, incluant les factures réglées pendant le mois de fin ou le suivant." })}
            {" "}{t("reports.previousCutExplanation", { defaultValue: "Les coupures antérieures réglées dans la période sont affichées en violet, sans être comptées dans les créances ni les coupures de la période." })}
          </p>
        </div>
        <button
          type="button"
          onClick={handlePrintSummary}
          className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-bold text-[#344054] transition-colors hover:bg-[#F9FAFB]"
          title={t("reports.printSummaryTable", { defaultValue: "Imprimer le tableau récapitulatif" })}
        >
          <Printer size={15} />
          {t("reports.printTable", { defaultValue: "Imprimer le tableau" })}
        </button>
      </header>

      <div className="flex flex-wrap gap-3 text-xs font-medium text-[#667085]">
        {startDate && <span>Du {formatDate(startDate)}</span>}
        {endDate && <span>Au {formatDate(endDate)}</span>}
        {!startDate && !endDate && <span>{t("reports.allDates", { defaultValue: "Toutes les dates" })}</span>}
      </div>

      {groups.length > 0 || previousCutSettlements.length > 0 ? (
        <>
          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-xs font-black uppercase tracking-wide text-[#475467]">
                  <th className="px-4 py-3">{t("reports.commune", { defaultValue: "Commune" })}</th>
                  <th className="px-4 py-3">{t("reports.subscriberType", { defaultValue: "Type d’abonné" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.numberShort", { defaultValue: "Nbr" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.debts", { defaultValue: "Créances" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.numberShort", { defaultValue: "Nbr" })}</th>
                  <th className="px-4 py-3 text-right">{t("reports.payment", { defaultValue: "Règlement" })}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F7]">
                {communeGroups.flatMap((communeGroup: any) => {
                  const communeSummary = summarizeCommune(communeGroup);
                  return [
                    ...communeGroup.groups.map((group: any, index: number) => (
                      <tr key={`${group.commune_id}-${group.subscriber_type}`} className="hover:bg-[#F9FAFB]">
                        {index === 0 && (
                          <td
                            rowSpan={communeGroup.groups.length}
                            className="px-4 py-3 align-middle font-semibold text-[#101828]"
                          >
                            {group.commune}
                          </td>
                        )}
                        <td className="px-4 py-3 text-[#475467]">{group.subscriber_type}</td>
                        <td className="px-4 py-3 text-right font-black tabular-nums text-[#245A83]">
                          {Number(group.count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#101828]">
                          {formatAmount(
                            (Array.isArray(group.subscribers) ? group.subscribers : [])
                              .reduce((total: number, subscriber: any) => total + Number(subscriber.creance || 0), 0)
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#101828]">
                          {Number(group.paid_with_cut_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-[#101828]">
                          {formatAmount(Number(group.paid_with_cut_amount || 0))}
                        </td>
                      </tr>
                    )),
                    <tr key={`subtotal-${communeGroup.commune_id}`} className="border-t-2 border-[#245A83] bg-[#EFF6FA] font-bold text-[#245A83] dark:border-sky-700 dark:bg-slate-800 dark:text-sky-200">
                      <td colSpan={2} className="px-4 py-3">Sous-total {communeGroup.commune}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {communeSummary.count.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatAmount(communeSummary.creance)}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {communeSummary.paidCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatAmount(communeSummary.paidAmount)}
                      </td>
                    </tr>,
                  ];
                })}
                <tr className="grand-total-row border-t-2 border-[#173F5B] bg-[#245A83] font-black text-white dark:border-slate-700 dark:bg-slate-950">
                  <td className="px-4 py-3" colSpan={2}>{t("reports.grandTotal", { defaultValue: "Total général" })}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-white">
                    {Number(data?.total_subscriber_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-white">
                    {formatAmount(
                      groups.reduce((total: number, group: any) =>
                        total + (Array.isArray(group.subscribers) ? group.subscribers : [])
                          .reduce((groupTotal: number, subscriber: any) => groupTotal + Number(subscriber.creance || 0), 0), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-white">
                    {Number(data?.total_paid_with_cut_count || 0).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-white">
                    {formatAmount(Number(data?.total_paid_with_cut_amount || 0))}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4">
            <button
              type="button"
              onClick={handlePrintSelectedSubscribers}
              disabled={selectedSubscriberRows.length === 0}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#245A83] px-4 text-sm font-bold text-white transition-colors hover:bg-[#1F4D70] disabled:cursor-not-allowed disabled:opacity-50"
              title={selectedSubscriberRows.length > 0 ? t("reports.printSelectedSubscribers", { defaultValue: "Imprimer les abonnés sélectionnés" }) : t("reports.selectAtLeastOneSubscriber", { defaultValue: "Sélectionnez au moins un abonné" })}
            >
              <Printer size={15} />
              {t("reports.printSelection", { defaultValue: "Imprimer la sélection" })} ({selectedSubscriberRows.length})
            </button>
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs font-semibold text-[#475467]">
              {t("reports.searchSubscriber", { defaultValue: "Rechercher un abonné" })}
              <span className="relative block">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#98A2B3]" aria-hidden="true" />
                <input
                  type="search"
                  value={subscriberSearch}
                  onChange={(event) => {
                    setSubscriberSearch(event.target.value);
                    setPage(1);
                  }}
                  placeholder={t("reports.subscriberSearchPlaceholder", { defaultValue: "Code, nom, prénom ou raison sociale" })}
                  className="h-10 w-full rounded-lg border border-[#D0D5DD] bg-white pl-9 pr-3 text-sm font-normal text-[#101828] placeholder:text-[#98A2B3]"
                />
              </span>
            </label>
            <label className="flex min-w-44 flex-col gap-1 text-xs font-semibold text-[#475467]">
              {t("reports.commune", { defaultValue: "Commune" })}
              <select
                value={communeFilter}
                onChange={(event) => {
                  setCommuneFilter(event.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-normal text-[#101828]"
              >
                <option value="">{t("reports.allCommunes", { defaultValue: "Toutes les communes" })}</option>
                {communeOptions.map((commune) => <option key={commune} value={commune}>{commune}</option>)}
              </select>
            </label>
            <label className="flex min-w-44 flex-col gap-1 text-xs font-semibold text-[#475467]">
              {t("reports.subscriberType", { defaultValue: "Type d’abonné" })}
              <select
                value={typeFilter}
                onChange={(event) => {
                  setTypeFilter(event.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-normal text-[#101828]"
              >
                <option value="">{t("reports.allSubscriberTypes", { defaultValue: "Tous les types" })}</option>
                {typeOptions.map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
            </label>
            <label className="flex min-w-44 flex-col gap-1 text-xs font-semibold text-[#475467]">
              {t("reports.tour", { defaultValue: "Tournée" })}
              <select
                value={tourneeFilter}
                onChange={(event) => {
                  setTourneeFilter(event.target.value);
                  setPage(1);
                }}
                className="h-10 rounded-lg border border-[#D0D5DD] bg-white px-3 text-sm font-normal text-[#101828]"
              >
                <option value="">{t("reports.allTours", { defaultValue: "Toutes les tournées" })}</option>
                {tourneeOptions.map((tournee) => <option key={tournee} value={tournee}>{tournee}</option>)}
              </select>
            </label>
            <label className="flex min-w-56 flex-col gap-1 text-xs font-semibold text-[#475467]">
              {t("reports.paymentStatus", { defaultValue: "Statut de règlement" })}
              <span className="flex items-center gap-2">
                <select
                  value={paymentFilter}
                  onChange={(event) => {
                    const selectedOption = paymentFilterOptions.find(
                      (option) => option.value === event.target.value
                    );
                    if (selectedOption) {
                      setPaymentFilter(selectedOption.value);
                      setPage(1);
                    }
                  }}
                  className={`h-10 min-w-0 flex-1 rounded-lg border bg-white px-3 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#245A83] ${
                    paymentFilter === 'unpaid'
                      ? 'border-rose-200 text-rose-700'
                      : paymentFilter === 'in_period'
                        ? 'border-emerald-200 text-emerald-800'
                        : paymentFilter === 'outside_period'
                          ? 'border-amber-300 text-amber-800'
                          : paymentFilter === 'previous_cut_settled'
                            ? 'border-violet-300 text-violet-800'
                          : 'border-[#D0D5DD] text-[#101828]'
                  }`}
                >
                  {paymentFilterOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label} ({option.count.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")})
                    </option>
                  ))}
                </select>
                <span
                  aria-live="polite"
                  className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-2 text-xs font-bold tabular-nums ${
                    paymentFilter === 'unpaid'
                      ? 'bg-rose-50 text-rose-700'
                      : paymentFilter === 'in_period'
                        ? 'bg-emerald-50 text-emerald-800'
                        : paymentFilter === 'outside_period'
                          ? 'bg-amber-50 text-amber-800'
                          : paymentFilter === 'previous_cut_settled'
                            ? 'bg-violet-50 text-violet-800'
                          : 'bg-[#F2F4F7] text-[#667085]'
                  }`}
                >
                  {activePaymentFilter.count.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                </span>
              </span>
            </label>
            <button
              type="button"
              onClick={() => {
                setCommuneFilter('');
                setTypeFilter('');
                setTourneeFilter('');
                setSubscriberSearch('');
                setPaymentFilter('all');
                setPage(1);
              }}
              className="h-10 rounded-lg px-3 text-sm font-semibold text-[#475467] hover:bg-white"
            >
              Effacer les filtres
            </button>
            <span className="ml-auto pb-2 text-xs text-[#667085]">
              {filteredInvoices.length > 0
                ? `${((currentPage - 1) * PAGE_SIZE + 1).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}-${Math.min(currentPage * PAGE_SIZE, filteredInvoices.length).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")} sur ${filteredInvoices.length.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")} facture(s)`
                : '0 facture'}
            </span>
          </div>

          <div className="table-scroll overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E4E7EC] bg-[#F9FAFB] text-xs font-black uppercase tracking-wide text-[#475467]">
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={t("reports.selectAllFilteredSubscribers", { defaultValue: "Sélectionner tous les abonnés filtrés, toutes pages confondues" })}
                      checked={allFilteredSubscribersSelected}
                      disabled={filteredSubscriberIds.length === 0}
                      onChange={toggleFilteredSubscribersSelection}
                      className="h-4 w-4 cursor-pointer accent-[#245A83] disabled:cursor-not-allowed"
                    />
                  </th>
                  {sortableHeader('N°', 'order', 'right')}
                  {sortableHeader(t("reports.commune", { defaultValue: "Commune" }), 'commune')}
                  {sortableHeader(t("reports.subscriberType", { defaultValue: 'Type d’abonné' }), 'subscriberType')}
                  {sortableHeader(t("reports.tour", { defaultValue: 'Tournée' }), 'tournee')}
                  {sortableHeader(t("reports.subscriberNumber", { defaultValue: 'N° abonné' }), 'numab')}
                  {sortableHeader(t("reports.nameCompany", { defaultValue: "Nom / raison sociale" }), 'name')}
                  {sortableHeader(t("reports.address", { defaultValue: "Adresse" }), 'address')}
                  {sortableHeader(t("reports.block", { defaultValue: "Bloc" }), 'bloc')}
                  {sortableHeader(t("reports.ndom", { defaultValue: "Ndom" }), 'ndom')}
                  {sortableHeader(t("reports.debt", { defaultValue: 'Créance' }), 'creance', 'right')}
                  {sortableHeader(t("reports.settledDebt", { defaultValue: 'Créance réglée' }), 'paidAmount', 'right')}
                  {sortableHeader(t("reports.paymentRate", { defaultValue: 'Taux réglé' }), 'paymentRate', 'right')}
                  {sortableHeader(t("reports.paymentDate", { defaultValue: 'Date de règlement' }), 'paidDate')}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2F4F7]">
                {pageInvoices.map((invoice: any, index: number) => (
                  <tr
                    key={invoice.id}
                    onClick={() => setSelectedSubscriber(invoice)}
                    onKeyDown={(event) => {
                      if (event.target instanceof HTMLInputElement) return;
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setSelectedSubscriber(invoice);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className={invoice.settledPreviousCut
                      ? 'cursor-pointer bg-violet-50 text-violet-950 hover:bg-violet-100 focus-visible:outline-2 focus-visible:outline-[#245A83]'
                      : 'cursor-pointer hover:bg-[#F9FAFB] focus-visible:outline-2 focus-visible:outline-[#245A83]'}
                  >
                    <td className="px-3 py-3 text-center" onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Sélectionner l’abonné ${invoice.numab}`}
                        checked={selectedSubscribers.has(String(invoice.numab))}
                        onChange={() => toggleSubscriberSelection(String(invoice.numab))}
                        className="h-4 w-4 cursor-pointer accent-[#245A83]"
                      />
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#475467]">
                      {(currentPage - 1) * PAGE_SIZE + index + 1}
                    </td>
                    <td className="px-4 py-3 font-semibold text-[#101828]">{invoice.commune}</td>
                    <td className="px-4 py-3 text-[#475467]">{invoice.subscriberType}</td>
                    <td className="px-4 py-3 text-[#475467]">{invoice.tournee || '—'}</td>
                    <td className="px-4 py-3 font-mono text-[#475467]">{invoice.numab}</td>
                    <td className="px-4 py-3 text-[#101828]">{invoice.name}</td>
                    <td className="px-4 py-3 text-[#475467]">{invoice.address || '—'}</td>
                    <td className="px-4 py-3 text-[#475467]">{invoice.bloc || '—'}</td>
                    <td className="px-4 py-3 text-[#475467]">{invoice.ndom || '—'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right font-semibold tabular-nums text-[#101828]">{formatAmount(invoice.creance)}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right font-bold tabular-nums text-[#101828]">
                      {invoice.settledPreviousCut && (
                        <span className="mb-1 block text-xs font-black text-violet-700">
                          {t("reports.previousCutSettled", { defaultValue: "Coupure antérieure réglée" })}
                        </span>
                      )}
                      <span className={Number(invoice.paidAmountOutsidePeriod || 0) > 0 && Number(invoice.paidAmountInPeriod || 0) === 0 ? 'text-emerald-700' : ''}>
                        {formatAmount(invoice.paidAmount)}
                      </span>
                      {Number(invoice.paidAmountOutsidePeriod || 0) > 0 && Number(invoice.paidAmountInPeriod || 0) > 0 && (
                        <span className="mt-1 block text-xs font-semibold text-emerald-700">
                          {t("reports.includingOutsidePeriod", { defaultValue: "Dont hors période :" })} {formatAmount(invoice.paidAmountOutsidePeriod)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right font-semibold tabular-nums text-[#475467]">
                      {formatPaymentRate(Number(invoice.paidAmount || 0), Number(invoice.creance || 0))}
                    </td>
                    <td className="px-4 py-3 text-[#475467]">{formatDate(invoice.paidDate)}</td>
                  </tr>
                ))}
                {filteredInvoices.length === 0 && (
                  <tr>
                    <td colSpan={14} className="px-4 py-8 text-center text-sm text-[#667085]">
                      {t("reports.noInvoicesForFilters", { defaultValue: "Aucune facture ne correspond aux filtres sélectionnés." })}
                    </td>
                  </tr>
                )}
              </tbody>
              {filteredInvoices.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-[#D0D5DD] bg-[#F9FAFB] font-black">
                    <td colSpan={5} className="px-4 py-3">{t("reports.grandTotal", { defaultValue: "Total général" })}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#101828]">
                      {filteredSubscriberCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                    </td>
                    <td colSpan={4} className="px-4 py-3">{t("reports.cutSubscribersInPeriod", { defaultValue: "abonné(s) coupé(s) dans la période" })}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-[#101828]">
                      {formatAmount(filteredCreanceTotal)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-[#101828]">
                      {formatAmount(filteredPaidAmountTotal)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-[#101828]">
                      {formatPaymentRate(filteredPaidAmountTotal, filteredCreanceTotal)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#101828]">—</td>
                  </tr>
                  <tr className="border-t border-[#D0D5DD] bg-emerald-50 font-bold">
                    <td colSpan={5} className="px-4 py-3 text-emerald-800">{t("reports.paymentsOutsidePeriod", { defaultValue: "Règlements hors période" })}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-800">
                      {outOfRangePaidSubscriberCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                    </td>
                    <td colSpan={5} className="px-4 py-3 text-emerald-800">{t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-emerald-800">
                      {formatAmount(outOfRangePaidTotal)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-emerald-800">
                      {formatPaymentRate(outOfRangePaidTotal, filteredCreanceTotal)}
                    </td>
                    <td className="px-4 py-3">—</td>
                  </tr>
                  <tr className="border-t border-[#D0D5DD] bg-blue-50 font-bold">
                    <td colSpan={5} className="px-4 py-3 text-[#245A83]">{t("reports.paymentsInPeriod", { defaultValue: "Règlements dans la période" })}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#245A83]">
                      {inRangePaidSubscriberCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                    </td>
                    <td colSpan={5} className="px-4 py-3 text-[#245A83]">{t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-[#245A83]">
                      {formatAmount(inRangePaidTotal)}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums text-[#245A83]">
                      {formatPaymentRate(inRangePaidTotal, filteredCreanceTotal)}
                    </td>
                    <td className="px-4 py-3">—</td>
                  </tr>
                  {previousCutSettlementCount > 0 && (
                    <tr className="border-t-2 border-violet-200 bg-violet-50 font-black text-violet-800">
                      <td colSpan={5} className="px-4 py-3">{t("reports.previousCutsSettled", { defaultValue: "Coupures antérieures réglées" })}</td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {previousCutSettlementCount.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR")}
                      </td>
                      <td colSpan={5} className="px-4 py-3">{t("reports.affectedSubscriberCount", { defaultValue: "abonné(s) concerné(s)" })}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-right tabular-nums">
                        {formatAmount(previousCutSettlementTotal)}
                      </td>
                      <td className="px-4 py-3">—</td>
                      <td className="px-4 py-3">—</td>
                    </tr>
                  )}
                </tfoot>
              )}
            </table>
          </div>
          {pageCount > 1 && (
            <nav
              aria-label={t("reports.paymentTablePagination", { defaultValue: "Pagination du tableau des règlements" })}
              className="pagination-footer border-t border-[#F2F4F7] px-2 py-4"
            >
              <span className="text-xs font-medium text-[#667085]">
                {t("reports.paginationResults", { defaultValue: "Page {{page}} / {{pages}} · {{count}} résultats", page: currentPage, pages: pageCount, count: filteredInvoices.length.toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR") })}
              </span>
              <div className="pagination-controls">
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={currentPage === 1}
                  className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-bold text-[#475467] hover:border-[#D0D5DD] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ← {t("reports.previous", { defaultValue: "Préc." })}
                </button>
                {Array.from({ length: Math.min(5, pageCount) }, (_, index) => {
                  let pageNumber: number;
                  if (pageCount <= 5) pageNumber = index + 1;
                  else if (currentPage <= 3) pageNumber = index + 1;
                  else if (currentPage >= pageCount - 2) pageNumber = pageCount - 4 + index;
                  else pageNumber = currentPage - 2 + index;
                  return (
                    <button
                      key={pageNumber}
                      type="button"
                      aria-current={pageNumber === currentPage ? 'page' : undefined}
                      onClick={() => setPage(pageNumber)}
                      className={`h-8 w-8 rounded-lg text-xs font-bold transition-all ${
                        pageNumber === currentPage
                          ? 'bg-[#245A83] text-white shadow-sm'
                          : 'border border-[#E4E7EC] bg-white text-[#475467] hover:border-[#D0D5DD]'
                      }`}
                    >
                      {pageNumber}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
                  disabled={currentPage === pageCount}
                  className="rounded-lg border border-[#D0D5DD] bg-white px-3 py-1.5 text-xs font-bold text-[#475467] hover:border-[#D0D5DD] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {t("reports.next", { defaultValue: "Suiv." })} →
                </button>
              </div>
            </nav>
          )}
          <section className="space-y-4 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] p-4 sm:p-5 dark:border-slate-700 dark:bg-slate-900">
            <header>
              <h4 className="text-sm font-black text-[#101828] dark:text-slate-100">{t("reports.cutsDebtsPayments", { defaultValue: "Coupures, créances et règlements" })}</h4>
              <p className="mt-1 text-xs text-[#667085] dark:text-slate-400">
                {t("reports.amountsAndSubscribersInPeriod", { defaultValue: "Montants en DA et nombre d’abonnés pour la période sélectionnée." })}
              </p>
            </header>
            <div className="h-[320px] w-full" role="img" aria-label={t("reports.debtsPaymentsChartByPeriod", { defaultValue: "Graphique des créances et règlements par période" })}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 12, right: 12, bottom: 8, left: 8 }}>
                  <CartesianGrid stroke="#E4E7EC" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="category" tick={{ fill: '#667085', fontSize: 11 }} axisLine={{ stroke: '#D0D5DD' }} tickLine={false} />
                  <YAxis
                    yAxisId="amount"
                    tick={{ fill: '#667085', fontSize: 11 }}
                    tickFormatter={(value: number) => new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(value)}
                    axisLine={false}
                    tickLine={false}
                    width={56}
                  />
                  <YAxis
                    yAxisId="count"
                    orientation="right"
                    tick={{ fill: '#B45309', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                    width={38}
                  />
                  <Tooltip
                    labelFormatter={(_label: unknown, payload: readonly any[]) =>
                      `${payload?.[0]?.payload?.label || String(_label)} · ${t("reports.filteredDebts", { defaultValue: "Créances filtrées" })} : ${formatAmount(chartReceivableTotal)}\u00A0DA`
                    }
                    formatter={(value: TooltipValueType | undefined, name: string | number | undefined) => [
                      name === 'Abonnés'
                        ? t("reports.subscriberCount", { defaultValue: "{{count}} abonné(s)", count: Number(value).toLocaleString(i18n.language.startsWith("ar") ? "ar-DZ" : "fr-FR") })
                        : `${formatAmount(Number(value))}\u00A0DA`,
                      name ?? '',
                    ]}
                    contentStyle={{ borderRadius: 8, borderColor: '#D0D5DD', fontSize: 12 }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12, cursor: 'pointer' }} />
                  <Bar yAxisId="amount" dataKey="paidInPeriod" name={t("reports.settledInPeriod", { defaultValue: "Réglées période" })} fill="#3B82F6" stackId="amount" maxBarSize={68}>
                    <LabelList dataKey="paidInPeriodRate" position="center" fill="#FFFFFF" fontSize={10} fontWeight={700} />
                  </Bar>
                  <Bar yAxisId="amount" dataKey="paidOutsidePeriod" name={t("reports.outsidePeriod", { defaultValue: "Hors période" })} fill="#059669" stackId="amount" maxBarSize={68} radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="paidOutsidePeriodRate" position="center" fill="#FFFFFF" fontSize={10} fontWeight={700} />
                  </Bar>
                  <Bar yAxisId="amount" dataKey="remainingAmount" name={t("reports.remainingToPay", { defaultValue: "Reste à régler" })} fill="#B42318" stackId="amount" maxBarSize={68} radius={[4, 4, 0, 0]}>
                    <LabelList dataKey="remainingRate" position="center" fill="#FFFFFF" fontSize={10} fontWeight={700} />
                  </Bar>
                  <Bar yAxisId="amount" dataKey="previousCutAmount" name={t("reports.previousSettled", { defaultValue: "Antérieures réglées" })} fill="#7C3AED" stackId="amount" maxBarSize={68} radius={[4, 4, 0, 0]} />
                  <Line yAxisId="count" type="monotone" dataKey="count" name={t("reports.subscribers", { defaultValue: "Abonnés" })} stroke="#D97706" strokeWidth={2.5} dot={{ r: 4, fill: '#D97706' }} activeDot={{ r: 6 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </section>
        </>
      ) : (
        <p className="rounded-xl border border-dashed border-[#E4E7EC] bg-[#F8FAFC] p-6 text-center text-sm text-[#667085]">
          {t("reports.noType7Invoices", { defaultValue: "Aucune facture de type 7 / sous-classe 0005 pour le centre et la période sélectionnés." })}
        </p>
      )}
    </section>
  );
}
