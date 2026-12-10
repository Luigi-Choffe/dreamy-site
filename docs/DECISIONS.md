# Architecture Decision Records — Prospect (Dreamy)

Formato: Decision / Reason / Alternatives / Date / Status. Novas decisões são adicionadas ao final; decisões revertidas recebem status "Superseded by ADR-xxx".

---

# ADR-001

Decision:
Usar Next.js 16 (App Router, Turbopack) + React 19 + TypeScript + Tailwind CSS 4, com pnpm.

Reason:
Stack recomendada pelo PRD (§66). Versões estáveis disponíveis na inicialização (2026-08-17). App Router permite Server Components por padrão, Metadata API, `sitemap.ts`/`robots.ts`, OG images nativas e Route Handlers para o lead.

Alternatives:
Framer (plataforma atual) — não permite a arquitetura de conversão/analytics exigida; Astro — sem necessidade, PRD define Next.js.

Date:
2026-08-17

Status:
Accepted.

---

# ADR-002

Decision:
Fixar TypeScript 5.9.x (não 6.x/7.x) e ESLint 9.x (`eslint-config-next` 16.3).

Reason:
`typescript-eslint` (usado por `eslint-config-next`) declara suporte a `typescript >=4.8.4 <6.1.0`; TS 7 (port nativo) é `latest` no npm mas ainda sem suporte na cadeia de lint. Evita instabilidade sem ganho para o projeto.

Alternatives:
TypeScript 7.0.2 (latest), TypeScript 6.0.3.

Date:
2026-08-17

Status:
Accepted. Reavaliar quando `typescript-eslint` suportar TS ≥ 6.1.

---

# ADR-003

Decision:
Usar `motion` 13.x (`motion/react`) com `LazyMotion` + componentes `m` e features `domAnimation`.

Reason:
Recomendado pelo PRD (§66). O único breaking change de 13.0 (remoção da dependência opcional `@emotion/is-prop-valid`) não afeta o projeto. `LazyMotion` reduz o bundle. Animações do Hero e dos diagramas usam CSS/SVG puro (sem JS) para não pesar no LCP; Motion é usado em reveals/stagger fora da dobra.

Alternatives:
Somente CSS + IntersectionObserver (menor bundle, mais código manual); GSAP (licença/peso).

Date:
2026-08-17

Status:
Superseded by ADR-016 (Motion removido da V1: reveals em CSS + IntersectionObserver; Hero e diagramas já eram SVG/CSS).

---

# ADR-004

Decision:
Tipografia: **Instrument Sans** (família principal — texto/UI) + **Urbanist** (família secundária — display/títulos), ambas via `next/font/google` (self-hosted no build, subset latin, `display: swap`).

Reason:
Não existe arquivo/licença de "tipografia oficial Dreamy" nos assets. O site atual usa Urbanist para títulos (personalidade visual a preservar, PRD §55) e Instrument Sans consta entre as fontes já usadas. Ambas são open-source (OFL). Instrument Sans é neutra, legível em 16–18 px e evita o aspecto de "template de startup de IA" associado à Geist (sugerida pelo PRD como fallback). Satoshi (body atual) não é open-source nem hospedada no Google Fonts. Máximo de duas famílias, conforme PRD §57; troca centralizada em `src/styles/fonts.ts`.

Alternatives:
Geist única família (sugestão do PRD); Urbanist única família; Urbanist + Satoshi (self-host, licença Fontshare).

Date:
2026-08-17

Status:
Accepted. Se a Dreamy fornecer tipografia oficial licenciada, substituir em `src/styles/fonts.ts`.

---

# ADR-005

Decision:
`--brand-primary: #46EB7E`. Gradiente do símbolo `#41E97A → #6BFA9C`. Base escura `#0B0B0C` / superfícies `#131316`–`#1B1B1F` / off-white `#F7F8F8`.

Reason:
PRD §56 proíbe adivinhar o verde. `#46EB7E` é simultaneamente o token de cor do site Framer atual e a segunda cor exata mais frequente no PNG do logo oficial (`DREAMY_INST_v2.pptx` → `image2.png`; a mais frequente é `#41E97A`, um passo mais escuro no mesmo gradiente). Detalhes em `docs/AUDIT-SITE-ATUAL.md`. Contraste do verde sobre `#0B0B0C` ≈ 12,7:1 (texto e botões com texto escuro aprovados em AA/AAA). Sobre fundos claros o verde não passa AA → não usar verde como texto em superfície clara.

Alternatives:
`#1ED760` (verde escuro do deck), `#41E97A`.

Date:
2026-08-17

Status:
Accepted.

---

# ADR-006

Decision:
Logo em `public/brand/` a partir dos PNGs oficiais (horizontal e símbolo), otimizados; wordmark para fundo escuro renderizado a partir do PNG oficial com inversão do wordmark cinza (`#333333`) para off-white via processamento de imagem sem alterar o símbolo. Solicitar SVG oficial.

Reason:
Não há SVG nem versão para fundo escuro nos assets. Redesenhar o logo seria inventar identidade. Inverter apenas a luminância do wordmark preserva a forma oficial.

Alternatives:
Wordmark como texto HTML (fonte diferente da oficial), aguardar SVG (bloquearia o header).

Date:
2026-08-17

Status:
Accepted (provisório até SVG oficial).

---

# ADR-007

Decision:
Conteúdo em V1: soluções como objetos TypeScript tipados; cases e insights em MDX (frontmatter validado com Zod, renderizado com `next-mdx-remote/rsc`); copy das páginas em `src/content/*.ts`; sem CMS.

Reason:
PRD §84 (MDX + Git; não adicionar CMS "para dizer que existe"). Volume inicial pequeno. Schemas Zod garantem `approved`/`status` e permitem migração para Sanity/Contentful/Payload trocando apenas os loaders (`src/lib/content`).

Alternatives:
Headless CMS já na V1; Contentlayer (descontinuado); `@next/mdx` com imports estáticos.

Date:
2026-08-17

Status:
Accepted.

---

# ADR-008

Decision:
Gates de publicação: `/cases` e a seção de cases da Home só existem com ≥ 1 case `approved: true`; `/insights` só com ≥ 3 insights `status: published`; seção de prova só com métricas `verified` ou logos `authorized`. Rotas ocultas retornam 404 e ficam fora do sitemap e da navegação.

Reason:
PRD §13, §17, §18, §33, §83: nunca lançar seção vazia nem conteúdo fictício. Hoje não há conteúdo aprovado.

Alternatives:
Páginas com "em breve" (placeholder — proibido pelo PRD).

Date:
2026-08-17

Status:
Accepted.

---

# ADR-009

Decision:
Analytics exclusivamente via GTM, com Consent Mode v2 padrão `denied`, banner de consentimento próprio (necessário/analytics/marketing) e `page_view` disparado pelo app em toda navegação. GA4/Meta/LinkedIn configurados dentro do GTM (documentado em `docs/TRACKING.md`).

Reason:
PRD §43–§45, §72–§73. Evita instalação dupla de GA4, mantém PII fora das tags e permite trocar/adicionar tags sem deploy. `page_view` manual evita duplicidade e cobre navegação SPA.

