# Aquário interativo: plano em etapas (2026-12-11)

Pedido do Luigi: poder clicar, arrastar, configurar e ajudar os agentes, com funções novas que
interfiram no trabalho de verdade, de forma limpa e profissional. Uma etapa por vez, cada uma
entregue, conferida e commitada antes da próxima.

## Princípios

1. **Toda interação mexe em algo real**: uma demanda na fila, uma regra do revisor, o ritmo de
   envio, a calibragem. Nada é só enfeite.
2. **Limpo**: o palco continua calmo. As ações aparecem no clique (painel lateral), no arrastar
   (alvo que acende) ou no teclado. Nunca um painel cheio de botões.
3. **As leis continuam**: nada é enviado nem aprovado pelo console (o "aprovo" segue no terminal);
   toda mudança de regra fica no diário, com quem, quando, o antes e o depois, e pode ser
   desfeita; sem e-mail de lead na tela além do que já aparece.
4. **Guia e regras são provisórios** até a calibragem final (Luigi e Alicia). O que se ajustar
   aqui alimenta essa calibragem, não a substitui.

## Etapas

### 1. Ficha viva (clicar)

Clicar num agente abre um painel lateral com o trabalho dele:

- **O que está fazendo agora** e a fila dele (demandas abertas, com prioridade).
- **Números próprios**:
  - NIX: cartas escritas, nota média do revisor, reprovadas.
  - THAO: empresas pesquisadas, sem gancho, notícias recentes.
  - TAY: respostas a classificar, tempo até classificar.
  - MIRA: nota média, cartas abaixo de 7, traço que mais aparece em "apagaria".
  - ZED: demandas de plataforma.
  - MORK: envios do dia, teto, próximo gatilho.
- **Últimas entregas**, com link para onde o trabalho está (Calibrador, Hoje, Respostas, lote).
- **Atalhos de uma ação**:
  - TAY: "Abrir respostas pendentes".
  - NIX: "Ver cartas reprovadas".
  - MORK: "Pausar envio de cartas".

Com isso, o Aquário vira a porta de entrada do trabalho.

### 2. Dar trabalho arrastando (arrastar)

- Uma bandeja discreta lista o que espera alguém: empresas sem pesquisa, cartas reprovadas,
  respostas sem classificação e lotes parados.
- Arrastar um item até um agente cria a demanda certa para ele. Exemplos: empresa → THAO
  ("pesquisar"); carta reprovada → NIX ("reescrever"); lote → MIRA ("dar nota").
- O alvo acende só nos agentes que aceitam aquele item.
- Alternativa sem mouse: menu "Atribuir a…".
- A sessão do MORK executa a fila na ordem de prioridade.

### 3. Ajustes de cada agente (configurar)

Controles curtos, na ficha, que mudam as regras reais (`REGRAS_V3`, ritmo de envio):

| Agente | O que se ajusta                                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------- |
| NIX    | tamanho alvo do primeiro e-mail, formas de pedido aceitas, casos que podem ser citados (liga e desliga por caso), tom |
| MIRA   | nota de corte para reescrita (hoje 7) e peso de cada item da rubrica                                                  |
| THAO   | até quantos meses uma notícia conta como recente, segmentos e cargos do ICP                                           |
| TAY    | prazo para classificar uma resposta e o lembrete no Hoje                                                              |
| MORK   | teto diário de cartas, janelas e dias de envio; botão de pausar e retomar o envio                                     |

Cada mudança mostra o efeito antes de salvar ("com 120 palavras, 3 cartas do lote atual mudam
de nota"), pede confirmação e vai para o diário.

### 4. Conversar com cada agente

- O chat "Pergunte ao MORK" ganha a escolha de agente, cada um com a sua função e os seus dados.
- Exemplos: "MIRA, por que a carta da Fulwood tirou 6?" e "THAO, quais empresas estão sem gancho?".
- O chat só lê. Quando a resposta pede trabalho, ele oferece "Criar demanda" com um clique e
  confirmação.

### 5. Ensinar os agentes

- Na ficha do NIX e da MIRA aparece "Ensinar".
- Uma frase marcada como boa ou ruim (vinda de uma carta, de uma resposta de lead ou digitada)
  entra nas preferências que alimentam a calibragem.
- A MIRA mostra onde a nota dela discorda do Luigi e da Alicia.
- O efeito aparece no próximo lote ("3 exemplos novos desde o último lote").

### 6. Ao vivo

- As sinapses acendem com eventos reais, lidos a cada poucos segundos:
  - carta importada: um envelope vai do NIX ao MORK;
  - resposta na caixa: a bandeira do TAY sobe e um aviso discreto aparece;
  - lote com nota: a MIRA lê.
- O palco pode ser reorganizado arrastando (posições salvas por pessoa).
- Modo foco: só o agente escolhido e as ligações dele.

## Entregas

| Etapa                      | Commit    | O que ficou de pé                                                                                                          |
| -------------------------- | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1. Ficha viva              | `3d579c0` | Clicar num agente abre a ficha com fila, números próprios, últimas entregas e atalhos de uma ação.                         |
| 2. Dar trabalho arrastando | `c738bea` | A bandeja "Esperando alguém" vira demanda ao soltar no agente certo, com o menu "Atribuir a…" como alternativa sem mouse.  |
| 3. Ajustes                 | `6b519ed` | Cada ficha ajusta as regras reais, com prévia do efeito, confirmação, diário e desfazer.                                   |
| 4. Conversar               | `843b20b` | O chat fala com cada agente, só lê e oferece "Criar demanda" com confirmação.                                              |
| 5. Ensinar                 | `53ae0eb` | Frases boas, ruins e regras ensinadas ao NIX e à MIRA entram no próximo lote; a MIRA mostra onde discorda de quem calibra. |
| 6. Ao vivo                 | entregue  | Eventos reais a cada 10 s movem o palco, que pode ser reorganizado (salvo por pessoa e largura) e focado num agente.       |

## Ordem e critério de pronto

Uma etapa por vez, na ordem acima. Cada uma só está pronta com:

- funcionando com dados reais;
- testes verdes;
- prints em 1440, 1024 e 390;
- o Luigi aprovando.

A etapa 1 vem primeiro porque é a base das outras: a ficha é onde arrastar, configurar,
conversar e ensinar vão morar.
