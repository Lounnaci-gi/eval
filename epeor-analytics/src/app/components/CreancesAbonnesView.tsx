"use client";

import { useEffect, useState, useMemo, useCallback, Fragment } from "react";
import { useTranslation } from "react-i18next";
import "../../lib/i18n";
import {
  ChevronRight, ChevronDown, Search, Printer, MapPin, Calendar, Users, FileSpreadsheet,
} from "lucide-react";
import { apiUrlObject } from "../lib/api";
import { appendSecteurParam, showAlert, showConfirm } from "./utils";
import { BackToDashboardButton, SecteurDropdown } from "./ui";
import { escapeHtml } from "../../lib/escape";

const NUMERIC_SORT_KEYS = new Set(["montant_creance", "nombre_creance"]);

type NoticeHistoryEntry = {
  id: number;
  date_edition: string;
};

const isNoticeHistoryEntry = (entry: unknown): entry is NoticeHistoryEntry =>
  typeof entry === 'object' &&
  entry !== null &&
  'id' in entry &&
  typeof entry.id === 'number' &&
  'date_edition' in entry &&
  typeof entry.date_edition === 'string';

const normalizeQuartierName = (value: string) =>
  value.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const quartierArabicTranslations: Record<string, string> = {
  'cite 1er nov': 'حي أول نوفمبر',
  'cite 1er novembre': 'حي أول نوفمبر',
  'cite du 1er novembre': 'حي أول نوفمبر',
};

const translateQuartierNameToArabic = (value: string) =>
  quartierArabicTranslations[normalizeQuartierName(value)] ?? value;