Alternatives:
`@next/third-parties` (não controla consent default antes do carregamento); CMP de terceiros (dependência/custo).

Date:
2026-08-17

Status:
Accepted.

---

# ADR-010

Decision:
Sem `proxy.ts`/middleware em V1. Headers de segurança e redirects em `next.config.ts`; CSP em `Report-Only` por padrão, `enforce` via `CSP_ENFORCE=true`.

Reason:
Manter todas as páginas 100% estáticas (PRD §68). CSP com nonce exigiria renderização dinâmica. PRD §76 pede testar CSP antes do enforcement definitivo.

Alternatives:
CSP com nonce via `proxy.ts` (páginas dinâmicas).

Date:
2026-08-17

Status:
Accepted.

---

# ADR-011

Decision:
Lead pipeline: Route Handler `POST /api/leads` → validação Zod → `LeadService` com adapters `CRMProvider` (`webhook` | `none`), `NotificationProvider` (`resend` via REST/fetch | `none`), `SchedulingProvider` (URL configurável), `LeadStore` (log). Rate limit e idempotência in-memory com interfaces trocáveis. Turnstile opcional por env.

Reason:
PRD §41–§42, §75. Sem SDKs para reduzir dependências; provedores trocáveis por env sem alterar o formulário. Falha do CRM é erro observável; falha de e-mail não destrói lead entregue ao CRM.

Alternatives:
Server Actions (menos controle de status HTTP/idempotência), SDK do CRM específico.

Date:
2026-08-17

Status:
Accepted. Atualização 2026-08-18: adapters `createKvRateLimiter` / `createKvIdempotencyStore` (Redis via REST — Upstash/Vercel Marketplace, sem SDK) entram automaticamente quando `KV_REST_API_URL/TOKEN` (ou `UPSTASH_REDIS_REST_*`) existem; falha do store é fail-open (lead nunca é bloqueado/perdido por indisponibilidade do Redis). Sem as variáveis, memória por instância.

---

# ADR-012

Decision:
OG images geradas no build com `ImageResponse` (`opengraph-image.tsx`) e fonte Urbanist local (`src/assets/fonts`), com fallback estático em `public/brand/og-default.png`.

Reason:
PRD §47 exige OG em todas as páginas; geração nativa mantém consistência de marca sem ferramenta externa.

Alternatives:
Uma única imagem estática para todas as páginas.

Date:
2026-08-17

Status:
Accepted.

---

# ADR-013

Decision:
Números de contato/jurídicos: apenas o WhatsApp `+55 11 94879-3233` entra como padrão configurável (já público no site atual e no deck institucional); CNPJ, razão social, e-mail e endereço ficam vazios (`null`) e as UIs os omitem até serem preenchidos em `src/config/site.ts`.

Reason:
PRD §109 (não inventar valores) e §2 (não inventar informações comerciais). O WhatsApp é dado público existente, não inventado, mas deve ser confirmado antes do lançamento.

Alternatives:
Placeholder visível (proibido).

Date:
2026-08-17

Status:
Accepted.

---

# ADR-014

Decision:
Base visual clara (off-white `#F7F8F8` + quase preto `#0B0B0C` + verde `#46EB7E`) com **seções escuras deliberadas** (Soluções, Fit, CTA final, Footer, blocos de mensagem) via `data-theme="dark"`. Tokens semânticos permitem inverter o site inteiro para tema escuro alterando um atributo no `<html>`.

Reason:
PRD §56 define a base "quase preto + off-white + verde" e §55 pede preservar o "contraste escuro" e a personalidade do site atual — que é claro, com blocos escuros. Tema 100% escuro aproximaria o site do "template genérico de startup de IA" (proibido em §2/§54); o público (fundadores/diretores não técnicos) lê melhor em base clara. A alternância clara/escura cria o ritmo visual pedido em §59.

Alternatives:
Site 100% escuro; site 100% claro sem seções escuras.

Date:
2026-08-17

Status:
Accepted — **decisão a confirmar com a Dreamy** (troca é trivial: `data-theme="dark"` no `<html>` + ajuste do Hero).

---

# ADR-015

Decision:
Schema do lead em `zod/mini` (tree-shakeable) com `z.config({ jitless: true })`; schemas de conteúdo (server-only) permanecem em `zod` clássico.

Reason:
O bundle clássico do Zod (~309 KB / 75 KB gzip) entrava inteiro na página de contato; `zod/mini` reduz o chunk do formulário para ~62 KB total. O modo JIT do Zod 4 usa `new Function`, violando a CSP sem `'unsafe-eval'` (PRD §76); `jitless` resolve.

Alternatives:
Validador manual duplicado (risco de divergência client/server); manter Zod clássico com `'unsafe-eval'` na CSP (pior segurança).

Date:
2026-08-18

Status:
Accepted.

---

# ADR-016

Decision:
Sem biblioteca de animação em V1. Reveals com IntersectionObserver + transições CSS (`data-reveal`), Hero e diagramas com SVG/CSS puro; conteúdo servido sempre visível (sem JS nada fica oculto).

Reason:
PRD §71 ("não carregar bibliotecas enormes para uma animação") e §60. Motion adicionava ~30 KB gzip e deixava o conteúdo com `opacity:0` no HTML servido (invisível se a hidratação falhar). A abordagem CSS protege o LCP (elementos já visíveis na carga não animam) e mantém `prefers-reduced-motion`.

Alternatives:
Motion com `LazyMotion` (ADR-003).

Date:
2026-08-18

Status:
Accepted. Reintroduzir Motion apenas se surgir animação que justifique (ex.: line drawing orquestrado por scroll).

---

# ADR-017

Decision:
Modo "produção" (indexação liberada, sitemap com URLs, sem `X-Robots-Tag: noindex`, HSTS) é opt-in explícito via `NEXT_PUBLIC_SITE_ENV=production`. Não é inferido de `VERCEL_ENV`.

Reason:
Na Vercel, o deploy da branch `main` roda com `VERCEL_ENV=production` mesmo servido só em `*.vercel.app`. Inferir produção daí deixaria o site novo indexável antes da migração de domínio (PRD §53, §108), duplicando conteúdo do site atual. Com opt-in explícito, o go-live é um passo consciente da checklist (`docs/LAUNCH-CHECKLIST.md`).

Alternatives:
Inferir de `VERCEL_ENV` (risco de indexação precoce); checar host em runtime (não cobre `robots.txt`/`sitemap` estáticos e complica o build).

Date:
2026-08-18

Status:
Accepted.

---

# ADR-018

Decision:
Passo de design "Apple × Spotify" (2026-08-18), a pedido da Dreamy, mantendo copy do PRD intacta:

