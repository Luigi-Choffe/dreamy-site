#!/usr/bin/env bash
# Prospect (Dreamy Outbound): registra o LaunchAgent do macOS "com.dreamy.prospect.cartas".
#
# Envio das cartas pela caixa própria (ADR-028) em ritmo de gente (PRD-PROSPECT §14):
# roda `pnpm outbound:cartas enviar --confirm --yes --max auto` em gatilhos SORTEADOS
# dentro das janelas de cartas (padrão 09:00 a 11:30 e 14:00 a 16:30, ou
# OUTBOUND_CARTAS_JANELAS): 3 gatilhos por janela, 6 por dia de segunda a quinta e 3 na
# sexta (só manhã). Os minutos são sorteados na instalação e mudam de um dia da semana
# para outro. Log em .outbound/cartas.log. Mesmo molde de install-schedule-mac.sh.
#
# `--max auto` é calculado a cada gatilho: cota da janela atual dividida pelos gatilhos
# dela, para cima. Não é fixado aqui porque a cota muda com a rampa semanal, com o peso
# do dia (segunda 80%, sexta 50%) e com OUTBOUND_MAILBOX_DAILY_CAP; a cota de cada
# janela é rígida no plano, então o último gatilho só leva o que sobrou.
#
# INSTALAR NÃO LIGA O ENVIO. Cada gatilho só envia se TUDO isto valer:
#   1. OUTBOUND_CARTAS_ATIVO=1 no .env.local (trava extra; ausente = nada sai);
#   2. automação armada (pnpm outbound:arm arm --confirm);
#   3. carta aprovada pelo Luigi (pnpm outbound:cartas aprovar --lote ... --confirm);
#   4. dentro da janela, da cota do dia e da janela, sem pending nem breaker.
# Com qualquer um faltando, o gatilho só escreve no log por que não enviou.
#
# ANTES de instalar, com a caixa configurada (pnpm outbound:mailbox setup):
#   pnpm outbound:cartas enviar --dry-run      # o que sairia agora e o ritmo de hoje
#   pnpm outbound:cartas agenda                # um sorteio de gatilhos (só imprime)
#
# COMO USAR (no Terminal do Mac, dentro da pasta `prospect/`):
#   bash scripts/outbound/install-cartas-mac.sh
#
# Conferir depois:
#   tail -n 40 .outbound/cartas.log
#
# Para remover:
#   launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.dreamy.prospect.cartas.plist"
#   rm -f "$HOME/Library/LaunchAgents/com.dreamy.prospect.cartas.plist"
#
# O envio depende do Mac ligado e acordado na hora do gatilho; gatilho perdido não é
# reposto em rajada depois (a cota de uma janela não passa para a seguinte).
#
# NAO execute este script por automacao/agente sem pedido do usuario (PRD §20).

set -euo pipefail

LABEL="com.dreamy.prospect.cartas"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUTBOUND_DIR="$REPO_DIR/.outbound"
RUNNER="$OUTBOUND_DIR/cartas-task-mac.sh"
LOG_FILE="$OUTBOUND_DIR/cartas.log"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/$LABEL.plist"
ENV_FILE="$REPO_DIR/.env.local"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "ERRO: pnpm nao encontrado no PATH."
  echo "Instale o Node 24+ e o pnpm 11 primeiro (ex.: corepack enable ou npm i -g pnpm@11)."
  exit 1
fi

# Sem credencial cada gatilho falharia no login. Confere so a PRESENCA; o valor nunca e lido nem impresso.
for VAR in OUTBOUND_SMTP_USER OUTBOUND_SMTP_APP_PASSWORD; do
  if ! grep -Eq "^[[:space:]]*(export[[:space:]]+)?${VAR}=.+" "$ENV_FILE" 2>/dev/null; then
    echo "ERRO: $VAR nao esta no .env.local."
    echo "Configure a caixa primeiro: pnpm outbound:mailbox setup"
    exit 1
  fi
done

PNPM_BIN="$(command -v pnpm)"
NODE_BIN="$(command -v node)"
PNPM_DIR="$(dirname "$PNPM_BIN")"
NODE_DIR="$(dirname "$NODE_BIN")"

cd "$REPO_DIR"

# Gatilhos sorteados pelo mesmo código testado do plano (gatilhosDaSemana): "dia hora minuto".
GATILHOS="$("$PNPM_BIN" --silent outbound:cartas agenda)"
if [ -z "$GATILHOS" ]; then
  echo "ERRO: nenhum gatilho gerado. Confira OUTBOUND_CARTAS_JANELAS no .env.local."
  exit 1
fi

INTERVALOS=""
RESUMO=""
while read -r DIA HORA MINUTO; do
  [ -z "${DIA:-}" ] && continue
  INTERVALOS="$INTERVALOS    <dict><key>Weekday</key><integer>$DIA</integer><key>Hour</key><integer>$HORA</integer><key>Minute</key><integer>$MINUTO</integer></dict>
"
  RESUMO="$RESUMO $(printf '%s:%02d:%02d' "$DIA" "$HORA" "$MINUTO")"
done <<< "$GATILHOS"

mkdir -p "$OUTBOUND_DIR" "$PLIST_DIR"

# Runner dedicado com PATH explícito (launchd nao carrega .zshrc/.bash_profile).
# --yes: sem terminal nao ha quem digite ENVIAR; as travas acima continuam valendo.
cat > "$RUNNER" <<RUNNER_EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="$PNPM_DIR:$NODE_DIR:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export NODE_OPTIONS="--dns-result-order=ipv4first"
cd "$REPO_DIR"
echo "--- \$(date '+%Y-%m-%d %H:%M:%S') gatilho das cartas" >> "$LOG_FILE"
exec "$PNPM_BIN" outbound:cartas enviar --confirm --yes --max auto >> "$LOG_FILE" 2>&1
RUNNER_EOF
chmod +x "$RUNNER"

cat > "$PLIST_FILE" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$RUNNER</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$REPO_DIR</string>
  <key>StandardOutPath</key>
  <string>$LOG_FILE</string>
  <key>StandardErrorPath</key>
  <string>$LOG_FILE</string>
  <key>StartCalendarInterval</key>
  <array>
$INTERVALOS  </array>
</dict>
</plist>
PLIST_EOF

# Recarrega o LaunchAgent no domínio GUI do usuário atual.
UID_NUM="$(id -u)"
launchctl bootout "gui/$UID_NUM" "$PLIST_FILE" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST_FILE"

echo ""
echo "LaunchAgent '$LABEL' instalado."
echo "  Gatilhos (dia:hora:minuto, 1 = segunda):$RESUMO"
echo "  Diretorio:  $REPO_DIR"
echo "  Runner:     $RUNNER"
echo "  Log:        $LOG_FILE"
echo "  Plist:      $PLIST_FILE"
echo ""
if grep -Eq "^[[:space:]]*(export[[:space:]]+)?OUTBOUND_CARTAS_ATIVO=(1|sim|true)[[:space:]]*$" "$ENV_FILE" 2>/dev/null; then
  echo "ATENCAO: OUTBOUND_CARTAS_ATIVO esta LIGADO. Com a automacao armada e carta aprovada, o proximo gatilho ENVIA."
else
  echo "Envio DESLIGADO: OUTBOUND_CARTAS_ATIVO nao esta ligado no .env.local. Os gatilhos so registram no log."
  echo "Ligar (decisao do Luigi): acrescente OUTBOUND_CARTAS_ATIVO=1 ao .env.local."
fi
echo ""
echo "Remover:"
echo "  launchctl bootout gui/$UID_NUM $PLIST_FILE && rm -f $PLIST_FILE"
