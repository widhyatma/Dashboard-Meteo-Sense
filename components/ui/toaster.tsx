"use client"

import { AlertTriangle, CheckCircle2, Info, XCircle } from "lucide-react"
import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
  type ToastProps,
} from "@/components/ui/toast"

function VariantIcon({ variant }: { variant?: ToastProps["variant"] }) {
  switch (variant) {
    case "success":
      return (
        <CheckCircle2
          className="h-5 w-5 shrink-0 text-emerald-700 dark:text-emerald-400 mt-0.5"
          aria-hidden="true"
        />
      )
    case "info":
      return (
        <Info
          className="h-5 w-5 shrink-0 text-sky-700 dark:text-sky-400 mt-0.5"
          aria-hidden="true"
        />
      )
    case "warning":
      return (
        <AlertTriangle
          className="h-5 w-5 shrink-0 text-amber-700 dark:text-amber-400 mt-0.5"
          aria-hidden="true"
        />
      )
    case "destructive":
      return (
        <XCircle
          className="h-5 w-5 shrink-0 text-rose-700 dark:text-rose-400 mt-0.5"
          aria-hidden="true"
        />
      )
    default:
      return (
        <Info
          className="h-5 w-5 shrink-0 text-slate-600 dark:text-slate-400 mt-0.5"
          aria-hidden="true"
        />
      )
  }
}

export function Toaster() {
  const { toasts } = useToast()

  return (
    <ToastProvider swipeDirection="right">
      {toasts.map(function ({ id, title, description, action, variant, ...props }) {
        return (
          <Toast key={id} variant={variant} {...props}>
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <VariantIcon variant={variant} />
              <div className="grid gap-1 min-w-0">
                {title && <ToastTitle>{title}</ToastTitle>}
                {description && (
                  <ToastDescription>{description}</ToastDescription>
                )}
              </div>
            </div>
            {action}
            <ToastClose />
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}