- **Assinatura**: o hero é um "sistema vivo" derivado do símbolo da marca — os três discos translúcidos do logo atrás do núcleo, órbita pontilhada com brilho percorrendo o anel, conectores com pacotes de luz fluindo (entradas → empresa → IA/receita), pulso lento no núcleo; nós com ícones em pílulas. Mesmo vocabulário no `HubDiagram` (agente + integrações) e no `AmbientDiscs` da faixa de CTA. Tudo SVG + CSS (sem JS, sem lib), `prefers-reduced-motion` respeitado; animações contínuas começam depois do primeiro paint (LCP protegido) e sem filtros SVG/backdrop-blur sobre camadas animadas.
- **Diagramas de fluxo** (`FlowDiagram`): vertical vira "rail" (marcadores centrados numa linha contínua, rótulos alinhados à esquerda, último passo em pílula verde; `numbered` para o diagnóstico); horizontal vira pílulas ligadas por fio fino. Substitui as setas/chips desalinhados.
- **Cards de solução**: cada card é item de `grid-rows-subgrid` (meta · título · diagrama · CTA) — diagramas começam na mesma altura e CTAs terminam alinhados; painel do diagrama centralizado; brilho suave no hover.
- **Tipografia/tokens**: display 38→72 px (≈65 px em 1440), tracking −0.032em, leading 1; `--shadow-glow-soft`; `surface-sheen` (realce superior sutil só em superfícies escuras); botão primário com hover scale 1.02 + glow.
- `Reveal` remove o atributo após a entrada (o elemento volta às próprias transições de hover).

Reason:
O usuário pediu um "tapa de design" (referência: precisão da Apple + energia/pílulas/verde da Spotify, combinando com o logo) antes de hospedar; os gráficos do hero eram genéricos e os campos dos cards ficavam desalinhados. A linguagem visual passa a vir do próprio símbolo da Dreamy (discos sobrepostos), o que a torna própria e não templável.

Alternatives:
Biblioteca de animação (ADR-016 mantém sem lib); grid faint no fundo do hero (removido — default genérico); `content-visibility: auto` nas seções (testado, sem ganho de LCP e com risco de salto na barra de rolagem — descartado).

Date:
2026-08-18

Status:
Accepted. Lighthouse mobile home ≥ 94–95 (LCP simulado ~3,0 s vs baseline medida nas mesmas condições 3,1–3,6 s); e2e 56 passed; axe limpo.

---

# ADR-019

Decision:
V1 do Dreamy Outbound opera 100% local: store em arquivos JSON (`.outbound/`, gitignored, escrita atômica) e sincronização de eventos por polling da API do Resend (`GET /emails/:id`), sem banco de dados e sem webhooks até a fase de deploy. Interfaces (`OutboundStore`, `ResendClient`) isolam a troca futura por Postgres + webhooks (PRD-EMAIL-OUTBOUND §22, fases de produção).

Reason:
O usuário quer operar assim que entregar a lista, sem provisionar infra externa (Vercel ainda sem projeto; Neon exigiria conta). Os volumes da rampa (15–80 envios/dia, PRD-EMAIL-OUTBOUND §17) cabem com folga em arquivos JSON; o polling cobre delivered/bounced/complained/opened/clicked sem URL pública.

Alternatives:
Postgres gerenciado (Neon/Vercel — exige conta + deploy antes do primeiro envio); Upstash Redis (inadequado para consultas analíticas); SQLite (`better-sqlite3` = dependência nativa nova; `node:sqlite` experimental).

Date:
2026-08-27

Status:
Accepted. Superseded parcialmente por ADR-023 (2026-08-29): Postgres passa a ser a fonte de verdade quando `OUTBOUND_DATABASE_URL` existe; o store em arquivos permanece para dev/demo. Polling de eventos continua até a fase de webhooks (PRD-EMAIL-OUTBOUND §29.3).

---

# ADR-020

Decision:
Automação armada: após (a) aprovação de copy por campanha (`outbound:campaign approve --confirm`, com lint bloqueante) e (b) arming explícito único do usuário (`outbound:arm arm --confirm`, registrado no store), `outbound:auto` (tarefa agendada local, dias úteis 09:05) dispara e-mails reais sem confirmação por envio. Emenda o protocolo do PRD-EMAIL-OUTBOUND §20 (que previa confirmação por disparo), a pedido explícito do usuário (2026-08-27).

Reason:
O usuário pediu operação automática ("eu só envio a lista"). As salvaguardas que permanecem são estruturais, não processuais: rampa/caps e janela aplicados pelo motor, lint de copy bloqueante, verificação de lista obrigatória (override só com `--assume-ok --confirm`), supressão checada a cada plano, e circuit breaker automático (bounce ≥ 3% pausa a campanha; 1 complaint pausa tudo; religar exige `reset-breaker --confirm` humano).

Alternatives:
Confirmação por disparo (fluxo original do PRD §20 — rejeitado pelo usuário); envio via cron remoto (não há deploy).

Date:
2026-08-27

Status:
Accepted.

---

# ADR-021

Decision:
Descadastro na V1 local: opt-out por resposta (processado no dia com `outbound:reply --suppress`, supressão global permanente) + header `List-Unsubscribe: <mailto:...>` em todo envio. One-click RFC 8058 (endpoint HTTPS + `List-Unsubscribe-Post`) fica obrigatório na fase de deploy — antes de escalar além da rampa.

Reason:
Sem URL pública não existe endpoint HTTPS. Abaixo de 5.000 msgs/dia o one-click não é exigido por Gmail/Yahoo; a LGPD exige opt-out fácil e honrado — atendido por resposta + supressão permanente + parada imediata da sequência. O e-mail final da sequência carrega linha humana de opt-out.

Alternatives:
Esperar o deploy para começar (atrasa o objetivo); serviço externo de unsubscribe (dependência e domínio de terceiros em cold e-mail).

Date:
2026-08-27

Status:
Accepted. Superseder parcial planejado: one-click HTTPS na fase de produção.

---

# ADR-022

Decision:
Parsers próprios de CSV (RFC 4180, autodetecção `,`/`;`) e XLSX (ZIP + `node:zlib`, sharedStrings/inlineStr) em `src/lib/outbound/parse.ts`, zero dependências novas. Fallback documentado: exportar CSV do Clay se um `.xlsx` específico não parsear (o parser falha com mensagem orientando isso).

Reason:
Cultura do repo (ADR-007/011): dependência nova só com justificativa forte. `exceljs`/`xlsx` trazem árvore grande para ler uma planilha tabular simples; o formato exportado pelo Clay/Excel é previsível e os testes cobrem stored/deflate, entidades e colunas puladas.

Alternatives:
`exceljs` (pesado), `xlsx`/SheetJS (histórico de CVEs, licenciamento da versão OSS), exigir só CSV (atrito para o usuário, que recebe .xlsx).

Date:
2026-08-27

Status:
Accepted.

---

# ADR-023

Decision:
Persistência do outbound em Postgres gerenciado (Neon, criado pela aba Storage do projeto Vercel — integração Marketplace, free tier), acessado com `@neondatabase/serverless` pela env `OUTBOUND_DATABASE_URL` (connection string POOLED). `openStore()` escolhe o adapter pela presença da env: com ela, `store-pg.ts` (tabelas `outbound_documents`, `outbound_events`, `outbound_state`, `outbound_locks` — coleções como documentos JSON, eventos append-only, estado armed/breaker e lock de operação no próprio banco); sem ela, o store em arquivos (`.outbound/`) continua valendo — dev, demo e fallback. Comandos: `pnpm outbound:db migrate` (cria/confirma tabelas, idempotente), `push [--confirm]` (copia o store local para o banco, uma vez; recusa sobrescrever banco com dados sem `--confirm`), `pull [--dir]` (backup banco → JSON), `status` (contagens). Testes do adapter rodam com Postgres embutido (`@electric-sql/pglite`, devDependency). CLIs locais (incluindo a tarefa agendada) e o console na Vercel apontam para o MESMO banco.

