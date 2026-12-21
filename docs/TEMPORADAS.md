# Temporadas do Calibrador

Uma temporada é uma camada de experiência por cima do Calibrador. Ela vale para qualquer avaliador que não seja o Luigi:

- **Modo carta única:** reações, figurinhas, marcos, pausa, bichinhos, doação, charadas, roteiro (cenas e diário), jornal e recado final.
- **Modo por pares:** piscadelas, nomes de carimbo, colofão, bilhete e recado.

Ela **não muda a coleta de dados**:

- vereditos, assunto, ideia e edição são gravados igual para todo mundo;
- o `pnpm outbound:cartas aprender` lê o mesmo de sempre;
- o progresso da temporada fica num documento à parte (coleção `temporadas`, um por avaliador).

## Onde mora cada coisa

| O quê                                                | Onde                                                        | Vai para o git?                   |
| ---------------------------------------------------- | ----------------------------------------------------------- | --------------------------------- |
| Motor (eventos, reações, figurinhas, marcos, doação) | `src/lib/outbound/temporada/`                               | sim                               |
| Efeitos e telas                                      | `src/app/interno/outbound/calibrar/temporada/`              | sim                               |
| Tema neutro e artes neutras                          | `src/lib/outbound/temporada/tema.ts` e `arte-neutra.ts`     | sim                               |
| **Tema pessoal** de um avaliador                     | `.outbound/temporadas/<avaliador>/tema.json` e `arte/*.svg` | **não** (`.outbound/` é ignorada) |
| Prints de uma temporada com tema pessoal             | `.outbound/qa/temporada-2/<avaliador>/`                     | **não**                           |

### Como o tema pessoal é tratado

- É lido só no servidor (`temporada/local.ts`), validado com zod e com cada SVG saneado.
- Chega ao navegador como props.
- Sem a pasta (CI, outra máquina, deploy), com JSON inválido ou com arte recusada, a tela usa o **tema neutro** e nada quebra.
- O build nunca depende desses arquivos.

## Criar um tema para um avaliador

1. Crie `.outbound/temporadas/<avaliador>/tema.json`. O avaliador é o mesmo nome do `?avaliador=` do Calibrador, em minúsculas.
2. Ponha as artes em `.outbound/temporadas/<avaliador>/arte/<nome>.svg`. O nome usa só letras minúsculas, números e hífen.
3. Confira com `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador>`. O comando mostra erros e avisos (arte que falta, figurinha citada e não definida, `certa` de charada fora do intervalo, casa ou charada citada pelo roteiro e não definida, marcador que o jornal não conhece, SVG recusado) e não grava nada. Ele também resume o roteiro: quantas cenas por tipo de gatilho.
4. Abra `/interno/outbound/calibrar?lote=<lote>&avaliador=<avaliador>`.

Prints de demonstração:

- `pnpm outbound:demo`
- `pnpm exec tsx scripts/dev/temporada-2-shots.ts <1440|390> <avaliador>`: grava em `.outbound/qa/`.
- `pnpm exec tsx scripts/dev/temporada-charadas-shots.ts <1440|390> <avaliador>`: charadas e jornal (o tema precisa dos dois blocos); confere foco, teclas, ordem na tela e impressão.
- `pnpm exec tsx scripts/dev/temporada-roteiro-shots.ts <1440|390> <avaliador>`: as cenas do roteiro e o diário (o tema precisa do bloco `roteiro`); confere a ordem na tela, a volta ao recarregar, o diário sem spoiler e a ordem dos bilhetes. Aguenta um tema com todas as peças.
- `pnpm outbound:demo` de novo, para zerar.

## Formato do `tema.json`

Textos aceitam marcadores. Os mais comuns:

| Marcador  | Valor            |
| --------- | ---------------- |
| `{nome}`  | quem avalia      |
| `{total}` | cartas do lote   |
| `{kg}`    | quilos da doação |
| `{casa}`  | casa escolhida   |
| `{n}`     | contagem         |

Nem todo campo aceita todos: a lista por campo está em "Marcadores por campo", no fim.

As artes citadas por nome vêm de `arte/` ou, sem arquivo, das neutras embutidas: `envelope`, `alvo`, `pasta`, `traco`, `lupa`, `lapis`, `estrela`, `pote`, `coracao`, `xicara`.

