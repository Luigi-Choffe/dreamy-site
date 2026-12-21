/**
 * Dreamy Outbound — tipos do domínio (docs/PRD-EMAIL-OUTBOUND.md).
 * V1 local: store em arquivos JSON (`.outbound/`), envio via Resend, sync por polling.
 */

export type VerificationStatus = "unverified" | "ok" | "risky" | "invalid";

export type ContactStatus = "active" | "excluded" | "suppressed";

export interface Contact {
  id: string;
  email: string;
  nome: string;
  sobrenome?: string;
  cargo?: string;
  empresa?: string;
  dominio?: string;
  industria?: string;
  porte?: string;
  linkedin?: string;
  /** Colunas extras do Clay (aberturas personalizadas, enriquecimento etc.). */
  custom: Record<string, string>;
  importBatchId: string;
  verification: VerificationStatus;
  status: ContactStatus;
  excludedReason?: string;
  createdAt: string;
}

export interface ImportBatch {
  id: string;
  file: string;
  /** Origem declarada do dado (LGPD): run do Clay + fontes. */
  origin: string;
  importedAt: string;
  rows: number;
  imported: number;
  excluded: number;
  duplicates: number;
  invalid: number;
  /**
   * Nome do lote da linha de montagem (`pnpm outbound:lote novo --nome x`). Une
   * esta importação às cartas do mesmo nome (`Letter.lote`). Ausente nas antigas.
   */
  lote?: string;
  /** Marcas da linha de montagem; só na importação de PESSOAS do lote. */
  loteMeta?: LoteMeta;
}

/** Estado que a linha de montagem guarda no lote (aditivo; o motor de envio nunca lê). */
export interface LoteMeta {
  /** O agente de pesquisa terminou: empresa sem fato verificável segue sem pesquisa. */
  pesquisaEncerradaEm?: string;
  /**
   * Cartas reprovadas que voltaram ao redator UMA vez: contactId -> `createdAt` da
   * carta reprovada que foi para a fila. Carta nova reprovada de novo vai para o Luigi.
   */
  reescritas?: Record<string, string>;
}

export type SolutionAnchor = "nova-receita" | "sistema" | "agente-ia";

/**
 * Empresa vinda da tabela de companies do Clay (export separado do de pessoas).
 * No import de pessoas, o contato é enriquecido por match de domínio: campos
 * vazios são preenchidos e `custom` (clientes ativos, ticket, abertura) é mesclado
 * no `Contact.custom` — vira variável de template ({{abertura}} etc.).
 */
export interface Company {
  id: string;
  nome: string;
  /** Domínio normalizado (sem www/protocolo) — chave do join com contatos. */
  dominio: string;
  descricao?: string;
  industria?: string;
  porte?: string;
  tipo?: string;
  local?: string;
  linkedin?: string;
  /** Enriquecimento (clientes_ativos, ticket_medio, moeda, notas, abertura…). */
  custom: Record<string, string>;
  importBatchId: string;
  createdAt: string;
}

export interface CampaignStep {
  /** "e1".."e4" */
  id: string;
  /** Dias após o passo anterior (e1 = 0). */
  offsetDays: number;
  subject: string;
  /** Template texto puro com {{variaveis}}. */
  body: string;
  /** Passo com link (só a partir do E3 — PRD §7). */
  withLink?: boolean;
}

/** Definição versionada em `src/content/outbound/` (copy é conteúdo, não código). */
export interface CampaignDefinition {
  slug: string;
  /**
   * Nome de exibição no console (duas campanhas podem mirar a MESMA indústria,
   * ex.: obras-sistemas-sob-medida e validacao-indicacao). Fora do hash de
   * aprovação de propósito: é apresentação, não copy.
   */
  titulo?: string;
  industria: string;
  anchor: SolutionAnchor;
  /** Campanhas draft nunca são elegíveis para envio. */
  status: "draft" | "ready";
  steps: CampaignStep[];
  /** Notas internas (ângulo, dores mapeadas). */
  notes?: string;
  /**
   * Valores de amostra para variáveis `custom` usadas nos templates (ex.: abertura
   * vinda do enriquecimento). Usados pelo approve, pela prévia do console e pelos
   * testes de conteúdo — no envio real a variável precisa existir no contato.
   */
  sampleCustom?: Record<string, string>;
}

/** Estado runtime da campanha (store) — aprovação e pausa ficam fora do código-fonte. */
export interface CampaignRuntime {
  slug: string;
  approvedAt?: string;
  approvedBy?: string;
  /** Hash do conteúdo aprovado (slug+passos). Copy editada após o approve invalida
   *  a aprovação — o motor recusa enviar até novo `outbound:campaign approve`. */
  approvedHash?: string;
  pausedAt?: string;
  pausedReason?: string;
  /**
   * Gravado na retomada humana de uma campanha pausada por bounce: a régua do
   * guard-rail passa a valer só para os envios feitos DEPOIS deste ponto. Sem ele
   * a taxa acumulada nunca cai (o próprio motor bloqueia os envios que a
   * diluiriam) e a campanha fica presa para sempre (falha #17).
   */
  bounceCheckpoint?: BounceCheckpoint;
}