Reason:
O pivô de 2026-08-29 (PRD-EMAIL-OUTBOUND §29) transforma o console num serviço hospedado com acesso do time — arquivos locais não são compartilháveis nem persistem em serverless. Neon pela Storage da Vercel dispensa conta/billing separados e injeta a conexão no projeto; o driver serverless fala HTTP/WebSocket (funciona em funções de curta duração, sem pool próprio) e a string pooled (PgBouncer) absorve conexões simultâneas de console + CLIs. Modelo documento-por-coleção preserva os tipos e chamadores do store em arquivos (ADR-019) — zero mudança de modelo de dados. Manter o store em arquivos preserva `pnpm dev`/demo sem banco e o caminho de saída (`pull`). pglite dá testes reais de SQL sem Docker nem serviço externo no CI. Duas dependências novas, ambas justificadas (ADR-011: dependência só com motivo forte).

Alternatives:
Continuar em arquivos + Vercel Blob (sem transações nem consultas; concorrência console × CLI); Upstash Redis (já rejeitado no ADR-019 — sem consultas analíticas); Supabase (segunda plataforma/conta; auth própria redundante); SQLite/Turso (fora da Storage da Vercel, driver extra); ORM (Drizzle/Prisma — camada a mais para meia dúzia de tabelas; SQL versionado é suficiente); testes contra Neon real (segredo no CI, lento, flaky).

Date:
2026-08-29

Status:
Accepted. Supersede parcialmente ADR-019: o banco é a fonte de verdade quando `OUTBOUND_DATABASE_URL` existe; o store em arquivos permanece para dev/demo.

---

# ADR-024

Decision:
Autenticação do console hospedado por **link mágico**: `/interno/login` recebe um e-mail; se estiver na allowlist `OUTBOUND_TEAM_EMAILS` (separada por vírgulas), o app envia pelo Resend (mesma conta do outbound) um link assinado e de validade curta para `/api/outbound/auth/callback`, que grava um cookie de sessão assinado com HMAC (`OUTBOUND_SESSION_SECRET`; HttpOnly, Secure, SameSite=Lax; 30 dias). Guard em `src/proxy.ts` sobre `/interno/*` e `/api/outbound/*` (exceto as rotas de auth); `/interno/logout` encerra a sessão. `OUTBOUND_APP_URL` define a base dos links; `OUTBOUND_AUTH_DISABLED=true` desliga o guard somente fora de produção (dev/testes). Sem provedor externo, sem senha, sem tabela de usuários: estar na allowlist é o cadastro. Revogação: remover da allowlist (+ trocar `OUTBOUND_SESSION_SECRET` para derrubar sessões vivas) e redeploy.

Reason:
O time precisa entrar por e-mail sem conta em serviço nenhum, e o projeto Vercel é Hobby (um membro; sem convite de membros): a **Vercel Authentication** (Deployment Protection) só aceita membros da Vercel, não serve ao time e já fora rejeitada como mecanismo primário no PRD-EMAIL-OUTBOUND §16 por bloquear rotas públicas futuras (webhook, descadastro). A **senha compartilhada** proposta no PRD §16/§19 (`OUTBOUND_DASHBOARD_PASSWORD`) não identifica quem fez cada ação (as Server Actions mutam PII), vaza por chat e exige rotação coletiva. Um provedor de identidade (Auth.js/Clerk/Auth0) adicionaria dependência, conta e configuração para um time de poucas pessoas. O link mágico reaproveita o Resend já presente (domínio `bedreamy.com.br` verificado) e a assinatura HMAC é nativa (sem dependência). Reverte de forma delimitada o ADR-010 ("sem proxy.ts"): o matcher cobre apenas `/interno/*` e `/api/outbound/*`; as páginas do site continuam estáticas e fora do guard.

Alternatives:
Vercel Authentication/Deployment Protection (exige membros Vercel/plano; bloquearia webhooks); senha única de time em env (PRD §16 — sem identidade individual, rotação coletiva); Auth.js/Clerk/Auth0 (dependência e conta externas para 2–3 usuários); Basic Auth (sem logout, credenciais em cada request, mesma fraqueza da senha única); Cloudflare Access (proxy de terceiro na frente da Vercel, outro painel).

Date:
2026-08-29

Status:
Accepted. Emenda parcialmente ADR-010 (escopo do guard) e substitui a proposta de auth do PRD-EMAIL-OUTBOUND §16 / §19 item 4.
---

# ADR-025

Decision:
CRM piloto por cima do outbound (PRD-EMAIL-OUTBOUND §29): sete coleções ADITIVAS no store duplo (`deals`, `notes`, `tasks`, `demands`, `agentActivities`, `briefings`, `settings` — arquivo e Postgres via `outbound_documents`, zero DDL). Pipeline com 8 estágios: "novo/contatado/respondeu" derivados do outbound por `reconcileDeals` (puro, idempotente, forward-only, jamais escreve nas coleções do motor); de "reuniao_marcada" em diante o movimento é humano (`applyStageMove`, piso no `autoStage`, motivo obrigatório em perdido, data obrigatória em reunião). Reunião NÃO é entidade: é estágio com `stageHistory` append-only, que alimenta a métrica norte (geradas/realizadas). Tarefas e notas append-only, com a regra do interessado (`ensureFollowUpTask` na mesma transação do reply). Fila de demandas console → CLI (`outbound:demandas`; transições validadas em `demands-core.ts`, resolução obrigatória em concluída/recusada, cancelamento só de pendente). IA por fetch direto (`claude-sonnet-5`, `OUTBOUND_ANTHROPIC_API_KEY`; 503 sem chave; demo com conteúdo simulado rotulado) com gate humano absoluto — nunca envia, nunca grava classificação, nunca move estágio — e prompts sem PII (`redactEmails`; só agregados, primeiro nome, cargo, indústria). `WorkspaceSettings` singleton de APRESENTAÇÃO (nunca alimenta copy, assinatura ou motor). Time de subagentes em `.claude/agents/` (verbo=copy, garimpo=leads/ICP, trato=respostas/CRM, forja=plataforma; teto de 5 — 5ª vaga MIRA reservada; demissão só com autorização do Luigi).

Reason:
Ordem do Luigi (2026-08-30): a plataforma é o piloto do CRM que a Dreamy vende; o MORK é o produto e a validação é ser vendido a outro cliente. O desenho protege o que já opera (1º disparo real 2026-08-31: motor de envio intocado, tudo aditivo), preserva os gates do ADR-020 (armar/disparar/aprovar só na CLI, com humano) e torna cada automação derivável e reversível (reconcile idempotente, históricos append-only, IA só sugere).

Alternatives:
CRM externo (Pipedrive/HubSpot — PII fora de casa e integração maior que o piloto); coleção Meeting separada (duplicaria o stageHistory); SDK da Anthropic (dependência desnecessária para um fetch); IA com autonomia de escrita (violaria o gate humano e o controle de PII); tabelas Postgres dedicadas por coleção (DDL e migrações sem ganho no volume atual).

