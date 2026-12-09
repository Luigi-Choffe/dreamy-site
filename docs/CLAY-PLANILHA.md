# Planilha do Clay: como montar antes de exportar

Criado em 2026-12-08 (PRD-PROSPECT §14, melhoria 4). Objetivo: a próxima base chegar com
pessoa e empresa completas na mesma linha, para a carta única ter matéria-prima.

## Por que este documento existe

Leitura da base atual (707 contatos, 08/12):

- o resumo de perfil por IA ("summarize linkedin profile") veio cortado em 90 a 101
  caracteres em 550 contatos (o PRD mediu 546);
- só 403 têm "Sobre" com 40 palavras ou mais; 263 não têm "Sobre" nenhum;
- nenhum contato tem, ao mesmo tempo, "Sobre" rico e descrição da empresa (0 de 707);
- as colunas "enrich person" e "company table data" chegaram só com o nome da pessoa ou da
  empresa, não com os dados do enriquecimento: o Clay exporta o valor de exibição da
  coluna, não os campos de dentro;
- nenhuma coluna de status do e-mail veio; tudo foi `assume-ok` e houve 1,1% de bounce;
- 35 empresas tinham 3 ou mais contatos (183 contatos), contra a regra de 1 a 2.

Contagem completa por coluna: `.outbound/clay-lacunas.md` (fora do git).

## 1. Colunas da tabela única (pessoa e empresa na mesma linha)

Regra de ouro: **cada dado numa coluna própria, com texto puro**. Se o dado está dentro de
um enriquecimento, extraia o campo para uma coluna (confira no Clay como ele chama isso;
em geral é abrir a célula do enriquecimento e adicionar o campo como coluna). Coluna que só
mostra o nome do enriquecimento não serve.

Legenda do "Reconhece hoje": **sim** = o importador ou o dossiê já usam com esse cabeçalho;
**não** = entra no banco como dado solto e nada o lê (alias proposto no §6).

### Obrigatórias

| Coluna sugerida (cabeçalho exato) | Para que serve na carta                                   | Reconhece hoje                                                  |
| --------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------- |
| `First Name`                      | saudação ("Oi, Ana")                                      | sim (`first name`)                                              |
| `Last Name`                       | dedupe e redação do sobrenome no dossiê                   | sim (`last name`)                                               |
| `Full Name`                       | o dossiê usa para tirar o nome de dentro dos textos       | sim (cai em custom `full name`, lido pelo dossiê)               |
| `Work Email`                      | destino do envio                                          | sim (`work email`)                                              |
| `Email Status`                    | não mandar para e-mail inválido ou duvidoso (§3)          | sim (`email status`, lido pela verificação grátis)              |
| `Job Title`                       | cargo atual; filtro de ICP por cargo                      | sim (`job title`)                                               |
| `Company Name`                    | nome da empresa atual na carta                            | sim (`company name`, pessoas e empresas)                        |
| `Company Domain`                  | liga pessoa à empresa; confere se o e-mail é da empresa   | sim (`company domain`, pessoas e empresas)                      |
| `LinkedIn URL`                    | perfil da pessoa; toque no LinkedIn                       | sim (`linkedin url`) mas colide com a empresa (§6)              |
| `Headline`                        | como a pessoa se descreve; fato curto                     | sim (custom `headline`, lido pelo dossiê)                       |
| `Summary`                         | "Sobre" INTEIRO do LinkedIn; é o fato mais forte da carta | sim **só com esse nome**; `About` ou `Sobre` não são lidos (§6) |
| `Description`                     | descrição da empresa; segundo fato mais forte             | sim no import de empresas; `Company Description` não (§6)       |
| `Industry`                        | setor real para segmentar e escolher a oferta             | sim (`industry`)                                                |
| `Company Size`                    | porte; filtro de ICP (30 a 300 pessoas)                   | sim (`company size`)                                            |

### Desejáveis

