"use client";

import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import Swal from "sweetalert2";
import { showAlert } from "./utils";

export function SweetAlertBridge() {
  const { t } = useTranslation();

  useEffect(() => {
    const originalAlert = window.alert;
    const originalConfirm = window.confirm;

    window.alert = ((message?: string | Error) => {
      void showAlert(message instanceof Error ? message.message : String(message ?? ""));
      return undefined as never;
    }) as typeof window.alert;

    window.confirm = ((message?: string) => {
      const popup = Swal.fire({
        title: t("common.confirm"),
        text: message ?? "",
        icon: "question",
        showCancelButton: true,
        confirmButtonText: t("common.yes"),
        cancelButtonText: t("common.cancel"),
        confirmButtonColor: "#245A83",
        cancelButtonColor: "#98A2B3",
      });
      return popup.then((result) => result.isConfirmed) as unknown as boolean;
    }) as unknown as typeof window.confirm;

    return () => {
      window.alert = originalAlert;
      window.confirm = originalConfirm;
    };
  }, [t]);

  return null;
}
