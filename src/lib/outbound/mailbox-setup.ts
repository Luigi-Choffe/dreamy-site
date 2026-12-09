import fs from "node:fs/promises";
import path from "node:path";
import { dominioDoEndereco } from "./mailbox";

/**
 * Apoio do `pnpm outbound:mailbox` (configuração assistida da caixa própria):
 * edição cirúrgica do `.env.local` e as regras do e-mail de teste. A leitura da
 * senha no terminal fica no script; aqui não há prompt nem rede.
 */

/** A tela do Google mostra a senha de app em quatro blocos de quatro letras: os espaços não fazem parte dela. */
export function normalizarSenhaDeApp(digitada: string): string {
  return digitada.replace(/\s+/g, "");
}

/** Senha de app do Google: exatamente 16 letras. Serve só para a dica de erro, nunca para recusar outro provedor. */
export function pareceSenhaDeApp(senha: string): boolean {
  return /^[a-z]{16}$/i.test(senha);
}

/**
 * O e-mail de teste só pode ir para o PRÓPRIO domínio do remetente: o comando de
 * teste nunca vira um jeito de escrever para um lead fora do plano e dos gates.
 */
export function mesmoDominio(remetente: string, destinatario: string): boolean {
  const a = dominioDoEndereco(remetente);
  const b = dominioDoEndereco(destinatario);
  return a !== "" && a === b;
}

/** Valor como o parser de `.env` do Node lê de volta sem mudar nada. */
function valorParaEnv(nome: string, valor: string): string {
  if (/[\r\n]/.test(valor))
    throw new Error(`O valor de ${nome} tem quebra de linha: não dá para gravar no .env.local.`);
  if (/^[A-Za-z0-9@._+\-/:]+$/.test(valor)) return valor;
  if (!valor.includes("'")) return `'${valor}'`;
  if (!valor.includes('"') && !valor.includes("\\")) return `"${valor}"`;
  if (!valor.includes("`")) return `\`${valor}\``;
  throw new Error(`O valor de ${nome} mistura aspas simples, duplas e crase: não dá para gravar no .env.local.`);
}

/**
 * Cria ou substitui SÓ as linhas das variáveis pedidas e preserva todo o resto
 * (comentários, ordem, linhas em branco, quebra de linha do arquivo). Variável
 * repetida no arquivo fica com uma linha só, na posição da primeira.
 */
export function upsertEnvLines(conteudo: string, valores: Readonly<Record<string, string>>): string {
  const eol = conteudo.includes("\r\n") ? "\r\n" : "\n";
  const linhas = conteudo === "" ? [] : conteudo.split(/\r?\n/);
  const terminaComQuebra = linhas.length > 0 && linhas[linhas.length - 1] === "";
  if (terminaComQuebra) linhas.pop();

  const gravadas = new Set<string>();
  const saida: string[] = [];
  for (const linha of linhas) {
    const nome = linha.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (nome === undefined || !(nome in valores)) {
      saida.push(linha);
      continue;
    }
    if (gravadas.has(nome)) continue;
    gravadas.add(nome);
    saida.push(`${nome}=${valorParaEnv(nome, valores[nome] as string)}`);
  }
  for (const [nome, valor] of Object.entries(valores)) {
    if (!gravadas.has(nome)) saida.push(`${nome}=${valorParaEnv(nome, valor)}`);
  }
  return saida.join(eol) + eol;
}

/**
 * Grava as variáveis no arquivo de env (cria se não existir), por arquivo
 * temporário e rename, sempre com permissão 600: o arquivo guarda segredo.
 */
export async function gravarEnvLocal(arquivo: string, valores: Readonly<Record<string, string>>): Promise<void> {
  let atual = "";
  try {
    atual = await fs.readFile(arquivo, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const novo = upsertEnvLines(atual, valores);
  const tmp = path.join(path.dirname(arquivo), `.${path.basename(arquivo)}.${process.pid}.tmp`);
  try {
    await fs.writeFile(tmp, novo, { encoding: "utf8", mode: 0o600 });
    await fs.chmod(tmp, 0o600);
    await fs.rename(tmp, arquivo);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
  await fs.chmod(arquivo, 0o600);
}
