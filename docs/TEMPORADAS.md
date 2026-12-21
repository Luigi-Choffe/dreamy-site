# Temporadas do Calibrador

Uma temporada é uma camada de experiência por cima do Calibrador. Ela vale para qualquer avaliador que não seja o Luigi:

- **Modo carta única:** reações, figurinhas, marcos, pausa, bichinhos, doação, charadas, roteiro (cenas e diário), mundo (o mini mundo que cresce com o trabalho), seletor da casa, jornal e recado final.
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
| Motor 3D (Three.js, baixado à parte)                 | `src/lib/outbound/temporada/tres/`                          | sim                               |
| Tema neutro e artes neutras                          | `src/lib/outbound/temporada/tema.ts` e `arte-neutra.ts`     | sim                               |
| **Tema pessoal** de um avaliador                     | `.outbound/temporadas/<avaliador>/tema.json` e `arte/*.svg` | **não** (`.outbound/` é ignorada) |
| Prints de uma temporada com tema pessoal             | `.outbound/qa/temporada-2/<avaliador>/`                     | **não**                           |

### Como o tema pessoal é tratado

- É lido só no servidor (`temporada/local.ts`), validado com zod e com cada SVG saneado.
- Chega ao navegador como props.
- Sem a pasta (CI, outra máquina, deploy), a tela usa o **tema neutro** e nada quebra.
- **Sem tema não é tema inválido.** Se a pasta existe e o tema não pôde ser usado naquela carga (JSON no meio de uma gravação, erro do esquema, uma arte USADA recusada), a página NÃO monta a temporada e não grava nada dela: montar a neutra sobre o mesmo documento marcaria a abertura como vista, e o tema dela, consertado, nunca mais abriria. A avaliação segue igual, e no uso local a página mostra os erros num aviso (`data-tema-invalido`). Em `local.ts`: `carregarTemaDaTela` devolve `invalido` com os erros.
- Um SVG ruim que o tema não usa vira aviso (só derruba o tema a arte que ele usa). O teto da pasta `arte/` (80 arquivos) nunca corta arte usada: as usadas vêm primeiro.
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
- `pnpm exec tsx scripts/dev/temporada-mundo-shots.ts <1440|390> <avaliador>`: o mundo e o seletor da casa (o tema precisa do bloco `mundo`); confere o ritual inteiro, a faixa sempre à vista, a construção nascendo no "Próxima", carinho e comida, a janela grande, recarregar sem repetir animação, a fluidez da digitação e a tela final. Aguenta um tema com todas as peças.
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
    // Opcional: a casa escolhida por um ritual, antes dos botões (ver "Seletor da casa"). Precisa de `casas`.
    "seletor": {
      "arte": "chapeu", // o objeto que escolhe: pousa no mascote e se mexe enquanto pensa
      "convite": "...", // fala antes das perguntas
      // 1 a 4 perguntas, cada uma com 2 a 6 opções; cada opção vota numa casa.
      "perguntas": [{ "pergunta": "...", "opcoes": [{ "texto": "...", "casa": "a" }] }],
      "pensando": ["Hum..."], // 1 a 6 falas enquanto pensa (a tela mostra até 3, uma por vez)
      "veredito": "Você é da", // anúncio; marcador {casa}
      "aceitar": "É a minha casa",
      "outra": "Prefiro escolher",
      "desempate": "a", // opcional
      "pular": "Pular", // sempre visível
    },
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
  // Opcional: o mini mundo que cresce com o trabalho (ver "Mundo").
  "mundo": {
    "nome": "Vila do Lote",
    "rotuloBotao": "Ver o mundo", // opcional (padrão "Ver o mundo"): abre a janela grande
    "vazio": "...", // opcional: texto antes da primeira construção
    "ceu": { "dia": "#8ecbf0", "tarde": "#f2a56b", "noite": "#1c2547" }, // opcional
    "chao": "#6fae5c", // opcional
    // 1 a 48, na ordem em que ocupam o terreno (da esquerda para a direita).
    "construcoes": [
      {
        "id": "id-simples",
        "nome": "Primeira casinha",
        "arte": "casa", // SVG do tema, com o pé do desenho na borda de baixo (ver "Artes do mundo")
        "tamanho": 2, // 1 a 4 (padrão 2)
        "camada": "meio", // opcional: "fundo", "meio" (padrão) ou "frente"
        "quando": { "cartas": 1 }, // exatamente UM gatilho (ver "Mundo")
        "casa": "id-da-casa", // opcional
        "fala": "{construcao} pronta, {nome}.", // opcional
        "modelo": "casa", // opcional (3D): id de `modelos`; sem ele, vira um totem com a arte 2D
        "lote": [6, -4], // opcional (3D): lugar fixo [x, z] a partir do centro da praça
      },
    ],
    // 0 a 10.
    "moradores": [
      {
        "id": "id-simples",
        "nome": "{bicho1}",
        "arte": "gato",
        "arteFeliz": "gato-feliz", // opcional
        "tipo": "anda", // opcional: "anda" (padrão), "voa" ou "parado"
        "quando": { "cartas": 2 }, // opcional: quando chega (ausente = desde o começo)
        "ate": { "cartas": 12 }, // opcional: quando vai embora
        "necessidades": true, // opcional: tem as barras e aceita carinho
        "bichinho": 0, // opcional: índice em `bichinhos.artes`
        "falas": ["Miau."], // opcional, até 6
        "modelo": "gato", // opcional (3D): id de `modelos`
      },
    ],
    "terreno": { "forma": "praca", "raio": 12 }, // opcional (3D): "praca" (padrão) ou "rua"
    // Opcional (3D), até 16 tipos: enfeites espalhados pela ilha, sempre no mesmo lugar.
    "decoracao": [{ "modelo": "arvore", "quantidade": 8, "faixa": "fora" }], // faixa: "dentro", "fora" (padrão) ou "borda"
    // Opcional: sem o bloco, ninguém tem barra.
    "necessidades": { "fome": "Fome", "carinho": "Carinho", "carinhoFeito": ["{morador} gostou."], "comFome": "..." },
    "marcador": true, // opcional: o losango sobre o morador selecionado e sobre o mascote
    "festa": "{mundo} inteiro comemora.", // opcional: frase do fim do lote
  },
  // Opcional: peças 3D low poly, por id (ver "3D low poly"). Até 80 modelos, cada um com 1 a 48 peças.
  "modelos": {
    "casa": {
      "escala": 1, // opcional
      "pecas": [
        { "forma": "caixa", "tamanho": [3.2, 2.2, 2.8], "pos": [0, 1.1, 0], "cor": "#f2e3c6" },
        { "forma": "prisma", "tamanho": [3.7, 1.5, 3.2], "pos": [0, 2.95, 0], "cor": "#b4503a" },
        {
          "forma": "caixa",
          "tamanho": [0.6, 0.6, 0.1],
          "pos": [-1, 1.35, 1.42],
          "cor": "#9fd0e6",
          "emissivo": "#ffcf6b",
        },
      ],
    },
  },
  // Opcional: cutscenes, filmes curtos em 3D (ver "3D low poly").
  "cinema": {
    "pular": "Pular", // opcional
    "rever": "Ver de novo", // opcional: o botão de cada cena no diário
    // 1 a 16 cenas.
    "cenas": [
      {
        "id": "id-simples",
        "quando": { "cartas": 8 }, // um gatilho do mundo, ou { "casa": true }
        "casa": "id-da-casa", // opcional
        "titulo": "A torre",
        "subtitulo": "...", // opcionais: o cartão de título
        "duracaoMs": 9000, // 3000 a 24000 (padrão 9000)
        "ceu": "noite", // "dia", "tarde", "noite" ou "agora" (padrão)
        "cenario": "mundo", // "mundo" (padrão) ou "vazio"
        "mao": 0.2, // opcional, 0 a 1: o balanço de câmera na mão
        "trilha": "calma", // opcional: "calma", "tensa" ou "festa" (ritmo visual, sem áudio)
        "elenco": [{ "id": "balao", "modelo": "balao", "pos": [-7, 7, -4] }], // 0 a 24
        "camera": [
          { "t": 0, "geral": true },
          { "t": 0.5, "alvo": "torre", "distancia": 16, "altura": 6, "angulo": -30 },
          { "t": 1, "pos": [4, 3, 12], "olha": [0, 2, 0] },
        ],
        "acoes": [{ "quem": "torre", "de": 0.25, "ate": 0.8, "tipo": "construir" }], // 0 a 32
        "efeitos": [{ "tipo": "estrelas", "de": 0.75, "ate": 1, "em": "torre" }], // 0 a 8
        "legendas": [{ "de": 0.3, "ate": 0.7, "quem": "MORK", "texto": "Metade do lote, {nome}." }], // 0 a 8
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

Ordem na tela: uma coisa por vez. Primeiro a reação do clique; depois o selo; por fim o paraquedas (no máximo 3 esperando). Com as peças das seções seguintes, a ordem completa é: reação (com ou sem cena), selo, bastão, cena de cartas, charada, cena de charada, paraquedas. A construção do mundo fica FORA dessa fila: nasce na faixa junto da ação. No desktop o paraquedas pousa no topo da coluna lateral; no celular, na faixa da barra fixa; na tela final, num cartão no canto de baixo.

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
| `{construcoes}`    | quantas construções do mundo ficaram prontas ("0" sem mundo no tema)        |
| `{mundo}`          | o nome do mundo (vazio sem mundo no tema)                                   |

- Marcador sem valor vira texto vazio ou o padrão acima, nunca `{chave}` cru na tela; o espaço, o parêntese vazio ou o separador que sobrariam em volta são arrumados. Marcador que o jornal não conhece some (o validador avisa).
- O jornal recebe só contagens prontas, calculadas pelo Calibrador a partir das notas reais. Nome digitado por ela (ONG, bichinhos) nunca vira marcador.
- A faixa de números ("16 de 16 cartas", "11 enviaria", ...) é do motor e só diz fatos do lote; `"placar": false` tira.
- O layout segue a largura do papel: uma coluna no celular; no papel largo, matérias em colunas e as notas na coluna da direita. Na impressão em A4 sai o papel largo, em fundo branco, e o resto da página some.

## Mundo (o mini mundo que cresce com o trabalho)

Peça opcional (`mundo`); sem o bloco, nada muda na tela. O motor é puro (`temporada/mundo.ts`, com os gatilhos em `temporada/gatilhos.ts`, o mesmo lugar que o roteiro usa) e a tela fica em `calibrar/temporada/mundo.tsx`. É decoração: não lê nem grava veredito, assunto, ideia ou edição.

Um diorama lateral (céu, chão, construções, moradores andando, o MORK de mascote) que fica **sempre à vista** enquanto ela trabalha e ganha uma construção quando o `quando` dela acontece.

### Gatilhos do mundo (`quando` e `ate`)

Um objeto com **exatamente um** gatilho. São os de estado do roteiro, mais a figurinha e a abertura (o mundo não tem `seguidas` nem `volta`).

| Forma                                                       | Quando vale                                                                       |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `{ "cartas": N }`                                           | com N cartas FECHADAS (nota dada e "Próxima" dado): nasce no "Próxima" da carta N |
| `{ "evento": "...", "vez": N }`                             | na N-ésima vez do evento na temporada (`vez` opcional, padrão 1)                  |
| `{ "charada": "id", "resultado": "certa\|errada\|pulada" }` | depois de fechar aquela charada (com aquele resultado, ou com qualquer um)        |
| `{ "figurinha": "id" }`                                     | ao ganhar a figurinha                                                             |
| `{ "abertura": true }`                                      | ao começar a temporada                                                            |
| `{ "fim": true }`                                           | quando todas as cartas têm nota, no último "Próxima"                              |

### Como o mundo funciona

- **Onde fica:** no desktop, um cartão preso ao pé da coluna de apoio, ao lado da barra do veredito (328 por 178 px em 1440), sem tirar espaço da carta. No celular, uma faixa compacta (72 px) dentro da barra fixa, acima dos botões, que ela pode recolher (fica gravado). Na tela final, o mundo inteiro, antes do diário e do jornal.
- **Reações com o mundo na tela:** no desktop, a reação lateral passa a ser um cartão deitado e baixo logo ACIMA do mundo, para não cobrir a construção que nasce ali nem o painel da carta. Sem `mundo` no tema, as reações ficam como sempre.
- **Bichinhos:** com pelo menos um morador ligado a um bichinho (`bichinho`), os bichinhos parados saem do cantinho e passam a morar no mundo. O botão de servir, o contador de kg e o álbum continuam no cantinho.
- **Construir:** a construção nasce com uma animação curta (poeira, andaime, sobe, brilho; 1,3 s), a faixa desliza até ela e o nome aparece por um instante. Acontece JUNTO da reação normal, fora da fila de "uma coisa por vez", e não bloqueia nada.
- **A `fala`** da construção só usa o balão do MORK se ele estiver livre naquele clique (sem reação, cena ou fila). Ocupado, a fala é descartada; a construção, não.
- **Estado:** o que existe é DERIVADO do documento da temporada (cartas fechadas, vezes dos eventos, figurinhas, charadas, casa). O documento só guarda a ordem em que as construções ficaram prontas (`mundo.feitas`), as barras (`mundo.barras`) e a faixa recolhida (`mundo.recolhida`). Recarregar mostra o mundo como estava, sem repetir animação. Tema novo no meio do lote: o que o estado já garante aparece pronto de cara.
- **O mundo nunca encolhe:** desfazer uma nota não derruba construção.
- **Terreno:** um lote por construção, da esquerda para a direita, na ordem do tema. Lote ainda vazio é só uma marca no chão (não diz o que vem).
- **Camadas:** `fundo` fica atrás, um pouco menor e mais alto no horizonte; `frente` passa na frente dos moradores.
- **Moradores:** `anda` passeia pela parte já ocupada (anda, para, senta, olha para o outro lado); `voa` cruza o céu de vez em quando; `parado` fica onde nasceu. Um único laço de animação por diorama, que escreve `transform` direto no nó (sem redesenhar a tela) e para com a aba oculta ou o mundo fora da tela. Balões de pensamento (`falas`) raros e curtos.
- **Mascote:** o MORK (com o que estiver vestindo do closet) fica ao lado da construção mais nova e anda até ela quando ela nasce.
- **Necessidades, sem castigo:** fome e carinho de 0 a 100, começando em 90 e 75. Por carta fechada a fome desce 5 e o carinho 2 (nunca pelo relógio). Servir uma porção soma 40 na fome dos moradores ligados a um bichinho (ou de todos, se nenhum for ligado). Carinho soma 30. Barra baixa não faz nada de ruim: só a arte normal em vez da feliz e, com fome abaixo de 25, a frase `comFome`.
- **Carinho:** tocar num morador mostra o cartãozinho com o nome, as barras e o botão de carinho; pelo teclado, Enter ou Espaço num morador em foco já faz carinho (coração subindo, `arteFeliz` por um instante, frase de `carinhoFeito`). Na faixa compacta do celular, o toque já é o carinho.
- **Losango (`marcador`):** flutua sobre o morador selecionado e sobre o mascote. Verde com a média das barras em 60 ou mais, amarelo de 30 a 59, laranja abaixo; o do mascote é a média do mundo.
- **Janela grande:** o botão abre o mundo numa janela, com o nome, a contagem, a lista do que já foi construído e quantas faltam, sem dizer o que são. Arrastar ou setas (Home e End vão às pontas) andam pelo mundo; Tab passa pelos moradores e construções.
- **Fim do lote:** o mundo completo na tela final, com a frase `festa`, confete nas cores da casa, luzes e todo mundo com a arte feliz.
- **Casa:** a cor da casa pinta o varal de bandeirinhas, o brilho da obra e o confete (o que o motor desenha, não as artes).
- **Céu:** segue a hora do navegador: dia (6h às 16h), tarde (16h às 19h), noite.
- **Acessível:** a faixa tem um resumo em texto ("Vila: 5 de 20 construções; a mais nova: X"); cada construção nova é anunciada na região das reações; as setas dentro do mundo não viram veredito no Calibrador. Com `prefers-reduced-motion`, o mundo fica parado: sem caminhada, sem laço, e a construção aparece sem animação.
- **Validação:** `quando` com dois gatilhos, ids repetidos, `casa`, `charada` ou `figurinha` que não existe e `bichinho` sem bichinho correspondente recusam o tema. Arte que falta é aviso.

### Artes do mundo

O diorama é medido em **unidades**; cada tela escolhe quantos pixels vale uma. A altura do diorama é sempre 5,5 unidades.

| Onde          | 1 unidade em 1440 | 1 unidade em 390 |
| ------------- | ----------------- | ---------------- |
| Faixa         | 24 px             | 13 px            |
| Janela grande | 44 px             | 26 px            |
| Tela final    | 34 px             | 20 px            |

- **Construção:** a altura desenhada é `tamanho` unidades (1 a 4); a largura segue a proporção do `viewBox`. Então `tamanho: 2` tem 48 px de altura na faixa de 1440 e 26 px na de 390. A âncora é o **centro da borda de baixo** do `viewBox`: desenhe o pé encostado na borda de baixo, sem margem. `viewBox` recomendado: `0 0 100 100` para coisas quadradas; mais estreito para torres (`0 0 50 100`) e mais largo para coisas baixas (`0 0 140 60`). A proporção aceita vai de 1:4 a 4:1. Em `fundo` a construção sai 14% menor.
- **Morador:** sempre 1,4 unidade de altura e de largura (34 px na faixa de 1440, 18 px na de 390). `viewBox` recomendado `0 0 100 100`, com os pés na borda de baixo e **olhando para a direita** (o motor espelha quando ele anda para a esquerda). `arteFeliz` usa a mesma caixa.
- **Seletor:** a arte do objeto é desenhada em 58 px, pousada sobre o mascote; `viewBox` quadrado, com a base do objeto na borda de baixo.
- As artes passam pelo mesmo saneamento das outras (ver "Arte SVG").

## Seletor da casa (o ritual da abertura)

Peça opcional (`abertura.seletor`); sem o bloco, a abertura mostra as casas como botões, como sempre. A tela fica em `calibrar/temporada/seletor.tsx` e a conta dos votos em `temporada/mundo.ts` (`casaDoSeletor`).

1. **Perguntas:** o objeto do tema pousa no mascote e faz as perguntas, uma por vez. Cada opção vota numa casa.
2. **Pensando:** o objeto se mexe e diz as falas de `pensando`, uma por vez (a tela mostra até 3).
3. **Anúncio:** a casa mais votada. O objeto para, a cor da casa toma o palco, o nome entra grande, com o lema e confete.
4. **Decisão:** `aceitar` marca a casa anunciada; `outra` abre os botões de sempre; `pular` está visível o tempo todo e também leva aos botões.

- **Empate:** ganha a casa do `desempate`, se ela estiver entre as empatadas; senão, a primeira das empatadas na ordem de `casas`.
- **Nada é gravado no ritual.** Aceitar só marca a casa nos botões (dá para trocar) e leva o foco ao botão de começar; a casa é gravada quando ela começa.
- **Teclado:** tudo por Tab e Enter; o foco fica preso na janela da abertura e as teclas não chegam aos atalhos do Calibrador. Com `prefers-reduced-motion`, sem animação e com uma fala só de `pensando`.
- **Validação:** o seletor precisa de `casas`; opção ou `desempate` apontando para casa que não existe recusa o tema.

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
- **`seguidas`:** conta cartas, não cliques. Trocar o veredito da mesma carta não soma uma carta (a conta volta para antes dela); o veredito contrário zera. Desfazer a nota (U) e marcar de novo na MESMA carta também não soma: a tela avisa o motor com `troca`.
- **Carta que fecha sem "Próxima" também avisa a temporada.** "Ver resumo" e "Rever esta carta" (mapa) fecham a carta da tela quando ela já tem veredito: a nota vai inteira (comentário e reescrita junto) e o motor recebe o `avancou` daquela carta, com marco, cutscene e cena. E o marco de uma carta que fechou sem aviso (gravação perdida) não some: sai no próximo "Próxima" (o mais alto que ficou para trás; os outros ficam registrados, com a figurinha de cada um).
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

## 3D low poly: modelos, vila e cinema

Três blocos opcionais e independentes do resto: `modelos` (peças 3D declaradas no tema), os campos 3D do `mundo` e `cinema` (cutscenes). Tudo roda no navegador com Three.js, **baixado à parte e só quando o tema tem `modelos` ou `cinema`**: quem não tem os blocos não baixa nada de 3D. Sem textura, modelo externo, fonte 3D ou rede: tudo é primitiva facetada, luz e cor.

### Convenções (valem para tudo)

- **Unidade:** livre; pense em **metros**. **y é para cima.** O chão é y = 0.
- **Origem do modelo:** o centro da base, no chão. Um modelo que começa em y = 0,3 fica flutuando (o validador avisa).
- **Frente:** o modelo olha para **+z**. Na vila, o motor gira cada construção para a frente dela olhar para a praça.
- **`pos`** de uma peça é o **centro** dela. **`rot`** é em graus, aplicado na ordem X, depois Y, depois Z.
- **Escala típica:** uma casa tem de 3 a 4 de largura e de 3,5 a 4,5 de altura (parede de uns 2,2 mais o telhado); uma torre, de 7 a 9; uma árvore, de 4 a 5; **um morador, perto de 1** (de 0,8 a 1,3). A praça tem uns 5 de raio com o `terreno.raio` padrão (12).
- **Cores** em hex de 6 dígitos. O motor varia uns 3% a luminosidade de cada face (sempre igual), para o low poly não ficar com cara de plástico.

### Peças (`modelos.<id>.pecas[]`)

| `forma`    | Medidas                                            | Como nasce                                                                                                |
| ---------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `caixa`    | `tamanho: [x, y, z]`                               | centrada em `pos`                                                                                         |
| `plano`    | `tamanho: [x, 0, z]` (o y é ignorado)              | deitado no chão (use para tapete, lago, calçada), olhando para cima                                       |
| `prisma`   | `tamanho: [x, y, z]`, `parede` opcional (0 a 0,95) | **telhado de duas águas**: a cumeeira corre ao longo de **z**, a empena triangular fica na frente e atrás |
| `cilindro` | `raio`, `altura`, `raioTopo` e `lados` opcionais   | de pé (eixo y); `raioTopo` menor faz um tronco de cone; `lados` padrão 8                                  |
| `cone`     | `raio`, `altura`, `lados` opcional                 | de pé, ponta para cima                                                                                    |
| `piramide` | `raio`, `altura`, `lados` de 3 a 12 (padrão 4)     | como o cone; com 4 lados, os **cantos** ficam nos eixos (veja abaixo)                                     |
| `esfera`   | `raio`, `lados` opcional (o detalhe; padrão 8)     | centrada em `pos`                                                                                         |
| `toro`     | `raio`, `tubo`, `lados` opcional                   | um anel **de pé**, com o furo olhando para z; `rot: [90, 0, 0]` deita o anel                              |

- **`prisma`:** por padrão é só o telhado (um triângulo estendido). Para a cumeeira correr de lado a lado (a fachada mostra a água do telhado, não a empena), gire a peça: `rot: [0, 90, 0]` (e troque x por z no `tamanho`). Com `parede: 0.6`, os primeiros 60% da altura sobem retos antes das águas: é a **casa inteira numa peça só**.
- **`piramide` de 4 lados:** o `raio` é do centro até o canto; o lado da base mede `raio × 1,41`. Para as faces ficarem alinhadas com as paredes de uma caixa, use `rot: [0, 45, 0]`.
- **`emissivo`:** a peça acende. De dia quase não aparece; de tarde e de noite ela brilha, ganha um halo em volta e, para as seis primeiras construções com peça acesa de bom tamanho (0,25 ou mais), uma luz quente de lampião que ilumina a parede e o chão (as outras ficam só com o brilho e o halo). O halo é proporcional à peça (umas três vezes a medida do meio dela): uma janela ganha um halo de janela; um olho de 0,1, um brilho de 0,3.
- **`opacidade`** (0 a 1): vidro, facho de luz, água.
- **`anima`:** movimento leve e contínuo de UMA peça: `girar` (em volta do `eixo`), `balancar` (vai e volta; `amplitude` em radianos), `flutuar` (sobe e desce; `amplitude` em unidades) ou `pulsar` (cresce e encolhe; `amplitude` é a fração). `periodoMs` padrão 2400. Com movimento reduzido, a peça fica na pose de descanso.

Exemplo de um modelo simples (uma árvore): `{ "pecas": [ { "forma": "cilindro", "raio": 0.25, "altura": 1.6, "lados": 6, "pos": [0, 0.8, 0], "cor": "#7a5230" }, { "forma": "cone", "raio": 1.4, "altura": 2.4, "lados": 7, "pos": [0, 2.6, 0], "cor": "#3f8f3a" } ] }`.

### A vila em 3D

- **Lotes:** sem `lote`, o motor distribui as construções em anéis em volta da praça, de forma determinística pela ordem do tema e pelo tamanho de cada modelo: `frente` mais perto do centro, `meio` depois, `fundo` num anel próprio, mais longe. Poucas formam um arco no fundo da praça, de frente para a câmera; muitas fecham a volta. O lugar de cada uma **não muda** quando outra fica pronta. Com `terreno.forma: "rua"`, elas ficam dos dois lados de uma rua. `lote: [x, z]` fixa o lugar (o motor não confere sobreposição de lote fixo).
- **A ilha cresce com a vila:** o chão é uma ilha flutuante do tamanho do que ela já construiu (com uma construção, uma ilha pequena; com trinta, a ilha inteira). Grama em dois tons, praça de lajotas, um anel de pedras em volta dela e um caminho de pedras até cada construção pronta.
- **O que não foi construído não aparece** (sem spoiler). Construção ou morador **sem `modelo`** aparece como um totem: a arte 2D num plano de pé, virado para a câmera.
- **`decoracao`:** `dentro` = na beira da praça, do lado de dentro, repartidos pela volta e de frente para o meio (banco, poste); `fora` = no gramado (árvore, arbusto, flor); `borda` = na beirada da ilha. Nunca cai em cima de um lote (pronto ou não), de um caminho ou de outro enfeite; na praça, a passagem até a porta de cada construção fica livre; e enfeite alto (mais de 1,8) não nasce na frente, do lado da câmera geral. Enfeite que ficar colado na câmera encolhe e sai da frente. Quem não acha lugar fica de fora, sem erro (o validador avisa quando um tipo fica com zero ou com menos da metade). Sem `decoracao`, o motor espalha tufos de grama e pedrinhas neutros.
- **Lugar e número fixos:** a decoração é sempre espalhada sobre a vila INTEIRA (todos os lotes e caminhos do tema), e cada enfeite tem um lugar e um número que não mudam quando uma construção fica pronta. Da vila de agora só aparecem os que cabem na ilha de agora (ela cresce com as cartas); a cutscene mostra os mesmos. Dois pedidos do mesmo modelo (árvore `fora` e árvore `borda`) são um tipo só, numerado em sequência.
- **Praça cheia:** com muitas construções em volta, as passagens até as portas tomam a beira inteira da praça. Para o enfeite de `dentro` não ficar sem lugar, a passagem estreita depois de metade das tentativas e, no fim, deixa de valer.
- **Quem anda:** fica aquém da beira da praça (onde moram os bancos e os postes de `dentro`); na forma `rua`, anda pela faixa livre, sem entrar nos lotes.
- **Céu e luz** seguem a hora real: dia (06h a 16h), tarde (16h a 19h), noite. `mundo.ceu` e `mundo.chao` tingem o céu e a grama.
- **Moradores** com `tipo: "anda"` passeiam pela praça com um pulinho, viram para onde vão e, de tempos em tempos, param e olham em volta; `voa` dá voltas no alto batendo asa; `parado` fica num canto da praça.
- **A janela grande** ("Ver o mundo") abre em 3D quando o tema tem `modelos` e o navegador tem WebGL: arrastar gira, rolar ou pinçar aproxima, dois cliques numa construção chegam perto dela e mostram o nome. No teclado: setas giram e inclinam, `+` e `-` aproximam, `0` volta para a vista geral, e a lista "Já construído" leva a câmera a cada construção (é também o caminho do leitor de tela). O botão "Ver em 2D" volta para a vista de sempre (é nela que se cuida dos moradores). A faixa viva continua em 2D.
- **Sem WebGL**, a janela mostra a vista 2D. Com `prefers-reduced-motion`, o 3D abre parado: sem giro automático nem passeio, e só redesenha quando ela mexe.

### Cinema (cutscenes)

Um filme curto em 3D, em tela cheia, com barras de cinema, cartão de título, legendas e **pular sempre à vista** (botão, Esc; Enter com o foco no botão). Nunca bloqueia nem altera nota. Aberta ou pulada, conta como vista.

- **`quando`:** os gatilhos do mundo (`cartas`, `evento` com `vez`, `charada`, `figurinha`, `abertura`, `fim`) e mais `{ "casa": true }` (logo depois de a casa ser confirmada). A cena só toca quando o gatilho **passa a valer**: tema novo com o lote no meio não despeja cutscene atrasada.
- **Tempo:** `t`, `de` e `ate` são frações de 0 a 1 da `duracaoMs`.
- **`cenario`:** `mundo` mostra a vila com o que ela **já** construiu naquele momento (e a decoração); `vazio`, só o chão da praça e o elenco (mais quem tiver ação na cena).
- **`elenco`:** objetos extras só desta cena. `visivel: false` começa escondido, até um `surgir` ou `cair`.
- **Dublê:** se o elenco usa o mesmo `modelo` de um morador presente, é ele mesmo em cena: o morador que passeia pela praça **não aparece nesta cena** (não ficam dois iguais). Para ter os dois, dê uma ação qualquer ao morador (`quem: "<id do morador>"`); para tirar da cena um morador que não tem dublê, use `{ "quem": "<id>", "de": 0, "ate": 0.02, "tipo": "sumir" }`.
- **`camera`** (2 a 12 quadros, em ordem de `t`), três formas, sem misturar campos:
  - `{ "t", "pos", "olha" }`: posição e mira em coordenadas do mundo;
  - `{ "t", "alvo", "distancia", "altura", "angulo" }`: órbita em volta de uma construção, de um morador ou de alguém do elenco (padrões 9, 4 e 30). **O ângulo conta a partir da frente do alvo:** 0 = de frente para a fachada, 90 = pelo lado +x dele, 180 = por trás, negativo = pelo outro lado. Assim a cena não depende de onde o motor pôs o lote. (Para morador, que anda e vira, o ângulo conta a partir de +z.) A câmera olha para o meio da altura do alvo. **Alvo que ainda não existe cai para a vista geral**; alvo que nasce na própria cena (com `construir`, `surgir` ou `cair`) já pode ser mirado antes;
  - `{ "t", "geral": true }`: a ilha inteira no quadro, de três quartos.
  - A câmera passa por todos os quadros numa curva contínua (sem tranco), sai parada do primeiro e chega parada ao último. `mao` põe um balanço leve de câmera na mão (0 = trilho firme).
- **`acoes`** (`quem` é elenco, construção ou morador): `mover` (`para`: posição no mundo), `girar` (`valor`: graus em y, ou `para`: graus em [x, y, z]), `escalar` (`valor`), `surgir` (cresce com mola), `sumir`, `pular` (`valor`: altura), `flutuar` (`valor`: altura do vai e vem), `cair` (`valor`: de que altura; quica ao pousar) e **`construir`**: a construção nasce peça por peça, de baixo para cima, com andaime, poeira e as luzes acendendo no fim. `suave`: `entra`, `sai`, `ambos` (padrão) ou `linear`. Quem tem `surgir`, `cair` ou `construir` fica escondido até a ação começar.
- **`efeitos`:** `confete` (nas cores da casa quando não há `cor`), `fogos` (sem `em`, sobem acima do telhado mais alto e clareiam a vila a cada estouro), `estrelas`, `coracoes`, `folhas`, `brilho` e `poeira`. `em` é um id ou um ponto `[x, y, z]`; sem ele, o centro da praça.
- **`trilha`** (sem áudio): `calma` deixa as partículas e a mão mais mansas; `tensa` e `festa`, mais ligeiras.
- **`legendas`:** uma por vez (se as janelas se cruzam, vale a que começou por último); aceitam os marcadores da fala do roteiro. O cartão de título fica nos primeiros 2,6 s (no máximo 30% do filme) e a legenda espera ele sair.

**Ordem na tela** (uma coisa por vez): reação do clique → **cutscene** → selo → bastão → cena própria do roteiro → charada → paraquedas → aviso do jogo. Uma cutscene por ação: se duas casam, a segunda toca na ação seguinte. A de `casa` toca logo depois da escolha, mesmo com a apresentação aberta; a de `abertura` espera a apresentação acabar e toca antes da primeira carta; a de `fim` abre a tela final.

**A fila não perde nada nem atropela ninguém:**

- **A fila mora no documento** (`cinemaNaFila`): a cutscene disparada que ainda não tocou (o prólogo esperando a apresentação, a segunda da mesma ação) volta para a fila ao abrir a página e toca um instante depois. Vista (ou pulada), sai da fila.
- **Mudança sem evento também dispara.** A resposta de uma charada e a figurinha de um presente entram no documento sem passar por um evento; o motor confere a borda mesmo assim (`aposMudar`): a cutscene de `{ "charada": id }` e a de `{ "figurinha": id }` tocam. Com a charada ou o presente na tela, a cutscene espera ele fechar.
- **Espera quem ela abriu.** Cutscene e charada não abrem por cima de uma janela que ELA abriu (mapa, diário, quadro, a vila): esperam fechar. A exceção é a cutscene que nasceu de uma ação dentro da vila (o caso resolvido, a platina): toca por cima dela. Ao sair, o foco volta para dentro da janela aberta, nunca para a carta escondida atrás.
- **Espera ela parar de escrever, de verdade:** cutscene, selo e charada só abrem com o foco fora de um campo de texto há 400 ms e sem botão do mouse apertado (no mousedown em "Salvar" o campo perde o foco antes do click; abrir ali engolia o clique). O foco inicial da cutscene é a cena, não o "Pular": Esc pula, Tab chega aos botões.
- **Não demora:** com uma cutscene a caminho, a reação que está na tela fica só o mínimo (600 ms). A tela final espera a cutscene do fim por no máximo 5 s (a temporada nunca segura uma tela da avaliação).
- **O bastão não trava a fila:** ele sai sozinho uns segundos depois de o mar acender, se ela não mexer nele por 20 s, e quando ela dá a próxima nota ou segue para a próxima carta.
- **"Ver de novo" do diário** fica desligado enquanto outra cutscene toca ou espera a vez.

**Diário:** com `roteiro` no tema, cada cutscene vista aparece no topo do diário (janela e tela final), na ordem em que ela viu, com o botão `rever`. Rever não grava nada.

**Sem movimento ou sem WebGL:** com `prefers-reduced-motion`, a cena vira uma sequência parada: o cartão de título sobre o quadro do meio da cena e depois uma legenda por vez (cada uma com o quadro do meio da janela dela), com o botão "Continuar". Sem WebGL, o mesmo, sobre um céu em degradê. Se o motor 3D não chegar em 1,5 s, o filme começa só com o cartão e as legendas, e a imagem entra quando chegar.

**O que fica salvo** no documento da temporada: `cinema: { [id]: { em } }` (leitura tolerante). **Validação:** modelo, casa, charada, figurinha, alvo, `quem` ou `em` que não existem recusam o tema com o caminho do erro; o validador avisa de modelo sem uso, de quem vai virar totem, de modelo fora do chão e de duas cenas no mesmo gatilho.

### Ferramenta de autor

`pnpm exec tsx scripts/dev/temporada-modelos-shots.ts <avaliador>` grava em `.outbound/qa/modelos/<avaliador>/`, sem precisar do servidor:

- `modelos-dia.png` e `modelos-noite.png`: a folha de contato, cada modelo sozinho, com o quadriculado de 1 unidade, um boneco de 1 de altura e as medidas;
- `cena-<id>-000.png` a `-100.png` e a tira `cena-<id>.png`: cinco quadros de cada cutscene, com as barras, o cartão e a legenda;
- `--modelo <id> --gira`: quatro vistas do mesmo modelo; `--cena <id> --t 0.42`: um quadro exato; `--vila 1,8,20`: o diorama com as N primeiras construções, de dia, de tarde e de noite, e os quadros por segundo;
- `--tela 390x844` (celular), `--ceu`, `--casa`, `--gpu` (placa de vídeo da máquina);
- a ferramenta não conhece o lote dela: em cada cena aparecem só as construções e os moradores que o gatilho da cena garante (no `fim`, tudo; `cartas` compara com as cartas do gatilho; `evento`, `charada` e `figurinha` só valem se forem o gatilho da própria cena; morador com `ate` já satisfeito fica de fora). `--mundo tudo` mostra a vila inteira e todos os moradores.

`scripts/dev/temporada-cinema-shots.ts <1440|390> <avaliador>` percorre o lote demo inteiro e confere as cutscenes e o diorama na tela de verdade.

## Jogo da vila: interações, caso, missões e troféus

Quatro peças opcionais e NEUTRAS que fazem da vila um jogo: tudo o que existe nela responde ao mouse (`mundo.interacoes`, com `mundo.personagens` e `mundo.aderecos`), um mistério de detetive (`caso`), pedidos de quem mora lá (`missoes`) e conquistas com platina (`trofeus`). As regras são puras e ficam em `src/lib/outbound/temporada/jogo.ts`; a tela, em `calibrar/temporada/vila.tsx`.

### Regra de ouro: o jogo nunca toca na calibragem

- Nada do jogo bloqueia, atrasa ou muda nota. Tudo acontece DENTRO da janela da vila; fora dela, só um aviso curto e não modal ("Pista nova na vila"), que é o último da fila de "uma coisa por vez" e some sozinho.
- **Nada do jogo pode depender do veredito das cartas.** Em `quando` e `ate` de interação, personagem, adereço, pista, acusação, missão e troféu, o esquema RECUSA `evento: "enviaria"`, `evento: "nao_enviaria"` e `seguidas` (erro com o caminho). O objetivo de missão não tem forma de veredito. Valem: `cartas` (fechadas), `evento` neutro (`assunto`, `ideia`, `reescreveu`, `alimentou`), `charada`, `figurinha`, `abertura`, `fim` e os gatilhos do próprio jogo.
- A recusa vale também por tabela: pista com `onde`, missão com `de` ou `visitar`, e troféu com `viu` num alvo que só existe por causa de um veredito (construção ou morador com gatilho de veredito) são erro; `figurinha` que é a recompensa de `eventos.enviaria` ou `eventos.nao_enviaria` também. E "todas" (`interacoes`, `construcoes`) nunca conta o que depende de veredito.
- Fora do jogo nada mudou: construção do mundo, roteiro e cinema continuam aceitando os gatilhos de sempre.

### Quem existe na vila

```jsonc
"mundo": {
  // Gente (até 16): fica num posto e conversa.
  "personagens": [
    { "id": "id-simples", "nome": "até 40", "papel": "até 60", // opcional, vai na etiqueta
      "modelo": "<id de modelos>",
      "posto": "<id de construção OU de adereço>", // opcional
      "quando": { "caso": "aberto" }, "ate": { "cartas": 12 } } // opcionais
  ],
  // Coisas soltas no chão (até 24).
  "aderecos": [
    { "id": "id-simples", "nome": "até 40", "modelo": "<id>",
      "perto": "<id de construção>", "em": [x, z], // um dos dois; sem nenhum, o motor acha lugar na `faixa`
      "faixa": "dentro|borda|fora", // padrão "fora"
      "escala": 1, "quando": { ... }, "ate": { ... } }
  ],
  "decoracao": [{ "modelo": "arvore", "quantidade": 8, "faixa": "fora", "nome": "Árvore" }], // `nome` (novo, opcional): a etiqueta do enfeite
  "interacaoPadrao": { "rotulo": "Olhar de perto", "falas": ["{alvo}."] }, // opcional: a de quem não tem nenhuma
  "interacoes": { "<alvo>": [ { ...interação... } ] } // até 120 alvos, até 8 por alvo
}
```

- **Alvo:** o id de uma construção, morador, personagem ou adereço; ou `enfeite:<id do modelo>` para todos os enfeites daquele modelo. Construção, morador, personagem e adereço não repetem id entre si.
- **Personagem com `posto`:** fica na frente do posto (um passo para o lado da porta), olhando para a praça. Enquanto o posto não existe (construção ainda não construída, adereço fora do `quando`), ele **anda pela praça** como um morador e vai andando para o posto quando ele passa a existir. Sem `posto`, anda sempre. Dois personagens no mesmo posto ficam um de cada lado.
- **Adereço:** `em` fixa o lugar; `perto` procura um canto livre colado na construção; sem nenhum, o motor acha lugar na `faixa` (`dentro` = beira da praça, do lado de dentro; `fora` = o primeiro vão livre do gramado; `borda` = além da última construção). Cabe coisa grande (um terreno de 8 de largura). Cada adereço **reserva o lugar dele como um lote**: enfeite nunca nasce em cima, a ilha cresce para caber os adereços presentes, e fora da praça ele olha para ela, como as construções. O lugar não muda com o `quando` (só a presença).
- **Quem não tem entrada em `interacoes`** (ou só tem missão, carinho e ração) ganha a interação padrão: nada na vila fica mudo. O validador avisa de cada alvo sem interação própria.

### Interação

```jsonc
{ "id": "id-simples", // único dentro do alvo
  "rotulo": "até 28: o verbo do botão e da etiqueta (Conversar, Bater na porta)",
  "quando": { ... }, "ate": { ... }, // opcionais
  "quem": "até 40", // quem fala no balão (padrão: o nome do alvo)
  "falas": ["até 220 cada, 1 a 6"], // um clique, uma fala
  "repete": "ultima", // depois de vista: "ultima" (padrão) mostra só a última; "roda" recomeça da primeira
  "gesto": "pular|girar|balancar|tremer|crescer|acender|dormir", // opcional
  "efeito": "coracoes|brilho|confete|folhas|poeira|estrelas|fumaca", // opcional
  "da": { "figurinha": "<id>", "pista": "<id de caso.pistas>" }, // opcional, UMA vez, quando ela vê a interação inteira
  "missao": "<id de missoes.itens>", // esta interação oferece (e depois recebe) a missão
  "carinho": true, "racao": true } // só morador com barras: fazem o que os botões da vista 2D fazem
```

- Precisa de `falas`, a não ser que seja de `missao`, `carinho` ou `racao` (uma coisa só por interação).
- **Vista:** a interação conta como vista quando ela chega à última fala (com uma fala só, ao abrir). O documento guarda, por alvo, os ids vistos. Enfeite: a vista é por TIPO (ver uma árvore conta para todas), mas cada enfeite responde ao mouse e conta separado para a missão de achar vários.
- Marcadores nas falas: os da temporada (`{nome}`, `{casa}`, `{bicho1}`, `{mundo}`...) e `{alvo}` (o nome do objeto).
- **Na tela (3D):** mouse em cima de qualquer coisa: cursor de mão, a coisa levanta e cresce um nada, ganha um aro na cor da casa e uma etiqueta com o nome, o papel e o verbo da próxima interação. Clique: a câmera chega perto (quem anda para e olha para ela), o gesto e o efeito acontecem e abre um balão preso na coisa, com a cauda apontando para quem fala. Com mais de uma interação, um menu com todas (pista, missões, o que é novo, o que já viu; com mais de quatro, rola dentro do balão); com uma só, ela acontece direto. Clique fora ou Esc fecha a conversa (a câmera volta e o foco retorna para onde ela estava: o botão da lista ou a vila); outro Esc fecha a janela. Quem está no posto é visto do lado da praça, com o posto atrás.
- **Marcadores flutuando:** lupa = pista esperando ali; `!` dourado pulando = missão pronta para entregar; `?` na cor da casa = missão para ouvir; `!` pequeno = interação que ela ainda não viu. Some quando não há nada novo. (Enfeite: o marcador fica no primeiro daquele modelo.)
- **Lista ao lado:** tudo o que existe, por grupo (gente, moradores, construções, coisas, enfeites), com os mesmos botões. O nome faz o que o clique na vila faz; em enfeite, cada clique no nome vai para o próximo daquele modelo. É o caminho do teclado e do leitor de tela, e funciona igual na vista 2D (a conversa fica parada no painel) e sem WebGL. Com movimento reduzido não há aproximação de câmera nem gesto; o balão abre do mesmo jeito.

### `caso`: o mistério

```jsonc
"caso": {
  "titulo": "até 60", "chapeu": "até 30", "detetive": "até 40 (marcadores valem)",
  "abertura": "até 480", "rotuloBotao": "até 28 (padrão: Caderno do caso)",
  "investigar": "até 28 (novo, opcional: o verbo de pegar a pista; padrão Investigar)",
  "aviso": "até 60 (novo, opcional: o aviso fora da janela; padrão Pista nova na vila; {n})",
  "anotar": "até 28 (novo, opcional: o botão do cartão da pista achada; padrão Anotar no caderno)",
  "contagem": "até 60 (novo, opcional: a linha do quadro; padrão {n} de {total} pistas no caderno)",
  "vitima": { "nome": "até 40", "texto": "até 200", "modelo": "<id>", "arte": "<arte>" }, // opcional; com modelo ou arte, ganha retrato no cartão do caso
  "suspeitos": [ // 3 a 6
    { "id": "...", "nome": "até 40", "papel": "até 60", "personagem": "<id de mundo.personagens>",
      "modelo": "<id>", "arte": "<arte>", "ficha": "até 240", "alibi": "até 200" }
  ],
  "pistas": [ // 3 a 24, na ordem do caderno
    { "id": "...", "titulo": "até 50", "texto": "até 320",
      "tipo": "objeto|relato|documento|foto|pegada", // só o ícone (padrão objeto)
      "quando": { "cartas": 3 }, // opcional: sem ele, liberada desde o começo
      "onde": "<alvo da vila>", // sem `onde`, entra direto no caderno quando libera
      "modelo": "<id>", // opcional: o objeto que aparece ao lado do `onde` até ela pegar
      "fala": "até 220", // opcional: o que quem está ali diz ao entregar
      "quem": "até 40", // novo, opcional: quem diz a `fala` (padrão: o nome do alvo de `onde`)
      "inocenta": ["<suspeito>"], "aponta": ["<suspeito>"] } // só para o motor explicar um erro
  ],
  "culpado": "<id de suspeitos>",
  "acusacao": {
    "quando": { "fim": true }, // opcional (padrão: fim do lote)
    "chamado": "até 60", // novo, opcional: a frase que chama ela de volta quando a acusação libera (padrão: A acusação está liberada)
    "rotulo": "até 28", "pergunta": "até 120", "confirmar": "até 60 ({suspeito})", "faltam": "até 160",
    "certo": { "titulo": "até 60", "texto": "até 400 ({suspeito})" },
    "errado": { "titulo": "até 60", "texto": "até 240 ({suspeito})", "porSuspeito": { "<id>": "até 240" } },
    "pena": "até 200 ({suspeito})" // opcional
  }
}
```

- **Marcador que abre a frase ganha maiúscula:** `{bicho1} se enroscou` com o nome padrão "o gatinho" vira "O gatinho se enroscou" (começo do texto, depois de ponto, exclamação, interrogação ou quebra de linha). No meio da frase, e em texto que é só o marcador (um apelido), fica como veio. Vale para todos os textos da temporada.
- **Liberar e achar:** a pista é liberada quando o `quando` dela vale (pistas acumulam e nunca vencem; tema novo com o lote no meio libera de uma vez tudo o que já valia). Liberada e com `onde`, ela espera na vila: a faixa mostra o selo "2 pistas na vila", o objeto ganha a lupa (e o `modelo` da pista aparece ao lado, se o `onde` for construção ou adereço) e o menu dele ganha o verbo de investigar. Achar = clicar: o objeto treme e brilha, quem está ali diz a `fala`, e o cartão da pista aparece e voa para o caderno. Sem `onde`, a pista já entra no caderno ao liberar. Interação (`da.pista`) e missão (`premio.pista`) também põem pista no caderno.
- **Várias pistas no mesmo `onde`:** valem. Com uma só esperando ali, o botão é o verbo de investigar; com mais de uma, cada botão leva o TÍTULO da pista (cortado em 28), e os objetos (`modelo`) se alternam dos dois lados da porta, sem se empilhar. O menu do balão mostra todas as ações do alvo (com mais de quatro, rola dentro do balão).
- **Caderno** (uma aba da janela, e um botão próprio na faixa e na tela final): quadro de cortiça com o cartão do caso, os suspeitos (retrato fotografado do modelo, ou a arte, ou a inicial; papel, ficha, álibi) e as pistas achadas. Liberada e não achada aparece como "???" com "Procure em: <nome do lugar>". Em cada suspeito ela marca "suspeito" ou "descartado" (carimbo, só anotação dela). Clicar numa pista e depois num suspeito estica (ou tira) um barbante entre os dois: puro brinquedo, fica salvo.
- **`caso: "aberto"`** marca na primeira vez que o caderno é MOSTRADO, venha ela pela aba ou pelo botão da faixa (que já abre a janela no caderno).
- **O chamado da acusação:** quando o `quando` da acusação passa a valer, o motor avisa uma vez (`acusacaoLiberada` no resultado): um aviso curto com o `chamado`, dentro da janela ou fora dela. E o chamado FICA: na faixa e na tela final, o botão do caderno vira o botão da acusação, cheio, até o caso fechar; a aba do caderno ganha o ponto dourado. A tela final tem o mesmo botão do caderno e o selo "N pistas na vila" da faixa.
- **Acusação:** o botão só aparece depois do `quando` e nunca abre sozinho. Errou: o texto do `porSuspeito` (ou o genérico) e, se ela já tem no caderno uma pista que `inocenta` aquele suspeito, o motor lembra o título dela; o suspeito ganha o carimbo "inocente" e ela tenta de novo, sem limite e sem castigo. Acertou: o caso fecha, com o número de tentativas.

### `missoes`

```jsonc
"missoes": {
  "rotulo": "até 24 (padrão: Missões)",
  "itens": [ // 1 a 24
    { "id": "...", "titulo": "até 50", "de": "<alvo da vila que dá e recebe>",
      "quando": { ... }, // opcional
      "pedido": ["1 a 4 falas, até 220"], "aceitar": "até 28 (padrão: Aceitar)",
      "objetivo": { "cartas": 2 },
      "andamento": "até 80 ({feito}, {total})", "feita": ["1 a 4 falas"],
      "premio": { "figurinha": "<id>", "pista": "<id>" } } // opcional
  ]
}
```

Objetivos (um por missão). Nenhum trava a missão:

| Objetivo                                   | Conta                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `{ "cartas": n }`                          | cartas fechadas DEPOIS de aceitar. O pedido nunca passa do que faltava no lote na hora do aceite: `min(n, cartas que faltam)`. Sem nenhuma por fechar, a missão nasce cumprida.                                                |
| `{ "reescritas": n }`                      | reescritas DEPOIS de aceitar. Reescrever é escolha dela: o validador avisa que pode nunca fechar.                                                                                                                              |
| `{ "visitar": ["<alvo>", ...] }`           | QUALQUER interação concluída com o alvo depois de aceitar: uma fala vista até o fim (rever conta), uma pista achada ali, um pedido de missão ouvido ou entregue ali, um carinho (e a ração, que é de todos os que têm barras). |
| `{ "enfeites": "<modelo>", "quantos": n }` | n enfeites DIFERENTES daquele modelo clicados depois de aceitar. O esquema recusa pedir mais que a `quantidade` do tema; o validador confere com o que a vila INTEIRA realmente posiciona e avisa se não couber.               |
| `{ "carinho": n }`                         | carinhos depois de aceitar.                                                                                                                                                                                                    |
| `{ "racao": n }`                           | porções servidas na TEMPORADA INTEIRA (`servidas` do documento), antes ou depois do aceite: as porções acabam (uma por carta), então não dá para "servir de novo".                                                             |
| `{ "pistas": n }`, `{ "charadas": n }`     | n pistas no caderno; n charadas respondidas (certas ou erradas).                                                                                                                                                               |

Fluxo: `?` sobre quem dá; ela clica, lê o pedido (um clique, uma fala) e aceita ou deixa para depois; a aba Missões mostra o andamento; cumprida, o marcador vira o `!` dourado e ela ENTREGA clicando em quem pediu: falas, prêmio, confete. Várias ao mesmo tempo; nunca vencem. A missão aparece na interação que tem `missao` (com o `rotulo` dela); se nenhuma interação a oferece, o motor oferece em `de`, com o título como verbo.

### `trofeus` e a platina

```jsonc
"trofeus": {
  "rotulo": "até 24 (padrão: Troféus)",
  "itens": [{ "id": "...", "titulo": "até 50", "texto": "até 140", "secreto": true, "arte": "<arte>", "quando": { ... } }], // 1 a 40
  "platina": { "titulo": "até 50", "texto": "até 200", "figurinha": "<id>", "arte": "<arte>" } // opcional
}
```

Ganhar troféu: aviso curto com brilho e a aba Troféus com a grade, a conta e a barra ("Platina: 62%"). `secreto` esconde título e texto até ganhar. Com TODOS ganhos sai a platina (com a figurinha dela): fogos sobre a vila e todo mundo pulando. Um troféu pode depender de outro (`{ "trofeu": "<id>" }`), menos dele mesmo.

### Gatilhos do jogo (valem em roteiro, cinema, mundo, interações, missões e troféus)

| Gatilho                                       | Vale quando                                                                      |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `{ "pista": "<id>" }`                         | a pista está no caderno                                                          |
| `{ "pistas": n }` / `{ "pistas": "todas" }`   | n pistas (ou todas) no caderno                                                   |
| `{ "caso": "aberto" }`                        | ela abriu o caderno pela primeira vez                                            |
| `{ "caso": "resolvido" }`                     | acertou o culpado                                                                |
| `{ "caso": "de-primeira" }`                   | acertou sem errar nenhuma vez                                                    |
| `{ "missao": "<id>" }`                        | entregou a missão                                                                |
| `{ "missoes": n }` / `"todas"`                | n missões entregues (ou todas)                                                   |
| `{ "viu": "<alvo>" }`                         | viu ao menos uma interação do alvo (`"interacao": "<id>"` pede aquela)           |
| `{ "interacoes": n }` / `"todas"`             | n interações vistas; "todas" = só as que é CERTO alcançar (ver abaixo)           |
| `{ "construcoes": "todas" }`                  | todas as construções da casa dela que é certo alcançar (ver abaixo)              |
| `{ "figurinhas": n }`                         | n figurinhas diferentes no álbum (conta as de veredito: o validador avisa)       |
| `{ "carinhos": n }`                           | carinhos feitos desde que o tema tem jogo                                        |
| `{ "racoes": n }`                             | porções servidas na temporada inteira (`servidas`), com ou sem jogo no documento |
| `{ "trofeu": "<id>" }`, `{ "platina": true }` | ganhou o troféu; ganhou a platina                                                |

- **"todas" só exige o que é certo de alcançar.** Ficam de fora: o que depende de veredito; alvo que SOME (morador, personagem ou adereço com `ate`) e interação com `ate`; e alvo, construção ou interação cujo `quando` depende de uma escolha que pode nunca acontecer: `evento: "reescreveu"` ou charada com `resultado` (certa, errada, pulada). Charada sem `resultado` conta (fechar a charada é certo).
- **No cinema:** `quando` aceita os gatilhos do jogo (a cutscene de `caso: "resolvido"` toca logo depois do acerto, por cima da janela da vila; o diorama sai enquanto ela toca e volta depois). `acoes[].quem`, `efeitos[].em` e a câmera relativa (`alvo`) aceitam personagens e adereços, que entram na cena como os moradores. O dublê vale para personagem também; em `cenario: "vazio"` não há ninguém da vila para esconder, e o elenco pode usar o modelo de um personagem à vontade.
- **Quem está na cutscene:** em cenário "mundo", só os personagens e adereços que estão na vila AGORA (`quando` e `ate` valem como na janela): quem só existe depois do caso não aparece no prólogo, e quem já foi embora não volta.
- **No roteiro:** cena com gatilho do jogo é cena própria (como a de `cartas`) e sai na primeira ação depois de o gatilho valer, na mesma fila (uma por ação). Com a janela da vila aberta, a cena é registrada na hora (entra no diário) e o cartão dela espera a janela fechar. Se ela recarregar a página antes de fechar a janela, o cartão não volta: a cena fica só no diário.
- **Com a janela aberta, a vila acompanha:** personagem, adereço, MORADOR e CONSTRUÇÃO que passam a existir (uma pista achada, a ração servida ali) aparecem sem reabrir: a cena 3D guarda tudo o que o tema tem e mostra o que existe agora. A construção que nasce cresce com poeira de obra. Só quando a novidade não cabe na ilha montada a cena é refeita (a ilha cresce).

### O que fica salvo

No documento da temporada, em `jogo` (leitura tolerante, listas com teto de 200, nada quebra com tema trocado no meio): `vila: { vistas: { "<alvo>": ["<id>"] }, enfeites: { "<modelo>": [índices] }, carinhos, racoes }`, `caso: { aberto?, pistas: { "<id>": em }, marcas: { "<suspeito>": "suspeito|descartado|inocente" }, fios: [["<pista>", "<suspeito>"]], acusacoes: ["<suspeito>"], resolvido? }`, `missoes: { "<id>": { aceita, base: { cartas, reescritas, carinhos, racoes }, visitou: [...], enfeites: [...], entregue? } }`, `trofeus: { "<id>": em }`, `platina?`. Nunca uma nota, um assunto, uma ideia ou uma edição.

### Gravação: o que ela faz não se perde

- **Por rota, não por Server Action.** O progresso da temporada é gravado com `fetch` em `POST /interno/outbound/calibrar/temporada/gravar` (sessão antes de tudo, só a coleção `temporadas`, origem conferida). Motivo: o Next despacha uma action por vez por cliente, e a da temporada na frente seguraria a gravação das NOTAS; e o `fetch` com `keepalive` sobrevive à saída da página.
- **Quando grava:** cliques seguidos se agrupam (700 ms); uma ação do jogo (pista, missão, acusação, marca) vai NA HORA; ao sair da página (`pagehide`, aba escondida), ao desmontar e ao fechar a janela da vila, o que faltava vai já. Se falhar, tenta de novo sozinha (até seis vezes, cada vez mais espaçado).
- **Duas abas:** cada aba grava o documento inteiro. No servidor, o que SÓ CRESCE é unido ao que já estava salvo, nunca substituído: interações vistas, pistas, acusações, missões (vale o aceite mais antigo e a entrega), troféus, platina e figurinhas. Anotações que ligam e desligam (marcas e barbantes) são de quem grava por último; o carimbo de inocente volta pelas acusações. O resto do documento é de quem grava por último.
- **Duas abas, o resto do documento:** além do jogo e das figurinhas, a união do servidor (`unirComOSalvo`) cobre tudo o que só cresce: cutscenes vistas (`cinema`), cenas do roteiro (`cenas`), charadas respondidas, cortes, selos, construções do mundo (`mundo.feitas`), marcos e os contadores (vale o maior). Uma aba velha que grava depois não apaga a cutscene, a cena ou a construção feita na outra.
- **Janelas e teclado:** com uma janela da temporada aberta, o fundo da página fica `inert` (não recebe foco nem clique); só diálogos, o cinema e as regiões de aviso continuam ativos. As setas da faixa do mundo só são capturadas na janela grande.
- **Validador, o que não aparece em cena:** `avisosDo3d` avisa de modelo sem tamanho (largura ou altura menor que 0,01) e de elenco que começa invisível e não tem ação de entrada (`surgir` ou `cair`).

### Conferir

- `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador> [cartas do lote]`: o resumo do jogo (alvos com interação própria e na padrão, pistas por carta, missões por doador, troféus) e os avisos: alvo sem interação própria; enfeite que a vila INTEIRA não consegue posicionar (ou põe menos da metade); missão que pode travar (pede mais enfeites do que a vila põe, pede reescritas, quem dá ou quem é visitado vai embora com `ate`); pista em alvo que vai embora; troféu que pede mais do que o tema tem ou que usa `{figurinhas: n}` (conta figurinha de veredito); `ate` que acontece antes do `quando`; e CHAVE QUE O MOTOR NÃO CONHECE (um `quanto` no lugar de `quando` some calado na leitura: agora vira aviso com o caminho). Com o tamanho do lote: pista, troféu ou missão de ração que não cabe nele, e missão de cartas que o motor vai reduzir.
- `pnpm exec tsx scripts/dev/temporada-modelos-shots.ts <avaliador> --vila 8`: o diorama já mostra personagens e adereços.
- `pnpm exec tsx scripts/dev/temporada-modelos-shots.ts <avaliador> --jogo [--alvo a,b|todos] [--gpu]`: sem servidor e sem gravar nada. `jogo-vila.png` é a vila inteira (tudo construído, todo mundo presente) com uma etiqueta em cada coisa clicável, o nome e quantas interações ela tem; em âmbar, quem não tem fala própria e cai na interação padrão. `jogo-<alvo>.png` é a coisa em foco, com a câmera de perto, o aro, o balão da primeira fala e o menu com todos os verbos (os que têm `quando` saem marcados "depois"). Sem `--alvo`, as seis coisas com mais interações. A moldura (etiqueta, balão, menu) é desenhada pela ferramenta: parecida com a da tela, não a mesma.
- `pnpm exec tsx scripts/dev/temporada-jogo-shots.ts 1440 <avaliador>`: com o servidor no ar, joga o lote demo inteiro pela lista (acha as pistas, aceita e entrega missões, erra e acerta a acusação, confere a platina) e garante que nenhuma nota mudou por causa do jogo. É dele que saem os prints do caderno, da acusação, das missões e dos troféus, que são telas da página: `.outbound/qa/jogo/<avaliador>/1440/`.

## Marcadores por campo

| Campo                                                                               | Marcadores                                                                                                                                                               |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `abertura.*`                                                                        | `{nome}`, `{total}`                                                                                                                                                      |
| `eventos.*.falas`, `marcos[].titulo`, `marcos[].reacao.falas`, `pausa.reacao.falas` | `{nome}`, `{total}`, `{casa}`, `{bichos}`, `{bicho1}`, `{bicho2}`, `{bicho3}`                                                                                            |
| `roteiro.cenas[].fala` e `capitulo`                                                 | `{nome}`, `{casa}`, `{n}`, `{total}`, `{kg}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}`, `{construcoes}`, `{mundo}` |
| `roteiro.titulo`, `rotuloBotao`, `vazio`                                            | os mesmos da fala, menos `{n}`                                                                                                                                           |
| `final.*` (`eyebrow`, títulos, `recadoTitulo`, `recado`) e `doacao.fraseFinal`      | `{nome}`, `{total}`, `{kg}`, `{casa}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}`                                    |
| `paraquedas.abertura`, `paraquedas.fim`                                             | `{nome}`, `{total}`, `{kg}` (total da doação), `{casa}`, `{bichos}` (e `{bicho1}`...), `{charadasCertas}`, `{charadasTotal}`, `{figurinhas}`, `{cenas}`                  |
| `paraquedas.bilhetes[]`                                                             | os mesmos, mais `{n}` (o número do bilhete na sequência)                                                                                                                 |
| `paraquedas.kg`                                                                     | os mesmos, mas `{kg}` é o que ESTA reescrita soma (o `kgPorReescrita`), não o total                                                                                      |
| `paraquedas.rotulo`                                                                 | `{nome}`                                                                                                                                                                 |
| `mundo.construcoes[].fala`                                                          | os da fala do roteiro (menos `{n}`), mais `{construcao}` (o nome dela)                                                                                                   |
| `mundo.nome`, `rotuloBotao`, `vazio`, `festa`                                       | os da fala do roteiro, menos `{n}` e `{kg}`                                                                                                                              |
| `mundo.moradores[].nome`                                                            | `{bicho1}`, `{bicho2}`, `{bicho3}`, `{nome}` (e os outros da temporada)                                                                                                  |
| `mundo.necessidades.carinhoFeito`, `comFome`                                        | `{morador}`                                                                                                                                                              |
| `mundo.interacoes.*.falas` e `quem`, `missoes.itens[].pedido` e `feita`             | os da fala do roteiro (menos `{n}`), mais `{alvo}` (o nome de quem fala)                                                                                                 |
| `caso.*` (título, chapéu, detetive, abertura, vítima, ficha, álibi, texto da pista) | os da fala do roteiro (menos `{n}`); na acusação, também `{suspeito}`                                                                                                    |
| `cinema.cenas[].titulo`, `subtitulo`, `legendas[].quem` e `texto`                   | os da fala do roteiro; `{n}` é o número de cartas do gatilho (no `fim`, o lote inteiro)                                                                                  |
| `abertura.seletor.*`                                                                | `{nome}`; em `veredito`, `aceitar` e `outra`, também `{casa}` (a casa anunciada)                                                                                         |
| `charadas.*` (rótulos, pergunta, opções, falas, comentário)                         | `{nome}`, `{casa}`                                                                                                                                                       |
| `jornal.*`                                                                          | a tabela de "Jornal", acima                                                                                                                                              |
| `doacao.comoFunciona`                                                               | `{kgAvaliacao}`, `{kgReescrita}`                                                                                                                                         |
| `selo.titulo`, `instrucao`, `falas`                                                 | `{nome}`, `{n}` (página do álbum)                                                                                                                                        |
| `quadro.episodio`                                                                   | `{n}`, `{empresa}`, `{assunto}`                                                                                                                                          |
| `bichinhos.nomes.certificado.texto`                                                 | `{nome}`, `{bichos}`, `{kg}`, `{ong}`, `{data}`                                                                                                                          |
| `onboarding.*`                                                                      | `{nome}`, `{total}`, `{kgAvaliacao}`, `{kgReescrita}`, `{casa}`                                                                                                          |

Como cada um trata marcador sem valor:

- **Roteiro, mundo, cinema, seletor e jornal:** o marcador some e o que sobraria em volta é arrumado; nunca `{chave}` cru na tela.
- **`{construcoes}` e `{mundo}`** também valem no final e no paraquedas (são marcadores da temporada inteira).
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
