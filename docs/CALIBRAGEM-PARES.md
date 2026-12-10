# Calibragem por pares: formato do lote

Para quem escreve as cartas de um lote de calibragem por pares (PRD-PROSPECT §15, plano 5).

Cada par são **duas cartas para o MESMO lead**, que diferem de propósito em uma coisa (de preferência
um atributo só: abertura, tamanho, prova, pedido...). No Calibrador elas aparecem lado a lado como A
e B, em ordem sorteada por avaliador; quem avalia escolhe A, B ou "nenhuma serve" e toca nas frases
ruins (ou boas). Nada é enviado.

## Arquivo

```json
{
  "lote": "calibragem-03",
  "model": "sessao",
  "pares": [
    {
      "par": "p01",
      "contactId": "ID-DO-CONTATO-NA-BASE",
      "cartas": [
        {
          "variante": "sem-prova",
          "estrategia": "S1",
          "motivo": "A empresa abriu um centro de distribuição novo em novembro.",
          "fatosUsados": ["noticia-1"],
          "atributos": { "abertura": "observacao", "tamanho": "curto", "prova": "sem", "pedido": "dois-dias" },
          "toques": [
            {
              "id": "t1",
              "offsetDays": 0,
              "assunto": "o CD novo de vocês",
              "corpo": "Oi Ana, tudo bem?\n\nVi a notícia do centro de distribuição que vocês abriram em novembro. Quando a operação dobra de tamanho, a conferência costuma ser o primeiro gargalo.\n\nFaz sentido uma conversa curta na quinta ou na sexta?\n\nAbraço"
            }
          ]
        },
        {
          "variante": "com-prova",
          "estrategia": "S1",
          "motivo": "A empresa abriu um centro de distribuição novo em novembro.",
          "fatosUsados": ["noticia-1", "case do galpão"],
          "atributos": { "abertura": "observacao", "tamanho": "curto", "prova": "case-galpao", "pedido": "dois-dias" },
          "toques": [
            {
              "id": "t1",
              "offsetDays": 0,
              "assunto": "o CD novo de vocês",
              "corpo": "Oi Ana, tudo bem?\n\nVi a notícia do centro de distribuição que vocês abriram em novembro. Fiz um sistema de conferência para um galpão em São Paulo que passou pela mesma virada.\n\nFaz sentido uma conversa curta na quinta ou na sexta?\n\nAbraço"
            }
          ]
        }
      ]
    }
  ]
}
```

Regras:

- `par`: id curto e único por lead no lote (letras, números, `.`, `-`, `_`).
- `contactId`: o id do contato na base. Vai no par, não em cada carta.
- `cartas`: **exatamente 2**. Se uma estiver errada, o par inteiro é rejeitado (meio par não serve).
- `variante`: rótulo seu para a versão (`"curta"`, `"com-prova"`). As duas precisam ser diferentes.
  Sem `variante`, viram `"1"` e `"2"`. Ela **nunca** aparece na tela.
- O resto da carta é igual ao formato de sempre (`estrategia`, `motivo`, `fatosUsados`, `atributos`,
  `toques`). Quem avalia lê só o t1 (assunto e corpo); as frases marcáveis são o assunto e cada frase
  do corpo, então escreva uma ideia por frase.
- Prefira pares que diferem em um atributo só: é o que deixa o `aprender` dizer quem venceu em quê.
- `"cartas"` (carta a carta) e `"pares"` podem vir no mesmo arquivo; o lote que tem pares abre no
  Calibrador no modo por pares.

## Comandos

```bash
pnpm outbound:cartas importar --file .outbound/calibragem/calibragem-03.json --simulada --dry-run
pnpm outbound:cartas importar --file .outbound/calibragem/calibragem-03.json --simulada
# avaliar: /interno/outbound/calibrar?lote=calibragem-03 (o seletor no topo troca entre Luigi e Alicia)
pnpm outbound:cartas aprender --lote calibragem-03
pnpm outbound:cartas aprender --lote calibragem-03 --avaliador alicia
pnpm outbound:cartas aprender --lote calibragem-03 --comparar luigi,alicia
```

O `importar` também mede o molde do lote (abertura, ponte e pedido repetidos); um formato em mais de
30% das cartas reprova as cartas que o usam (`--teto-molde` muda o teto).

## O jogo (pedido do Luigi, 2026-12-09)

O modo por pares pontua, dá carimbos e faz o MORK comentar cada gesto. Tudo sai das escolhas já gravadas
(vencedora, frases, comentário): recarregar devolve o mesmo placar. Regras em
`src/lib/outbound/calibragem-jogo.ts` (puro, testado em `tests/unit/outbound-calibragem-jogo.test.ts`).

- Pontos: escolher 10, cada frase marcada 15 (até 6 por par), comentário de 5 palavras ou mais 40 (mais curto, 15),
  bônus de sequência de 5 por par seguido com frase marcada (teto 20). Nada conta tempo.
- Carimbos: Primeiro risco, Caneta vermelha (10 ruins), Marca-texto (5 boas), Olho clínico (boa e ruim no mesmo par),
  Nenhuma serve e daí?, Nota na margem (5 comentários), Parecer (comentário de 25 palavras), Pente fino (5 pares
  seguidos com frase), Editora-chefe (lote completo). Para `alicia`, alguns têm nome com piscadela.
- A escolha do outro avaliador só aparece no colofão, no fim do lote (antes enviesaria).
- Link da Alicia: `http://localhost:3000/interno/outbound/calibrar?lote=calibragem-03&avaliador=alicia`.
- Screenshots: `pnpm exec tsx scripts/dev/calibrador-shots.ts` (joga o lote de demo `calibragem-pares`; rode
  `pnpm outbound:demo` depois para zerar).
