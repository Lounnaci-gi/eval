import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import Script from "next/script";
import { IBM_Plex_Mono, Manrope } from "next/font/google";
import { I18nLanguageInitializer } from "./components/I18nLanguageInitializer";
import { SweetAlertBridge } from "./components/SweetAlertBridge";
import "./globals.css";

const manrope = Manrope({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-interface",
});

const plexMono = IBM_Plex_Mono({
  weight: ["400", "500", "600", "700"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-data",
});


export const metadata: Metadata = {
  title: "HydroPilot | Pilotage des services d'eau",
  description: "Pilotage et analyse des services de distribution d'eau.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Read server cookie header to determine initial theme for SSR to avoid hydration mismatch
  const headersList = headers();
  const cookieHeader = (await headersList).get?.("cookie") || "";
  const themeCookie = cookieHeader
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith("theme="))
    ?.split("=")[1];
  const serverDataTheme = themeCookie === "dark" ? "dark" : undefined;

  return (
    <html lang="fr" className="h-full antialiased" {...(serverDataTheme ? { "data-theme": serverDataTheme } : {})}>
      <head>
        {/* Initialize the theme before hydration. */}
        <Script id="theme-init" strategy="beforeInteractive">
          {"(function(){try{var key='theme';var m=document.cookie.match(new RegExp('(^| )'+key+'=([^;]+)'));var cookieValue=m?decodeURIComponent(m[2]):null;var saved=localStorage.getItem(key);var v=saved==='dark'||saved==='light'?saved:cookieValue;var root=document.documentElement;if(v==='dark'){root.setAttribute('data-theme','dark');}else if(v==='light'){root.removeAttribute('data-theme');}else{var isDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;if(isDark){root.setAttribute('data-theme','dark');}else{root.removeAttribute('data-theme');}}}catch(e){} })()"}
        </Script>
      </head>
      <body className={`${manrope.variable} ${plexMono.variable} min-h-full min-h-[100dvh] flex flex-col overflow-x-hidden`}>
        <I18nLanguageInitializer />
        <SweetAlertBridge />
        {children}
      </body>
    </html>
  );
}
