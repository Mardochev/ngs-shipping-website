"use client"

import { useFormStatus } from "react-dom"
import { Loader2 } from "lucide-react"
import type { ReactNode } from "react"

export function SubmitButton({
  children,
  className = "",
  pendingText,
  name,
  value,
  variant = "primary",
}: {
  children: ReactNode
  className?: string
  pendingText?: string
  name?: string
  value?: string
  variant?: "primary" | "secondary"
}) {
  const { pending, data } = useFormStatus()
  // With several submit buttons in one form, only the one that was clicked shows the spinner.
  const isActive = pending && (!name || data?.get(name) === value)
  const variantClass =
    variant === "secondary"
      ? "border border-primary/60 text-primary hover:bg-primary/10"
      : "bg-primary text-primary-foreground hover:bg-apricot-light"
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={pending}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${variantClass} ${className}`}
    >
      {isActive && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      {isActive && pendingText ? pendingText : children}
    </button>
  )
}