export interface BounceCheckpoint {
  at: string;
  /** Envios processados pelo provedor até a retomada. */
  sent: number;
  bounced: number;
}

export type EnrollmentStatus = "active" | "replied" | "finished" | "stopped";

export type StopReason = "reply" | "unsubscribe" | "bounce" | "complaint" | "manual" | "breaker";

export interface Enrollment {
  id: string;
  contactId: string;
  campaignSlug: string;
  status: EnrollmentStatus;
  stopReason?: StopReason;
  /** Índice do próximo passo a enviar (0-based em CampaignDefinition.steps). */
  nextStep: number;
  lastSendAt?: string;
  createdAt: string;
}

export type SendStatus =
  /** Registrado localmente ANTES da chamada ao Resend (write-ahead). Um "pending"
   *  remanescente = run interrompido; bloqueia novos envios até resolução
   *  (`outbound:send --resolve-pending`). */
  "pending" | "scheduled" | "sent" | "delivered" | "bounced" | "complained" | "failed" | "canceled";

export interface SendRecord {
  id: string;
  enrollmentId: string;
  contactId: string;
  campaignSlug: string;
  stepId: string;
  /** `${campaignSlug}/${contactId}/${stepId}` — unicidade local contra duplicatas. */
  idempotencyKey: string;
  resendEmailId?: string;
  scheduledAt?: string;
  sentAt?: string;
  status: SendStatus;
  error?: string;
  opened?: boolean;
  clicked?: boolean;
  /**
   * Por onde saiu. Ausente = "resend" (todo registro anterior a 2026-12-08). Envio
   * "mailbox" saiu pela caixa própria via SMTP (ADR-028): não tem `resendEmailId` e
   * o sync por polling do Resend nunca o consulta.
   */
  canal?: "resend" | "mailbox";
  /** `Message-ID` gerado por nós no domínio do remetente (com os sinais de menor e maior). É o fio da conversa. */
  messageId?: string;
  /** Carta única que originou o envio (canal "mailbox"). */
  letterId?: string;
}

export type OutboundEventType =
  | "sent"
  | "delivered"
  | "delivery_delayed"
  | "bounced"
  | "complained"
  | "opened"
  | "clicked"
  | "failed"
  | "canceled"
  | "suppressed";

export interface OutboundEvent {
  id: string;
  sendId: string;
  campaignSlug: string;
  type: OutboundEventType;
  /** Dedupe: origem do evento (ex.: `sync:{emailId}:{last_event}`). */
  sourceKey: string;
  occurredAt: string;
  recordedAt: string;
}

export type SuppressionReason = "unsubscribe" | "hard_bounce" | "complaint" | "manual" | "client";

export interface Suppression {
  email: string;
  reason: SuppressionReason;
  origin?: string;
  createdAt: string;
}

export type ReplyClass = "interested" | "not_now" | "referral" | "negative" | "ooo" | "other";

export interface Reply {
  id: string;
  contactId: string;
  campaignSlug: string;
  classification: ReplyClass;
  notes?: string;
  receivedAt: string;
  recordedAt: string;
  /** Resposta lida pelo vigia da caixa que originou este registro (InboxItem.id): reclassificar atualiza o mesmo. */
  inboxId?: string;
}

/** Estado operacional global (`.outbound/config.json`). */
export interface OutboundState {
  /** Disparos automáticos armados (exige ação explícita do usuário — PRD §20). */
  armed: boolean;
  armedAt?: string;
  /** Primeiro envio real — base da rampa de volume (PRD §17). */
  firstSendAt?: string;
  /** Circuit breaker global (complaint/spam) — religar exige ação humana. */
  breakerTrippedAt?: string;
  breakerReason?: string;
  /** Override manual do cap diário (senão vale a rampa). */
  dailyCapOverride?: number;
  /**
   * Canal da caixa própria parado até este instante (ISO): o servidor recusou por
   * limite diário (5.4.5) ou por enquanto (4.x.x). Nenhum e-mail sai pela caixa
   * antes disso, carta ou resposta ao lead. Some sozinho no dia seguinte.
   */
  caixaPausadaAte?: string;
  caixaPausadaMotivo?: string;
  /**
   * Trava do envio de CARTAS puxada à mão (ficha do MORK no Aquário). Enquanto
   * existir, o plano das cartas não libera nada, nem no dry-run. Pelo console só
   * se PAUSA; retomar é na CLI: `pnpm outbound:cartas retomar --confirm`.
   */
  cartasPausadas?: { em: string; por: string; motivo: string };
  /**
   * Ajustes de cada agente feitos no console (ficha viva, etapa 3), por cima de
   * REGRAS_CARTA e do ritmo de envio. Lidos por `regrasEfetivas` (ajustes-core.ts).
   * Provisórios até a calibragem final.
   */
  ajustes?: import("./ajustes-core").AjustesDoTime;
}

