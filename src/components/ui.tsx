import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import clsx from "clsx";
import { X } from "lucide-react";

export function Button({ className, children, variant = "solid", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "solid" | "ghost" | "quiet" | "danger" }) {
  return <button className={clsx("button", `button-${variant}`, className)} {...props}>{children}</button>;
}

export function IconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button className={clsx("icon-button", className)} aria-label={label} title={label} {...props}>{children}</button>;
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={clsx("input", className)} {...props} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={clsx("textarea", className)} {...props} />;
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={clsx("field", className)}><span className="field-label">{label}</span>{children}{hint && <span className="field-hint">{hint}</span>}</label>;
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "good" | "warn" | "danger" }) {
  return <span className={clsx("badge", `badge-${tone}`)}>{children}</span>;
}

export function Drawer({ open, title, eyebrow, children, onClose, wide = false }: { open: boolean; title: string; eyebrow?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  if (!open) return null;
  return <div className="overlay" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className={clsx("drawer", wide && "drawer-wide")} role="dialog" aria-modal="true" aria-label={title}>
      <header className="drawer-header"><div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2></div><IconButton label="关闭" onClick={onClose}><X size={18} /></IconButton></header>
      <div className="drawer-body">{children}</div>
    </section>
  </div>;
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body: string; action?: ReactNode }) {
  return <div className="empty-state">{icon && <div className="empty-icon">{icon}</div>}<strong>{title}</strong><p>{body}</p>{action}</div>;
}
