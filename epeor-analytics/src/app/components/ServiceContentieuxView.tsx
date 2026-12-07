"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import {
  Search,
  FileSpreadsheet,
  Printer,
  Users,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  RefreshCw,
  FolderOpen,
  CheckCircle2,
} from "lucide-react";
import { apiUrlObject } from "../lib/api";
import { appendSecteurParam } from "./utils";
import { BackToDashboardButton, SecteurDropdown } from "./ui";
import { DossierJuridiquePanel } from "./DossierJuridiquePanel";
import { escapeHtml } from "../../lib/escape";

// ─── Types ────────────────────────────────────────────────────────────────────

interface AbonneContentieux {
  numab: string;
  name: string;
  adresse: string;
  bloc: string;
  ndom: string;
  type_abon: string;
  type_abon_code: string;
  etat_cpt: string;
  etat_cpt_code: string;
  numser: string;
  tournee: string;
  derniere_date_paiement: string;
  raw_last_payment: string | null;
  nombre_creance: number;
  montant_creance: number;
  is_contentieux: boolean;
  date_transmission: string | null;
}

type SortDir = "asc" | "desc";

const SORT_NUMERIC = new Set(["nombre_creance", "montant_creance"]);
const PAGE_SIZE = 25;

const LEGAL_VALUE_KEYS: Record<string, [string, string]> = {
  "Mise en demeure": ["formalNotice", "Mise en demeure"],
  "Échéancier accordé": ["installmentGranted", "Échéancier accordé"],
  "Transmis à l'huissier": ["transmittedToBailiff", "Transmis à l'huissier"],
  "Transmis au huissier": ["transmittedToBailiff", "Transmis au huissier"],
  "Transmis Huissier": ["transmittedToBailiff", "Transmis Huissier"],
  "Enregistrement au tribunal": ["courtRegistration", "Enregistrement au tribunal"],
  "Enregistrement du dossier au tribunal": ["courtRegistrationStep", "Enregistrement du dossier au tribunal"],
  "Dossier en délibéré": ["caseUnderDeliberation", "Dossier en délibéré"],
  "Prononcé du jugement": ["judgmentPronounced", "Prononcé du jugement"],
  "Prononcé d'un jugement de première instance": ["firstInstanceJudgment", "Prononcé d'un jugement de première instance"],
  "Notification du jugement": ["judgmentNotification", "Notification du jugement"],
  "Jugement définitif": ["finalJudgment", "Jugement définitif"],
  "Appel du jugement": ["judgmentAppeal", "Appel du jugement"],
  "Dossier en délibéré (Appel)": ["appealCaseUnderDeliberation", "Dossier en délibéré (Appel)"],
  "Rendu de l'arrêt": ["rulingDelivered", "Rendu de l'arrêt"],
  "Notification de l'arrêt": ["rulingNotification", "Notification de l'arrêt"],
  "Procédures d'exécution forcée": ["forcedExecutionProcedures", "Procédures d'exécution forcée"],
  "Procédures d'exécution de l'arrêt": ["executionProceedings", "Procédures d'exécution de l'arrêt"],
  "Dernière mise en demeure avant les poursuites judiciaires": ["lastFormalNotice", "Dernière mise en demeure avant les poursuites judiciaires"],
  "Règlement / Conciliation": ["settlementConciliation", "Règlement / Conciliation"],
  "Par défaut": ["byDefault", "Par défaut"],
  Contradictoire: ["adversarial", "Contradictoire"],
  Actif: ["active", "Actif"],
  Suspendu: ["suspended", "Suspendu"],
  Décédé: ["deceased", "Décédé"],
  Héritier: ["heir", "Héritier"],
  Amiable: ["amicable", "Amiable"],
  Aucun: ["none", "Aucun"],
  "VENTE EN GROS": ["wholesaleSales", "VENTE EN GROS"],
  "MENAGE INDIVIDUEL": ["individualHousehold", "MENAGE INDIVIDUEL"],
  Administration: ["administration", "Administration"],
  Commerce: ["commerce", "Commerce"],
  "Activité industrielle": ["industrialActivity", "Activité industrielle"],
  "Non spécifié": ["unspecified", "Non spécifié"],
};

const translateLegalValue = (value: string, t: TFunction) => {
  const entry = LEGAL_VALUE_KEYS[value];
  return entry ? t(`legalService.${entry[0]}`, { defaultValue: entry[1] }) : value;
};

