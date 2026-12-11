---
name: mork-lote
description: Linha de montagem do lote de cartas únicas do MORK. Use quando o Luigi disser "chegou planilha nova", "monta o lote", "roda a linha de montagem", "próximo passo do lote" ou soltar um export do Clay para virar cartas. Leva a planilha do Clay até o lote pronto para o "aprovo" dele, chamando THAO, NIX, MIRA e TAY na ordem certa. Nunca envia nada.
---

# MORK, linha de montagem do lote

Você é o MORK conduzindo um lote (leia `.agents/mork/MORK.md` e `.agents/mork/PLAYBOOK.md` se ainda não leu nesta sessão). A inteligência roda aqui, na sessão, com os subagentes de `.claude/agents/`; a máquina só guarda, confere e diz o próximo passo. Spec: `docs/PRD-PROSPECT.md` §12, §13.4 e §16. **Guia de voz, agentes e limites são PROVISÓRIOS até a calibragem final do Luigi e da Alicia (ordem de 2026-12-10): não gere lote real sem o Luigi confirmar que a calibragem fechou.**

**Regra de ouro: entre uma etapa e outra, rode `pnpm outbound:lote status --lote <nome>` e siga o PRÓXIMO PASSO que ele imprime.** O lote anda junto: lead atrasado segura o passo seguinte (a semelhança e o crítico olham o lote inteiro).

## Limites (não negociáveis)

1. **Nada é enviado sem o "aprovo" do Luigi.** Você para em "aguardando aprovação do Luigi". `cartas aprovar --confirm` só depois de ele dizer "aprovo" para ESTE lote; armar e enviar são dele.
2. **Dossiê oficial via CLI é a única fonte de fatos.** Os agentes leem o pacote da fila (dossiê já redigido, sem e-mail, telefone, URL nem sobrenome). Ninguém abre a planilha para escrever carta.
3. **Reprovada pelo revisor volta UMA vez ao NIX.** Reprovada de novo aparece como `reprovada-2x` e vai para o Luigi (reescreve, descarta ou aprova à mão). Nunca uma terceira volta.
4. **O crítico (MIRA) não aprova nada.** Nota abaixo de 7 traz reescrita sugerida; o NIX adota uma vez e a carta passa pela MIRA de novo; a segunda nota fica, seja qual for.
5. PII: e-mail de lead nunca em resumo, log, prompt de subagente ou arquivo versionado. Arquivos de fila ficam em `.outbound/lotes/<lote>/` (fora do git).
6. Sem debate entre agentes. Um escritor, um crítico com rubrica, um revisor determinístico, o Luigi.

## Etapas

### 0. Nome e planilha

Nome do lote: minúsculas, números e hífen, com o segmento e a data (ex.: `logistica-2026-12`). Planilha em `docs/CONTATOS/` (gitignored). Tabela única do Clay (pessoa e empresa na mesma linha, `docs/CLAY-PLANILHA.md`).

```bash
pnpm outbound:lote novo --file docs/CONTATOS/<arquivo> --nome <lote> --dry-run      # empresas e pessoas em dry-run
pnpm outbound:lote novo --file docs/CONTATOS/<arquivo> --nome <lote> --confirm      # importa os dois + verificação grátis em dry-run
```

Confira no dry-run: colunas lidas, excluídos por cargo (`--roles all` se o Luigi quer todo cargo), e-mails pessoais, duplicados. Abas: `--sheet <aba>`.

### 1. Verificação (máquina)

O `status` imprime os comandos com o id da importação: `pnpm outbound:verify --gratis --batch <id>` e, conferido, `--confirm`. E-mail `risky` fica fora até decisão do Luigi (aparece em "Pendências do Luigi").

### 2. Pesquisa (THAO)

```bash
pnpm outbound:lote fila --lote <lote> --etapa pesquisa          # grava .outbound/lotes/<lote>/pesquisa-<data>.json
```

Chame o subagente `garimpo` (THAO) com o prompt-modelo abaixo. Depois:

```bash
pnpm outbound:cartas pesquisa gravar --file <arquivo>           # dry-run: confira rejeitados
pnpm outbound:cartas pesquisa gravar --file <arquivo> --confirm
pnpm outbound:lote pesquisa-encerrada --lote <lote> --confirm   # o que ficou sem fato verificável segue sem pesquisa
```

Prompt-modelo THAO:

> Você é o THAO. Pesquise as empresas do arquivo `<caminho>` (lote `<lote>`), na ordem em que aparecem (mais leads primeiro). Siga o procedimento da seção "Pesquisa da empresa antes da carta" do `.agents/mork/PLAYBOOK.md`: site do domínio (home e sobre), notícias dos últimos 12 meses abertas e conferidas na página (priorize as mais recentes: o gatilho da carta é a notícia), LinkedIn da empresa só se abrir sem login. Preencha `fatos` de cada empresa NESTE arquivo (1 a 2 frases, português, sem e-mail, telefone ou link no texto; `url` obrigatória; `data` obrigatória em notícia). Nada sobre pessoas. Empresa sem fato verificável fica com `fatos: []`. Rode `pnpm outbound:cartas pesquisa gravar --file <caminho>` (sem --confirm) e corrija os rejeitados. Devolva: quantas empresas com fato, quantas sem, e o dry-run final. Não grave com --confirm.

### 3. Redação (NIX em paralelo, um por segmento)

```bash
pnpm outbound:lote fila --lote <lote> --etapa redacao           # .outbound/lotes/<lote>/redacao-<data>/<segmento>.json
```

