# Prompt — proposta Dreamy OS (SDR com IA) para a Grand Thera

Gerado em 2026-10-08 para colar no agente de propostas do ChatGPT (que já tem o modelo de proposta da Dreamy carregado). O texto abaixo da linha é o prompt inteiro. Premissas que o Luigi deve confirmar antes de enviar estão marcadas com **[CONFIRMAR]**.

---

Você vai escrever uma proposta comercial completa, em português do Brasil, usando o modelo de proposta da Dreamy que já está carregado nesta conversa. Mantenha a estrutura e a identidade visual do modelo e preencha cada seção com o conteúdo abaixo. Não invente clientes, logos, depoimentos ou métricas próprias da Dreamy: toda projeção de resultado deve estar rotulada como meta ou estimativa, nunca como promessa. Não use travessão (— ou –) em nenhum ponto do texto. Tom: direto, de sócio para sócio, sem jargão de agência e sem adjetivos de venda (nada de "inovador", "líder", "exclusivo", "revolucionário").

## 1. Quem propõe e para quem

**Proponente:** Dreamy (CNPJ 58.522.033/0001-81), representada por Luigi Choffe, Sócio fundador. Site: www.dreamy.app.br. A Dreamy constrói sistemas sob medida, agentes de IA e produtos de nova receita digital, e opera a própria prospecção com a plataforma descrita nesta proposta.

**Cliente:** Grand Thera Technologies (www.grandthera.com), Florianópolis, SC. Contato: [NOME DO DECISOR], [CARGO]. A Grand Thera vende IA de decisão para empresas que precisam agir sobre risco financeiro e operacional antes que ele chegue ao resultado: a camada de dados TheraOS, os agentes AIT (prever, prescrever e executar) e a orquestração TroIA. Posicionamento em inglês, enterprise, "built for production, not pilots", com cases em gestora de ativos digitais, private equity imobiliário, celulose (manutenção preditiva), compliance, seguradora, rede de POS, assessoria de investimentos, varejista de energia, serviços de saúde e multi-family office. Presença institucional com TOTVS, Oracle Brasil e BTG Pactual.

**O que a Grand Thera pediu:** a mesma operação de vendas outbound que a Dreamy roda para si mesma, entregue como serviço: um SDR operado por humano e IA, com campanhas de e-mail personalizadas, agentes de IA e painel de acompanhamento, operado pela Dreamy, para gerar conversas e reuniões qualificadas com decisores financeiros e operacionais.

## 2. O que é o Dreamy OS (descreva isto na seção "A plataforma")

Explique que a Grand Thera não compra uma ferramenta: contrata uma operação de prospecção pronta, com time de IA, cockpit e um operador humano (Luigi) que responde pelo resultado. Cubra os seis blocos abaixo, cada um em um parágrafo curto ou lista:

**a) O time de IA (um maestro e cinco cadeiras).**

- Maestro: coordena o time, distribui o trabalho, monitora a operação e presta contas em um briefing diário.
- Redator: escreve cada e-mail na voz do executivo da Grand Thera. Assunto, abertura e gancho são únicos por pessoa, a partir do perfil público (LinkedIn, site da empresa) e da base. Texto puro, 50 a 120 palavras, uma ideia por e-mail, uma pergunta curta que se responde em uma linha. Nenhum e-mail pede reunião no primeiro contato.
- Analista de Leads: importa as bases, valida quem está no perfil ideal (ICP), descarta cargos fora do alvo, agrupa colegas da mesma empresa e decide quem merece abordagem e em que onda.
- Gestor de Respostas: lê cada resposta no dia, classifica (interessado, não agora, encaminhou, opt-out, fora do perfil), pausa a sequência de quem respondeu, cria a tarefa de follow-up e prepara o contexto para a reunião.
- Engenheiro: mantém domínio, DNS, caixa de respostas, integrações e o motor de envio funcionando; corrige falhas antes de virarem problema.
- Analista de Dados: cadeira ativada quando a operação pedir, para análise de resposta por segmento e ajuste de ângulo.

**b) O motor de envio (o que garante que o e-mail chega e não queima o domínio).**