/** Item do plano do dia (saída de `outbound:plan`, entrada de `outbound:send`). */
export interface PlanItem {
  enrollmentId: string;
  contactId: string;
  email: string;
  campaignSlug: string;
  stepId: string;
  stepIndex: number;
  /** ISO com offset — horário agendado dentro da janela. */
  scheduledAt: string;
}

/* ─── CRM piloto (PRD-EMAIL-OUTBOUND §29; aditivo: o motor de envio nunca lê estas coleções) ─── */

/**
 * Estágio do negócio. "novo"/"contatado"/"respondeu" são automáticos
 * (reconcileDeals, só para frente); de "reuniao_marcada" em diante o movimento é
 * exclusivamente manual.
 */
export type DealStage =
  "novo" | "contatado" | "respondeu" | "reuniao_marcada" | "reuniao_realizada" | "proposta" | "ganho" | "perdido";

export interface DealStageChange {
  stage: DealStage;
  at: string;
  /** E-mail da sessão, "mork" ou "sistema". */
  by: string;
  /** Obrigatório ao mover para "perdido". */
  motivo?: string;
}

export interface Deal {
  id: string;
  contactId: string;
  /** Origem outbound, quando houver. */
  campaignSlug?: string;
  /** Snapshot para render sem join. */
  empresa?: string;
  stage: DealStage;
  /** Piso automático do reconcile; nunca rebaixa estágio manual. */
  autoStage?: "novo" | "contatado" | "respondeu";
  /** BRL. */
  valorEstimado?: number;
  /** Oferta âncora (PRD §11). */
  anchor?: SolutionAnchor;
  /** E-mail do dono. */
  owner?: string;
  /** Data/hora da reunião quando o estágio é reuniao_marcada ou posterior. */
  reuniaoEm?: string;
  lostReason?: string;
  /**
   * Histórico append-only: alimenta a timeline da conta e as métricas
   * (reuniões geradas = negócios que passaram por reuniao_marcada;
   * realizadas = que passaram por reuniao_realizada).
   */
  stageHistory: DealStageChange[];
  stageChangedAt: string;
  stageChangedBy: string;
  createdAt: string;
}

export interface CrmNote {
  id: string;
  contactId: string;
  dealId?: string;
  /** De requireSession; "mork" na CLI. */
  authorEmail: string;
  body: string;
  /** Rascunho de IA salvo pelo humano marca "ia". */
  origin: "manual" | "ia";
  /** Append-only: sem editar nem excluir no v1. */
  createdAt: string;
}

export type CrmTaskStatus = "aberta" | "concluida" | "cancelada";

export interface CrmTask {
  id: string;
  /** Tarefas de regra com comportamento próprio no console (ex.: toque prévio no LinkedIn). */
  kind?: "toque-previo";
  titulo: string;
  contactId?: string;
  dealId?: string;
  /**
   * Toque no LinkedIn de uma carta única (linkedin-carta.ts): a tarefa nasce do t1
   * da carta e o Hoje mostra a mensagem personalizada dela (`Letter.linkedin`).
   * Idempotência por carta: uma tarefa por `letterId`.
   */
  letterId?: string;
  /** YYYY-MM-DD (comparação por dia no fuso OUTBOUND_UTC_OFFSET). */
  dueDate: string;
  /**
   * Chave de idempotência de tarefa criada por regra (ex.: "classificar:<inboxId>",
   * o lembrete da TAY quando o prazo para classificar estoura). Uma tarefa por chave.
   */
  ref?: string;
  assignee?: string;
  status: CrmTaskStatus;
  origin: "manual" | "regra" | "ia";
  /** E-mail, "mork" ou "sistema". */
  createdBy: string;
  createdAt: string;
  doneAt?: string;
}

/** "cancelada" = o autor desistiu antes do MORK assumir (só a partir de pendente). */
export type DemandStatus = "pendente" | "em_andamento" | "concluida" | "recusada" | "cancelada";
export type DemandKind = "copy" | "leads" | "analise" | "resposta" | "operacao" | "outra";

