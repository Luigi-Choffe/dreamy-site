# PLAYBOOK do MORK — como operar a máquina de outbound

> Manual operacional. Identidade em `MORK.md`. Especificação completa em
> `docs/PRD-EMAIL-OUTBOUND.md` (§28 = implementado, §29 = plataforma hospedada). Comandos rodam na raiz do repo.

## 0. Check-in de toda sessão

```bash
pnpm outbound:arm status      # armada? breaker? cap do dia? env presente?
pnpm outbound:report          # funil por campanha, guard-rails, supressões
pnpm outbound:campaign list   # campanhas, aprovação, pausa, bounce por campanha
pnpm outbound:demandas list          # fila do time (claim ao começar, done ao entregar)
pnpm outbound:crm task list --today  # tarefas de hoje e vencidas (follow-up de interessado!)
pnpm outbound:crm reconcile          # pipeline acompanha o outbound (idempotente)
```

Console visual: hospedado em https://mork.bedreamy.com.br/interno/outbound (login
por e-mail da allowlist; mesmo banco dos CLIs) ou local `pnpm dev` →
http://localhost:3000/interno/outbound (demo para mostrar a plataforma:
`pnpm outbound:demo` → `?demo=1`). Banco: `pnpm outbound:db status`.
Sinais vermelhos no fio de saúde: `pending` (run interrompido → `outbound:send
--resolve-pending`, conferindo o painel do Resend antes) e `agendados órfãos`
(cancelar no painel do Resend ou repetir a ação com a chave presente).

**Toque no LinkedIn (regra de 2026-10-15; antes era um dia ANTES do E1):** o
ciclo gera no Hoje a fila "Conectar no LinkedIn" só para quem JÁ recebeu o E1
(sent/delivered no Resend); o Luigi abre o perfil, manda o convite com a frase
curta ("te mandei um e-mail...") e marca "Convite enviado". Nunca mandar o
convite antes de o e-mail existir (caso GYLOG, 14/10: "não recebi").
`pnpm outbound:crm toques` gera/lista pela CLI. O resultado vai para
`custom.toque_previo` do contato: comparar resposta com vs. sem toque no
relatório semanal.

**Falhas e salvaguardas (regra do Luigi, 2026-09-10):** toda falha entra em
`docs/FALHAS-E-SALVAGUARDAS.md` com causa, correção e a salvaguarda que impede
a volta (teste, config ou checklist). Lá vivem o **pré-voo de segunda** (tarefa
agendada com 3 gatilhos e resultado 0, arm status, plan sem alerta de aprovação,
lock sem órfão) e o **checklist de importação** (grafias unificadas, domínio
divergente = reserva, validador de peças tudo-ou-nada, `apply-colegas --dry-run`
batendo com as empresas de contato único). Ler antes de qualquer lista nova.

## 1. Base nova do Clay (novo ICP ou reforço)

**Carta única (desde 2026-12-09): use a linha de montagem.** Planilha nova vira lote com
`pnpm outbound:lote novo --file <planilha> --nome <lote> --dry-run|--confirm`; entre as
etapas, `pnpm outbound:lote status --lote <lote>` diz o próximo comando exato e
`pnpm outbound:lote fila --lote <lote> --etapa pesquisa|redacao|critica` gera o pacote de
cada agente (THAO, NIX por segmento, MIRA a leitora cética; nota gravada com
`pnpm outbound:cartas criticar`). Roteiro completo, prompts e limites: skill
`.claude/skills/mork-lote/SKILL.md`. O passo a passo manual abaixo continua valendo para
base de molde e para conferir uma etapa à mão.

O Clay exporta EMPRESAS e PESSOAS (abas ou arquivos separados). Planilhas vão
para `docs/CONTATOS/` (gitignored — PII nunca no git).

```bash
# 1. abas do arquivo
pnpm tsx scripts/dev/list-sheets.ts docs/CONTATOS/<arquivo>.xlsx

# 2. EMPRESAS primeiro (enriquecimento + join por domínio)
pnpm outbound:companies import --file <arq> --sheet <aba> --origin "Clay <run>, <data>" --dry-run
#    cabeçalhos novos? ajustar aliases em scripts/outbound/companies.ts
#    depois rodar sem --dry-run

# 3. PESSOAS (dry-run primeiro; cabeçalhos → scripts/outbound/import-map.ts)
pnpm outbound:import --file <arq> --sheet <aba> --origin "Clay <run>, <data>" --dry-run
#    conferir: excluídos por cargo fazem sentido? e-mails ausentes? depois: sem --dry-run

# 4. verificação de entregabilidade (padrão: verificar; pular só com ordem do Luigi)
pnpm outbound:verify --export docs/CONTATOS/para-verificar.csv   # → ZeroBounce/MillionVerifier
pnpm outbound:verify --results <resultado>.csv                   # ou: --assume-ok --confirm
```

