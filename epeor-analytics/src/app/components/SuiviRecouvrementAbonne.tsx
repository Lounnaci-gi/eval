"use client";

import React from "react";
import { useTranslation } from "react-i18next";
import "../../lib/i18n";
import {
  FileText,
  Landmark,
  Scale,
  Mail,
  Gavel,
  FileCheck,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  TrendingUp,
  Handshake,
} from "lucide-react";

/**
 * Structure de l'objet abonne reçu par le composant.
 */
export interface SuiviAbonneData {
  id_abonnement: string | number;
  nom_abonne: string;
  montant_creance: number;
  ref_dossier_justice: string;
  current_step: number; // ID de l'étape (1 à 8)
  step_status: "en_attente" | "en_cours" | "valide";
  // Propriétés additionnelles pour refléter le détail des branchements
  reglement_conciliation?: boolean;
  jugement_definitif?: "par_defaut" | "contradictoire" | null;
  appel?: boolean;
  // Propriétés d'adresse
  adresse?: string;
  bloc?: string;
  ndom?: string;
}

interface SuiviRecouvrementAbonneProps {
  abonne: SuiviAbonneData;
  /** Callback optionnel pour interagir avec le diagramme (modifier l'état au clic) */
  onStepClick?: (stepId: number, fieldName: string, value: any) => void;
}

interface StepDefinition {
  id: number;
  titleKey: string;
  descriptionKey: string;
  actor: "Huissier" | "Tribunal" | "Régie" | "Avocat";
  fieldName: string; // Nom du champ dans DossierState
  icon: React.ComponentType<any>;
}

