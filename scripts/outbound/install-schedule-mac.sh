#!/usr/bin/env bash
# Prospect (Dreamy Outbound) — registra o LaunchAgent do macOS "com.dreamy.prospect.outbound".
#
# Equivalente macOS de scripts/outbound/install-schedule.ps1 (Windows Task Scheduler).
# Roda `pnpm outbound:auto` em dias úteis (seg–sex) às 09:05, 12:05 e 15:05,
# gravando log em .outbound/auto.log — plano é idempotente.
#
# COMO USAR (no Terminal do Mac, dentro da pasta `prospect/`):
#   bash scripts/outbound/install-schedule-mac.sh
#
# Para remover depois:
#   launchctl bootout "gui/$(id -u)" "$HOME/Library/LaunchAgents/com.dreamy.prospect.outbound.plist"
#   rm -f "$HOME/Library/LaunchAgents/com.dreamy.prospect.outbound.plist"
#
# NAO execute este script por automacao/agente sem pedido do usuario (PRD §20).

set -euo pipefail

LABEL="com.dreamy.prospect.outbound"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUTBOUND_DIR="$REPO_DIR/.outbound"
RUNNER="$OUTBOUND_DIR/auto-task-mac.sh"
LOG_FILE="$OUTBOUND_DIR/auto.log"
PLIST_DIR="$HOME/Library/LaunchAgents"
PLIST_FILE="$PLIST_DIR/$LABEL.plist"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "ERRO: pnpm nao encontrado no PATH."
  echo "Instale o Node 24+ e o pnpm 11 primeiro (ex.: corepack enable ou npm i -g pnpm@11)."
  exit 1
fi

PNPM_BIN="$(command -v pnpm)"
NODE_BIN="$(command -v node)"
PNPM_DIR="$(dirname "$PNPM_BIN")"
NODE_DIR="$(dirname "$NODE_BIN")"

mkdir -p "$OUTBOUND_DIR" "$PLIST_DIR"

# Runner dedicado com PATH explícito (launchd nao carrega .zshrc/.bash_profile).
cat > "$RUNNER" <<EOF
#!/usr/bin/env bash
set -euo pipefail
export PATH="$PNPM_DIR:$NODE_DIR:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
export NODE_OPTIONS="--dns-result-order=ipv4first"
cd "$REPO_DIR"
exec "$PNPM_BIN" outbound:auto >> "$LOG_FILE" 2>&1
EOF
chmod +x "$RUNNER"

# 3 gatilhos x 5 dias úteis (segunda=1 .. sexta=5): 09:05, 12:05, 15:05 (falha #6).
cat > "$PLIST_FILE" <<EOF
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
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>1</integer><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>2</integer><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>3</integer><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>4</integer><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>12</integer><key>Minute</key><integer>5</integer></dict>
    <dict><key>Weekday</key><integer>5</integer><key>Hour</key><integer>15</integer><key>Minute</key><integer>5</integer></dict>
  </array>
</dict>
</plist>
EOF

# Recarrega o LaunchAgent no domínio GUI do usuário atual.
UID_NUM="$(id -u)"
launchctl bootout "gui/$UID_NUM" "$PLIST_FILE" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$UID_NUM" "$PLIST_FILE"

echo ""
echo "LaunchAgent '$LABEL' instalado com sucesso!"
echo "  Agenda:     seg-sex as 09:05, 12:05 e 15:05"
echo "  Diretorio:  $REPO_DIR"
echo "  Runner:     $RUNNER"
echo "  Log:        $LOG_FILE"
echo "  Plist:      $PLIST_FILE"
echo ""
echo "Conferir status:"
echo "  launchctl print gui/$UID_NUM/$LABEL | head -n 30"
echo ""
echo "Remover:"
echo "  launchctl bootout gui/$UID_NUM $PLIST_FILE && rm -f $PLIST_FILE"
echo ""
echo "IMPORTANTE: depois de confirmar o Mac rodando, desative a tarefa antiga no Windows:"
echo "  schtasks.exe /Delete /TN \"DreamyOutboundAuto\" /F"
