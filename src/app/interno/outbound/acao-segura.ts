/**
 * Chama uma Server Action sem deixar a REJEIÇÃO derrubar a página. As actions "com estado" devolvem
 * `{ error }` para erro de validação, mas a chamada em si também pode falhar (rede, sessão vencida, o
 * servidor reiniciando): dentro de um `startTransition`, essa rejeição subia para a página de erro e a
 * pessoa perdia o que estava fazendo. Aqui ela vira o mesmo `{ error }` que a tela já sabe mostrar.
 */
export const SEM_RESPOSTA_DO_SERVIDOR =
  "Sem resposta do servidor. Confira se o app continua rodando e tente de novo; nada foi gravado desta vez.";

export async function semDerrubar<T extends { error?: string }>(chamar: () => Promise<T>): Promise<T> {
  try {
    return await chamar();
  } catch (err) {
    // Redirecionamento e "não encontrado" do Next são controle de fluxo: seguem.
    const digest = typeof err === "object" && err !== null && "digest" in err ? String(err.digest) : "";
    if (digest.startsWith("NEXT_")) throw err;
    return { error: SEM_RESPOSTA_DO_SERVIDOR } as T;
  }
}
