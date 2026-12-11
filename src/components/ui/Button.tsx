import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { LoaderCircle, Plus } from "lucide-react";

export function Spinner({ className = "size-4" }: { className?: string }) {
  return <LoaderCircle aria-hidden className={`${className} animate-spin`} />;
}

type Variant = "key" | "quiet" | "ghost" | "danger";

const VARIANT: Record<Variant, string> = {
  key: "key-surface font-semibold", // owns its disabled look (see base.css); busy stays vivid
  quiet: "bg-raised text-frost shadow-e1 hover:bg-hover border border-hairline",
  ghost: "text-mist hover:bg-raised hover:text-frost",
  danger: "bg-danger text-white shadow-e1 hover:brightness-110 active:brightness-95",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  busy?: boolean;
  icon?: ReactNode;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "quiet", busy, icon, block, className = "", children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      className={`pressable inline-flex min-h-9 items-center justify-center gap-2 rounded-sm px-3.5 leading-none font-medium whitespace-nowrap pointer-coarse:min-h-11 pointer-coarse:px-4 ${variant ==="key" ? "" : "disabled:opacity-50"} ${block ? "w-full" : ""} ${VARIANT[variant]} ${className}`}
      {...rest}
    >
      {busy ? <Spinner /> : icon}
      {children}
    </button>
  );
});

/** "Add one more" under a group of boxes: a small text link, so it does not compete with the fields themselves. */
export function AddLink({ children, className = "", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`pressable inline-flex min-h-8 items-center gap-1.5 self-start rounded-sm text-small font-medium text-accent-ink hover:text-accent-ink-hi hover:underline pointer-coarse:min-h-11 ${className}`} {...rest}>
      <Plus className="size-4" aria-hidden />
      {children}
    </button>
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  tone?: "default" | "key" | "danger";
  /** `bar`: fills the height of the capsule it sits in, and is round. */
  size?: "sm" | "md" | "bar";
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, tone = "default", size = "md", className = "", children, type = "button", ...rest },
  ref,
) {
  const tones = {
    default: "text-mist hover:bg-hover hover:text-frost",
    key: "text-accent-ink hover:bg-hover hover:text-accent-ink-hi",
    danger: "text-ember hover:bg-hover",
  } as const;
  const dims = size === "sm" ? "size-8 pointer-coarse:size-11" : size === "bar" ? "h-full w-10 rounded-full" : "size-9 pointer-coarse:size-11";
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={`pressable inline-flex shrink-0 items-center justify-center ${size === "bar" ? "" : "rounded-sm"} disabled:opacity-40 ${dims} ${tones[tone]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
});