```jsonc
{
  "versao": 1,
  "nome": "Temporada 2",
  "paleta": { "acento": "#1f7a4d", "suave": "#e6f4ec" },
  // Opcional: a abertura pede para escolher uma; a cor da casa vira o acento da temporada.
  "casas": [{ "id": "a", "nome": "Casa A", "lema": "Uma frase curta.", "acento": "#2f4a6b", "suave": "#e3ebf4" }],
  "abertura": {
    "envelope": "Para {nome}",
    "selo": "D",
    "botaoSelo": "Abrir",
    "eyebrow": "Calibrador",
    "titulo": "...",
    "texto": "... {total} cartas ...",
    "legendaCasas": "Escolha a sua casa",
    "botao": "Começar",
    "rodape": "Nada é enviado daqui.",
  },
  // Uma reação por evento da avaliação (ver "Eventos" e "Efeitos").
  "eventos": {
    "enviaria": { "efeito": "voo", "objeto": "envelope", "arte": "alvo", "falas": ["..."], "figurinha": "enviou" },
    "nao_enviaria": { "efeito": "carimbo", "arte": "pasta", "texto": "NÃO ENVIARIA", "falas": ["..."] },
    "assunto": { "efeito": "traco", "arte": "traco", "falas": ["..."] },
    "ideia": { "efeito": "varredura", "arte": "lupa", "texto": "ideia marcada", "falas": ["..."] },
    "reescreveu": { "efeito": "escrita", "arte": "lapis", "falas": ["..."] },
    "alimentou": { "efeito": "chuva", "falas": ["..."] },
  },
  "figurinhas": [{ "id": "enviou", "nome": "Enviaria", "como": "Dizer que enviaria", "arte": "alvo", "rara": false }],
  // A cada N cartas avaliadas (no "Próxima"); `acessorio` vira um enfeite do MORK dali em diante.
  "marcos": [
    {
      "cartas": 4,
      "titulo": "...",
      "acessorio": "estrela",
      "reacao": { "efeito": "surge", "arte": "estrela", "figurinha": "quatro", "falas": ["..."] },
    },
  ],
  // Opcional: oferecida uma vez, na metade do lote.
  "pausa": {
    "titulo": "...",
    "texto": "...",
    "aceitar": "...",
    "recusar": "...",
    "arte": "xicara",
    "reacao": { "efeito": "surge", "arte": "xicara" },
  },
  // Opcional: os bichinhos junto da carta. Cada carta avaliada vira uma porção na bolsa; servir faz festa.
  "bichinhos": {
    "artes": [{ "arte": "bicho", "feliz": "bicho-feliz" }],
    "botao": "Servir",
    "porcao": { "singular": "porção", "plural": "porções" },
    "figurinhas": [{ "servidas": 1, "figurinha": "primeira-porcao" }],
    "adotados": "...",
    "rotuloAdotados": "adotados",
  },
  // Opcional: doação de verdade, calculada das NOTAS REAIS (nunca de clique decorativo).
  "doacao": {
    "kgPorAvaliacao": 1,
    "kgPorReescrita": 0.5,
    "rotuloContador": "de ração de verdade",
    "comoFunciona": "{kgAvaliacao} por carta, {kgReescrita} por reescrita.",
    "fraseFinal": "Vão {kg} para a ONG que você escolher.",
    "campoOng": { "rotulo": "ONG escolhida", "placeholder": "nome da ONG" },
  },
  // Opcional (fase 2): o mapa das cartas. Abre por um botão do cantinho e da tela final.
  "mapa": {
    "rotuloBotao": "Mapa",
    "titulo": "...",
    "abrir": "frase ao abrir",
    "fechar": "frase ao fechar",
    "rever": "Rever esta carta",
  },
  // Opcional (fase 2): o quadro de investigação. Marcadores do episódio: {n}, {empresa}, {assunto}.
  "quadro": {
    "rotuloBotao": "Quadro",
    "titulo": "...",
    "episodio": "Carta {n}: {empresa}",
    "pistas": { "gatilho": "gatilho", "ideia": "ideia", "assunto": "assunto" },
    "carimboFinal": "LOTE CONCLUÍDO",
    "vazio": "...",
  },
  // Opcional (fase 2): o selo desenhado depois de cada reescrita salva. Marcador nas falas: {n} (página).
  "selo": {
    "titulo": "...",
    "instrucao": "...",
    "selar": "Selar",
    "selarSemDesenhar": "Selar sem desenhar",
    "pular": "Pular",
    "nomeDoAlbum": "Álbum de selos",
    "arte": "selo",
    "falas": ["Página {n}."],
  },
  // Opcional (fase 2): o paraquedas dos momentos fortes. `figurinha` precisa existir em `figurinhas`.
  "paraquedas": {
    "rotulo": "Chegou um presente!",
    "abrir": "Abrir",
    "abertura": "bilhete da abertura, {nome}",
    "bilhetes": ["bilhete {n}", "..."],
    "fim": "bilhete do fim",
    "figurinha": "id-da-figurinha",
    "kg": "+{kg}: é o que esta reescrita já soma na doação.",
    "quando": { "marco": true, "rara": true, "fim": true, "abertura": true },
  },
  // Opcional: charadas ao longo do lote (ver "Charadas e jornal"). Marcadores: {nome}, {casa}.
  "charadas": {
    "rotulo": "Charada da vez", // título da janela
    "convite": "Uma pergunta rápida, {nome}.", // opcional: uma linha antes da pergunta
    "responder": "Responder", // opcional (padrão "Responder")
    "pular": "Agora não", // opcional (padrão "Agora não")
    "continuar": "Continuar", // opcional (padrão "Continuar"): o botão que fecha depois da resposta
    "acertou": "Acertou.",
    "errou": "Quase.", // a resposta certa é mostrada
    "arte": "lupa", // opcional: desenho no topo da janela
    "figurinha": "id-da-figurinha", // opcional: no PRIMEIRO acerto
    "figurinhaTodas": "id-da-figurinha", // opcional: quando TODAS foram respondidas certo
    // 1 a 12 itens; `opcoes` de 2 a 4; `certa` é o índice (a partir de 0) da opção certa.
    "itens": [
      {
        "id": "id-simples",
        "depoisDe": 2,
        "pergunta": "...",
        "opcoes": ["...", "..."],
        "certa": 0,
        "comentario": "...",
      },
    ],
  },
  // Opcional: cenas que contam uma história ao longo do lote, e o diário delas (ver "Roteiro").
  "roteiro": {
    "rotuloBotao": "Diário", // opcional: o botão do cantinho que abre o diário (sem ele, só na tela final)
    "titulo": "O diário do lote", // título do diário (janela) e da seção na tela final
    "vazio": "...", // opcional: texto do diário ainda sem cena
    // 1 a 48 cenas. `quando` tem exatamente UM gatilho (as seis formas estão em "Roteiro").
    "cenas": [
      {
        "id": "id-simples",
        "quando": { "cartas": 3 },
        "casa": "id-da-casa", // opcional: a cena só vale para quem escolheu esta casa
        "capitulo": "Capítulo 1", // opcional: rótulo acima da fala; agrupa as cenas no diário
        "fala": "Três cartas, {nome}. Já são {kg}.",
        "arte": "lupa", // opcional
        "efeito": "surge", // opcional: um dos efeitos da tabela "Efeitos"
      },
    ],
  },
  // Opcional: a primeira página do fim do lote (ver "Charadas e jornal").
  "jornal": {
    "rotuloBotao": "Abrir a primeira página",
    "nome": "Gazeta do Lote", // o cabeçalho
    "lema": "...", // opcional: linha sob o nome
    "edicao": "Edição única · {data}", // linha de data e edição
    "manchete": "{nome} fecha o lote com {avaliadas} de {total} cartas",
    "linhaFina": "...", // opcional
    // 1 a 6 matérias; a primeira é a principal. Quebra de linha no `texto` abre parágrafo.
    "materias": [{ "chapeu": "Doação", "titulo": "{kg} para {ong}", "texto": "..." }],
    "notas": ["..."], // opcional, até 8: a coluna de notas curtas
    "rotuloNotas": "Notas", // opcional (padrão "Notas")
    "placar": true, // opcional (padrão true): a faixa de números do lote sob a linha de edição
    "expediente": "...", // opcional: rodapé
    "botaoImprimir": "Imprimir ou salvar em PDF", // opcional
  },
  "final": { "eyebrow": "...", "tituloFechou": "...", "tituloAberto": "...", "recadoTitulo": "...", "recado": ["..."] },
  // Opcional: o modo por pares (temporada 1).
  "temporada1": {
    "boasVindas": { "titulo": "Oi, {nome}.", "texto": "...", "botao": "Abrir o primeiro par" },
    "carimbos": { "caneta-vermelha": "Outro nome" },
    "falas": { "inicio": ["..."], "fechou": ["..."], "ruim": ["... \"{trecho}\" ..."] },
    "colofao": { "eyebrow": "...", "titulo": "..., {nome}." },
    "bilhete": { "texto": "...", "assinatura": "...", "destaque": "..." },
    "recado": ["linha 1", "linha 2"],
    "coracaoNoFim": true,
    "laco": true,
  },
}
```

