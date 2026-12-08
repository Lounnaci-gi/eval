"use client";

import { useEffect } from "react";
import i18n from "../../lib/i18n";

export function I18nLanguageInitializer() {
  useEffect(() => {
    const queryLang = new URLSearchParams(window.location.search).get("lang");
    const savedLang = localStorage.getItem("i18nextLng");
    const browserLang = navigator.language.split("-")[0];
    const language =
      queryLang === "fr" || queryLang === "ar"
        ? queryLang
        : savedLang === "fr" || savedLang === "ar"
          ? savedLang
          : browserLang === "ar"
            ? "ar"
            : "fr";

    if (queryLang === "fr" || queryLang === "ar") {
      localStorage.setItem("i18nextLng", queryLang);
    }

    if (i18n.resolvedLanguage !== language) {
      void i18n.changeLanguage(language);
    }
  }, []);

  return null;
}
