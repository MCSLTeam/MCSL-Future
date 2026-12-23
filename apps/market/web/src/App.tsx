import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Boxes, LayoutGrid, LogIn, LogOut, Menu, PackagePlus, ShieldCheck, User } from "lucide-react";

import { api, type MarketUser } from "./api.ts";
import { LANG_OPTIONS, setMarketLang, useLang, useT, type MarketLang } from "./i18n.ts";
import { HomePage } from "./pages/home.tsx";
import { PluginPage } from "./pages/plugin.tsx";
import { LoginPage } from "./pages/login.tsx";
import { RegisterPage } from "./pages/register.tsx";
import { DashboardPage } from "./pages/dashboard.tsx";
import { PublishPage } from "./pages/publish.tsx";
import { ManagePage } from "./pages/manage.tsx";
import { AdminPage } from "./pages/admin.tsx";
import { Button, cn } from "./components/ui.tsx";
import { Button as ShadcnButton } from "@/components/ui/button";
import { Select as ShadcnSelect, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/plugins/:id" element={<PluginPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/publish" element={<PublishPage />} />
        <Route path="/manage/:id" element={<ManagePage />} />
        <Route path="/admin" element={<AdminPage />} />
        <Route path="*" element={<HomePage />} />
      </Route>
    </Routes>
  );
}

function Layout() {
  const lang = useLang();
  const t = useT();
  const location = useLocation();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <div className="flex min-h-full flex-col">
      <SiteNav />
      <main key={location.pathname} className="page-enter mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8">
        <Outlet key={lang} />
      </main>
      <footer className="border-t border-zinc-900/90 px-4 py-6 text-center text-xs text-zinc-500">
        {t("footer")}
      </footer>
    </div>
  );
}

function SiteNav() {
  const [user, setUser] = useState<MarketUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const lang = useLang();
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    api
      .me()
      .then(({ user }) => setUser(user))
      .catch(() => setUser(null))
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => setOpen(false), [location.pathname]);

  async function logout() {
    await api.logout();
    setUser(null);
    navigate("/");
  }

  return (
    <header className="sticky top-0 z-20 border-b border-zinc-900/90 bg-zinc-950/88 backdrop-blur-xl">
      <div className="mx-auto flex min-h-14 w-full max-w-6xl items-center gap-3 px-4 py-2 md:gap-6 md:py-0">
        <Link to="/" className="flex min-w-0 items-center gap-2 font-semibold text-zinc-50">
          <Boxes className="size-5 shrink-0 text-emerald-400" />
          <span className="truncate">MCSL Plugin Market</span>
        </Link>
        <DesktopNav />
        <div className="ml-auto hidden flex-nowrap items-center gap-2 md:flex">
          <LanguageSelect lang={lang} />
          <AuthActions loaded={loaded} user={user} logout={logout} />
        </div>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger
            render={<ShadcnButton variant="ghost" size="icon" className="ml-auto md:hidden" aria-label="Toggle navigation" />}
          >
            <Menu className="size-4" />
          </SheetTrigger>
          <SheetContent side="right" className="w-[min(88vw,24rem)] border-zinc-800 bg-zinc-950 p-0 text-zinc-100">
            <SheetHeader className="border-b border-zinc-800 px-5 py-4">
              <SheetTitle className="flex items-center gap-2 text-zinc-50">
                <Boxes className="size-4 text-emerald-400" /> MCSL Plugin Market
              </SheetTitle>
            </SheetHeader>
            <div className="flex flex-col gap-4 p-4">
              <MobileNav />
              <div className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3">
                <LanguageSelect lang={lang} />
                <AuthActions loaded={loaded} user={user} logout={logout} mobile />
              </div>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </header>
  );

  function DesktopNav() {
    return (
      <nav className="hidden items-center gap-1 md:flex">
        <NavItem to="/" end icon={<LayoutGrid className="size-4" />} label={t("nav.browse")} />
        <NavItem to="/publish" icon={<PackagePlus className="size-4" />} label={t("nav.publish")} />
        <NavItem to="/dashboard" icon={<User className="size-4" />} label={t("nav.dashboard")} />
        <NavItem to="/admin" icon={<ShieldCheck className="size-4" />} label={t("nav.admin")} />
      </nav>
    );
  }

  function MobileNav() {
    return (
      <nav className="grid grid-cols-2 gap-2">
        <NavItem to="/" end icon={<LayoutGrid className="size-4" />} label={t("nav.browse")} mobile />
        <NavItem to="/publish" icon={<PackagePlus className="size-4" />} label={t("nav.publish")} mobile />
        <NavItem to="/dashboard" icon={<User className="size-4" />} label={t("nav.dashboard")} mobile />
        <NavItem to="/admin" icon={<ShieldCheck className="size-4" />} label={t("nav.admin")} mobile />
      </nav>
    );
  }

  function LanguageSelect({ lang }: { lang: MarketLang }) {
    return (
      <ShadcnSelect value={lang} onValueChange={(value) => setMarketLang(value as MarketLang)}>
        <SelectTrigger className="h-9 w-32 shrink-0 border-zinc-800 bg-zinc-950/70 text-xs" aria-label="Language">
          <SelectValue>{LANG_OPTIONS.find((option) => option.value === lang)?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {LANG_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
          </SelectGroup>
        </SelectContent>
      </ShadcnSelect>
    );
  }

  function AuthActions({ loaded, user, logout, mobile = false }: { loaded: boolean; user: MarketUser | null; logout: () => Promise<void>; mobile?: boolean }) {
    if (!loaded) return null;
    if (user) {
      return (
        <div className={cn("flex flex-nowrap items-center gap-2", mobile ? "flex-col items-stretch" : "")}> 
          <span className={cn("text-sm text-zinc-400", mobile ? "text-center" : "")}> 
            {t("nav.signedInAs")} <span className="text-zinc-200">{user.username}</span>
          </span>
          <Button variant="secondary" size="sm" onClick={logout} className={cn("shrink-0 whitespace-nowrap", mobile ? "w-full" : "")}>
            <LogOut className="size-3.5" /> {t("nav.signOut")}
          </Button>
        </div>
      );
    }
    return (
      <div className={cn("flex items-center gap-2", mobile ? "grid grid-cols-2" : "")}> 
        <Link to="/login" className="inline-flex h-9 shrink-0 items-center justify-center whitespace-nowrap rounded-md px-3 text-sm text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-200">
          {t("nav.signIn")}
        </Link>
        <Link
          to="/register"
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-emerald-500/70 bg-emerald-500 px-3 text-sm font-medium text-emerald-950 shadow-[0_0_24px_rgba(16,185,129,0.18)] transition-all hover:bg-emerald-400"
        >
          <LogIn className="size-4" /> {t("nav.createAccount")}
        </Link>
      </div>
    );
  }
}

function NavItem({ to, label, icon, end, mobile = false }: { to: string; label: string; icon: ReactNode; end?: boolean; mobile?: boolean }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm transition-all duration-200",
          mobile ? "justify-center border border-zinc-900 bg-zinc-950/80" : "",
          isActive ? "bg-zinc-800 text-zinc-50 shadow-sm" : "text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200",
        )
      }
    >
      {icon} {label}
    </NavLink>
  );
}