## Onboarding (a apresentação antes da primeira carta)

Motor em `src/lib/outbound/temporada/onboarding.ts` (puro) e tela em `calibrar/temporada/onboarding.tsx`. A sequência:

1. **Boas-vindas** (`onboarding.boasVindas`): fala do MORK, recado opcional, fatos da rodada.
2. **Você falou, a gente mudou** (`onboarding.antesDepois`, efeito `antes-depois`): pares do que a pessoa disse e do que mudou, num baralho que ela folheia, e uma frase de fecho.
3. **Abertura** (a carta de aceitação e a casa, que já existia), só se ainda não foi vista.
4. **Tour** (efeito `tour`): destaque na tela real, seguindo a rolagem, com Voltar, Próximo e Pular; no celular vira folha embaixo (ou no topo, quando o alvo mora embaixo). Os alvos são marcados com `data-tour`: `carta`, `porque`, `assunto`, `ideias`, `veredito`, `reescrever`, `toques`, `cantinho`, `como-usar`. Falas em `onboarding.tour.paradas.<alvo>`; sem elas, vale o tour neutro e curto.
5. **Carta de treino** (`onboarding.treino`, opcional): carta fictícia do tema. Só estado da tela: **nunca grava nem conta ração**.
6. **Atalhos** (`onboarding.atalhos`, textos opcionais; a lista de teclas é do motor).