/** Pedido do time para o MORK (criado no console, consumido pela CLI outbound:demandas). */
export interface Demand {
  id: string;
  title: string;
  details?: string;
  kind: DemandKind;
  status: DemandStatus;
  priority: "normal" | "alta";
  /** E-mail da sessão do console ou "mork" (CLI). */
  createdBy: string;
  createdAt: string;
  claimedBy?: string;
  claimedAt?: string;
  doneAt?: string;
  /** Obrigatório em concluida/recusada. */
  resolution?: string;
  campaignSlug?: string;
  /** Vínculo por id, nunca por e-mail. */
  contactId?: string;
  /**
   * Cadeira escolhida à mão (slug do time, ex.: "garimpo", "mork"), quando a
   * demanda nasce de uma atribuição no Aquário. Ausente = vale a especialidade
   * do `kind` (cadeiraDoKind).
   */
  cadeira?: string;
  /**
   * Item da bandeja "Esperando alguém" que originou a demanda: "empresa:<domínio>",
   * "carta:<id>", "lote:<nome>" ou "resposta:<id>". Idempotência: no máximo UMA
   * demanda aberta por referência.
   */
  ref?: string;
}

export type AgentActivityKind = "demanda" | "briefing" | "sugestao" | "crm" | "observacao";

/** Prestação de contas do MORK e dos agentes no console (sem PII de e-mail). */
export interface AgentActivity {
  id: string;
  actor: "mork" | "console" | "sistema";
  kind: AgentActivityKind;
  summary: string;
  refs?: {
    demandId?: string;
    dealId?: string;
    campaignSlug?: string;
    contactId?: string;
    replyId?: string;
  };
  at: string;
}

export interface AiBriefing {
  id: string;
  /** YYYY-MM-DD no fuso de envio; 1 por dia, regenerar substitui. */
  dateKey: string;
  generatedAt: string;
  /** E-mail da sessão ou "demo". */
  generatedBy: string;
  /** "claude-sonnet-5" ou "exemplo". */
  model: string;
  /** Texto pt-BR, sem PII. */
  content: string;
  demo?: boolean;
}

/**
 * Documento singleton (id "workspace") na coleção settings. Só apresentação
 * (eyebrow do shell, demo de replicabilidade); JAMAIS alimenta copy, assinatura
 * ou motor de envio (ADR-020).
 */
export interface WorkspaceSettings {
  id: "workspace";
  empresaNome: string;
  operadorNome?: string;
  ofertas: Array<{ anchor: SolutionAnchor; titulo: string; descricao: string }>;
  atualizadoEm: string;
  atualizadoPor?: string;
}

/* ─── Carta única por lead (PRD-PROSPECT §6.2 a §6.5; aditivo: o motor de envio nunca lê esta coleção) ─── */

/** Até 4 toques (PRD-PROSPECT §16, 2026-12-10). Cartas antigas com 3 continuam válidas. */
export type LetterToqueId = "t1" | "t2" | "t3" | "t4";

export interface LetterToque {
  id: LetterToqueId;
  /** Dias ÚTEIS após o toque anterior (t1 = 0; padrão em regras-carta.ts). */
  offsetDays: number;
  assunto: string;
  /** Texto puro, sem assinatura (o motor anexa a oficial). */
  corpo: string;
}

/**
 * Notas do revisor (revisor.ts). As três vão de 0 a 10 e maior é melhor:
 * semelhanca 10 = nada em comum com outra carta do lote, 0 = cópia.
 */
export interface LetterNotas {
  fato: number;
  humanidade: number;
  semelhanca: number;
  /** Achados do lintEmail por toque ("t1 erro cara-de-ia: ..."). */
  lint: string[];
}

/** "draft" passou no revisor e espera a amostra do Luigi; "reprovada" não passou. */
export type LetterStatus = "draft" | "reprovada" | "aprovada" | "enviada";

/**
 * Com que escolhas uma carta foi escrita (PRD-PROSPECT §12, Calibragem). Taxonomia
 * FECHADA: o importador recusa chave ou valor fora desta lista, para que a nota do
 * Luigi vire preferência por atributo sem depender de rótulo livre.
 */
export const LETTER_ATRIBUTOS = {
  abertura: ["observacao", "hipotese", "recado", "pergunta", "prova"],
  tamanho: ["curto", "medio"],
  oferta: ["sistema", "agente-ia", "nova-receita"],
  pedido: ["dois-dias", "pergunta-aberta", "posso-mandar", "interesse"],
  tom: ["direto", "caloroso", "tecnico"],
  prova: ["sem", "case-galpao"],
  apresentacao: ["com", "sem"],
} as const;

export type LetterAtributo = keyof typeof LETTER_ATRIBUTOS;