| Coluna sugerida (cabeçalho exato) | Para que serve na carta                                       | Reconhece hoje                                                  |
| --------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------- |
| `City`                            | cidade da pessoa ("Baseado em ...")                           | sim (custom `city`) mas colide com a empresa (§6)               |
| `State or Province`               | estado da pessoa                                              | sim **só com esse nome**; `State`, `Estado`, `UF` não (§6)      |
| `Current Job Start Date`          | tempo de casa ("chegou há 8 meses" pede outra carta)          | não                                                             |
| `Current Company (LinkedIn)`      | conferir se a empresa da linha é a atual, não uma da carreira | não                                                             |
| `Location`                        | cidade da sede da empresa                                     | sim no import de empresas (`location`)                          |
| `Company LinkedIn`                | página da empresa; fonte para pesquisa                        | sim no import de empresas, se vier antes de `LinkedIn URL` (§6) |
| `Company News`                    | "vi a notícia sobre ..."; o gancho que o Luigi pediu          | não                                                             |
| `Company News Date`               | notícia velha não vira gancho (regra: até 90 dias)            | não                                                             |
| `Company News URL`                | prova de onde veio; fica interno, nunca na carta              | não                                                             |
| `Person Recent Post`              | assunto que a pessoa escolheu falar em público                | não                                                             |
| `Person Recent Post Date`         | idem, com data                                                | não                                                             |
| `Person Recent Post URL`          | idem, com link                                                | não                                                             |
| `Founded`                         | idade da empresa (fato de contexto)                           | não                                                             |

### Proibidas (não trazer nem como coluna escondida)

Telefone pessoal ou celular; e-mail pessoal (gmail, hotmail; o import já exclui como
`email-pessoal`); endereço residencial; CPF, RG ou qualquer documento; data de nascimento
ou idade; gênero, foto, estado civil, família; religião, posição política, saúde, etnia;
salário, patrimônio ou renda estimada. Nada disso melhora a carta e tudo isso é risco de
LGPD. Se o "Sobre" trouxer telefone ou e-mail, tudo bem: o dossiê apaga antes de usar.

## 2. Como evitar o corte

1. **"Sobre" bruto, não resumo por IA.** Use o campo "About/Summary" que vem do
   enriquecimento de pessoa pelo LinkedIn e extraia para a coluna `Summary`. A coluna
   "summarize linkedin profile" é uma coluna de IA e foi ela que veio com 100 caracteres
   (518 dos 628 resumos têm entre 100 e 109 caracteres). Se quiser manter um resumo por IA,
   ele entra como coluna a mais, nunca no lugar do "Sobre".
2. **Confira o tamanho antes de exportar.** Abra 5 linhas e veja se o `Summary` passa de
   300 caracteres nas pessoas que têm "Sobre" longo. Se todas param no mesmo número, há um
   limite em algum lugar (prompt da IA, configuração da coluna ou do export): confira no
   Clay qual é.
3. **Headline separada do "Sobre".** São dois campos do perfil; cada um numa coluna.
4. **Cargo atual com data de início.** No enriquecimento de pessoa, a experiência atual
   costuma vir com cargo, empresa e data de início. Confira se o Clay oferece a
   experiência marcada como atual; extraia `Job Title`, `Current Company (LinkedIn)` e
   `Current Job Start Date` dela, não da primeira experiência da lista (que pode ser
   antiga).
5. **Empresa atual bate com a linha.** Se `Current Company (LinkedIn)` for diferente de
   `Company Name`, a pessoa mudou de emprego: melhor tirar a linha no Clay.
6. **Empresa: descrição, site, setor, porte, cidade.** Do enriquecimento de empresa
   (LinkedIn da empresa ou similar), extraia `Description`, `Company Domain`, `Industry`,
   `Company Size`, `Location`, `Company LinkedIn`.
