#!/usr/bin/env bash
# Prospect (Dreamy Outbound): registra o LaunchAgent do macOS "com.dreamy.prospect.caixa".
#
# O vigia da caixa (ADR-029): roda `pnpm outbound:caixa watch` o tempo todo (KeepAlive),
# conectado por IMAP em modo SOMENTE LEITURA, e trata cada resposta assim que ela chega.
# Log em .outbound/caixa.log. Mesmo molde de scripts/outbound/install-schedule-mac.sh.
#
# ANTES de instalar, com as credenciais já gravadas (pnpm outbound:mailbox setup):
#   pnpm outbound:caixa check --dry-run     # lê e classifica, sem gravar nada
#   pnpm outbound:caixa check               # primeira passada de verdade
#
# COMO USAR (no Terminal do Mac, dentro da pasta `prospect/`):
#   bash scripts/outbound/install-caixa-mac.sh
#
# Conferir depois:
#   pnpm outbound:caixa status
#   tail -n 20 .outbound/caixa.log
#
# Para remover:
#   launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.dreamy.prospect.caixa.plist"
#   rm -f "$HOME/Library/LaunchAgents/com.dreamy.prospect.caixa.plist"
#
# O vigia só enxerga a caixa enquanto o Mac está ligado e acordado. Com a tampa fechada
# nada é lido; ao acordar ele reconecta sozinho e lê o que chegou no intervalo.
#
# NAO execute este script por automacao/agente sem pedido do usuario (PRD §20).

set -euo pipefail

LABEL="com.dreamy.prospect.caixa"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUTBOUND_DIR="$REPO_DIR/.outbound"
RUNNER="$OUTBOUND_DIR/caixa-task-mac.sh"
LOG_FILE="$OUTBOUND_DIR/caixa.log"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/$LABEL.plist"
ENV_FILE="$REPO_DIR/.env.local"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "ERRO: pnpm nao encontrado no PATH."
  echo "Instale o Node 24+ e o pnpm 11 primeiro (ex.: corepack enable ou npm i -g pnpm@11)."
  exit 1
fi

# Sem credencial o vigia sairia com erro e o launchd o relancaria sem parar.
# Confere so a PRESENCA das variaveis; o valor nunca e lido nem impresso.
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

mkdir -p "$OUTBOUND_DIR" "$PLIST_DIR"

# Runner dedicado com PATH explícito (launchd nao carrega .zshrc/.bash_profile).
cat > "$RUNNER" <<RUNNER_EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="$PNPM_DIR:$NODE_DIR:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export NODE_OPTIONS="--dns-result-order=ipv4first"
cd "$REPO_DIR"
exec "$PNPM_BIN" outbound:caixa watch >> "$LOG_FILE" 2>&1
RUNNER_EOF
chmod +x "$RUNNER"

# KeepAlive: se o processo sair (erro, atualizacao do Node), o launchd sobe de novo.
# ThrottleInterval: no maximo um relancamento por minuto, para nunca martelar o login.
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
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>60</integer>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
PLIST_EOF

# Recarrega o LaunchAgent no domínio GUI do usuário atual.
UID_NUM="$(id -u)"
launchctl bootout "gui/$UID_NUM" "$PLIST_FILE" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST_FILE"

echo ""
echo "LaunchAgent '$LABEL' instalado com sucesso!"
echo "  Roda:       pnpm outbound:caixa watch (sempre ligado, relanca sozinho)"
echo "  Diretorio:  $REPO_DIR"
echo "  Runner:     $RUNNER"
echo "  Log:        $LOG_FILE"
echo "  Plist:      $PLIST_FILE"
echo ""
echo "Conferir:"
echo "  pnpm outbound:caixa status"
echo "  launchctl print gui/$UID_NUM/$LABEL | head -n 30"
echo ""
echo "Remover:"
echo "  launchctl bootout gui/$UID_NUM $PLIST_FILE && rm -f $PLIST_FILE"
echo ""
echo "LEMBRETE: o vigia so le a caixa com o Mac ligado e acordado."