/** Motivos de um toque do Calibrador. O id é o que fica gravado; o rótulo é só da tela. */
export const MOTIVOS_AVALIACAO = {
  nao_enviaria: [
    { id: "parece-ia", rotulo: "Parece IA" },
    { id: "generico", rotulo: "Genérico" },
    { id: "longo-demais", rotulo: "Longo demais" },
    { id: "oferta-vaga", rotulo: "Oferta vaga" },
    { id: "pedido-fraco", rotulo: "Pedido fraco" },
    { id: "tom-errado", rotulo: "Tom errado" },
    { id: "fato-estranho", rotulo: "Fato estranho" },
  ],
  enviaria: [
    { id: "parece-eu", rotulo: "Parece eu" },
    { id: "especifico", rotulo: "Específico" },
    { id: "curto-na-medida", rotulo: "Curto na medida" },
    { id: "pedido-facil", rotulo: "Pedido fácil" },
    { id: "boa-abertura", rotulo: "Boa abertura" },
  ],
} as const;

export type LetterVeredito = keyof typeof MOTIVOS_AVALIACAO;

/**
 * Quem avalia no Calibrador: nome curto, só letras minúsculas ("luigi", "alicia").
 * Vem da URL (`?avaliador=alicia`); sem ele, vale o Luigi.
 */
export const AVALIADOR_PADRAO = "luigi";
export const AVALIADOR_RE = /^[a-z]{2,20}$/;

/** Uma nota do Calibrador. Não muda o `status` da carta: gosto não é aprovação de envio. */
export interface LetterAvaliacao {
  veredito: LetterVeredito;
  /** Ids de MOTIVOS_AVALIACAO do mesmo veredito. */
  motivos: string[];
  comentario?: string;
  /** "Eu escreveria assim": o t1 reescrito por ele. É o sinal mais rico da calibragem. */
  versaoLuigi?: { assunto: string; corpo: string };
  /**
   * "Eu escreveria assim" dos toques seguintes (t2 a t4), por toque. Só o corpo:
   * o assunto dos follow-ups sai como "Re:" do t1. Ausente = nenhum toque
   * seguinte reescrito (toda nota antiga lê assim). O nome `versaoLuigi` do t1
   * é histórico; aqui a nota já é de quem avalia (`avaliacoes[avaliador]`).
   */
  versoesDosToques?: LetterVersoesDosToques;
  /**
   * Veredito rápido dos toques seguintes (PRD-PROSPECT §14, melhoria 5), dado
   * depois do veredito do t1 e sem motivos. `veredito` e `motivos` continuam
   * sendo só do t1. Ausente = os toques seguintes não foram avaliados.
   */
  toques?: LetterVereditosDosToques;
  em: string;
  /** E-mail da sessão do console. */
  por: string;
}

/**
 * Calibragem por pares (docs/CALIBRAGEM-PARES.md): duas cartas do MESMO lead lado a
 * lado, e o avaliador escolhe uma, ou nenhuma. A escolha é gravada nas DUAS cartas
 * do par, cada uma com o próprio resultado. Não muda o `status`: gosto não é envio.
 */
export type LetterResultadoPar = "venceu" | "perdeu" | "nenhuma";
export type LetterMarcaFrase = "ruim" | "boa";

export interface LetterFraseMarcada {
  /** A frase como está no t1 (assunto ou corpo), sem espaços nas pontas. */
  frase: string;
  marca: LetterMarcaFrase;
}

/**
 * Lápides do Calibrador (calibragem-lapides.ts): quando o avaliador DESFEZ cada tipo de registro (ISO).
 * Serve só à união entre a pasta do Calibrador local e o banco: sem ela, a nota desfeita voltava.
 */
export interface LetterDesfeitas {
  nota?: string;
  escolhas?: string;
  par?: string;
}

export interface LetterEscolhaPar {
  resultado: LetterResultadoPar;
  /** Id da outra carta do par. */
  contra: string;
  /** Lado em que esta carta apareceu na tela: serve para medir viés de posição. */
  lado: "A" | "B";
  /** Frases DESTA carta que o avaliador marcou. */
  frases?: LetterFraseMarcada[];
  /** Comentário livre sobre o par (o mesmo texto nas duas cartas). */
  comentario?: string;
  em: string;
  /** E-mail da sessão do console. */
  por: string;
}

/** Toques que levam veredito rápido no Calibrador (o t1 tem o veredito completo). */
export type LetterToqueSeguinte = Exclude<LetterToqueId, "t1">;
export const TOQUES_SEGUINTES: readonly LetterToqueSeguinte[] = ["t2", "t3", "t4"];
export type LetterVereditosDosToques = Partial<Record<LetterToqueSeguinte, LetterVeredito>>;

/** A reescrita de um toque seguinte: só o corpo (o assunto é o "Re:" do t1). */
export interface LetterVersaoDoToque {
  corpo: string;
}
export type LetterVersoesDosToques = Partial<Record<LetterToqueSeguinte, LetterVersaoDoToque>>;