export default function SuiviRecouvrementAbonne({
  abonne,
  onStepClick,
}: SuiviRecouvrementAbonneProps) {
  const { t, i18n } = useTranslation();
  const {
    id_abonnement,
    nom_abonne,
    montant_creance,
    ref_dossier_justice,
    current_step,
    step_status,
    reglement_conciliation = false,
    jugement_definitif = null,
    appel = false,
    adresse,
    bloc,
    ndom,
  } = abonne;

  // Définition des 8 étapes du recouvrement
  const steps: StepDefinition[] = [
    {
      id: 1,
      titleKey: "step1Title",
      descriptionKey: "step1Description",
      actor: "Régie",
      fieldName: "has_mise_en_demeure",
      icon: FileText,
    },
    {
      id: 2,
      titleKey: "step2Title",
      descriptionKey: "step2Description",
      actor: "Avocat",
      fieldName: "transmis_cours",
      icon: Landmark,
    },
    {
      id: 3,
      titleKey: "step3Title",
      descriptionKey: "step3Description",
      actor: "Tribunal",
      fieldName: "dossier_en_delibere",
      icon: Landmark,
    },
    {
      id: 4,
      titleKey: "step4Title",
      descriptionKey: "step4Description",
      actor: "Tribunal",
      fieldName: "prononce_jugement",
      icon: Scale,
    },
    {
      id: 5,
      titleKey: "step5Title",
      descriptionKey: "step5Description",
      actor: "Huissier",
      fieldName: "notification_jugement",
      icon: Mail,
    },
    {
      id: 6,
      titleKey: "step6Title",
      descriptionKey: "step6Description",
      actor: "Tribunal",
      fieldName: "dossier_en_delibere_appel",
      icon: Gavel,
    },
    {
      id: 7,
      titleKey: "step7Title",
      descriptionKey: "step7Description",
      actor: "Huissier",
      fieldName: "notification_arret",
      icon: FileCheck,
    },
    {
      id: 8,
      titleKey: "step8Title",
      descriptionKey: "step8Description",
      actor: "Huissier",
      fieldName: "execution_jugement",
      icon: ShieldAlert,
    },
  ];
  const actorKeys: Record<StepDefinition["actor"], string> = {
    Huissier: "bailiff",
    Tribunal: "court",
    Régie: "agency",
    Avocat: "lawyer",
  };

  /**
   * Calcule le statut spécifique d'une étape donnée.
   * Retourne 'valide' (vert), 'en_cours' (bleu ou jaune), ou 'en_attente' (gris).
   */
  const getStepStatus = (
    stepId: number,
  ): "valide" | "en_cours" | "en_attente" | "non_applicable" => {
    // Si règlement / conciliation validé en Étape 1, les étapes suivantes deviennent non applicables
    if (reglement_conciliation && stepId > 1) {
      return "non_applicable";
    }

    // Gestion du branchement à l'Étape 5 (Jugement définitif vs Appel)
    if (jugement_definitif && (stepId === 6 || stepId === 7)) {
      return "non_applicable";
    }

    // Si l'étape est passée
    if (stepId < current_step) {
      // Cas particulier : si on est à l'étape 8 via jugement définitif, l'appel (6,7) est ignoré
      if (current_step === 8 && jugement_definitif && (stepId === 6 || stepId === 7)) {
        return "non_applicable";
      }
      return "valide";
    }

    // Si c'est l'étape actuelle
    if (stepId === current_step) {
      return step_status;
    }

    // Si c'est une étape future
    return "en_attente";
  };

  /**
   * Retourne la couleur et les styles CSS associés à un statut d'étape et à un acteur.
   */
  const getStepStyles = (stepId: number, actor: string) => {
    const status = getStepStatus(stepId);

    if (status === "non_applicable") {
      return {
        card: "bg-slate-50/50 border-dashed border-slate-200 opacity-40 cursor-not-allowed",
        badge: "bg-slate-100 text-slate-400 border-slate-200",
        icon: "text-slate-300",
        text: "text-slate-400",
        statusKey: "notApplicable",
      };
    }

    if (status === "valide") {
      return {
        card: "bg-emerald-50 border-emerald-500 hover:border-emerald-600 shadow-sm transition-all duration-300",
        badge: "bg-emerald-100 text-emerald-700 border-emerald-200",
        icon: "text-emerald-600",
        text: "text-[#0F172A]",
        statusKey: "validated",
      };
    }

    if (status === "en_cours") {
      if (actor === "Huissier" || stepId === 1 || stepId === 8) {
        // Huissier / Étape critique -> Jaune clignotant
        return {
          card: "bg-amber-50/80 border-amber-500 shadow-lg ring-4 ring-amber-100/70 animate-pulse border-2",
          badge: "bg-amber-100 text-amber-800 border-amber-300 font-extrabold",
          icon: "text-amber-600",
          text: "text-[#0F172A] font-semibold",
          statusKey: "inProgressBailiff",
        };
      } else {
        // Avocat / Tribunal -> Bleu
        return {
          card: "bg-blue-50/80 border-blue-500 shadow-lg ring-4 ring-blue-100/70 border-2",
          badge: "bg-blue-100 text-blue-700 border-blue-200 font-extrabold",
          icon: "text-blue-600",
          text: "text-[#0F172A] font-semibold",
          statusKey: "inProgressCourt",
        };
      }
    }

    // Par défaut : en attente (Gris)
    return {
      card: "bg-slate-50 border-slate-200 text-slate-400 opacity-75 hover:opacity-100 transition-all",
      badge: "bg-slate-100 text-slate-400 border-slate-200",
      icon: "text-slate-400",
      text: "text-slate-500",
      statusKey: "pending",
    };
  };

  const handleCardClick = (step: StepDefinition) => {
    if (!onStepClick) return;
    const status = getStepStatus(step.id);

    // Détermine la nouvelle valeur en fonction du clic
    let nextValue = true;
    if (status === "valide") {
      nextValue = false; // Permet de reculer d'un cran
    }

    onStepClick(step.id, step.fieldName, nextValue);
  };

  const formatAmount = (value: number) =>
    value.toLocaleString(i18n.language, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  return (
    <div className="w-full flex flex-col gap-6">
      {/* ── BANDEAU INFOS ABONNÉ ── */}
      <div className="rounded-[24px] border border-[#E4E7EC] bg-white p-5 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4 items-start">
          <div className="space-y-1 sm:col-span-2 lg:col-span-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#94A3B8]">{t("legalTracking.subscriber")}</span>
            <div className="text-sm font-black text-[#0F172A] truncate">
              {nom_abonne}
            </div>
            <div className="text-xs text-[#667085] font-medium">{t("legalTracking.reference")}: {id_abonnement}</div>
            {adresse && (
              <div className="text-xs text-[#667085] font-medium mt-1">
                <div className="truncate" title={adresse}>{adresse}</div>
                {(bloc || ndom) && (
                  <div className="text-[10px] text-[#98A2B3] mt-0.5">
                    {bloc && <span>{t("legalTracking.block")}: {bloc}</span>}
                    {bloc && ndom && <span> • </span>}
                    {ndom && <span>{t("legalTracking.homeNumber")}: {ndom}</span>}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#94A3B8]">{t("legalTracking.dueDebt")}</span>
            <div className="text-base font-black text-rose-600">
              {formatAmount(montant_creance)}\u00A0DA
            </div>
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#94A3B8]">{t("legalTracking.courtFile")}</span>
            <div className="text-sm font-bold text-[#334155]">
              {ref_dossier_justice || t("legalTracking.notRegistered")}
            </div>
          </div>
          <div className="space-y-1">
            <span className="text-[10px] font-black uppercase tracking-widest text-[#94A3B8]">{t("legalTracking.generalStatus")}</span>
            <div>
              {reglement_conciliation ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <CheckCircle2 size={12} /> {t("legalTracking.disputeResolved")}
                </span>
              ) : current_step === 8 && step_status === "valide" ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-emerald-100 text-emerald-800 border border-emerald-200">
                  <CheckCircle2 size={12} /> {t("legalTracking.executionCompleted")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black bg-amber-50 text-amber-800 border border-amber-200">
                  <AlertCircle size={12} className="animate-spin-slow" /> {t("legalTracking.judicialProcedure")}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── DIAGRAMME DE FLUX RECOUVREMENT ── */}
      <div className="rounded-[30px] border border-[#E4E7EC] bg-[#F8FAFC] p-6 lg:p-8 overflow-hidden relative">
        <h3 className="text-xs font-black uppercase tracking-widest text-[#667085] mb-6 flex items-center gap-2">
          <TrendingUp size={16} className="text-brand-500" />
          {t("legalTracking.title")}
        </h3>

        {/* Layout responsive: Grid vertical sur mobile, Grid structuré sur Desktop */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative">
          
          {/* Ligne 1 : Étapes 1 à 4 */}
          {steps.slice(0, 4).map((step) => {
            const styles = getStepStyles(step.id, step.actor);
            const StepIcon = step.icon;
            return (
              <div
                key={step.id}
                onClick={() => handleCardClick(step)}
                className={`flex flex-col justify-between p-5 rounded-[22px] border bg-white cursor-pointer relative group transition-all duration-300 ${styles.card}`}
              >
                {/* Badge Acteur */}
                <div className="flex justify-between items-center mb-3">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${styles.badge}`}>
                    {t(`legalTracking.actor.${actorKeys[step.actor]}`)}
                  </span>
                  <span className="text-xs font-black text-slate-300 group-hover:text-slate-400">
                    N°{step.id}
                  </span>
                </div>

                {/* Contenu */}
                <div className="flex gap-3 items-start my-2">
                  <div className={`p-2 rounded-xl bg-white border border-slate-100 shadow-sm ${styles.icon}`}>
                    <StepIcon size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${styles.text}`}>
                      {t(`legalTracking.${step.titleKey}`)}
                    </h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 leading-tight line-clamp-2">
                      {t(`legalTracking.${step.descriptionKey}`)}
                    </p>
                  </div>
                </div>

                {/* Statut au bas */}
                <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                    {t(`legalTracking.${styles.statusKey}`)}
                  </span>
                  {getStepStatus(step.id) === "valide" && (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  )}
                </div>

                {/* Option de Branchement Amiable sur Étape 1 */}
                {step.id === 1 && (
                  <div className="absolute -bottom-16 left-0 right-0 z-10 px-2 flex justify-center md:justify-start">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onStepClick) {
                          onStepClick(1, "reglement_conciliation", !reglement_conciliation);
                        }
                      }}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black shadow-sm border transition-all ${
                        reglement_conciliation
                          ? "bg-emerald-100 text-emerald-800 border-emerald-300 hover:bg-emerald-200"
                          : "bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-600"
                      }`}
                    >
                      <Handshake size={12} />
                      {reglement_conciliation ? t("legalTracking.scheduleActive") : t("legalTracking.scheduleOption")}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Espace pour le branchement et la flèche */}
        <div className="h-16 md:h-12" />

        {/* Étape 5 : Signification Critique */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative">
          
          {/* Carte Étape 5 */}
          {(() => {
            const step = steps[4];
            const styles = getStepStyles(step.id, step.actor);
            const StepIcon = step.icon;
            return (
              <div
                onClick={() => handleCardClick(step)}
                className={`flex flex-col justify-between p-5 rounded-[22px] border bg-white cursor-pointer relative group transition-all duration-300 md:col-span-1 ${styles.card}`}
              >
                <div className="flex justify-between items-center mb-3">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${styles.badge}`}>
                    {t(`legalTracking.actor.${actorKeys[step.actor]}`)}
                  </span>
                  <span className="text-xs font-black text-slate-300 group-hover:text-slate-400">
                    N°{step.id}
                  </span>
                </div>

                <div className="flex gap-3 items-start my-2">
                  <div className={`p-2 rounded-xl bg-white border border-slate-100 shadow-sm ${styles.icon}`}>
                    <StepIcon size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${styles.text}`}>
                      {t(`legalTracking.${step.titleKey}`)}
                    </h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 leading-tight line-clamp-2">
                      {t(`legalTracking.${step.descriptionKey}`)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                    {t(`legalTracking.${styles.statusKey}`)}
                  </span>
                  {getStepStatus(step.id) === "valide" && (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  )}
                </div>
              </div>
            );
          })()}

          {/* Panneau de Contrôle des Branchements à l'Étape 5 */}
          <div className="md:col-span-3 rounded-[22px] border border-[#E4E7EC] bg-white p-5 flex flex-col justify-center gap-3">
            <h5 className="text-[10px] font-black uppercase tracking-widest text-[#94A3B8] mb-1">
              {t("legalTracking.branchHeading")}
            </h5>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              
              {/* Branche A : Jugement définitif */}
              <div
                onClick={() => {
                  if (onStepClick) {
                    const isDef = jugement_definitif ? null : "par_defaut";
                    onStepClick(5, "jugement_definitif", isDef);
                  }
                }}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  jugement_definitif
                    ? "bg-emerald-50 border-emerald-500 text-emerald-800"
                    : "bg-slate-50 border-slate-200 text-slate-500 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="font-bold text-xs">{t("legalTracking.branchAFinalJudgment")}</div>
                  <input
                    type="checkbox"
                    checked={!!jugement_definitif}
                    readOnly
                    className="h-4 w-4 text-emerald-600 border-gray-300 rounded focus:ring-emerald-500"
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1 leading-tight">
                  {t("legalTracking.branchAFinalDescription")}
                </p>
                {jugement_definitif && (
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onStepClick) onStepClick(5, "jugement_definitif", "par_defaut");
                      }}
                      className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${
                        jugement_definitif === "par_defaut"
                          ? "bg-emerald-200 text-emerald-900 border-emerald-300"
                          : "bg-white text-slate-600 border-slate-200"
                      }`}
                    >
                      {t("legalTracking.defaultJudgment")}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (onStepClick) onStepClick(5, "jugement_definitif", "contradictoire");
                      }}
                      className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${
                        jugement_definitif === "contradictoire"
                          ? "bg-emerald-200 text-emerald-900 border-emerald-300"
                          : "bg-white text-slate-600 border-slate-200"
                      }`}
                    >
                      {t("legalTracking.contradictoryJudgment")}
                    </button>
                  </div>
                )}
              </div>

              {/* Branche B : Appel */}
              <div
                onClick={() => {
                  if (onStepClick) {
                    onStepClick(5, "appel", !appel);
                  }
                }}
                className={`p-4 rounded-xl border cursor-pointer transition-all ${
                  appel
                    ? "bg-blue-50 border-blue-500 text-blue-800"
                    : "bg-slate-50 border-slate-200 text-slate-500 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="font-bold text-xs">{t("legalTracking.branchBAppeal")}</div>
                  <input
                    type="checkbox"
                    checked={appel}
                    readOnly
                    className="h-4 w-4 text-blue-600 border-gray-300 rounded focus:ring-blue-500"
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1 leading-tight">
                  {t("legalTracking.branchBDescription")}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Espace pour le trajet d'Appel */}
        <div className="h-10" />

        {/* Ligne 3 : Étapes d'Appel (6 & 7) et Étape Finale d'Exécution (8) */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6 relative">
          
          {/* Étape 6 */}
          {(() => {
            const step = steps[5];
            const styles = getStepStyles(step.id, step.actor);
            const StepIcon = step.icon;
            return (
              <div
                onClick={() => handleCardClick(step)}
                className={`flex flex-col justify-between p-5 rounded-[22px] border bg-white cursor-pointer relative group transition-all duration-300 ${styles.card}`}
              >
                <div className="flex justify-between items-center mb-3">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${styles.badge}`}>
                    {t(`legalTracking.actor.${actorKeys[step.actor]}`)}
                  </span>
                  <span className="text-xs font-black text-slate-300 group-hover:text-slate-400">
                    N°{step.id}
                  </span>
                </div>

                <div className="flex gap-3 items-start my-2">
                  <div className={`p-2 rounded-xl bg-white border border-slate-100 shadow-sm ${styles.icon}`}>
                    <StepIcon size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${styles.text}`}>
                      {t(`legalTracking.${step.titleKey}`)}
                    </h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 leading-tight line-clamp-2">
                      {t(`legalTracking.${step.descriptionKey}`)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                    {t(`legalTracking.${styles.statusKey}`)}
                  </span>
                  {getStepStatus(step.id) === "valide" && (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  )}
                </div>
              </div>
            );
          })()}

          {/* Étape 7 */}
          {(() => {
            const step = steps[6];
            const styles = getStepStyles(step.id, step.actor);
            const StepIcon = step.icon;
            return (
              <div
                onClick={() => handleCardClick(step)}
                className={`flex flex-col justify-between p-5 rounded-[22px] border bg-white cursor-pointer relative group transition-all duration-300 ${styles.card}`}
              >
                <div className="flex justify-between items-center mb-3">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${styles.badge}`}>
                    {t(`legalTracking.actor.${actorKeys[step.actor]}`)}
                  </span>
                  <span className="text-xs font-black text-slate-300 group-hover:text-slate-400">
                    N°{step.id}
                  </span>
                </div>

                <div className="flex gap-3 items-start my-2">
                  <div className={`p-2 rounded-xl bg-white border border-slate-100 shadow-sm ${styles.icon}`}>
                    <StepIcon size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${styles.text}`}>
                      {t(`legalTracking.${step.titleKey}`)}
                    </h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 leading-tight line-clamp-2">
                      {t(`legalTracking.${step.descriptionKey}`)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                    {t(`legalTracking.${styles.statusKey}`)}
                  </span>
                  {getStepStatus(step.id) === "valide" && (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  )}
                </div>
              </div>
            );
          })()}

          {/* Connecteur pour combler l'espace du grid en cas de non appel */}
          <div className="hidden md:block col-span-1" />

          {/* Étape 8 : Exécution Forcée */}
          {(() => {
            const step = steps[7];
            const styles = getStepStyles(step.id, step.actor);
            const StepIcon = step.icon;
            return (
              <div
                onClick={() => handleCardClick(step)}
                className={`flex flex-col justify-between p-5 rounded-[22px] border bg-white cursor-pointer relative group transition-all duration-300 ${styles.card}`}
              >
                <div className="flex justify-between items-center mb-3">
                  <span className={`text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-md border ${styles.badge}`}>
                    {t(`legalTracking.actor.${actorKeys[step.actor]}`)}
                  </span>
                  <span className="text-xs font-black text-slate-300 group-hover:text-slate-400">
                    N°{step.id}
                  </span>
                </div>

                <div className="flex gap-3 items-start my-2">
                  <div className={`p-2 rounded-xl bg-white border border-slate-100 shadow-sm ${styles.icon}`}>
                    <StepIcon size={20} />
                  </div>
                  <div className="min-w-0">
                    <h4 className={`text-xs font-bold truncate ${styles.text}`}>
                      {t(`legalTracking.${step.titleKey}`)}
                    </h4>
                    <p className="text-[10px] text-slate-500 mt-0.5 leading-tight line-clamp-2">
                      {t(`legalTracking.${step.descriptionKey}`)}
                    </p>
                  </div>
                </div>

                <div className="mt-3 pt-3 border-t border-slate-100 flex justify-between items-center">
                  <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                    {t(`legalTracking.${styles.statusKey}`)}
                  </span>
                  {getStepStatus(step.id) === "valide" && (
                    <CheckCircle2 size={12} className="text-emerald-500" />
                  )}
                </div>
              </div>
            );
          })()}

        </div>
      </div>
    </div>
  );
}
