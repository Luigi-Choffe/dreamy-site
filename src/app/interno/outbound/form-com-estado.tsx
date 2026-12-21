"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";
import { useToast } from "@/components/ui/Toast";
import type { EstadoForm } from "./stateful-actions";

/**
 * Põe de volta nos campos o que foi enviado. Campo escondido, arquivo e botão ficam como estão; caixa de
 * marcar e opção voltam a marcada; campos de mesmo nome voltam na ordem. Exportada para o teste.
 */
export function devolverAoForm(form: HTMLFormElement, enviado: FormData): void {
  const vez = new Map<string, number>();
  for (const el of Array.from(form.elements)) {
    const campo =
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
        ? el
        : null;
    if (!campo || !campo.name) continue;
    if (campo instanceof HTMLInputElement) {
      if (["hidden", "file", "submit", "button", "reset", "image"].includes(campo.type)) continue;
      if (campo.type === "checkbox" || campo.type === "radio") {
        campo.checked = enviado.getAll(campo.name).includes(campo.value);
        continue;
      }
    }
    const i = vez.get(campo.name) ?? 0;
    vez.set(campo.name, i + 1);
    const valor = enviado.getAll(campo.name)[i];
    if (typeof valor === "string") campo.value = valor;
  }
}

/**
 * Form com estado (P1 #5/#7 do plano de melhorias): erro de validação aparece
 * inline SEM perder o que foi digitado; sucesso vira toast (e opcionalmente
 * limpa o form). Os children continuam Server Components; o submit pendente é
 * dos botões internos (useFormStatus).
 */
export function FormComEstado({
  action,
  className,
  resetOnOk = false,
  children,
}: {
  action: (prev: EstadoForm | null, formData: FormData) => Promise<EstadoForm>;
  className?: string;
  /** Limpar os campos após sucesso (criações; nunca em edição de valores atuais). */
  resetOnOk?: boolean;
  children: ReactNode;
}) {
  const [state, formAction] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  // O que a pessoa mandou: o react-dom 19 limpa o form inteiro quando a action termina, COM ERRO
  // também, e o texto digitado (uma resposta ao lead, uma demanda) sumia junto com o aviso do erro.
  const enviado = useRef<FormData | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast({ variant: "success", title: state.ok });
      if (resetOnOk) ref.current?.reset();
    } else if (state.error && ref.current && enviado.current) {
      devolverAoForm(ref.current, enviado.current);
    }
  }, [state, resetOnOk, toast]);

  return (
    <form
      ref={ref}
      action={formAction}
      className={className}
      data-form-com-estado
      onSubmit={(e) => {
        enviado.current = new FormData(e.currentTarget);
      }}
    >
      {state?.error ? (
        <p role="alert" className="rounded-lg bg-error-soft px-3 py-2 text-xs font-semibold text-error">
          {state.error}
        </p>
      ) : null}
      {children}
    </form>
  );
}