/** Sequência escrita do zero para UM lead, a partir do dossiê redigido (dossie.ts). */
export interface Letter {
  id: string;
  /** Lote de aprovação por amostra (ex.: "piloto-2026-12-08"). */
  lote: string;
  /** Vínculo por id, nunca por e-mail. */
  contactId: string;
  /** Rótulo do ângulo escolhido (ex.: "S1"). */
  estrategia: string;
  /** O motivo real para escrever para esta pessoa, tirado do dossiê. */
  motivo: string;
  /** Ids de fatos do dossiê que sustentam a carta. */
  fatosUsados: string[];
  toques: LetterToque[];
  notas?: LetterNotas;
  /** 0 a 10. */
  notaFinal?: number;
  status: LetterStatus;
  /** "claude-fable-5-2" na geração por API; "sessao" quando importada de arquivo. */
  model: string;
  /** Hash do dossiê usado na redação: dossiê mudou, carta precisa de nova revisão. */
  dossieHash: string;
  createdAt: string;
  /** Escolhas de redação, só com chaves e valores de LETTER_ATRIBUTOS. */
  atributos?: Record<string, string>;
  /**
   * Calibragem por pares: id do par dentro do lote (ex.: "p01"). Duas cartas do
   * mesmo lote, do mesmo contato e com o mesmo `par` formam o par. Ausente nas
   * cartas de sempre (uma por lead, ou uma por lead e estratégia).
   */
  par?: string;
  /** Rótulo de quem escreveu para a versão dentro do par ("curta", "com-prova"). Nunca aparece na tela. */
  variante?: string;
  /** A escolha de cada avaliador no par (chave = nome, ver AVALIADOR_RE). */
  escolhasPar?: Record<string, LetterEscolhaPar>;
  /**
   * Carta de calibragem, escrita para um lead que JÁ recebeu campanha, só para o
   * Luigi dar nota. NUNCA pode ser enviada: todo caminho de envio precisa passar
   * por `cartaEnviavel`, que devolve false para ela.
   */
  simulada?: boolean;
  /**
   * A nota do Luigi (AVALIADOR_PADRAO). Leitura compatível: continua sendo gravada
   * junto com `avaliacoes.luigi` para quem ainda lê só este campo.
   */
  avaliacao?: LetterAvaliacao;
  /**
   * Uma nota por avaliador (chave = nome, ver AVALIADOR_RE). Carta antiga só tem
   * `avaliacao`: `avaliacoesDe` (calibragem.ts) migra na leitura, sem script de banco.
   */
  avaliacoes?: Record<string, LetterAvaliacao>;
  /** O que cada avaliador desfez, e quando (chave = nome). Ver `LetterDesfeitas`. */
  notasDesfeitas?: Record<string, LetterDesfeitas>;
  /**
   * Mensagem curta para o LinkedIn (até 200 caracteres, sem link, travessão nem
   * emoji), na mesma voz e com o mesmo gatilho do t1: diz que mandou um e-mail.
   * NÃO faz parte do texto aprovado: pode ser gravada depois da aprovação e do
   * envio (`pnpm outbound:cartas linkedin`) sem invalidar nada. O Hoje a mostra
   * na tarefa de toque da carta (toque-previo.ts).
   */
  linkedin?: string;
  /** Aprovação por amostra do lote (lei 1 do MORK): quando e quem deu o "aprovo". */
  aprovadaEm?: string;
  aprovadaPor?: string;
  /**
   * Nota do leitor cético (subagente `critico`, PRD-PROSPECT §13.4). Não muda o
   * `status`: o crítico não aprova nem reprova, só dá nota e sugere reescrita.
   */
  critica?: LetterCritica;
  /**
   * Guia v4: as ideias candidatas (1 a 3, exatamente uma escolhida). Fora do texto
   * aprovado: não entram no hash da crítica nem no da aprovação.
   */
  ideias?: LetterIdeia[];
  /** Guia v4: três assuntos de estilos diferentes (pessoal, curioso, gatilho), para o teste do Calibrador. */
  assuntosAlternativos?: string[];
  /** Escolhas rápidas do Calibrador por avaliador (chave = nome, ver AVALIADOR_RE). */
  escolhasRapidas?: Record<string, LetterEscolhaRapida>;
}

/** Uma ideia candidata do guia v4 (GUIA-VOZ-V4.md, "A ideia"): o NIX escreve três e escolhe uma. */
export interface LetterIdeia {
  /** O que é, em uma frase que um dono entende. */
  oQue: string;
  /** Para quem, dentro da empresa ou entre os clientes dela. */
  paraQuem: string;
  /** Por que agora, ligada ao gatilho do dossiê. */
  porQueAgora: string;
  /** Fator "caramba" de 0 a 10: o dono pensaria "que legal, ninguém tinha me mostrado isso"? */
  caramba: number;
  /** A ideia que a carta conta (exatamente uma por carta). */
  escolhida?: boolean;
}

