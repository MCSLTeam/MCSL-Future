import type { AnchorHTMLAttributes, ComponentProps, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

import { Alert as ShadcnAlert, AlertDescription } from "@/components/ui/alert";
import { Badge as ShadcnBadge } from "@/components/ui/badge";
import { Button as ShadcnButton, buttonVariants } from "@/components/ui/button";
import {
  Card as ShadcnCard,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export { CardContent, CardDescription, CardHeader, CardTitle, Separator, Skeleton, cn };

type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";
type ButtonSize = "sm" | "default" | "lg";

const buttonVariant: Record<ButtonVariant, "default" | "outline" | "destructive" | "ghost"> = {
  primary: "default",
  secondary: "outline",
  danger: "destructive",
  ghost: "ghost",
};

export function Button({
  variant = "primary",
  size = "default",
  className,
  ...props
}: Omit<ComponentProps<typeof ShadcnButton>, "variant" | "size"> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <ShadcnButton variant={buttonVariant[variant]} size={size} className={className} {...props} />;
}

export function ButtonLink({
  variant = "primary",
  size = "default",
  className,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <a className={cn(buttonVariants({ variant: buttonVariant[variant], size }), className)} {...props} />;
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <ShadcnCard className={cn("border-zinc-800/90 bg-zinc-900/60 shadow-sm shadow-black/20", className)}>{children}</ShadcnCard>;
}

export function Field({
  label,
  children,
  hint,
  className = "",
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <Input className={cn("h-10 border-zinc-800 bg-zinc-950/70 px-3", className)} {...props} />;
}

export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <Textarea className={cn("min-h-24 border-zinc-800 bg-zinc-950/70 px-3 py-2", className)} {...props} />;
}

/** Native select is intentionally retained for basic HTML form submission. */
export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "flex h-10 w-full rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-100 outline-none transition-colors focus:border-emerald-500 focus:ring-3 focus:ring-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-60",
        className,
      )}
      {...props}
    />
  );
}

export function Badge({ children, tone = "zinc", className = "" }: { children: ReactNode; tone?: "zinc" | "green" | "red" | "sky" | "amber"; className?: string }) {
  const toneClass = {
    zinc: "border-zinc-700 bg-zinc-800/80 text-zinc-300",
    green: "border-emerald-800 bg-emerald-950 text-emerald-300",
    red: "border-red-900 bg-red-950 text-red-300",
    sky: "border-sky-900 bg-sky-950 text-sky-300",
    amber: "border-amber-900 bg-amber-950 text-amber-300",
  }[tone];
  return <ShadcnBadge variant="outline" className={cn(toneClass, className)}>{children}</ShadcnBadge>;
}

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-40 items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
      <span className="size-4 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-400" />
      {label}
    </div>
  );
}

export function Alert({ children, tone = "info", className = "" }: { children: ReactNode; tone?: "info" | "success" | "warning" | "danger"; className?: string }) {
  const toneClass = {
    info: "border-sky-900/60 bg-sky-950/40 text-sky-200",
    success: "border-emerald-900/60 bg-emerald-950/40 text-emerald-200",
    warning: "border-amber-900/60 bg-amber-950/40 text-amber-200",
    danger: "border-red-900/60 bg-red-950/40 text-red-200",
  }[tone];
  return <ShadcnAlert className={cn(toneClass, className)}><AlertDescription className="text-inherit">{children}</AlertDescription></ShadcnAlert>;
}

export function ErrorBanner({ message }: { message: string }) {
  return <Alert tone="danger">{message}</Alert>;
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "success" | "warning" }) {
  return <Alert tone={tone}>{children}</Alert>;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function slugToIcon(slug: string): string {
  const colors = [
    "bg-emerald-900/60 text-emerald-300",
    "bg-sky-900/60 text-sky-300",
    "bg-violet-900/60 text-violet-300",
    "bg-amber-900/60 text-amber-300",
    "bg-rose-900/60 text-rose-300",
    "bg-teal-900/60 text-teal-300",
  ];
  let hash = 0;
  for (const ch of slug) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return colors[hash % colors.length]!;
}