Depois: **segmentar** (agente classifica descrições → `scripts/dev/apply-segmentos.ts`),
**aberturas** (workflow de redatores com as regras do lote construção: ≤26 palavras,
minúscula, ponto final, concreta da descrição, sem elogio, sem travessão, sem {{}};
validar TODAS com `scripts/dev/merge-aberturas.ts` antes de `--apply`) e reportar ao
Luigi: contagens, segmentos, anomalias (domínio errado tipo o caso rdstation/Impper).

## 2. Campanha nova

1. Copiar um modelo de `src/content/outbound/`, seguir `GUIA-COPY.md` à risca
   (voz do Luigi; 4 passos 0/+3/+7/+7; E1 sem link com {{abertura}}; E3 com link
   UTM `utm_campaign=<slug>`; E4 com opt-out humano; ZERO travessão).
2. `industria` da campanha = segmento curado (ex.: "construção incorporadora").
3. Registrar em `src/content/outbound/index.ts` + `pnpm test -- outbound-campaigns`.
4. Validar contra contatos reais: `pnpm tsx scripts/dev/lint-all-enrolled.ts` (ajustar slug).
5. Prévia para o Luigi: `scripts/dev/html-preview.ts` → SendUserFile (e a página
   `/interno/outbound/<slug>` mostra o mesmo).
6. **Com o "aprovo" do Luigi** (nunca antes):
   ```bash
   pnpm outbound:campaign approve --slug <slug> --by "Luigi Choffe" --confirm
   pnpm outbound:campaign enroll --slug <slug>
   ```
   (Editou copy depois? O hash invalida sozinho — repetir o approve com novo OK.)

## 3. Dia a dia (automático) e intervenções

Tarefa Windows **DreamyOutboundAuto** roda `pnpm outbound:auto` (dias úteis
09:05; log `.outbound/auto.log`): sync → plan → send → report. Manualmente:
`outbound:plan` (dry-run de leitura), `outbound:send` (sem `--confirm` = dry-run).

| Situação                                  | Ação                                                                                                                                                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Resposta na caixa contact@bedreamy.com.br | `pnpm outbound:reply --email <e-mail> --class interested\|not_now\|referral\|negative\|ooo\|other [--notes] [--suppress]` no MESMO dia; interessado → resumo pronto pro Luigi (quem, empresa, abertura usada, o que respondeu) |
| Pedido de remoção (qualquer forma)        | `--suppress` imediato; conferir no report que os agendados foram cancelados                                                                                                                                                    |
| Bounce ≥ 3% numa campanha                 | pausa sozinho; investigar lote/domínio antes de `campaign resume`                                                                                                                                                              |
| Complaint                                 | breaker global para TUDO; só o Luigi decide religar (`arm reset-breaker --confirm`)                                                                                                                                            |
| Pausar uma campanha                       | `pnpm outbound:campaign pause --slug <x> --reason "..."` (cancela agendados)                                                                                                                                                   |
| Pânico geral                              | `pnpm outbound:arm disarm`                                                                                                                                                                                                     |
| Demanda nova na fila (aba Demandas)       | `pnpm outbound:demandas claim --id <id>` ao começar · `done --id <id> --resolution "..."` ao entregar · recusar exige `--motivo`; toda transição vira prestação de contas na aba MORK                                          |
| Interessado classificado                  | a tarefa de follow-up nasce sozinha; conferir em `pnpm outbound:crm task list --today` e mover o negócio no pipeline quando marcar reunião                                                                                     |

### Cartas únicas pela caixa própria (ADR-028, desde 2026-12-08)

As cartas (coleção `letters`) NÃO saem pelo Resend nem pelo `outbound:auto`: saem
da caixa real do Luigi, por SMTP com senha de app. Ordem de uso:

```bash
pnpm outbound:mailbox status                  # variáveis presentes? login ok? (não envia nada)
pnpm outbound:mailbox setup                   # só o Luigi, no terminal: endereço + senha de app (oculta), grava no .env.local
pnpm outbound:mailbox test --to <endereço>    # UM e-mail de teste, só para o próprio domínio
pnpm outbound:cartas aprovar --lote <nome> --by "<nome>"            # dry-run da aprovação por amostra
pnpm outbound:cartas aprovar --lote <nome> --by "<nome>" --confirm  # só depois do "aprovo" do Luigi (lei 1)
pnpm outbound:cartas enviar --dry-run         # o que sairia agora, teto do dia, quem foi pulado e por quê
pnpm outbound:cartas enviar --confirm [--max n|auto] [--yes]   # envia até n (padrão 6; auto = cota da janela / 3), 90 a 240 s entre um e outro
pnpm outbound:cartas pendentes                # envio interrompido no meio: conferir em Enviados e resolver
pnpm outbound:cartas agenda                   # sorteia os gatilhos do LaunchAgent das cartas (só imprime)
bash scripts/outbound/install-cartas-mac.sh   # só com ordem do Luigi: LaunchAgent com.dreamy.prospect.cartas (log em .outbound/cartas.log)
```

LinkedIn por carta (2026-12-11): cada carta tem `linkedin` (até 200 caracteres). Mensagens em carta já
existente: `pnpm outbound:cartas linkedin --lote <nome> --file <json> [--confirm]`. A tarefa nasce no Hoje quando o
t1 sai (também ao fim do `enviar --confirm`), com o horário ideal (`src/lib/outbound/janela-linkedin.ts`). Envio no
LinkedIn é sempre manual e guiado (termos do LinkedIn proíbem automação).

Regras do canal: carta aprovada e não simulada, contato ativo e verificado, fora
da supressão, sem resposta; t2, t3 e t4 em dias ÚTEIS depois do toque anterior (+3, +5, +7: dias 0, 3, 8 e 15, PRD-PROSPECT §16), na
mesma conversa ("Re:"); 1 contato por empresa por dia e colegas só com 2 dias
úteis de distância (follow-up incluído); teto de 20 por dia com rampa de +10 por
semana até `OUTBOUND_MAILBOX_DAILY_CAP` (máximo 80). Exige automação armada,
respeita breaker, janela e feriados. Qualquer erro de SMTP pára a execução.

Ritmo de gente (PRD-PROSPECT §14): cota do dia = teto da rampa x peso (terça a
quinta 100%, segunda 80%, sexta 50% e só de manhã), repartida entre as janelas de
cartas (09:00 a 11:30 e 14:00 a 16:30, `OUTBOUND_CARTAS_JANELAS`); a cota de uma
janela não passa para a seguinte. Teto 20: segunda 8+8, terça a quinta 10+10,
sexta 10+0. O envio real (manual ou agendado) só sai com `OUTBOUND_CARTAS_ATIVO=1`
no `.env.local`; ausente, o `enviar --confirm` só avisa e não envia. Instalar o
LaunchAgent não liga nada: ligar é decisão do Luigi.

| Situação (cartas)                  | Ação                                                                                                                                                                              |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resposta de quem recebeu carta     | `pnpm outbound:reply --email <e-mail> --class <classe> --campaign cartas:<lote>` no MESMO dia: é o que impede o follow-up (o contato não tem enrollment, por isso o `--campaign`) |
| Pedido de remoção                  | o mesmo comando com `--suppress`: não existe link de descadastro neste canal                                                                                                      |
| E-mail voltou (devolução na caixa) | suprimir à mão o endereço e avisar o Luigi: o guard-rail de bounce está CEGO para este canal até o leitor de caixa existir                                                        |
| `enviar` parou com "pending"       | `pnpm outbound:cartas pendentes` mostra a busca `rfc822msgid:` para a pasta Enviados; depois `--resolver sent` ou `--resolver failed`                                             |
| Login recusado                     | `pnpm outbound:mailbox status` traduz o erro; senha nova só pelo `setup`, digitada pelo Luigi                                                                                     |

### Vigia da caixa: resposta e bounce lidos por IMAP (ADR-029)

A caixa de onde as cartas saem é LIDA pela plataforma, em modo somente leitura
(nunca marca como lida, move, apaga ou arquiva). Mensagem sem relação com envio
nosso não é baixada, gravada nem citada em log. Usa as mesmas credenciais do
envio. Ordem para ligar, sempre com o `--dry-run` primeiro:

```bash
pnpm outbound:caixa status              # caixa configurada? cursor, última leitura, contagem por tipo, vigia rodando?
pnpm outbound:caixa check --dry-run     # lê e classifica o que chegou desde o cursor, SEM gravar nada
pnpm outbound:caixa check               # uma passada de verdade (idempotente: repetir não duplica)
pnpm outbound:caixa watch               # fica conectado (IMAP IDLE) e trata cada mensagem ao chegar; Ctrl+C encerra
bash scripts/outbound/install-caixa-mac.sh   # só com ordem do Luigi: LaunchAgent com.dreamy.prospect.caixa (watch permanente, log em .outbound/caixa.log)
```

O que o vigia faz sozinho, na hora: resposta de gente vai para a coleção `inbox`
e pára a sequência daquela carta; pedido claro de descadastro vira supressão
`unsubscribe` e cancela os toques seguintes; bounce 5.x.x vira supressão
`hard_bounce` e marca o envio; bounce 4.x.x e resposta automática de ausência só
ficam registrados (ausência com a data de volta, sem parar a sequência). O que
ele NUNCA faz: decidir se a pessoa tem interesse e responder. Isso é do TAY em
sessão ou do Luigi (campos `classificacao` e `rascunho` do documento).

| Situação (vigia)                                  | Ação                                                                                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Aviso do Mac "resposta na caixa"                  | abrir a sessão: TAY classifica e rascunha; o Luigi envia. O aviso traz só primeiro nome e empresa                                                       |
| `status` mostra itens "marcados para revisão"     | ler o item: pode ser pedido de descadastro escrito de forma ambígua (suprimir à mão com `outbound:reply --suppress`) ou bounce sem código legível       |
| `status` mostra "vigia parado" ou leitura velha   | conferir `tail -n 20 .outbound/caixa.log`; Mac dormindo não lê (ao acordar ele reconecta sozinho); `pnpm outbound:caixa check` cobre o intervalo na mão |
| Log com `reconectando` e motivo `auth`            | senha de app revogada: `pnpm outbound:mailbox setup` (o vigia espera 15 minutos entre tentativas, não martela o login)                                  |
| Vigia desligado (antes de instalar o LaunchAgent) | valem as linhas manuais da tabela de cartas acima (`outbound:reply` no mesmo dia, supressão à mão do bounce)                                            |

### Calibrador por avaliador (rodadas 3 e 4)

Cada carta guarda uma nota por pessoa (`avaliacoes.<nome>`; a do Luigi também
fica em `avaliacao`, como antes) e, no modo por pares, uma escolha por pessoa
(`escolhasPar.<nome>`). Quem avalia vem da URL: `?avaliador=alicia` (só letras
minúsculas); sem o parâmetro, vale o Luigi. No topo do Calibrador há o seletor
"Quem está avaliando: Luigi / Alicia", que troca o `?avaliador=` sem misturar as
notas; para a Alicia aparece antes uma tela curta de boas-vindas (como avaliar, o
que é a escolha A/B, nada é enviado).

Decisão de 2026-12-09: a Alicia avalia **no próprio Mac do Luigi**. Pela rede
local nada do console abre (nem o Calibrador): `CAMINHOS_ABERTOS_NA_REDE` em
`src/lib/outbound/rede-local.ts` está vazio e tudo responde 403 fora do
localhost. Link: `http://localhost:3000/interno/outbound/calibrar?lote=<lote>&avaliador=alicia`
(ou o seletor no topo da tela).

Lote com pares (docs/CALIBRAGEM-PARES.md) abre no modo por pares: duas cartas
do mesmo lead lado a lado, escolha A, B ou "nenhuma serve", e toque nas frases
(um toque, ruim; dois, boa; três, limpa).

Depois da rodada:

```bash
pnpm outbound:cartas aprender --lote <lote> --avaliador alicia     # preferências dela (arquivo preferencias-<lote>-alicia.json)
pnpm outbound:cartas aprender --lote <lote> --comparar luigi,alicia  # onde concordam, onde discordam, reescritas de cada um
```

### Pesquisa da empresa antes da carta (THAO, PRD-PROSPECT §14 melhoria 3)