- Sequência de 4 toques por pessoa em cerca de 17 dias (dia 0, +3, +7, +7). Cada toque traz um ângulo novo: cena de dor do setor, remoção de objeção, prova com fonte ou simulação rotulada, encerramento educado com opt-out humano.
- Subdomínio de envio dedicado da Grand Thera com SPF, DKIM e DMARC configurados; aquecimento com rampa de volume (começa em 15 por dia e sobe até o teto contratado); envios só em dias úteis, janela 09:00 às 17:30, gotejados ao longo do dia, nunca em lote.
- Guard-rails automáticos: a campanha pausa sozinha se a taxa de bounce passar de 3%, qualquer opt-out, bounce ou reclamação entra em supressão permanente no mesmo dia, e um linter bloqueia vocabulário de e-mail marketing, frases-carimbo de IA e números sem fonte antes de qualquer envio.
- Gate humano: nenhuma copy sai sem aprovação formal do cliente (aprovação registrada por hash; qualquer alteração exige nova aprovação).
- Toque prévio no LinkedIn: antes do primeiro e-mail, a fila do dia lista cada contato com o link do perfil para um convite de conexão, o que aumenta a taxa de resposta ao e-mail. **[CONFIRMAR: feito pela Dreamy com acesso ao perfil do executivo, ou pelo próprio executivo da Grand Thera com a lista pronta]**

**c) O cockpit (o painel que a Grand Thera acessa).**

- Acesso por login por link mágico, sem senha, para até [3] pessoas da Grand Thera. **[CONFIRMAR número]**
- Visão geral: funil por campanha (inscritos, enviados, entregues, respostas, interessados, reuniões), saúde da entrega (bounce, reclamação, pausas), briefing do dia escrito pela IA.
- Pipeline (kanban de 8 estágios): o negócio nasce e avança sozinho quando o lead é contatado e quando responde; a partir de "interessado" a Grand Thera arrasta para reunião, proposta e fechado.
- Hoje: tarefas vencidas, interessados sem follow-up, toques de LinkedIn do dia.
- Agenda: previsão dia a dia do que sai nos próximos 10 dias, antes de sair. Sem caixa-preta.
- Conta do contato: linha do tempo unificada (e-mails enviados, respostas, notas, tarefas, toques).
- Respostas: cada fala do prospect com a classe e a sugestão de resposta da IA, para o humano aprovar.
- Demandas: a Grand Thera pede ajustes no painel (novo segmento, mudar ângulo, pausar empresa); o pedido vira item na fila do time e volta com resolução registrada.
- Gestão do time: o que cada cadeira entregou, fila e ritmo, como em qualquer equipe.
- Pergunte ao MORK: chat com a IA sobre a operação ("quantas respostas em seguros esta semana?", "quem está sem follow-up?"), sem acesso a dados pessoais e sem executar ações.

**d) Privacidade e conformidade.** E-mails dos contatos nunca vão para prompts de IA nem para logs; os dados ficam em banco próprio por cliente; assinatura com razão social e CNPJ da Grand Thera em todo envio; opt-out humano em todas as sequências; base de supressão permanente.

**e) O operador humano.** Luigi Choffe opera a plataforma para a Grand Thera: define ICP e segmentos com o cliente, aprova internamente a copy antes de levar para aprovação do cliente, acompanha a entrega diariamente, trata respostas sensíveis, entrega relatório semanal e participa de uma reunião quinzenal de 30 minutos de ajuste de rota.

**f) O que a Grand Thera faz.** Indicar o executivo remetente (quem assina os e-mails; sugestão: fundador ou diretor comercial), aprovar a copy de cada campanha (uma rodada por campanha), responder interessados dentro de 24 horas úteis e realizar as reuniões geradas.

## 3. Estratégia de mercado para a Grand Thera (seção "Estratégia e campanhas")

Explique que a plataforma funciona por campanhas segmentadas por setor, cada uma com cena de dor própria e sequência própria. Proponha este plano inicial, deixando claro que a definição final acontece na imersão:

**ICP sugerido:** empresas brasileiras de médio e grande porte (a partir de 300 funcionários ou receita acima de R$ 100 milhões) **[CONFIRMAR faixa]**, com ERP e várias fontes de dados, onde uma decisão financeira atrasada custa caro. Decisores: CFO, Diretor Financeiro, Head de FP&A, Tesouraria, Diretor de Operações, CIO/Head de Dados. Máximo de 2 pessoas por empresa.

**Campanhas sugeridas (uma por mês, acumulando):**

