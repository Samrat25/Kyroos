import { lazy, Suspense, useEffect, useState } from "react";
import { LandingPage } from "./components/LandingPage";
import type { NavView } from "./components/AppSidebar";
import { TRANSLATIONS, type Locale } from "./i18n";

// Keep wallet libraries, chain clients and polling out of the public landing page.
const Workspace = lazy(() => import("./App").then(m => ({ default: m.App })));

function loadInitialTheme(): "dark" | "light" {
  if (typeof window === "undefined") return "dark";
  return localStorage.getItem("kyroos.theme") === "light" ? "light" : "dark";
}

function readRouteAppMode(): { inApp: boolean; initialView?: NavView } {
  if (typeof window === "undefined") return { inApp: false };
  const path = window.location.pathname;
  const viewParam = new URLSearchParams(window.location.search).get("view") as NavView | null;
  const validViews: NavView[] = ["overview", "activity", "setup", "oracle", "portfolio", "vault", "guard", "lend", "diagnostics"];
  const safeView = viewParam && validViews.includes(viewParam) ? viewParam : undefined;
  return { inApp: path === "/app" || path === "/app/", initialView: safeView };
}

export function Router() {
  const initialRoute = readRouteAppMode();
  const [locale, setLocale] = useState<Locale>(() => {
    const saved = localStorage.getItem("kyroos.locale");
    return saved === "bn" || saved === "hi" ? saved : "en";
  });
  const [theme, setTheme] = useState<"dark" | "light">(() => loadInitialTheme());
  const [inApp, setInApp] = useState<boolean>(initialRoute.inApp);
  const [view, setView] = useState<NavView>(initialRoute.initialView ?? "overview");
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    localStorage.setItem("kyroos.theme", theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem("kyroos.locale", locale);
  }, [locale]);

  const toggleTheme = () => setTheme((prev) => (prev === "dark" ? "light" : "dark"));

  useEffect(() => {
    const onPopState = () => {
      const next = readRouteAppMode();
      setInApp(next.inApp);
      setView(next.initialView ?? "overview");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const launchApp = (targetView: NavView = "overview") => {
    setView(targetView);
    setInApp(true);
    if (!inApp || view !== targetView) window.history.pushState(null, "", targetView === "overview" ? "/app" : `/app?view=${targetView}`);
    window.scrollTo(0, 0);
  };

  if (!inApp) {
    return <LandingPage t={TRANSLATIONS[locale]} locale={locale} onLocaleChange={setLocale}
      theme={theme} onToggleTheme={toggleTheme} onLaunchApp={launchApp} />;
  }

  return (
    <Suspense fallback={<div role="status" className="grid min-h-screen place-items-center bg-background">
      <img className="animate-pulse invert dark:invert-0" width="48" height="48" src="/kyroos.svg" alt="Kyroos" />
    </div>}>
      <Workspace locale={locale} setLocale={setLocale} theme={theme} toggleTheme={toggleTheme} view={view} launchApp={launchApp} />
    </Suspense>
  );
}