export function CreancesAbonnesView({
  onBack,
  selectedSecteur = '',
  sectors = [],
  uniteLabel = '',
  onSecteurChange,
  sectorsLoading = false,
  allowAll = false,
}: any) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "ar" ? "ar-DZ" : "fr-FR";
  const secteurLabel = selectedSecteur
    ? (sectors.find((s: { code: string; libelle: string }) => s.code === selectedSecteur)?.libelle ?? selectedSecteur)
    : null;

  // ─── Hover card state ────────────────────────────────────────────
  const [hoveredAbonne, setHoveredAbonne] = useState<any | null>(null);
  const [hoverPosition, setHoverPosition] = useState<{ x: number, y: number }>({ x: 0, y: 0 });

  const handleMouseMove = (e: React.MouseEvent) => {
    const x = e.clientX;
    const y = e.clientY;
    const width = Math.min(320, window.innerWidth - 32);
    const height = 280;
    const padding = 15;
    
    let targetX = x + padding;
    let targetY = y + padding;
    
    if (x + width + padding > window.innerWidth) {
      targetX = Math.max(8, x - width - padding);
    }
    if (y + height + padding > window.innerHeight) {
      targetY = Math.max(8, y - height - padding);
    }
    // Clamp within viewport
    targetX = Math.max(8, Math.min(targetX, window.innerWidth - width - 8));
    targetY = Math.max(8, Math.min(targetY, window.innerHeight - height - 8));
    
    setHoverPosition({ x: targetX, y: targetY });
  };

  const formatTransmissionDate = (dateStr: string) => {
    if (!dateStr) return t("subscriberDebt.unknownDate");
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString(locale, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch {
      return dateStr;
    }
  };

  // ─── Raw data from API ───────────────────────────────────────────
  const [allSubscribers, setAllSubscribers] = useState<any[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataLoaded, setDataLoaded] = useState(false);
  const [includesSansCreance, setIncludesSansCreance] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ─── Filter UI state ──────────────────────────────────────────────
  const [filterExpanded, setFilterExpanded] = useState(false);

  // ─── Filter state ────────────────────────────────────────────────
  const [allQuartiers, setAllQuartiers] = useState<{code: string, name: string}[]>([]);
  const [customQuartiers, setCustomQuartiers] = useState<string[]>([]);
  const [newQuartierInput, setNewQuartierInput] = useState<string>('');
  const [customTournees, setCustomTournees] = useState<string[]>([]);
  const [newTourneeInput, setNewTourneeInput] = useState('');
  const [customCodesAbonnes, setCustomCodesAbonnes] = useState<string[]>([]);
  const [newCodeAbonneInput, setNewCodeAbonneInput] = useState('');
  const [montantOp, setMontantOp] = useState<'>='|'='|'<='>('>=');
  const [montantVal, setMontantVal] = useState('');
  const [nbCreanceOp, setNbCreanceOp] = useState<'>='|'='|'<='>('>=');
  const [nbCreanceVal, setNbCreanceVal] = useState('');
  const [dernierPaiementDays, setDernierPaiementDays] = useState('');
  const [dernierPaiementOp, setDernierPaiementOp] = useState<'>'|'='|'<'>('>');

  // ─── Results state ───────────────────────────────────────────────
  const [results, setResults] = useState<any[] | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState('montant_creance');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [filterTypesAbon, setFilterTypesAbon] = useState<string[]>([]);
  const [filterEtatsCpt, setFilterEtatsCpt] = useState<string[]>([]);
  const [filterTourneesTable, setFilterTourneesTable] = useState<string[]>([]);
  const [selectedNumabs, setSelectedNumabs] = useState<string[]>([]);
  const [showNoticeLanguageMenu, setShowNoticeLanguageMenu] = useState(false);
  const [noticeHistorySubscriber, setNoticeHistorySubscriber] = useState<any | null>(null);
  const [noticeHistoryEntries, setNoticeHistoryEntries] = useState<NoticeHistoryEntry[]>([]);
  const [noticeHistoryLoading, setNoticeHistoryLoading] = useState(false);
  const [noticeHistorySaving, setNoticeHistorySaving] = useState(false);
  const PAGE_SIZE = 20;

  const fmt = (n: number) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(n).replace(/[\u202F\u00A0]/g, ' ') + "\u00A0DA";

  const normalizeTournee = useCallback((value: any) => {
    const digits = String(value ?? "").trim().replace(/\D/g, "");
    return digits ? digits.padStart(3, "0") : "";
  }, []);

  const normalizeCodeAbonne = useCallback((value: any) => {
    return String(value ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  }, []);

  const translateProcedure = (step?: string | null) =>
    step === "Enregistrement au tribunal" || step === "Enregistrement du dossier au tribunal"
      ? t("subscriberDebt.courtRegistration")
      : step || t("subscriberDebt.none");

  const formatLastPayment = (value: string) =>
    value === "Aucun" ? t("subscriberDebt.none") : value;

  const loadData = useCallback(async (includeSansCreance = false): Promise<any[] | null> => {
    setDataLoading(true);
    setError(null);
    setDataLoaded(false);
    setResults(null);
    setAllSubscribers([]);
    setAllQuartiers([]);
    try {
      const url = apiUrlObject('/creances_abonnes');
      appendSecteurParam(url, selectedSecteur);
      if (includeSansCreance) {
        url.searchParams.set('include_sans_creance', 'true');
      }
      const res = await fetch(url.toString());
      const data = await res.json();
      if (data.error) {
        setError(data.error);
        setIncludesSansCreance(false);
        return null;
      }
      const subscribers = data.subscribers || [];
      setAllSubscribers(subscribers);
      setAllQuartiers(data.quartiers || []);
      setIncludesSansCreance(includeSansCreance);
      setDataLoaded(true);
      return subscribers;
    } catch {
      setError(t("subscriberDebt.backendUnavailable"));
      setIncludesSansCreance(false);
      return null;
    } finally {
      setDataLoading(false);
    }
  }, [selectedSecteur, t]);

  useEffect(() => { loadData(false); }, [loadData]);

  // ─── Day helper ──────────────────────────────────────────────────
  const daysSince = useCallback((raw: string | null): number | null => {
    if (!raw || raw.length !== 8) return null;
    try {
      const y = parseInt(raw.slice(0, 4));
      const m = parseInt(raw.slice(4, 6)) - 1;
      const d = parseInt(raw.slice(6, 8));
      const diff = Date.now() - new Date(y, m, d).getTime();
      return Math.floor(diff / 86400000);
    } catch { return null; }
  }, []);

  const toggleContentieux = async (s: any) => {
    const newVal = !s.is_contentieux;
    if (!newVal && s.transmis_cours) {
      void showAlert(t("subscriberDebt.cannotWithdrawTransmission"), {
        text: t("subscriberDebt.transmissionBlockedWithStep", {
          step: translateProcedure(s.active_demarche),
        }),
        icon: "error",
      });
      return;
    }
    const confirmationTitle = newVal
      ? t("subscriberDebt.sendToLegal")
      : t("subscriberDebt.withdrawTransmission");
    const confirmationText = newVal
      ? t("subscriberDebt.confirmSendToLegal")
      : t("subscriberDebt.confirmWithdrawTransmission");
    const confirmationHtml = `
      <div style="text-align:left; line-height:1.5;">
        <p>${confirmationText}</p>
        <ul style="margin:8px 0 0 16px; padding:0;">
          <li><strong>${t("subscriberDebt.subscriberCode")} :</strong> ${s.numab || "—"}</li>
          <li><strong>${t("subscriberDebt.nameAndSurname")} :</strong> ${s.name || "—"}</li>
          <li><strong>${t("subscriberDebt.debtAmount")} :</strong> ${fmt(s.montant_creance || 0)}</li>
        </ul>
      </div>`;

    const confirmResult = await showConfirm("", {
      title: confirmationTitle,
      html: confirmationHtml,
      icon: "question",
      confirmButtonText: newVal ? t("subscriberDebt.yesSend") : t("subscriberDebt.yesWithdraw"),
      cancelButtonText: t("subscriberDebt.no"),
    });

    if (!confirmResult.isConfirmed) {
      return;
    }

    // Optimistic update
    setAllSubscribers(prev => prev.map(x => x.numab === s.numab ? { ...x, is_contentieux: newVal } : x));
    setResults(prev => prev ? prev.map(x => x.numab === s.numab ? { ...x, is_contentieux: newVal } : x) : null);

    try {
      const url = apiUrlObject(`/api/abonne/${s.numab}/legal_status`);
      const res = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_contentieux: newVal })
      });
      if (!res.ok) {
        let errMsg = t("subscriberDebt.legalStatusUpdateError");
        try {
          const errData = await res.json();
          if (errData && errData.detail) {
            errMsg = errData.detail;
          }
        } catch {}
        throw new Error(errMsg);
      }
    } catch (e: any) {
      // Revert on error
      setAllSubscribers(prev => prev.map(x => x.numab === s.numab ? { ...x, is_contentieux: !newVal } : x));
      setResults(prev => prev ? prev.map(x => x.numab === s.numab ? { ...x, is_contentieux: !newVal } : x) : null);
      void showAlert(e.message || t("subscriberDebt.legalStatusUpdateError"), { icon: "error" });
    }
  };

  const noticeHistoryUrl = (numab: string) =>
    apiUrlObject(`/api/abonne/${encodeURIComponent(numab)}/mises_en_demeure`).toString();

  const fetchNoticeHistory = async (numab: string): Promise<NoticeHistoryEntry[]> => {
    const response = await fetch(noticeHistoryUrl(numab));
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.detail || t("subscriberDebt.noticeHistoryLoadError"));
    }
    if (!Array.isArray(data.history) || !data.history.every(isNoticeHistoryEntry)) {
      throw new Error(t("subscriberDebt.invalidNoticeHistoryResponse"));
    }
    return data.history;
  };

  const openNoticeHistory = async (subscriber: any) => {
    setNoticeHistorySubscriber(subscriber);
    setNoticeHistoryEntries([]);
    setNoticeHistoryLoading(true);
    try {
      setNoticeHistoryEntries(await fetchNoticeHistory(subscriber.numab));
    } catch (error) {
      setNoticeHistorySubscriber(null);
      void showAlert(
        error instanceof Error ? error.message : t("subscriberDebt.noticeHistoryLoadError"),
        { icon: "error" }
      );
    } finally {
      setNoticeHistoryLoading(false);
    }
  };

  const recordNoticeAsSent = async () => {
    const subscriber = noticeHistorySubscriber;
    if (!subscriber || noticeHistorySaving) return;

    const confirmation = await showConfirm("", {
      title: t("subscriberDebt.confirmNoticeSend"),
      text: t("subscriberDebt.confirmNoticeSendText", { name: subscriber.name || subscriber.numab }),
      icon: "question",
      confirmButtonText: t("subscriberDebt.saveNoticeSend"),
      cancelButtonText: t("subscriberDebt.cancel"),
    });
    if (!confirmation.isConfirmed) return;

    setNoticeHistorySaving(true);
    try {
      const response = await fetch(noticeHistoryUrl(subscriber.numab), { method: "POST" });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || t("subscriberDebt.noticeSendSaveError"));
      }
      if (!isNoticeHistoryEntry(data.entry)) {
        throw new Error(t("subscriberDebt.invalidNoticeSendResponse"));
      }
      setNoticeHistoryEntries(previous =>
        [...previous, data.entry].sort((a, b) =>
          b.date_edition.localeCompare(a.date_edition) || b.id - a.id
        )
      );
      void showAlert(
        t("subscriberDebt.noticeSendSaved", { date: formatNoticeHistoryDate(data.entry.date_edition) }),
        { icon: "success" }
      );
    } catch (error) {
      void showAlert(
        error instanceof Error ? error.message : t("subscriberDebt.noticeSendSaveError"),
        { icon: "error" }
      );
    } finally {
      setNoticeHistorySaving(false);
    }
  };

  const formatNoticeHistoryDate = (date: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : date;
  };

  // ─── Apply filters ───────────────────────────────────────────────
  const applyFilters = async () => {
    setPage(1);
    setSearch('');

    const wantsZeroCreance = montantVal.trim() === '0' && montantOp === '=';
    let source = allSubscribers;
    if (wantsZeroCreance !== includesSansCreance) {
      const loaded = await loadData(wantsZeroCreance);
      if (loaded === null) return;
      source = loaded;
    }

    let filtered = [...source];

    if (!wantsZeroCreance) {
      filtered = filtered.filter(s => {
        const nb = Number(s.nombre_creance ?? 0);
        const montant = Number(s.montant_creance ?? 0);
        return nb > 0 || montant >= 0.01;
      });
    }
    // 0+1. Quartier / Tournées / Codes abonnés — filtre inclusif (OR)
    // Un abonné est retenu s'il correspond à au moins un critère parmi les trois listes.
    const hasQuartierFilter = customQuartiers.length > 0;
    const hasTourneeFilter = customTournees.length > 0;
    const hasCodeAbonneFilter = customCodesAbonnes.length > 0;
    if (hasQuartierFilter || hasTourneeFilter || hasCodeAbonneFilter) {
      filtered = filtered.filter((s) => {
        const matchesQuartier = hasQuartierFilter
          ? customQuartiers.includes(s.quartier_code)
          : false;
        const matchesTournee = hasTourneeFilter
          ? customTournees.includes(normalizeTournee(s.tournee))
          : false;
        const matchesCode = hasCodeAbonneFilter
          ? customCodesAbonnes.includes(normalizeCodeAbonne(s.numab))
          : false;
        return matchesQuartier || matchesTournee || matchesCode;
      });
    }

    // 2. Montant filter
    if (montantVal.trim() !== '') {
      const threshold = parseFloat(montantVal);
      if (!isNaN(threshold)) {
        filtered = filtered.filter(s => {
          const montant = Number(s.montant_creance ?? 0);
          const facturesImpayees = Number(s.nombre_creance ?? s.factures_count ?? s.nb_factures ?? 0);

          if (threshold === 0 && montantOp === '=') {
            return montant === 0 && facturesImpayees === 0;
          }

          if (montantOp === '>=') return montant >= threshold;
          if (montantOp === '=') return Math.abs(montant - threshold) < 0.01;
          if (montantOp === '<=') return montant <= threshold;
          return true;
        });
      }
    }

    // 3. Nombre créances filter
    if (nbCreanceVal.trim() !== '') {
      const threshold = parseInt(nbCreanceVal);
      if (!isNaN(threshold)) {
        filtered = filtered.filter(s => {
          if (nbCreanceOp === '>=') return s.nombre_creance >= threshold;
          if (nbCreanceOp === '=')  return s.nombre_creance === threshold;
          if (nbCreanceOp === '<=') return s.nombre_creance <= threshold;
          return true;
        });
      }
    }

    // 4. Dernière date de paiement filter
    if (dernierPaiementDays.trim() !== '') {
      const threshold = parseInt(dernierPaiementDays);
      if (!isNaN(threshold)) {
        filtered = filtered.filter(s => {
          const days = daysSince(s.raw_last_payment);
          // days === null means "never paid" → treat as infinite days ago
          const effectiveDays = days === null ? Infinity : days;
          if (dernierPaiementOp === '>') return effectiveDays > threshold;
          if (dernierPaiementOp === '=') return days !== null && Math.abs(effectiveDays - threshold) < 1;
          if (dernierPaiementOp === '<') return days !== null && effectiveDays < threshold;
          return true;
        });
      }
    }

    setFilterTypesAbon([]);
    setFilterEtatsCpt([]);
    setFilterTourneesTable([]);
    setSortKey('montant_creance');
    setSortDir('desc');
    setResults(filtered);
  };

  const resetFilters = () => {
    setCustomQuartiers([]);
    setNewQuartierInput('');
    setCustomTournees([]);
    setNewTourneeInput('');
    setCustomCodesAbonnes([]);
    setNewCodeAbonneInput('');
    setMontantOp('>='); setMontantVal('');
    setNbCreanceOp('>='); setNbCreanceVal('');
    setDernierPaiementOp('>'); setDernierPaiementDays('');
    setFilterTypesAbon([]);
    setFilterEtatsCpt([]);
    setFilterTourneesTable([]);
    setSortKey('montant_creance');
    setSortDir('desc');
    setResults(null);
    setSearch('');
    setPage(1);
    if (includesSansCreance) {
      void loadData(false);
    }
  };

  const handleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir(d => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  const addTournee = () => {
    const trimmed = newTourneeInput.trim().toUpperCase();
    if (!trimmed) return;
    
    // Extract only digits from the input
    const digits = trimmed.replace(/\D/g, '');
    
    // Validate: must have 1-3 digits
    if (!digits || digits.length > 3) {
      void showAlert(t("subscriberDebt.tourNumberRange"), { icon: "warning" });
      return;
    }
    
    // Format as xxx (e.g., 002, 015, 123)
    const formatted = digits.padStart(3, '0');
    
    if (!customTournees.includes(formatted)) {
      setCustomTournees(prev => [...prev, formatted]);
      setNewTourneeInput('');
    } else {
      void showAlert(t("subscriberDebt.alreadyAdded", { value: formatted }), { icon: "warning" });
    }
  };

  const removeTournee = (t: string) => {
    setCustomTournees(prev => prev.filter(x => x !== t));
  };

  const addQuartier = (code: string) => {
    if (!code) return;
    if (!customQuartiers.includes(code)) {
      setCustomQuartiers(prev => [...prev, code]);
      setNewQuartierInput('');
    } else {
      const q = allQuartiers.find(q => q.code === code);
      void showAlert(t("subscriberDebt.districtAlreadyAdded", { value: q ? q.code + ' - ' + q.name : code }), { icon: 'warning' });
    }
  };

  const removeQuartier = (code: string) => {
    setCustomQuartiers(prev => prev.filter(x => x !== code));
  };

  const addCodeAbonne = () => {
    const trimmed = newCodeAbonneInput.trim().toUpperCase();
    if (!trimmed) return;

    const normalized = trimmed.replace(/[^A-Z0-9]/g, '');
    if (!normalized) {
      void showAlert(t("subscriberDebt.invalidSubscriberCode"), { icon: 'warning' });
      return;
    }
    if (normalized.length > 6) {
      void showAlert(t("subscriberDebt.subscriberCodeMaxLength"), { icon: 'warning' });
      return;
    }

    if (!customCodesAbonnes.includes(normalized)) {
      setCustomCodesAbonnes(prev => [...prev, normalized]);
      setNewCodeAbonneInput('');
    } else {
      void showAlert(t("subscriberDebt.alreadyAdded", { value: normalized }), { icon: 'warning' });
    }
  };

  const removeCodeAbonne = (code: string) => {
    setCustomCodesAbonnes(prev => prev.filter(x => x !== code));
  };

  const filterOptions = useMemo(() => {
    const base = results ?? [];
    const types = [...new Set(base.map((s: any) => s.type_abon).filter((v: string) => v && v !== '—'))].sort((a, b) =>
      a.localeCompare(b, 'fr')
    );
    const etats = [...new Set(base.map((s: any) => s.etat_cpt).filter((v: string) => v && v !== '—'))].sort((a, b) =>
      a.localeCompare(b, 'fr')
    );
    const tournees = [...new Set(base.map((s: any) => s.tournee).filter((v: string) => v && v !== '—'))].sort((a, b) =>
      a.localeCompare(b, 'fr', { numeric: true })
    );
    return { types, etats, tournees };
  }, [results]);

  const searchFiltered = useMemo(() => {
    const q = search.toLowerCase();
    return (results ?? []).filter(
      (s: any) =>
        !q ||
        s.numab?.toLowerCase().includes(q) ||
        s.name?.toLowerCase().includes(q) ||
        s.type_abon?.toLowerCase().includes(q) ||
        s.etat_cpt?.toLowerCase().includes(q) ||
        s.adresse?.toLowerCase().includes(q)
    );
  }, [results, search]);

  const columnFiltered = useMemo(() => {
    return searchFiltered.filter((s: any) => {
      if (filterTypesAbon.length > 0 && !filterTypesAbon.includes(s.type_abon)) return false;
      if (filterEtatsCpt.length > 0 && !filterEtatsCpt.includes(s.etat_cpt)) return false;
      if (filterTourneesTable.length > 0 && !filterTourneesTable.includes(s.tournee)) return false;
      return true;
    });
  }, [searchFiltered, filterTypesAbon, filterEtatsCpt, filterTourneesTable]);

  const hasTableColumnFilters =
    filterTypesAbon.length > 0 || filterEtatsCpt.length > 0 || filterTourneesTable.length > 0;

  const addTableFilter = (
    value: string,
    selected: string[],
    setter: (next: string[]) => void
  ) => {
    if (!value || selected.includes(value)) return;
    setter([...selected, value]);
    setPage(1);
  };

  const removeTableFilter = (
    value: string,
    selected: string[],
    setter: (next: string[]) => void
  ) => {
    setter(selected.filter(v => v !== value));
    setPage(1);
  };

  const sorted = useMemo(() => {
    const list = [...columnFiltered];
    list.sort((a: any, b: any) => {
      let cmp = 0;
      if (sortKey === 'raw_last_payment') {
        const va = a.raw_last_payment || '';
        const vb = b.raw_last_payment || '';
        if (!va && !vb) cmp = 0;
        else if (!va) cmp = 1;
        else if (!vb) cmp = -1;
        else cmp = va.localeCompare(vb);
      } else if (NUMERIC_SORT_KEYS.has(sortKey)) {
        cmp = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
      } else {
        const va = (a[sortKey] ?? '').toString().toLowerCase();
        const vb = (b[sortKey] ?? '').toString().toLowerCase();
        cmp = va.localeCompare(vb, 'fr', { numeric: true });
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [columnFiltered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const visibleNumabs = paged.map((s: any) => s.numab).filter(Boolean);
  const allVisibleSelected = visibleNumabs.length > 0 && visibleNumabs.every(id => selectedNumabs.includes(id));
  const selectedCount = selectedNumabs.length;
  const selectedRows = useMemo(
    () => selectedCount > 0 ? sorted.filter((s: any) => selectedNumabs.includes(s.numab)) : sorted,
    [selectedCount, selectedNumabs, sorted]
  );

  const tableTotals = useMemo(
    () => ({
      count: sorted.length,
      factures: sorted.reduce((a: number, s: any) => a + (s.nombre_creance || 0), 0),
      montant: sorted.reduce((a: number, s: any) => a + (s.montant_creance || 0), 0),
    }),
    [sorted]
  );

  const Th = ({
    label,
    field,
    align = 'left',
    px = 'px-6',
  }: {
    label: string;
    field: string;
    align?: 'left' | 'center' | 'right';
    px?: string;
  }) => {
    const active = sortKey === field;
    const alignCls =
      align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : '';
    return (
      <th
        className={`${px} py-5 ${alignCls} cursor-pointer select-none group`}
        onClick={() => handleSort(field)}
      >
        <span
          className={`inline-flex items-center gap-1.5 ${align === 'center' ? 'justify-center w-full' : ''} ${align === 'right' ? 'justify-end w-full' : ''}`}
        >
          {align === 'right' && (
            <span className={`text-[10px] ${active ? 'text-brand-600' : 'text-[#D0D5DD] group-hover:text-[#98A2B3]'}`}>
              {active ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
            </span>
          )}
          <span className={active ? 'text-brand-600' : 'group-hover:text-[#101828]'}>{label}</span>
          {align !== 'right' && (
            <span className={`text-[10px] ${active ? 'text-brand-600' : 'text-[#D0D5DD] group-hover:text-[#98A2B3]'}`}>
              {active ? (sortDir === 'asc' ? '▲' : '▼') : '⇅'}
            </span>
          )}
        </span>
      </th>
    );
  };

  const exportCSV = () => {
    const header = [
      t("subscriberDebt.subscriberCode"),
      t("subscriberDebt.nameOrCompany"),
      t("subscriberDebt.address"),
      t("subscriberDebt.block"),
      t("subscriberDebt.doorNumber"),
      t("subscriberDebt.subscriberType"),
      t("subscriberDebt.typeCode"),
      t("subscriberDebt.accountStatusShort"),
      t("subscriberDebt.statusCode"),
      t("subscriberDebt.meterSerialNumber"),
      t("subscriberDebt.districtCode"),
      t("subscriberDebt.districtName"),
      t("subscriberDebt.tour"),
      t("subscriberDebt.lastPayment"),
      t("subscriberDebt.unpaidInvoices"),
      t("subscriberDebt.debtAmountDA"),
      t("subscriberDebt.status"),
    ];
    const rows = selectedRows.map((s: any) => [
      s.numab,
      s.name,
      s.adresse || '—',
      s.bloc || '—',
      s.ndom || '—',
      s.type_abon || '—',
      s.type_abon_code || '—',
      s.etat_cpt || '—',
      s.etat_cpt_code || '—',
      s.numser || '—',
      s.quartier_code || '—',
      s.quartier_name || '—',
      s.tournee,
      formatLastPayment(s.derniere_date_paiement),
      s.nombre_creance,
      s.montant_creance,
      s.is_contentieux ? t("subscriberDebt.sentToLegal") : ''
    ]);
    const csv = [header, ...rows].map(r => r.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `subscriber-debts.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // Utiliser escapeHtml centralisé (&, <, >, ", ', /) — importé depuis lib/escape
  // (pas de rédéfinition locale incomplète)

  const printCreanciersList = () => {
    if (sorted.length === 0) return;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("subscriberDebt.allowPopupsToPrint"), {
        title: t("subscriberDebt.permissionRequired"),
        icon: 'warning',
      });
      return;
    }

    const filterParts: string[] = [];
    if (customQuartiers.length > 0) {
      const labels = customQuartiers.map(code => {
        const q = allQuartiers.find(q => q.code === code);
        return q ? `${q.code} - ${q.name}` : code;
      });
      filterParts.push(`${t("subscriberDebt.districts")}: ${labels.join(', ')}`);
    }
    if (filterTypesAbon.length > 0) filterParts.push(`${t("subscriberDebt.types")}: ${filterTypesAbon.join(', ')}`);
    if (filterEtatsCpt.length > 0) filterParts.push(`${t("subscriberDebt.states")}: ${filterEtatsCpt.join(', ')}`);
    if (filterTourneesTable.length > 0) filterParts.push(`${t("subscriberDebt.tours")}: ${filterTourneesTable.join(', ')}`);
    if (search.trim()) filterParts.push(`${t("subscriberDebt.search")}: ${search.trim()}`);
    const filtersLine = filterParts.length > 0 ? filterParts.join(' · ') : t("subscriberDebt.noActiveTableFilter");

    const montantCibleLabel = montantVal.trim()
      ? `${OP_OPTIONS.find(o => o.value === montantOp)?.label ?? montantOp} ${montantVal}\u00A0DA`
      : t("subscriberDebt.notDefinedAllAmounts");

    const joursCibleLabel = dernierPaiementDays.trim()
      ? `${DAY_OP_OPTIONS.find(o => o.value === dernierPaiementOp)?.label ?? dernierPaiementOp} · ${dernierPaiementDays} ${t("subscriberDebt.days")}`
      : t("subscriberDebt.notDefinedAllAges");

    const montantFmt = (n: number) =>
      new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        .format(n)
        .replace(/[\u202F\u00A0]/g, ' ') + '\u00A0DA';

    const printTotals = {
      count: selectedRows.length,
      factures: selectedRows.reduce((a: number, s: any) => a + (s.nombre_creance || 0), 0),
      montant: selectedRows.reduce((a: number, s: any) => a + (s.montant_creance || 0), 0),
    };

    const rowsHtml = selectedRows
      .map(
        (s: any, i: number) => {
          return `
        <tr>
          <td style="text-align:center;color:#98A2B3;font-weight:700;">${i + 1}</td>
          <td class="font-bold-black">${escapeHtml(s.numab)}</td>
          <td class="font-bold-black">${escapeHtml(s.name)}</td>
          <td>${escapeHtml(s.adresse)}</td>
          <td>${escapeHtml(s.bloc)}</td>
          <td>${escapeHtml(s.ndom)}</td>
          <td>${escapeHtml(s.type_abon)}</td>
          <td>${escapeHtml(s.etat_cpt)}</td>
          <td>${escapeHtml(s.numser)}</td>
          <td class="tournee-badge">${escapeHtml(s.tournee)}</td>
          <td>${escapeHtml(formatLastPayment(s.derniere_date_paiement))}</td>
          <td style="text-align:center;font-weight:700;">${s.nombre_creance ?? 0}</td>
          <td class="amount-cell" style="text-align:right;font-weight:700;color:#E11D48;">${montantFmt(s.montant_creance || 0)}</td>
          <td style="text-align:center;font-weight:700;color:${s.is_contentieux ? '#E11D48' : '#667085'}">${s.is_contentieux ? t("subscriberDebt.transmitted") : ''}</td>
          <td class="observation-cell"></td>
        </tr>`;
        }
      )
      .join('');

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="${i18n.language}" dir="${i18n.language === "ar" ? "rtl" : "ltr"}">
        <head>
          <title>${t("subscriberDebt.printListTitle")}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              color: #101828;
              margin: 40px;
              font-size: 10px;
              line-height: 1.4;
            }
            .header {
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-bottom: 2px solid #F2F4F7;
              padding-bottom: 20px;
              margin-bottom: 25px;
            }
            .logo-section { display: flex; align-items: center; gap: 12px; }
            .logo-text { font-size: 14px; font-weight: 900; color: #245A83; }
            .company-name { font-size: 9px; font-weight: 700; color: #667085; text-transform: uppercase; }
            .title-section { text-align: right; }
            .title { font-size: 18px; font-weight: 900; margin: 0; }
            .subtitle { font-size: 11px; color: #667085; margin: 4px 0 0 0; }
            .filters { font-size: 10px; color: #667085; margin-bottom: 20px; font-style: italic; }
            .meta-grid {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 12px;
              background-color: #F9FAFB;
              border: 1px solid #E4E7EC;
              border-radius: 12px;
              padding: 12px 20px;
              margin-bottom: 25px;
            }
            .meta-grid-criteria {
              display: grid;
              grid-template-columns: repeat(2, 1fr);
              gap: 12px;
              background-color: #F5F3FF;
              border: 1px solid #DDD6FE;
              border-radius: 12px;
              padding: 12px 20px;
              margin-bottom: 25px;
            }
            .meta-label { font-size: 9px; font-weight: 700; color: #98A2B3; text-transform: uppercase; }
            .meta-value { font-size: 11px; font-weight: 700; color: #344054; }
            table { width: 100%; border-collapse: collapse; }
            thead { display: table-header-group; }
            tr { page-break-inside: avoid; }
            th {
              background-color: #F9FAFB;
              color: #475467;
              font-size: 8px;
              text-transform: uppercase;
              font-weight: 700;
              border-bottom: 2px solid #EAECF0;
              padding: 8px 6px;
              text-align: left;
            }
            td {
              border-bottom: 1px solid #EAECF0;
              padding: 7px 6px;
              color: #475467;
            }
            td.amount-cell, .meta-value { white-space: nowrap; }
            .font-bold-black { font-weight: 700; color: #101828; }
            .tournee-badge { font-weight: 700; color: #245A83; }
            .observation-cell {
              min-width: 90px;
              min-height: 1.4em;
              background-color: #fff;
            }
            tfoot td {
              background-color: #f1f5f9;
              color: #101828;
              font-weight: 700;
              border-top: 1px solid #94a3b8;
              border-bottom: 1px solid #94a3b8;
              padding: 12px 6px;
            }
            @page {
              size: A4 landscape;
              margin: 12mm;
            }
            @media print {
              body { margin: 0; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="ADE" style="height: 40px; width: auto;" onerror="this.style.display='none'" />
              <div>
                <div class="logo-text">HydroPilot</div>
                <div class="company-name">${t("subscriberDebt.companyName")}</div>
              </div>
            </div>
            <div class="title-section">
              <h1 class="title">${t("subscriberDebt.printListTitle")}</h1>
              <p class="subtitle">${t("subscriberDebt.printListSubtitle")}</p>
            </div>
          </div>
          <p class="filters">${escapeHtml(filtersLine)}</p>
          <div class="meta-grid">
            <div><div class="meta-label">${t("subscriberDebt.editionDate")}</div><div class="meta-value">${new Date().toLocaleDateString(locale)}</div></div>
            <div><div class="meta-label">${t("subscriberDebt.subscriberCount")}</div><div class="meta-value">${printTotals.count}</div></div>
            <div><div class="meta-label">${t("subscriberDebt.totalDebt")}</div><div class="meta-value" style="color:#E11D48;">${montantFmt(printTotals.montant)}</div></div>
            <div><div class="meta-label">${t("subscriberDebt.totalUnpaidInvoices")}</div><div class="meta-value">${printTotals.factures.toLocaleString(locale)}</div></div>
            <div><div class="meta-label">${t("subscriberDebt.targetAmountCriterion")}</div><div class="meta-value">${escapeHtml(montantCibleLabel)}</div></div>
            <div><div class="meta-label">${t("subscriberDebt.targetAgeCriterion")}</div><div class="meta-value">${escapeHtml(joursCibleLabel)}</div></div>
          </div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>${t("subscriberDebt.subscriberCode")}</th>
                <th>${t("subscriberDebt.nameOrCompany")}</th>
                <th>${t("subscriberDebt.address")}</th>
                <th>${t("subscriberDebt.block")}</th>
                <th>${t("subscriberDebt.doorNumber")}</th>
                <th>${t("subscriberDebt.subscriberType")}</th>
                <th>${t("subscriberDebt.accountStatusShort")}</th>
                <th>${t("subscriberDebt.meterSerialNumberShort")}</th>
                <th>${t("subscriberDebt.tour")}</th>
                <th>${t("subscriberDebt.lastPayment")}</th>
                <th style="text-align:center">${t("subscriberDebt.invoices")}</th>
                <th style="text-align:right">${t("subscriberDebt.targetAmount")}</th>
                <th style="text-align:center">${t("subscriberDebt.status")}</th>
                <th>${t("subscriberDebt.observation")}</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
            <tfoot>
              <tr>
                <td colspan="12" style="text-transform:uppercase;letter-spacing:0.05em;">${t("subscriberDebt.grandTotal")} — ${t("subscriberDebt.subscriberCount")}: ${printTotals.count}</td>
                <td style="text-align:center;">${printTotals.factures.toLocaleString(locale)}</td>
                <td class="amount-cell" style="text-align:right;color:#e11d48;">${montantFmt(printTotals.montant)}</td>
                <td colspan="2" class="observation-cell"></td>
              </tr>
            </tfoot>
          </table>
          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }, 300);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const printMisesEnDemeure = (language: 'fr' | 'en' | 'ar') => {
    if (selectedCount === 0 || selectedRows.length === 0) return;

    const copy = {
      fr: {
        locale: 'fr-FR',
        currency: '\u00A0DA',
        company: t("subscriberDebt.companyName"),
        datePrefix: t("subscriberDebt.noticeDatePrefix"),
        recipient: t("subscriberDebt.noticeRecipient"),
        missingAddress: t("subscriberDebt.noticeMissingAddress"),
        block: t("subscriberDebt.block"),
        subscriberCode: t("subscriberDebt.subscriberCode"),
        title: t("subscriberDebt.noticeTitle"),
        subject: t("subscriberDebt.noticeSubject"),
        salutation: t("subscriberDebt.noticeSalutation"),
        balance: t("subscriberDebt.noticeBalance"),
        invoiceCount: (count: number) => t("subscriberDebt.noticeInvoiceCount", { count: new Intl.NumberFormat('fr-FR').format(count) }),
        demand: t("subscriberDebt.noticeDemand"),
        paymentProof: t("subscriberDebt.noticePaymentProof"),
        deadline: t("subscriberDebt.noticeDeadline"),
        closing: t("subscriberDebt.noticeClosing"),
        centreManager: t("subscriberDebt.noticeCentreManager"),
        agencyManager: t("subscriberDebt.noticeAgencyManager"),
        signature: t("subscriberDebt.noticeSignature"),
        printTitle: t("subscriberDebt.noticePrintTitle"),
      },
      en: {
        locale: 'en-GB',
        currency: 'DZD',
        company: 'Algerian Water',
        datePrefix: 'Date:',
        recipient: 'To the attention of:',
        missingAddress: 'Address not provided',
        block: 'Block',
        subscriberCode: 'Subscriber code',
        title: 'Formal Notice to Pay Outstanding Bills',
        subject: 'Subject: Settlement of subscriber account no.',
        salutation: 'Dear Sir or Madam,',
        balance: 'Following a review of your account, we note that invoices remain unpaid in the total amount of',
        invoiceCount: (count: number) => `, representing ${new Intl.NumberFormat('en-GB').format(count)} unpaid invoice${count === 1 ? '' : 's'}.`,
        demand: 'By this notice, we formally require you to regularize your account by paying the amount due at your local agency.',
        paymentProof: 'If you have already paid all or part of this amount, please provide our services with proof of payment so that your account can be updated.',
        deadline: 'Payment deadline:',
        closing: 'Yours faithfully,',
        centreManager: 'Centre manager',
        agencyManager: 'Agency manager',
        signature: 'Signature and stamp',
        printTitle: 'Formal payment notices — selected subscribers',
      },
      ar: {
        locale: 'ar-DZ',
        currency: 'دج',
        company: t("subscriberDebt.companyName"),
        datePrefix: t("subscriberDebt.noticeDatePrefix"),
        recipient: t("subscriberDebt.noticeRecipient"),
        missingAddress: t("subscriberDebt.noticeMissingAddress"),
        block: t("subscriberDebt.block"),
        subscriberCode: t("subscriberDebt.subscriberCode"),
        title: t("subscriberDebt.noticeTitle"),
        subject: t("subscriberDebt.noticeSubject"),
        salutation: t("subscriberDebt.noticeSalutation"),
        balance: t("subscriberDebt.noticeBalance"),
        invoiceCount: (count: number) => t("subscriberDebt.noticeInvoiceCount", { count: new Intl.NumberFormat('ar-DZ').format(count) }),
        demand: t("subscriberDebt.noticeDemand"),
        paymentProof: t("subscriberDebt.noticePaymentProof"),
        deadline: t("subscriberDebt.noticeDeadline"),
        closing: t("subscriberDebt.noticeClosing"),
        centreManager: t("subscriberDebt.noticeCentreManager"),
        agencyManager: t("subscriberDebt.noticeAgencyManager"),
        signature: t("subscriberDebt.noticeSignature"),
        printTitle: t("subscriberDebt.noticePrintTitle"),
      },
    }[language];

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("subscriberDebt.allowPopupsToPrint"), {
        title: t("subscriberDebt.permissionRequired"),
        icon: 'warning',
      });
      return;
    }

    const dateEdition = new Date().toLocaleDateString(copy.locale);
    const montantFmt = (n: number) =>
      new Intl.NumberFormat(copy.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        .format(n)
        .replace(/[\u202F\u00A0]/g, ' ') + ` ${copy.currency}`;

    const noticesHtml = selectedRows.map((s: any) => `
      <article class="notice" lang="${language}" dir="${language === 'ar' ? 'rtl' : 'ltr'}">
        <header class="header">
          <div class="logo-section">
            <img src="${window.location.origin}/ade.png" alt="ADE" />
            <div>
              <p class="logo-text">${copy.company}</p>
              <p class="company-name">${escapeHtml(uniteLabel || secteurLabel || '')}</p>
            </div>
          </div>
          <div class="date">${copy.datePrefix} ${escapeHtml(dateEdition)}</div>
        </header>

        <section class="recipient">
          <p><strong>${copy.recipient}</strong> ${escapeHtml(s.name || '—')}</p>
          <p>${escapeHtml(s.adresse || copy.missingAddress)}</p>
          <p>${s.bloc ? `${copy.block} ${escapeHtml(s.bloc)} · ` : ''}${s.quartier_name ? escapeHtml(s.quartier_name) : ''}</p>
          <p><strong>${copy.subscriberCode} :</strong> ${escapeHtml(s.numab)}</p>
        </section>

        <h1>${copy.title}</h1>
        <p class="subject">${copy.subject} ${escapeHtml(s.numab)}</p>

        <div class="body">
          <p>${copy.salutation}</p>
          <p>
            ${copy.balance} <strong>${escapeHtml(montantFmt(Number(s.montant_creance) || 0))}</strong>
            ${copy.invoiceCount(Number(s.nombre_creance) || 0)}
          </p>
          <p>${copy.demand}</p>
          <p>${copy.paymentProof}</p>
          <p class="deadline">${copy.deadline} __________________________________</p>
          <p>${copy.closing}</p>
        </div>

        <footer class="signature">
          <p>${secteurLabel ? `${copy.centreManager} ${escapeHtml(secteurLabel)}` : copy.agencyManager}</p>
          <div class="signature-line"></div>
          <p>${copy.signature}</p>
        </footer>
      </article>
    `).join('');

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}">
        <head>
          <meta charset="utf-8" />
          <title>${copy.printTitle}</title>
          <style>
            * { box-sizing: border-box; }
            body {
              margin: 0;
              color: #101828;
              font-family: Arial, Helvetica, sans-serif;
              font-size: 14px;
              line-height: 1.7;
            }
            .notice {
              position: relative;
              min-height: 265mm;
              padding: 8mm 4mm;
              page-break-after: always;
              break-after: page;
            }
            .notice:last-child { page-break-after: auto; break-after: auto; }
            .header {
              display: flex;
              align-items: center;
              justify-content: space-between;
              padding-bottom: 14px;
              border-bottom: 2px solid #245A83;
            }
            .logo-section { display: flex; align-items: center; gap: 12px; }
            .logo-section img { width: auto; height: 48px; }
            .logo-text { margin: 0; color: #245A83; font-size: 16px; font-weight: 700; }
            .company-name { margin: 2px 0 0; color: #667085; font-size: 11px; }
            .date { align-self: flex-end; color: #475467; }
            .recipient { margin: 32px 0 28px auto; width: 58%; }
            .recipient p { margin: 2px 0; }
            h1 { margin: 28px 0 8px; text-align: center; font-size: 20px; }
            .subject { margin-bottom: 28px; font-weight: 700; }
            .body p { margin: 0 0 16px; text-align: justify; }
            .deadline { margin-top: 24px !important; font-weight: 700; }
            .signature { width: 45%; margin: 36px 0 0 auto; text-align: center; }
            .signature-line { height: 72px; }
            .signature p { margin: 4px 0; }
            .notice[dir="rtl"] { text-align: right; }
            .notice[dir="rtl"] .header { direction: rtl; }
            @page { size: A4 portrait; margin: 15mm; }
            @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
          </style>
        </head>
        <body>
          ${noticesHtml}
          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }, 300);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const printCutoffOrders = () => {
    if (selectedCount === 0 || selectedRows.length === 0) return;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("subscriberDebt.allowPopupsToPrint"), {
        title: t("subscriberDebt.permissionRequired"),
        icon: 'warning',
      });
      return;
    }

    const dateEdition = new Date().toLocaleDateString('fr-DZ');
    const cutoffFee = new Intl.NumberFormat('fr-DZ', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(1200);
    const normalizePrintLabel = (value: unknown) =>
      String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('fr');
    const unitLabelNormalized = normalizePrintLabel(uniteLabel);
    const containsUnwantedLocation = (value: unknown) =>
      /\bZONE B\d+ BERROUAGHIA\b/.test(normalizePrintLabel(value));
    const printableCenter =
      normalizePrintLabel(secteurLabel) === unitLabelNormalized ||
      containsUnwantedLocation(secteurLabel)
        ? ''
        : secteurLabel;
    const isUsefulAddressPart = (value: unknown) => {
      const normalized = String(value ?? '').trim();
      return normalized.length > 0 &&
        !/^[-–—]+$/.test(normalized) &&
        !containsUnwantedLocation(normalized) &&
        normalizePrintLabel(normalized) !== unitLabelNormalized;
    };
    const noticesHtml = selectedRows.map((subscriber: any) => {
      const debtAmount = new Intl.NumberFormat('fr-DZ', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(subscriber.montant_creance) || 0);
      const subscriberType = subscriber.type_abon_code
        ? `T (${escapeHtml(subscriber.type_abon_code)})`
        : '';
      const address = [
        isUsefulAddressPart(subscriber.adresse)
          ? `Rue: ${escapeHtml(String(subscriber.adresse).trim())}`
          : '',
        isUsefulAddressPart(subscriber.bloc)
          ? `Bloc: ${escapeHtml(String(subscriber.bloc).trim())}`
          : '',
        isUsefulAddressPart(subscriber.ndom)
          ? `NDOM: ${escapeHtml(String(subscriber.ndom).trim())}`
          : '',
        isUsefulAddressPart(subscriber.quartier_name)
          ? `الحي: ${escapeHtml(translateQuartierNameToArabic(String(subscriber.quartier_name).trim()))}`
          : '',
      ].filter(Boolean).join('، ');

      return `
        <article class="order" lang="ar" dir="rtl">
          <div class="state-heading">
            <p>الجمهورية الجزائرية الديمقراطية الشعبية</p>
            <p>République Algérienne Démocratique et Populaire</p>
          </div>
          <header class="agency-heading">
            <div class="agency-french">
              <strong>MINISTÈRE DES RESSOURCES EN EAU</strong>
              <strong>E.P. ALGÉRIENNE DES EAUX</strong>
            </div>
            <div class="agency-logo">
              <img src="${window.location.origin}/ade.png" alt="الجزائرية للمياه" />
              <span>الجزائرية للمياه<br />Algérienne Des Eaux</span>
            </div>
            <div class="agency-arabic">
              <strong>وزارة الموارد المائية</strong>
              <strong>الجزائرية للمياه</strong>
            </div>
          </header>
          <div class="office-row">
            <span>التاريخ: ${escapeHtml(dateEdition)}</span>
            <div>
              ${printableCenter ? `<span>المركز: ${escapeHtml(printableCenter)}</span>` : ''}
            </div>
          </div>
          <section class="subscriber-details">
            <p><strong>إلى السيد:</strong> ${escapeHtml(subscriber.name || '—')}</p>
            <p>
              <strong>رقم الاشتراك:</strong>
              <span class="latin" dir="ltr">${escapeHtml(subscriber.numab || '—')}</span>
              ${subscriberType ? `<span class="latin" dir="ltr">${subscriberType}</span>` : ''}
            </p>
            ${address ? `<p><strong>العنوان:</strong> <span class="latin" dir="ltr">${address}</span></p>` : ''}
          </section>
          <h1>إشعار بالقطع</h1>
          <p class="notice-body">
            نعلمكم أن مصالحنا المختصة ستشرع في إيقاف تزويدكم بالمياه في حالة عدم تسديد
            المستحقات المترتبة على ذمتكم والمقدرة بـ
            <strong>${escapeHtml(debtAmount)} دج</strong> بدون رسوم، وذلك في أجل أقصاه
            أربعة أيام، بالإضافة إلى مصاريف القطع المقدرة بـ
            <strong>${escapeHtml(cutoffFee)} دج</strong>.
          </p>
          <footer class="signature">
            <strong>رئيس (ة) الوكالة التجارية</strong>
            <div class="signature-space"></div>
            <span>الإمضاء والختم</span>
          </footer>
        </article>
      `;
    }).join('');

    const htmlContent = `
      <!DOCTYPE html>
      <html lang="ar" dir="rtl">
        <head>
          <meta charset="utf-8" />
          <title>${t("subscriberDebt.printCutoffOrders")}</title>
          <style>
            * { box-sizing: border-box; }
            body {
              margin: 0;
              color: #101828;
              font-family: Arial, Tahoma, sans-serif;
              font-size: 15px;
              line-height: 1.8;
            }
            .order {
              height: 137mm;
              padding: 2mm;
              page-break-inside: avoid;
              break-inside: avoid;
            }
            .order:nth-child(2n) { page-break-after: always; break-after: page; }
            .order:last-child { page-break-after: auto; break-after: auto; }
            .state-heading { text-align: center; font-weight: 700; line-height: 1.25; }
            .state-heading p { margin: 0; }
            .state-heading p:first-child { font-size: 16px; }
            .agency-heading {
              display: grid;
              grid-template-columns: 1fr 112px 1fr;
              align-items: center;
              gap: 8px;
              direction: ltr;
              margin-top: 6px;
              padding: 5px 0;
              border-bottom: 2px solid #475467;
            }
            .agency-french { direction: ltr; text-align: left; font-size: 10px; }
            .agency-french strong, .agency-arabic strong { display: block; }
            .agency-arabic { text-align: right; font-size: 12px; }
            .agency-logo { text-align: center; font-size: 9px; line-height: 1.25; }
            .agency-logo img { display: block; width: auto; height: 42px; margin: 0 auto 2px; }
            .office-row {
              display: flex;
              justify-content: space-between;
              gap: 12px;
              margin-top: 4px;
              font-size: 11px;
            }
            .office-row div { display: grid; text-align: right; }
            .subscriber-details { margin: 10px 0 8px auto; width: 72%; font-size: 12px; }
            .subscriber-details p { margin: 2px 0; }
            .latin { display: inline-block; margin-inline-start: 10px; }
            h1 {
              margin: 8px 0;
              text-align: center;
              font-size: 23px;
              text-decoration: underline;
              text-underline-offset: 4px;
            }
            .notice-body { margin: 8px 2mm; text-align: justify; font-size: 15px; line-height: 1.65; }
            .signature { width: 42%; margin: auto 0 0 auto; text-align: center; font-size: 12px; }
            .signature-space { height: 26px; }
            @page { size: A4 portrait; margin: 10mm 13mm; }
            @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
          </style>
        </head>
        <body>
          ${noticesHtml}
          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }, 300);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const handlePrintQuarterlyCreanciers = () => {
    if (sorted.length === 0 && selectedRows.length === 0) return;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      void showAlert(t("subscriberDebt.allowPopupsToPrint"), {
        title: t("subscriberDebt.permissionRequired"),
        icon: 'warning',
      });
      return;
    }

    const sourceRows = selectedRows.length > 0 ? selectedRows : sorted;

    // 1. Find latest bill date
    let maxDateStr = '';
    for (const r of sourceRows) {
      if (r.factures && Array.isArray(r.factures)) {
        for (const f of r.factures) {
          const df = String(f.date_fact || '').trim();
          if (df && df.length === 8) {
            if (!maxDateStr || df > maxDateStr) maxDateStr = df;
          }
        }
      }
    }

    let refYear = new Date().getFullYear();
    if (maxDateStr && maxDateStr.length >= 4) {
      const parsedYear = parseInt(maxDateStr.substring(0,4), 10);
      if (!isNaN(parsedYear)) refYear = parsedYear;
    }

    const startYear = refYear - 10;
    const endYear = refYear;
    const antecedentYear = startYear - 1;
    const years: number[] = [];
    for (let y = startYear; y <= endYear; y++) years.push(y);

    let hasAntecedents = false;
    for (const r of sourceRows) {
      if (r.factures && Array.isArray(r.factures)) {
        for (const f of r.factures) {
          const df = String(f.date_fact || '').trim();
          if (df.length === 8) {
            const y = parseInt(df.substring(0,4), 10);
            if (y < startYear) { hasAntecedents = true; break; }
          }
        }
      }
      if (hasAntecedents) break;
    }

    const filterTexts: string[] = [];
    if (filterTypesAbon.length > 0) filterTexts.push(`${t("subscriberDebt.type")}: ${filterTypesAbon.join(', ')}`);
    if (filterEtatsCpt.length > 0) filterTexts.push(`${t("subscriberDebt.states")}: ${filterEtatsCpt.join(', ')}`);
    if (filterTourneesTable.length > 0) filterTexts.push(`${t("subscriberDebt.tours")}: ${filterTourneesTable.join(', ')}`);
    if (search.trim()) filterTexts.push(`${t("subscriberDebt.search")}: ${search.trim()}`);

    const getQuarter = (monthStr: string) => {
      const m = parseInt(monthStr, 10);
      if (isNaN(m)) return 1;
      if (m<=3) return 1; if (m<=6) return 2; if (m<=9) return 3; return 4;
    };

    const matrixRows = sourceRows.map((r: any) => {
      const cellAmounts: Record<string, number> = {};
      let subscriberTotal = 0;
      let hasMonthly = false; let hasQuarterly = false;
      if (r.factures && Array.isArray(r.factures)) {
        for (const f of r.factures) {
          const df = String(f.date_fact || '').trim();
          if (df.length === 8) {
            const y = parseInt(df.substring(0,4), 10);
            const mStr = df.substring(4,6);
            const amt = Number(f.montant) || 0;
            const periode = Number(f.periode) || 3;
            if (periode===1) hasMonthly = true; if (periode===3) hasQuarterly = true;
            if (y>=startYear && y<=endYear) {
              if (periode===1) { const key = `${y}-M${mStr}`; cellAmounts[key] = (cellAmounts[key]||0) + amt; }
              else { const q = getQuarter(mStr); const key = `${y}-Q${q}`; cellAmounts[key] = (cellAmounts[key]||0) + amt; }
              subscriberTotal += amt;
            } else if (y < startYear) {
              if (periode===1) { const key = `Ant-M${mStr}`; cellAmounts[key] = (cellAmounts[key]||0) + amt; }
              else { const q = getQuarter(mStr); const key = `Ant-Q${q}`; cellAmounts[key] = (cellAmounts[key]||0) + amt; }
              subscriberTotal += amt;
            }
          }
        }
      }
      let finalCellAmounts = cellAmounts;
      if (hasMonthly && hasQuarterly) {
        finalCellAmounts = {};
        for (const [key, value] of Object.entries(cellAmounts)) {
          if (key.includes('-M')) {
            const [yearPart, monthPart] = key.split('-');
            const monthNum = monthPart.substring(1);
            const q = getQuarter(monthNum);
            const newKey = `${yearPart}-Q${q}`;
            finalCellAmounts[newKey] = (finalCellAmounts[newKey]||0) + (value as number);
          } else finalCellAmounts[key] = (finalCellAmounts[key]||0) + (value as number);
        }
      }
      return {
        ...r,
        cellAmounts: finalCellAmounts,
        subscriberTotal,
        hasMonthly,
        hasQuarterly,
        isMonthlySolo: hasMonthly && !hasQuarterly
      };
    });

    const columnTotals: Record<number, number> = {};
    let antecedentColumnTotal = 0; let grandTotal = 0;
    for (const y of years) {
      columnTotals[y] = 0;
      for (const mr of matrixRows) {
        let yearSum = 0;
        for (let q=1;q<=4;q++) yearSum += mr.cellAmounts[`${y}-Q${q}`]||0;
        for (let m=1;m<=12;m++) yearSum += mr.cellAmounts[`${y}-M${String(m).padStart(2,'0')}`]||0;
        columnTotals[y] += yearSum;
      }
      grandTotal += columnTotals[y];
    }
    if (hasAntecedents) {
      for (const mr of matrixRows) {
        let ant=0; for (let q=1;q<=4;q++) ant += mr.cellAmounts[`Ant-Q${q}`]||0; for (let m=1;m<=12;m++) ant += mr.cellAmounts[`Ant-M${String(m).padStart(2,'0')}`]||0; antecedentColumnTotal += ant;
      }
      grandTotal += antecedentColumnTotal;
    }

    const fmtClean = (n: number) => n===0? '—' : new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(n).replace(/[\u202F\u00A0]/g,' ') + '\u00A0DA';
    const fmtCleanTotal = (n: number) => new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(n).replace(/[\u202F\u00A0]/g,' ') + '\u00A0DA';

    // Construct print html content
    const htmlContent = `
      <!DOCTYPE html>
      <html lang="${i18n.language}" dir="${i18n.language === "ar" ? "rtl" : "ltr"}">
        <head>
          <title>${t("subscriberDebt.invoicePrintTitle")}</title>
          <style>
            @import url('https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap');
            @page {
              size: landscape;
              margin: 6mm 6mm;
            }
            body {
              font-family: 'Manrope', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
              color: #101828;
              margin: 10px;
              font-size: 8px;
              line-height: 1.2;
            }
            .header {
              display: flex;
              justify-content: space-between;
              align-items: center;
              border-bottom: 2px solid #F2F4F7;
              padding-bottom: 8px;
              margin-bottom: 10px;
            }
            .logo-section {
              display: flex;
              align-items: center;
              gap: 8px;
            }
            .logo-text {
              font-size: 11px;
              font-weight: 900;
              color: #245A83;
              letter-spacing: -0.5px;
              margin-bottom: 1px;
            }
            .company-name {
              font-size: 7px;
              font-weight: 700;
              color: #667085;
              text-transform: uppercase;
              letter-spacing: 0.5px;
            }
            .title-section {
              text-align: right;
            }
            .title {
              font-size: 13px;
              font-weight: 900;
              color: #101828;
              margin: 0;
              letter-spacing: -0.5px;
            }
            .subtitle {
              font-size: 8px;
              color: #667085;
              margin: 2px 0 0 0;
              font-weight: 500;
            }
            .filters {
              background-color: #F9FAFB;
              border: 1px solid #E4E7EC;
              border-radius: 6px;
              padding: 6px 12px;
              margin-bottom: 8px;
              font-size: 7px;
            }
            .filter-item {
              margin-bottom: 2px;
            }
            .filter-label {
              font-weight: 700;
              color: #98A2B3;
              text-transform: uppercase;
            }
            .filter-value {
              color: #344054;
              margin-left: 4px;
            }
            .meta-grid {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 10px;
              background-color: #F9FAFB;
              border: 1px solid #E4E7EC;
              border-radius: 6px;
              padding: 6px 12px;
              margin-bottom: 10px;
            }
            .meta-item {
              display: flex;
              flex-direction: column;
            }
            .meta-label {
              font-size: 7px;
              font-weight: 700;
              color: #98A2B3;
              text-transform: uppercase;
              margin-bottom: 1px;
            }
            .meta-value {
              font-size: 9px;
              font-weight: 700;
              color: #344054;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin-top: 5px;
            }
            thead {
              display: table-header-group;
            }
            tr {
              page-break-inside: avoid;
            }
            th {
              background-color: #F9FAFB;
              color: #475467;
              font-size: 7.5px;
              text-transform: uppercase;
              font-weight: 700;
              border: 1px solid #EAECF0;
              padding: 4px 6px;
              text-align: center;
            }
            td {
              border: 1px solid #EAECF0;
              padding: 4px 6px;
              text-align: center;
              color: #475467;
              font-size: 7.5px;
            }
            .year-col {
              background-color: #F8F9FC;
              font-weight: 700;
              width: 6.5%;
            }
            .info-cell {
              text-align: left;
              line-height: 1.3;
              width: 15%;
              min-width: 150px;
              font-size: 7.5px;
              background-color: #FFFFFF;
              font-weight: 500;
              vertical-align: middle;
              padding: 4px 6px;
            }
            .info-cell.resilie {
              color: #B91C1C;
              font-weight: 900;
            }
            .info-cell.resilie strong {
              color: #B91C1C;
            }
            .q-label-cell {
              font-weight: 700;
              text-align: left;
              background-color: #F9FAFB;
              font-size: 7.5px;
              color: #344054;
            }
            .order-cell {
              text-align: center;
              vertical-align: middle;
              font-weight: 700;
              width: 4%;
              font-size: 7.5px;
              background-color: #FFFFFF;
            }
            .amount-val {
              font-family: monospace;
              font-size: 7px;
              text-align: center;
              white-space: nowrap;
            }
            .total-cell {
              font-weight: 900;
              font-family: monospace;
              font-size: 7px;
              text-align: center;
            }
            .resilie-row td,
            .resilie-row .total-cell {
              color: #B91C1C !important;
              font-weight: 900;
            }
            .has-value {
              background-color: #FEF3C7;
              font-weight: 700;
              color: #B45309;
            }
            .has-value-ant {
              background-color: #FFF5F5;
              font-weight: 700;
              color: #B91C1C;
            }
            .has-value-ant-subtotal {
              background-color: #FEE2E2;
              color: #991B1B;
            }
            .has-value-subtotal {
              background-color: #E0F2FE;
              color: #0369A1;
            }
            .total-cell {
              font-weight: 900;
              font-family: monospace;
              font-size: 7px;
              text-align: center;
              background-color: #E5E7EB !important;
              color: #111827 !important;
            }
            .subtotal-row {
              background-color: #F3F4F6;
              font-weight: 900;
            }
            .footer-row {
              background-color: #E5E7EB !important;
              color: #111827 !important;
              font-weight: 900;
            }
            .footer-row td {
              border-color: #D1D5DB;
              color: #111827 !important;
              padding: 6px 8px;
            }
            .footer-row .total-sum {
              background-color: #E5E7EB !important;
              color: #111827 !important;
              font-family: monospace;
              font-size: 7.5px;
              text-align: right;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="logo-section">
              <img src="${window.location.origin}/ade.png" alt="ADE Logo" style="height: 25px; width: auto;" />
              <div style="display: flex; flex-direction: column;">
                <span class="logo-text">HydroPilot</span>
                <span class="company-name">${t("subscriberDebt.companyName")}</span>
              </div>
            </div>
            <div class="title-section">
              <h1 class="title">${t("subscriberDebt.invoicePrintTitle")}</h1>
              <p class="subtitle">${t("subscriberDebt.invoicePrintSubtitle", { startYear, endYear })}</p>
            </div>
          </div>

          ${filterTexts.length > 0 ? `<div class="filters">${filterTexts.map(text => `<div class="filter-item"><span class="filter-label">${t("subscriberDebt.appliedFilters")}:</span> ${text}</div>`).join('')}</div>` : ''}

          <div class="meta-grid">
            <div class="meta-item">
              <span class="meta-label">${t("subscriberDebt.subscriberCount")}</span>
              <span class="meta-value">${sourceRows.length}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("subscriberDebt.analysisPeriod")}</span>
              <span class="meta-value">${t("subscriberDebt.tenYearPeriod", { startYear, endYear })}</span>
            </div>
            <div class="meta-item">
              <span class="meta-label">${t("subscriberDebt.totalDebtTable")}</span>
              <span class="meta-value">${fmtCleanTotal(grandTotal)}</span>
            </div>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 4%">${t("subscriberDebt.orderNumber")}</th>
                <th style="width: 14%; text-align: left;">${t("subscriberDebt.information")}</th>
                <th style="width: 8%; text-align: left;">${t("subscriberDebt.period")}</th>
                ${hasAntecedents ? `<th class="year-col" style="background-color: #FEE2E2; color: #991B1B;">${t("subscriberDebt.antecedent")} ${antecedentYear}</th>` : ''}
                ${years.map(y => `<th class="year-col">${y}</th>`).join('')}
                <th style="width: 10%; background-color: #E5E7EB; color: #111827;">${t("subscriberDebt.totalDebt")}</th>
              </tr>
            </thead>
            <tbody>
              ${matrixRows.map((mr, mi) => {
                const monthLabels = Array.from({ length: 12 }, (_, month) =>
                  new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(2020, month, 1)))
                );
                const resilieClass = mr.etat_cpt === 'RESILIE' ? 'resilie-row' : '';
                const infoCellClass = mr.etat_cpt === 'RESILIE' ? 'info-cell resilie' : 'info-cell';
                const orderNumber = String(mi + 1).padStart(2, '0');

                let periodsToShow: { label: string; keys: string[]; quarter?: number }[] = [];
                let rowSpan = 5;

                if (mr.isMonthlySolo) {
                  periodsToShow = monthLabels.map((label, idx) => ({
                    label,
                    keys: [String(idx + 1).padStart(2, '0')]
                  }));
                  rowSpan = 13;
                } else {
                  periodsToShow = [
                    { label: t("subscriberDebt.quarter1"), quarter: 1, keys: ["01", "02", "03"] },
                    { label: t("subscriberDebt.quarter2"), quarter: 2, keys: ["04", "05", "06"] },
                    { label: t("subscriberDebt.quarter3"), quarter: 3, keys: ["07", "08", "09"] },
                    { label: t("subscriberDebt.quarter4"), quarter: 4, keys: ["10", "11", "12"] }
                  ];
                  rowSpan = 5;
                }

                const periodsHtml = periodsToShow.map((period, idx) => {
                  const orderCellHtml = idx === 0 ? `
                    <td rowspan="${rowSpan}" class="order-cell">${orderNumber}</td>
                  ` : '';

                  const infoCellHtml = idx === 0 ? `
                    <td rowspan="${rowSpan}" class="${infoCellClass}">
                      <strong>${t("subscriberDebt.subscriberCode")}:</strong> ${mr.numab || '—'}<br/>
                      <strong>${t("subscriberDebt.name")}:</strong> ${mr.name || mr.raisoc || '—'}<br/>
                      <strong>${t("subscriberDebt.address")}:</strong> ${mr.adresse || '—'}<br/>
                      ${mr.bloc && mr.bloc !== '—' ? `<strong>${t("subscriberDebt.block")}:</strong> ${mr.bloc}<br/>` : ''}
                      ${mr.ndom && mr.ndom !== '—' ? `<strong>${t("subscriberDebt.doorNumber")}:</strong> ${mr.ndom}<br/>` : ''}
                      <strong>${t("subscriberDebt.meterSerialNumberShort")}:</strong> ${mr.numser || '—'}<br/>
                      <strong>${t("subscriberDebt.accountStatus")}:</strong> ${mr.etat_cpt || '—'}<br/>
                      <strong>${t("subscriberDebt.tour")}:</strong> ${mr.tournee ? `T-${mr.tournee}` : '—'}
                    </td>
                  ` : '';



                  const antCellHtml = hasAntecedents ? (() => {
                    let antVal = 0;
                    if (mr.isMonthlySolo) {
                      antVal = mr.cellAmounts[`Ant-M${period.keys[0]}`] || 0;
                    } else {
                      const q = period.quarter!;
                      antVal = mr.cellAmounts[`Ant-Q${q}`] || 0;
                    }
                    const hasVal = antVal >= 0.01;
                    return `<td class="amount-val ${hasVal ? 'has-value-ant' : ''} ${resilieClass}" style="background-color: #FFF5F5;">${fmtClean(antVal)}</td>`;
                  })() : '';

                  const yearCellsHtml = years.map(y => {
                    let val = 0;
                    if (mr.isMonthlySolo) {
                      val = mr.cellAmounts[`${y}-M${period.keys[0]}`] || 0;
                    } else {
                      const q = period.quarter!;
                      val = mr.cellAmounts[`${y}-Q${q}`] || 0;
                    }
                    const hasVal = val >= 0.01;
                    return `<td class="amount-val ${hasVal ? 'has-value' : ''} ${resilieClass}">${fmtClean(val)}</td>`;
                  }).join('');

                  const grandTotalCellHtml = idx === 0 ? `
                    <td rowspan="${rowSpan}" class="total-cell ${resilieClass}">
                      ${fmtCleanTotal(mr.subscriberTotal)}
                    </td>
                  ` : '';

                  return `
                    <tr class="${resilieClass}">
                      ${orderCellHtml}
                      ${infoCellHtml}
                      <td class="q-label-cell">${period.label}</td>
                      ${antCellHtml}
                      ${yearCellsHtml}
                      ${grandTotalCellHtml}
                    </tr>
                  `;
                }).join('');

                const antTotalCellHtml = hasAntecedents ? (() => {
                  let antTotal = 0;
                  if (mr.isMonthlySolo) {
                    for (let m = 1; m <= 12; m++) {
                      antTotal += mr.cellAmounts[`Ant-M${String(m).padStart(2, '0')}`] || 0;
                    }
                  } else {
                    for (let q = 1; q <= 4; q++) {
                      antTotal += mr.cellAmounts[`Ant-Q${q}`] || 0;
                    }
                  }
                  const hasVal = antTotal >= 0.01;
                  return `<td class="amount-val ${hasVal ? 'has-value-ant-subtotal' : ''}" style="font-weight: 900; background-color: #FEE2E2;">${fmtClean(antTotal)}</td>`;
                })() : '';

                const subTotalYearCellsHtml = years.map(y => {
                  let yearTotal = 0;
                  if (mr.isMonthlySolo) {
                    for (let m = 1; m <= 12; m++) {
                      yearTotal += mr.cellAmounts[`${y}-M${String(m).padStart(2, '0')}`] || 0;
                    }
                  } else {
                    for (let q = 1; q <= 4; q++) {
                      yearTotal += mr.cellAmounts[`${y}-Q${q}`] || 0;
                    }
                  }
                  const hasVal = yearTotal >= 0.01;
                  return `<td class="amount-val ${hasVal ? 'has-value-subtotal' : ''}" style="font-weight: 900;">${fmtClean(yearTotal)}</td>`;
                }).join('');

                const totalRowHtml = `
                  <tr class="subtotal-row ${resilieClass}">
                    <td class="q-label-cell" style="background-color: #EAECF0;">${t("subscriberDebt.total")}</td>
                    ${antTotalCellHtml}
                    ${subTotalYearCellsHtml}
                  </tr>
                `;

                return periodsHtml + totalRowHtml;
              }).join('')}

              <tr class="footer-row">
                <td colspan="3" style="text-align: left;">${t("subscriberDebt.grandTotal")}</td>
                ${hasAntecedents ? `<td class="total-sum" style="background-color: #E5E7EB !important; color: #111827 !important; text-align: right;">${fmtCleanTotal(antecedentColumnTotal)}</td>` : ''}
                ${years.map(y => `<td class="total-sum">${fmtCleanTotal(columnTotals[y] || 0)}</td>`).join('')}
                <td class="total-sum" style="background-color: #E5E7EB !important; color: #111827 !important;">${fmtCleanTotal(grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          <script>
            window.onload = function() {
              setTimeout(function() {
                window.print();
                setTimeout(function() { window.close(); }, 500);
              }, 500);
            };
          </script>
        </body>
      </html>
    `;

    printWindow.document.write(htmlContent);
    printWindow.document.close();
  };

  const OP_OPTIONS = [
    { value: '>=', label: `≥ (${t("subscriberDebt.greaterThanOrEqual")})` },
    { value: '=',  label: `= (${t("subscriberDebt.equalTo")})` },
    { value: '<=', label: `≤ (${t("subscriberDebt.lessThanOrEqual")})` },
  ];
  const DAY_OP_OPTIONS = [
    { value: '>', label: `> ${t("subscriberDebt.moreThanNDays")}` },
    { value: '=', label: `= ${t("subscriberDebt.exactlyNDays")}` },
    { value: '<', label: `< ${t("subscriberDebt.lessThanNDays")}` },
  ];

  const inputCls = "w-full px-3.5 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-sm sm:text-xs font-bold text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100/60 transition-all";
  const selectCls = "w-full px-3.5 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-sm sm:text-xs font-black text-[#475467] outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100/60 transition-all appearance-none cursor-pointer";
  const labelCls = "block text-[11px] sm:text-[10px] font-black uppercase tracking-widest text-[#667085] mb-2";

  return (
    <div className="space-y-8 animate-in fade-in duration-300">

      {/* ── Page Header ─────────────────────────────────────────────── */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] p-4 sm:p-6 lg:p-8 no-print">
        <BackToDashboardButton onClick={onBack} />
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div>
            <h2 className="page-title text-[#101828]">{t("subscriberDebt.pageTitle")}</h2>
            <p className="text-sm text-[#667085] mt-1 font-medium">
              {secteurLabel
                ? t("subscriberDebt.centerSubtitle", { center: secteurLabel })
                : t("subscriberDebt.unitSubtitle")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <SecteurDropdown
              sectors={sectors}
              selectedSecteur={selectedSecteur}
              onSelect={(code: string) => onSecteurChange?.(code)}
              uniteLabel={uniteLabel}
              loading={sectorsLoading}
              allowAll={allowAll}
            />
            {dataLoaded && !dataLoading && (
              <span className="text-xs font-bold text-emerald-600 bg-emerald-50 px-3 py-2 rounded-full border border-emerald-100">
                {t("subscriberDebt.creditorCount", { count: allSubscribers.length })}
              </span>
            )}
            {dataLoading && (
              <span className="inline-flex items-center gap-2 text-xs font-bold text-[#667085] bg-[#F9FAFB] px-3 py-2 rounded-full border border-[#E4E7EC]">
                <span className="relative flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-brand-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-brand-500" />
                </span>
                {t("subscriberDebt.loading")}
              </span>
            )}
          </div>
        </div>
      </div>

      {secteurLabel && !dataLoading && (
        <div className="flex items-center gap-3 px-5 py-3.5 bg-blue-50 border border-blue-100 rounded-2xl text-xs font-bold text-[#245A83] no-print">
          <MapPin size={16} className="shrink-0" />
          <span>
            {t("subscriberDebt.limitedToCenter", { center: secteurLabel })}
            {uniteLabel ? ` (${uniteLabel})` : ''}. {t("subscriberDebt.changeCenterToReload")}
          </span>
        </div>
      )}

      {/* ── Filter Panel ─────────────────────────────────────────────── */}
      <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[2rem] overflow-hidden">
        <button
          onClick={() => setFilterExpanded(!filterExpanded)}
          className="w-full px-4 sm:px-6 lg:px-8 py-4 sm:py-5 border-b border-[#F2F4F7] bg-gradient-to-r from-brand-50/60 to-white flex items-center gap-3 hover:bg-gradient-to-r hover:from-brand-100/40 hover:to-white/80 transition-all"
        >
          <div className="w-8 h-8 bg-brand-100 rounded-xl flex items-center justify-center">
            <Search size={14} className="text-brand-600" />
          </div>
          <div className="flex-1 text-left">
            <h3 className="text-sm font-black text-[#101828]">{t("subscriberDebt.filterCriteria")}</h3>
            <p className="text-xs text-[#667085] font-medium">{t("subscriberDebt.defineFiltersAndSearch")}</p>
          </div>
          <div className="text-[#98A2B3]">
            {filterExpanded ? (
              <ChevronDown size={18} className="transition-transform" />
            ) : (
              <ChevronRight size={18} className="transition-transform" />
            )}
          </div>
        </button>

        {filterExpanded && (
          <>
        <div className="p-4 sm:p-6 lg:p-8">
          {dataLoading ? (
            <div className="flex flex-col items-center justify-center gap-4 py-14">
              <div className="relative">
                <div className="w-12 h-12 rounded-full border-4 border-brand-100 border-t-brand-500 animate-spin" />
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-5 h-5 rounded-full border-2 border-brand-200 border-t-brand-400 animate-spin" style={{ animationDirection: 'reverse', animationDuration: '0.6s' }} />
                </div>
              </div>
              <div className="text-center">
                <p className="text-sm font-black text-[#344054]">{t("subscriberDebt.loadingData")}</p>
                <p className="text-xs text-[#98A2B3] mt-1 font-medium">{t("subscriberDebt.analyzingDebtsPleaseWait")}</p>
              </div>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-10">
              <p className="text-sm font-bold text-rose-600">{error}</p>
              <button onClick={() => void loadData()} className="px-4 py-2 bg-rose-50 border border-rose-100 text-rose-600 rounded-xl text-xs font-bold hover:bg-rose-100 transition-all">
                {t("subscriberDebt.retryLoading")}
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-col gap-4">

                {/* 1. Identification / Localisation */}
                <div className="group relative overflow-hidden rounded-[1.5rem] border border-[#E4E7EC] bg-gradient-to-br from-white via-white to-[#F9FAFB] p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md focus-within:border-brand-300 focus-within:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand-100 text-[11px] font-black text-brand-600">1</span>
                      <div>
                        <p className="text-[11px] font-black text-[#101828]">
                          <span className="mb-0.5 block text-[10px] font-black uppercase tracking-[0.25em] text-[#667085]">{t("subscriberDebt.identification")}</span>
                          {t("subscriberDebt.toursDistrictsSubscriberCodes")}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full border border-brand-100 bg-brand-50 px-2.5 py-1 text-[10px] font-bold text-brand-700">{t("subscriberDebt.location")}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.tours")}</label>
                      <div className="flex w-full flex-row items-center gap-2">
                        <input
                          type="text"
                          placeholder={t("subscriberDebt.exampleTours")}
                          value={newTourneeInput}
                          onChange={e => setNewTourneeInput(e.target.value)}
                          onKeyPress={e => e.key === 'Enter' && addTournee()}
                          className="w-full min-w-0 flex-1 px-3.5 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-xs font-bold text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100/60 transition-all"
                        />
                        <button
                          onClick={addTournee}
                          disabled={!newTourneeInput.trim()}
                          className="shrink-0 px-4 py-2.5 bg-blue-600 text-white rounded-xl text-xs font-black hover:bg-blue-700 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t("subscriberDebt.add")}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">{t("subscriberDebt.emptyMeansAllTours")}</p>
                    </div>

                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.district")}</label>
                      <div className="flex w-full flex-row items-center gap-2">
                        <select
                          value={newQuartierInput}
                          onChange={e => setNewQuartierInput(e.target.value)}
                          className="w-full min-w-0 flex-1 px-3.5 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-xs font-black text-[#475467] outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100/60 transition-all appearance-none cursor-pointer"
                        >
                          <option value="">{t("subscriberDebt.select")}</option>
                          {allQuartiers
                            .filter(q => !customQuartiers.includes(q.code))
                            .map(q => (
                              <option key={q.code} value={q.code}>
                                {q.code} - {q.name}
                              </option>
                            ))}
                        </select>
                        <button
                          onClick={() => addQuartier(newQuartierInput)}
                          disabled={!newQuartierInput}
                          className="shrink-0 px-4 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-black hover:bg-indigo-700 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t("subscriberDebt.add")}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">{t("subscriberDebt.emptyMeansAllDistricts")}</p>
                    </div>

                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.subscriberCodes")}</label>
                      <div className="flex w-full flex-row items-center gap-2">
                        <input
                          type="text"
                          placeholder={t("subscriberDebt.exampleSubscriberCode")}
                          value={newCodeAbonneInput}
                          onChange={e => setNewCodeAbonneInput(e.target.value.toUpperCase().slice(0, 6))}
                          onKeyPress={e => e.key === 'Enter' && addCodeAbonne()}
                          className="w-full min-w-0 flex-1 px-3.5 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-xs font-bold text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100/60 transition-all"
                        />
                        <button
                          onClick={addCodeAbonne}
                          disabled={!newCodeAbonneInput.trim()}
                          className="shrink-0 px-4 py-2.5 bg-violet-600 text-white rounded-xl text-xs font-black hover:bg-violet-700 active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {t("subscriberDebt.add")}
                        </button>
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">{t("subscriberDebt.addCodesOneAtATime")}</p>
                    </div>
                  </div>
                </div>

                {/* 2. Critères financiers */}
                <div className="group relative overflow-hidden rounded-[1.5rem] border border-[#E4E7EC] bg-gradient-to-br from-white via-white to-[#F9FAFB] p-4 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-md focus-within:border-brand-300 focus-within:shadow-md">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-[11px] font-black text-amber-600">2</span>
                      <div>
                        <p className="text-[11px] font-black text-[#101828]">
                          <span className="mb-0.5 block text-[10px] font-black uppercase tracking-[0.25em] text-[#667085]">{t("subscriberDebt.financialCriteria")}</span>
                          {t("subscriberDebt.amountInvoicesAndAge")}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-full border border-amber-100 bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-700">{t("subscriberDebt.finance")}</span>
                  </div>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.debtAmount")}</label>
                      <div className="flex gap-2">
                        <div className="relative w-20 flex-shrink-0">
                          <select
                            value={montantOp}
                            onChange={e => setMontantOp(e.target.value as any)}
                            className={selectCls}
                          >
                            {OP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label.split(' ')[0]}</option>)}
                          </select>
                        </div>
                        <input
                          type="number"
                          placeholder="ex: 2000"
                          value={montantVal}
                          onChange={e => setMontantVal(e.target.value)}
                          className={inputCls}
                          min="0"
                        />
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">
                        {montantOp === '=' && montantVal.trim() === '0'
                          ? t("subscriberDebt.zeroShowsNoUnpaidInvoices")
                          : t("subscriberDebt.leaveBlankToIgnore")}
                      </p>
                    </div>

                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.unpaidInvoices")}</label>
                      <div className="flex gap-2">
                        <div className="relative w-20 flex-shrink-0">
                          <select
                            value={nbCreanceOp}
                            onChange={e => setNbCreanceOp(e.target.value as any)}
                            className={selectCls}
                          >
                            {OP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label.split(' ')[0]}</option>)}
                          </select>
                        </div>
                        <input
                          type="number"
                          placeholder="ex: 5"
                          value={nbCreanceVal}
                          onChange={e => setNbCreanceVal(e.target.value)}
                          className={inputCls}
                          min="0"
                          step="1"
                        />
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">{t("subscriberDebt.leaveBlankToIgnore")}</p>
                    </div>

                    <div className="rounded-2xl border border-[#E4E7EC] bg-white/90 p-3">
                      <label className="mb-1.5 block text-[10px] font-black uppercase tracking-[0.2em] text-[#667085]">{t("subscriberDebt.paymentAge")}</label>
                      <div className="flex gap-2">
                        <div className="relative w-20 flex-shrink-0">
                          <select
                            value={dernierPaiementOp}
                            onChange={e => setDernierPaiementOp(e.target.value as any)}
                            className={selectCls}
                          >
                            {DAY_OP_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label.split(' ')[0]}</option>)}
                          </select>
                        </div>
                        <div className="relative flex-1">
                          <input
                            type="number"
                            placeholder="ex: 30"
                            value={dernierPaiementDays}
                            onChange={e => setDernierPaiementDays(e.target.value)}
                            className={inputCls}
                            min="0"
                            step="1"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#98A2B3]">{t("subscriberDebt.dayAbbreviation")}</span>
                        </div>
                      </div>
                      <p className="mt-1.5 text-[10px] text-[#98A2B3] font-medium">{t("subscriberDebt.noPaymentIncluded")}</p>
                    </div>
                  </div>
                </div>

              </div>

              {(customTournees.length > 0 || customCodesAbonnes.length > 0 || customQuartiers.length > 0) && (
                <div className="flex flex-col gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl mt-6">
                  {customQuartiers.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-black uppercase tracking-widest text-indigo-700">{t("subscriberDebt.addedDistricts")}:</span>
                      {customQuartiers.map(code => {
                        const q = allQuartiers.find(q => q.code === code);
                        return (
                          <span key={code} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-indigo-700 rounded-lg text-[11px] font-black border border-indigo-200 shadow-sm">
                            <span className="font-mono">{code}</span>
                            {q && <span className="opacity-70 font-medium">{q.name}</span>}
                            <button onClick={() => removeQuartier(code)} className="text-indigo-400 hover:text-indigo-700 font-bold">×</button>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  {customTournees.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-black uppercase tracking-widest text-blue-700">{t("subscriberDebt.addedTours")}:</span>
                      {customTournees.map(t => (
                        <span key={t} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-blue-700 rounded-lg text-[11px] font-black border border-blue-200 shadow-sm">
                          {t}
                          <button onClick={() => removeTournee(t)} className="text-blue-400 hover:text-blue-700 font-bold">×</button>
                        </span>
                      ))}
                    </div>
                  )}
                  {customCodesAbonnes.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[10px] font-black uppercase tracking-widest text-violet-700">{t("subscriberDebt.addedSubscriberCodes")}:</span>
                      {customCodesAbonnes.map(code => (
                        <span key={code} className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white text-violet-700 rounded-lg text-[11px] font-black border border-violet-200 shadow-sm">
                          {code}
                          <button onClick={() => removeCodeAbonne(code)} className="text-violet-400 hover:text-violet-700 font-bold">×</button>
                        </span>
                      ))}
                    </div>
                  )}
                  <button onClick={() => { setCustomTournees([]); setCustomCodesAbonnes([]); setCustomQuartiers([]); setNewQuartierInput(''); }} className="text-[10px] text-rose-500 font-bold hover:text-rose-700 ml-auto">{t("subscriberDebt.clearAll")}</button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Action buttons */}
        {!dataLoading && !error && (
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-6 lg:px-8 py-4 sm:py-5 border-t border-[#F2F4F7] bg-[#F9FAFB]/60">
            <button
              onClick={resetFilters}
              className="px-5 py-2.5 rounded-xl text-xs font-black text-[#667085] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD] active:scale-95 transition-all"
            >
              {t("subscriberDebt.reset")}
            </button>
            <button
              onClick={applyFilters}
              disabled={!dataLoaded}
              className="inline-flex items-center gap-2 px-7 py-3 bg-brand-600 text-white rounded-xl text-sm font-black hover:bg-brand-700 active:scale-95 transition-all shadow-lg shadow-brand-600/20 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Search size={15} />
              <span className="sm:hidden">{t("subscriberDebt.search")}</span>
              <span className="hidden sm:inline">{t("subscriberDebt.searchCreditors")}</span>
            </button>
          </div>
        )}
        </>
        )}
      </div>

      {/* ── Results ───────────────────────────────────────────────────── */}
      {results === null ? (
        <div className="flex flex-col items-center justify-center py-20 gap-4 bg-white border border-dashed border-[#D0D5DD] rounded-[2rem]">
          <div className="w-16 h-16 bg-brand-50 rounded-full flex items-center justify-center border border-brand-100">
            <Search size={24} className="text-brand-400" />
          </div>
          <p className="text-base font-black text-[#344054]">{t("subscriberDebt.configureFiltersAndSearch")}</p>
          <p className="text-xs text-[#98A2B3] font-medium">{t("subscriberDebt.resultsAppearHere")}</p>
        </div>
      ) : (
        <div className="bg-white border border-[#E4E7EC] shadow-sm rounded-[1.25rem] sm:rounded-[2rem] overflow-hidden">
          {/* Results toolbar */}
          <div className="flex flex-col gap-3 px-4 sm:px-6 lg:px-8 py-4 sm:py-5 border-b border-[#F2F4F7] bg-slate-50/30">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3">
              <span className={`inline-flex items-center px-3 py-1 rounded-full text-xs font-black border ${results.length === 0 ? 'bg-slate-50 text-slate-600 border-slate-200' : 'bg-rose-50 text-rose-700 border-rose-100'}`}>
                {t("subscriberDebt.creditorCount", { count: results.length })}
              </span>
              {tableTotals.count > 0 && (
                <span className="text-xs text-[#667085] font-bold">
                  {t("subscriberDebt.totalDebt")}: <span className="text-rose-600 whitespace-nowrap">{fmt(tableTotals.montant)}</span>
                </span>
              )}
            </div>
            <div className="flex flex-col gap-3">
              <div className="relative w-full sm:max-w-xs">
                <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#98A2B3]" />
                <input
                  type="text"
                  placeholder={t("subscriberDebt.refineByCodeOrName")}
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(1); }}
                  className="w-full pl-8 pr-4 py-2.5 bg-[#F9FAFB] border border-[#E4E7EC] rounded-xl text-sm sm:text-xs font-bold text-[#101828] placeholder:text-[#98A2B3] outline-none focus:border-brand-300 transition-all"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#667085]">
                {selectedCount > 0 ? (
                  <>
                    <span className="inline-flex items-center gap-2 px-3 py-2 rounded-full bg-brand-50 text-brand-700 border border-brand-100">
                      {t("subscriberDebt.selectedSubscriberCount", { count: selectedCount })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedNumabs([])}
                      className="min-h-10 px-3 py-2 rounded-xl bg-white border border-[#E4E7EC] text-[#344054] hover:bg-[#F9FAFB] text-xs font-black"
                    >
                      {t("subscriberDebt.clearSelection")}
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-[#98A2B3]">{t("subscriberDebt.selectRowsToPrint")}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={printCreanciersList}
                disabled={selectedRows.length === 0}
                className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-white border border-[#E4E7EC] text-[#344054] rounded-xl text-xs font-black hover:bg-[#F9FAFB] hover:border-[#D0D5DD] active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Printer size={13} /> {selectedCount > 0 ? t("subscriberDebt.printSelection") : t("subscriberDebt.printAll")}
              </button>
              <button
                type="button"
                onClick={printCutoffOrders}
                disabled={selectedCount === 0 || selectedRows.length === 0}
                className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-rose-50 text-rose-800 border border-rose-200 rounded-xl text-xs font-black hover:bg-rose-100 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Printer size={13} /> {t("subscriberDebt.printCutoffOrders")}
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowNoticeLanguageMenu(open => !open)}
                  disabled={selectedCount === 0 || selectedRows.length === 0}
                  aria-haspopup="menu"
                  aria-expanded={showNoticeLanguageMenu}
                  className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-amber-50 text-amber-800 border border-amber-200 rounded-xl text-xs font-black hover:bg-amber-100 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Printer size={13} /> <span className="sm:hidden">{t("subscriberDebt.formalNotices")}</span><span className="hidden sm:inline">{t("subscriberDebt.printFormalNotices")}</span>
                  <ChevronDown size={13} className={`transition-transform ${showNoticeLanguageMenu ? 'rotate-180' : ''}`} />
                </button>
                {showNoticeLanguageMenu && (
                  <div
                    role="menu"
                    aria-label={t("subscriberDebt.chooseNoticeLanguage")}
                    className="absolute right-0 top-full z-30 mt-2 min-w-44 overflow-hidden rounded-xl border border-[#E4E7EC] bg-white p-1.5 shadow-lg"
                  >
                    {([
                      { language: 'fr', label: t("subscriberDebt.frenchLanguage") },
                      { language: 'en', label: 'English' },
                      { language: 'ar', label: 'العربية' },
                    ] as const).map(({ language, label }) => (
                      <button
                        key={language}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowNoticeLanguageMenu(false);
                          printMisesEnDemeure(language);
                        }}
                        className="block w-full rounded-lg px-3 py-2 text-left text-xs font-bold text-[#344054] hover:bg-[#F9FAFB]"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                onClick={handlePrintQuarterlyCreanciers}
                disabled={sorted.length === 0}
                className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-brand-50 text-brand-700 border border-brand-100 rounded-xl text-xs font-black hover:bg-brand-100 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Printer size={13} /> <span className="sm:hidden">{t("subscriberDebt.unpaidInvoices")}</span><span className="hidden sm:inline">{t("subscriberDebt.unpaidInvoiceDetails")}</span>
              </button>
              <button
                onClick={exportCSV}
                disabled={sorted.length === 0}
                className="inline-flex min-h-10 items-center gap-2 px-3 sm:px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-black hover:bg-emerald-700 active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <FileSpreadsheet size={13} /> {t("subscriberDebt.exportCsv")}
              </button>
              </div>
            </div>
          </div>

          {/* Filtres colonnes tableau (sélection multiple) */}
          <div className="flex flex-wrap items-start gap-3 sm:gap-4 px-4 sm:px-6 lg:px-8 py-4 border-b border-[#F2F4F7] bg-brand-50/20">
            <div className="min-w-0 w-full sm:min-w-[220px] sm:flex-1">
              <label className={labelCls}>{t("subscriberDebt.subscriberType")}</label>
              <select
                value=""
                onChange={e => addTableFilter(e.target.value, filterTypesAbon, setFilterTypesAbon)}
                className={selectCls}
              >
                <option value="">{t("subscriberDebt.addType")}</option>
                {filterOptions.types
                  .filter(t => !filterTypesAbon.includes(t))
                  .map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
              </select>
              {filterTypesAbon.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {filterTypesAbon.map(t => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-brand-100 text-brand-800 border border-brand-200"
                    >
                      {t}
                      <button
                        type="button"
                        onClick={() => removeTableFilter(t, filterTypesAbon, setFilterTypesAbon)}
                        className="text-brand-500 hover:text-brand-900 font-black leading-none"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => { setFilterTypesAbon([]); setPage(1); }}
                    className="text-[10px] text-rose-500 font-bold hover:text-rose-700"
                  >
                    Tout effacer
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-[#98A2B3] mt-1.5">{t("subscriberDebt.noneAllTypes")}</p>
              )}
            </div>
            <div className="min-w-0 w-full sm:min-w-[220px] sm:flex-1">
              <label className={labelCls}>{t("subscriberDebt.accountStatusShort")}</label>
              <select
                value=""
                onChange={e => addTableFilter(e.target.value, filterEtatsCpt, setFilterEtatsCpt)}
                className={selectCls}
              >
                <option value="">{t("subscriberDebt.addStatus")}</option>
                {filterOptions.etats
                  .filter(e => !filterEtatsCpt.includes(e))
                  .map(e => (
                    <option key={e} value={e}>{e}</option>
                  ))}
              </select>
              {filterEtatsCpt.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {filterEtatsCpt.map(e => (
                    <span
                      key={e}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-teal-100 text-teal-800 border border-teal-200"
                    >
                      {e}
                      <button
                        type="button"
                        onClick={() => removeTableFilter(e, filterEtatsCpt, setFilterEtatsCpt)}
                        className="text-teal-600 hover:text-teal-900 font-black leading-none"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => { setFilterEtatsCpt([]); setPage(1); }}
                    className="text-[10px] text-rose-500 font-bold hover:text-rose-700"
                  >
                    Tout effacer
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-[#98A2B3] mt-1.5">{t("subscriberDebt.noneAllStatuses")}</p>
              )}
            </div>
            <div className="min-w-0 w-full sm:min-w-[160px] sm:flex-1">
              <label className={labelCls}>{t("subscriberDebt.tour")}</label>
              <select
                value=""
                onChange={e => addTableFilter(e.target.value, filterTourneesTable, setFilterTourneesTable)}
                className={selectCls}
              >
                <option value="">{t("subscriberDebt.addTour")}</option>
                {filterOptions.tournees
                  .filter(t => !filterTourneesTable.includes(t))
                  .map(t => (
                    <option key={t} value={t}>{t}</option>
                  ))}
              </select>
              {filterTourneesTable.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {filterTourneesTable.map(t => (
                    <span
                      key={t}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200"
                    >
                      {t}
                      <button
                        type="button"
                        onClick={() => removeTableFilter(t, filterTourneesTable, setFilterTourneesTable)}
                        className="text-blue-600 hover:text-blue-900 font-black leading-none"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  <button
                    type="button"
                    onClick={() => { setFilterTourneesTable([]); setPage(1); }}
                    className="text-[10px] text-rose-500 font-bold hover:text-rose-700"
                  >
                    Tout effacer
                  </button>
                </div>
              ) : (
                <p className="text-[10px] text-[#98A2B3] mt-1.5">{t("subscriberDebt.noneAllTours")}</p>
              )}
            </div>
            {hasTableColumnFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterTypesAbon([]);
                  setFilterEtatsCpt([]);
                  setFilterTourneesTable([]);
                  setPage(1);
                }}
                className="px-4 py-2.5 rounded-xl text-xs font-black text-brand-700 bg-white border border-brand-200 hover:bg-brand-50 transition-all self-end"
              >
                {t("subscriberDebt.clearAllFilters")}
              </button>
            )}
          </div>

          {/* Table */}
          <div className="table-scroll overflow-x-auto">
            {sorted.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-64 gap-3">
                <div className="w-14 h-14 bg-slate-50 rounded-full flex items-center justify-center border border-slate-100">
                  <Users size={26} className="text-[#D0D5DD]" />
                </div>
                <p className="text-sm font-bold text-[#667085]">
                  {results.length === 0
                    ? t("subscriberDebt.noSubscribersMatchCriteria")
                    : t("subscriberDebt.noResultsWithTableFilters")}
                </p>
                <p className="text-xs text-[#98A2B3]">{t("subscriberDebt.tryLooseningFilters")}</p>
              </div>
            ) : (
              <table className="w-full min-w-[72rem] text-left border-collapse">
                <thead>
                  <tr className="bg-[#F9FAFB] text-[#475467] text-[10px] uppercase tracking-wider font-black border-b border-[#F2F4F7]">
                    <th className="px-4 py-5 w-12">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded border-[#D0D5DD] text-brand-600 focus:ring-brand-500"
                        checked={allVisibleSelected}
                        onChange={() => {
                          if (allVisibleSelected) {
                            setSelectedNumabs(prev => prev.filter(id => !visibleNumabs.includes(id)));
                          } else {
                            setSelectedNumabs(prev => Array.from(new Set([...prev, ...visibleNumabs])));
                          }
                        }}
                      />
                    </th>
                    <th className="px-8 py-5 w-12">#</th>
                    <Th label={t("subscriberDebt.subscriberCode")} field="numab" />
                    <Th label={t("subscriberDebt.nameOrCompany")} field="name" />
                    <Th label={t("subscriberDebt.address")} field="adresse" align="center" />
                    <Th label={t("subscriberDebt.block")} field="bloc" align="center" />
                    <Th label={t("subscriberDebt.doorNumber")} field="ndom" align="center" />
                    <Th label={t("subscriberDebt.subscriberType")} field="type_abon" align="center" />
                    <Th label={t("subscriberDebt.accountStatusShort")} field="etat_cpt" align="center" />
                    <Th label={t("subscriberDebt.meterSerialNumber")} field="numser" align="center" />
                    <Th label={t("subscriberDebt.district")} field="quartier_code" align="center" />
                    <Th label={t("subscriberDebt.tour")} field="tournee" align="center" />
                    <Th label={t("subscriberDebt.lastPayment")} field="raw_last_payment" align="center" />
                    <Th label={t("subscriberDebt.unpaidInvoices")} field="nombre_creance" align="center" />
                    <Th label={t("subscriberDebt.debtAmount")} field="montant_creance" align="right" px="px-4" />
                    <Th label={t("subscriberDebt.status")} field="statut" align="center" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2F4F7]">
                  {paged.map((s: any, i: number) => {
                    const days = daysSince(s.raw_last_payment);
                    const isAlarmant = days === null || days > 90;
                    return (
                      <tr
                        key={s.numab}
                        onMouseEnter={(e) => {
                          if (s.is_contentieux) {
                            setHoveredAbonne(s);
                            handleMouseMove(e);
                          }
                        }}
                        onMouseMove={(e) => {
                          if (s.is_contentieux) {
                            handleMouseMove(e);
                          }
                        }}
                        onMouseLeave={() => {
                          setHoveredAbonne(null);
                        }}
                        className="hover:bg-brand-50/10 transition-colors group"
                      >
                        <td className="px-4 py-4 text-center">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-[#D0D5DD] text-brand-600 focus:ring-brand-500"
                            checked={selectedNumabs.includes(s.numab)}
                            onChange={() => {
                              setSelectedNumabs(prev =>
                                prev.includes(s.numab)
                                  ? prev.filter(id => id !== s.numab)
                                  : [...prev, s.numab]
                              );
                            }}
                          />
                        </td>
                        <td className="px-8 py-4 text-xs text-[#98A2B3] font-mono font-bold">{(safePage - 1) * PAGE_SIZE + i + 1}</td>
                        <td className="px-6 py-4">
                          <span className="font-mono text-xs font-black text-[#101828] bg-[#F9FAFB] px-2.5 py-1 rounded-lg border border-[#E4E7EC]">{s.numab}</span>
                        </td>
                        <td className="px-6 py-4 text-sm font-bold text-[#101828]">{s.name}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium max-w-[220px]">{s.adresse}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium">{s.bloc}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium">{s.ndom}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium max-w-[200px]" title={s.type_abon_code ? `${t("subscriberDebt.codeLabel")} T${s.type_abon_code}` : undefined}>{s.type_abon}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium max-w-[180px]" title={s.etat_cpt_code ? `${t("subscriberDebt.codeLabel")} ${s.etat_cpt_code}` : undefined}>{s.etat_cpt}</td>
                        <td className="px-6 py-4 text-center text-xs font-mono font-bold text-[#101828]">{s.numser}</td>
                        <td className="px-6 py-4 text-center text-xs text-[#475467] font-medium max-w-[150px] truncate" title={s.quartier_name}>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black border bg-indigo-50 text-indigo-700 border-indigo-100">
                            {s.quartier_code}
                          </span>
                          <span className="ml-1.5 text-[11px] font-bold text-[#475467]">{s.quartier_name}</span>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <span className="inline-flex items-center px-2.5 py-0.5 rounded-lg text-xs font-black border bg-blue-50 text-blue-600 border-blue-100">{s.tournee}</span>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${
                            isAlarmant
                              ? 'bg-rose-50 text-rose-700 border-rose-100'
                              : days !== null && days > 30
                                ? 'bg-amber-50 text-amber-700 border-amber-100'
                                : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}>
                            <Calendar size={10} />
                            <span>{formatLastPayment(s.derniere_date_paiement)}</span>
                            {days !== null && <span className="opacity-70">({days}j)</span>}
                          </div>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <span className={`inline-flex items-center px-2.5 py-1 rounded-xl text-xs font-black border ${
                            s.nombre_creance >= 5
                              ? 'bg-rose-50 text-rose-700 border-rose-100'
                              : 'bg-amber-50 text-amber-700 border-amber-100'
                          }`}>
                            {t("subscriberDebt.invoiceCount", { count: s.nombre_creance })}
                          </span>
                        </td>
                        <td className="px-4 py-4 text-right font-black text-sm text-rose-600 font-mono whitespace-nowrap">{fmt(s.montant_creance)}</td>
                        <td className="px-4 py-4 text-center">
                          <div className="flex flex-col items-center gap-2">
                            <button
                              type="button"
                              onClick={() => toggleContentieux(s)}
                              className={`inline-flex items-center px-2 py-1 rounded-lg text-[10px] font-black border uppercase tracking-wider transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-brand-500 ${
                                s.is_contentieux
                                  ? s.transmis_cours
                                    ? 'bg-rose-50 text-rose-700 border-rose-200 cursor-not-allowed opacity-80'
                                    : 'bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100'
                                  : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {s.is_contentieux ? t("subscriberDebt.transmitted") : t("subscriberDebt.notTransmitted")}
                            </button>
                            <button
                              type="button"
                              onClick={() => void openNoticeHistory(s)}
                              aria-label={t("subscriberDebt.noticeHistoryFor", { code: s.numab })}
                              className="text-[10px] font-bold text-brand-700 hover:text-brand-900 underline underline-offset-2"
                            >
                              {t("subscriberDebt.history")}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="sticky bottom-0 z-10">
                  <tr className="bg-slate-900 text-white font-black shadow-[0_-4px_10px_rgba(0,0,0,0.1)]">
                    <td colSpan={11} className="px-8 py-5 text-sm uppercase tracking-widest">
                      {t("subscriberDebt.grandTotal")} — {t("subscriberDebt.subscriberCount")}: {tableTotals.count.toLocaleString(locale)}
                    </td>
                    <td className="px-6 py-5 text-center text-amber-300 font-mono text-sm">
                      {tableTotals.factures.toLocaleString(locale)}
                    </td>
                    <td className="px-4 py-5 text-right text-rose-400 font-mono text-sm">
                      {fmt(tableTotals.montant)}
                    </td>
                    <td className="px-4 py-5"></td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          {/* Pagination */}
          {!error && sorted.length > 0 && (
            <div className="pagination-footer px-4 py-4 sm:px-8 sm:py-5 border-t border-[#F2F4F7] bg-[#F9FAFB]/50">
              <span className="text-xs text-[#667085] font-bold">
                {t("subscriberDebt.paginationSummary", { page: safePage, totalPages, count: sorted.length })}
                {hasTableColumnFilters && (
                  <span className="text-brand-600 ml-1">({t("subscriberDebt.activeFilters")})</span>
                )}
              </span>
              <div className="pagination-controls">
                <button disabled={safePage === 1} onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="px-3.5 py-2 rounded-xl text-xs font-black text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD] disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-all">
                  ← {t("subscriberDebt.previous")}
                </button>
                {Array.from({ length: Math.min(5, totalPages) }, (_, idx) => {
                  let p: number;
                  if (totalPages <= 5) p = idx + 1;
                  else if (safePage <= 3) p = idx + 1;
                  else if (safePage >= totalPages - 2) p = totalPages - 4 + idx;
                  else p = safePage - 2 + idx;
                  return (
                    <button key={p} onClick={() => setPage(p)}
                      className={`w-9 h-9 rounded-xl text-xs font-black transition-all active:scale-95 ${
                        safePage === p ? 'bg-brand-600 text-white shadow-sm' : 'text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD]'
                      }`}>{p}</button>
                  );
                })}
                <button disabled={safePage === totalPages} onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className="px-3.5 py-2 rounded-xl text-xs font-black text-[#475467] bg-white border border-[#E4E7EC] hover:border-[#D0D5DD] disabled:opacity-40 disabled:cursor-not-allowed active:scale-95 transition-all">
                  {t("subscriberDebt.next")} →
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {noticeHistorySubscriber && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-4"
          onClick={() => setNoticeHistorySubscriber(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="notice-history-title"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#E4E7EC] bg-white shadow-2xl"
            onClick={event => event.stopPropagation()}
          >
            <header className="flex items-start justify-between border-b border-[#F2F4F7] px-6 py-5">
              <div>
                <h3 id="notice-history-title" className="text-base font-black text-[#101828]">
                  {t("subscriberDebt.noticeHistory")}
                </h3>
                <p className="mt-1 text-xs font-medium text-[#667085]">
                  {noticeHistorySubscriber.name} · {noticeHistorySubscriber.numab}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNoticeHistorySubscriber(null)}
                disabled={noticeHistorySaving}
                aria-label={t("subscriberDebt.closeHistory")}
                className="rounded-lg px-2 py-1 text-lg font-bold text-[#667085] hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                ×
              </button>
            </header>

            <div className="max-h-[50vh] min-h-28 overflow-y-auto px-6 py-5">
              {noticeHistoryLoading ? (
                <p className="text-sm font-medium text-[#667085]">{t("subscriberDebt.loadingHistory")}</p>
              ) : noticeHistoryEntries.length > 0 ? (
                <ol className="space-y-2">
                  {noticeHistoryEntries.map(entry => (
                    <li
                      key={entry.id}
                      className="flex items-center justify-between rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] px-4 py-3"
                    >
                      <span className="text-sm font-bold text-[#101828]">
                        {formatNoticeHistoryDate(entry.date_edition)}
                      </span>
                      <span className="text-[10px] font-black uppercase tracking-wide text-emerald-700">
                        {t("subscriberDebt.sent")}
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm font-medium text-[#667085]">
                  {t("subscriberDebt.noNoticeSendRecorded")}
                </p>
              )}
            </div>

            <footer className="flex flex-col-reverse gap-2 border-t border-[#F2F4F7] bg-[#F9FAFB]/70 px-6 py-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setNoticeHistorySubscriber(null)}
                disabled={noticeHistorySaving}
                className="rounded-xl border border-[#D0D5DD] bg-white px-4 py-2 text-xs font-bold text-[#475467] hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                {t("subscriberDebt.close")}
              </button>
              <button
                type="button"
                onClick={() => void recordNoticeAsSent()}
                disabled={noticeHistoryLoading || noticeHistorySaving}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-black text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {noticeHistorySaving ? t("subscriberDebt.saving") : t("subscriberDebt.markSentToday")}
              </button>
            </footer>
          </section>
        </div>
      )}

      {hoveredAbonne && (
        <div
          className="fixed z-50 pointer-events-none bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-4 w-[min(20rem,calc(100vw-2rem))] text-left space-y-3 transition-opacity duration-200"
          style={{
            top: hoverPosition.y,
            left: hoverPosition.x,
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-black uppercase tracking-widest px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-100">
              {t("subscriberDebt.transmittedFile")}
            </span>
            <span className="font-mono text-xs font-bold text-slate-400">
              #{hoveredAbonne.numab}
            </span>
          </div>

          <div className="space-y-1">
            <h4 className="text-sm font-extrabold text-slate-900 dark:text-white leading-tight">
              {hoveredAbonne.name}
            </h4>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
              {hoveredAbonne.adresse}
            </p>
          </div>

          <div className="h-px bg-slate-100 dark:bg-slate-800" />

          <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
            <div>
              <span className="text-slate-400 block">{t("subscriberDebt.subscriberTypeLabel")}</span>
              <span className="font-bold text-slate-800 dark:text-slate-200 truncate block" title={hoveredAbonne.type_abon}>{hoveredAbonne.type_abon}</span>
            </div>
            <div>
              <span className="text-slate-400 block">{t("subscriberDebt.accountStatus")}</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">{hoveredAbonne.etat_cpt}</span>
            </div>
            <div>
              <span className="text-slate-400 block">{t("subscriberDebt.district")}</span>
              <span className="font-bold text-slate-800 dark:text-slate-200 truncate block" title={hoveredAbonne.quartier_name}>{hoveredAbonne.quartier_name}</span>
            </div>
            <div>
              <span className="text-slate-400 block">{t("subscriberDebt.tour")}</span>
              <span className="font-bold text-slate-800 dark:text-slate-200">{hoveredAbonne.tournee}</span>
            </div>
          </div>

          <div className="h-px bg-slate-100 dark:bg-slate-800" />

          <div className="space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-400">{t("subscriberDebt.transmissionDate")}:</span>
              <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                {formatTransmissionDate(hoveredAbonne.date_transmission)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">{t("subscriberDebt.currentProcedure")}:</span>
              <span className="font-bold text-rose-600 dark:text-rose-400">
                {translateProcedure(hoveredAbonne.active_demarche)}
              </span>
            </div>
            <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-2 mt-1">
              <span className="text-slate-400 font-extrabold">{t("subscriberDebt.debtAmount")}:</span>
              <span className="font-mono font-black text-rose-600 dark:text-rose-400 text-xs whitespace-nowrap">
                {fmt(hoveredAbonne.montant_creance || 0)}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