1. Serviços financeiros (gestoras, assessorias de investimento, family offices, seguradoras): churn de carteira que a área só vê no resgate, conciliação manual que não escala, exposição a risco que aparece no fechamento.
2. Energia e utilities (comercializadoras, distribuidoras): ERP fragmentado e visibilidade comercial que chega atrasada.
3. Indústria com ativos críticos (celulose, papel, alimentos, redes de equipamentos em campo): manutenção corretiva que vira parada e vira caixa; IoT + IA preditiva.
4. Saúde e serviços recorrentes (redes de clínicas, operadoras, serviços B2B): sistemas fragmentados escondendo o resultado real por unidade.
5. Real estate e private equity: precificação dinâmica e retorno ajustado a risco.

**Ângulo central de todos os e-mails:** "seu sistema conta o que já aconteceu; a decisão chega tarde". Prova permitida nos e-mails: dados de mercado com fonte citada e os cases públicos da própria Grand Thera (sem nomes de clientes, salvo autorização do cliente). Cada e-mail termina com pergunta de baixo atrito ("isso acontece aí também, ou estou chutando longe?"), nunca com pedido de reunião.

**Listas:** a Dreamy monta, enriquece e verifica as listas com o Clay (plano de US$ 180 por mês, pago pela Dreamy e já incluso na mensalidade), no volume que a cadência consome, cerca de 200 contatos novos por mês. A Grand Thera pode complementar com listas próprias sem custo adicional.

## 4. Meta de envio e metas de resultado (seção "Resultados esperados")

Apresente uma tabela e explique a conta. Base: 35 e-mails por dia útil, cerca de 21 dias úteis por mês, sequência de 4 toques.

- **Envios:** até 735 e-mails por mês em regime pleno. No mês 1 a rampa de aquecimento reduz para cerca de 585.
- **Pessoas abordadas:** cerca de 215 contatos novos no mês 1 e 185 a 210 por mês em regime pleno (cada pessoa consome até 4 envios ao longo de 17 dias; quem responde, faz bounce ou pede saída deixa a sequência e libera espaço); nos 5 meses, cerca de 900 decisores abordados em cerca de 3.500 e-mails.
- **Referência de mercado:** em cold e-mail B2B para público enterprise e financeiro, a taxa de resposta total costuma ficar entre 3% e 6% e a de resposta positiva entre 1% e 2,5%. Rotular como faixa de mercado, não como dado da Dreamy.

Tabela de metas para o contrato de 5 meses (três cenários; a coluna "Meta" é o compromisso de trabalho, as outras são contexto):

| Indicador (5 meses)                   | Conservador | Meta    | Esticado |
| ------------------------------------- | ----------- | ------- | -------- |
| Decisores abordados                   | 800         | 900     | 950      |
| Respostas totais                      | 24 (3%)     | 36 (4%) | 54 (6%)  |
| Interessados (resposta positiva)      | 9           | 14      | 22       |
| Reuniões realizadas                   | 6           | 9       | 13       |
| Propostas enviadas pela Grand Thera   | 3           | 4       | 6        |
| Contratos fechados dentro dos 5 meses | 1           | 2       | 3        |

Regime mensal a partir do mês 2: 7 a 8 respostas, 2 a 3 interessados, 1 a 2 reuniões por mês. Explique que o ciclo de venda enterprise da Grand Thera é longo (60 a 120 dias), então parte das reuniões dos meses 3 a 5 fecha depois do contrato mínimo, e o pipeline fica com a Grand Thera. Faça a conta de retorno sem inventar o ticket: "com ticket médio de [TICKET MÉDIO DA GRAND THERA], um único contrato cobre o investimento total de R$ 14.000 em [X] vezes". Deixe o campo para o cliente preencher ou pergunte na apresentação.

**Natureza de validação (obrigatório, em destaque, seção própria ou caixa antes da tabela de investimento):** escreva que este contrato de 5 meses é um projeto de validação da estratégia de prospecção outbound para o mercado da Grand Thera. As metas acima são hipóteses de trabalho baseadas em faixas de mercado e na operação que a Dreamy roda para si mesma; elas orientam o esforço e a prestação de contas, mas podem não ser alcançadas, porque dependem de fatores fora do controle da Dreamy (qualidade e tamanho das listas disponíveis no ICP, aderência do mercado à oferta, tempo de resposta da Grand Thera aos interessados, ciclo de decisão enterprise). Ao assinar, a Grand Thera declara estar ciente de que: (1) a remuneração é pelo serviço operado, não por resultado; (2) nenhuma meta de resposta, reunião ou contrato é garantida; (3) o compromisso da Dreamy é operar a cadência contratada, reportar semanalmente com transparência (envios, entregas, respostas, reuniões) e ajustar segmento e ângulo a cada ciclo com base no que as respostas mostram. Ao final dos 5 meses, as partes avaliam juntas os números reais e decidem continuar, ampliar ou encerrar.

