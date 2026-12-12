# Temporadas do Calibrador

Uma temporada é uma camada de experiência por cima do Calibrador. Ela vale para qualquer avaliador que não seja o Luigi:

- **Modo carta única:** reações, figurinhas, marcos, pausa, bichinhos, doação e recado final.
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
3. Confira com `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador>`. O comando mostra erros e avisos (arte que falta, figurinha citada e não definida, SVG recusado) e não grava nada.
4. Abra `/interno/outbound/calibrar?lote=<lote>&avaliador=<avaliador>`.

Prints de demonstração:

- `pnpm outbound:demo`
- `pnpm exec tsx scripts/dev/temporada-2-shots.ts <1440|390> <avaliador>`: grava em `.outbound/qa/`.
- `pnpm outbound:demo` de novo, para zerar.

## Formato do `tema.json`

Textos aceitam marcadores:

| Marcador  | Valor            |
| --------- | ---------------- |
| `{nome}`  | quem avalia      |
| `{total}` | cartas do lote   |
| `{kg}`    | quilos da doação |
| `{casa}`  | casa escolhida   |
| `{n}`     | contagem         |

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

Ordem na tela: uma coisa por vez. Primeiro a reação do clique; depois o selo; por fim o paraquedas (no máximo 3 esperando). No desktop o paraquedas pousa no topo da coluna lateral; no celular, na faixa da barra fixa; na tela final, num cartão no canto de baixo.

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

Ordem na tela continua uma coisa por vez: reação, selo, bastão, paraquedas. O certificado imprime só ele mesmo (o resto da página some na impressão).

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