"Genérico" é o 1º motivo de reprovação do Luigi. A pesquisa dá à carta um fato da
EMPRESA com fonte, para ela poder dizer "vi no site de vocês que..." ou "vi uma notícia
sobre vocês que..." de verdade. Quem coleta é o THAO em sessão, com as ferramentas web
(busca e leitura de página); o código só valida e guarda. Fica na coleção `pesquisas`,
um documento por domínio, e entra sozinho no dossiê de todo contato daquela empresa
(ids `site-1`, `noticia-1`, `linkedin-empresa-1`; fonte `pesquisa.<fonte>`).

```bash
pnpm outbound:cartas pesquisa listar --sem-pesquisa [--segmento logística] [--limite 20]   # a fila
# THAO pesquisa cada empresa e escreve .outbound/pesquisa/<data>.json (formato abaixo)
pnpm outbound:cartas pesquisa gravar --file .outbound/pesquisa/<data>.json        # dry-run: confira rejeitados
pnpm outbound:cartas pesquisa gravar --file .outbound/pesquisa/<data>.json --confirm
pnpm outbound:cartas pesquisa ver --dominio <dominio>
pnpm outbound:cartas dossie --contact <id>                                         # o fato já aparece
```

Procedimento do THAO, por empresa da fila (comece pelas de mais contatos):

1. Ler o site do domínio (home e "sobre"/"quem somos"). Anotar 1 a 3 fatos concretos:
   o que fazem, estrutura, números, onde operam, segmento atendido.
2. Buscar notícias da empresa dos últimos 12 meses (nome + "notícia" + ano). Abrir a
   matéria e conferir data e fato na página; resultado de busca sozinho não vale.
3. Opcional: página da empresa no LinkedIn (`linkedin.com/company/...`), só se abrir sem login.
4. Escrever o JSON e rodar `gravar` em dry-run; corrigir o que foi rejeitado; `--confirm`.

```json
{
  "pesquisas": [
    {
      "dominio": "exemplo.com.br",
      "empresa": "Exemplo Logística",
      "fatos": [
        { "fonte": "site", "texto": "A Exemplo opera três armazéns...", "url": "https://exemplo.com.br/sobre" },
        {
          "fonte": "noticia",
          "texto": "A Exemplo inaugurou...",
          "url": "https://jornal.com.br/...",
          "data": "2026-10-20"
        }
      ]
    }
  ]
}
```

Regras (o `gravar` cobra as marcadas com \*):

- Só fato que está escrito na página, com a `url` dela\*. Nada de opinião, palpite ou
  adjetivo do site ("líder", "referência") virando fato.
- Texto em português, 1 a 2 frases, sem e-mail, telefone nem link no texto\*.
- `site` só com url do próprio domínio\*; matéria de outro site é `noticia`, com `data`
  (AAAA-MM-DD ou AAAA-MM)\*. Notícia com mais de 12 meses entra, mas não é "recente":
  o revisor reprova carta que chama de recente notícia antiga ou sem notícia usada.
- `linkedin-empresa` só com url `linkedin.com/company/...`\*. Perfil de pessoa não entra.
- Nada sobre pessoas além do que a própria empresa publica; sem nome de funcionário,
  vida pessoal ou cargo de terceiros. Notícia ruim para a empresa (queda, processo,
  demissão) pode ficar registrada, mas a carta não abre com ela.
- Empresa sem nada verificável fica sem pesquisa: melhor "sem gancho" que fato inventado.
- `gravar` soma aos fatos que já existem (ids antigos não mudam). `--substituir` troca tudo
  e reinicia os ids: só usar se nenhuma carta do lote atual cita os ids antigos.

## 4. Relatório semanal ao Luigi (sexta ou quando pedir)

Fonte: `outbound:report` + console. Formato: (1) respostas e INTERESSADOS
primeiro, com nomes/empresas; (2) entregas/bounces por campanha vs guard-rails;
(3) o que a rampa permite semana que vem; (4) recomendação: próximo segmento a
atacar, ajuste de ângulo, novo ICP a testar. Honestidade sempre: abertura só
como tendência; número ruim se reporta igual número bom.

## 5. Mapa de arquivos