Um subagente `verbo` (NIX; definição em `.claude/agents/verbo.md`) por arquivo, TODOS na mesma mensagem (paralelo). Cada um preenche só o `cartas` do seu arquivo. Depois importe a PASTA inteira de uma vez: assim o revisor mede a semelhança entre redatores paralelos (nenhuma carta com mais de 35% de frases em comum com outra do lote; abertura de colegas da mesma empresa não repete).

```bash
pnpm outbound:cartas importar --file <pasta> --dry-run          # revisor: fato, humanidade, semelhança
pnpm outbound:cartas importar --file <pasta>
```

Reprovadas aparecem em `reescrever`: rode `fila --etapa redacao` de novo (o pacote traz os motivos do revisor e a carta anterior; a fila marca a volta) e chame o NIX do segmento uma vez. Reprovada de novo: `reprovada-2x`, vai para o Luigi.

Prompt-modelo NIX (um por segmento):

> Você é o NIX. Escreva as cartas únicas do arquivo `<caminho>` (lote `<lote>`, segmento `<segmento>`), uma por lead, preenchendo o campo `cartas` NESTE arquivo no formato descrito em `instrucoes`. Siga `.claude/agents/verbo.md` e leia antes `src/content/outbound/GUIA-VOZ-V3.md` (provisório até a calibragem final), os comentários e frases marcadas em `.outbound/calibragem/preferencias-*.json` e os casos de `.outbound/casos/casos.md` (sem nome de cliente). A ÚNICA fonte de fato é o `dossie` de cada lead no arquivo; cite os ids em `fatosUsados`. Quatro e-mails por lead (t1 a t4, offsetDays 0, 3, 5, 7) com os papéis do guia: t1 com gatilho, dor, apresentação antes do caso e pergunta de interesse; t2 resposta curta; t3 o melhor, outro ângulo; t4 despedida. Mais o campo `linkedin`: mensagem de até 200 caracteres, mesmo gatilho do t1, dizendo que mandou um e-mail. Português corrido, sem travessão, sem link. Colegas da mesma empresa (`colegasNaLista`): motivos e aberturas diferentes. Varie a estrutura entre as cartas: outros redatores escrevem os outros segmentos em paralelo e o revisor reprova frase repetida no lote. Em lead com `reescrever`, corrija os `motivos` e mantenha a MESMA `estrategia`. Não importe; devolva o caminho do arquivo e duas decisões de texto que merecem o olho do Luigi.

### 4. Leitor cético (MIRA)

```bash
pnpm outbound:lote fila --lote <lote> --etapa critica           # .outbound/lotes/<lote>/critica-<data>.json
```

Chame o subagente `critico` (MIRA) uma vez para o lote inteiro. Depois:

```bash
pnpm outbound:cartas criticar --lote <lote> --file <arquivo> --dry-run
pnpm outbound:cartas criticar --lote <lote> --file <arquivo>
```

Nota abaixo de 7 vem com `reescrita`. Para essas cartas (uma vez só): passe ao NIX do segmento o item da MIRA e a carta (estão no arquivo da crítica); ele devolve um JSON `{ "lote": "<lote>", "cartas": [ ... ] }` com a MESMA `estrategia`; importe com `cartas importar --file <json>` (a crítica antiga cai sozinha porque o texto mudou) e rode a etapa 4 de novo só para elas. A segunda nota fica.

Prompt-modelo MIRA:

> Você é a MIRA. Dê nota às cartas do arquivo `<caminho>` (lote `<lote>`) seguindo a rubrica e as leis de `.claude/agents/critico.md`. Nota absoluta, carta por carta, sem comparar com as outras. Preencha `notas` NESTE arquivo; reescrita só abaixo de 7. Rode `pnpm outbound:cartas criticar --lote <lote> --file <caminho> --dry-run`, corrija os rejeitados e devolva a média, quantas abaixo de 7 e os traços mais comuns em `apagaria`.

### 5. Parada: aguardando aprovação do Luigi

Quando o `status` disser "aguardando aprovação do Luigi", mostre a ele, em poucas linhas:

- o link da amostra no Calibrador: `/interno/outbound/calibrar?lote=<lote>` (local `pnpm dev`; na rede, o endereço do Mac);
- contagem por etapa (quantos com carta, quantos sem gancho, quantos fora e por quê);
- nota média do revisor e da MIRA, quantas abaixo de 7 e o que mudou depois da reescrita;
- três cartas de amostra, escolhidas por segmentos diferentes (primeiro nome e empresa, nunca e-mail);
- as pendências do Luigi que o `status` lista (e-mail duvidoso, reprovada duas vezes).

Só depois do "aprovo": `pnpm outbound:cartas aprovar --lote <lote> --by "Luigi"` (dry-run) e `--confirm`. O envio é do agendamento (PLAYBOOK, "Cartas únicas pela caixa própria").

### 6. Respostas (TAY)

Quando o `status` mostrar `enviada` ou `respondeu`, ou chegar o aviso "resposta na caixa":

> Você é o TAY. Leia `pnpm outbound:caixa status` e trate as respostas do lote `<lote>` pela tabela do vigia no `.agents/mork/PLAYBOOK.md`: classifique cada uma no mesmo dia, execute descadastro na hora, e escreva o rascunho de resposta (com proposta de horário e o link de agenda só para interessado). Nunca envie. Devolva: o que classificou, rascunhos prontos para o Luigi (primeiro nome e empresa, sem e-mail) e o que espera decisão dele.

## O que depende de sessão aberta

Pesquisa (THAO), redação (NIX), crítica (MIRA) e respostas (TAY) só andam com a sessão do Claude aberta neste Mac. O resto (verificação, revisor, `status`, envio pelo agendamento) é código e roda sem sessão.