O passo atual, `concluido`, `pulado` e `treinou` ficam em `estado.onboarding` (coleção `temporadas`); recarregar volta de onde parou. "Pular apresentação" ainda passa pela abertura, se faltar a casa. Selo, bastão e paraquedas esperam a apresentação acabar. O botão **Como usar** (cabeçalho, `onboarding.comoUsar` muda o rótulo) reabre qualquer parte sem mexer no que ficou salvo. Sem tema de onboarding: abertura, tour neutro e atalhos. O Luigi não tem passo automático, só o "Como usar".

Marcadores: `{nome}`, `{total}`, `{kgAvaliacao}`, `{kgReescrita}`, `{casa}`.

```jsonc
"onboarding": {
  "comoUsar": "Como usar",
  "boasVindas": { "eyebrow": "...", "titulo": "Oi, {nome}.", "fala": "...", "recado": { "texto": "...", "assinatura": "..." },
                  "fatos": [{ "destaque": "{total} cartas", "texto": "..." }], "botao": "Vamos lá" },
  "antesDepois": { "eyebrow": "...", "titulo": "...", "intro": "...", "rotuloAntes": "Você disse", "rotuloDepois": "Agora",
                   "pares": [{ "antes": "...", "depois": "..." }], "fecho": "...", "botao": "..." },
  "tour": { "paradas": { "carta": { "titulo": "...", "texto": "..." } } },
  "treino": { "convite": { "titulo": "...", "texto": "...", "aceitar": "...", "recusar": "..." }, "aviso": "...",
              "carta": { "para": "...", "assunto": "...", "corpo": "...", "gatilho": "...", "assuntos": ["a", "b", "c"], "ideias": ["x", "y"] },
              "retorno": { "assunto": "...", "nenhum": "...", "ideia": "...", "enviaria": "...", "nao_enviaria": "...",
                           "motivo": "...", "comentario": "...", "reescreveu": "..." },
              "fim": "...", "botao": "..." },
  "atalhos": { "titulo": "...", "nota": "...", "botao": "..." }
}
```

Prints: `pnpm outbound:demo`, depois `pnpm exec tsx scripts/dev/onboarding-shots.ts <1440|390> <avaliador>` (grava em `.outbound/qa/onboarding/`), e `pnpm outbound:demo` de novo entre uma largura e outra.

## Eventos

| Evento                     | Quando                                                     | Onde a reação aparece                                   |
| -------------------------- | ---------------------------------------------------------- | ------------------------------------------------------- |
| `abriu`                    | a pessoa abre a temporada (e escolhe a casa, se houver)    | na abertura                                             |
| `enviaria`, `nao_enviaria` | o veredito da carta                                        | junto do botão do veredito                              |
| `assunto`                  | toca no assunto que abriria                                | junto da opção tocada                                   |
| `ideia`                    | marca a ideia preferida                                    | junto do botão "Prefiro esta"                           |
| `reescreveu`               | salva "eu escreveria assim"                                | junto do botão de salvar                                |
| `avancou`                  | toca em "Próxima": marco a cada N cartas e a pausa do meio | junto do "Próxima"                                      |
| `alimentou`                | serve uma porção aos bichinhos                             | junto do botão de servir                                |
| `pausa`                    | aceita ou recusa a pausa                                   | junto do botão                                          |
| `fim`                      | todas as cartas com nota                                   | a tela final: doação, ONG, recado, álbum e concordância |

O "Próxima" (`avancou`) também traz a charada da vez, se o tema tiver (ver "Charadas e jornal"). Cada evento pode trazer, no máximo, uma cena do roteiro (ver "Roteiro").

### Falas com piscadela do modo por pares

Chaves de `temporada1.falas`:

- `inicio`, `lote-ja-impresso`, `fechou`
- `nenhuma`, `venceu-sempre`
- `boa`, `ruim`, `comentou`
- `etapa`, `combo`, `combo-grande`

Marcadores extras: `{trecho}`, `{faltam}`, `{etapa}`, `{venceu}`, `{licao}`.

## Efeitos

Todos são curtos (0,6 a 1,5 s; ajuste com `duracaoMs`) e aparecem na hora do clique, junto do botão tocado. Com `prefers-reduced-motion`, nada se mexe:

- a arte aparece parada;
- as SVG usam a versão sem animação interna;
- o anúncio vai para o leitor de tela.

| Efeito          | O que faz                                                                                                                    | Parâmetros               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `voo`           | `objeto` sobe em arco até a `arte`, que chega                                                                                | `arte`, `objeto`         |
| `carimbo`       | a `arte` desce e um carimbo com `texto` bate                                                                                 | `arte`, `texto`          |
| `traco`         | cada linha da `arte` se desenha, com brilho na cor do acento                                                                 | `arte`                   |
| `varredura`     | a `arte` varre e uma etiqueta com `texto` aparece                                                                            | `arte`, `texto`          |
| `escrita`       | a `arte` escreve uma linha e faíscas sobem                                                                                   | `arte`                   |
| `chuva`         | bolinhas caem e corações sobem                                                                                               | `arte` (opcional)        |
| `surge`         | a `arte` aparece com mola; com `notas`, notinhas sobem; num marco com `acessorio` igual à arte, o MORK aparece usando a arte | `arte`, `texto`, `notas` |
| `confete-forma` | `copias` da `arte` em arco                                                                                                   | `arte`, `copias`         |