7. **Notícias e posts, se o Clay oferecer.** Confira se o Clay oferece notícias recentes
   da empresa e posts recentes da pessoa (por integração ou por agente de pesquisa web).
   Se oferecer, traga só o mais recente de cada, sempre com data e link, um por coluna.
   Se não oferecer, deixe em branco: a melhoria 3 do PRD (pesquisa da empresa no dossiê)
   cobre isso do nosso lado.
8. **Texto puro, sem JSON.** Se uma coluna sair como `{...}` ou como lista, extraia o campo
   que interessa.

## 3. Status do e-mail

Traga uma coluna `Email Status` com o resultado da validação do próprio Clay ou da
integração de validação que ele usar (confira qual o Clay oferece no seu plano). O
importador já reconhece estes cabeçalhos: `Email Status`, `Work Email Status`,
`Email Validation`, `Validation Status`, `Email Verification Status`, `Verification Status`,
`ZeroBounce Status`, `MillionVerifier Result`, `Debounce Result` (lista completa em
`src/lib/outbound/verifica-gratis.ts`).

| Valor que pode vir                                                    | O que vira para nós | O que acontece                                                                                      |
| --------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------- |
| `valid`, `deliverable`, `verified`, `ok`, `safe`                      | ok                  | segue, se passar nas checagens locais (sintaxe, domínio com MX, não é contato@, domínio sem bounce) |
| `catch-all`, `accept all`, `unknown`, `risky`, `role`, `unverifiable` | risky               | fica separado; não entra no lote sem decisão do Luigi                                               |
| `invalid`, `undeliverable`, `bounce`, `do not mail`, `spamtrap`       | invalid             | excluído com motivo; nunca recebe                                                                   |
| vazio ou valor desconhecido                                           | sem veredito        | vale só a checagem local; o relatório avisa quantos ficaram assim                                   |

Detalhes: a verificação grátis só rebaixa (um `risky` nunca vira `ok` por ela). Booleano
`email verified = false` é tratado como risky, não como inválido. Se o Clay trouxer um
valor fora dessa lista, ele aparece no relatório como não reconhecido: me mande o valor e
ele entra no mapa.

## 4. Filtros de ICP para aplicar no Clay

O que aprendemos: na base atual 232 de 707 contatos acabaram excluídos (113 fora de ICP
em controladoria e logística, 31 por cargo, 33 por domínio divergente, 49 guardados para
outra onda). Filtrar no Clay economiza crédito e evita a importação cheia de descarte.

- **Cargos (decisor com impacto econômico, PRD §9):** Founder, Sócio, CEO, Presidente,
  Diretor-geral, COO, Diretor Comercial, Diretor de Operações, Diretor de Tecnologia ou
  Inovação, Head, VP, Gerente Geral. O importador aceita essas palavras por padrão. Fora:
  analista, assistente, estagiário, coordenador, consultor, supervisor.
- **Porte (PRD §8):** 30 a 300 colaboradores. Nas faixas do LinkedIn isso fica entre parte
  de 11-50, 51-200 e parte de 201-500; prefira 51-200 e 201-500 e confira as de 11-50.
- **Perfil da empresa (PRD §8):** operação estabelecida, base de clientes existente,
  processos recorrentes, sem grande estrutura interna de software. Tire empresas de
  software, consultorias de TI e agências.
- **Região:** Brasil. Na base atual, 473 dos 584 contatos com estado são de São Paulo;
  depois vêm SC (24), PR (19), MG (18), RJ (15). Escolha a região por lote (decisão do
  Luigi), não tudo de uma vez.
- **Por empresa:** no máximo 2 contatos (Hunter, PRD §13.3: 1 ou 2 por empresa respondem
  mais). Se o Clay buscar pessoas por empresa, limite o resultado a 2.
- **Por lote:** 20 a 50 leads (PRD §13.3 e §13.6). Uma base maior é bem-vinda, mas sai em
  lotes desse tamanho.