/**
 * Escolhas de um toque no Calibrador, modo carta única (calibragem-04): qual
 * assunto a pessoa abriria (índice em `assuntosAlternativos`, ou "nenhum") e
 * qual das ideias ela preferiria (índice em `ideias`). Uma por avaliador.
 */
export interface LetterEscolhaRapida {
  assunto?: 0 | 1 | 2 | "nenhum";
  ideia?: number;
  em: string;
  /** E-mail da sessão do console. */
  por: string;
}

/** Rubrica fixa do leitor cético: cada item de 0 a 10, maior é melhor. */
export const RUBRICA_CRITICA = {
  gente: "parece escrito por gente",
  especifico: "específico para esta pessoa",
  fato: "fato confere com o dossiê",
  pedido: "pedido fácil de responder",
  apagaria: "nada que a faria apagar (10 = nada)",
  /** PRD-PROSPECT §16 (2026-12-10). */
  corrido: "o texto se lê em português corrido, com conectivos, e fica claro quem escreve antes do caso?",
  /** Guia v4 (2026-12-11): a ideia é o produto. */
  ideia: "a ideia é específica desta empresa e faria o dono pensar 'caramba, que legal'?",
} as const;

export type ItemDaRubrica = keyof typeof RUBRICA_CRITICA;

/** Itens que entraram depois (`corrido` em 2026-12-10, `ideia` em 2026-12-11): crítica gravada antes deles não os tem. */
export type ItemNovoDaRubrica = "corrido" | "ideia";

/** Rubrica gravada: os itens novos podem faltar em crítica antiga. */
export type RubricaGravada = Record<Exclude<ItemDaRubrica, ItemNovoDaRubrica>, number> &
  Partial<Record<ItemNovoDaRubrica, number>>;

export interface LetterCritica {
  /** Média da rubrica, calculada pelo código (0 a 10, uma casa). */
  nota: number;
  rubrica: RubricaGravada;
  /** O que faria a pessoa apagar o e-mail, em uma frase (vazio se nada). */
  apagaria?: string;
  comentario?: string;
  /** Só quando a nota é menor que 7: toques reescritos pelo crítico (sugestão, não substitui a carta). */
  reescrita?: Array<Pick<LetterToque, "id" | "assunto" | "corpo">>;
  /** Hash do texto criticado: a carta mudou, a crítica deixa de valer. */
  textoHash: string;
  /** Quem criticou ("critico"). */
  por: string;
  em: string;
}

/**
 * Trava de envio da carta única. O envio de carta ainda não existe; quando existir,
 * é esta função que decide. Só sai carta aprovada pelo Luigi e que não seja simulada.
 * A nota do Calibrador (`avaliacao`) não libera nada: quem libera é o `status`.
 */
export function cartaEnviavel(letter: Pick<Letter, "simulada" | "status">): boolean {
  if (letter.simulada === true) return false;
  return letter.status === "aprovada";
}

/* ─── Caixa de respostas lida por IMAP (PRD-PROSPECT §6.6, ADR-029; aditivo: o motor de envio nunca lê estas coleções) ─── */

/**
 * O que o vigia da caixa reconhece numa mensagem ligada a um envio nosso. É uma
 * classificação TÉCNICA, sem IA: o vigia nunca decide se a pessoa tem interesse.
 */
export type InboxTipo = "resposta" | "descadastro" | "ausencia" | "bounce";

/** Rascunho de resposta ao lead, escrito em sessão (agente TAY) ou pelo Luigi. Nunca é enviado sozinho. */
export interface InboxRascunho {
  corpo: string;
  criadoEm: string;
  /** "tay", "mork" ou o e-mail da sessão do console. */
  por: string;
}

/** Desfecho da resposta ao lead (InboxItem.tratamento). */
export interface InboxTratamento {
  como: "enviada" | "gmail" | "nada";
  em: string;
  /** "tay", "mork" ou o e-mail da sessão do console. */
  por: string;
  /** "enviada": o registro de envio da resposta (canal "mailbox", stepId "resposta"). */
  sendId?: string;
}

/**
 * Uma mensagem da caixa que casa com um envio nosso (canal "mailbox"). Mensagem
 * sem relação com envio nosso NUNCA vira documento. Sem e-mail de ninguém aqui:
 * o vínculo é por id de contato, de carta e de envio.
 */