| O quê                                  | Onde                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identidade/regras do MORK              | `.agents/mork/MORK.md`                                                                                                                                                                                                                                                                                                                                                                                   |
| Motor, store, lint, assinatura         | `src/lib/outbound/` (assinatura: `signature.ts`)                                                                                                                                                                                                                                                                                                                                                         |
| CLIs                                   | `scripts/outbound/` · utilitários one-shot em `scripts/dev/`                                                                                                                                                                                                                                                                                                                                             |
| Copy das campanhas + guia              | `src/content/outbound/`                                                                                                                                                                                                                                                                                                                                                                                  |
| Console (código)                       | `src/app/interno/outbound/` · guard de login `src/proxy.ts` · rotas `/interno/login`, `/api/outbound/auth/callback`, `/interno/logout`                                                                                                                                                                                                                                                                   |
| Console (hospedado)                    | https://mork.bedreamy.com.br/interno/outbound — Vercel, login por link mágico (allowlist `OUTBOUND_TEAM_EMAILS`)                                                                                                                                                                                                                                                                                         |
| Dados vivos (PII)                      | banco Postgres Neon (`OUTBOUND_DATABASE_URL`, compartilhado console ↔ CLIs) · sem a env: `.outbound/` (dev/demo) · planilhas em `docs/CONTATOS/` · backups `pnpm outbound:db pull` (gitignored)                                                                                                                                                                                                          |
| Env (chave Resend, from/reply, banco)  | `.env.local` no PC · Vercel → Settings → Environment Variables (nomes em `.env.example`)                                                                                                                                                                                                                                                                                                                 |
| Deploy da plataforma                   | `docs/DEPLOY-PLATAFORMA.md`                                                                                                                                                                                                                                                                                                                                                                              |
| CRM piloto (núcleo, IA, demandas)      | `src/lib/outbound/crm-core.ts`, `demands-core.ts`, `ai.ts`, `agent-log.ts` · CLIs `outbound:crm`, `outbound:demandas` · páginas pipeline, hoje, contatos/[id], demandas, mork, configuracao                                                                                                                                                                                                              |
| Aquário (organograma vivo do time)     | src/lib/outbound/team.ts (cadeiras + status derivado das demandas) · src/app/interno/outbound/aquario.tsx + aquario-rede.tsx (canvas) · fixo à direita em telas largas; aba MORK nas demais                                                                                                                                                                                                              |
| Agenda (futuro da operação, dia a dia) | src/lib/outbound/agenda-core.ts (forecast puro do computePlan + merge de tarefas/reuniões) · página /interno/outbound/agenda · Stat Amanhã na cadência na visão geral                                                                                                                                                                                                                                    |
| Cartas únicas e caixa própria          | `src/lib/outbound/mailbox.ts` (canal SMTP, mensagem, erros), `cartas-envio.ts` (plano e gotejamento), `cartas-aprovacao.ts`, `mailbox-setup.ts` · CLIs `scripts/outbound/cartas.ts` + `cartas-enviar.ts` (aprovar, enviar, pendentes) e `scripts/outbound/mailbox.ts` (setup, test, status) · ADR-027 e ADR-028                                                                                          |
| Vigia da caixa (IMAP, só leitura)      | `src/lib/outbound/caixa-core.ts` (triagem, classificação, `sequenciaParada`, `resumoCaixa`; puro), `caixa-imap.ts` (único arquivo que fala IMAP), `caixa.ts` (efeitos e passada), `caixa-vigia.ts` (laço, aviso do Mac) · CLI `scripts/outbound/caixa.ts` · `scripts/outbound/install-caixa-mac.sh` · coleções `inbox` e `caixa` · ADR-029                                                               |
| Time de agentes (subagentes do MORK)   | `.claude/agents/` (slugs internos estáveis): NIX=verbo (cartas únicas pelo GUIA-VOZ-V3, provisório até a calibragem final; copy legada), THAO=garimpo (leads/ICP), TAY=trato (respostas/CRM), ZED=forja (plataforma) — nomes públicos curtos desde 2026-09-02; 5ª vaga MIRA ocupada em 2026-12-09 pela leitora cética (`critico`, rubrica de 0 a 10, não aprova nada); demitir só com permissão do Luigi |
| Linha de montagem do lote              | `src/lib/outbound/lote-core.ts` (etapa por lead, próximo passo, pacotes; puro) e `critica.ts` (rubrica do leitor cético) · CLIs `scripts/outbound/lote.ts` (`outbound:lote`) e `cartas-critica.ts` (`outbound:cartas criticar`) · skill `.claude/skills/mork-lote/SKILL.md` · lote = `ImportBatch.lote` + `Letter.lote`                                                                                  |
| Spec e decisões                        | `docs/PRD-EMAIL-OUTBOUND.md` (§28 operação, §29 plataforma) · ADR-019…024 em `docs/DECISIONS.md`                                                                                                                                                                                                                                                                                                         |