Date:
2026-08-30

Status:
Accepted. Complementa ADR-019/023 (mesmas garantias de store para as coleções novas) e preserva integralmente ADR-020.

---

# ADR-026

Decision:
Carta única por lead (PRD-PROSPECT §6.2 a §6.5, fase 2): para a REDAÇÃO de cada carta, um **dossiê redigido** do lead é enviado à API da Anthropic (modelo `claude-fable-5-2`, chave `OUTBOUND_ANTHROPIC_API_KEY`, fetch direto com saída estruturada validada por zod). O dossiê (`src/lib/outbound/dossie.ts`) leva: primeiro nome, cargo, empresa, primeiros nomes dos colegas da mesma empresa e os fatos tirados do enriquecimento do Clay (headline, "Sobre", resumo do perfil, cidade e estado, descrição, setor, porte e local da empresa, notas de enriquecimento), cada fato com o campo de origem. O dossiê NÃO leva, por construção: e-mail, telefone, URL (inclusive a do LinkedIn) e sobrenome do contato. A redação roda antes de o fato existir e `carta.ts` só aceita o tipo `Dossie`, nunca `Contact`: não há parâmetro por onde o contato cru chegue ao prompt. Sem a chave da Anthropic não há carta (erro claro; a OpenAI nunca recebe dossiê). Recusa do modelo, resposta cortada e JSON fora do formato viram erro, nunca carta. O repasse da Anthropic para outro modelo dela em caso de recusa (`fallbacks`) fica desligado por padrão, porque a ordem é carta escrita pelo Fable 5.2. Toda carta passa pelo revisor determinístico (`revisor.ts`: fato, humanidade, semelhança de até 35% no lote, abertura nunca repetida entre colegas, lint de e-mail) e fica gravada com a nota na coleção aditiva `letters` (store duplo, `outbound_documents`, zero DDL). Nada disto envia e-mail: o caminho de envio e os gates do ADR-020 ficam intocados, e carta em "draft" espera a aprovação por amostra (PRD-PROSPECT §6.5).

Reason:
O molde com uma frase variável rendeu 1.444 envios, 2 respostas e 0 reuniões (PRD-PROSPECT §2 e §3). Escrever do zero para cada pessoa exige que o modelo leia o que o perfil dela diz; os agregados que o ADR-025 deixa sair (primeiro nome, cargo, indústria) são exatamente o "fato de crachá" que o diagnóstico aponta como defeito. O dossiê com fonte por fato é também o que permite ao revisor barrar afirmação inventada.

Trade-off frente à regra de `ai.ts` ("PII nunca sai", ADR-025):
A regra antiga continua valendo, sem mudança, para briefing, triagem de resposta e chat do console. Para a carta ela é relaxada de forma delimitada, e o custo é real: (1) o que sai é dado pessoal de fonte profissional pública (perfil do LinkedIn, via Clay), e primeiro nome mais cargo mais empresa mais o texto do "Sobre" podem identificar a pessoa mesmo sem sobrenome; (2) a Anthropic passa a ser operadora desse dado, e segundo a documentação da API o Fable 5.2 exige retenção de dados de 30 dias na conta e não é oferecido com retenção zero; (3) a redação é por padrão (e-mail, telefone, URL, sobrenome do contato) e não enxerga o que a própria pessoa escreveu no "Sobre" sobre terceiros ou sobre a vida pessoal. O que mitiga: o dado mínimo necessário para a tarefa, nenhum identificador de contato direto, um único operador, e o registro em `Letter.fatosUsados` e `Letter.dossieHash` do que foi usado em cada carta. A base legal do outbound (legítimo interesse, PRD-EMAIL-OUTBOUND §18) precisa cobrir este tratamento; a origem declarada do dado (`ImportBatch.origin`) continua sendo a mesma.

Alternatives:
Manter "PII nunca sai" e mandar só agregados (é o molde atual, com o resultado medido); escrever as cartas só dentro de uma sessão aberta do Claude e importar o arquivo (`outbound:cartas importar`, que é o que o piloto usa enquanto não há chave: funciona, mas não roda no ciclo automático e o dado sai do mesmo jeito); mandar o contato inteiro (mais dado do que a tarefa pede); usar a chave da OpenAI que já existe (segundo operador para o mesmo dado, e a ordem é Fable 5.2); modelo local (sem a qualidade de texto que motivou a mudança).

Date:
2026-12-08

Status:
Accepted. Confirmado pelo Luigi em 2026-12-08 ("eu aprovo os dois"). Rota principal de redação, por decisão dele no mesmo dia: as cartas são escritas por agentes dentro da sessão aberta do Claude neste Mac (tokens do plano, sem custo de API) e entram pelo `outbound:cartas importar`; a geração por API (`OUTBOUND_ANTHROPIC_API_KEY`) fica como caminho opcional, sem chave configurada. O dado tratado é o mesmo dossiê redigido nas duas rotas. Emenda o ADR-025 só no ponto da regra de PII e só para a carta. Quanto ao ADR-020: armar a automação continua sendo do Luigi; a aprovação de copy por campanha dá lugar à aprovação do guia de voz mais uma amostra por lote (lei 1 do MORK, atualizada na mesma data).

---

# ADR-027

Decision:
Dependência nova: `nodemailer` (`^10.6.4`, instalada a 10.6.4, licença MIT-0, zero dependências transitivas, sem script de instalação, tipos TypeScript próprios, por isso sem `@types/nodemailer`). É o único cliente SMTP do projeto e só é importado em `src/lib/outbound/mailbox.ts`, atrás da interface `MailChannel { send(msg); verify() }`: o plano e a execução de envio (`cartas-envio.ts`) não conhecem a biblioteca, e os testes trocam o transporte por um falso (`streamTransport` do próprio nodemailer para conferir os cabeçalhos, e um `MailChannel` de mentira para o resto). O transporte é criado com acesso a arquivo e a URL desligado (`disableFileAccess`, `disableUrlAccess`), TLS direto na porta 465 e STARTTLS obrigatório em qualquer outra porta, e tempos limite de conexão, saudação e socket. A versão 10.6.5 saiu no mesmo dia da instalação e ficou de fora pela trava de idade mínima de publicação do pnpm.

Reason:
A regra da casa é zero dependência nova sem ordem; a ordem veio com a decisão do Luigi de enviar pela caixa própria (ADR-028). O Node não tem cliente SMTP. Fazer com API nativa (`node:tls`) significaria escrever e manter à mão: o diálogo SMTP (EHLO, respostas de várias linhas, AUTH, MAIL FROM, RCPT TO, DATA com escape de ponto no começo de linha), a subida para TLS sem cair para texto claro, a montagem MIME (multipart/alternative, quoted-printable, assunto e nome com acento em palavra codificada da RFC 2047, dobra de cabeçalho), a defesa contra injeção de cabeçalho e a classificação de erro (o que foi recusado e o que ficou incerto). Cada um desses pontos, errado, vira mensagem malformada (sinal de spam justamente no canal em que a mensagem tem de parecer de uma pessoa), senha de app trafegando em claro, ou um destinatário extra injetado pelo assunto. É código de protocolo e de segurança que uma biblioteca madura e sem dependências resolve melhor do que nós.

