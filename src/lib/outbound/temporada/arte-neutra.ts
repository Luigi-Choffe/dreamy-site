/**
 * As artes NEUTRAS embutidas (tema padrão): formas simples, sem referência a
 * obra, marca ou pessoa. Um tema local pode sobrescrever qualquer uma com
 * `arte/<nome>.svg` do mesmo nome. Strings confiáveis (escritas aqui).
 */
export const ARTES_NEUTRAS: Record<string, string> = {
  envelope:
    '<svg viewBox="0 0 48 34" xmlns="http://www.w3.org/2000/svg"><rect x="1" y="1" width="46" height="32" rx="3" fill="#ffffff" stroke="#cfd6d1"/><path d="M2 3l22 16L46 3" fill="none" stroke="#cfd6d1" stroke-width="1.4"/><circle cx="24" cy="19" r="5.5" fill="#1f7a4d"/></svg>',
  alvo: '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><circle cx="32" cy="32" r="26" fill="#e6f4ec"/><circle cx="32" cy="32" r="18" fill="#1f7a4d"/><path d="M23 33l6 6 12-13" fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pasta:
    '<svg viewBox="0 0 120 96" xmlns="http://www.w3.org/2000/svg"><path d="M8 20h34l8 8h62v60H8z" fill="#e9e4da"/><path d="M8 32h104v56H8z" fill="#f3efe7"/><rect x="16" y="42" width="40" height="3" rx="1.5" fill="#cfc6b6"/><rect x="16" y="50" width="28" height="3" rx="1.5" fill="#cfc6b6"/></svg>',
  traco:
    '<svg viewBox="0 0 96 96" xmlns="http://www.w3.org/2000/svg"><path d="M16 60q16-30 32-6t32-14" fill="none" stroke="#1f7a4d" stroke-width="6" stroke-linecap="round"/><circle cx="80" cy="40" r="4" fill="#1f7a4d"/></svg>',
  lupa: '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><circle cx="26" cy="26" r="16" fill="#eef6f1" stroke="#33363a" stroke-width="4"/><path d="M38 38l16 16" stroke="#1f7a4d" stroke-width="7" stroke-linecap="round"/></svg>',
  lapis:
    '<svg viewBox="0 0 72 72" xmlns="http://www.w3.org/2000/svg"><path d="M14 58l6-16 32-32 10 10-32 32z" fill="#f2c14e"/><path d="M14 58l6-16 10 10z" fill="#f4dfb6"/><path d="M14 58l2.5-6.5 4 4z" fill="#33363a"/><path d="M52 10l10 10 4-4-10-10z" fill="#e07a8b"/></svg>',
  estrela:
    '<svg viewBox="0 0 64 64" xmlns="http://www.w3.org/2000/svg"><path d="M32 6l7.6 16.4L58 25l-13 12.6L48 56 32 47.2 16 56l3-18.4L6 25l18.4-2.6z" fill="#1f7a4d"/></svg>',
  pote: '<svg viewBox="0 0 44 30" xmlns="http://www.w3.org/2000/svg"><path d="M5 10h34l-4 16H9z" fill="#f3efe9" stroke="#9b8f80" stroke-width="1.6"/></svg>',
  coracao:
    '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><path d="M8 14S1.5 9.6 1.5 5.6A3.3 3.3 0 0 1 8 4.2a3.3 3.3 0 0 1 6.5 1.4C14.5 9.6 8 14 8 14z" fill="#1f7a4d"/></svg>',
  xicara:
    '<svg viewBox="0 0 56 56" xmlns="http://www.w3.org/2000/svg"><path d="M10 22h34v14a12 12 0 0 1-12 12h-10a12 12 0 0 1-12-12z" fill="#ffffff" stroke="#33363a" stroke-width="2"/><path d="M44 26h3a6 6 0 0 1 0 12h-4" stroke="#33363a" stroke-width="2.6" fill="none"/></svg>',
};

/** As artes neutras no formato do tema carregado (sem animação interna). */
export function artesNeutras(): Record<string, { svg: string; estatica: string }> {
  return Object.fromEntries(Object.entries(ARTES_NEUTRAS).map(([k, svg]) => [k, { svg, estatica: svg }]));
}