- **Liga com as três ofertas da Dreamy:**
  - **Nova Receita Digital:** empresa com muitos clientes recorrentes e conhecimento que
    poderia virar produto (CEO, sócio, diretor comercial). A descrição precisa dizer quem é
    o cliente.
  - **Sistemas Sob Medida:** operação própria com processo que nenhum software pronto
    resolve (COO, diretor de operações, logística, controladoria). O "Sobre" e o cargo
    precisam dizer o que a pessoa toca.
  - **Agentes de IA:** equipe gastando tempo em trabalho repetitivo (operações,
    financeiro, atendimento). Ajuda ter o porte e a descrição da área.

## 5. Checklist antes de mandar a planilha

1. Uma aba só, uma linha por pessoa, com as 14 colunas obrigatórias e os cabeçalhos exatos
   da tabela do §1.
2. `Summary` com texto inteiro: em 5 linhas abertas ao acaso, nenhuma termina cortada no
   mesmo número de caracteres.
3. Nenhuma coluna com JSON, lista ou só o nome do enriquecimento (o problema de "enrich
   person" e "company table data").
4. `Email Status` preenchido em todas as linhas, e nenhum e-mail pessoal ou de função
   (contato@, comercial@) no `Work Email`.
5. No máximo 2 pessoas por `Company Domain`, e o domínio é o site da empresa (não
   rdstation.com, linktr.ee, wixsite ou similar). Não use o cabeçalho `Current Company`
   puro: o importador o lê como empresa; use `Current Company (LinkedIn)`.
6. Nenhuma coluna da lista de proibidas, e o arquivo vai para `docs/CONTATOS/` (fora do
   git), nunca para e-mail ou chat.

## 6. O que falta no importador (aliases propostos, sem código alterado)

Para a tabela única funcionar sem renomear coluna à mão:

| Onde                                  | Falta                                                                                        | Proposta                                                                                                                            |
| ------------------------------------- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| dossiê (`src/lib/outbound/dossie.ts`) | lê o "Sobre" só de `summary`                                                                 | aceitar `about`, `sobre`, `linkedin about`, `linkedin summary`, `bio`                                                               |
| dossiê                                | lê estado só de `state or province`                                                          | aceitar `state`, `estado`, `uf`, `region`                                                                                           |
| dossiê                                | não lê data de início                                                                        | ler `current job start date`, `job start date`, `start date`, `tempo de casa` como fato de cadastro                                 |
| dossiê                                | não lê notícia nem post                                                                      | ler `company news`, `noticia`, `person recent post`, `post recente` com a data; URL fica guardada, nunca vai para a carta           |
| import de pessoas                     | não confere empresa atual                                                                    | se `current company (linkedin)` diferir de `company name`, marcar para revisão (como já faz com domínio divergente)                 |
| import de empresas (`companies.ts`)   | `Company Description` não vira descrição                                                     | `descricao`: + `company description`, `descricao da empresa`, `company about`                                                       |
| import de empresas                    | na tabela única, `LinkedIn URL` (da pessoa) é pego como LinkedIn da empresa se vier antes    | `linkedin`: + `company linkedin url`, e ignorar `linkedin url` quando a planilha também tiver `first name`                          |
| import de empresas                    | na tabela única, `City` (da pessoa) é pego como local da empresa se vier antes de `Location` | `local`: + `company location`, `company city`, `headquarters`, `sede`, e ignorar `city` quando a planilha também tiver `first name` |
| import de empresas                    | `employee count` não vira porte                                                              | `porte`: + `employee count`, `number of employees`                                                                                  |

Até esses aliases entrarem, a tabela única importa assim: rodar `pnpm outbound:companies
import` na mesma aba (ele deduplica por domínio) com `Location` antes de `City` e
`Company LinkedIn` antes de `LinkedIn URL` na ordem das colunas, e depois
`pnpm outbound:import` na mesma aba. O dry-run dos dois mostra o que caiu onde.