Alternatives:
Cliente SMTP próprio sobre `node:tls` (os riscos acima, sem ganho); API do Gmail por `fetch`, sem dependência (exige projeto no Google Cloud, tela de consentimento, OAuth com token de atualização guardado e renovado, e ainda assim a mensagem RFC 5322 teria de ser montada à mão, porque a API recebe o texto cru; fica como caminho se o Google desligar a senha de app); `emailjs` e `smtp-client` (comunidade e manutenção menores para o mesmo papel); chamar `curl smtp://` ou `msmtp` por processo filho (senha em argumento ou em mais um arquivo de configuração, MIME à mão); manter o Resend (proibido pela política do provedor, ADR-028).

Risco assumido:
Cadeia de suprimentos de um pacote a mais (mitigado por zero dependências transitivas, versão travada no lockfile e uso isolado em um módulo). O separador MIME que o nodemailer gera (`--_NmP-...`) identifica a biblioteca para quem abrir o código-fonte da mensagem; quem lê o e-mail não vê, filtro pode ver. A data sai em UTC (`+0000`), como em vários clientes; não é ajustada.

Date:
2026-12-08

Status:
Accepted. Ordem do Luigi de 2026-12-08, repassada pelo MORK na tarefa da fase 2b. Não muda nenhuma outra regra de dependência.

---

# ADR-028

Decision:
Canal de envio: caixa própria no lugar do Resend. As cartas únicas (coleção `letters`) saem da caixa real do Luigi no Google Workspace (domínio bedreamy.com.br), por SMTP autenticado com senha de app (`smtp.gmail.com:465`), e não por provedor de disparo. Peças: `src/lib/outbound/mailbox.ts` (canal, mensagem, tradução de erro), `src/lib/outbound/cartas-envio.ts` (plano puro e execução), `src/lib/outbound/cartas-aprovacao.ts` (aprovação por amostra), CLIs `pnpm outbound:cartas aprovar|enviar|pendentes` e `pnpm outbound:mailbox setup|test|status`.

- **Mensagem de uma pessoa.** Texto puro mais o HTML mínimo e a assinatura oficial que a casa já usa (`textToMinimalHtml`, `signature.ts`). Cabeçalhos: From, To, Subject, Message-ID, Date, MIME-Version e Content-Type; em follow-up, In-Reply-To e References. Fica de fora o que o envio pelo Resend punha: `List-Unsubscribe` (marca a mensagem como lista), `X-Entity-Ref-ID` (servia para o Gmail NÃO agrupar; aqui o follow-up tem de agrupar), as tags de campanha, contato e passo, e `Reply-To` (a resposta volta para a própria caixa). Sem pixel e sem link de rastreio.
- **Conversa.** O `Message-ID` é gerado por nós no domínio do remetente e gravado no registro de envio ANTES do SMTP. O t2 e o t3 saem com assunto "Re: <assunto do t1>", `In-Reply-To` no t1 e `References` com a conversa.
- **Elegível** = carta aprovada pelo Luigi (`cartaEnviavel`), não simulada, contato ativo e com e-mail verificado, fora da supressão, sem resposta registrada, sem bounce, toque vencido (t2 e t3 em dias ÚTEIS contados do toque anterior), no máximo 1 contato por empresa (domínio) por dia, colegas com 2 dias úteis de distância (ajustado em 2026-12-08, Consequência 8) e uma carta por contato.
- **Gates do motor, sem editar o motor.** Automação armada, breaker global, janela (09:00 a 17:30, dias úteis, feriados nacionais), supressão e a regra de que um `pending` bloqueia tudo até resolução manual. `engine.ts`, `guardrails.ts`, `send.ts`, `auto.ts` e `resend.ts` não mudaram; no caminho antigo só `isPollable` ganhou uma linha, para o sync do Resend nunca consultar envio do canal `mailbox`.
- **Teto próprio.** `OUTBOUND_MAILBOX_DAILY_CAP` (padrão 20; acima de 80 é erro de configuração), com rampa de 20 na primeira semana de envio pelo canal e mais 10 por semana até o teto. Conta só envios do canal `mailbox`.
- **Gotejamento.** A caixa não agenda no futuro: cada execução envia no máximo `--max` (padrão 6) e-mails, com intervalo aleatório de 90 a 240 segundos, e pára se o próximo cairia fora da janela. O plano é refeito a cada e-mail. Um e-mail por seção crítica sob `runExclusive`; a espera fica fora do lock, que expira em 10 minutos.
- **Write-ahead.** Registro `pending` (chave `carta/<letterId>/<toqueId>`) antes do SMTP, `sent` depois. Recusa do servidor ou falha de login: `failed`, sem PII, e a execução pára. Conexão que cai no meio: o registro fica `pending` e bloqueia até a conferência na pasta Enviados (`outbound:cartas pendentes`).

Reason:
PRD-PROSPECT §13.1: a política de uso do Resend proíbe e-mail frio e prevê encerramento da conta sem aviso; nenhum provedor transacional aceita. E a ordem do Luigi de 2026-12-08: "Não iremos usar nenhum provedor, iremos enviar o e-mail por nós mesmos, sem Resend, não quero que vá como e-mail marketing, mesmo que isso limite a 80 e-mails por dia."

Consequências (sem enfeite):