Métrica que governa a operação: resposta e reunião. Taxa de abertura é tendência, não meta (proxies de e-mail inflam abertura).

## 5. Investimento e condições (seção "Investimento")

- **Implantação:** R$ 4.000,00, pagos em 3 parcelas de R$ 1.333,33 (1ª na assinatura, 2ª em 30 dias, 3ª em 60 dias). Cobre imersão, ICP, configuração do subdomínio e DNS, caixa de respostas, cockpit com acesso do cliente, primeira lista, primeira campanha escrita e aprovada, aquecimento.
- **Mensalidade:** R$ 2.000,00 por mês, para o plano de 35 e-mails por dia útil (até 735 por mês), com todas as cadeiras do time de IA, cockpit, operação humana do Luigi, relatório semanal e reunião quinzenal. **Inclui a ferramenta de dados Clay (plano de US$ 180 por mês) para montar, enriquecer e verificar as listas, sem custo extra para a Grand Thera.** Primeira mensalidade vence no mês do primeiro disparo. **[CONFIRMAR: vencimento no 1º disparo ou na assinatura]**
- **Contrato mínimo:** 5 meses contados do primeiro disparo. Após o período mínimo, renovação automática mês a mês com aviso prévio de 30 dias.
- **Total do período mínimo:** R$ 14.000,00 (R$ 4.000 de implantação + 5 × R$ 2.000).
- **Prazo de implantação:** primeiro disparo em até 15 dias úteis após a assinatura e o recebimento dos acessos (DNS do domínio, executivo remetente, aprovação da copy).
- **Não incluso:** volume acima de 35 e-mails por dia (plano superior sob consulta, sempre com domínio adicional, nunca mais volume por caixa), mídia paga, automação de LinkedIn, domínio adicional. **[CONFIRMAR lista]**
- **Reajuste:** anual pelo IPCA. Impostos: incluídos no valor, com nota fiscal. **[CONFIRMAR]**

## 6. Implantação em 5 etapas (seção "Como começamos")

1. Imersão (semana 1): entendemos a operação, o mercado e o objetivo; definimos ICP, executivo remetente, segmentos e cena de dor por segmento.
2. Infraestrutura (semana 1 a 2): subdomínio de envio, SPF/DKIM/DMARC, caixa de respostas, cockpit com login da Grand Thera, primeira lista enriquecida e verificada.
3. Primeira campanha (semana 2 a 3): copy escrita, apresentada e aprovada pelo cliente; contatos inscritos; rampa de 15 por dia subindo até 35.
4. Operação (do primeiro disparo em diante): o time de IA opera, Luigi acompanha diariamente, a Grand Thera aprova o que sai e atende quem responde. Relatório semanal, reunião quinzenal.
5. Expansão (a partir do mês 2): uma campanha nova por mês, ajuste de ângulo pelo que as respostas mostram, mais frentes no ritmo do cliente.

## 7. Fechamento

Termine com um próximo passo único e concreto: aprovação da proposta e agendamento da imersão, com validade da proposta de 15 dias. Assinatura: Luigi Choffe, Sócio fundador, Dreamy, WhatsApp +55 11 94879-3233, www.dreamy.app.br.

## Instruções finais para você (agente)

- Use o modelo de proposta carregado; se alguma seção do modelo não tiver correspondência acima, adapte o conteúdo mais próximo em vez de deixar vazia.
- Toda projeção numérica deve vir com a palavra "meta" ou "estimativa" por perto. Não escreva "garantimos", "garantia" ou "resultado assegurado".
- Nada de travessões, nada de emojis, nada de inglês desnecessário (os termos TheraOS, AIT, TroIA e Dreamy OS podem ficar).
- Mantenha os campos [ENTRE COLCHETES] visíveis para o Luigi preencher antes de enviar.
- Entregue a proposta completa em um único documento, pronta para exportar em PDF.
