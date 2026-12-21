# Entregabilidade: os e-mails chegando na caixa de entrada, não no spam

Plano de 2026-12-16. Objetivo do Luigi: "não quero que esses e-mails cheguem como spam, não quero mesmo".

## Diagnóstico (conferido em 2026-12-16)

| Item                       | Estado       | Leitura                                                                                                                                                 |
| -------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SPF de `bedreamy.com.br`   | ok           | `v=spf1 include:_spf.google.com ~all`                                                                                                                   |
| DKIM (`google._domainkey`) | ok           | chave RSA de 2048 bits publicada                                                                                                                        |
| MX                         | ok           | Google Workspace                                                                                                                                        |
| DMARC                      | fraco        | `p=none` **sem `rua`**: ninguém recebe os relatórios, então não sabemos se algum e-mail falha                                                           |
| Listas de bloqueio         | inconclusivo | o Spamhaus recusa consulta por resolvedor público (127.255.255.254); falta checar por um resolvedor próprio                                             |
| Histórico do domínio       | risco        | 1.444 e-mails frios saíram pelo Resend do mesmo domínio, com 0,14% de resposta; a reputação pode estar arranhada, e hoje ninguém mede                   |
| Primeiro e-mail            | risco        | sai em HTML com a assinatura com 3 links (site em outro domínio, `dreamy.app.br`, mais WhatsApp e mailto) já no 1º contato                              |
| Descadastro                | parcial      | a frase de saída está na assinatura, mas falta o cabeçalho `List-Unsubscribe`, que faz o Gmail oferecer "cancelar inscrição" em vez de "denunciar spam" |
| Monitoramento              | ausente      | sem Google Postmaster Tools, sem teste de caixa de entrada, sem alerta                                                                                  |
| Volume e ritmo             | bom          | até 20 por dia, espaçado, sem rastreio de abertura, com validação antes e supressão na hora                                                             |
| Domínio separado           | bom          | o envio frio sai de `bedreamy.com.br` e não da marca principal `dreamy.app.br`, que fica protegida                                                      |

## Fase 1: o que só o Luigi pode fazer (cerca de 20 minutos, sem código)

1. **Google Postmaster Tools** (postmaster.google.com): adicionar `bedreamy.com.br` e confirmar com o TXT que ele pedir. Mostra a reputação do domínio e a taxa de spam no Gmail, que hoje é um ponto cego.
2. **DMARC com relatórios**: criar no Workspace um alias `dmarc@bedreamy.com.br` e trocar o registro para
   `v=DMARC1; p=none; rua=mailto:dmarc@bedreamy.com.br; fo=1`.
   Depois de 2 a 4 semanas sem falhas, subir para `p=quarantine`.
3. **Teste de pontuação**: mandar o 1º e-mail de uma carta real (sem o lead) para o endereço que o
   mail-tester.com mostra e anotar a nota de 0 a 10. Mandar também para um Gmail pessoal, um Outlook/Hotmail e um
   Yahoo, e ver em qual pasta cai.

## Fase 2: ajustes no envio (código, a fazer)

4. **Primeiro e-mail em texto puro, sem links**: o 1º toque sai só em texto, com uma assinatura curta sem link
   (nome, cargo, Dreamy, telefone escrito). Links e a assinatura completa só a partir dos follow-ups ou de uma resposta.
   Se houver link, que seja do mesmo domínio do remetente.
5. **Cabeçalho `List-Unsubscribe`** (mailto) em todos os toques. Quem pede para sair pelo cabeçalho entra na
   supressão pelo vigia da caixa, como já acontece com a resposta "sair".
6. **Lint anti-spam no revisor**: palavras-gatilho ("grátis", "promoção", "oferta imperdível"), maiúsculas
   em excesso, cifrões, exclamações em série, mais de um link, imagem. Penalidade leve, com o achado citado.
7. **Ritmo**: manter o teto de 20 por dia até a reputação ser medida; subir só com o Postmaster verde.

## Fase 3: um agente cuidando disso todo dia

**Quem**: o TAY, que já cuida da caixa, ganha o posto de guardião da entregabilidade (o time está no teto de 5
cadeiras). Na ficha viva dele aparece o bloco "Saúde do e-mail".

**Rotina diária automática** (agendada no Mac, sem precisar de sessão aberta), `pnpm outbound:entregabilidade`:

- **DNS**: SPF, DKIM e DMARC presentes e válidos; avisa se algum sumir ou mudar.
- **Listas de bloqueio**: consulta das principais listas por domínio e por IP de envio, por um resolvedor que
  elas aceitem.
- **Números da caixa**: bounce, descadastro e resposta nos últimos 7 e 30 dias, por lote.
- **Relatórios DMARC**: o vigia da caixa já lê o IMAP; os relatórios que chegam em `dmarc@` são lidos e resumidos
  (quantos passaram, quantos falharam, se alguém de fora está enviando em nome do domínio).
- **Teste de caixa de entrada semanal**: uma tarefa no Hoje pede ao Luigi para mandar a carta da semana às
  caixas-teste e marcar onde caiu (entrada, promoções ou spam), com o histórico guardado.

**Disjuntor**: pausa o envio de cartas sozinho (a trava que já existe, retomada só pelo terminal) quando
o bounce passa de 3% em 7 dias, quando chega uma denúncia de spam, quando o DNS quebra ou quando o domínio
entra numa lista de bloqueio. Avisa no Hoje e na Central.

**Painel**: um cartão "Saúde do e-mail" na Central, em verde, amarelo ou vermelho, com o motivo de cada cor, e
uma linha no briefing semanal do MORK.

## Ordem

Fase 1 assim que possível, porque sem medição o resto é chute. Fases 2 e 3 em código, com testes, antes do
primeiro lote real de janeiro.