## 6. Estado em 2026-09-01 (atualizar quando mudar de fase)

**3 campanhas reais aprovadas e rodando** (todas na voz do Luigi, rampa comum):

- `construcao-nova-receita` (16 incorporadoras · nova-receita): 16/16 E1 na rua
  (15 entregues seg 2026-08-31, 16º ter 2026-09-01); E2 na quinta pela cadência.
- `obras-sistemas-sob-medida` (17 obras p/ terceiros · sistema): aprovada
  2026-09-01 ("Pode seguir! Está aprovado!"); 8 E1 agendados no mesmo dia,
  9 restantes no ciclo de 2026-09-02.
- `engenharia-agentes-ia` (6 serviços de engenharia · agente-ia): aprovada
  2026-09-01; 6/6 E1 agendados no mesmo dia.

2 fornecedores sem campanha (volume baixo; ICP futuro). 1º disparo geral foi
2026-08-31 09:05 pela tarefa `DreamyOutboundAuto` (PC do Luigi ligado); 0 bounce,
0 complaint até aqui. Validação pré-inscrição de campanha nova:
`pnpm tsx scripts/dev/lint-campanha-alvo.ts <slug>` (renderiza e linta contra os
contatos reais do segmento). Domínio bedreamy.com.br (DKIM/SPF ok, respostas via
Hostinger). Tracking de abertura/clique desligado por decisão
(entregabilidade > pixel).

**Pivô 2026-08-29 — plataforma hospedada** (PRD §29, ADR-023/024): o repo virou
a plataforma de vendas da Dreamy; o site institucional ficou com o sócio. Console
na Vercel em `mork.bedreamy.com.br` (login por link mágico para e-mails da
allowlist; `OUTBOUND_PLATFORM_ONLY=true` manda `/` para o console) com banco
Postgres Neon **compartilhado** com os CLIs (`OUTBOUND_DATABASE_URL` no
`.env.local`; sem a env, `.outbound/`). **Deploy em andamento (2026-08-30)**: o
Luigi já criou o projeto Vercel `dreamy-site` no time dele (`luigichoffedremay`,
URL `https://dreamy-site-murex.vercel.app`, build do commit e7abee2 OK — login
respondendo) e conectou o Neon ao projeto (Production+Preview; envs criadas com
prefixo `STORAGE_*` ou `DATABASE_*`). **Feito na tarde de 2026-08-30**: itens 3 e 4 (as 8 envs na Vercel + Redeploy; banco migrado com `outbound:db migrate`/`push`: 79 contatos, 99 empresas, 16 enrollments, armada SIM — CLIs e console no MESMO banco; allowlist contact@bedreamy.com.br + luigi.lgv@hotmail.com). **Falta**: login de teste do Luigi e item 5 (CNAME `mork` na Hostinger e trocar `OUTBOUND_APP_URL`). O MCP Vercel desta máquina é de outra conta (403):
tudo na Vercel é clique do Luigi. Até o `push`, o estado vivo está em
`.outbound/`; depois, no banco — mesmos comandos, mesma leitura. Pendências: corrigir domínio do Grupo Impper no
Clay (veio rdstation.com); Vercel Cron, webhooks, one-click e respostas
automáticas = fases P2–P4 do PRD §29.3.

**CRM piloto (2026-08-30, ADR-025)**: a plataforma virou o piloto do CRM da
Dreamy (o MORK é o produto; a validação é ser vendido a outro cliente).
Implementado por cima do console, motor de envio intocado: pipeline kanban
(8 estágios; novo/contatado/respondeu automáticos via `outbound:crm reconcile`),
conta do contato com timeline/notas/tarefas, aba Hoje (interested classificado
gera tarefa de follow-up sozinho), fila de Demandas (console ↔
`outbound:demandas`), painel MORK (prestação de contas), IA env-gated
(`OUTBOUND_ANTHROPIC_API_KEY`: briefing do dia + sugestão de triagem; gate
humano SEMPRE, prompt sem PII), funil de valor na visão geral e Configuração de
marca (apresentação apenas). Time de subagentes em `.claude/agents/`: VERBO
(copy), GARIMPO (leads/ICP), TRATO (respostas/CRM), FORJA (plataforma); 5ª vaga
(MIRA, análise) reservada — demitir exige permissão do Luigi. Ritual novo no §0.