1. **Não há evento de entrega.** `sent` passa a significar "o servidor do Google aceitou a mensagem", não "chegou". O bounce volta como e-mail de devolução na própria caixa e a resposta também chega lá. Ler a caixa é a PRÓXIMA tarefa e não faz parte desta entrega. Até o leitor existir, o guard-rail de bounce está CEGO para este canal (nenhum envio `mailbox` vira `bounced` sozinho) e uma resposta só pára o follow-up se for registrada à mão (`pnpm outbound:reply --email ... --class ... --campaign cartas:<lote>`). Por isso: **volume real só depois do leitor de caixa.** Antes dele, no máximo um lote pequeno, com a caixa conferida à mão todos os dias.
2. **O risco muda de lugar, não some.** Sai da conta do Resend e vai para a conta do Workspace e para a reputação do domínio que o Luigi usa com clientes. O Google também tem regra contra envio em massa não solicitado. O que reduz o risco é o volume baixo, a carta de fato pessoal e a lista limpa.
3. **Sem `List-Unsubscribe`, o descadastro é por resposta.** Quem pedir para sair tem de ser suprimido no mesmo dia (lei 3 do MORK), à mão enquanto o leitor não automatiza. A linha de identificação legal continua na assinatura.
4. **O envio depende da máquina.** Não há fila no provedor: o Mac precisa estar ligado dentro da janela, e uma execução de 6 e-mails leva até 20 minutos. O agendamento atual chama `outbound:auto`, que não envia cartas; ligar `outbound:cartas enviar` ao agendamento mexe no motor ou na instalação do agendamento e precisa de ordem do Luigi.
5. **A senha de app dá acesso à caixa inteira**, não só ao envio. Fica no `.env.local` com permissão 600, nunca na Vercel nem em log; em caso de dúvida, revogar em myaccount.google.com/apppasswords.
6. **A conferir no primeiro envio real:** que o Gmail mantém o nosso `Message-ID` (o comando de teste imprime o gerado para comparar com "Mostrar original") e que a mensagem enviada por SMTP aparece na pasta Enviados (é dela que depende a resolução de `pending`).
7. **Toque no LinkedIn e relatórios** continuam olhando o passo `e1` e as campanhas do molde: carta enviada aparece na linha do tempo com o slug `cartas:<lote>`, mas não gera a tarefa de convite no LinkedIn nem entra no funil por campanha. Fica para a tela de cartas.
8. **Ritmo de gente (2026-12-08, PRD-PROSPECT §14 melhoria 1).** O envio antigo era rajada (71% às 9h, 31% na sexta). Agora a cota do dia é o teto da rampa vezes o peso do dia (terça a quinta 100%, segunda 80%, sexta 50% e só de manhã; feriado 0), repartida entre as janelas de cartas (padrão 09:00 a 11:30 e 14:00 a 16:30, `OUTBOUND_CARTAS_JANELAS`), cada janela com cota rígida que não passa para a seguinte; o gotejamento de 90 a 240 s continua e pára no fim da janela. Por empresa: 1 contato por dia (era 2) e colegas só com 2 dias úteis de distância, follow-up incluído. O LaunchAgent `com.dreamy.prospect.cartas` (`scripts/outbound/install-cartas-mac.sh`, 3 gatilhos sorteados por janela, `--max auto`) existe mas NÃO foi instalado, e mesmo instalado e com a automação armada nada sai sem `OUTBOUND_CARTAS_ATIVO=1` no `.env.local`: ligar é decisão do Luigi. Isso fecha a pendência do item 4 sem mexer no motor nem no agendamento do `outbound:auto`.

Alternatives:
Continuar no Resend (fora da política do provedor, com a conta podendo ser encerrada sem aviso); outro provedor transacional (nenhum aceita e-mail frio); ferramenta de sequência de e-mail frio (é provedor de novo, contra a ordem); API do Gmail com OAuth (ADR-027: mais configuração e segredo maior para o mesmo resultado); caixas em domínio secundário (é a prática de mercado descrita no §13.1 e o caminho para escalar além de 80 por dia; o Luigi escolheu começar pela caixa real dele).

Date:
2026-12-08

Status:
Accepted. Ordem do Luigi de 2026-12-08. Em 2026-12-08 as credenciais já estavam no `.env.local` e o login foi conferido por `pnpm outbound:mailbox status` (conexão e autenticação; nenhuma mensagem enviada). A construção deste canal não enviou nenhum e-mail: tudo foi testado contra transporte falso. Preserva o ADR-020 (armar e aprovar continuam sendo do Luigi, pela CLI) e a lei 1 do MORK (aprovação por amostra). Substitui o Resend como canal das cartas; o motor antigo fica intacto, com as 7 campanhas do molde pausadas.

---

Complemento (2026-12-09, após auditoria de segurança):

- Toda seção de envio, dentro do lock e logo antes do SMTP, relê: automação armada e breaker, a trava `OUTBOUND_CARTAS_ATIVO` direto do `.env.local`, supressão, descadastro na `inbox`, `pending` e pausa da caixa.
- Vigia em dia: nada sai se o vigia da caixa não leu nos últimos 45 minutos; e, para a empresa do próximo destinatário, se ele não leu a caixa depois do último envio a essa empresa mais 2 minutos.
- Recusa do servidor: 5.1.x vira supressão `hard_bounce`; 5.4.5 e 4.x pausam a caixa até a meia-noite seguinte; no máximo 2 recusas por toque.
- Gravação condicional: `pending` e desfecho gravam só o registro (`upsertSend`) e recusam se outro registro ocupa a mesma chave.
- Base antiga em descanso até 01/06/2027 (`descanso.ts`): aprovação e plano recusam quem recebeu campanha antiga. Carta `simulada` nunca perde a marca.
- Teto fixo de horário 08:00 a 18:00 de São Paulo, independente de configuração; a rampa recomeça da semana 1 depois de 14 dias sem envio.
- `aprovar --confirm` e `enviar --confirm` exigem terminal interativo com confirmação digitada; só o agendamento usa `--yes`, e o log dele não tem nome nem empresa.

# ADR-029

Decision:
Vigia da caixa: a plataforma LÊ por IMAP a caixa de onde as cartas saem (ADR-028), porque sem provedor de disparo ninguém avisa de resposta nem de bounce. Leitura **somente leitura, por construção**: toda pasta é aberta com EXAMINE (`readOnly: true`) e a sessão é recusada se o servidor não confirmar esse modo; o adaptador (`src/lib/outbound/caixa-imap.ts`) é o único arquivo que importa `imapflow` e só usa `connect`, `list`, `mailboxOpen`, `search`, `fetch`, `fetchOne`, `logout` e `close` (teste falha se aparecer método de escrita); todo conteúdo é pedido com PEEK. O vigia nunca marca como lida, move, apaga, arquiva nem cria nada. Pastas são achadas pela função que o servidor declara (`\Inbox`, `\Junk`), nunca pelo nome (no Gmail em português elas têm nome traduzido). Credenciais: as mesmas do envio (`OUTBOUND_SMTP_USER`, `OUTBOUND_SMTP_APP_PASSWORD`); `OUTBOUND_IMAP_HOST` (padrão imap.gmail.com) e `OUTBOUND_IMAP_PORT` (padrão 993), sempre TLS direto.

A caixa é pessoal do Luigi, então a leitura é em degraus:

1. De TODA mensagem nova o vigia pede seis cabeçalhos (`From`, `In-Reply-To`, `References`, `Content-Type`, `X-Failed-Recipients`, `X-MS-Exchange-Message-Is-Ndr`) e a data de chegada. Assunto, destinatários e corpo não são pedidos. Com isso `triar` (núcleo puro, `caixa-core.ts`) decide se a mensagem tem relação com um envio nosso: cita um `Message-ID` que nós geramos, ou vem do endereço de um contato que recebeu carta pela caixa nos últimos 60 dias, ou é relatório de entrega que cita um envio nosso.
2. Sem relação: fim. O corpo não é baixado, nada é gravado, nada vai para log. Do que foi visto, o store guarda só o número do UID até onde a leitura chegou.
3. Com relação: a mensagem é baixada (até 1 MB) e classificada sem IA em resposta, descadastro, ausencia ou bounce.
4. Única exceção ao degrau 2: relatório de entrega gerado por máquina (remetente mailer-daemon ou postmaster, `multipart/report`) que não traz o vínculo no cabeçalho. Dele o vigia pede só a parte `message/delivery-status` e os CABEÇALHOS da mensagem original devolvida, para saber se o original era um envio nosso. Não era: descartado, sem baixar o texto. Era: segue para o degrau 3. Sem isso, bounce de servidor que não seja Gmail nem Exchange passaria em branco e a sequência continuaria para um endereço morto.