export interface InboxItem {
  id: string;
  contactId: string;
  /** Carta que originou a conversa (todo envio do canal "mailbox" tem). */
  letterId?: string;
  /** Envio nosso a que a mensagem responde (ou o mais recente ao contato, em conversa nova). */
  sendId: string;
  /** Data de chegada na caixa (INTERNALDATE do servidor), ISO. */
  recebidaEm: string;
  assunto: string;
  /**
   * "resposta" e "descadastro": só o que a pessoa escreveu (sem a citação do nosso
   * e-mail e sem assinatura quando dá para cortar com segurança). "ausencia": o
   * texto da resposta automática. "bounce": vazio.
   */
  texto: string;
  /** `Message-ID` da mensagem recebida (com os sinais de menor e maior), em minúsculas. Chave de dedupe e de busca. */
  messageId: string;
  /**
   * O mesmo id COMO VEIO no cabeçalho, gravado só quando difere do normalizado. É o que vai em
   * `In-Reply-To` e `References` da resposta ao lead: o id é sensível a maiúsculas.
   */
  messageIdOriginal?: string;
  tipo: InboxTipo;
  /** Precisa de olho humano: dúvida entre descadastro e resposta comum, ou bounce sem código legível. */
  revisar: boolean;
  /** Vazia até alguém classificar: quem decide interesse é o agente TAY em sessão ou o Luigi, nunca o vigia. */
  classificacao?: ReplyClass;
  /** Quem marcou a classe ("tay", "mork" ou o e-mail da sessão) e quando. */
  classificadaPor?: string;
  classificadaEm?: string;
  rascunho?: InboxRascunho;
  /**
   * Como a resposta ao lead foi resolvida (PRD-PROSPECT §6.6). Ausente = ainda
   * esperando alguém. "enviada": saiu pela caixa na mesma conversa (`sendId`).
   * "gmail": o Luigi respondeu direto no Gmail. "nada": não há o que responder.
   */
  tratamento?: InboxTratamento;
  /** "not_now": dia (YYYY-MM-DD) combinado para retomar o contato. */
  retomarEm?: string;
  /** "ausencia": data de volta (YYYY-MM-DD) quando o texto diz. */
  voltaEm?: string;
  /** "bounce": definitivo (5.x.x) suprime e pára a sequência; temporário (4.x.x) só fica registrado. */
  bounce?: { definitivo: boolean; status?: string };
  registradaEm: string;
}

/** Até onde o vigia já leu uma pasta. UID só vale dentro do mesmo UIDVALIDITY. */
export interface CaixaCursor {
  /** UIDVALIDITY da pasta (vem como bigint do servidor; gravado como texto). */
  uidValidity: string;
  ultimoUid: number;
}

/** Documento singleton (id "caixa") da coleção `caixa`: cursores e saúde do vigia. Sem conteúdo de mensagem. */
export interface CaixaEstado {
  id: "caixa";
  entrada?: CaixaCursor;
  /** Pasta de spam, lida só para achar bounce. */
  spam?: CaixaCursor;
  ultimaLeituraEm?: string;
  /** Mensagens que deram erro ao ler ou classificar (só pasta e UID, para alguém olhar). As 50 mais recentes. */
  falhas?: Array<{ pasta: "entrada" | "spam"; uid: number; em: string }>;
}

/* ─── Pesquisa da empresa (PRD-PROSPECT §14, melhoria 3; aditivo: o motor de envio nunca lê) ─── */

/** De onde veio o fato: o site da empresa, uma notícia sobre ela ou a página da empresa no LinkedIn. */
export type PesquisaFonte = "site" | "noticia" | "linkedin-empresa";

/**
 * Um fato verificável sobre a EMPRESA (nunca sobre uma pessoa), com a página
 * onde está escrito. Coletado por agente em sessão (THAO) e importado por
 * `pnpm outbound:cartas pesquisa gravar`.
 */
export interface PesquisaFato {
  /** Estável por empresa: "site-1", "noticia-2", "linkedin-empresa-1". É o id que a carta cita. */
  id: string;
  fonte: PesquisaFonte;
  /** 1 a 2 frases, em português, sem e-mail, telefone nem link. */
  texto: string;
  /** Página onde o fato está (http/https). Fica no banco para conferência; não vai para o dossiê. */
  url: string;
  /** Data do fato (YYYY-MM-DD ou YYYY-MM), de qualquer fonte: notícia, post da página, newsletter do site. Obrigatória em "noticia". */
  data?: string;
  /**
   * O gancho principal da empresa: o fato que a carta deve usar. No máximo um por
   * empresa. Sem nenhum marcado vale o primeiro fato (convenção dos dados gravados
   * antes deste campo; ver `ganchoDaPesquisa`).
   */
  gancho?: true;
  /** Quando o fato foi coletado (ISO). */
  coletadoEm: string;
}

/** Documento da coleção `pesquisas`: um por empresa, com `id` igual ao domínio normalizado. */
export interface Pesquisa {
  id: string;
  dominio: string;
  empresa: string;
  fatos: PesquisaFato[];
  atualizadoEm: string;
}