Todos aceitam:

- `falas` (em rodízio);
- `figurinha` (id de `figurinhas`);
- `som` (notas em Hz). O som só toca com o botão de som ligado, que vem desligado por padrão.

## Peças interativas (fase 2)

Cada peça só existe se o tema tiver o bloco dela. Nenhuma cobre a carta: o mapa, o quadro e o selo abrem numa janela modal (foco preso, Esc fecha, as teclas não disparam os atalhos do Calibrador por baixo) e o paraquedas pousa num encaixe próprio. Tudo é decoração: nada disso lê ou grava veredito, assunto, ideia ou edição. O que fica salvo vai no documento da temporada (`quadro`, `selos`, `presentesAbertos`).

| Efeito        | Bloco        | O que faz                                                                                                                                                                                                                                        | Teclado                                                                                        |
| ------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `mapa`        | `mapa`       | o lote vira um caminho num pergaminho que se desenha; pegadas andam até a carta atual e o nome da empresa aparece nela; arrastar olha em volta; tocar numa carta avaliada oferece "rever"; ao fechar, o pergaminho dobra com a frase de `fechar` | setas no mapa olham em volta (Home e End vão às pontas); setas num ponto pulam entre as cartas |
| `quadro`      | `quadro`     | uma ficha por carta avaliada, com o título do episódio e as três pistas; um fio liga as fichas na ordem da avaliação e acompanha o arrasto; posições salvas; no fim do lote, o `carimboFinal` cai                                                | foque uma ficha e use as setas (Shift anda mais)                                               |
| `traco-livre` | `selo`       | depois que a reescrita JÁ foi salva, um traço livre (mouse ou dedo) brilha e queima no papel e vira página do álbum de selos; qualquer traço com comprimento mínimo vale                                                                         | "selar sem desenhar" usa a `arte`; "pular" sempre visível                                      |
| `paraquedas`  | `paraquedas` | na abertura, nos marcos, na figurinha rara e no fim, um paraquedas desce devagar com um presente que ela abre com um toque: bilhete, a figurinha extra (uma vez) ou o kg que a reescrita JÁ soma pela regra da doação                            | botão "abrir"; o texto do presente vai para o leitor de tela                                   |

Ordem na tela: uma coisa por vez. Primeiro a reação do clique; depois o selo; por fim o paraquedas (no máximo 3 esperando). Com as peças das seções seguintes, a ordem completa é: reação (com ou sem cena), selo, bastão, cena de cartas, charada, cena de charada, paraquedas. No desktop o paraquedas pousa no topo da coluna lateral; no celular, na faixa da barra fixa; na tela final, num cartão no canto de baixo.

## Peças da fase 3

Também opcionais, uma por bloco do tema. Nenhuma lê ou grava veredito, assunto, ideia ou edição; o que fica salvo vai no documento da temporada (`estrelas`, `visual`, `bichos`, `cortes`).