O que fica guardado, e só de mensagem ligada a envio nosso, na coleção aditiva `inbox` (store duplo, `outbound_documents`, zero DDL): id do contato, da carta e do envio, data de chegada, assunto, `Message-ID` da mensagem recebida (chave de dedupe), tipo, `revisar`, e o texto: em resposta e descadastro só o que a pessoa escreveu (citação do nosso e-mail e assinatura cortadas quando dá para reconhecer com segurança; na dúvida o texto inteiro), em ausencia o texto da resposta automática e a data de volta, em bounce nada além do código. Limite de 8.000 caracteres. `classificacao` e `rascunho` nascem vazios. O que NÃO é guardado: e-mail de qualquer pessoa, anexos, HTML, cabeçalhos, a mensagem crua, e qualquer coisa de mensagem sem relação com envio nosso. A coleção `caixa` (um documento) guarda os cursores (UIDVALIDITY e último UID por pasta), a hora da última leitura e, de mensagem que deu erro ao ler, só pasta e UID. O log leva ids, tipo e contagem; nunca endereço, assunto, texto ou mensagem de erro do servidor (o registro do `imapflow` fica desligado).

Efeitos, todos em gravação curta sob `runExclusive` e idempotentes (rede sempre fora do lock): resposta de gente pára a sequência daquela carta (`sequenciaParada(letterId, { inbox })`, que o módulo de envio consulta); descadastro claro e curto vira supressão `unsubscribe` na hora, contato suprimido e toques cancelados, sem esperar ninguém (lei 3 do MORK); na dúvida entre descadastro e resposta comum fica como resposta com `revisar`; bounce 5.x.x vira supressão `hard_bounce`, envio `bounced` e sequência parada; bounce 4.x.x só fica registrado; relatório sem código legível não suprime, pára a sequência e pede revisão; resposta automática não pára nada. O vigia NUNCA decide se a pessoa tem interesse: isso é do agente TAY em sessão ou do Luigi.

Dependências novas, por ordem do Luigi via MORK na tarefa do vigia: `imapflow` (`^2.12.2`, MIT) e `mailparser` (`^3.15.2`, MIT), as duas do mesmo autor do `nodemailer` (ADR-027), com tipos próprios e sem script de instalação. Trazem dependências transitivas (o `imapflow` 8 diretas, entre elas `pino`, que fica sem uso porque o registro está desligado; o `mailparser` 9, entre elas `html-to-text` e uma segunda cópia do `nodemailer`). Só entram no processo da CLI: nenhuma página do console importa `caixa-imap.ts` (a Central usa o `resumoCaixa` de `caixa-core.ts`, que é puro).

Reason:
Ordem do Luigi (2026-12-08): "quero mesmo que isso tenha acesso ao envio e à identificação da resposta em tempo real". Com o envio pela caixa própria o sync por polling do Resend não enxerga nada (ADR-028): sem ler a caixa, um follow-up sairia depois de a pessoa responder, um pedido de remoção esperaria alguém abrir o e-mail e o guard-rail de bounce ficaria cego. Por que não fazer com API nativa: o Node não tem cliente IMAP. Escrever um sobre `node:tls` é implementar à mão o parser do protocolo (literais, respostas não solicitadas, continuação), IDLE com reinício, UIDVALIDITY, SPECIAL-USE e BODYSTRUCTURE; e ler mensagem sem `mailparser` é reimplementar MIME aninhado, charsets (ISO-8859-1 do Outlook, quoted-printable, base64), palavra codificada no assunto e a conversão de HTML em texto quando a resposta não traz parte de texto. Um erro de parser aqui tem dois custos ruins: perder uma resposta de lead ou ler o que não devia de uma caixa pessoal. O que é regra de negócio e de privacidade (triagem, classificação, corte de citação, leitura dos campos de máquina do relatório de entrega) ficou em código nosso, puro e testado com mensagens inventadas.

Limite honesto de "tempo real":
A DETECÇÃO é em segundos: o vigia fica em IMAP IDLE e o servidor avisa quando a mensagem chega; a pasta de spam, onde o Gmail às vezes põe relatório de entrega, é conferida a cada 10 minutos. Isso vale enquanto o Mac está ligado e acordado (LaunchAgent `com.dreamy.prospect.caixa`, `scripts/outbound/install-caixa-mac.sh`). Com a tampa fechada nada é lido; ao acordar o vigia reconecta e lê o que chegou no intervalo, então o atraso é o tempo de sono. Parar a sequência, suprimir descadastro e suprimir bounce acontecem na detecção, sem ninguém. CLASSIFICAR INTERESSE e RASCUNHAR A RESPOSTA não são automáticos: dependem de uma sessão aberta do Claude (agente TAY) ou do Luigi (PRD-PROSPECT §12). O aviso do macOS a cada resposta de gente (primeiro nome e empresa, sem o texto) existe para encurtar esse intervalo. Outros limites conhecidos: resposta que o Luigi arquiva antes de o vigia ler não é vista (só a caixa de entrada é lida); resposta de gente que cai no spam não é lida (no spam só bounce); relatório de entrega fora do formato `multipart/report` e sem vínculo no cabeçalho é ignorado; e o corte de citação é por padrões conhecidos (Gmail, Outlook, Apple Mail), com o texto inteiro como reserva.

Alternatives:
API do Gmail com push (Pub/Sub): detecção sem máquina ligada, mas exige projeto no Google Cloud, OAuth com escopo de leitura da caixa inteira guardado no servidor e um endpoint público, e o dado pessoal passaria pela nuvem (fica como caminho se o Mac ligado virar gargalo). Encaminhamento automático das respostas para um endereço de inbound de provedor: recoloca um serviço de terceiro no caminho, contra a ordem, e manda para fora cópia de e-mail da caixa pessoal ou exige filtro por remetente mantido à mão a cada lote. Polling por POP3: sem pastas (o spam fica invisível), sem aviso de chegada e sem pedir só os cabeçalhos escolhidos. Baixar toda mensagem e decidir depois: mais simples e mais robusto para achar bounce, recusado porque lê o que não é nosso. Cliente IMAP próprio (riscos acima). Deixar a IA classificar tudo: a ordem é classificação técnica determinística; interesse é decisão de gente ou de agente em sessão. Registrar a resposta como `Reply` (coleção do motor): exigiria uma classe de interesse que o vigia não pode dar.

Date:
2026-12-08

Status:
Proposed. Construído e testado sem nenhuma conexão real (mensagens de fixture inventadas e cliente IMAP falso); o vigia ainda não foi ligado. A exceção do degrau 4 (sonda de relatório de entrega) e o tempo de 30 minutos entre batimentos no banco pedem o "de acordo" do Luigi. Complementa o ADR-028 e preserva o ADR-020 e a lei 3 do MORK.

Complemento (2026-12-09, após auditoria de segurança):
O cursor da caixa só avança depois que os efeitos da mensagem foram gravados; falhou a gravação, a próxima passada relê (dedupe por Message-ID). Antes de ignorar uma mensagem, o vigia recarrega o estado uma vez quando ela chegou depois da última carga (com folga de 5 minutos), é relatório de entrega, cita Message-ID nosso desconhecido ou vem do domínio de um contato; se a recarga falhar, o cursor não passa por cima. Texto e assunto gravados na `inbox` têm e-mail e telefone mascarados.
