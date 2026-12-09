# Migração do projeto `prospect` para o MacBook Air (macOS)

Este guia garante que o projeto continue funcionando no Mac exatamente como estava no Windows — com o mesmo banco Postgres (Neon), mesmo histórico Git, mesmas planilhas, mesmas variáveis de ambiente (`.env.local`), mesmos agentes (MORK, NIX, THAO, TAY, ZED) e agendamento automático.

---

## 1. O que vai no pacote `prospect.zip`

O arquivo `L:\TRABALHO\DREAMY\prospect.zip` foi montado **especificamente para macOS**:

- **Incluído (tudo o que importa):**
  - Todo o código-fonte (`src/`, `scripts/`, `tests/`, `public/`, configs)
  - Histórico Git completo (`.git/`, branch `main`, remote `origin` preservado)
  - `.env.local` (chaves Resend, Neon Postgres, OpenAI, remetente)
  - `.agents/` (MORK, Playbook, regras `.agents/rules/prospect.md`, skills `copywriting`, `frontend-design`, `ui-ux-pro-max`)
  - `.claude/` (subagentes `verbo`, `garimpo`, `trato`, `forja` e skills)
  - `.outbound/` (logs históricos, planos e snapshots de relatórios) e `.outbound-demo/`
  - `docs/CONTATOS/` (planilhas originais do Clay), `docs/propostas/`, `docs/apresentacao/`
- **Removido de propósito (incompatível entre Windows e Mac / descartável):**
  - `node_modules/` (~578 MB de binários Windows — precisa ser reinstalado no Mac via `pnpm install`)
  - `.next/` (~2,27 GB de cache de build Windows)
  - `tsconfig.tsbuildinfo`, `playwright-report/`, `test-results/`
  - `.outbound/auto-task.cmd` e `.outbound/auto-task.vbs` (scripts do Agendador de Tarefas do Windows)

> **Segurança (importante):** o `.zip` contém `.env.local` (chaves de API + URL do banco) e `docs/CONTATOS/` (dados de prospects). Ao enviar pelo **WeTransfer**, defina uma **senha** na transferência (ou prefira AirDrop/pendrive/iCloud privado) e apague o `.zip` do PC/Downloads depois de concluir.

---

## 2. Preparar o MacBook Air (uma única vez)

Abra o **Terminal** no Mac e verifique se tem Node.js (≥ 20.9, recomendado 24) e `pnpm` (v11):

```bash
node -v
pnpm -v
```

Se não tiver instalados, instale via Homebrew (ou instalador oficial em https://nodejs.org):

```bash
# Se ainda não tiver Homebrew:
# /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

brew install node@24
corepack enable
corepack prepare pnpm@11.22.0 --activate
```

---

## 3. Extrair e subir o projeto no Mac

1. Baixe o `prospect.zip` do WeTransfer.
2. Mova para sua pasta de projetos (exemplo: `~/Projetos/`) e dê dois cliques (ou rode no Terminal):

> **Não use `~/Documents`, `~/Desktop` nem `~/Downloads`.** O macOS protege essas pastas (TCC) e o `bash` iniciado pelo launchd recebe `Operation not permitted` ao ler o `.env.local`; a automação diária falha em silêncio. Em 2026-12-08 o projeto foi movido de `~/Documents/Dreamy/_INSIDE/AGENTES/prospect` para `~/Projetos/prospect`, com um link simbólico no caminho antigo.

```bash
mkdir -p ~/Projetos
unzip ~/Downloads/prospect.zip -d ~/Projetos
cd ~/Projetos/prospect
```

3. Confira se os arquivos ocultos chegaram intactos:

```bash
ls -la
# Deve mostrar: .git, .env.local, .agents, .claude, .outbound
```

4. Instale as dependências nativas do macOS:

```bash
pnpm install
```

_(Opcional, se for rodar testes E2E/screenshots no Mac: `pnpm exec playwright install chromium`.)_

5. Verifique conexão com o banco Neon e status da operação (zero risco, somente leitura):

```bash
pnpm outbound:db status
pnpm outbound:arm status
pnpm outbound:report
```

6. Suba o console local para conferir:

```bash
pnpm dev
# Abra: http://localhost:3000/interno/outbound
```

---

## 4. Ativar a automação diária no Mac (equivalente ao Windows)

No Windows rodava a tarefa `DreamyOutboundAuto` (seg–sex às 09:05, 12:05 e 15:05). No Mac, basta rodar **uma vez**:

```bash
bash scripts/outbound/install-schedule-mac.sh
```

Isso cria o LaunchAgent `com.dreamy.prospect.outbound` em `~/Library/LaunchAgents/`.

> **Atenção:** depois que o Mac estiver operando, **remova a tarefa antiga no Windows** para não rodar nas duas máquinas ao mesmo tempo (PowerShell no Windows):
>
> ```powershell
> schtasks.exe /Delete /TN "DreamyOutboundAuto" /F
> ```

---

## 5. Continuar no Antigravity / Claude no Mac

- Abra a pasta `~/Projetos/prospect` no Antigravity (ou Claude Code).
- Todas as regras (`.agents/rules/prospect.md`), o agente **MORK** (`.agents/mork/`), os subagentes (`.claude/agents/`) e as skills do workspace já estão dentro da pasta — funciona imediatamente.
- O Git continua apontando para `origin` (`https://github.com/Luigi-Choffe/dreamy-site.git`). Se quiser renomear o repositório no GitHub para `prospect` depois:
  1. Renomeie no GitHub (`Settings → Repository name → prospect`).
  2. No Mac, atualize o remote: `git remote set-url origin https://github.com/Luigi-Choffe/prospect.git`.
  3. Na Vercel, se quiser, renomeie o projeto em `Settings → General → Project Name` (não quebra o domínio `mork.bedreamy.com.br` nem as variáveis de ambiente).
