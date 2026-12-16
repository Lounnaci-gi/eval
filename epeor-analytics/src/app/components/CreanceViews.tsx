"use client";

import { useEffect, useState, useRef, Fragment } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight, Search, Printer, MapPin, Calendar, Database,
} from "lucide-react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  RadialBarChart, RadialBar, PolarAngleAxis, ReferenceLine,
} from "recharts";
import { apiUrlObject } from "../lib/api";
import {
  ChartContainer, formatDate, formatPeriodLabel as formatExactPeriodLabel, appendSecteurParam, showAlert,
} from "./utils";
import { FrenchDateInput } from "./ui";
import { useCurtainStep } from "../hooks/useCurtainStep";
import { printHtmlInIframe } from "../../lib/escape";

const FINANCIAL_CALC_STEPS = [
  "Indexation des factures",
  "Comptage des abonnés actifs",
  "Comptage des abonnés au forfait",
  "Détection des abonnés sans compteur",
  "Détection des abonnés résiliés",
  "Consolidation des statuts d'abonnement",
  "Agrégation des indicateurs financiers",
  "Mise en forme des résultats",
  "Calcul de l'historique financier",
  "Ventilation détaillée des créances",
];

export function CreanceDetailView({
  creanceData, setCreanceData, ventilationData, setVentilationData, lastVentDate, setLastVentDate,
  ventilationFilter, setVentilationFilter, onNavigateToRepartition, onNavigateToVentilation,
  onCalcDateChange, selectedSecteur = '', sectors = [], calcDateRange = { start: '', end: '' }
}: any) {
  const { t, i18n } = useTranslation();

  const data = creanceData;
  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : null;
  const historyPerimeter = secteurLabel
    ? ` — ${t('financialReport.center', { name: secteurLabel })}`
    : ` — ${t('financialReport.allUnit')}`;
  const setData = setCreanceData;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dateRange, setDateRange] = useState({ start: '', end: '' });
  const [filterYear, setFilterYear] = useState(new Date().getFullYear().toString());
  const [filterPeriod, setFilterPeriod] = useState('all');
  const [calcProgress, setCalcProgress] = useState(0);
  const [calcProcessed, setCalcProcessed] = useState(0);
  const [calcTotal, setCalcTotal] = useState(0);
  const [calcStep, setCalcStep] = useState("");
  const [calcStepIndex, setCalcStepIndex] = useState(0);
  const [calcSteps, setCalcSteps] = useState<string[]>(FINANCIAL_CALC_STEPS);
  const [categoryCounts, setCategoryCounts] = useState<{ id: string; label: string; value: number }[]>([]);
  const [categoryCountsLoading, setCategoryCountsLoading] = useState(false);
  const [categoryCountsPeriod, setCategoryCountsPeriod] = useState('');
  const [periodSubscriberTotal, setPeriodSubscriberTotal] = useState<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const progressPollControllerRef = useRef<AbortController | null>(null);
  const [activeHistoryMetric, setActiveHistoryMetric] = useState<'creance' | 'ca' | 'encaissement' | 'ca_recouvre' | 'reste_ca_eau' | 'objectif' | 'tableau'>('creance');
  const [showRevenueBackground, setShowRevenueBackground] = useState(true);

  const [histType, setHistType] = useState<'monthly_12' | 'years' | 'months' | 'days'>('monthly_12');
  const [histStartYear, setHistStartYear] = useState('2015');
  const [histEndYear, setHistEndYear] = useState(new Date().getFullYear().toString());
  const [histStartMonth, setHistStartMonth] = useState('01');
  const [histEndMonth, setHistEndMonth] = useState('12');
  const [histStartDate, setHistStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [histEndDate, setHistEndDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const requestedCalcStepName =
    calcStep || calcSteps[Math.min(calcStepIndex, calcSteps.length - 1)] || t('financialReport.preparing');
  const { displayedStep: displayedCalcStep, phase: calcStepCurtain } =
    useCurtainStep(calcStepIndex, requestedCalcStepName);
  const displayedCalcStepIndex = FINANCIAL_CALC_STEPS.indexOf(displayedCalcStep.name);
  const calcStepStatusKeys: Record<string, string> = {
    "Préparation du calcul...": "financialReport.preparing",
    "Suivi du calcul interrompu.": "financialReport.trackingInterrupted",
    "Calcul annulé.": "financialReport.cancelled",
    "Annulation en cours...": "financialReport.cancelCalculation",
  };
  const translatedCalcStep = displayedCalcStepIndex >= 0
    ? t(`financialReport.step${displayedCalcStepIndex + 1}`)
    : calcStepStatusKeys[displayedCalcStep.name]
      ? t(calcStepStatusKeys[displayedCalcStep.name])
      : displayedCalcStep.name;

  const formatMonthFr = (m: string) => {
    return t(`months.${Number(m)}`, { defaultValue: m });
  };

  const formatPeriodLabel = (start: string, end: string) => {
    if (!start && !end) return t('financialReport.periodCalculated');
    if (start && end && start === end) {
      return `${formatMonthFr(start.slice(4, 6))} ${start.slice(0, 4)}`;
    }
    if (start && end) {
      return `${formatMonthFr(start.slice(4, 6))} ${start.slice(0, 4)} → ${formatMonthFr(end.slice(4, 6))} ${end.slice(0, 4)}`;
    }
    if (end) {
      return t('financialReport.periodUntil', { period: `${formatMonthFr(end.slice(4, 6))} ${end.slice(0, 4)}` });
    }
    return t('financialReport.periodFrom', { period: `${formatMonthFr(start.slice(4, 6))} ${start.slice(0, 4)}` });
  };

  const recoveryPeriodLabel = (() => {
    const start = String(calcDateRange.start || '').replace(/-/g, '');
    const end = String(calcDateRange.end || '').replace(/-/g, '');
    if (!start && !end) return '';
    if (start.length !== 8 || end.length !== 8) return '';

    const year = start.slice(0, 4);
    if (start === `${year}0101` && end === `${year}1231`) {
      return t('financialReport.allYear', { year });
    }

    const startMonth = Number(start.slice(4, 6));
    const startDay = start.slice(6, 8);
    const endDay = end.slice(6, 8);
    if (start.slice(0, 6) === end.slice(0, 6) && startDay === '01') {
      const lastDay = new Date(Number(year), startMonth, 0).getDate().toString().padStart(2, '0');
      if (endDay === lastDay) return `${formatMonthFr(start.slice(4, 6))} ${year}`;
    }

    const quarter = Math.floor((startMonth - 1) / 3) + 1;
    const quarterStartMonth = (quarter - 1) * 3 + 1;
    const quarterEndMonth = quarter * 3;
    const quarterLastDay = new Date(Number(year), quarterEndMonth, 0).getDate().toString().padStart(2, '0');
    if (
      start.slice(0, 4) === end.slice(0, 4) &&
      start.slice(4) === `${quarterStartMonth.toString().padStart(2, '0')}01` &&
      end.slice(4) === `${quarterEndMonth.toString().padStart(2, '0')}${quarterLastDay}`
    ) {
      return t(`financialReport.${['firstQuarter', 'secondQuarter', 'thirdQuarter', 'fourthQuarter'][quarter - 1]}`, { year });
    }

    return formatExactPeriodLabel(start, end);
  })();

  const loadCategoryCounts = async (start = '', end = '', signal?: AbortSignal) => {
    if (!start && !end) {
      setCategoryCounts([]);
      setCategoryCountsPeriod('');
      setPeriodSubscriberTotal(null);
      return;
    }

    setCategoryCountsLoading(true);
    setCategoryCountsPeriod(formatPeriodLabel(start, end));
    try {
      const url = apiUrlObject('/subscriber_category_counts');
      if (start) url.searchParams.append('start_date', start);
      if (end) url.searchParams.append('end_date', end);
      appendSecteurParam(url, selectedSecteur);
      const res = await fetch(url.toString(), { signal });
      if (!res.ok) return;
      const json = await res.json();
      if (!json?.ready) return;
      const categories = json?.communes?.reduce((acc: any[], commune: any) => {
        Object.entries(commune.categories || {}).forEach(([key, value]) => {
          const existing = acc.find(item => item.id === key);
          if (existing) {
            existing.value += Number(value || 0);
          } else {
            acc.push({ id: key, label: key === 'menages' ? 'Cat I' : key === 'administrations' ? 'Cat II' : key === 'commerce' ? 'Cat III' : key === 'industriel' ? 'Cat IV' : 'Cat V', value: Number(value || 0) });
          }
        });
        return acc;
      }, []);
      const ordered = [
        { id: 'menages', label: 'Cat I' },
        { id: 'administrations', label: 'Cat II' },
        { id: 'commerce', label: 'Cat III' },
        { id: 'industriel', label: 'Cat IV' },
        { id: 'vente_en_gros', label: 'Cat V' },
      ].map((item) => ({
        ...item,
        value: categories.find((cat: any) => cat.id === item.id)?.value || 0,
      }));
      setCategoryCounts(ordered);
      setPeriodSubscriberTotal(Number(json.total ?? ordered.reduce((sum, category) => sum + category.value, 0)));
    } catch (error: any) {
      if (error?.name === 'AbortError') return;
      console.error('Failed to load subscriber category totals.', error);
    } finally {
      setCategoryCountsLoading(false);
    }
  };

  const recoveryIndex = data
    ? (data.total_ca_eau > 0 ? ((data.total_ca_recouvre || 0) / data.total_ca_eau) * 100 : 0)
    : 0;


  const fetchData = async (start = '', end = '') => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    progressPollControllerRef.current?.abort();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setData(null);
    setError(null);
    setLoading(true);
    setCategoryCounts([]);
    setCalcProgress(0);
    setCalcProcessed(0);
    setCalcTotal(0);
    setCalcStepIndex(0);
    setCalcSteps(FINANCIAL_CALC_STEPS);
    setCalcStep(t('financialReport.preparing'));
    loadCategoryCounts(start, end, controller.signal).catch(() => {});

    const targetFilter = ventilationFilter || 'ALL';
    setVentilationFilter(targetFilter);
    const ventDate = end || new Date().toISOString().split('T')[0];
    setLastVentDate(ventDate);
    let progressPollingFailed = false;
    let progressPollController: AbortController | null = null;
    let progressPollTask: Promise<void> | null = null;

    try {
      const progressStartResponse = await fetch(apiUrlObject("/creance/progress").toString(), {
        method: "POST",
        credentials: "include",
        signal: controller.signal,
      });
      if (!progressStartResponse.ok) {
        throw new Error(`HTTP ${progressStartResponse.status}`);
      }
      const progressStart = await progressStartResponse.json();
      const progressId = String(progressStart.progress_id || "");
      if (!progressId || !Array.isArray(progressStart.steps)) {
        throw new Error(t('financialReport.invalidProgress'));
      }
      setCalcSteps(progressStart.steps);

      progressPollController = new AbortController();
      progressPollControllerRef.current = progressPollController;
      progressPollTask = (async () => {
        while (!progressPollController.signal.aborted) {
          const progressUrl = apiUrlObject(
            `/creance/progress/${encodeURIComponent(progressId)}`
          );
          const response = await fetch(progressUrl.toString(), {
            credentials: "include",
            signal: progressPollController.signal,
          });
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
          }
          const state = await response.json();
          setCalcProgress(Number(state.progress) || 0);
          setCalcProcessed(Number(state.processed) || 0);
          setCalcTotal(Number(state.total) || 0);
          setCalcStepIndex(Number(state.step_index) || 0);
          setCalcStep(String(state.step || ""));
          if (state.status !== "running") return;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
      })().catch((pollError: any) => {
        if (pollError?.name !== "AbortError") {
          progressPollingFailed = true;
          console.error("Financial calculation progress polling failed.", pollError);
          controller.abort();
        }
      });

      const url = apiUrlObject("/creance");
      if (start) url.searchParams.append("start_date", start.replace(/-/g, ''));
      if (end) url.searchParams.append("end_date", end.replace(/-/g, ''));
      appendSecteurParam(url, selectedSecteur);
      url.searchParams.append("hist_type", histType);
      if (histType === 'years') {
        url.searchParams.append("hist_start", histStartYear);
        url.searchParams.append("hist_end", histEndYear);
      } else if (histType === 'months') {
        url.searchParams.append("hist_start", `${histStartYear}${histStartMonth}`);
        url.searchParams.append("hist_end", `${histEndYear}${histEndMonth}`);
      } else if (histType === 'days') {
        url.searchParams.append("hist_start", histStartDate.replace(/-/g, ''));
        url.searchParams.append("hist_end", histEndDate.replace(/-/g, ''));
      }
      url.searchParams.set("progress_id", progressId);

      const res1 = await fetch(url.toString(), { credentials: 'include', signal: controller.signal });
      if (!res1.ok) {
        throw new Error(`HTTP ${res1.status}`);
      }
      const d1 = await res1.json();
      if (d1?.error) {
        throw new Error(t('financialReport.indicatorsFailed'));
      }
      setData(d1);

      const ventUrl = apiUrlObject('/creance_detaillee');
      ventUrl.searchParams.set('date_arrete', ventDate.replace(/-/g, ''));
      appendSecteurParam(ventUrl, selectedSecteur);
      ventUrl.searchParams.set("progress_id", progressId);
      const res2 = await fetch(ventUrl.toString(), { credentials: 'include', signal: controller.signal });
      if (!res2.ok) {
        throw new Error(`HTTP ${res2.status}`);
      }

      const d2 = await res2.json();
      if (d2?.error) {
        throw new Error(t('financialReport.breakdownFailed'));
      }
      setVentilationData(d2);

      onCalcDateChange?.(start, end);

      // Automatic JSON export is disabled as requested by the user (ne pas exporter de json en fin de traitement)
      if (progressPollTask) await progressPollTask;
      if (progressPollingFailed) {
        throw new Error(t('financialReport.trackingError'));
      }

    } catch (error: any) {
      if (error?.name === 'AbortError') {
        if (progressPollingFailed) {
          setCalcStep(t('financialReport.trackingInterrupted'));
          setError(t('financialReport.trackingError'));
        } else {
          setCalcStep(t('financialReport.cancelled'));
          setError(t('financialReport.cancelledByUser'));
        }
      } else {
        console.error('Failed to calculate financial indicators.', error);
        const status = error instanceof Error ? error.message.match(/^HTTP (\d+)$/)?.[1] : undefined;
        setError(status
          ? t('financialReport.httpError', { status })
          : t('financialReport.connectionFailure'));
      }
    } finally {
      progressPollController?.abort();
      if (progressPollTask) await progressPollTask;
      if (progressPollControllerRef.current === progressPollController) {
        progressPollControllerRef.current = null;
      }
      if (abortControllerRef.current === controller) {
        setLoading(false);
        abortControllerRef.current = null;
      }
    }
  };


  const handleUpdateHistory = async () => {
    setLoadingHistory(true);
    try {
      let start = '';
      let end = '';

      if (filterYear !== 'all') {
        const year = parseInt(filterYear);
        if (filterPeriod === 'all') {
          start = `${year}0101`;
          end = `${year}1231`;
        } else if (filterPeriod.startsWith('q')) {
          const q = parseInt(filterPeriod[1]);
          const startMonth = (q - 1) * 3 + 1;
          const endMonth = q * 3;
          const lastDay = new Date(year, endMonth, 0).getDate();
          start = `${year}${startMonth.toString().padStart(2, '0')}01`;
          end = `${year}${endMonth.toString().padStart(2, '0')}${lastDay}`;
        } else {
          const month = parseInt(filterPeriod);
          const lastDay = new Date(year, month, 0).getDate();
          start = `${year}${month.toString().padStart(2, '0')}01`;
          end = `${year}${month.toString().padStart(2, '0')}${lastDay}`;
        }
      } else {
        start = dateRange.start.replace(/-/g, '');
        end = dateRange.end.replace(/-/g, '');
      }

      // 12 derniers mois : date d'arrêt = fin de période du dernier calcul
      if (histType === 'monthly_12' && !end) {
        const ventEnd = lastVentDate || dateRange.end;
        if (ventEnd) end = ventEnd.replace(/-/g, '');
      }

      const url = apiUrlObject("/creance");
      if (start) url.searchParams.append("start_date", start);
      if (end) url.searchParams.append("end_date", end);
      appendSecteurParam(url, selectedSecteur);
      url.searchParams.append("hist_type", histType);
      if (histType === 'years') {
        url.searchParams.append("hist_start", histStartYear);
        url.searchParams.append("hist_end", histEndYear);
      } else if (histType === 'months') {
        url.searchParams.append("hist_start", `${histStartYear}${histStartMonth}`);
        url.searchParams.append("hist_end", `${histEndYear}${histEndMonth}`);
      } else if (histType === 'days') {
        url.searchParams.append("hist_start", histStartDate.replace(/-/g, ''));
        url.searchParams.append("hist_end", histEndDate.replace(/-/g, ''));
      }

      const res = await fetch(url.toString(), { credentials: 'include' });
      const text = await res.text();
      let d: any = null;

      if (!res.ok) {
        console.warn('History endpoint returned an error:', res.status, text || 'No response body');
        setData((prev: any) => ({ ...prev, history: [] }));
        return;
      }

      if (text) {
        try {
          d = JSON.parse(text);
        } catch {
          d = null;
        }
      }

      if (d?.history) {
        setData((prev: any) => ({ ...prev, history: d.history }));
      } else {
        setData((prev: any) => ({ ...prev, history: [] }));
      }
    } catch (e) {
      console.error("Error updating history:", e);
    }
    setLoadingHistory(false);
  };

  useEffect(() => {
    // Initial fetch removed as requested. 
    // Calculations only run on user action.
  }, []);

  const handleApplyFilter = () => {
    let start = '';
    let end = '';

    if (filterYear === 'all') {
      start = '';
      end = '';
    } else {
      const year = parseInt(filterYear);
      if (filterPeriod === 'all') {
        start = `${year}0101`;
        end = `${year}1231`;
      } else if (filterPeriod.startsWith('q')) {
        const q = parseInt(filterPeriod[1]);
        const startMonth = (q - 1) * 3 + 1;
        const endMonth = q * 3;
        const lastDay = new Date(year, endMonth, 0).getDate();
        start = `${year}${startMonth.toString().padStart(2, '0')}01`;
        end = `${year}${endMonth.toString().padStart(2, '0')}${lastDay}`;
      } else {
        // Month
        const month = parseInt(filterPeriod);
        const lastDay = new Date(year, month, 0).getDate();
        start = `${year}${month.toString().padStart(2, '0')}01`;
        end = `${year}${month.toString().padStart(2, '0')}${lastDay}`;
      }
    }

    fetchData(start, end);
  };

  const handleCustomFilter = () => {
    fetchData(dateRange.start.replace(/-/g, ''), dateRange.end.replace(/-/g, ''));
  };

  const fmt = (n: number) =>
    new Intl.NumberFormat("fr-DZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ') + "\u00A0DA";

  const fmtNum = (n: number) =>
    new Intl.NumberFormat("fr-DZ", { maximumFractionDigits: 0 })
      .format(n)
      .replace(/[\u202F\u00A0]/g, ' ');

  const historyWithObjective = data?.history?.map((row: any) => ({
    ...row,
    taux_objectif_atteint: row.taux_objectif_atteint != null
      ? row.taux_objectif_atteint
      : (row.creance_total + row.ca_eau) > 0
        ? (row.encaissement_total * 12 * 100) / (row.creance_total + row.ca_eau)
        : 0,
    taux_ca_eau_restant: Number(row.ca_eau) > 0
      ? Math.min(100, Math.max(0, ((Number(row.ca_eau) - Number(row.ca_recouvre_eau || 0)) / Number(row.ca_eau)) * 100))
      : 0,
    montant_ca_eau_restant: Math.max(0, Number(row.ca_eau || 0) - Number(row.ca_recouvre_eau || 0)),
  })) || [];

  const handlePrintAllCharts = () => {
    if (!data?.history || data.history.length === 0) {
      void showAlert(t('financialReport.noHistoryBeforeCalculation'), { icon: "warning" });
      return;
    }

    const history = data.history;

    const fmtV = (n: number) => {
      if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1) + ' Mrd';
      if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + ' M';
      if (n >= 1_000) return (n / 1_000).toFixed(0) + ' K';
      return n.toFixed(0);
    };

    const buildSvgChart = (
      title: string,
      colorPrest: string,
      keyEau: string,
      keyPrest: string,
      keyTotal: string
    ) => {
      const W = 490, H = 210;
      const PAD = { top: 22, right: 16, bottom: 42, left: 62 };
      const chartW = W - PAD.left - PAD.right;
      const chartH = H - PAD.top - PAD.bottom;
      const n = history.length;

      const vals: number[] = history.flatMap((d: any) => [
        Number(d[keyEau] ?? 0), Number(d[keyPrest] ?? 0), Number(d[keyTotal] ?? 0)
      ]);
      const maxV = Math.max(...vals, 1);

      const xOf = (i: number) => PAD.left + (n <= 1 ? chartW / 2 : (i / (n - 1)) * chartW);
      const yOf = (v: number) => PAD.top + chartH - (v / maxV) * chartH;

      const mkPolyline = (key: string, stroke: string, dash = '') => {
        const pts = history.map((d: any, i: number) =>
          `${xOf(i).toFixed(1)},${yOf(Number(d[key] ?? 0)).toFixed(1)}`
        ).join(' ');
        return `<polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"${dash ? ` stroke-dasharray="${dash}"` : ''} />`;
      };

      const mkDots = (key: string, stroke: string) =>
        history.map((d: any, i: number) => {
          const cx = xOf(i).toFixed(1);
          const cy = yOf(Number(d[key] ?? 0)).toFixed(1);
          return `<circle cx="${cx}" cy="${cy}" r="3" fill="white" stroke="${stroke}" stroke-width="2" />`;
        }).join('');

      const yTicksSvg = Array.from({ length: 5 }, (_, i) => {
        const v = (maxV / 4) * i;
        const y = yOf(v).toFixed(1);
        return `<line x1="${PAD.left}" y1="${y}" x2="${W - PAD.right}" y2="${y}" stroke="#F2F4F7" stroke-width="1"/>
          <text x="${PAD.left - 5}" y="${Number(y) + 3}" text-anchor="end" font-size="7.5" fill="#98A2B3" font-family="Inter,sans-serif">${fmtV(v)}</text>`;
      }).join('');

      const step = n <= 14 ? 1 : n <= 30 ? 2 : n <= 60 ? 4 : Math.ceil(n / 14);
      const xTicksSvg = history.map((d: any, i: number) => {
        if (i % step !== 0 && i !== n - 1) return '';
        return `<text x="${xOf(i).toFixed(1)}" y="${H - PAD.bottom + 11}" text-anchor="middle" font-size="7.5" fill="#667085" font-family="Inter,sans-serif" font-weight="600">${d.month}</text>`;
      }).join('');

      return `<div style="background:#fff;border:1px solid #E4E7EC;border-radius:10px;padding:10px 14px 8px;page-break-inside:avoid;">
          <div style="font-family:Manrope,sans-serif;font-size:10px;font-weight:900;color:#101828;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;">
            <span>${title}</span>
            <span style="display:flex;gap:8px;font-size:8px;font-weight:700;color:#667085;align-items:center;">
              <span style="display:flex;align-items:center;gap:2px;"><span style="display:inline-block;width:14px;height:2px;background:#245A83;border-radius:2px;"></span>${t('financialReport.water')}</span>
              <span style="display:flex;align-items:center;gap:2px;"><span style="display:inline-block;width:14px;height:2px;background:${colorPrest};border-radius:2px;"></span>${t('financialReport.services')}</span>
              <span style="display:flex;align-items:center;gap:2px;"><span style="display:inline-block;width:14px;height:0;border-top:2px dashed #10B981;"></span>${t('financialReport.total')}</span>
            </span>
          </div>
          <svg width="100%" viewBox="0 0 ${W} ${H}" style="overflow:visible;display:block;">
            ${yTicksSvg}
            ${xTicksSvg}
            <line x1="${PAD.left}" y1="${PAD.top}" x2="${PAD.left}" y2="${PAD.top + chartH}" stroke="#E4E7EC" stroke-width="1"/>
            ${mkPolyline(keyEau, '#245A83')}
            ${mkPolyline(keyPrest, colorPrest)}
            ${mkPolyline(keyTotal, '#10B981', '5 4')}
            ${mkDots(keyEau, '#245A83')}
            ${mkDots(keyPrest, colorPrest)}
          </svg>
        </div>`;
    };

    const buildSvgTauxObjectifChart = () => {
      const hwObj = (data?.history || []).map((row: any) => ({
        ...row,
        taux_objectif_atteint: row.taux_objectif_atteint != null
          ? row.taux_objectif_atteint
          : (row.creance_total + row.ca_eau) > 0
            ? (row.encaissement_total * 12 * 100) / (row.creance_total + row.ca_eau)
            : 0,
      }));
      const W = 900, H = 300;
      const PAD = { top: 28, right: 60, bottom: 48, left: 55 };
      const chartW = W - PAD.left - PAD.right;
      const chartH = H - PAD.top - PAD.bottom;
      const n = hwObj.length;
      const maxV = Math.max(...hwObj.map((d: any) => Number(d.taux_objectif_atteint || 0)), 100);

      const xOf = (i: number) => PAD.left + (n <= 1 ? chartW / 2 : (i / (n - 1)) * chartW);
      const yOf = (v: number) => PAD.top + chartH - (v / maxV) * chartH;

      const pts = hwObj.map((d: any, i: number) =>
        `${xOf(i).toFixed(1)},${yOf(Number(d.taux_objectif_atteint || 0)).toFixed(1)}`
      ).join(' ');

      const dots = hwObj.map((d: any, i: number) => {
        const cx = xOf(i).toFixed(1);
        const cy = yOf(Number(d.taux_objectif_atteint || 0)).toFixed(1);
        return `<circle cx="${cx}" cy="${cy}" r="4" fill="white" stroke="#F59E0B" stroke-width="2.5" />`;
      }).join('');

      const y90 = yOf(90).toFixed(1);
      const refLine = `<line x1="${PAD.left}" y1="${y90}" x2="${W - PAD.right}" y2="${y90}" stroke="#F59E0B" stroke-width="1.5" stroke-dasharray="6 4"/>
        <text x="${W - PAD.right + 4}" y="${Number(y90) + 4}" font-size="9" fill="#F59E0B" font-weight="700" font-family="Inter,sans-serif">${t('financialReport.threshold90')}</text>`;

      const yTicksSvg = Array.from({ length: 6 }, (_, i) => {
        const v = (maxV / 5) * i;
        const y = yOf(v).toFixed(1);
        return `<line x1="${PAD.left}" y1="${y}" x2="${W - PAD.right}" y2="${y}" stroke="#F2F4F7" stroke-width="1"/>
          <text x="${PAD.left - 6}" y="${Number(y) + 3.5}" text-anchor="end" font-size="9" fill="#98A2B3" font-family="Inter,sans-serif">${v.toFixed(0)}%</text>`;
      }).join('');

      const step = n <= 14 ? 1 : n <= 30 ? 2 : n <= 60 ? 4 : Math.ceil(n / 14);
      const xTicksSvg = hwObj.map((d: any, i: number) => {
        if (i % step !== 0 && i !== n - 1) return '';
        return `<text x="${xOf(i).toFixed(1)}" y="${H - PAD.bottom + 14}" text-anchor="middle" font-size="9" fill="#667085" font-family="Inter,sans-serif" font-weight="600">${d.month}</text>`;
      }).join('');

      return `<div style="background:#fff;border:1px solid #E4E7EC;border-radius:10px;padding:16px 18px 12px;">
          <div style="font-family:Manrope,sans-serif;font-size:12px;font-weight:900;color:#101828;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;">
            <span>${t('financialReport.objectiveRate')}</span>
            <span style="display:flex;align-items:center;gap:10px;font-size:9px;font-weight:700;color:#F59E0B;">
              <span style="display:inline-block;width:20px;height:2.5px;background:#F59E0B;border-radius:2px;"></span>${t('financialReport.targetRate')} &nbsp;
              <span style="display:inline-block;width:20px;height:0;border-top:2px dashed #F59E0B;"></span>${t('financialReport.threshold90')}
            </span>
          </div>
          <svg width="100%" viewBox="0 0 ${W} ${H}" style="overflow:visible;display:block;">
            ${yTicksSvg}
            ${xTicksSvg}
            <line x1="${PAD.left}" y1="${PAD.top}" x2="${PAD.left}" y2="${PAD.top + chartH}" stroke="#E4E7EC" stroke-width="1"/>
            ${refLine}
            <polyline points="${pts}" fill="none" stroke="#F59E0B" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
            ${dots}
          </svg>
        </div>`;
    };

      const buildSvgWaterRemainingRateChart = () => {
        const remainingRows = history.map((row: any) => {
          const waterRevenue = Number(row.ca_eau || 0);
          const recoveredWaterRevenue = Number(row.ca_recouvre_eau || 0);
          return {
            ...row,
            taux_ca_eau_restant: waterRevenue > 0
              ? Math.min(100, Math.max(0, ((waterRevenue - recoveredWaterRevenue) / waterRevenue) * 100))
              : 0,
          };
        });
        const W = 900, H = 300;
        const PAD = { top: 28, right: 24, bottom: 48, left: 55 };
        const chartW = W - PAD.left - PAD.right;
        const chartH = H - PAD.top - PAD.bottom;
        const n = remainingRows.length;
        const xOf = (i: number) => PAD.left + (n <= 1 ? chartW / 2 : (i / (n - 1)) * chartW);
        const yOfRate = (value: number) => PAD.top + chartH - (value / 100) * chartH;
        const ratePoints = remainingRows.map((row: any, i: number) =>
          `${xOf(i).toFixed(1)},${yOfRate(row.taux_ca_eau_restant).toFixed(1)}`
        ).join(' ');
        const rateDots = remainingRows.map((row: any, i: number) =>
          `<circle cx="${xOf(i).toFixed(1)}" cy="${yOfRate(row.taux_ca_eau_restant).toFixed(1)}" r="4" fill="white" stroke="#F0163A" stroke-width="2.5" />`
        ).join('');
        const yTicksSvg = Array.from({ length: 6 }, (_, index) => {
          const value = index * 20;
          const y = yOfRate(value).toFixed(1);
          return `<line x1="${PAD.left}" y1="${y}" x2="${W - PAD.right}" y2="${y}" stroke="#F2F4F7" stroke-width="1"/>
            <text x="${PAD.left - 6}" y="${Number(y) + 3.5}" text-anchor="end" font-size="9" fill="#98A2B3" font-family="Inter,sans-serif">${value}%</text>`;
        }).join('');
        const step = n <= 14 ? 1 : n <= 30 ? 2 : n <= 60 ? 4 : Math.ceil(n / 14);
        const xTicksSvg = remainingRows.map((row: any, index: number) => {
          if (index % step !== 0 && index !== n - 1) return '';
          return `<text x="${xOf(index).toFixed(1)}" y="${H - PAD.bottom + 14}" text-anchor="middle" font-size="9" fill="#667085" font-family="Inter,sans-serif" font-weight="600">${row.month}</text>`;
        }).join('');

        return `<div style="background:#fff;border:1px solid #E4E7EC;border-radius:10px;padding:16px 18px 12px;">
            <div style="font-family:Manrope,sans-serif;font-size:12px;font-weight:900;color:#101828;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;">
              <span>${t('financialReport.waterRevenueRemainingRate')}</span>
              <span style="display:flex;align-items:center;gap:3px;font-size:9px;font-weight:700;color:#F0163A;">
                <span style="display:inline-block;width:20px;height:2.5px;background:#F0163A;border-radius:2px;"></span>${t('financialReport.waterRevenueRemainingLabel')}
              </span>
            </div>
            <svg width="100%" viewBox="0 0 ${W} ${H}" style="overflow:visible;display:block;">
              ${yTicksSvg}
              ${xTicksSvg}
              <line x1="${PAD.left}" y1="${PAD.top}" x2="${PAD.left}" y2="${PAD.top + chartH}" stroke="#E4E7EC" stroke-width="1"/>
              <polyline points="${ratePoints}" fill="none" stroke="#F0163A" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
              ${rateDots}
            </svg>
          </div>`;
      };

    const buildTableHtml = () => {
      const hwObj = (data?.history || []).map((row: any) => ({
        ...row,
        taux_objectif_atteint: row.taux_objectif_atteint != null
          ? row.taux_objectif_atteint
          : (row.creance_total + row.ca_eau) > 0
            ? (row.encaissement_total * 12 * 100) / (row.creance_total + row.ca_eau)
            : 0,
      }));
      const fmtDA = (n: number) =>
        new Intl.NumberFormat('fr-DZ', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          .format(n).replace(/[\u202F\u00A0]/g, ' ') + '\u00A0DA';
      const rows = hwObj.map((row: any) => {
        const tauxRecov = Number(row.ca_total) > 0
          ? (Number(row.ca_recouvre_total || 0) / Number(row.ca_total)) * 100 : 0;
        const bgColor = Number(row.taux_objectif_atteint) >= 90 ? '#F0FDF4' : '#FFF7ED';
        return `<tr style="background:${bgColor};">
          <td style="padding:4px 8px;border:1px solid #E4E7EC;white-space:nowrap;font-weight:700;">${row.label || row.month}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.ca_eau||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.ca_prest||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.ca_total||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.ca_recouvre_total||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.encaissement_total||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${fmtDA(Number(row.creance_total||0))}</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;">${tauxRecov.toFixed(2)}%</td>
          <td style="padding:4px 8px;border:1px solid #E4E7EC;text-align:right;white-space:nowrap;color:${Number(row.taux_objectif_atteint)>=90?'#16A34A':'#D97706'};font-weight:700;">${Number(row.taux_objectif_atteint).toFixed(2)}%</td>
        </tr>`;
      }).join('');
      return `<table style="width:100%;border-collapse:collapse;font-family:Manrope,sans-serif;font-size:10px;">
        <thead><tr style="background:#F2F4F7;">
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:left;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.period')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.waterRevenue')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.serviceRevenue')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.totalRevenue')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.recoveredRevenue')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.collection')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.debt')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.recoveryRate')}</th>
          <th style="padding:5px 8px;border:1px solid #E4E7EC;text-align:right;font-size:9px;font-weight:700;color:#667085;text-transform:uppercase;white-space:nowrap;">${t('financialReport.objectiveReached')}</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
    };

    const centreSuffix = historyPerimeter;
    const periodLabel = histType === 'monthly_12'
      ? `${t('financialReport.last12Months')} (${lastVentDate ? lastVentDate.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1') : '...'})${centreSuffix}`
      : histType === 'years'
        ? `${histStartYear} → ${histEndYear}${centreSuffix}`
        : `${formatMonthFr(histStartMonth)} ${histStartYear} → ${formatMonthFr(histEndMonth)} ${histEndYear}${centreSuffix}`;

    const today = new Date();
    const dateStr = `${today.getDate().toString().padStart(2, '0')}/${(today.getMonth() + 1).toString().padStart(2, '0')}/${today.getFullYear()}`;
    const origin = window.location.origin;

    const chartCA      = buildSvgChart(t('financialReport.chartRevenue'), '#F59E0B', 'ca_eau', 'ca_prest', 'ca_total');
    const chartCreance = buildSvgChart(t('financialReport.chartDebts'), '#E11D48', 'creance_eau', 'creance_prest', 'creance_total');
    const chartEnc     = buildSvgChart(t('financialReport.chartCollections'), '#10B981', 'encaissement_eau', 'encaissement_prest', 'encaissement_total');
    const chartCARec   = buildSvgChart(t('financialReport.chartRecoveredRevenue'), '#8B5CF6', 'ca_recouvre_eau', 'ca_recouvre_prest', 'ca_recouvre_total');
    const chartTaux    = buildSvgTauxObjectifChart();
    const chartWaterRemainingRate = buildSvgWaterRemainingRateChart();
    const tableHtml    = buildTableHtml();

    const mkHeader = (pageTitle: string) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:2px solid #E4E7EC;margin-bottom:14px;">
        <div style="display:flex;align-items:center;gap:12px;">
          <img src="${origin}/ade.png" style="height:42px;width:auto;object-fit:contain;">
          <div>
            <div style="font-family:Manrope,sans-serif;font-size:13px;font-weight:900;color:#101828;">${pageTitle}</div>
            <div style="font-family:Manrope,sans-serif;font-size:9px;font-weight:600;color:#667085;margin-top:3px;">${t('financialReport.periodLabel', { period: periodLabel })}</div>
            ${secteurLabel ? `<div style="display:inline-block;margin-top:5px;padding:2px 10px;background:#EBF5FF;border:1px solid #BFDBFE;border-radius:20px;font-family:Manrope,sans-serif;font-size:9px;font-weight:800;color:#1D4ED8;letter-spacing:0.02em;">&#128205; ${t('financialReport.centerLabel', { center: secteurLabel })}</div>` : ''}
          </div>
        </div>
        <div style="text-align:right;font-family:Manrope,sans-serif;font-size:8.5px;color:#98A2B3;font-weight:600;line-height:1.7;">
          <div>Édité le : ${dateStr}</div>
          <div>${t('financialReport.unit')} : 26 — MEDEA &nbsp;|&nbsp; HydroPilot</div>
        </div>
      </div>`;

    const printHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Analyse Rétrospective — ${periodLabel}</title>
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <style>
    *{box-sizing:border-box;margin:0;padding:0;}
    @page{size:A4 landscape;margin:12mm;}
    body{font-family:'Manrope','Segoe UI',sans-serif;background:white;color:#101828;-webkit-print-color-adjust:exact;print-color-adjust:exact;}
    .print-page{width:100%;page-break-after:always;overflow:hidden;}
    .print-page:last-child{page-break-after:auto;}
    .charts-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
  </style>
</head>
<body>
  <div class="print-page">
    ${mkHeader(t('financialReport.overallTitle'))}
    <div class="charts-grid">
      ${chartCA}
      ${chartCreance}
      ${chartEnc}
      ${chartCARec}
    </div>
  </div>
  <div class="print-page">
    ${mkHeader(t('financialReport.targetCurve'))}
    ${chartTaux}
  </div>
  <div class="print-page">
    ${mkHeader(t('financialReport.waterRevenueRemainingRate'))}
    ${chartWaterRemainingRate}
  </div>
  <div class="print-page">
    ${mkHeader(t('financialReport.indicatorTable'))}
    ${tableHtml}
  </div>
</body>
</html>`;
    printHtmlInIframe(printHtml);
  };

  return (
    <div className="space-y-10">
      {/* Header */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8">
        <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-5">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
            <div className="min-w-0 flex-1 space-y-2 sm:min-w-[10rem] sm:flex-none">
              <label className="text-[11px] font-bold text-[#98A2B3] uppercase px-1">{t('financialReport.year')}</label>
              <div className="flex items-center gap-2">
                <input
                  list="years-list"
                  value={filterYear}
                  onChange={(e) => setFilterYear(e.target.value)}
                  placeholder={t('financialReport.year')}
                  className="block w-full min-w-0 sm:w-32 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl px-4 py-2.5 text-sm sm:text-xs font-bold text-[#101828] outline-none hover:border-[#D0D5DD] transition-all"
                />
                <datalist id="years-list">
                  <option value="all">{t('financialReport.all')}</option>
                  {Array.from({ length: 30 }, (_, i) => (new Date().getFullYear() - i).toString()).map(year => (
                    <option key={year} value={year} />
                  ))}
                </datalist>
                <button type="button" onClick={() => setFilterYear('all')}
                  className="hidden sm:inline-flex min-h-10 items-center px-3 py-2 rounded-xl text-xs font-black bg-white text-[#245A83] border border-[#E4E7EC]">
                  Toutes
                </button>
              </div>
            </div>

            <div className="min-w-0 flex-1 space-y-2 sm:min-w-[14rem] sm:flex-none">
              <label className="text-[11px] font-bold text-[#98A2B3] uppercase px-1">{t('financialReport.period')}</label>
              <select
                value={filterPeriod}
                onChange={(e) => setFilterPeriod(e.target.value)}
                className="block w-full min-w-0 sm:w-56 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl px-4 py-2.5 text-sm sm:text-xs font-bold text-[#101828] outline-none hover:border-[#D0D5DD] transition-all"
              >
                <option value="all">{t('financialReport.allYear', { year: filterYear === 'all' ? '' : filterYear })}</option>
                <optgroup label={t('financialReport.quarters')}>
                  <option value="q1">{t('financialReport.firstQuarter', { year: filterYear !== 'all' ? filterYear : '' })}</option>
                  <option value="q2">{t('financialReport.secondQuarter', { year: filterYear !== 'all' ? filterYear : '' })}</option>
                  <option value="q3">{t('financialReport.thirdQuarter', { year: filterYear !== 'all' ? filterYear : '' })}</option>
                  <option value="q4">{t('financialReport.fourthQuarter', { year: filterYear !== 'all' ? filterYear : '' })}</option>
                </optgroup>
                <optgroup label={t('financialReport.months')}>
                  {Array.from({ length: 12 }, (_, idx) => t(`months.${idx + 1}`)).map((month, idx) => (
                    <option key={idx} value={(idx + 1).toString().padStart(2, '0')}>
                      {month} {filterYear !== 'all' ? filterYear : ''}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <button
              onClick={handleApplyFilter}
              className="inline-flex min-h-11 items-center justify-center gap-2 px-6 py-2.5 bg-brand-600 text-white rounded-xl text-sm sm:text-xs font-black shadow-lg shadow-brand-100 hover:bg-brand-700 transition-all"
            >
              <Search size={14} />
              {t('financialReport.calculated')}
            </button>

          </div>

          <div className="min-w-0 space-y-2">
            <label className="text-[11px] font-bold text-[#98A2B3] uppercase px-1">{t('financialReport.period')}</label>
            <div className="flex flex-wrap items-end gap-3 p-3 sm:p-4 bg-[#F9FAFB] rounded-2xl border border-[#F2F4F7] border-dashed shadow-sm">
              <FrenchDateInput
                label={t('financialReport.from')}
                value={dateRange.start}
                onChange={(val: string) => setDateRange({ ...dateRange, start: val })}
                className="block w-full min-w-0 sm:w-32 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2.5 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none shadow-sm"
              />
              <FrenchDateInput
                label={t('financialReport.to')}
                value={dateRange.end}
                onChange={(val: string) => setDateRange({ ...dateRange, end: val })}
                className="block w-full min-w-0 sm:w-32 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2.5 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none shadow-sm"
              />
              <div className="pb-0.5">
                <button
                  onClick={handleCustomFilter}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center p-3 bg-white border border-[#E4E7EC] rounded-xl text-brand-600 hover:bg-brand-50 shadow-sm hover:shadow-md transition-all"
                  aria-label={t('financialReport.applyPeriod')}
                >
                  <Search size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {loading && (
        <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-16 flex flex-col items-center gap-8 animate-in fade-in zoom-in duration-300">
          <div className="relative">
            <div className="spinner-premium" style={{ width: 64, height: 64 }} aria-hidden="true"></div>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className="text-[10px] font-black text-brand-600">{Math.round(calcProgress)}%</span>
            </div>
          </div>

          <div className="text-center w-full max-w-md space-y-6">
            <div>
              <p className="font-black text-[#101828] text-2xl tracking-tight">{t('financialReport.calculating')}</p>
            </div>

            <div className="space-y-2">
              <div
                className="w-full bg-[#F2F4F7] rounded-full h-2 overflow-hidden p-0.5"
                role="progressbar"
                aria-label={t('financialReport.calculationLabel')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(calcProgress)}
                aria-valuetext={`${translatedCalcStep} — ${t('financialReport.progressValue', { percent: Math.round(calcProgress) })}`}
              >
                <div
                  className="h-full bg-brand-600 rounded-full shadow-sm shadow-brand-200 transition-[width] duration-200"
                  style={{ width: `${calcProgress}%` }}
                ></div>
              </div>
            </div>

            <div
              className="rounded-2xl border border-brand-100 bg-brand-50 px-5 py-4 text-left"
              role="group"
              aria-label={t('financialReport.calculationProgress')}
            >
              <div className="mb-2 flex items-center justify-between gap-3 text-[10px] font-black uppercase tracking-[0.18em] text-brand-600">
                <span>{t('financialReport.currentStep')}</span>
                <span>{Math.min(displayedCalcStep.index + 1, calcSteps.length)} / {calcSteps.length}</span>
              </div>
              <p
                className={`financial-step-text-curtain financial-step-text-shimmer financial-step-text-curtain--${calcStepCurtain} text-sm font-bold text-brand-700`}
                role="status"
                aria-live="polite"
              >
                <span className="sr-only">
                  {t('financialReport.stepProgress', {
                    current: Math.min(displayedCalcStep.index + 1, calcSteps.length),
                    total: calcSteps.length,
                  })}{' '}
                </span>
                {translatedCalcStep}
              </p>
              <p className="mt-2 text-xs font-semibold tabular-nums text-[#667085]">
                {calcTotal > 0 && `${calcProcessed.toLocaleString("fr-FR")} / ${calcTotal.toLocaleString("fr-FR")} — `}
                {Math.round(calcProgress)}%
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                abortControllerRef.current?.abort();
                progressPollControllerRef.current?.abort();
                setCalcStep(t('financialReport.cancelCalculation'));
              }}
              className="px-6 py-2 rounded-full border border-rose-200 bg-rose-50 text-rose-700 font-bold text-xs uppercase tracking-widest hover:bg-rose-100 transition-colors"
            >
              {t('financialReport.cancel')}
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-[2rem] p-8 text-rose-600 font-bold">{error}</div>
      )}

      {!data && !loading && !error && (
        <div className="bg-[#F9FAFB] border-2 border-dashed border-[#E4E7EC] rounded-[2rem] p-16 flex flex-col items-center text-center gap-6">
          <div className="p-5 bg-white rounded-full shadow-sm">
            <Search className="text-brand-500" size={32} />
          </div>
          <div>
            <p className="text-lg font-black text-[#101828]">{t('financialReport.ready')}</p>
            <p className="text-sm text-[#667085] mt-1 max-w-md">{t('financialReport.readyHint')}</p>
          </div>
        </div>
      )}

      {data && !loading && (
        <>
          {data.from_cache && (
            <div className="bg-blue-50 border border-blue-100 rounded-2xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 mb-6 animate-in fade-in slide-in-from-top-4 duration-500">
              <div className="flex items-center gap-3">
                <div className="bg-blue-500 p-1.5 rounded-lg shadow-sm shadow-blue-200">
                  <Database size={14} className="text-white" />
                </div>
                <div>
                  <p className="text-[10px] font-black text-blue-800 uppercase tracking-[0.15em]">{t('financialReport.instantAnalysis')}</p>
                  <p className="text-[11px] font-bold text-blue-600/80">{t('financialReport.generatedFromArchive', { date: data.date_calcul })}</p>
                </div>
              </div>
              <div className="hidden md:block">
                <span className="text-[9px] font-black text-blue-400 uppercase border border-blue-200 px-2 py-1 rounded-md bg-white">{t('financialReport.cacheEnabled')}</span>
              </div>
            </div>
          )}

          {/* KPI Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5 sm:gap-4">
            {(() => {
              const creanceEauPeriode = data.total_creance_eau_period || 0;
              const caEauPeriode = data.total_ca_eau || 0;
              const tauxImpayes = caEauPeriode > 0
                ? ((creanceEauPeriode / caEauPeriode) * 100).toFixed(2)
                : "0.00";
              const volumeFacture = Number(data.total_volume_facture || 0);
              const volumeProduit = Number(data.total_volume_produit || 0);
              const tauxFacturation = volumeProduit > 0
                ? ((volumeFacture / volumeProduit) * 100).toFixed(2)
                : "0.00";

              return [
                { key: "waterRevenueGross", value: fmt(data.total_ca_eau), color: "bg-blue-50 text-blue-600", dot: "bg-blue-500" },
                { key: "serviceRevenueGross", value: fmt(data.total_ca_prestation), color: "bg-cyan-50 text-cyan-600", dot: "bg-cyan-500" },
                { key: "totalRevenueGross", value: fmt(data.total_ca), color: "bg-brand-50 text-brand-600", dot: "bg-brand-500" },
                { key: "recoveredRevenue", value: fmt(data.total_ca_recouvre || 0), color: "bg-teal-50 text-teal-600", dot: "bg-teal-500" },
                { key: "collection", value: fmt(data.total_recouvre), color: "bg-emerald-50 text-emerald-600", dot: "bg-emerald-500" },
                { key: "debt", value: fmt(data.total_creance), color: "bg-rose-50 text-rose-600", dot: "bg-rose-500" },
                { key: "recoveredDebt", value: fmt(data.total_creance_resilie || 0), color: "bg-red-50 text-red-700", dot: "bg-red-700" },
                { key: "unpaidRate", value: `${tauxImpayes}%`, color: "bg-rose-50 text-rose-600", dot: "bg-rose-500" },
                { key: "recoveryRate", value: `${recoveryIndex.toFixed(2)}%`, color: "bg-amber-50 text-amber-600", dot: "bg-amber-500" },
                { key: "billingRate", value: `${tauxFacturation}%`, color: "bg-cyan-50 text-cyan-600", dot: "bg-cyan-500" },
              ];
            })().map((kpi, i) => {
              const isClickable = ["waterRevenueGross", "serviceRevenueGross", "totalRevenueGross"].includes(kpi.key);
              return (
                <div
                  key={i}
                  onClick={() => {
                    if (isClickable) {
                      if (kpi.key === "waterRevenueGross") onNavigateToRepartition('EAU');
                      else if (kpi.key === "serviceRevenueGross") onNavigateToRepartition('PRESTATIONS');
                      else if (kpi.key === "totalRevenueGross") onNavigateToRepartition('ALL');
                    }
                  }}
                  className={`@container h-full min-w-0 bg-white border border-[#E4E7EC] rounded-2xl sm:rounded-[2rem] p-3 sm:p-4 lg:p-5 shadow-sm hover:shadow-md transition-all ${isClickable ? "cursor-pointer hover:border-brand-300 hover:bg-brand-50/20" : ""}`}
                >
                  <div className="mb-2 flex min-w-0 items-center gap-2">
                    <div className={`w-2 h-2 shrink-0 rounded-full ${kpi.dot}`}></div>
                    <p className="min-w-0 text-[clamp(0.6875rem,3.8cqi,0.75rem)] font-black leading-tight text-[#667085] uppercase tracking-[0.04em]">{t(`financialReport.${kpi.key}`)}</p>
                  </div>
                  <p className={`min-w-0 whitespace-nowrap text-[clamp(0.75rem,7cqi,1.2rem)] font-black leading-snug tabular-nums ${kpi.color.split(' ')[1]}`}>{kpi.value}</p>
                </div>
              );
            })}
          </div>

          {ventilationData.length > 0 && lastVentDate && (
            <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <p className="text-[10px] font-black text-brand-600 uppercase tracking-widest mb-1">{t('financialReport.breakdownAvailable')}</p>
                <p className="text-sm font-bold text-[#101828]">
                  {t('financialReport.issuedDebtDetail', {
                    date: lastVentDate.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1').replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1'),
                  })}
                </p>
                <p className="text-xs text-[#667085] mt-1">{t('financialReport.linesExport', { count: ventilationData.length })}</p>
              </div>
              <button
                type="button"
                onClick={onNavigateToVentilation}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-brand-600 text-white rounded-xl text-xs font-black hover:bg-brand-700 transition-all shadow-sm self-start md:self-center"
              >
                {t('financialReport.viewDetailedBreakdown')}
                <ChevronRight size={14} />
              </button>
            </div>
          )}

          {categoryCounts.length > 0 && (
            <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-6 mt-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-4">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-[#98A2B3]">{t('financialReport.subscribersByCategory')}</p>
                  <p className="text-sm text-[#667085] mt-1">{t('financialReport.categoryPeriod', { period: categoryCountsPeriod })}</p>
                  {periodSubscriberTotal !== null && (
                    <p className="text-sm text-[#101828] font-black mt-1">{t('financialReport.subscribersPeriodCount', { count: periodSubscriberTotal.toLocaleString(i18n.language) })}</p>
                  )}
                </div>
                {categoryCountsLoading && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-[#F9FAFB] px-4 py-2 text-xs font-black text-[#667085] border border-[#E4E7EC]">
                    <div className="w-2.5 h-2.5 rounded-full bg-brand-600 animate-pulse" /> {t('financialReport.loadingTotals')}
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
                {categoryCounts.map((category) => (
                  <div key={category.id} className="p-4 bg-[#F9FAFB] rounded-[2rem] border border-[#F2F4F7]">
                    <p className="text-[10px] font-black text-[#98A2B3] uppercase tracking-widest mb-2">{category.label}</p>
                    <p className="text-3xl font-black text-[#101828] tabular-nums">{category.value.toLocaleString('fr-FR')}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Graphique de Recouvrement Interactif */}
          <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] p-6">
            <div className="flex flex-col lg:flex-row items-center gap-8">
              <div className="w-full lg:w-[22%] min-h-[220px] h-[220px] relative flex items-center justify-center">
                <ChartContainer className="absolute inset-0 w-full h-full">
                  <RadialBarChart
                    innerRadius="75%"
                    outerRadius="100%"
                    barSize={24}
                    data={[{
                      name: 'Taux',
                      value: recoveryIndex,
                      fill: recoveryIndex >= 90 ? '#10B981' : '#F59E0B'
                    }]}
                    startAngle={225}
                    endAngle={-45}
                  >
                    <PolarAngleAxis
                      type="number"
                      domain={[0, 100]}
                      angleAxisId={0}
                      tick={false}
                    />
                    <RadialBar
                      background={{ fill: '#F2F4F7' }}
                      dataKey="value"
                      cornerRadius={12}
                    />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          return (
                            <div className="bg-slate-900 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-xl border border-white/10">
                              Taux: {(payload[0].value as number ?? 0).toFixed(2)}%
                            </div>
                          );
                        }
                        return null;
                      }}
                    />
                  </RadialBarChart>
                </ChartContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pt-2 pointer-events-none">
                  <div className="flex items-baseline gap-0.5">
                    <span className="text-4xl font-black text-[#101828] tracking-tighter">
                      {recoveryIndex.toFixed(1)}
                    </span>
                    <span className="text-xl font-black text-[#98A2B3]">%</span>
                  </div>
                  <p className="text-[8px] font-black text-[#98A2B3] uppercase tracking-[0.16em] mt-1">{t('financialReport.recovery')}</p>
                </div>
              </div>

              <div className="flex-1 w-full space-y-5">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="text-xl font-black tracking-tight text-[#101828]">{t('financialReport.recoveryPerformance')}</h4>
                    <p className="text-xs text-[#667085] mt-0.5 font-medium">{t('financialReport.recoveryDescription')}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 items-center pt-2">
                  {recoveryPeriodLabel && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-full border border-slate-100 text-xs font-bold text-slate-600">
                      <span>{recoveryPeriodLabel}</span>
                    </div>
                  )}
                  {lastVentDate && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-brand-50 rounded-full border border-brand-100 text-xs font-bold text-brand-600">
                      <Calendar size={12} />
                      <span>{t('financialReport.stoppedOn', {
                        date: lastVentDate.replace(/(\d{4})(\d{2})(\d{2})/, '$3/$2/$1').replace(/(\d{4})-(\d{2})-(\d{2})/, '$3/$2/$1'),
                      })}</span>
                    </div>
                  )}
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-slate-50 rounded-full border border-slate-100 text-xs font-bold text-slate-600">
                    <MapPin size={12} />
                    <span>{secteurLabel ? t('financialReport.centerName', { name: secteurLabel }) : t('financialReport.wholeUnit')}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="p-4 bg-[#F9FAFB] rounded-[2rem] border border-[#F2F4F7] group hover:border-brand-200 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-brand-500"></div>
                      <p className="text-[10px] font-black text-[#98A2B3] uppercase tracking-widest">{t('financialReport.totalIssued')}</p>
                    </div>
                    <p className="text-lg font-black text-[#101828] font-mono tracking-tighter">{fmt(data.total_ca)}</p>
                  </div>
                  <div className="p-4 bg-teal-50/50 rounded-[2rem] border border-teal-100 group hover:border-teal-200 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-teal-500"></div>
                      <p className="text-[10px] font-black text-teal-600 uppercase tracking-widest">{t('financialReport.recovered')}</p>
                    </div>
                    <p className="text-lg font-black text-teal-700 font-mono tracking-tighter">{fmt(data.total_ca_recouvre || 0)}</p>
                  </div>
                  <div className="p-4 bg-emerald-50/50 rounded-[2rem] border border-emerald-100 group hover:border-emerald-200 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-emerald-500"></div>
                      <p className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">{t('financialReport.realCollection')}</p>
                    </div>
                    <p className="text-lg font-black text-emerald-700 font-mono tracking-tighter">{fmt(data.total_recouvre)}</p>
                  </div>
                  <div className="p-4 bg-rose-50/50 rounded-[2rem] border border-rose-100 group hover:border-rose-200 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-rose-500"></div>
                      <p className="text-[10px] font-black text-rose-600 uppercase tracking-widest">{t('financialReport.remainingDebt')}</p>
                    </div>
                    <p className="text-lg font-black text-rose-700 font-mono tracking-tighter">{fmt(data.total_creance)}</p>
                  </div>
                  <div className="p-4 bg-red-50/50 rounded-[2rem] border border-red-100 group hover:border-red-200 transition-colors">
                    <div className="flex items-center gap-2 mb-2">
                      <div className="w-1.5 h-1.5 rounded-full bg-red-600"></div>
                      <p className="text-[10px] font-black text-red-600 uppercase tracking-widest">{t('financialReport.resignedDebt')}</p>
                    </div>
                    <p className="text-lg font-black text-red-700 font-mono tracking-tighter">{fmt(data.total_creance_resilie || 0)}</p>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex justify-between text-[10px] font-black uppercase tracking-widest text-[#98A2B3]">
                    <span>{t('financialReport.progressLevel')}</span>
                    <span className={recoveryIndex >= 90 ? 'text-emerald-600' : 'text-amber-600'}>
                      {recoveryIndex.toFixed(1)} %
                    </span>
                  </div>
                  <div className="w-full bg-[#F2F4F7] rounded-full h-3 overflow-hidden p-0.5">
                    <div
                      className={`h-full rounded-full transition-all duration-1000 shadow-sm ${recoveryIndex >= 90 ? 'bg-emerald-500' : 'bg-amber-500'}`}
                      style={{ width: `${Math.min(recoveryIndex, 100)}%` }}
                    ></div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Graphique d'Analyse Rétrospective des 12 Derniers Mois */}
          <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8 mt-8 animate-in fade-in duration-500">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 mb-6">
              <div className="min-w-0">
                <h4 className="text-base sm:text-xl font-black tracking-tight text-[#101828]">
                  {histType === 'monthly_12' ? t('financialReport.retrospective12Title') :
                   histType === 'years' ? t('financialReport.retrospectiveRangeTitle', { from: histStartYear, to: histEndYear }) :
                   histType === 'days' ? t('financialReport.retrospectiveDaysTitle', {
                     from: histStartDate.split('-').reverse().join('/'),
                     to: histEndDate.split('-').reverse().join('/'),
                   }) :
                   t('financialReport.retrospectiveRangeTitle', {
                     from: `${formatMonthFr(histStartMonth)} ${histStartYear}`,
                     to: `${formatMonthFr(histEndMonth)} ${histEndYear}`,
                   })}
                </h4>
                <p className="text-xs text-[#667085] mt-0.5 font-medium">
                  {histType === 'monthly_12' 
                    ? t('financialReport.retrospective12Description', {
                      date: lastVentDate ? formatDate(lastVentDate) : '...',
                      perimeter: historyPerimeter,
                    })
                    : t('financialReport.retrospectiveDescription', { perimeter: historyPerimeter })}
                </p>
              </div>

              {/* Toggles interactifs de métrique */}
              <div className="flex flex-wrap bg-[#F2F4F7] p-1.5 rounded-2xl gap-1 border border-[#E4E7EC] self-start lg:self-auto shadow-sm max-w-full">
                {[
                  { id: 'creance', label: t('financialReport.debts') },
                  { id: 'ca', label: t('financialReport.revenue') },
                  { id: 'encaissement', label: t('financialReport.collections') },
                  { id: 'ca_recouvre', label: t('financialReport.recoveredRevenue') },
                  { id: 'reste_ca_eau', label: t('financialReport.waterRevenueRemainingRate') },
                  { id: 'objectif', label: t('financialReport.objectiveRateShort') },
                  { id: 'tableau', label: t('financialReport.table') }
                ].map(tab => (
                  <button
                    key={tab.id}
                    onClick={() => {
                      setActiveHistoryMetric(tab.id as any);
                    }}
                    className={`min-h-10 px-3 sm:px-4 py-2 rounded-xl text-xs font-black transition-all active:scale-95 border ${
                      activeHistoryMetric === tab.id
                        ? 'bg-white text-brand-600 shadow-sm border-[#E4E7EC]/40'
                        : 'text-[#667085] border-transparent hover:text-[#101828]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Filtres d'Intervalle Historique */}
            <div className="flex flex-wrap items-end gap-3 sm:gap-4 p-3 sm:p-4 mb-6 bg-[#F9FAFB] rounded-2xl border border-[#F2F4F7] border-dashed">
              <div className="min-w-0 w-full space-y-1 sm:w-auto">
                <label className="text-[11px] font-black text-[#98A2B3] uppercase px-1">{t('financialReport.evolutionType')}</label>
                <select
                  value={histType}
                  onChange={(e) => setHistType(e.target.value as any)}
                  className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-4 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-48 shadow-sm cursor-pointer"
                >
                  <option value="monthly_12">{t('financialReport.last12Months')}</option>
                  <option value="years">{t('financialReport.yearInterval')}</option>
                  <option value="months">{t('financialReport.monthInterval')}</option>
                  <option value="days">{t('financialReport.dayInterval')}</option>
                </select>
              </div>

              {histType !== 'monthly_12' && (
                <div className="flex min-w-0 flex-wrap items-end gap-2">
                  {/* Début */}
                  <div className="min-w-0 space-y-1">
                    <label className="text-[11px] font-black text-[#98A2B3] uppercase px-1">{t('financialReport.from')}</label>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      {histType === 'days' ? (
                        <input
                          type="date"
                          value={histStartDate}
                          onChange={(e) => {
                            const newDate = e.target.value;
                            setHistStartDate(newDate);
                            if (newDate && histEndDate) {
                              const start = new Date(newDate);
                              const end = new Date(histEndDate);
                              if ((end.getTime() - start.getTime()) / (1000 * 3600 * 24) > 31) {
                                const newEnd = new Date(start);
                                newEnd.setDate(start.getDate() + 31);
                                setHistEndDate(newEnd.toISOString().split('T')[0]);
                              }
                            }
                          }}
                          className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-36 shadow-sm cursor-pointer"
                        />
                      ) : (
                        <>
                          {histType === 'months' && (
                            <select
                              value={histStartMonth}
                              onChange={(e) => setHistStartMonth(e.target.value)}
                              className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-28 shadow-sm cursor-pointer"
                            >
                              {Array.from({ length: 12 }, (_, index) => {
                                const value = String(index + 1).padStart(2, '0');
                                return <option key={value} value={value}>{t(`months.${index + 1}`)}</option>;
                              })}
                            </select>
                          )}
                          <select
                            value={histStartYear}
                            onChange={(e) => setHistStartYear(e.target.value)}
                            className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-24 shadow-sm cursor-pointer"
                          >
                            {Array.from({ length: new Date().getFullYear() - 2000 + 1 }, (_, i) => new Date().getFullYear() - i).map(year => (
                              <option key={year} value={year}>{year}</option>
                            ))}
                          </select>
                        </>
                      )}
                    </div>
                  </div>

                  <span className="text-xs font-bold text-[#98A2B3] pt-4">→</span>

                  {/* Fin */}
                  <div className="min-w-0 space-y-1">
                    <label className="text-[11px] font-black text-[#98A2B3] uppercase px-1">{t('financialReport.to')}</label>
                    <div className="flex min-w-0 flex-wrap gap-2">
                      {histType === 'days' ? (
                        <input
                          type="date"
                          value={histEndDate}
                          onChange={(e) => {
                            const newDate = e.target.value;
                            setHistEndDate(newDate);
                            if (newDate && histStartDate) {
                              const start = new Date(histStartDate);
                              const end = new Date(newDate);
                              if ((end.getTime() - start.getTime()) / (1000 * 3600 * 24) > 31) {
                                const newStart = new Date(end);
                                newStart.setDate(end.getDate() - 31);
                                setHistStartDate(newStart.toISOString().split('T')[0]);
                              }
                            }
                          }}
                          className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-36 shadow-sm cursor-pointer"
                        />
                      ) : (
                        <>
                          {histType === 'months' && (
                            <select
                              value={histEndMonth}
                              onChange={(e) => setHistEndMonth(e.target.value)}
                              className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-28 shadow-sm cursor-pointer"
                            >
                              {Array.from({ length: 12 }, (_, index) => {
                                const value = String(index + 1).padStart(2, '0');
                                return <option key={value} value={value}>{t(`months.${index + 1}`)}</option>;
                              })}
                            </select>
                          )}
                          <select
                            value={histEndYear}
                            onChange={(e) => setHistEndYear(e.target.value)}
                            className="block w-full min-w-0 bg-white border border-[#E4E7EC] rounded-xl px-3 py-2 text-sm sm:text-xs font-bold text-[#101828] focus:ring-2 focus:ring-brand-500 outline-none sm:w-24 shadow-sm cursor-pointer"
                          >
                            {Array.from({ length: new Date().getFullYear() - 2000 + 1 }, (_, i) => new Date().getFullYear() - i).map(year => (
                              <option key={year} value={year}>{year}</option>
                            ))}
                          </select>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <button
                onClick={handleUpdateHistory}
                disabled={loadingHistory}
                className="inline-flex min-h-10 items-center justify-center gap-2 px-5 py-2.5 bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50 rounded-xl text-xs font-black transition-all shadow-sm active:scale-95 cursor-pointer"
              >
                {loadingHistory ? (
                  <div className="spinner-premium" style={{ width: 12, height: 12 }} />
                ) : (
                  <Search size={12} />
                )}
                {t('financialReport.refresh')}
              </button>

              <button
                onClick={handlePrintAllCharts}
                disabled={!data?.history || data.history.length === 0}
                title={t('financialReport.printChartsTitle')}
                className="inline-flex min-h-10 items-center justify-center gap-2 px-5 py-2.5 bg-slate-800 hover:bg-slate-900 text-white disabled:opacity-40 disabled:cursor-not-allowed rounded-xl text-xs font-black transition-all shadow-sm active:scale-95 cursor-pointer border border-slate-700"
              >
                <Printer size={12} />
                {t('financialReport.printAll')}
              </button>

              {activeHistoryMetric === 'ca_recouvre' && (
                <label className="inline-flex min-h-10 items-center gap-2 px-2 text-xs font-bold text-[#475467] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showRevenueBackground}
                    onChange={(event) => setShowRevenueBackground(event.target.checked)}
                    className="h-4 w-4 accent-brand-600 cursor-pointer"
                  />
                  {t('financialReport.showRevenueBackground')}
                </label>
              )}
            </div>

            <div className="relative">
              {loadingHistory && (
                <div className="absolute inset-0 z-20 flex items-center justify-center bg-white/70 backdrop-blur-[2px] rounded-3xl transition-all">
                  <div className="flex flex-col items-center gap-2 animate-in fade-in zoom-in duration-200">
                    <div className="spinner-premium" style={{ width: 32, height: 32 }} />
                    <p className="text-[10px] font-black text-brand-600 uppercase tracking-widest">{t('financialReport.calculatingEvolution')}</p>
                  </div>
                </div>
              )}

              {data.history && data.history.length > 0 ? (
                activeHistoryMetric !== 'tableau' ? (
                  <ChartContainer className="h-[380px] w-full">
                    <LineChart
                      data={historyWithObjective}
                      margin={{ top: 20, right: 30, left: 20, bottom: 10 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#F2F4F7" vertical={false} />
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                        interval={0}
                        minTickGap={4}
                        tick={{ fill: '#667085', fontSize: 10, fontWeight: 600 }}
                        angle={-20}
                        textAnchor="end"
                        height={50}
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: '#667085', fontSize: 11 }}
                        tickFormatter={(val) => activeHistoryMetric === 'objectif' || activeHistoryMetric === 'reste_ca_eau' ? `${Number(val).toFixed(0)}%` : fmtNum(val) + "\u00A0DA"}
                        width={activeHistoryMetric === 'objectif' || activeHistoryMetric === 'reste_ca_eau' ? 60 : 100}
                        domain={activeHistoryMetric === 'reste_ca_eau' ? [0, 100] : ['auto', 'auto']}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "#101828",
                          border: "none",
                          borderRadius: "16px",
                          color: "#fff",
                          fontSize: '12px',
                          padding: '12px'
                        }}
                        itemStyle={{ color: "#fff" }}
                        labelStyle={{ color: "#98A2B3", fontWeight: 'bold', marginBottom: '4px' }}
                        content={activeHistoryMetric === 'reste_ca_eau' ? ({ active, payload, label }: any) => {
                          const row = payload?.[0]?.payload;
                          if (!active || !row) return null;
                          return (
                            <div style={{ minWidth: "270px", backgroundColor: "#101828", border: "1px solid #344054", borderRadius: "12px", boxShadow: "0 8px 24px rgba(16, 24, 40, 0.24)", color: "#F9FAFB", fontSize: "14px", lineHeight: 1.5, padding: "14px 16px" }}>
                              <p style={{ borderBottom: "1px solid #344054", color: "#E4E7EC", fontSize: "13px", fontWeight: 700, margin: "0 0 10px", paddingBottom: "8px" }}>{label}</p>
                              <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: "16px", marginBottom: "8px" }}>
                                <span style={{ color: "#FDA4AF", fontWeight: 600 }}>{t('financialReport.waterRevenueRemainingLabel')}</span>
                                <strong style={{ color: "#FFFFFF", fontSize: "15px", whiteSpace: "nowrap" }}>{Number(row.taux_ca_eau_restant).toFixed(2)}%</strong>
                              </div>
                              <div style={{ alignItems: "center", display: "flex", justifyContent: "space-between", gap: "16px" }}>
                                <span style={{ color: "#FCD34D", fontWeight: 600 }}>{t('financialReport.waterRevenueRemainingAmountLabel')}</span>
                                <strong style={{ color: "#FFFFFF", fontSize: "15px", whiteSpace: "nowrap" }}>{fmt(Number(row.montant_ca_eau_restant))}</strong>
                              </div>
                            </div>
                          );
                        } : undefined}
                        formatter={(value: any, name: any) => [
                          activeHistoryMetric === 'objectif' || activeHistoryMetric === 'reste_ca_eau'
                            ? `${Number(value).toFixed(2)}%`
                            : fmt(value),
                          name
                        ]}
                      />
                      <Legend
                        verticalAlign="top"
                        align="right"
                        iconType="circle"
                        wrapperStyle={{ fontSize: '11px', fontWeight: 'bold', paddingBottom: '16px' }}
                      />
                      {activeHistoryMetric !== 'objectif' && activeHistoryMetric !== 'reste_ca_eau' ? (
                        <>
                          {activeHistoryMetric === 'ca_recouvre' && (
                            <>
                              {showRevenueBackground && (
                                <>
                                  <Line
                                    type="monotone"
                                    dataKey="ca_eau"
                                    name={`${t('financialReport.waterRevenue')} (${t('financialReport.background', { defaultValue: 'fond' })})`}
                                    stroke="#0284C7"
                                    strokeWidth={2}
                                    strokeOpacity={0.8}
                                    dot={false}
                                    activeDot={false}
                                    legendType="none"
                                  />
                                  <Line
                                    type="monotone"
                                    dataKey="ca_prest"
                                    name={`${t('financialReport.serviceRevenue')} (${t('financialReport.background', { defaultValue: 'fond' })})`}
                                    stroke="#F5C400"
                                    strokeWidth={2}
                                    strokeOpacity={0.8}
                                    dot={false}
                                    activeDot={false}
                                    legendType="none"
                                  />
                                  <Line
                                    type="monotone"
                                    dataKey="ca_total"
                                    name={`${t('financialReport.totalRevenue')} (${t('financialReport.background', { defaultValue: 'fond' })})`}
                                    stroke="#F0163A"
                                    strokeWidth={3}
                                    strokeOpacity={0.8}
                                    dot={false}
                                    activeDot={false}
                                    legendType="none"
                                  />
                                </>
                              )}
                            </>
                          )}
                          <Line
                            type="monotone"
                            dataKey={
                              activeHistoryMetric === 'creance' ? 'creance_eau' :
                              activeHistoryMetric === 'ca' ? 'ca_eau' :
                              activeHistoryMetric === 'encaissement' ? 'encaissement_eau' :
                              'ca_recouvre_eau'
                            }
                            name={t('financialReport.water')}
                            stroke="#245A83"
                            strokeWidth={3}
                            dot={{ r: 4, stroke: "#245A83", strokeWidth: 2, fill: "#fff" }}
                            activeDot={{ r: 6, strokeWidth: 0 }}
                          />
                          <Line
                            type="monotone"
                            dataKey={
                              activeHistoryMetric === 'creance' ? 'creance_prest' :
                              activeHistoryMetric === 'ca' ? 'ca_prest' :
                              activeHistoryMetric === 'encaissement' ? 'encaissement_prest' :
                              'ca_recouvre_prest'
                            }
                            name={t('financialReport.services')}
                            stroke="#9333EA"
                            strokeWidth={3}
                            dot={{ r: 4, stroke: "#9333EA", strokeWidth: 2, fill: "#fff" }}
                            activeDot={{ r: 6, strokeWidth: 0 }}
                          />
                          <Line
                            type="monotone"
                            dataKey={
                              activeHistoryMetric === 'creance' ? 'creance_total' :
                              activeHistoryMetric === 'ca' ? 'ca_total' :
                              activeHistoryMetric === 'encaissement' ? 'encaissement_total' :
                              'ca_recouvre_total'
                            }
                            name={t('financialReport.total')}
                            stroke="#10B981"
                            strokeWidth={2}
                            strokeDasharray="5 5"
                            dot={false}
                          />
                        </>
                      ) : activeHistoryMetric === 'objectif' ? (
                        <>
                          <ReferenceLine y={90} stroke="#F59E0B" strokeDasharray="4 3" label={{ position: 'insideTopRight', value: 'Seuil 90%', fill: '#F59E0B', fontSize: 10, fontWeight: 700 }} />
                          <Line
                            type="monotone"
                            dataKey="taux_objectif_atteint"
                            name={t('financialReport.targetRate')}
                            stroke="#F59E0B"
                            strokeWidth={3}
                            dot={{ r: 4, stroke: "#F59E0B", strokeWidth: 2, fill: "#fff" }}
                            activeDot={{ r: 6, strokeWidth: 0 }}
                          />
                        </>
                      ) : (
                        <Line
                          type="monotone"
                          dataKey="taux_ca_eau_restant"
                          name={t('financialReport.waterRevenueRemainingLabel')}
                          stroke="#F0163A"
                          strokeWidth={3}
                          dot={{ r: 4, stroke: "#F0163A", strokeWidth: 2, fill: "#fff" }}
                          activeDot={{ r: 6, strokeWidth: 0 }}
                        />
                      )}
                    </LineChart>
                  </ChartContainer>
                ) : (
                  <div className="bg-white border border-[#E4E7EC] rounded-2xl p-4 overflow-auto">
                    <table id="retrospective-table" className="min-w-full divide-y divide-gray-200 text-xs">
                      <thead>
                        <tr className="text-left text-xs text-[#667085] uppercase font-bold">
                          <th className="px-2 py-1 whitespace-nowrap">{t('financialReport.period')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.waterRevenue')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.serviceRevenue')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.totalRevenue')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.recoveredRevenue')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.collection')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.debt')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.recoveryRate')}</th>
                          <th className="px-2 py-1 text-right whitespace-nowrap">{t('financialReport.objectiveReached')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyWithObjective.map((row: any, idx: number) => {
                          const tauxRecov = row.ca_total > 0 ? (Number(row.ca_recouvre_total || 0) / Number(row.ca_total || 1)) * 100 : 0;
                          return (
                            <tr key={row.month || row.label || idx} className="border-t">
                              <td className="px-2 py-1 align-top whitespace-nowrap">{row.label}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.ca_eau || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.ca_prest || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.ca_total || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.ca_recouvre_total || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.encaissement_total || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{fmt(row.creance_total || 0)}</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{tauxRecov.toFixed(2)}%</td>
                              <td className="px-2 py-1 text-right align-top whitespace-nowrap">{(Number(row.taux_objectif_atteint || 0)).toFixed(2)}%</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <div className="flex flex-col items-center justify-center h-60 gap-2 border-2 border-dashed border-[#E4E7EC] rounded-3xl bg-[#F9FAFB]">
                  <p className="text-sm font-bold text-[#667085]">{t('financialReport.noHistory')}</p>
                  <p className="text-xs text-[#98A2B3]">{t('financialReport.reloadHistory')}</p>
                </div>
              )}
            </div>
          </div>

        </>
      )}
    </div>
  );
}