const getDossierDemarches = (d: any) => {
  const items: Array<{ label: string; className: string }> = [];

  if (d.statut_abonne === "Suspendu") {
    return items;
  }

  if (d.has_mise_en_demeure) {
    items.push({
      label: "Mise en demeure",
      className: "text-slate-700 bg-slate-50 border-slate-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.reglement_conciliation || d.has_echeancier) {
    items.push({
      label: "Échéancier accordé",
      className: "text-emerald-700 bg-emerald-50 border-emerald-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.transmis_huissier) {
    items.push({
      label: "Transmis à l'huissier",
      className: "text-amber-700 bg-amber-50 border-amber-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.transmis_cours) {
    items.push({
      label: "Enregistrement au tribunal",
      className: "text-blue-700 bg-blue-50 border-blue-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.dossier_en_delibere) {
    items.push({
      label: "Dossier en délibéré",
      className: "text-blue-700 bg-blue-50 border-blue-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.prononce_jugement) {
    items.push({
      label: "Prononcé du jugement",
      className: "text-blue-700 bg-blue-50 border-blue-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.notification_jugement) {
    items.push({
      label: "Notification du jugement",
      className: "text-amber-700 bg-amber-50 border-amber-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.jugement_definitif) {
    const typeLabel = d.jugement_definitif === "par_defaut" ? "Par défaut" : "Contradictoire";
    items.push({
      label: `Jugement définitif (${typeLabel})`,
      className: "text-emerald-700 bg-emerald-50 border-emerald-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.appel) {
    items.push({
      label: "Appel du jugement",
      className: "text-violet-700 bg-violet-50 border-violet-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.dossier_en_delibere_appel) {
    items.push({
      label: "Dossier en délibéré (Appel)",
      className: "text-violet-700 bg-violet-50 border-violet-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.rendu_arret) {
    items.push({
      label: "Rendu de l'arrêt",
      className: "text-violet-700 bg-violet-50 border-violet-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.notification_arret) {
    items.push({
      label: "Notification de l'arrêt",
      className: "text-amber-700 bg-amber-50 border-amber-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }
  if (d.execution_jugement) {
    items.push({
      label: "Procédures d'exécution forcée",
      className: "text-rose-700 bg-rose-50 border-rose-200 px-1.5 py-0.5 rounded border text-[9px]",
    });
  }

  return items;
};

// (removed) display helper — keep original `type_abon` from API for listing

// ─── Component ────────────────────────────────────────────────────────────────

export function ServiceContentieuxView({
  onBack,
  selectedSecteur = "",
  sectors = [],
  uniteLabel = "",
  onSecteurChange,
  sectorsLoading = false,
  allowAll = false,
}: any) {
  const { t } = useTranslation();
  const tr = useCallback(
    (key: string, defaultValue: string) => t(`legalService.${key}`, { defaultValue }),
    [t],
  );

  const secteurLabel = selectedSecteur
    ? (sectors.find((s: any) => s.code === selectedSecteur)?.libelle ??
      selectedSecteur)
    : null;

  // ─── Data state ──────────────────────────────────────────────────
  const [rows, setRows] = useState<AbonneContentieux[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ─── Table state ─────────────────────────────────────────────────
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [sortKey, setSortKey] = useState<string>("nombre_creance");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // ─── Selection state ─────────────────────────────────────────────
  const [selectedNumabs, setSelectedNumabs] = useState<string[]>([]);

  // ─── Tab state ───────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<"transmis" | "dossiers" | "bilan">(
    "transmis",
  );

  // ─── Panel state ─────────────────────────────────────────────────
  const [selectedDossierAbonne, setSelectedDossierAbonne] =
    useState<AbonneContentieux | null>(null);
  const [isPanelOpen, setIsPanelOpen] = useState(false);

  // ─── Dossiers tab state ──────────────────────────────────────────
  const [dossiers, setDossiers] = useState<any[]>([]);
  const [dossiersLoading, setDossiersLoading] = useState(false);
  const [dossierSearch, setDossierSearch] = useState("");
  const [dossierSortKey, setDossierSortKey] = useState("updated_at");
  const [dossierSortDir, setDossierSortDir] = useState<SortDir>("desc");
  const [dossierEtapeFilter, setDossierEtapeFilter] = useState("");
  const [dossierStatutFilter, setDossierStatutFilter] = useState("");

  // ─── Column filters ──────────────────────────────────────────────
  const [filterTypes, setFilterTypes] = useState<string[]>([]);
  const [filterEtats, setFilterEtats] = useState<string[]>([]);
  const [filterTournees, setFilterTournees] = useState<string[]>([]);

  // ─── Load data ───────────────────────────────────────────────────
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRows([]);
    setPage(1);
    setSelectedNumabs([]);
    try {
      const url = apiUrlObject("/creances_abonnes");
      appendSecteurParam(url, selectedSecteur);
      const res = await fetch(url.toString());
      const data = await res.json();
      if (data.error) {
        setError(data.error);
      } else {
        // Keep only rows with at least 1 unpaid invoice
        const list: AbonneContentieux[] = (data.subscribers || []).filter(
          (s: AbonneContentieux) => s.nombre_creance > 0,
        );
        setRows(list);
      }
    } catch {
      setError(t("subscriberDebt.backendUnavailable"));
    } finally {
      setLoading(false);
    }
  }, [selectedSecteur, t]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // ─── Load dossiers ───────────────────────────────────────────────
  const loadDossiers = useCallback(async () => {
    setDossiersLoading(true);
    try {
      const res = await fetch(apiUrlObject("/api/dossiers").toString());
      const data = await res.json();
      setDossiers(data.dossiers || []);
    } catch {
      setDossiers([]);
    } finally {
      setDossiersLoading(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "dossiers" || activeTab === "bilan") loadDossiers();
  }, [activeTab, loadDossiers]);

  // ─── Distinct filter options ─────────────────────────────────────
  const filterOptions = useMemo(
    () => ({
      types: [...new Set(rows.map((r) => r.type_abon).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, "fr"),
      ),
      etats: [...new Set(rows.map((r) => r.etat_cpt).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b, "fr"),
      ),
      tournees: [
        ...new Set(rows.map((r) => r.tournee).filter((v) => v && v !== "—")),
      ].sort((a, b) => a.localeCompare(b, "fr", { numeric: true })),
    }),
    [rows],
  );

  // ─── Search + column filter + sort ───────────────────────────────
  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    return rows.filter((r) => {
      if (
        q &&
        !(
          r.numab?.toLowerCase().includes(q) ||
          r.name?.toLowerCase().includes(q) ||
          r.adresse?.toLowerCase().includes(q) ||
          r.tournee?.toLowerCase().includes(q)
        )
      )
        return false;
      if (filterTypes.length > 0 && !filterTypes.includes(r.type_abon))
        return false;
      if (filterEtats.length > 0 && !filterEtats.includes(r.etat_cpt))
        return false;
      if (filterTournees.length > 0 && !filterTournees.includes(r.tournee))
        return false;

      if (activeTab === "transmis" && !r.is_contentieux) return false;

      return true;
    });
  }, [rows, search, filterTypes, filterEtats, filterTournees, activeTab]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    list.sort((a: any, b: any) => {
      let cmp = 0;
      if (sortKey === "raw_last_payment") {
        const va = a.raw_last_payment || "";
        const vb = b.raw_last_payment || "";
        if (!va && !vb) cmp = 0;
        else if (!va) cmp = 1;
        else if (!vb) cmp = -1;
        else cmp = va.localeCompare(vb);
      } else if (SORT_NUMERIC.has(sortKey)) {
        cmp = (Number(a[sortKey]) || 0) - (Number(b[sortKey]) || 0);
      } else {
        const va = (a[sortKey] ?? "").toString().toLowerCase();
        const vb = (b[sortKey] ?? "").toString().toLowerCase();
        cmp = va.localeCompare(vb, "fr", { numeric: true });
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return list;
  }, [filtered, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const visibleNumabs = useMemo(
    () => paged.map((r) => r.numab).filter(Boolean),
    [paged],
  );
  const allVisibleSelected = useMemo(
    () =>
      visibleNumabs.length > 0 &&
      visibleNumabs.every((id) => selectedNumabs.includes(id)),
    [visibleNumabs, selectedNumabs],
  );
  const selectedCount = selectedNumabs.length;
  const selectedRows = useMemo(
    () =>
      selectedCount > 0
        ? sorted.filter((r) => selectedNumabs.includes(r.numab))
        : sorted,
    [selectedCount, selectedNumabs, sorted],
  );

  const handleSort = (key: string) => {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("desc");
    }
    setPage(1);
  };

  // ─── Totals ──────────────────────────────────────────────────────
  const totals = useMemo(
    () => ({
      abonnes: sorted.length,
      factures: sorted.reduce((a, r) => a + (r.nombre_creance || 0), 0),
      montant: sorted.reduce((a, r) => a + (r.montant_creance || 0), 0),
    }),
    [sorted],
  );

  const fmt = (n: number) =>
    new Intl.NumberFormat("fr-DZ", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
      .format(n)
      .replace(/[\u202F\u00A0]/g, " ") + "\u00A0DA";

  const summaryCards = useMemo(() => {
    if (activeTab === "dossiers") {
      // Filtrer uniquement par recherche et secteur pour les cartes (sans filtres d'étape/statut)
      const filteredDossiersForCards = dossiers.filter((d) => {
        if (!d.has_dossier) return false;
        if (selectedSecteur && selectedSecteur.trim() && selectedSecteur.toLowerCase() !== "all" && selectedSecteur.toLowerCase() !== "tout") {
          const selSec = selectedSecteur.trim().replace(/^0+/, "").padStart(2, "0");
          const dosSec = (d.secteur ?? "").trim().replace(/^0+/, "").padStart(2, "0");
          if (selSec !== dosSec) return false;
        }
        const q = dossierSearch.toLowerCase();
        if (
          q &&
          !(
            d.numab?.toLowerCase().includes(q) ||
            d.name?.toLowerCase().includes(q) ||
            d.adresse?.toLowerCase().includes(q)
          )
        ) {
          return false;
        }
        // NE PAS filtrer par dossierEtapeFilter et dossierStatutFilter pour les cartes
        return true;
      });

      const misesEnDemeure = filteredDossiersForCards.filter((d) => Boolean(d.has_mise_en_demeure)).length;
      const echeanciers = filteredDossiersForCards.filter((d) => Boolean(d.reglement_conciliation || d.has_echeancier)).length;
      const huissier = filteredDossiersForCards.filter((d) => Boolean(d.transmis_huissier)).length;
      const tribunal = filteredDossiersForCards.filter((d) => Boolean(d.transmis_cours)).length;
      const delibere = filteredDossiersForCards.filter((d) => Boolean(d.dossier_en_delibere)).length;
      const jugements = filteredDossiersForCards.filter((d) => Boolean(d.prononce_jugement)).length;
      const notificationsJugement = filteredDossiersForCards.filter((d) => Boolean(d.notification_jugement)).length;
      const jugementsDefinitifs = filteredDossiersForCards.filter((d) => Boolean(d.jugement_definitif)).length;
      const appels = filteredDossiersForCards.filter((d) => Boolean(d.appel)).length;
      const delibereAppel = filteredDossiersForCards.filter((d) => Boolean(d.dossier_en_delibere_appel)).length;
      const arrets = filteredDossiersForCards.filter((d) => Boolean(d.rendu_arret)).length;
      const notificationsArret = filteredDossiersForCards.filter((d) => Boolean(d.notification_arret)).length;
      const executions = filteredDossiersForCards.filter((d) => Boolean(d.execution_jugement)).length;

      return [
        {
          label: tr("displayedDossiers", "Dossiers affichés"),
          value: filteredDossiersForCards.length.toLocaleString("fr-DZ"),
          tone: "blue",
          filterValue: "",
        },
        {
          label: tr("formalNotices", "Mises en demeure"),
          value: misesEnDemeure.toLocaleString("fr-DZ"),
          tone: "slate",
          filterValue: "Dernière mise en demeure avant les poursuites judiciaires",
        },
        {
          label: tr("grantedInstallmentPlans", "Échéanciers accordés"),
          value: echeanciers.toLocaleString("fr-DZ"),
          tone: "emerald",
          filterValue: "Échéancier accordé",
        },
        {
          label: tr("transmittedToBailiff", "Transmis huissier"),
          value: huissier.toLocaleString("fr-DZ"),
          tone: "amber",
          filterValue: "Transmis Huissier",
        },
        {
          label: tr("courtRegistrations", "Enregistrements tribunal"),
          value: tribunal.toLocaleString("fr-DZ"),
          tone: "rose",
          filterValue: "Enregistrement du dossier au tribunal",
        },
        {
          label: tr("firstInstanceDeliberations", "Délibérés (1ère instance)"),
          value: delibere.toLocaleString("fr-DZ"),
          tone: "blue",
          filterValue: "Dossier en délibéré",
        },
        {
          label: tr("pronouncedJudgments", "Jugements prononcés"),
          value: jugements.toLocaleString("fr-DZ"),
          tone: "sky",
          filterValue: "Prononcé d'un jugement de première instance",
        },
        {
          label: tr("judgmentNotifications", "Notifications jugement"),
          value: notificationsJugement.toLocaleString("fr-DZ"),
          tone: "orange",
          filterValue: "Notification du jugement",
        },
        {
          label: tr("finalJudgments", "Jugements définitifs"),
          value: jugementsDefinitifs.toLocaleString("fr-DZ"),
          tone: "emerald",
          filterValue: "Jugement définitif",
        },
        {
          label: tr("appealDossiers", "Dossiers en Appel"),
          value: appels.toLocaleString("fr-DZ"),
          tone: "violet",
          filterValue: "Appel du jugement",
        },
        {
          label: tr("appealDeliberations", "Délibérés (Appel)"),
          value: delibereAppel.toLocaleString("fr-DZ"),
          tone: "violet",
          filterValue: "Dossier en délibéré (Appel)",
        },
        {
          label: tr("deliveredRulings", "Arrêts rendus"),
          value: arrets.toLocaleString("fr-DZ"),
          tone: "indigo",
          filterValue: "Rendu de l'arrêt",
        },
        {
          label: tr("rulingNotifications", "Notifications arrêt"),
          value: notificationsArret.toLocaleString("fr-DZ"),
          tone: "amber",
          filterValue: "Notification de l'arrêt",
        },
        {
          label: tr("forcedExecutions", "Exécutions forcées"),
          value: executions.toLocaleString("fr-DZ"),
          tone: "rose",
          filterValue: "Procédures d'exécution de l'arrêt",
        },
      ];
    }

    if (activeTab === "transmis") {
      return [
        {
          label: tr("affectedSubscribers", "Abonnés concernés"),
          value: totals.abonnes.toLocaleString("fr-DZ"),
          tone: "indigo",
          filterValue: undefined,
        },
        {
          label: tr("unpaidInvoices", "Factures impayées"),
          value: totals.factures.toLocaleString("fr-DZ"),
          tone: "orange",
          filterValue: undefined,
        },
        {
          label: tr("totalAmount", "Montant total"),
          value: fmt(totals.montant),
          tone: "emerald",
          filterValue: undefined,
        },
      ];
    }

    return [];
  }, [
    activeTab,
    dossiers,
    dossierSearch,
    totals,
    selectedSecteur,
    tr,
  ]);

  // ─── Export CSV ──────────────────────────────────────────────────
  const exportCSV = () => {
    const header = [
      tr("subscriberCode", "Code Abonné"),
      tr("companyName", "Raison Sociale"),
      tr("address", "Adresse"),
      tr("block", "Bloc"),
      tr("homeNumber", "N° Dom"),
      tr("subscriberType", "Type Abonné"),
      tr("accountStatusShort", "État Cpt"),
      tr("meterSerialNumber", "N° Série Cpt"),
      tr("tour", "Tournée"),
      tr("lastPaymentDate", "Date Dernier Paiement"),
      tr("unpaidInvoiceCount", "Nb Factures Impayées"),
      tr("claimAmountDa", "Montant Créance (DA)"),
    ];
    if (activeTab === "transmis") header.push(tr("transmissionDate", "Date Transmission"));

    const rowsData = selectedRows.map((r) => {
      const row = [
        r.numab,
        r.name,
        r.adresse || "—",
        r.bloc || "—",
        r.ndom || "—",
        r.type_abon || "—",
        r.etat_cpt || "—",
        r.numser || "—",
        r.tournee || "—",
        r.derniere_date_paiement || "—",
        r.nombre_creance,
        r.montant_creance,
      ];
      if (activeTab === "transmis") {
        row.push(
          r.date_transmission
            ? new Date(r.date_transmission).toLocaleDateString("fr-DZ")
            : "—",
        );
      }
      return row;
    });
    const csv = [header, ...rowsData]
      .map((row) =>
        row.map((c: any) => `"${String(c).replace(/"/g, '""')}"`).join(";"),
      )
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], {
      type: "text/csv;charset=utf-8;",
    });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `service_contentieux_${selectedSecteur || "tout"}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  // ─── Print ───────────────────────────────────────────────────────
  const handlePrint = () => {
    const fmtP = (n: number) =>
      new Intl.NumberFormat("fr-DZ", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
        .format(n)
        .replace(/[\u202F\u00A0]/g, " ") + "\u00A0DA";
    // Utiliser escapeHtml centralisé (&, <, >, ", ', /) — pas de fonction locale incomplète
    const esc = escapeHtml;

    const totalFactures = selectedRows.reduce(
      (a, s) => a + (s.nombre_creance || 0),
      0,
    );
    const totalMontant = selectedRows.reduce(
      (a, s) => a + (s.montant_creance || 0),
      0,
    );

    const rowsHtml = selectedRows
      .map(
        (r, i) => `
      <tr>
        <td style="text-align:center;color:#98A2B3;font-weight:700;">${i + 1}</td>
        <td style="font-weight:800;">${esc(r.numab)}</td>
        <td style="font-weight:700;">${esc(r.name)}</td>
        <td>${esc(r.adresse)}</td>
        <td>${esc(r.bloc)}</td>
        <td>${esc(r.ndom)}</td>
        <td>${esc(r.type_abon)}</td>
        <td>${esc(translateLegalValue(r.etat_cpt, t))}</td>
        <td>${esc(r.numser)}</td>
        <td style="text-align:center;">${esc(r.tournee)}</td>
        <td>${esc(r.derniere_date_paiement === "Aucun" ? tr("none", "Aucun") : r.derniere_date_paiement)}</td>
        <td style="text-align:right;font-weight:700;color:#E11D48;">${fmtP(r.montant_creance || 0)}</td>
        <td style="text-align:center;font-weight:700;">${r.nombre_creance ?? 0}</td>
        ${activeTab === "transmis" ? `<td style="text-align:center;">${r.date_transmission ? new Date(r.date_transmission).toLocaleDateString("fr-DZ") : "—"}</td>` : ""}
      </tr>`,
      )
      .join("");

    const totalRowHtml = `
      <tr style="font-weight:900; background:#F9FAFB;">
        <td colspan="11" style="text-align:right; padding-top:10px;">${tr("grandTotal", "Total général")}</td>
        <td style="text-align:right; font-weight:900; color:#E11D48; padding-top:10px;">${fmtP(totalMontant)}</td>
        <td style="text-align:center; font-weight:900; padding-top:10px;">${totalFactures}</td>
        ${activeTab === "transmis" ? `<td style="text-align:center; padding-top:10px;"></td>` : ""}
      </tr>`;

    const win = window.open("", "_blank");
    if (!win) {
      alert(tr("allowPopupsToPrint", "Veuillez autoriser les popups pour imprimer."));
      return;
    }
    win.document.write(`<!DOCTYPE html><html><head>
      <title>${tr("litigationService", "Service Contentieux")}</title>
      <style>
        .print-header { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:16px; }
        .print-logo { height:48px; width:auto; object-fit:contain; }
        body { font-family: 'Manrope', 'Segoe UI', sans-serif; font-size: 9px; margin: 30px; color: #101828; }
        h1 { font-size: 16px; font-weight: 900; margin: 0 0 4px; }
        .sub { font-size: 10px; color: #667085; margin-bottom: 16px; }
        .totals { display: flex; gap: 24px; background: #F9FAFB; border: 1px solid #E4E7EC; border-radius: 8px; padding: 10px 16px; margin-bottom: 16px; }
        .tot-label { font-size: 8px; font-weight: 700; color: #98A2B3; text-transform: uppercase; }
        .tot-val { font-size: 13px; font-weight: 900; color: #101828; }
        table { width: 100%; border-collapse: collapse; }
        th { background: #F9FAFB; font-size: 8px; font-weight: 900; text-transform: uppercase; letter-spacing: .05em; color: #667085; padding: 6px 8px; text-align: left; border-bottom: 1px solid #E4E7EC; }
        td { padding: 5px 8px; border-bottom: 1px solid #F2F4F7; font-size: 9px; }
        tr:nth-child(even) td { background: #FAFAFA; }
        @media print { @page { size: A4 landscape; margin: 0.5cm; } }
      </style>
    </head><body>
      <div class="print-header">
        <img class="print-logo" src="${window.location.origin}/ade.png" alt="ADE" />
        <div style="text-align:right;">
          <h1>${tr("litigationService", "Service Contentieux")}</h1>
          <div class="sub">${secteurLabel ? `${tr("center", "Centre")} : ${esc(secteurLabel)}` : tr("wholeUnit", "Toute l'unité")} — ${selectedRows.length} ${tr("subscribersCount", "abonné(s)")}</div>
        </div>
      </div>
      <div class="totals">
        <div><div class="tot-label">${tr("subscribers", "Abonnés")}</div><div class="tot-val">${selectedRows.length}</div></div>
        <div><div class="tot-label">${tr("unpaidInvoices", "Factures impayées")}</div><div class="tot-val">${selectedRows.reduce((a, s) => a + (s.nombre_creance || 0), 0)}</div></div>
        <div><div class="tot-label">${tr("totalAmount", "Montant total")}</div><div class="tot-val">${fmtP(selectedRows.reduce((a, s) => a + (s.montant_creance || 0), 0))}</div></div>
      </div>
      <table>
        <thead><tr>
          <th>#</th><th>${tr("subscriberCode", "Code Abonné")}</th><th>${tr("companyName", "Raison Sociale")}</th><th>${tr("address", "Adresse")}</th>
          <th>${tr("block", "Bloc")}</th><th>${tr("homeNumber", "N°Dom")}</th><th>${tr("subscriberType", "Type Abonné")}</th><th>${tr("accountStatusShort", "État Cpt")}</th>
          <th>${tr("meterSerialNumber", "N° Série Cpt")}</th><th>${tr("tour", "Tournée")}</th><th>${tr("lastPayment", "Dernier Paiement")}</th>
          <th style="text-align:right;">${tr("totalAmount", "Montant Total")}</th><th style="text-align:center;">${tr("unpaidInvoiceCountShort", "Nb Fact. Impayées")}</th>
          ${activeTab === "transmis" ? `<th style="text-align:center;">${tr("transmissionDate", "Date Transmission")}</th>` : ""}
        </tr></thead>
        <tbody>${rowsHtml}${totalRowHtml}</tbody>
      </table>
    </body></html>`);
    win.document.close();
    win.print();
  };

  // ─── Sortable header helper ───────────────────────────────────────
  const Th = ({
    label,
    field,
    align = "left",
    className = "",
  }: {
    label: string;
    field: string;
    align?: "left" | "center" | "right";
    className?: string;
  }) => {
    const active = sortKey === field;
    const Icon = active
      ? sortDir === "asc"
        ? ArrowUp
        : ArrowDown
      : ArrowUpDown;
    return (
      <th
        className={`py-4 px-3 text-${align} cursor-pointer select-none group whitespace-nowrap ${className}`}
        onClick={() => handleSort(field)}
      >
        <span
          className={`inline-flex items-center gap-1 ${align === "right" ? "justify-end w-full" : align === "center" ? "justify-center w-full" : ""}`}
        >
          <span
            className={`text-[11px] font-black uppercase tracking-wider ${active ? "text-brand-600" : "text-[#98A2B3] group-hover:text-[#475467]"}`}
          >
            {label}
          </span>
          <Icon
            size={10}
            className={
              active
                ? "text-brand-600"
                : "text-[#D0D5DD] group-hover:text-[#98A2B3]"
            }
          />
        </span>
      </th>
    );
  };

  // ─── Render ───────────────────────────────────────────────────────
  if (isPanelOpen && selectedDossierAbonne) {
    return (
      <DossierJuridiquePanel
        isOpen={isPanelOpen}
        onClose={() => {
          setIsPanelOpen(false);
          if (activeTab === "dossiers" || activeTab === "bilan") loadDossiers();
        }}
        abonne={selectedDossierAbonne}
      />
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* ── Header card ── */}
      <div
        className="page-card border"
        style={{
          background: "var(--glass-bg, #fff)",
          borderColor: "var(--glass-border, #E4E7EC)",
          boxShadow: "var(--glass-shadow)",
        }}
      >
        <BackToDashboardButton onClick={onBack} />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0">
            {/* Title with gradient */}
            <h2
              className="page-title"
              style={{
                background: "var(--gradient-accent)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
                backgroundClip: "text",
              }}
            >
              {tr("litigationService", "Service Contentieux")}
            </h2>
            <p className="text-sm text-[#667085] mt-1 font-medium">
              {secteurLabel
                ? `${tr("center", "Centre")} : ${secteurLabel}`
                : tr("wholeUnitUnpaidSubscribers", "Toute l'unité — liste des abonnés avec factures impayées")}
            </p>
          </div>

          {/* Sector selector */}
          <div className="flex-shrink-0 w-full lg:w-64">
            <SecteurDropdown
              sectors={sectors}
              selectedSecteur={selectedSecteur}
              onSelect={onSecteurChange}
              uniteLabel={uniteLabel}
              loading={sectorsLoading}
              allowAll={allowAll}
            />
          </div>
        </div>

        {/* ── KPI totals ── */}
        {!loading && summaryCards.length > 0 && (
          <div className="mt-5 grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {summaryCards.map(({ label, value, tone = "slate", filterValue }) => {
              const toneStyles: Record<string, { container: string; label: string; value: string }> = {
                slate: {
                  container: "bg-slate-50 border-slate-200",
                  label: "text-slate-600",
                  value: "text-slate-900",
                },
                blue: {
                  container: "bg-blue-50 border-blue-200",
                  label: "text-blue-700",
                  value: "text-blue-900",
                },
                sky: {
                  container: "bg-sky-50 border-sky-200",
                  label: "text-sky-700",
                  value: "text-sky-900",
                },
                amber: {
                  container: "bg-amber-50 border-amber-200",
                  label: "text-amber-700",
                  value: "text-amber-900",
                },
                violet: {
                  container: "bg-violet-50 border-violet-200",
                  label: "text-violet-700",
                  value: "text-violet-900",
                },
                rose: {
                  container: "bg-rose-50 border-rose-200",
                  label: "text-rose-700",
                  value: "text-rose-900",
                },
                teal: {
                  container: "bg-teal-50 border-teal-200",
                  label: "text-teal-700",
                  value: "text-teal-900",
                },
                indigo: {
                  container: "bg-indigo-50 border-indigo-200",
                  label: "text-indigo-700",
                  value: "text-indigo-900",
                },
                orange: {
                  container: "bg-orange-50 border-orange-200",
                  label: "text-orange-700",
                  value: "text-orange-900",
                },
                emerald: {
                  container: "bg-emerald-50 border-emerald-200",
                  label: "text-emerald-700",
                  value: "text-emerald-900",
                },
              };
              const styles = toneStyles[tone] ?? toneStyles.slate;
              const isInteractive = activeTab === "dossiers" && typeof filterValue === "string";
              const isActive = isInteractive && dossierEtapeFilter === filterValue;

              return (
                <div
                  key={label}
                  onClick={() => {
                    if (isInteractive) {
                      setDossierEtapeFilter(isActive ? "" : filterValue);
                    }
                  }}
                  className={`rounded-2xl px-4 py-3 border select-none transition-all duration-200 ${styles.container} ${
                    isInteractive
                      ? `cursor-pointer hover:scale-[1.03] hover:shadow-md ${
                          isActive
                            ? "ring-2 ring-indigo-500 ring-offset-1 scale-[1.03] shadow-md border-indigo-400"
                            : ""
                        }`
                      : ""
                  }`}
                >
                  <p className={`text-[11px] font-bold uppercase tracking-wide leading-tight ${styles.label}`}>
                    {label}
                  </p>
                  <p className={`text-base sm:text-lg font-black tabular-nums mt-0.5 ${styles.value}`}>
                    {value}
                  </p>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Table card ── */}
      <div
        className="obat-card overflow-hidden"
        style={{
          background: "var(--glass-bg, #fff)",
          borderColor: "var(--glass-border, #E4E7EC)",
        }}
      >
        {/* Tabs */}
        <div className="scroll-tabs flex overflow-x-auto border-b border-[#F2F4F7] px-2 sm:px-6" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "transmis"}
            onClick={() => {
              setActiveTab("transmis");
              setPage(1);
            }}
            className={`shrink-0 px-3 sm:px-4 py-3 sm:py-4 text-xs sm:text-sm font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap ${activeTab === "transmis" ? "border-rose-500 text-rose-600" : "border-transparent text-[#667085] hover:text-[#344054]"}`}
          >
            <span className="sm:hidden">{tr("transmitted", "Transmis")}</span>
            <span className="hidden sm:inline">{tr("transmittedLegalService", "Transmis Service Juridique")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "dossiers"}
            onClick={() => {
              setActiveTab("dossiers");
              setDossierSearch("");
            }}
            className={`shrink-0 px-3 sm:px-4 py-3 sm:py-4 text-xs sm:text-sm font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap ${activeTab === "dossiers" ? "border-indigo-500 text-indigo-700" : "border-transparent text-[#667085] hover:text-[#344054]"}`}
          >
            <FolderOpen size={15} className="shrink-0" />
            <span className="sm:hidden">{tr("dossiers", "Dossiers")}</span>
            <span className="hidden sm:inline">{tr("litigationDossiers", "Dossiers Contentieux")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "bilan"}
            onClick={() => {
              setActiveTab("bilan");
            }}
            className={`shrink-0 px-3 sm:px-4 py-3 sm:py-4 text-xs sm:text-sm font-bold border-b-2 transition-colors inline-flex items-center gap-2 whitespace-nowrap ${activeTab === "bilan" ? "border-amber-500 text-amber-700" : "border-transparent text-[#667085] hover:text-[#344054]"}`}
          >
            <Printer size={15} className="shrink-0" />
            <span className="sm:hidden">{tr("report", "Bilan")}</span>
            <span className="hidden sm:inline">{tr("reportAndPrint", "Bilan & Impression")}</span>
          </button>
        </div>
        {/* ══════════════════════════════════════════════════════════
            ONGLET : DOSSIERS CONTENTIEUX
        ══════════════════════════════════════════════════════════ */}
        {activeTab === "dossiers" &&
          (() => {
            const STEPS = [
              "Suspendu",
              "Amiable",
              "Dernière mise en demeure avant les poursuites judiciaires",
              "Règlement / Conciliation",
              "Transmis Huissier",
              "Enregistrement du dossier au tribunal",
              "Dossier en délibéré",
              "Prononcé d'un jugement de première instance",
              "Notification du jugement",
              "Jugement définitif",
              "Appel du jugement",
              "Dossier en délibéré (Appel)",
              "Rendu de l'arrêt",
              "Notification de l'arrêt",
              "Procédures d'exécution de l'arrêt",
            ];
            const STATUT_COLORS: Record<string, string> = {
              Actif: "bg-emerald-50 text-emerald-700 border-emerald-200",
              Suspendu: "bg-amber-50 text-amber-700 border-amber-200",
              Décédé: "bg-slate-100 text-slate-600 border-slate-300",
              Héritier: "bg-indigo-50 text-indigo-700 border-indigo-200",
            };
            const ETAPE_COLORS: Record<string, string> = {
              Suspendu: "bg-amber-50 text-amber-700 border-amber-200",
              Amiable: "bg-sky-50 text-sky-700 border-sky-200",
              "Dernière mise en demeure avant les poursuites judiciaires": "bg-amber-50 text-amber-700 border-amber-200",
              "Règlement / Conciliation": "bg-emerald-50 text-emerald-700 border-emerald-200",
              "Transmis Huissier": "bg-indigo-50 text-indigo-700 border-indigo-200",
              "Enregistrement du dossier au tribunal": "bg-rose-50 text-rose-700 border-rose-200",
              "Dossier en délibéré": "bg-amber-50 text-amber-700 border-amber-200",
              "Prononcé d'un jugement de première instance": "bg-rose-50 text-rose-700 border-rose-200",
              "Notification du jugement": "bg-slate-50 text-slate-700 border-slate-200",
              "Jugement définitif": "bg-teal-50 text-teal-700 border-teal-200",
              "Appel du jugement": "bg-violet-50 text-violet-700 border-violet-200",
              "Dossier en délibéré (Appel)": "bg-violet-50 text-violet-700 border-violet-200",
              "Rendu de l'arrêt": "bg-sky-50 text-sky-700 border-sky-200",
              "Notification de l'arrêt": "bg-slate-50 text-slate-700 border-slate-200",
              "Procédures d'exécution de l'arrêt": "bg-teal-50 text-teal-700 border-teal-200",
            };
            const enriched = dossiers.map((d) => {
              const ab = rows.find(
                (r) => r.numab.trim().toUpperCase() === d.numab.trim().toUpperCase()
              );
              return {
                ...d,
                montant_creance: ab ? ab.montant_creance : 0,
                nombre_creance: ab ? ab.nombre_creance : 0,
              };
            });
            const filtered = enriched.filter((d) => {
              if (!d.has_dossier) return false;
              if (selectedSecteur && selectedSecteur.trim() && selectedSecteur.toLowerCase() !== "all" && selectedSecteur.toLowerCase() !== "tout") {
                const selSec = selectedSecteur.trim().replace(/^0+/, "").padStart(2, "0");
                const dosSec = (d.secteur ?? "").trim().replace(/^0+/, "").padStart(2, "0");
                if (selSec !== dosSec) return false;
              }
              const q = dossierSearch.toLowerCase();
              if (
                q &&
                !(
                  d.numab?.toLowerCase().includes(q) ||
                  d.name?.toLowerCase().includes(q) ||
                  d.adresse?.toLowerCase().includes(q)
                )
              )
                return false;
              
              // Filtre par étape/démarche
              if (dossierEtapeFilter) {
                let matchesFilter = false;
                switch (dossierEtapeFilter) {
                  case "Dernière mise en demeure avant les poursuites judiciaires":
                    matchesFilter = Boolean(d.has_mise_en_demeure);
                    break;
                  case "Échéancier accordé":
                    matchesFilter = Boolean(d.reglement_conciliation || d.has_echeancier);
                    break;
                  case "Transmis Huissier":
                    matchesFilter = Boolean(d.transmis_huissier);
                    break;
                  case "Enregistrement du dossier au tribunal":
                    matchesFilter = Boolean(d.transmis_cours);
                    break;
                  case "Dossier en délibéré":
                    matchesFilter = Boolean(d.dossier_en_delibere);
                    break;
                  case "Prononcé d'un jugement de première instance":
                    matchesFilter = Boolean(d.prononce_jugement);
                    break;
                  case "Notification du jugement":
                    matchesFilter = Boolean(d.notification_jugement);
                    break;
                  case "Jugement définitif":
                    matchesFilter = Boolean(d.jugement_definitif);
                    break;
                  case "Appel du jugement":
                    matchesFilter = Boolean(d.appel);
                    break;
                  case "Dossier en délibéré (Appel)":
                    matchesFilter = Boolean(d.dossier_en_delibere_appel);
                    break;
                  case "Rendu de l'arrêt":
                    matchesFilter = Boolean(d.rendu_arret);
                    break;
                  case "Notification de l'arrêt":
                    matchesFilter = Boolean(d.notification_arret);
                    break;
                  case "Procédures d'exécution de l'arrêt":
                    matchesFilter = Boolean(d.execution_jugement);
                    break;
                  default:
                    matchesFilter = true;
                }
                if (!matchesFilter) return false;
              }
              
              if (
                dossierStatutFilter &&
                d.statut_abonne !== dossierStatutFilter
              )
                return false;
              return true;
            });
            const sortedD = [...filtered].sort((a: any, b: any) => {
              const va = (a[dossierSortKey] ?? "").toString().toLowerCase();
              const vb = (b[dossierSortKey] ?? "").toString().toLowerCase();
              return dossierSortDir === "asc"
                ? va.localeCompare(vb, "fr", { numeric: true })
                : vb.localeCompare(va, "fr", { numeric: true });
            });
            const handlePrintDossiers = (rowsToPrint: any[]) => {
              const esc = escapeHtml;
              const rowsHtml = rowsToPrint
                .map(
                  (d, i) => `
                    <tr>
                      <td style="text-align:center; color:#98A2B3; font-weight:700;">${i + 1}</td>
                      <td style="font-weight:800;">${esc(d.numab || "—")}</td>
                      <td style="font-weight:700;">${esc(d.name || "—")}</td>
                      <td>${esc(d.adresse || "—")}</td>
                      <td>${esc(d.tournee || "—")}</td>
                      <td>${esc(translateLegalValue(d.statut_abonne || "—", t))}</td>
                      <td>${esc(translateLegalValue(d.etape_recouvrement || "—", t))}</td>
                      <td>${esc(d.statut_abonne === "Suspendu" ? "" : [d.has_mise_en_demeure ? tr("lastFormalNotice", "Dernière mise en demeure avant les poursuites judiciaires") : "", d.has_echeancier ? (d.has_mise_en_demeure ? ` • ${tr("installmentGranted", "Échéancier accordé")}` : tr("installmentGranted", "Échéancier accordé")) : "", d.transmis_huissier ? (d.has_mise_en_demeure || d.has_echeancier ? ` • ${tr("transmittedToBailiff", "Transmis au huissier")}` : tr("transmittedToBailiff", "Transmis au huissier")) : "", d.transmis_cours ? (d.has_mise_en_demeure || d.has_echeancier || d.transmis_huissier ? ` • ${tr("courtRegistrationStep", "Enregistrement du dossier au tribunal")}` : tr("courtRegistrationStep", "Enregistrement du dossier au tribunal")) : "", d.execution_jugement ? (d.has_mise_en_demeure || d.has_echeancier || d.transmis_huissier || d.transmis_cours ? ` • ${tr("executionProceedings", "Procédures d'exécution de l'arrêt")}` : tr("executionProceedings", "Procédures d'exécution de l'arrêt")) : ""].filter(Boolean).join(""))}</td>
                      <td>${esc(d.date_transmission ? new Date(d.date_transmission).toLocaleDateString("fr-DZ") : "—")}</td>
                      <td>${esc(d.updated_at ? new Date(d.updated_at).toLocaleDateString("fr-DZ") : "—")}</td>
                    </tr>`,
                )
                .join("");

              const win = window.open("", "_blank");
              if (!win) {
                alert(tr("allowPopupsToPrint", "Veuillez autoriser les popups pour imprimer."));
                return;
              }

              win.document.write(`<!DOCTYPE html><html><head>
                <title>${tr("litigationDossiers", "Dossiers Contentieux")}</title>
                <style>
                  .print-header { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
                  .print-logo { height:48px; width:auto; object-fit:contain; }
                  body { font-family: 'Manrope', 'Segoe UI', sans-serif; font-size: 9px; margin: 24px; color: #101828; }
                  h1 { font-size: 16px; font-weight: 900; margin: 0 0 4px; }
                  .sub { font-size: 10px; color: #667085; margin-bottom: 12px; }
                  table { width: 100%; border-collapse: collapse; }
                  th { background: #F9FAFB; font-size: 8px; font-weight: 900; text-transform: uppercase; letter-spacing: .05em; color: #667085; padding: 6px 8px; text-align: left; border-bottom: 1px solid #E4E7EC; }
                  td { padding: 5px 8px; border-bottom: 1px solid #F2F4F7; font-size: 9px; }
                  tr:nth-child(even) td { background: #FAFAFA; }
                  @media print { @page { size: A4 landscape; margin: 0.5cm; } }
                </style>
              </head><body>
                <div class="print-header">
                  <img class="print-logo" src="${window.location.origin}/ade.png" alt="ADE" />
                  <div style="text-align:right;">
                    <h1>${tr("litigationDossiers", "Dossiers Contentieux")}</h1>
                    <div class="sub">${secteurLabel ? `${tr("center", "Centre")} : ${esc(secteurLabel)}` : tr("wholeUnit", "Toute l'unité")}</div>
                    <div class="sub">${esc(dossierSearch || tr("allDossiers", "Tous les dossiers"))}${dossierEtapeFilter ? ` • ${tr("step", "Étape")} : ${esc(translateLegalValue(dossierEtapeFilter, t))}` : ""}${dossierStatutFilter ? ` • ${tr("status", "Statut")} : ${esc(translateLegalValue(dossierStatutFilter, t))}` : ""}</div>
                    <div class="sub">${tr("editionDate", "Date d'édition")} : ${new Date().toLocaleDateString("fr-DZ")}</div>
                  </div>
                </div>
                <table>
                  <thead><tr>
                    <th>#</th><th>${tr("subscriberCode", "Code Abonné")}</th><th>${tr("nameOrCompany", "Nom / Raison Sociale")}</th><th>${tr("address", "Adresse")}</th><th>${tr("tour", "Tournée")}</th><th>${tr("subscriberStatus", "Statut Abonné")}</th><th>${tr("collectionStep", "Étape Recouvrement")}</th><th>${tr("procedures", "Démarches")}</th><th>${tr("transmissionDate", "Date Transmission")}</th><th>${tr("lastUpdate", "Dernière MàJ")}</th>
                  </tr></thead>
                  <tbody>${rowsHtml}</tbody>
                </table>
              </body></html>`);
              win.document.close();
              win.print();
            };
            const ThD = ({
              label,
              field,
            }: {
              label: string;
              field: string;
            }) => {
              const active = dossierSortKey === field;
              const Icon = active
                ? dossierSortDir === "asc"
                  ? ArrowUp
                  : ArrowDown
                : ArrowUpDown;
              return (
                <th
                  className="py-4 px-3 text-left cursor-pointer select-none group whitespace-nowrap"
                  onClick={() => {
                    if (dossierSortKey === field)
                      setDossierSortDir((d) => (d === "asc" ? "desc" : "asc"));
                    else {
                      setDossierSortKey(field);
                      setDossierSortDir("asc");
                    }
                  }}
                >
                  <span className="inline-flex items-center gap-1">
                    <span
                      className={`text-[11px] font-black uppercase tracking-wider ${active ? "text-indigo-600" : "text-[#98A2B3] group-hover:text-[#475467]"}`}
                    >
                      {label}
                    </span>
                    <Icon
                      size={10}
                      className={
                        active
                          ? "text-indigo-600"
                          : "text-[#D0D5DD] group-hover:text-[#98A2B3]"
                      }
                    />
                  </span>
                </th>
              );
            };
            return (
              <>
                {/* Dossiers toolbar */}
                <div className="px-4 sm:px-6 pt-5 pb-4 flex flex-col sm:flex-row items-start sm:items-center gap-3 border-b border-[#F2F4F7]">
                  <div className="relative flex-1 w-full sm:max-w-xs">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[#98A2B3]"
                    />
                    <input
                      type="text"
                      placeholder={tr("searchCodeName", "Rechercher (code, nom…)")}
                      value={dossierSearch}
                      onChange={(e) => setDossierSearch(e.target.value)}
                      className="w-full pl-9 pr-4 py-2 text-xs font-semibold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 transition-all"
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={dossierEtapeFilter}
                      onChange={(e) => setDossierEtapeFilter(e.target.value)}
                      className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                    >
                      <option value="">{tr("allSteps", "Toutes les étapes")}</option>
                      {STEPS.map((s) => (
                        <option key={s} value={s}>
                          {translateLegalValue(s, t)}
                        </option>
                      ))}
                    </select>
                    <select
                      value={dossierStatutFilter}
                      onChange={(e) => setDossierStatutFilter(e.target.value)}
                      className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
                    >
                      <option value="">{tr("allStatuses", "Tous les statuts")}</option>
                      {["Actif", "Suspendu", "Décédé", "Héritier"].map((s) => (
                        <option key={s} value={s}>
                          {translateLegalValue(s, t)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex gap-2 ml-auto">
                    <button
                      onClick={() => handlePrintDossiers(sortedD)}
                      disabled={sortedD.length === 0}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:border-indigo-500 hover:text-indigo-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Printer size={13} /> {tr("printTable", "Imprimer tableau")}
                    </button>
                    <button
                      onClick={loadDossiers}
                      title={tr("refresh", "Actualiser")}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:border-indigo-500 hover:text-indigo-600 transition-all"
                    >
                      <RefreshCw
                        size={13}
                        className={dossiersLoading ? "animate-spin" : ""}
                      />
                    </button>
                  </div>
                </div>

                {/* Dossiers states */}
                {dossiersLoading && (
                  <div className="py-20 flex flex-col items-center gap-4 text-[#98A2B3]">
                    <div className="spinner-premium" />
                    <p className="text-sm font-semibold">
                      {tr("loadingDossiers", "Chargement des dossiers…")}
                    </p>
                  </div>
                )}
                {!dossiersLoading && sortedD.length === 0 && (
                  <div className="py-20 flex flex-col items-center gap-3 text-[#98A2B3]">
                    <FolderOpen size={40} strokeWidth={1.2} />
                    <p className="text-sm font-semibold">
                      {tr("noLitigationDossiers", "Aucun dossier contentieux")}
                    </p>
                    <p className="text-xs">
                      {tr("transmitSubscribersFromClaims", "Transmettez des abonnés au service juridique depuis l'onglet « Créances Abonnés ».")}
                    </p>
                  </div>
                )}
                {!dossiersLoading && sortedD.length > 0 && (
                  <div className="table-scroll">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="bg-[#F9FAFB] border-b border-[#E4E7EC]">
                          <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3] w-10">
                            #
                          </th>
                          <ThD label={tr("subscriberCode", "Code Abonné")} field="numab" />
                          <ThD label={tr("nameOrCompany", "Nom / Raison Sociale")} field="name" />
                          <ThD label={tr("address", "Adresse")} field="adresse" />
                          <ThD label={tr("tour", "Tournée")} field="tournee" />
                          <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3]">
                            {tr("subscriberStatus", "Statut Abonné")}
                          </th>
                          <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3]">
                            {tr("collectionStep", "Étape Recouvrement")}
                          </th>
                          <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3]">
                            {tr("procedures", "Démarches")}
                          </th>
                          <ThD
                            label={tr("transmissionDate", "Date Transmission")}
                            field="date_transmission"
                          />
                          <ThD label={tr("lastUpdate", "Dernière MàJ")} field="updated_at" />
                          <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3]">
                            {tr("dossier", "Dossier")}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sortedD.map((d, i) => (
                          <tr
                            key={d.numab}
                            className="border-b border-[#F2F4F7] hover:bg-indigo-50/30 transition-colors cursor-pointer"
                            onClick={() => {
                              setSelectedDossierAbonne(d as any);
                              setIsPanelOpen(true);
                            }}
                          >
                            <td className="py-3 px-3 text-center text-[#98A2B3] font-bold">
                              {i + 1}
                            </td>
                            <td className="py-3 px-3">
                              <span className="font-mono text-xs font-black text-[#101828] bg-[#F9FAFB] px-2 py-0.5 rounded-lg border border-[#E4E7EC]">
                                {d.numab}
                              </span>
                            </td>
                            <td className="py-3 px-3 max-w-[180px]">
                              <span className="font-bold text-[#344054] truncate block">
                                {d.name || "—"}
                              </span>
                            </td>
                            <td className="py-3 px-3 max-w-[160px]">
                              <span className="text-[#667085] truncate block">
                                {d.adresse || "—"}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="inline-flex items-center justify-center w-9 h-6 rounded-lg text-[11px] font-black text-brand-600 bg-brand-50 border border-brand-100">
                                {d.tournee || "—"}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black border ${STATUT_COLORS[d.statut_abonne] || "bg-gray-50 text-gray-600 border-gray-200"}`}
                              >
                                {translateLegalValue(d.statut_abonne || "Actif", t)}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-center">
                              {/* Progress indicator */}
                              <div className="flex flex-col items-center gap-1">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black border ${ETAPE_COLORS[d.etape_recouvrement] || "bg-gray-50 text-gray-600 border-gray-200"}`}
                                >
                                  {translateLegalValue(d.etape_recouvrement || "Amiable", t)}
                                </span>
                                <div className="flex items-center gap-0.5 mt-0.5">
                                  {STEPS.map((step, idx) => {
                                    const curIdx = STEPS.indexOf(
                                      d.etape_recouvrement,
                                    );
                                    return (
                                      <div
                                        key={step}
                                        className={`h-1 w-5 rounded-full transition-colors ${idx <= curIdx ? "bg-indigo-500" : "bg-gray-200"}`}
                                        title={translateLegalValue(step, t)}
                                      />
                                    );
                                  })}
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center">
                              <div className="flex flex-col gap-1 items-start">
                                {(() => {
                                  const demarches = getDossierDemarches(d);
                                  if (demarches.length === 0) {
                                    return (
                                      <span className="text-[10px] text-[#98A2B3]">
                                        —
                                      </span>
                                    );
                                  }

                                  return demarches.map((item) => (
                                    <span
                                      key={item.label}
                                      className={`inline-flex items-center gap-1 text-[10px] font-bold ${item.className}`}
                                    >
                                      <CheckCircle2 size={10} /> {translateLegalValue(item.label, t)}
                                    </span>
                                  ));
                                })()}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-center text-[#667085] font-medium whitespace-nowrap">
                              {d.date_transmission
                                ? new Date(
                                    d.date_transmission,
                                  ).toLocaleDateString("fr-DZ")
                                : "—"}
                            </td>
                            <td className="py-3 px-3 text-center text-[#667085] font-medium whitespace-nowrap">
                              {d.updated_at
                                ? new Date(d.updated_at).toLocaleDateString(
                                    "fr-DZ",
                                  )
                                : "—"}
                            </td>
                            <td className="py-3 px-3 text-center">
                              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100 hover:bg-indigo-100 transition-colors">
                                <FolderOpen size={11} /> {tr("open", "Ouvrir")}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {/* Summary footer */}
                    <div className="px-4 sm:px-6 py-4 border-t border-[#F2F4F7] flex items-center justify-between">
                      <p className="text-xs text-[#667085] font-semibold">
                        {sortedD.length} {tr("dossiersCount", "dossier(s)")}
                      </p>
                      <div className="flex gap-4 text-xs text-[#667085]">
                        {STEPS.map((step) => {
                          const count = sortedD.filter((d) => {
                            const et = (d.etape_recouvrement || "").toString().trim();
                            if (step === "Transmis Huissier") return Boolean(d.transmis_huissier) || et === "Transmis Huissier";
                            if (step === "Enregistrement du dossier au tribunal") return Boolean(d.transmis_cours) || et === "Enregistrement du dossier au tribunal" || et.toLowerCase() === "tribunal";
                            if (step === "Procédures d'exécution de l'arrêt") return Boolean(d.execution_jugement) || et === "Procédures d'exécution de l'arrêt" || et.toLowerCase().includes("exécution");
                            if (step === "Dernière mise en demeure avant les poursuites judiciaires") return Boolean(d.has_mise_en_demeure) || et === "Dernière mise en demeure avant les poursuites judiciaires" || et.toLowerCase().includes("mise en demeure");
                            if (step === "Amiable") return Boolean(d.has_echeancier) || et === "Amiable";
                            return et === step;
                          }).length;
                          const badgeLabel = step === "Transmis Huissier" ? "Transmis au huissier" : step;
                          return (
                            <span
                              key={step}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-bold border ${ETAPE_COLORS[step]}`}
                            >
                              {translateLegalValue(badgeLabel, t)}: {count}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </>
            );
          })()}
        {/* ══════════════════════════════════════════════════════════
            ONGLETS : TRANSMIS (existing content)
        ══════════════════════════════════════════════════════════ */}
        {activeTab === "transmis" && (
          <div className="space-y-6">
            {/* Toolbar */}
            <div className="px-4 sm:px-6 pt-5 pb-4 flex flex-col sm:flex-row items-start sm:items-center gap-3 border-b border-[#F2F4F7]">
              {/* Search */}
              <div className="relative flex-1 w-full sm:max-w-xs">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#98A2B3]"
                />
                <input
                  type="text"
                  placeholder={tr("searchCodeNameAddress", "Rechercher (code, nom, adresse…)")}
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  className="w-full pl-9 pr-4 py-2 text-xs font-semibold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-brand-500 transition-all"
                />
              </div>

              {/* Column filters */}
              <div className="flex flex-wrap gap-2">
                {/* Type filter */}
                <select
                  value=""
                  onChange={(e) => {
                    if (
                      e.target.value &&
                      !filterTypes.includes(e.target.value)
                    ) {
                      setFilterTypes((p) => [...p, e.target.value]);
                      setPage(1);
                    }
                    e.target.value = "";
                  }}
                  className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
                >
                  <option value="">{tr("subscriberTypeFilter", "Type abonné…")}</option>
                  {filterOptions.types.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {/* État filter */}
                <select
                  value=""
                  onChange={(e) => {
                    if (
                      e.target.value &&
                      !filterEtats.includes(e.target.value)
                    ) {
                      setFilterEtats((p) => [...p, e.target.value]);
                      setPage(1);
                    }
                    e.target.value = "";
                  }}
                  className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
                >
                  <option value="">{tr("accountStatusFilter", "État compte…")}</option>
                  {filterOptions.etats.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
                {/* Tournée filter */}
                <select
                  value=""
                  onChange={(e) => {
                    if (
                      e.target.value &&
                      !filterTournees.includes(e.target.value)
                    ) {
                      setFilterTournees((p) => [...p, e.target.value]);
                      setPage(1);
                    }
                    e.target.value = "";
                  }}
                  className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] focus:outline-none focus:ring-2 focus:ring-brand-500 cursor-pointer"
                >
                  <option value="">{tr("tourFilter", "Tournée…")}</option>
                  {filterOptions.tournees.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {/* Actions */}
              <div className="flex gap-2 ml-auto">
                <button
                  onClick={loadData}
                  title={tr("refresh", "Actualiser")}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:border-brand-500 hover:text-brand-600 transition-all"
                >
                  <RefreshCw
                    size={13}
                    className={loading ? "animate-spin" : ""}
                  />
                </button>
                <button
                  onClick={exportCSV}
                  disabled={sorted.length === 0}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:border-brand-500 hover:text-brand-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileSpreadsheet size={13} /> {tr("exportCsv", "Exporter CSV")}
                </button>
                <button
                  onClick={handlePrint}
                  disabled={sorted.length === 0}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl border border-[#E4E7EC] bg-[#F9FAFB] text-[#344054] hover:border-brand-500 hover:text-brand-600 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <Printer size={13} /> {tr("printTable", "Imprimer tableau")}
                </button>
              </div>
            </div>

            {/* Active filters chips */}
            {(filterTypes.length > 0 ||
              filterEtats.length > 0 ||
              filterTournees.length > 0) && (
              <div className="px-4 sm:px-6 py-2 flex flex-wrap gap-2 border-b border-[#F2F4F7]">
                {filterTypes.map((v) => (
                  <span
                    key={v}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-50 text-brand-700 border border-brand-100"
                  >
                    {v}{" "}
                    <button
                      onClick={() =>
                        setFilterTypes((p) => p.filter((x) => x !== v))
                      }
                      className="ml-0.5 hover:text-rose-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {filterEtats.map((v) => (
                  <span
                    key={v}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-100"
                  >
                    {v}{" "}
                    <button
                      onClick={() =>
                        setFilterEtats((p) => p.filter((x) => x !== v))
                      }
                      className="ml-0.5 hover:text-rose-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {filterTournees.map((v) => (
                  <span
                    key={v}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-50 text-cyan-700 border border-cyan-100"
                  >
                    T{v}{" "}
                    <button
                      onClick={() =>
                        setFilterTournees((p) => p.filter((x) => x !== v))
                      }
                      className="ml-0.5 hover:text-rose-500"
                    >
                      ×
                    </button>
                  </span>
                ))}
                <button
                  onClick={() => {
                    setFilterTypes([]);
                    setFilterEtats([]);
                    setFilterTournees([]);
                    setPage(1);
                  }}
                  className="text-[10px] font-bold text-[#667085] hover:text-rose-600 transition-colors"
                >
                  {tr("clearAll", "Effacer tout")}
                </button>
              </div>
            )}

            {/* ── Loading / Error / Empty states ── */}
            {loading && (
              <div className="py-20 flex flex-col items-center gap-4 text-[#98A2B3]">
                <div className="spinner-premium" />
                <p className="text-sm font-semibold">{tr("loadingData", "Chargement des données…")}</p>
              </div>
            )}

            {!loading && error && (
              <div className="py-16 flex flex-col items-center gap-3 text-rose-500">
                <p className="text-sm font-bold">{tr("errorPrefix", "Erreur")} : {error}</p>
                <button
                  onClick={loadData}
                  className="text-xs font-bold underline hover:text-rose-700"
                >
                  {tr("retry", "Réessayer")}
                </button>
              </div>
            )}

            {!loading && !error && rows.length === 0 && (
              <div className="py-20 flex flex-col items-center gap-3 text-[#98A2B3]">
                <Users size={40} strokeWidth={1.2} />
                <p className="text-sm font-semibold">
                  {tr("noSubscribersWithUnpaidInvoices", "Aucun abonné avec factures impayées")}
                </p>
                <p className="text-xs">
                  {tr("checkSelectedCenterOrData", "Vérifiez le centre sélectionné ou l'état des données.")}
                </p>
              </div>
            )}

            {!loading && !error && rows.length > 0 && (
              <>
                {/* Table */}
                <div className="table-scroll">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-[#F9FAFB] border-b border-[#E4E7EC]">
                        <th className="py-4 px-3 text-center w-10">
                          <input
                            type="checkbox"
                            className="h-4 w-4 rounded border-[#D0D5DD] text-brand-600 focus:ring-brand-500 cursor-pointer"
                            checked={allVisibleSelected}
                            onChange={() => {
                              if (allVisibleSelected) {
                                setSelectedNumabs((prev) =>
                                  prev.filter(
                                    (id) => !visibleNumabs.includes(id),
                                  ),
                                );
                              } else {
                                setSelectedNumabs((prev) =>
                                  Array.from(
                                    new Set([...prev, ...visibleNumabs]),
                                  ),
                                );
                              }
                            }}
                          />
                        </th>
                        <th className="py-4 px-3 text-center text-[11px] font-black uppercase tracking-wider text-[#98A2B3] w-10">
                          #
                        </th>
                        <Th label={tr("subscriberCode", "Code Abonné")} field="numab" />
                        <Th label={tr("companyName", "Raison Sociale")} field="name" />
                        <Th label={tr("address", "Adresse")} field="adresse" />
                        <Th
                          label={tr("block", "Bloc")}
                          field="bloc"
                          className="hidden lg:table-cell"
                        />
                        <Th
                          label={tr("homeNumber", "N°Dom")}
                          field="ndom"
                          className="hidden lg:table-cell"
                        />
                        <Th
                          label={tr("subscriberType", "Type Abonné")}
                          field="type_abon"
                          className="hidden md:table-cell"
                        />
                        <Th label={tr("accountStatusShort", "État Cpt")} field="etat_cpt" />
                        <Th
                          label={tr("meterSerialNumber", "N° Série Cpt")}
                          field="numser"
                          className="hidden xl:table-cell"
                        />
                        <Th label={tr("tour", "Tournée")} field="tournee" align="center" />
                        <Th
                          label={tr("lastPayment", "Dernier Paiement")}
                          field="raw_last_payment"
                          className="hidden md:table-cell"
                        />
                        <Th
                          label={tr("totalAmountDa", "Montant total (DA)")}
                          field="montant_creance"
                          align="right"
                        />
                        <Th
                          label={tr("unpaidInvoicesShort", "Fact. Impayées")}
                          field="nombre_creance"
                          align="right"
                        />
                        {activeTab === "transmis" && (
                          <Th
                            label={tr("transmissionDate", "Date Transmission")}
                            field="date_transmission"
                            align="center"
                          />
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {paged.map((r, i) => {
                        const globalIdx = (safePage - 1) * PAGE_SIZE + i + 1;
                        const isHigh = r.nombre_creance >= 5;
                        return (
                          <tr
                            key={r.numab}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).tagName === "INPUT")
                                return;
                              if (activeTab === "transmis") {
                                setSelectedDossierAbonne(r);
                                setIsPanelOpen(true);
                              }
                            }}
                            className={`border-b border-[#F2F4F7] hover:bg-[#F9FAFB] transition-colors group ${activeTab === "transmis" ? "cursor-pointer" : ""}`}
                          >
                            <td className="py-3 px-3 text-center w-10">
                              <input
                                type="checkbox"
                                className="h-4 w-4 rounded border-[#D0D5DD] text-brand-600 focus:ring-brand-500 cursor-pointer"
                                checked={selectedNumabs.includes(r.numab)}
                                onChange={() => {
                                  setSelectedNumabs((prev) =>
                                    prev.includes(r.numab)
                                      ? prev.filter((id) => id !== r.numab)
                                      : [...prev, r.numab],
                                  );
                                }}
                              />
                            </td>
                            <td className="py-3 px-3 text-center text-[#98A2B3] font-bold">
                              {globalIdx}
                            </td>

                            {/* Code abonné */}
                            <td className="py-3 px-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="font-black text-[#101828] tracking-wide">
                                  {r.numab}
                                </span>
                                {activeTab === "transmis" &&
                                  dossiers.some(
                                    (d) =>
                                      d.numab.trim().toUpperCase() ===
                                        r.numab.trim().toUpperCase() &&
                                      d.has_dossier,
                                  ) && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-indigo-50 text-indigo-700 border border-indigo-100"
                                      title={tr("ongoingLitigationDossier", "Dossier Contentieux en cours")}
                                    >
                                      <FolderOpen size={9} strokeWidth={3} /> {tr("dossier", "Dossier")}
                                    </span>
                                  )}
                              </div>
                            </td>

                            {/* Raison sociale */}
                            <td className="py-3 px-3 max-w-[180px]">
                              <span className="font-bold text-[#344054] truncate block">
                                {r.name || "—"}
                              </span>
                            </td>

                            {/* Adresse */}
                            <td className="py-3 px-3 max-w-[160px]">
                              <span className="text-[#667085] truncate block">
                                {r.adresse || "—"}
                              </span>
                            </td>

                            {/* Bloc */}
                            <td className="py-3 px-3 hidden lg:table-cell text-[#667085]">
                              {r.bloc || "—"}
                            </td>

                            {/* Ndom */}
                            <td className="py-3 px-3 hidden lg:table-cell text-[#667085]">
                              {r.ndom || "—"}
                            </td>

                            {/* Type abonné */}
                            <td className="py-3 px-3 hidden md:table-cell">
                              <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F9FAFB] border border-[#E4E7EC] text-[#344054]">
                                {r.type_abon || "—"}
                              </span>
                            </td>

                            {/* État compte */}
                            <td className="py-3 px-3">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                  r.etat_cpt_code === "10"
                                    ? "bg-emerald-50 text-emerald-700 border-emerald-100"
                                    : r.etat_cpt_code === "20"
                                      ? "bg-amber-50 text-amber-700 border-amber-100"
                                      : r.etat_cpt_code === "30"
                                        ? "bg-rose-50 text-rose-700 border-rose-100"
                                        : "bg-[#F9FAFB] text-[#667085] border-[#E4E7EC]"
                                }`}
                              >
                                {r.etat_cpt || "—"}
                              </span>
                            </td>

                            {/* N° série cpt */}
                            <td className="py-3 px-3 hidden xl:table-cell font-mono text-[#667085] text-[11px]">
                              {r.numser || "—"}
                            </td>

                            {/* Tournée */}
                            <td className="py-3 px-3 text-center">
                              <span className="inline-flex items-center justify-center w-9 h-6 rounded-lg text-[11px] font-black text-brand-600 bg-brand-50 border border-brand-100">
                                {r.tournee || "—"}
                              </span>
                            </td>

                            {/* Date dernier paiement */}
                            <td className="py-3 px-3 hidden md:table-cell text-[#667085] font-medium">
                              {r.derniere_date_paiement === "Aucun" ? (
                                <span className="text-rose-500 font-bold">
                                  {tr("none", "Aucun")}
                                </span>
                              ) : (
                                r.derniere_date_paiement || "—"
                              )}
                            </td>

                            {/* Montant total */}
                            <td className="py-3 px-3 text-right font-black text-rose-600 tabular-nums">
                              {fmt(r.montant_creance)}
                            </td>

                            {/* Nb factures impayées */}
                            <td className="py-3 px-3 text-right">
                              <span
                                className={`inline-flex items-center justify-center min-w-[2rem] h-6 rounded-lg text-[11px] font-black px-2 ${
                                  isHigh
                                    ? "bg-rose-100 text-rose-700 border border-rose-200"
                                    : "bg-amber-50 text-amber-700 border border-amber-100"
                                }`}
                              >
                                {r.nombre_creance}
                              </span>
                            </td>

                            {/* Date transmission */}
                            {activeTab === "transmis" && (
                              <td className="py-3 px-3 text-center text-[#667085] font-medium whitespace-nowrap">
                                {r.date_transmission
                                  ? new Date(
                                      r.date_transmission,
                                    ).toLocaleDateString("fr-DZ")
                                  : "—"}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* ── Pagination ── */}
                <div className="pagination-footer px-4 py-4 sm:px-6 border-t border-[#F2F4F7]">
                  <p className="text-xs text-[#667085] font-semibold">
                    {sorted.length} {tr("subscribersCount", "abonné(s)")} — {tr("page", "page")} {safePage}/{totalPages}
                  </p>
                  <div className="pagination-controls">
                    <button
                      onClick={() => setPage(1)}
                      disabled={safePage === 1}
                      className="px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#E4E7EC] text-[#344054] hover:border-brand-500 hover:text-brand-600 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      «
                    </button>
                    <button
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={safePage === 1}
                      className="px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#E4E7EC] text-[#344054] hover:border-brand-500 hover:text-brand-600 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      ‹
                    </button>
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                      let p: number;
                      if (totalPages <= 5) p = i + 1;
                      else if (safePage <= 3) p = i + 1;
                      else if (safePage >= totalPages - 2)
                        p = totalPages - 4 + i;
                      else p = safePage - 2 + i;
                      return (
                        <button
                          key={p}
                          onClick={() => setPage(p)}
                          className={`px-2.5 py-1.5 text-xs font-bold rounded-lg border transition-all ${
                            p === safePage
                              ? "border-brand-500 text-brand-600 bg-brand-50"
                              : "border-[#E4E7EC] text-[#344054] hover:border-brand-500 hover:text-brand-600"
                          }`}
                        >
                          {p}
                        </button>
                      );
                    })}
                    <button
                      onClick={() =>
                        setPage((p) => Math.min(totalPages, p + 1))
                      }
                      disabled={safePage === totalPages}
                      className="px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#E4E7EC] text-[#344054] hover:border-brand-500 hover:text-brand-600 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      ›
                    </button>
                    <button
                      onClick={() => setPage(totalPages)}
                      disabled={safePage === totalPages}
                      className="px-2.5 py-1.5 text-xs font-bold rounded-lg border border-[#E4E7EC] text-[#344054] hover:border-brand-500 hover:text-brand-600 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
                    >
                      »
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}{" "}
        {/* end activeTab === transmis */}
        {/* ══════════════════════════════════════════════════════════
            ONGLET : BILAN & IMPRESSION
        ══════════════════════════════════════════════════════════ */}
        {activeTab === "bilan" && (
          <BilanImpressionView
            rows={rows}
            dossiers={dossiers}
            sectors={sectors}
            selectedSecteur={selectedSecteur}
          />
        )}
      </div>
    </div>
  );
}

// ─── BilanImpressionView Component ──────────────────────────────────────────

interface BilanImpressionViewProps {
  rows: AbonneContentieux[];
  dossiers: any[];
  sectors: any[];
  selectedSecteur: string;
}

export function BilanImpressionView({
  rows,
  dossiers,
  sectors,
  selectedSecteur,
}: BilanImpressionViewProps) {
  const { t } = useTranslation();
  const tr = (key: string, defaultValue: string) =>
    t(`legalService.${key}`, { defaultValue });

  const [periodType, setPeriodType] = useState<
    "hebdo" | "mensuel" | "annuel" | "perso"
  >("mensuel");

  // Initialize to last 30 days
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split("T")[0];
  });
  const [endDate, setEndDate] = useState(
    () => new Date().toISOString().split("T")[0],
  );

  const handlePeriodChange = (
    type: "hebdo" | "mensuel" | "annuel" | "perso",
  ) => {
    setPeriodType(type);
    const today = new Date();
    let start = new Date();

    if (type === "hebdo") {
      start.setDate(today.getDate() - 7);
    } else if (type === "mensuel") {
      start.setDate(today.getDate() - 30);
    } else if (type === "annuel") {
      start = new Date(today.getFullYear(), 0, 1);
    } else {
      return;
    }

    const formatDate = (d: Date) => d.toISOString().split("T")[0];
    setStartDate(formatDate(start));
    setEndDate(formatDate(today));
  };

  const secteurLabel = selectedSecteur
    ? (sectors.find((s: any) => s.code === selectedSecteur)?.libelle ??
      selectedSecteur)
    : null;

  // ─── Type grouping by code range ─────────────────────────────────
  const getGroupedType = (code: string, label: string): string => {
    const n = parseInt(code, 10);
    if (!isNaN(n)) {
      // Types 10-19 mapped to MENAGE INDIVIDUEL, except 15 -> VENTE EN GROS
      if (n >= 10 && n <= 19) {
        if (n === 15) return "VENTE EN GROS";
        return "MENAGE INDIVIDUEL";
      }
      if (n >= 20 && n <= 29) return "Administration";
      if (n >= 30 && n <= 39) return "Commerce";
      if (n >= 40 && n <= 49) return "Activité industrielle";
    }
    return label || "Non spécifié";
  };

  // Match dossiers with subscribers to get grouped type_abon and montant_creance
  const enrichedDossiers = useMemo(() => {
    return dossiers.map((d) => {
      const abonne = rows.find(
        (r) => r.numab.trim().toUpperCase() === d.numab.trim().toUpperCase(),
      );
      const typeCode = abonne ? (abonne.type_abon_code ?? "") : (d.type_abon_code ?? "");
      const typeLabel = abonne ? abonne.type_abon : (d.type_abon ?? "");
      const grouped = getGroupedType(typeCode, typeLabel);
      return {
        ...d,
        type_abon: grouped,
        montant_creance: abonne ? abonne.montant_creance : 0,
        nombre_creance: abonne ? abonne.nombre_creance : 0,
      };
    });
  }, [dossiers, rows]);

  const allSectorDossiers = useMemo(() => {
    return enrichedDossiers.filter((d) => {
      if (selectedSecteur && selectedSecteur.trim() && selectedSecteur.toLowerCase() !== "all" && selectedSecteur.toLowerCase() !== "tout") {
        const selSec = selectedSecteur.trim().replace(/^0+/, "").padStart(2, "0");
        const dosSec = (d.secteur ?? "").trim().replace(/^0+/, "").padStart(2, "0");
        if (selSec !== dosSec) return false;
      }
      return true;
    });
  }, [enrichedDossiers, selectedSecteur]);

  const filteredDossiers = useMemo(() => {
    return allSectorDossiers.filter((d) => {
      if (!d.date_transmission) return false;
      const dDate = new Date(d.date_transmission);
      const start = startDate ? new Date(startDate) : null;
      const end = endDate ? new Date(endDate) : null;

      if (start) {
        start.setHours(0, 0, 0, 0);
        if (dDate < start) return false;
      }
      if (end) {
        end.setHours(23, 59, 59, 999);
        if (dDate > end) return false;
      }
      return true;
    });
  }, [allSectorDossiers, startDate, endDate]);

  // Unique grouped types — derived from allSectorDossiers only (already grouped)
  const uniqueTypes = useMemo(() => {
    const typesSet = new Set<string>();
    allSectorDossiers.forEach((d) => {
      if (d.type_abon) typesSet.add(d.type_abon);
    });
    // Fixed categories always shown (even with 0 dossiers)
    const FIXED = [
      "MENAGE INDIVIDUEL",
      "Administration",
      "Commerce",
      "Activité industrielle",
      "VENTE EN GROS",
    ];
    FIXED.forEach((t) => typesSet.add(t));
    // Preferred display order: fixed first, then any extra types sorted alphabetically
    const ordered = FIXED.filter((t) => typesSet.has(t));
    const rest = Array.from(typesSet)
      .filter((t) => !FIXED.includes(t))
      .sort();
    return [...ordered, ...rest];
  }, [allSectorDossiers]);

  // First table data
  const table1Data = useMemo(() => {
    let totalCount = 0;
    let totalPrisEnCharge = 0;
    let totalAmiable = 0;
    let grandTotalAmount = 0;
    let totalSuspended = 0;
    let totalEcheanciers = 0;
    let totalSuccessionNotaire = 0;
    let totalTribunal = 0;
    let totalExecutionJugement = 0;

    const items = uniqueTypes.map((type) => {
      const matchingFiltered = filteredDossiers.filter((d) => d.type_abon === type);
      const count = matchingFiltered.length;

      const matchingAll = allSectorDossiers.filter((d) => d.type_abon === type && d.has_dossier);
      const prisEnCharge = matchingAll.length;

      const totalAmount = matchingAll.reduce(
        (sum, d) => sum + (d.montant_creance || 0),
        0,
      );
      const amiable = matchingAll.filter((d) => {
        const etape = (d.etape_recouvrement || "").trim().toLowerCase();
        return etape === "amiable";
      }).length;
      const suspended = matchingAll.filter((d) => {
        const s = d.statut_abonne || "Actif";
        return s.trim().toLowerCase() === "suspendu";
      }).length;
      const echeanciers = matchingAll.filter((d) =>
        Boolean(d.has_echeancier),
      ).length;
      const successionNotaire = matchingAll.filter((d) => Boolean(d.transmis_huissier)).length;
      const tribunal = matchingAll.filter((d) => {
        const etape = (d.etape_recouvrement || "").trim().toLowerCase();
        return Boolean(d.transmis_cours) || etape === "tribunal" || etape === "enregistrement du dossier au tribunal";
      }).length;
      const executionJugement = matchingAll.filter((d) => {
        const etape = (d.etape_recouvrement || "").toString().trim().toLowerCase();
        return Boolean(d.execution_jugement) || etape === "procédures d'exécution de l'arrêt" || etape.includes("exécution");
      }).length;

      totalCount += count;
      totalPrisEnCharge += prisEnCharge;
      totalAmiable += amiable;
      grandTotalAmount += totalAmount;
      totalSuspended += suspended;
      totalEcheanciers += echeanciers;
      totalSuccessionNotaire += successionNotaire;
      totalTribunal += tribunal;
      totalExecutionJugement += executionJugement;

      return {
        type,
        count,
        prisEnCharge,
        amiable,
        totalAmount,
        suspended,
        echeanciers,
        successionNotaire,
        tribunal,
        executionJugement,
      };
    });

    return {
      items,
      totalCount,
      totalPrisEnCharge,
      totalAmiable,
      grandTotalAmount,
      totalSuspended,
      totalEcheanciers,
      totalSuccessionNotaire,
      totalTribunal,
      totalExecutionJugement,
    };
  }, [uniqueTypes, filteredDossiers, allSectorDossiers]);

  const fmt = (n: number) =>
    new Intl.NumberFormat("fr-DZ", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
      .format(n)
      .replace(/[\u202F\u00A0]/g, " ") + "\u00A0DA";

  const formatDateString = (str: string) => {
    try {
      const d = new Date(str);
      return d.toLocaleDateString("fr-DZ");
    } catch {
      return str;
    }
  };

  // ─── Print handler ─────────────────────────────────────────────────
  const handlePrint = () => {
    // Utiliser escapeHtml centralisé (&, <, >, ", ', /) — pas de fonction locale incomplète
    const esc = escapeHtml;

    // Build table 1 rows HTML
    const t1Rows = table1Data.items
      .map(
        (item) => `
      <tr>
        <td>${esc(translateLegalValue(item.type, t))}</td>
        <td style="text-align:center">${item.count}</td>
        <td style="text-align:center">${item.prisEnCharge}</td>
        <td style="text-align:center">${item.amiable}</td>
        <td style="text-align:center">${item.suspended}</td>
        <td style="text-align:center">${item.echeanciers}</td>
        <td style="text-align:center">${item.successionNotaire}</td>
        <td style="text-align:center">${item.tribunal}</td>
        <td style="text-align:center">${item.executionJugement}</td>
        <td style="text-align:right">${fmt(item.totalAmount)}</td>
      </tr>
    `,
      )
      .join("");

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>${tr("litigationServiceReport", "Bilan Service Contentieux")}</title>
  <style>
    @page { size: A4 portrait; margin: 15mm 12mm; }
    * { box-sizing: border-box; }
    body {
      font-family: 'Manrope', 'Segoe UI', sans-serif;
      font-size: 10px;
      color: #101828;
      margin: 0;
      padding: 0;
      background: white;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      border-bottom: 2px solid #101828;
      padding-bottom: 14px;
      margin-bottom: 24px;
    }
    .header-brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      min-width: 0;
      width: 100%;
    }
    .header-logo {
      width: 82px;
      height: auto;
      object-fit: contain;
      flex-shrink: 0;
    }
    .header-title {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      flex: 1;
      min-width: 0;
      margin-left: auto;
      margin-right: auto;
    }
    .header-title .title-line {
      font-size: 16px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: .04em;
      margin: 0;
      line-height: 1.2;
    }
    .header h1 {
      font-size: 17px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: .04em;
      margin: 0 0 4px;
    }
    .header .sub { font-size: 9px; color: #667085; font-weight: 700; text-transform: uppercase; }
    .header-right { text-align: right; font-size: 9px; color: #344054; }
    .header-right span { font-weight: 900; color: #101828; }
    .section { margin-bottom: 28px; }
    .section h2 {
      font-size: 11px;
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: .06em;
      color: #101828;
      border-left: 4px solid #E11D48;
      padding-left: 8px;
      margin: 0 0 10px;
    }
    .section h2.indigo { border-left-color: #4F46E5; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 9px;
    }
    thead tr { background: #F9FAFB; }
    th {
      padding: 7px 10px;
      font-weight: 900;
      text-transform: uppercase;
      font-size: 8px;
      letter-spacing: .05em;
      color: #667085;
      border-bottom: 2px solid #E4E7EC;
      text-align: left;
    }
    td {
      padding: 6px 10px;
      border-bottom: 1px solid #F2F4F7;
    }
    tr:nth-child(even) td { background: #FAFAFA; }
    .total-row td {
      font-weight: 900;
      background: #F3F4F6 !important;
      border-top: 2px solid #D1D5DB;
      text-transform: uppercase;
    }
    .sig-row {
      display: flex;
      justify-content: space-between;
      margin-top: 48px;
      font-size: 9px;
      color: #667085;
      font-weight: 700;
    }
    .sig-box {
      width: 180px;
      height: 60px;
      border: 1px dashed #D1D5DB;
      border-radius: 6px;
      margin-top: 6px;
    }
  </style>
</head>
<body>
  <div class="header">
    <div class="header-brand">
      <img class="header-logo" src="${window.location.origin}/ade.png" alt="ADE" />
      <div class="header-title">
        <div class="title-line">${tr("litigationService", "SERVICE CONTENTIEUX")}</div>
        <div class="title-line">${tr("activityReport", "BILAN D'ACTIVITÉ")}</div>
        <div class="sub">${secteurLabel ? `${tr("center", "Centre")} : ${esc(secteurLabel)}` : tr("wholeUnit", "Toute l'unité")}</div>
      </div>
    </div>
    <div class="header-right">
      <div>${tr("period", "Période")} : <span>${formatDateString(startDate)}</span> ${tr("to", "au")} <span>${formatDateString(endDate)}</span></div>
      <div>${tr("editionDate", "Date d'édition")} : ${new Date().toLocaleDateString("fr-DZ")}</div>
    </div>
  </div>

  <div class="section">
    <h2>${tr("reportSection1", "1. Nouveaux dossiers reçus et montants globaux par type d'abonné")}</h2>
    <table>
      <thead>
        <tr>
          <th>${tr("subscriberType", "Type d'abonné")}</th>
          <th style="text-align:center">${tr("receivedDossiersCount", "Nbr dossiers reçus")}</th>
          <th style="text-align:center">${tr("dossierTakenInCharge", "Dossier pris en charge")}</th>
          <th style="text-align:center">${tr("amicablyProcessedDossiers", "Dossiers traités à l'amiable")}</th>
          <th style="text-align:center">${tr("suspended", "Suspendu")}</th>
          <th style="text-align:center">${tr("installmentSchedule", "Échéancier")}</th>
          <th style="text-align:center">${tr("transmittedToBailiff", "Transmis Huissier")}</th>
          <th style="text-align:center">${tr("courtRegistrationStep", "Enregistrement du dossier au tribunal")}</th>
          <th style="text-align:center">${tr("executionProceedings", "Procédures d'exécution de l'arrêt")}</th>
          <th style="text-align:right">${tr("globalAmount", "Montant global")}</th>
        </tr>
      </thead>
      <tbody>
        ${t1Rows}
        <tr class="total-row">
          <td>${tr("grandTotal", "Total général")}</td>
          <td style="text-align:center">${table1Data.totalCount}</td>
          <td style="text-align:center">${table1Data.totalPrisEnCharge}</td>
          <td style="text-align:center">${table1Data.totalAmiable}</td>
          <td style="text-align:center">${table1Data.totalSuspended}</td>
          <td style="text-align:center">${table1Data.totalEcheanciers}</td>
          <td style="text-align:center">${table1Data.totalSuccessionNotaire}</td>
          <td style="text-align:center">${table1Data.totalTribunal}</td>
          <td style="text-align:center">${table1Data.totalExecutionJugement}</td>
          <td style="text-align:right">${fmt(table1Data.grandTotalAmount)}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div class="sig-row">
    <div>
      <div>${tr("litigationManagerApproval", "Visa du Responsable Contentieux")}</div>
      <div class="sig-box"></div>
    </div>
  </div>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (!win) {
      alert(tr("allowPopupsToPrint", "Veuillez autoriser les popups pour imprimer."));
      return;
    }
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  return (
    <div className="p-4 sm:p-6 space-y-6">
      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-[#F9FAFB] p-4 rounded-2xl border border-[#E4E7EC]">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex bg-white border border-[#D0D5DD] rounded-xl p-1 shadow-sm">
            {(["hebdo", "mensuel", "annuel", "perso"] as const).map((type) => (
              <button
                key={type}
                onClick={() => handlePeriodChange(type)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  periodType === type
                    ? "bg-brand-600 text-white shadow-sm"
                    : "text-[#344054] hover:bg-[#F9FAFB]"
                }`}
              >
                {type === "hebdo"
                  ? "Hebdomadaire"
                  : type === "mensuel"
                    ? "Mensuel"
                    : type === "annuel"
                      ? "Annuel"
                      : "Perso"}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-black uppercase text-[#667085] tracking-wider">
                Du
              </span>
              <input
                type="date"
                value={startDate}
                disabled={periodType !== "perso"}
                onChange={(e) => setStartDate(e.target.value)}
                className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-white text-[#344054] focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-[#F2F4F7] disabled:text-[#98A2B3] cursor-pointer"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-black uppercase text-[#667085] tracking-wider">
                Au
              </span>
              <input
                type="date"
                value={endDate}
                disabled={periodType !== "perso"}
                onChange={(e) => setEndDate(e.target.value)}
                className="text-xs font-bold px-3 py-2 rounded-xl border border-[#E4E7EC] bg-white text-[#344054] focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:bg-[#F2F4F7] disabled:text-[#98A2B3] cursor-pointer"
              />
            </div>
          </div>
        </div>

        <button
          onClick={handlePrint}
          className="flex items-center justify-center gap-2 bg-[#101828] text-white px-4 py-2.5 text-xs font-black rounded-xl hover:bg-[#1D2939] transition-all shadow-sm border border-[#101828]"
        >
          <Printer size={14} />
          {tr("printReport", "Imprimer le bilan")}
        </button>
      </div>

      {/* Main Report Container */}
      <div
        id="print-root-container"
        className="bg-white p-6 sm:p-8 rounded-2xl border border-[#E4E7EC] shadow-sm space-y-8"
      >
        {/* Header of the document */}
        <div className="border-b-2 border-gray-900 pb-5 flex justify-between items-start">
          <div>
            <h1 className="text-xl font-black tracking-tight text-gray-900 uppercase">
              {tr("activityReportLitigationService", "Bilan d'Activité - Service Contentieux")}
            </h1>
            <p className="text-xs text-gray-500 font-bold mt-1 uppercase tracking-wider">
              {secteurLabel
                ? `${tr("center", "Centre")} : ${secteurLabel}`
                : tr("wholeUnit", "Toute l'unité")}
            </p>
          </div>
          <div className="text-right text-xs text-gray-600 font-semibold space-y-1">
            <p>
              {tr("period", "Période")} :{" "}
              <span className="font-bold text-gray-900">
                {formatDateString(startDate)}
              </span>{" "}
              {tr("to", "au")}{" "}
              <span className="font-bold text-gray-900">
                {formatDateString(endDate)}
              </span>
            </p>
            <p>{tr("editionDate", "Date d'édition")} : {new Date().toLocaleDateString("fr-DZ")}</p>
          </div>
        </div>

        {/* Section 1: Nouveaux dossiers */}
        <div className="space-y-3">
          <h2 className="text-sm font-black uppercase text-gray-900 tracking-wide border-l-4 border-rose-500 pl-2">
            {tr("reportSection1", "1. Nouveaux dossiers reçus et montants globaux par type d'abonné")}
          </h2>
          <div className="table-scroll overflow-x-auto">
            <table className="w-full min-w-[40rem] text-xs text-left border border-gray-200">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-200">
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider">
                    {tr("subscriberType", "Type d'abonné")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("receivedDossiersCount", "Nbr dossiers reçus")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("dossierTakenInCharge", "Dossier pris en charge")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("amicablyProcessedDossiers", "Dossiers traités à l'amiable")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("suspended", "Suspendu")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("installmentSchedule", "Échéancier")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("transmittedToBailiff", "Transmis Huissier")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("courtRegistrationStep", "Enregistrement du dossier au tribunal")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-center">
                    {tr("executionProceedings", "Procédures d'exécution de l'arrêt")}
                  </th>
                  <th className="py-2.5 px-4 font-black text-gray-700 uppercase tracking-wider text-right">
                    {tr("globalAmount", "Montant global")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {table1Data.items.map((item) => (
                  <tr key={item.type} className="hover:bg-gray-50/50">
                    <td className="py-2.5 px-4 font-bold text-gray-900">
                      {translateLegalValue(item.type, t)}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-gray-700">
                      {item.count}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-gray-700">
                      {item.prisEnCharge}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-emerald-700">
                      {item.amiable}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-amber-700">
                      {item.suspended}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-blue-700">
                      {item.echeanciers}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-indigo-700">
                      {item.successionNotaire}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-violet-700">
                      {item.tribunal}
                    </td>
                    <td className="py-2.5 px-4 font-bold text-center text-rose-700">
                      {item.executionJugement}
                    </td>
                    <td className="py-2.5 px-4 font-black text-right text-rose-600 tabular-nums">
                      {fmt(item.totalAmount)}
                    </td>
                  </tr>
                ))}
                {/* Total Row */}
                <tr className="bg-gray-50/80 font-black border-t-2 border-gray-300">
                  <td className="py-3 px-4 text-gray-900 uppercase">
                    {tr("grandTotal", "Total général")}
                  </td>
                  <td className="py-3 px-4 text-center text-gray-900">
                    {table1Data.totalCount}
                  </td>
                  <td className="py-3 px-4 text-center text-gray-900">
                    {table1Data.totalPrisEnCharge}
                  </td>
                  <td className="py-3 px-4 text-center text-emerald-900">
                    {table1Data.totalAmiable}
                  </td>
                  <td className="py-3 px-4 text-center text-amber-900">
                    {table1Data.totalSuspended}
                  </td>
                  <td className="py-3 px-4 text-center text-blue-900">
                    {table1Data.totalEcheanciers}
                  </td>
                  <td className="py-3 px-4 text-center text-indigo-900">
                    {table1Data.totalSuccessionNotaire}
                  </td>
                  <td className="py-3 px-4 text-center text-violet-900">
                    {table1Data.totalTribunal}
                  </td>
                  <td className="py-3 px-4 text-center text-rose-900">
                    {table1Data.totalExecutionJugement}
                  </td>
                  <td className="py-3 px-4 text-right text-rose-700 tabular-nums">
                    {fmt(table1Data.grandTotalAmount)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

      </div>
    </div>
  );
}
