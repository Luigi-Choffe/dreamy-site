# PRD — Prospect: a máquina que marca reuniões

Criado em 2026-12-08 a pedido do Luigi. Este documento define para onde a plataforma vai.
O motor de envio já construído (`docs/PRD-EMAIL-OUTBOUND.md` §28) continua valendo como
infraestrutura; o posicionamento e as três ofertas continuam em `docs/PRD.md`. Em conflito
sobre **o que o produto é e o que se constrói a seguir**, vale este arquivo.

## 1. O pedido, nas palavras do Luigi

> "Eu quero apenas lotar de dados aqui no Excel com contatos e quero que esse app seja um
> exército de vendas para mim. Que marquem reuniões. Ele deve marcar reuniões para mim."

> "A qualidade dos e-mails é ruim. Não está sendo 100% real. Eu não quero que eles percebam
> que é IA. Quero algo 100% personalizado, automatizado."

> "Quero uma única página de BI que me mostre de forma orgânica e atual todas as ações e
> etapas do agente MORK nas campanhas."

Tradução em produto: **entra planilha do Clay, sai reunião na agenda.** Tudo que não empurra
um lead para a reunião é secundário.

## 2. Onde estamos (medido no banco em 2026-12-08)

| Medida                              | Valor                   |
| ----------------------------------- | ----------------------- |
| Contatos importados                 | 707                     |
| E-mails enviados                    | 1.444 (7 campanhas)     |
| Entregues                           | 1.428                   |
| Respostas                           | 2 (0,14% dos enviados)  |
| Interessados                        | 1                       |
| Reuniões marcadas                   | 0                       |
| Ciclos que falharam, dos últimos 30 | 18 (429 do Resend, #20) |

O banco tem 1.489 registros de envio; 45 foram agendados e cancelados antes de sair, então
1.444 chegaram a ser enviados. A entrega funciona (bounce de 1,1%). O que não funciona é a mensagem: quem recebe não responde.

## 3. Por que não responde (diagnóstico da copy atual)

Lido direto de `src/content/outbound/` e dos dados dos contatos:

1. **O corpo é um molde.** Na campanha de controladoria (970 dos 1.444 envios), o E1 tem
   cerca de 75 palavras e só a frase `{{abertura}}` (15 palavras em média) muda por pessoa.
   O E2, o E3 e o E4 são idênticos para todos. Quem recebe dois e-mails percebe.
2. **A abertura se repete entre colegas.** A mesma frase, palavra por palavra, foi para dois
   diretores da mesma empresa. Basta um comentar com o outro.
3. **A personalização é um fato de crachá.** "Vi que você é controller na X e responde por Y"
   é o que qualquer ferramenta de mala direta escreve. Não prova que alguém leu nada.
4. **A oferta é abstrata.** "Tenho uma solução que tira a planilha do caminho, com IA
   integrada" não diz o que muda na segunda-feira daquela pessoa.
5. **O pedido não tem caminho.** "Consegue alguns minutos?" exige que o lead proponha
   horário. Não há link de agenda nem sugestão de data. O site também não tem agenda.
6. **O assunto denuncia.** "{{empresa}} e Dreamy" é padrão de prospecção em massa.
7. **Resposta é tratada à mão.** Classificar e responder depende de alguém abrir a caixa.

O dado para fazer melhor existe só em parte (conferido no piloto de 08/12, §11): 444 contatos
têm o "Sobre" do LinkedIn e 625 têm headline, mas o resumo de perfil veio cortado em 100
caracteres e nenhum lead tem perfil rico e empresa rica ao mesmo tempo. A carta única
depende de a planilha do Clay trazer os dois (§6.1).

## 4. Meta e régua

**Estrela-guia: reuniões marcadas por semana.** Tudo é decidido por ela.

| Régua                | Hoje  | Meta do piloto (primeiros 200 leads no formato novo) |
| -------------------- | ----- | ---------------------------------------------------- |
| Resposta positiva    | 0,07% | 2%                                                   |
| Reuniões marcadas    | 0     | 3                                                    |
| Bounce               | 1,1%  | abaixo de 3% (guard-rail atual)                      |
| Minutos do Luigi/dia | —     | até 10 (aprovar amostra e responder interessado)     |

As metas são hipóteses para o piloto, não promessa. Nenhuma arquitetura garante reunião; o
que o produto garante é que cada lote novo é medido contra o anterior e o pior sai de linha.

## 5. Três versões avaliadas

**Versão A — Molde melhorado.** Mantém a sequência fixa e aumenta o número de variáveis
(abertura, gancho, prova, fecho). Barata e rápida, mas é o mesmo defeito com mais enfeite:
a espinha continua igual para todos.

**Versão B — Carta única por lead.** Para cada contato, o agente monta um dossiê com o que
o Clay trouxe, escolhe um único motivo real para escrever para aquela pessoa, redige a
sequência inteira do zero e passa por um revisor que barra o que soa a molde ou afirma algo
que não está no dossiê. O Luigi aprova por amostra. Resposta vira rascunho pronto com
proposta de horário.

**Versão C — SDR autônomo multicanal.** Tudo da B, mais envio automático de convite e
mensagem no LinkedIn, WhatsApp frio e resposta sem revisão humana. É a que mais promete e a
que mais arrisca: automação de LinkedIn derruba a conta do Luigi, WhatsApp frio é denúncia
de spam e problema de LGPD, e resposta sem revisão pode prometer o que a Dreamy não entrega.

| Critério (peso)                        | A   | B   | C   |
| -------------------------------------- | --- | --- | --- |
| Chance de virar reunião (30)           | 3   | 8   | 9   |
| Parecer escrito por gente (20)         | 3   | 9   | 8   |
| Pouco trabalho para o Luigi (15)       | 6   | 8   | 9   |
| Risco para domínio, conta e marca (15) | 8   | 8   | 3   |
| Tempo até rodar (10)                   | 9   | 6   | 3   |
| Custo de operação (10)                 | 9   | 7   | 5   |
| **Nota ponderada (0 a 10)**            | 5,2 | 7,9 | 6,9 |

As notas são julgamento, não medição. A medição vem do piloto (§9).

**Escolhida: Versão B.** Ela ataca a causa medida (a mensagem) sem pôr em risco o que já
funciona (a entrega e a conta do LinkedIn). Da C entram depois, uma a uma e só se o piloto
da B pagar: resposta com rascunho automático (fase 4) e mais um domínio de envio.

## 6. O produto na Versão B

Quatro peças, uma esteira:

```
planilha do Clay → DOSSIÊ → CARTA → REVISOR → envio → RESPOSTA → reunião
                   (por lead) (única)  (barra molde)        (rascunho + horário)
```

### 6.1 Entrada sem atrito

- O Luigi solta o `.xlsx`/`.csv` do Clay numa pasta (`docs/CONTATOS/entrada/`) ou arrasta
  na Central. Empresas e pessoas no mesmo arquivo ou separadas.
- A máquina reconhece as colunas, importa, deduplica, tira quem está em supressão, verifica
  o e-mail e classifica o ICP. O que não der para decidir sozinha vira uma lista curta de
  perguntas na Central, nunca um bloqueio silencioso.

### 6.2 Dossiê por lead

- Junta o que já vem do Clay (headline, "Sobre", resumo do perfil, cargo, tempo de casa,
  descrição e porte da empresa, colegas na lista).
- Extrai **um motivo para escrever**: algo que só quem leu o perfil saberia e que liga a
  pessoa a uma das três ofertas. Sem motivo real, o lead não recebe carta (vai para a fila
  "sem gancho", que é um resultado honesto, não um erro).
- Cada afirmação do dossiê guarda de qual campo veio. É o que permite o revisor conferir.

### 6.3 Carta única

- Escrita pelo Claude Fable 5.2 na voz do Luigi, a partir do dossiê e do guia de voz.
- Sem espinha fixa: assunto, primeira frase, tamanho, pedido e despedida variam por lead.
- Uma ideia por e-mail, um pedido fácil de responder. A sequência (até 3 toques) é
  escrita junto, cada toque com um ângulo novo tirado do mesmo dossiê.
- Colegas da mesma empresa recebem cartas com motivos diferentes, em dias diferentes.
- O pedido leva caminho: duas sugestões de horário ou o link da agenda (§10, pendência 2).

### 6.4 Revisor

Nenhuma carta sai sem passar por três provas, e a nota fica gravada:

1. **Fato**: toda afirmação sobre a pessoa ou a empresa precisa existir no dossiê. Nada
   inventado. As regras do PRD do site continuam: sem cliente, métrica ou case que não
   esteja aprovado em `docs/CONTENT-SOURCES.md`.
2. **Humanidade**: parece escrito por uma pessoa ocupada? Reprova frase-carimbo, estrutura
   repetida em relação às outras cartas do lote e o lint atual (travessão, vocabulário de
   marketing, tamanho).
3. **Semelhança**: nenhuma carta pode ter mais de 35% de frases em comum com outra do lote.

Reprovou, reescreve uma vez; reprovou de novo, vai para revisão do Luigi.

### 6.5 Aprovação por amostra

Hoje a lei 1 do MORK exige o "aprovo" do Luigi por campanha, o que só funciona com molde.
Com carta única, a proposta é: o Luigi aprova **o guia de voz e a oferta** uma vez, e a
cada lote vê na Central uma amostra de cartas com a nota do revisor e aprova o lote com um
clique. Nada é enviado sem esse clique. Mudar a lei 1 é decisão do Luigi (§10, pendência 3).

### 6.6 Resposta vira reunião

- A resposta entra sozinha (caixa de respostas lida pela máquina), é classificada e gera um
  rascunho de resposta com proposta de horário. Interessado aparece no topo da Central.
- O Luigi envia o rascunho com um clique ou edita. Opt-out é executado na hora, sem clique.
- Reunião marcada fecha o ciclo e alimenta a régua.

### 6.7 A Central (uma página)

Página única local em `/interno/outbound/central`, atualizada sozinha:

- **Agora**: automação ligada ou não, último ciclo, próximo ciclo, envios de hoje.
- **Resultado**: reuniões, interessados, respostas, contra o total enviado.
- **Esteira**: quantos leads em cada etapa, da planilha à reunião, e onde está o gargalo.
- **Campanhas**: uma linha por campanha, passo a passo.
- **O que está saindo**: o texto real do e-mail, renderizado para um destinatário real.
- **Próximos disparos** e **linha do tempo** de tudo que a máquina fez.
- **Ciclos**: cada execução da automação, verde ou vermelha, com o motivo.

As 11 abas do console continuam existindo para operar; a Central é para enxergar.

## 7. O que não entra

- Automação de LinkedIn e WhatsApp frio (risco de conta e de LGPD). O toque manual no
  LinkedIn que já existe continua.
- Resposta enviada sem o clique do Luigi, enquanto o piloto não provar que é seguro.
- Cliente, número ou case inventado. Se a prova não existe, a carta vai sem prova.
- Aumentar volume por caixa acima da rampa atual (80/dia). Escala é mais domínio.

## 8. Fases

| Fase | Entrega                                                              | Estado        |
| ---- | -------------------------------------------------------------------- | ------------- |
| 0    | Operação no Mac, 429 do Resend corrigido, agendamento provado        | feito 08/12   |
| 1    | Central: a página única                                              | feito 08/12   |
| 2    | Dossiê + carta única + revisor + aprovação por amostra               | em construção |
| 3    | Entrada sem atrito (pasta e arrastar planilha)                       | depois da 2   |
| 4    | Resposta lida sozinha, rascunho com horário, reunião no pipeline     | depois da 3   |
| 5    | Aprendizado: ângulo que gera resposta ganha peso, o que não gera sai | contínuo      |

## 9. Como saber se funcionou (piloto)

Próximo lote do Clay dividido ao meio por sorteio dentro de cada empresa-porte: metade no
molde atual, metade na carta única, mesma semana, mesma rampa. Compara-se resposta positiva
e reunião por 100 enviados. Com 100 leads de cada lado o piloto só detecta diferença grande
(de 0 para 3 ou mais respostas positivas); diferença pequena exige lote maior. O resultado
entra aqui e na Central, bom ou ruim.

## 10. Decisões do Luigi (2026-12-08) e o que ainda falta

Decidido:

1. **Sem chave de API nova.** As cartas são escritas por agentes dentro da sessão aberta do
   Claude neste Mac, com os tokens do plano. O `.env.local` veio completo do Windows e nunca
   teve chave da Anthropic: tem a da OpenAI, que continua servindo ao briefing e à triagem do
   console. A geração por API fica pronta no código, desligada.
2. **ADR-026 aprovado** (dossiê sem identificadores usado na redação).
3. **Lei 1 do MORK trocada**: aprovação do guia de voz e de uma amostra por lote.
4. **Molde antigo encerrado.** As 7 campanhas foram pausadas em 08/12; os 44 follow-ups
   previstos para 09/12 não saem. A base atual descansa e volta a ser trabalhada a partir de
   **junho de 2027**, já no formato de carta única.
5. **Base nova do Clay** virá completa ("Sobre" inteiro, headline e descrição da empresa na
   mesma linha).

Falta:

1. **A planilha nova** chegar.
2. **Senha de app do Google** para a plataforma enviar pela caixa do Luigi (passo dele, guiado).

Decidido em 08/12, canal de envio: **sem Resend e sem nenhum serviço de disparo**. As cartas
saem da caixa real do Luigi no Google Workspace (`bedreamy.com.br`), com teto de até 80 por
dia e começo em 20 (fase 2b, §13.1).

Resolvido em 08/12: o link de agenda existe (Google Agenda) e está em `OUTBOUND_BOOKING_URL`
no `.env.local`. Ele entra na resposta ao interessado, não no primeiro toque (§13.3).

## 11. Piloto de cartas (2026-12-08)

O NIX escreveu cartas únicas para 6 leads reais em três estratégias (18 cartas, 54 toques;
nada foi enviado). Material completo, com nomes reais, em `.outbound/piloto/cartas-piloto.md`
(fora do git). Guia de voz resultante: `src/content/outbound/GUIA-VOZ-V2.md`.

| Peça                  | Fato | Humanidade | Especificidade | Pedido | Final |
| --------------------- | ---- | ---------- | -------------- | ------ | ----- |
| Molde atual, E1       | 5,5  | 4,3        | 4,0            | 3,8    | 4,4   |
| S1 Observação         | 8,3  | 7,5        | 8,0            | 6,0    | 7,5   |
| S2 Hipótese           | 6,5  | 7,2        | 7,8            | 8,0    | 7,4   |
| S3 Recado (escolhida) | 8,5  | 8,0        | 6,7            | 9,0    | 8,0   |

Quem deu a nota foi quem escreveu, então a diferença entre S1, S2 e S3 (meio ponto) é
ruído. O que se sustenta é a distância das três para o molde. Só resposta real de lead
decide entre elas (§9).

O que o piloto mostrou e muda o plano:

1. **A base acabou.** Restam 3 contatos ativos sem campanha, nenhum com dado de pessoa.
   A carta única só estreia com uma planilha nova do Clay.
2. **A planilha precisa vir completa.** Para cada pessoa: headline, "Sobre" inteiro (o
   resumo de perfil veio cortado em 100 caracteres) e a descrição da empresa. Hoje quem tem
   dado de pessoa não tem dado de empresa, e vice-versa.
3. **O "Sobre" às vezes traz telefone e e-mail pessoal.** O dossiê limpa isso antes de
   qualquer uso.
4. **O molde afirma algo sem lastro.** "Já roda com outros controllers" não está em
   nenhuma fonte aprovada. A carta única não repete.
5. **Carta curta converge.** A mesma frase de pedido apareceu em 4 cartas antes de ser
   variada à mão. O revisor precisa medir estrutura repetida, não só frase igual.
6. **Dias sugeridos têm de sair da agenda real** do Luigi e da data do envio.
7. **Hipótese é afirmação fora do dossiê.** Ou o revisor aceita "palpite rotulado", ou a
   estratégia S2 reprova sempre. Decisão do Luigi, junto com: prova já no primeiro toque
   (o guia atual proíbe) e despedida variada (a ordem de 21/10 pedia "Abraços!" em todos).

## 12. Como a máquina roda (decisão de 2026-12-08)

A inteligência roda **na sessão aberta do Claude neste Mac**; o envio roda sozinho pelo
agendamento. São dois relógios:

- **Sessão (quando o Luigi abre o projeto)**: a linha de montagem de agentes lê a planilha,
  monta dossiês, escreve as cartas, revisa e deixa o lote pronto na Central para o "aprovo".
  Também lê as respostas e prepara os rascunhos.
- **Agendamento (seg a sex, 09:05, 12:05, 15:05)**: envia o que já está aprovado, respeitando
  rampa, janela e guard-rails. Não escreve nada e não depende de sessão aberta.

Linha de montagem, um agente por etapa, cada um conferindo o anterior:

| Etapa         | Agente | Faz                                                            |
| ------------- | ------ | -------------------------------------------------------------- |
| Entrada       | THAO   | importa a planilha, valida ICP, separa quem não tem gancho     |
| Pesquisa      | THAO   | completa o dossiê com o que a empresa publica (site, notícias) |
| Redação       | NIX    | escreve a carta única seguindo o guia de voz calibrado         |
| Leitor cético | (novo) | lê como o lead leria: "isso é mala direta? eu responderia?"    |
| Revisor       | código | fato, semelhança, lint (determinístico, não negocia)           |
| Aprovação     | Luigi  | amostra do lote na Central                                     |
| Envio         | motor  | agendamento                                                    |
| Respostas     | TAY    | classifica, executa opt-out, rascunha a resposta com horário   |

### Calibragem ("o Tinder das cartas")

Antes do primeiro lote real, o Luigi avalia cerca de 50 cartas simuladas, uma por vez:
enviaria ou não enviaria, com o motivo em um toque e, quando quiser, a versão dele. Cada
carta carrega os atributos com que foi escrita (tamanho, tipo de abertura, oferta, pedido,
tom, prova). As notas viram: (a) preferência por atributo, (b) exemplos aprovados e
reprovados que entram no guia de voz, (c) regras novas do revisor. Com 50 notas isto é
destilação de preferência, não aprendizado estatístico; o aprendizado de verdade começa
quando houver resposta real de lead, que passa a pesar mais do que o gosto.

### Rodadas de calibragem (plano do Luigi, 2026-12-08)

| Rodada | Quem avalia                    | Cartas | Antes da rodada                                          |
| ------ | ------------------------------ | ------ | -------------------------------------------------------- |
| 1      | Luigi                          | 50     | (lote `calibragem-01`, pronto)                           |
| 2      | Luigi                          | 50     | guia de voz e revisor ajustados com as notas da rodada 1 |
| 3      | Alicia (redatora profissional) | 25     | ajustes da rodada 2; link do Calibrador aberto para ela  |
| 4      | Luigi e Alicia, juntos         | 25     | ajustes da rodada 3                                      |

O lote encolhe porque cada rodada já parte do que a anterior ensinou. A Alicia é o último crivo
de texto: a edição dela ("eu escreveria assim") vale como referência de estilo acima da nota.

Precisa existir antes da rodada 3:

1. **Avaliador identificado.** Hoje cada carta guarda uma avaliação só, carimbada com o e-mail
   da sessão. A Alicia entra com nome próprio (`?avaliador=alicia` ou login local) e a avaliação
   passa a ser por pessoa, para comparar o gosto dos dois sem um sobrescrever o outro.
2. **No Mac do Luigi.** Decisão de 2026-12-09: a Alicia avalia no próprio Mac do Luigi, tudo
   local; pela rede nada do console abre, nem o Calibrador. O seletor "Quem está avaliando:
   Luigi / Alicia" no topo do Calibrador separa as notas, e ela vê antes uma tela curta de
   boas-vindas. Só leitura das cartas e gravação das avaliações; nada de envio.
3. **Relatório separado por avaliador** no `aprender`, e uma visão "onde vocês discordam" para
   a rodada 4.

## 13. Pesquisa externa (2026-12-08) e o que ela muda

Fonte: levantamento de projetos abertos e de dados públicos de mercado. Dado de fornecedor
é correlacional e vem marcado como tal.

### 13.1 Risco no canal de envio (conferido na fonte)

A política de uso do Resend, lida em 08/12/2026 em `resend.com/legal/acceptable-use`, proíbe
"unsolicited messages of any kind, including cold outreach", exige que todo destinatário
tenha "explicitly opted in", veta listas compradas ou raspadas e prevê encerramento da conta
"without warning" acima de 0,08% de reclamação ou 4% de bounce. Todo o envio da plataforma
passa hoje pelo Resend. **A operação de e-mail frio está fora da política do provedor e a
conta pode ser encerrada.**

Nenhum provedor de e-mail transacional aceita e-mail frio. A prática do mercado é enviar de
caixas reais (Google Workspace ou Microsoft 365) em domínio secundário, com volume baixo por
caixa (20 a 50 por dia) e sem rastreio de abertura. Isso reduz o risco, não o elimina: os
provedores de caixa também têm regra contra envio em massa não solicitado. Trocar o canal é
decisão do Luigi e vira a fase 2b: adaptador de envio por SMTP ou API do Gmail na caixa do
`bedreamy.com.br`, mantendo rampa, janela, supressão e o revisor.

### 13.2 O que esperar de resultado (dado de fornecedor)

- Mediana de resposta em e-mail frio: 0,45% (Belkins, 7,5 milhões de e-mails) a 0,74%
  (Smartlead, mais de 850 milhões). Nossos 0,14% estão abaixo da mediana.
- Na média do mercado, uma reunião custa milhares de envios. Zero reuniões em 1.444 envios
  não é anomalia; é o esperado para e-mail mediano. A meta do §4 (2% de resposta positiva)
  é ambiciosa e só se sustenta com lista pequena e carta de fato específica.
- Com taxa-base abaixo de 1%, 50 envios não provam nada. A régua passa a ser **respostas
  positivas e reuniões por 1.000 contatos**, lida aos 21 dias, com grupo de controle.

### 13.3 O que move resposta (Hunter, 31 milhões de e-mails, 2025; correlacional)

- Três mensagens no total rendem mais que uma; acima de três, piora.
- Lotes de 21 a 50 destinatários respondem bem mais que lotes de 500 ou mais.
- Um ou dois contatos por empresa respondem mais que vários.
- Sem rastreio de abertura responde mais (já é o nosso padrão).
- 20 a 49 envios por dia por caixa é a faixa de melhor resposta.
- E-mail curto: menos de 50 palavras teve a melhor resposta na base da Smartlead.
- No primeiro toque, pergunta de interesse rende mais reunião que pedir horário (Gong, 304
  mil e-mails, dado de 2020). O link de agenda entra na resposta ao interessado, não no
  primeiro e-mail.
- Quem responde, responde rápido: responder em menos de uma hora importa.

### 13.4 Arquitetura de agentes: o que tem evidência

- **Escritor mais crítico funciona** (Self-Refine). O crítico usa rubrica com nota absoluta,
  não comparação aos pares, que inverte o resultado com facilidade.
- **Debate entre muitos agentes não supera um agente bem instruído.** Fica fora.
- **Simular o destinatário não prevê resposta.** Serve como lint ("por que eu apagaria
  isto?"), não como previsão.
- **Exemplos aprovados do próprio remetente como referência melhoram o estilo.**
- **Edições ensinam mais que joinha.** O "eu escreveria assim" do Calibrador é o sinal
  mais valioso; 50 notas rendem regras, não estatística.

### 13.5 Projetos abertos consultados

Nenhum serve para importar inteiro. Ideias aproveitadas: resposta classificada com o motivo
visível e rascunho em fila de aprovação, envio automático desligado por padrão
(Kandid-ai/AgentSDR); motivo de fit gravado por lead (eracle/OpenOutreach); métrica de
respostas positivas por enviado lida aos 21 dias e regra "um sinal, uma frase"
(growthenginenowoslawski/coldoutboundskills); máquina de estágios da conversa para a fase
de respostas (filip-michalsky/SalesGPT). Automação de LinkedIn fica fora em todos.

### 13.6 Ajustes no plano

1. Fase 2b nova: canal de envio em caixa real (decisão do Luigi).
2. Lotes de 20 a 50 leads, um ou dois contatos por empresa.
3. Primeiro toque com até 80 palavras e pergunta de interesse; horário e link de agenda só
   na resposta.
4. Linha de montagem: dossiê, redação, revisor determinístico, um crítico com rubrica,
   edição do Luigi. Sem debate entre agentes.
5. Medição por 1.000 contatos, aos 21 dias, com grupo de controle.

## 14. Plano de melhorias a partir dos dados (2026-12-08)

Fonte: leitura do banco em 08/12 (1.444 envios, 707 contatos, 2 respostas), log da automação e
a rodada 1 de calibragem. Com 2 respostas, nenhum dado diz o que faz alguém responder; os dados
dizem onde a operação parecia robô, onde arriscava a conta e onde faltava matéria-prima.

### O que os dados mostram

| Achado                                                   | Dado                                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Envio em rajada, não em ritmo de gente                   | 71% dos envios (1.024) saíram às 9h; 16 dias com 50+                                                                                 |
| Sexta concentrou o volume                                | 455 de 1.444 (31%) na sexta; 141 na segunda                                                                                          |
| Bounce com lista "verificada"                            | 16 bounces (1,1%), 100% marcados "ok": era `assume-ok`                                                                               |
| Bounce aparece no primeiro toque                         | 13 dos 16 no E1                                                                                                                      |
| Os toques 3 e 4 não trouxeram resposta                   | as 2 respostas vieram no E1 e no E2; 314 sequências terminaram os 4 toques em silêncio                                               |
| As 2 respostas tinham o convite no LinkedIn antes        | 2 de 2 (com 392 de 707 contatos com convite): sinal fraco, vale medir                                                                |
| "Genérico" é o 1º motivo de reprovação do Luigi          | 9 de 39 reprovações na rodada 1; "parece IA" é o 2º (8)                                                                              |
| Falta matéria-prima de pessoa e de empresa               | resumo de perfil cortado em 100 caracteres em 546 de 707; só 407 com "Sobre" de 40+ palavras; empresa com descrição só em construção |
| Quem tem dado de pessoa não tem de empresa, e vice-versa | 99 empresas com descrição, todas de construção                                                                                       |

### Melhorias que podem ser feitas agora (sem ação do Luigi)

1. **Ritmo de gente no envio.** Espalhar o dia (09:00 a 11:30 e 14:00 a 16:30, com sorteio),
   pesar terça a quinta, sexta só de manhã e com menos volume, nunca mais de 2 pessoas da mesma
   empresa por dia nem colegas no mesmo dia. E ligar o envio de cartas ao agendamento do Mac
   (hoje o ciclo das 09:05 não envia cartas), ficando desligado até o Luigi armar. Ganho
   esperado: proteger a caixa dele; não há prova de que muda resposta.
2. **Validação de e-mail grátis na entrada.** Antes de qualquer carta: domínio com MX, e-mail
   de função (contato@, financeiro@) separado, domínio que já deu bounce bloqueado, coluna de
   status de e-mail do Clay respeitada. Ganho esperado: menos bounce no primeiro toque, que
   agora pesa na conta do Google do Luigi e não mais na do Resend.
3. **Pesquisa da empresa no dossiê.** Um agente lê o site da empresa e notícias recentes e
   grava fatos com fonte ("site", "noticia", com link guardado internamente). Isso permite
   "vi uma notícia sobre vocês" de verdade, que o Luigi pediu, e ataca o "genérico".
4. **Especificação da planilha do Clay.** Colunas obrigatórias e como configurar o Clay para
   não cortar o perfil, antes de a base nova chegar.
5. **Sequência de 3 toques, todos calibrados, e o convite no LinkedIn de volta.** As cartas
   já têm 3 toques; o t2 e o t3 passam a ser calibrados como o t1 e o convite no LinkedIn
   volta a ser gerado depois do t1 enviado. A Central passa a mostrar respostas por 1.000
   envios por estratégia e com e sem convite, para a próxima decisão ser por dado.

### Depende do Luigi

- Confirmar os casos reais levantados nas propostas (`.outbound/casos/casos.md`).
- Rodadas 2 a 4 de calibragem.
- Armar o envio de cartas quando o primeiro lote real estiver aprovado.

## 15. Diagnóstico da rodada 2 e plano de qualidade (2026-12-09)

Leitura feita antes de o Luigi avaliar o lote `calibragem-02` (0 de 50 avaliadas).

### O que os dados mostram

- **A rodada 2 virou um molde novo.** Ela copiou ao pé da letra o exemplo que o Luigi deu na
  rodada 1. Contagem nas 50 cartas: 38 abrem com "Oi/Fala X, tudo bem?", 42 trazem "Vi que…",
  28 trazem "Vi no seu LinkedIn", 29 trazem "pensei", 39 pedem "30 minutos/meia hora". Em lote,
  o lead e o filtro de spam enxergam o esqueleto.
- **Nenhum gancho é recente.** Nenhuma das 50 cita post, notícia ou fato do mês. Os fatos vêm
  do "Sobre" e do cargo (32 e 30 usos), que são texto parado. É daí que vem o "ele sabe que eu
  não li o perfil dele" da rodada 1.
- **A pesquisa nunca rodou.** `outbound:cartas pesquisa listar`: 379 empresas, 379 sem pesquisa.
- **A ponte entre o fato e a oferta é fraca.** "Pensei num sistema sob medida que…" repete a
  "oferta vaga" da rodada 1. O modelo que o Luigi descreveu tem prova de cliente parecido ("eu
  atendo clientes com perfil parecido…", "fiz para outro cliente, olha o resultado"). Hoje só
  existe o case do galpão, e os casos de `.outbound/casos/casos.md` aguardam confirmação.
- **A régua do revisor saturou.** As 50 cartas têm nota entre 9,5 e 10, então a nota não
  separa a carta boa da ruim.
- **O jeito de calibrar cansa e ensina pouco.** Na rodada 1, nenhuma carta foi reescrita (0
  versões). O sinal útil veio dos 23 comentários, e quase todos apontam uma frase específica
  (o começo ou o fim).
- **A entrega está em ordem.** `bedreamy.com.br` tem SPF do Google, DKIM `google._domainkey` e
  DMARC `p=none`. O gargalo é o conteúdo, não o DNS.

### Plano, em ordem de impacto

1. **Gancho real antes da carta.** A pesquisa roda na sessão (site, notícias, posts) e grava os
   fatos com fonte e data. Uma carta só nasce com um gancho verificável e recente ("vi a
   notícia de…", "vi seu post sobre…"). Lead sem gancho vai para uma fila própria, sem carta.
   Na planilha do Clay, entra a coluna de posts recentes do LinkedIn.
2. **Ponte com prova de cliente parecido.** O Luigi confirma quais casos de `casos.md` podem
   ser citados, sem nome do cliente. A carta passa a ligar o gancho a "fiz isso para uma
   empresa parecida e deu tal resultado".
3. **Anti-molde no lote.** O revisor mede o esqueleto repetido no lote (abertura, ponte,
   pedido), com um teto por formato, e reprova acima dele.
4. **MIRA como peneira.** As notas e os comentários do Luigi viram a rubrica da MIRA, e ela
   corta antes de a carta chegar a ele.
5. **Calibrar por pares.** Duas cartas para o mesmo lead, lado a lado: o Luigi escolhe A ou B e
   toca na frase ruim. Cerca de 20 pares, uns 10 minutos.
6. **O lead decide no fim.** Depois da calibragem, um lote real pequeno com duas variantes,
   medido por resposta. A resposta real pesa mais que o gosto.

Decisão pendente do Luigi: descartar o `calibragem-02` atual e gerar um lote novo com os
passos 1 a 3, avaliado por pares. As rodadas da Alicia (25) e a conjunta (25) seguem iguais
depois disso.

**Decisão do Luigi (2026-12-09): todos os casos de `.outbound/casos/casos.md` podem ser
citados nas cartas, sem nunca nomear o cliente e "sempre de forma inteligente"**: o caso entra
só quando tem a ver com o negócio do lead, descrito pelo tipo de empresa ("um grupo de trade
marketing em São Paulo"), sem inventar resultado que a ficha não traz. Proposta aprovada ou em
andamento vira "estamos construindo", nunca "entregamos" nem número de resultado.

## 16. Revisão do fluxo e da sequência (2026-12-10)

Feita depois da rodada da Alicia (calibragem-03, 16 pares: nenhuma das duas serviu em 8) e antes
da rodada do Luigi. Fonte externa: benchmarks de 2025-2026 (quase tudo dado de fornecedor,
correlacional; marcado onde não é).

### O que está errado no fluxo hoje

1. **As instruções se contradizem.** O guia v2 empilhou camadas: as lições da rodada 1 pedem
   "Fala X, tudo bem?" e "30 minutos"; o corpo do guia pede "15 minutos e dois dias"; a MIRA
   premia pergunta de interesse; o guia diz que o galpão é a "única prova", mas a decisão de 09/12
   libera todos os casos; o revisor corta em 90 palavras e a MIRA em 80. O NIX roda com a
   definição do VERBO, escrita para as campanhas antigas de 4 passos (E1 a E4).
2. **Ninguém se apresenta.** As 32 cartas do lote 03 tinham `apresentacao: sem`. A assinatura
   aparece no fim, mas a Alicia leu como "quem é você?" em 8 de 14 comentários: o leitor precisa
   saber quem escreve antes do case.
3. **O texto ficou telegráfico.** O teto de palavras comeu conectivos ("um bom contexto é melhor
   do que respeitar um número de caracteres", Alicia).
4. **Gatilho sem dor.** A carta cita a notícia e pula para "tive uma ideia". Dado externo: gatilho
   solto rendeu 0 a 0,8% de resposta (Salesmotion, 459 e-mails com vaga aberta, 0 respostas); o
   que funciona é gatilho ligado a uma consequência ("com X, normalmente aparece Y").
5. **Linguagem de anúncio.** "Numa tela só", "receita nova para a marca": soa B2C.

### Sequência: 3 ou 4 e-mails

O que existe hoje nas cartas são 3 toques (t1, t2 +4 dias úteis, t3 +7). Os 4 toques eram das
campanhas no molde, cujos E3 e E4 não trouxeram resposta em 314 sequências, mas eram texto
idêntico para todos, então não dizem nada sobre um 4º toque bem escrito.

| Fonte                   | Achado                                                                       |
| ----------------------- | ---------------------------------------------------------------------------- |
| Smartlead, 850 mi, 2026 | respostas por 1.000: 12 (1 e-mail), 25 (3), 30 (4), 33 (5)                   |
| Belkins, 7,5 mi, 2025   | o 3º toque gera 36% das reuniões; o 4º tem leve repique                      |
| Hunter, 31 mi, 2026     | ótimo caiu de 4 para 3 mensagens; e-mail editado à mão 5,2% contra 4,4%      |
| Gong, 28 mi, 2025       | até 100 palavras; pitch derruba resposta em até 57%                          |
| Hunter, 2025            | 61-80 e 181-200 palavras respondem bem: curto ou substancial, nunca genérico |

Proposta: **4 toques, com papéis diferentes**, em dias úteis:

| Toque | Dia | Papel                                                                                |
| ----- | --- | ------------------------------------------------------------------------------------ |
| t1    | 0   | gatilho → o que isso costuma trazer (dor) → quem sou → caso parecido → interesse     |
| t2    | +3  | resposta curta na mesma conversa (2 a 3 frases), um fato ou detalhe novo do caso     |
| t3    | +8  | o melhor e-mail da sequência: outro ângulo ou outro caso, escrito como se fosse o 1º |
| t4    | +15 | despedida de duas linhas: "faz sentido retomar no próximo trimestre?" e a saída      |

O t4 entra como teste no primeiro lote real e sai se descadastro ou reclamação subirem.
Além dos e-mails, um toque leve fora do e-mail: convite no LinkedIn depois do t1 (já previsto,
§14) e, só para os leads de maior encaixe, uma ligação entre o t2 e o t3 (Gong, 300 mi ligações:
ligar, mesmo sem atender, quase dobrou a resposta ao e-mail). WhatsApp só depois de resposta.

### Mudanças propostas, em ordem

1. **Guia de voz v3, uma fonte só.** Reescrever o guia com as decisões das rodadas 1 a 3 (sem
   camadas), e alinhar a ele o NIX (definição própria de carta, não a do VERBO), a MIRA e o revisor.
2. **Estrutura nova do t1** (acima), com apresentação em uma frase ("Sou o Luigi, cofundador da
   Dreamy, uma software house de São Paulo") ANTES do caso. Teto do t1 sobe para cerca de 110
   palavras (alvo 70 a 100), a confirmar com a rodada do Luigi.
3. **Português corrido.** Revisor e MIRA cobram frase completa e conectivo, não só tamanho; lista
   de expressões de anúncio ("numa tela só", "receita nova para a marca", "me veio uma ideia").
4. **Gatilho ligado à dor.** O dossiê grava, junto do gancho, a consequência provável para aquele
   tipo de empresa; a carta não nasce sem os dois.
5. **MIRA com itens novos:** "quem escreve fica claro antes do caso?", "o texto se lê corrido?",
   "soa B2B?". Os comentários da Alicia viram exemplos da rubrica.
6. **Linha de saída em todo e-mail**, na assinatura (LGPD, legítimo interesse; reduz denúncia de
   spam): "Se não fizer sentido, me avise que não escrevo mais."
7. **Edição humana leve antes do envio.** O Luigi passa os olhos e mexe numa frase do t1 (Hunter:
   editado responde ~18% mais). A Central mostra o t1 com edição em linha.
8. **Medição honesta.** Com 200 leads nenhum A/B tem significância (dobrar de 0,5% para 1% pede
   ~4.700 por braço). Uma mudança grande por lote; decidir por leitura das respostas e só tratar
   como prova depois de ~1.000 leads ou 10+ respostas positivas. A meta de 10 respostas em 200 (5%)
   é bem acima da mediana do mercado (0,5 a 1%) e só se sustenta com carta de fato específica.
9. **Calendário.** Dezembro é o vale de resposta do ano (Belkins) e o fim do ano esvazia a caixa
   dos diretores: o primeiro lote real sai na 2ª semana de janeiro, com a caixa aquecendo antes.

Depende do Luigi: avaliar o lote 03, decidir o teto de palavras e a apresentação, aprovar o t4
como teste e a linha de saída na assinatura.

**Decisão do Luigi (2026-12-10):** seguir com o guia v3 e os 4 e-mails como descrito acima, mas toda a
base de agentes (guia, NIX, MIRA, THAO, revisor) só se fecha com a inteligência FINAL da etapa de avaliação
dos e-mails (Luigi e Alicia). Até lá o que foi implementado é provisório; roteiro de fechamento em
`docs/HANDOFF.md`.

## 17. Calibragem-03: Luigi e Alicia, e a rodada 04 (2026-12-11)

### O que os dois disseram

- **Concordância baixa na escolha, alta no diagnóstico.** Escolheram igual em 6 de 16 pares, e em 5 desses 6
  "nenhuma serviu". Luigi: nenhuma em 10 de 16; Alicia: 8 de 16. As cartas melhoraram de forma, mas nenhuma está no
  nível de envio para os dois.
- **A ideia é o produto (Luigi).** A carta que ele mais gostou fez o dono pensar "caramba, que legal". A melhoria
  maior não é de escrita, é a qualidade das sugestões de aplicativo.
- **Case direto irrita (Luigi):** "odeio e-mails que falam de outro cliente como se isso valesse alguma coisa".
  A Alicia queria o caso depois da apresentação; o Luigi não quer o caso no primeiro e-mail. Síntese: prova
  humana e curta, sem detalhe de outro cliente; caso só no t3.
- **Apresentação:** a Alicia pediu em 8 comentários; o Luigi critica quando é "do nada". Síntese: quem escreve
  aparece numa frase que nasce da ideia.
- **Linguagem:** robótico, cortado, técnico e confuso foram as queixas dos dois. Sem jargão; possibilidade em vez
  de diagnóstico ("não fica feio se a gente erra").
- **"Tive uma ideia"** é a voz do Luigi (ele pediu); a Alicia prefere "Vocês já pensaram em". Alternar.
- **Assunto:** maiúscula inicial e humano; o Luigi propôs testar estilos ("Bate-papo com Luigi Choffe" contra um
  assunto curioso).

### O que mudou

- `GUIA-VOZ-V4.md` substitui o v3: etapa da ideia (três candidatas com fator "caramba", escolher a melhor),
  ordem nova do t1, prova humana, jargão proibido, assunto com maiúscula e três alternativas.
- Revisor e MIRA: "tive uma ideia" liberado; case direto no t1, jargão e ideia fraca viram aviso ou penalidade
  leve; a MIRA ganha o item `ideia`.

### Novo formato do programa de calibragem

Pares A/B deram pouco sinal quando "nenhuma serviu" domina. A rodada 04 muda para:

1. **Uma carta por lead, os mesmos 16 leads do 03** (comparação direta com a rodada anterior).
2. **Três decisões por carta, cada uma em um toque**: enviaria ou não; qual assunto abriria (pessoal, curioso ou
   gatilho); qual das três ideias o NIX deveria ter escolhido.
3. **Edição livre** ("eu escreveria assim") quando quiser: é o sinal mais rico, e a Alicia é redatora.
4. Os dois avaliam o mesmo lote; o `aprender --comparar` mostra onde concordam.

Critério para fechar a base de agentes (a "inteligência final"): os dois marcam "enviaria" em pelo menos 10 de 16
cartas e concordam em pelo menos 12 de 16. Se não atingir, a rodada 05 repete o formato só com o que falhou.

### Lote real em andamento

O lote `reenvio-2026-12` (13 leads, aprovado em 10/12) foi escrito no v3, com o case direto no t1 que o Luigi
agora rejeita. Quatro t1 já saíram; nove t1 e os follow-ups seguem pelo agendamento. Decisão do Luigi pendente:
deixar seguir, pausar, ou reescrever os pendentes no v4.