| Efeito            | Bloco             | O que faz                                                                                                                                                                                                                          |
| ----------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bastao-de-luz`   | `bastao`          | depois da reação de um marco, um bastão de luz pousa na margem (ou na faixa); ela arrasta para os lados ou usa as setas e um mar de luzes acende atrás; no fim, o mar completo com `fraseFinal`; `estrelas` colecionáveis no álbum |
| `closet`          | `closet`          | cada item destrava com uma figurinha; ela escolhe o visual num painel do cantinho e o MORK usa nos balões e na tela final; item `chibi` põe linhas de velocidade e a `interjeicao` nas falas da reescrita                          |
| (bichinhos)       | `bichinhos.nomes` | na primeira porção, ela batiza cada bichinho (com sugestões); os nomes entram nas falas (`{bicho1}`, `{bicho2}`, `{bichos}`), na faixa e no certificado de adoção da tela final, com botão de imprimir ou salvar em PDF            |
| `canteiro`        | `canteiro`        | uma muda em pixel art por carta avaliada (reescrita vira dourada), calendário de estações com a `atual`; no fim, colheita animada                                                                                                  |
| `caneca`          | `caneca`          | a caneca enche a cada `aCada` cartas (das notas reais); a `conquista` exige as figurinhas listadas e as canecas cheias, e dá a figurinha dela                                                                                      |
| `caneta-vermelha` | `caneta`          | no editor, o "modo editora" mostra o original com as palavras cortadas riscadas (diff por palavra, só visual); as palavras salvas somam na temporada e passar do `limiar` dá a figurinha do `selo`                                 |

Ordem na tela continua uma coisa por vez: reação (com ou sem cena), selo, bastão, cena de cartas, charada, cena de charada, paraquedas. O certificado imprime só ele mesmo (o resto da página some na impressão).

## Charadas e jornal

Duas peças opcionais, uma por bloco do tema; sem o bloco, nada muda na tela. São decoração: nenhuma lê ou grava veredito, assunto, ideia ou edição. O motor é puro (`temporada/charadas.ts` e `temporada/jornal.ts`) e as telas ficam em `calibrar/temporada/charadas.tsx` e `jornal.tsx`.

| Peça     | Bloco      | O que faz                                                                                                                                                                                                      | Teclado                                                                                         |
| -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Charadas | `charadas` | uma pergunta de múltipla escolha abre numa janela em pontos do lote; depois da resposta, mostra se acertou, destaca a certa e o `comentario`; figurinha no primeiro acerto e quando todas saem certas          | Tab entra nas opções, as setas escolhem, Enter responde; Esc fecha como pular                   |
| Jornal   | `jornal`   | na tela final (todas as cartas com nota), um cartão abre a primeira página: cabeçalho, linha de edição, faixa de números, manchete, matérias em colunas, notas e expediente, montados com as contagens do lote | Esc fecha; com o jornal aberto, imprimir a página (botão ou atalho do navegador) imprime só ele |

### Charadas

- **Quando aparece:** no "Próxima" (evento `avancou`), quando a contagem de cartas avaliadas chega no `depoisDe`. Se coincidir com um marco, o marco vem antes. A janela espera a reação, o selo e o bastão saírem, e também espera se ela estiver escrevendo (comentário ou reescrita): nunca rouba o foco no meio de uma frase.
- **Uma por vez, uma vez só:** no máximo uma charada por "Próxima". A que ficou para trás (página recarregada, tema novo no meio do lote, duas com o mesmo `depoisDe`) vem na carta seguinte.
- **Nunca bloqueia:** o botão de pular está sempre visível, e Esc ou um clique fora fecham como pular. Pulada, ela não volta sozinha.
- **Tecla solta não responde:** a janela abre sozinha no meio do ritmo dela (seta, número, Enter), então o foco começa no título e não há atalho de letra. As teclas também não chegam aos atalhos do Calibrador por baixo.
- **Tela final:** uma linha discreta "Charadas: 3 de 4 certas". Se alguma ficou sem resposta (pulada ou que não chegou a aparecer), um botão ao lado deixa responder dali.
- **O que fica salvo:** `charadas` no documento da temporada, por id: `{ "escolha": 1, "certa": true }` (`escolha` nula = pulou). Estado antigo sem o campo continua válido. Resposta dada não muda.
- **Validação:** `certa` fora do intervalo das `opcoes` e ids repetidos recusam o tema (a tela cai no neutro e o validador mostra o caminho do erro); figurinha citada e não definida também. Arte que falta e duas charadas com o mesmo `depoisDe` são avisos.

### Jornal

Todos os textos aceitam estes marcadores:

| Marcador           | Valor                                                                       |
| ------------------ | --------------------------------------------------------------------------- |
| `{nome}`           | quem avalia                                                                 |
| `{casa}`           | casa escolhida (vazio sem casa)                                             |
| `{data}`           | a data em que ela abre o jornal, por extenso                                |
| `{total}`          | cartas do lote                                                              |
| `{avaliadas}`      | cartas com nota                                                             |
| `{enviaria}`       | cartas com "enviaria"                                                       |
| `{naoEnviaria}`    | cartas com "não enviaria"                                                   |
| `{reescritas}`     | cartas com "eu escreveria assim" (a mesma conta da doação)                  |
| `{kg}`             | o total da doação, formatado como no resto da temporada ("0 kg" sem doação) |
| `{figurinhas}`     | quantas figurinhas distintas ela tem                                        |
| `{bichos}`         | os nomes dos bichinhos, como no certificado ("os bichinhos" sem o bloco)    |
| `{ong}`            | a ONG escolhida ("a ONG escolhida" enquanto não houver)                     |
| `{charadasCertas}` | charadas respondidas certo ("0" sem charadas no tema)                       |
| `{charadasTotal}`  | quantas charadas o tema tem ("0" sem o bloco)                               |
| `{cenas}`          | quantas cenas do roteiro ela viu ("0" sem roteiro no tema)                  |

- Marcador sem valor vira texto vazio ou o padrão acima, nunca `{chave}` cru na tela; o espaço, o parêntese vazio ou o separador que sobrariam em volta são arrumados. Marcador que o jornal não conhece some (o validador avisa).
- O jornal recebe só contagens prontas, calculadas pelo Calibrador a partir das notas reais. Nome digitado por ela (ONG, bichinhos) nunca vira marcador.
- A faixa de números ("16 de 16 cartas", "11 enviaria", ...) é do motor e só diz fatos do lote; `"placar": false` tira.
- O layout segue a largura do papel: uma coluna no celular; no papel largo, matérias em colunas e as notas na coluna da direita. Na impressão em A4 sai o papel largo, em fundo branco, e o resto da página some.

## Roteiro (cenas e diário)

Peça opcional (`roteiro`); sem o bloco, nada muda na tela e nada a mais é contado. O motor é puro (`temporada/roteiro.ts`); a cena aparece pela camada das reações (`calibrar/temporada/motor-cliente.tsx`) e o diário fica em `calibrar/temporada/roteiro.tsx`.

Uma **cena** é uma fala do MORK, com capítulo, arte e efeito opcionais, que aparece **uma vez**, quando o `quando` dela acontece. Ela não bloqueia nada: aparece no mesmo lugar e do mesmo jeito das reações (o cartão junto do botão tocado, com o capítulo acima da fala). É decoração: não lê nem grava veredito, assunto, ideia ou edição.

### Gatilhos (`quando`)

Um objeto com **exatamente um** gatilho. Dois gatilhos juntos, ou um campo a mais, recusam o tema.

| Forma                                                       | Quando a cena acontece                                                                                                                      | `{n}` na fala                       |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| `{ "cartas": N }`                                           | ao chegar a N cartas avaliadas, no "Próxima" (nunca no clique do veredito)                                                                  | cartas avaliadas                    |
| `{ "evento": "...", "vez": N }`                             | na N-ésima vez do evento na temporada (`vez` opcional, padrão 1): `enviaria`, `nao_enviaria`, `assunto`, `ideia`, `reescreveu`, `alimentou` | quantas vezes o evento já aconteceu |
| `{ "seguidas": N, "veredito": "enviaria\|nao_enviaria" }`   | o mesmo veredito em N cartas seguidas (N de 2 a 100)                                                                                        | tamanho da sequência                |
| `{ "charada": "id", "resultado": "certa\|errada\|pulada" }` | logo depois de fechar aquela charada com aquele resultado (`resultado` opcional = qualquer um)                                              | cartas avaliadas                    |
| `{ "volta": true }`                                         | ao abrir (ou recarregar) a página com o lote começado e não terminado                                                                       | a carta em que ela está             |
| `{ "fim": true }`                                           | quando todas as cartas têm nota, no último "Próxima", antes do paraquedas do fim                                                            | cartas avaliadas                    |

### Regras

- **No máximo uma cena por ação.** Se duas casam, vale a primeira na ordem do tema. A que perdeu a vez espera a condição dela valer de novo: a de `evento` e a de `seguidas`, na próxima vez do evento; as de `cartas`, `charada` e `fim` não se perdem e saem na ação seguinte (qualquer que seja).
- **Cena de `evento` ou `seguidas`:** a fala da cena entra **no lugar** da fala em rodízio da reação daquele evento. O efeito e a arte da reação continuam, a não ser que a cena traga `arte` ou `efeito` próprios. Assim não vira mais uma coisa na fila. Se o tema não tem reação para o evento (`alimentou` sem bloco), a cena vira a própria reação.
- **Cena de `cartas`:** sem marco naquele "Próxima", ela é a reação do "Próxima" (efeito padrão `surge`). Com marco, o marco vem primeiro e a cena sai depois dele e do bastão, antes da charada e do paraquedas.
- **Cena atrasada:** tema novo com o lote no meio faz as cenas de `cartas` já passadas saírem uma por ação, na ordem do tema, até alcançar.
- **`seguidas`:** conta cartas, não cliques. Trocar o veredito da mesma carta não soma uma carta (a conta volta para antes dela); o veredito contrário zera. Desfazer uma nota e refazer conta como carta nova.
- **`volta`:** é a única que repete, no máximo **uma vez por dia** (somando todas as cenas de volta do tema). Primeiro as que ela ainda não viu, na ordem do tema; depois, a vista há mais tempo.
- **`casa`:** a cena só vale para quem escolheu aquela casa. As outras nem aparecem no diário.
- **Tempo na tela:** a cena fica o tempo de ler a fala (cresce com o texto, até 9 s) e cede a vez a qualquer reação que chegar: a ação dela vem primeiro, e o texto continua no diário.
- **Onde aparece:** na margem lateral (desktop) ou na faixa da barra fixa (celular), como toda reação; na tela final, que não tem nenhuma das duas, num cartão fixo no canto de baixo.
- **Acessível:** o capítulo e a fala vão para a mesma região de anúncio das reações; com `prefers-reduced-motion`, nada se mexe.
- **O que fica salvo** no documento da temporada: `cenas` (por id: `em`, a fala como apareceu e, na de volta, `ultima`), `vezes` (quantas vezes cada evento aconteceu), `sequencia` (o evento de veredito repetido e o tamanho da sequência) e `avancadas` (cartas no último "Próxima"). São contagens de eventos da temporada, nunca a nota de uma carta. Estado antigo sem os campos continua válido. Sem `roteiro` no tema, nada disso é contado.
- **Validação:** `quando` com dois gatilhos, `casa` que não existe em `casas`, `charada` que não existe em `charadas.itens` e ids repetidos recusam o tema (a tela cai no neutro e o validador mostra o caminho do erro). Arte que falta é aviso. O validador não sabe o tamanho do lote: `cartas` maior que o lote simplesmente não acontece.

### Diário

- Com `rotuloBotao`, um botão no cantinho abre uma janela com as cenas **já vistas**, na ordem em que ela viu, agrupadas por `capitulo` (cena sem capítulo entra no grupo da anterior). Cena ainda não vista não aparece: sem spoiler.
- Na tela final, a mesma lista é uma seção recolhível com o `titulo`, antes do jornal. Sem cena vista e sem `vazio`, a seção não aparece.
- O diário mostra a fala como apareceu, com os números daquele momento.

## Marcadores por campo

| Campo                                                                               | Marcadores                                                                                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `abertura.*`                                                                        | `{nome}`, `{total}`                                                                                                                                     |
| `eventos.*.falas`, `marcos[].titulo`, `marcos[].reacao.falas`, `pausa.reacao.falas` | `{nome}`, `{total}`, `{casa}`, `{bichos}`, `{bicho1}`, `{bicho2}`, `{bicho3}`                                                                           |
| `roteiro.cenas[].fala` e `capitulo`                                                 | `{nome}`, `{casa}`, `{n}`, `{total}`, `{kg}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}`            |
| `roteiro.titulo`, `rotuloBotao`, `vazio`                                            | os mesmos da fala, menos `{n}`                                                                                                                          |
| `final.*` (`eyebrow`, títulos, `recadoTitulo`, `recado`) e `doacao.fraseFinal`      | `{nome}`, `{total}`, `{kg}`, `{casa}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}`                   |
| `paraquedas.abertura`, `paraquedas.fim`                                             | `{nome}`, `{total}`, `{kg}` (total da doação), `{casa}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}` |
| `paraquedas.bilhetes[]`                                                             | os mesmos, mais `{n}` (o número do bilhete na sequência)                                                                                                |
| `paraquedas.kg`                                                                     | os mesmos, mas `{kg}` é o que ESTA reescrita soma (o `kgPorReescrita`), não o total                                                                     |
| `paraquedas.rotulo`                                                                 | `{nome}`                                                                                                                                                |
| `charadas.*` (rótulos, pergunta, opções, falas, comentário)                         | `{nome}`, `{casa}`                                                                                                                                      |
| `jornal.*`                                                                          | a tabela de "Jornal", acima                                                                                                                             |
| `doacao.comoFunciona`                                                               | `{kgAvaliacao}`, `{kgReescrita}`                                                                                                                        |
| `selo.titulo`, `instrucao`, `falas`                                                 | `{nome}`, `{n}` (página do álbum)                                                                                                                       |
| `quadro.episodio`                                                                   | `{n}`, `{empresa}`, `{assunto}`                                                                                                                         |
| `bichinhos.nomes.certificado.texto`                                                 | `{nome}`, `{bichos}`, `{kg}`, `{ong}`, `{data}`                                                                                                         |
| `onboarding.*`                                                                      | `{nome}`, `{total}`, `{kgAvaliacao}`, `{kgReescrita}`, `{casa}`                                                                                         |

Como cada um trata marcador sem valor:

- **Roteiro e jornal:** o marcador some e o que sobraria em volta é arrumado; nunca `{chave}` cru na tela.
- **Final e paraquedas:** todo marcador da lista tem valor (número vira "0", `{casa}` sem casa escolhida e `{bichos}` sem bichinhos viram texto vazio). Marcador fora da lista fica como foi escrito.
- **Falas dos eventos e dos marcos:** `{casa}` sem casa escolhida fica como foi escrito (use só em tema com casas).

`{bichos}` é sempre o nome dado ou, enquanto não houver, o jeito padrão do tema (`bichinhos.nomes.padrao`), como no certificado.

### Bilhetes do paraquedas

`paraquedas.bilhetes` saem **em ordem** (1º, 2º, 3º... e, acabada a lista, de volta ao 1º), nunca ao acaso, contados só por eles: a figurinha extra, o presente de kg da reescrita e os textos próprios `abertura` e `fim` **não gastam** um bilhete da lista. `{n}` é o número do bilhete na sequência e segue contando depois da volta (o 4º de uma lista de 3 repete o texto do 1º com `{n}` = 4). Sem `abertura` ou `fim` no tema, esses dois momentos usam o próximo da lista (e aí gastam um). O que fica salvo: `bilhetesLidos`.

## Arte SVG: o que passa no saneamento

**Passa:**

- só elementos de desenho: `svg`, `g`, `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, `text`, `tspan`, `defs`, gradientes, `stop`, `clipPath`, `mask` e `title`;
- animação interna: `animate`, `animateTransform`, `animateMotion`.

**Sai:**

- `script`, `foreignObject`, `image`, `use`, `a` e `style`;
- atributos `on*` e `style`;
- `href` que não seja `#id`;
- `url(...)` que não seja `#id`;
- `javascript:` e `data:`.

**Recusado por inteiro:**

- arquivo sem `<svg>` raiz;
- arquivo acima de 64 KB;
- arquivo com texto solto fora de `text`.

**Cores:** a arte guarda as próprias cores. O acento da casa só pinta o que o motor desenha em volta: brilho, etiqueta, pote e botões.
