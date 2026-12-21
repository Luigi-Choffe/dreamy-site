/**
 * Temporadas do Calibrador (docs/TEMPORADAS.md): o motor genérico e o tema.
 * Seguro para o cliente. O carregador do tema local (fs) fica em `./local`,
 * importado só pelo servidor.
 */
export * from "./motor";
export * from "./tema";
export { ARTES_NEUTRAS, artesNeutras } from "./arte-neutra";
export { sanearSvg, type SvgSaneado } from "./svg";
export * from "./fila";
export * from "./mapa";
export * from "./quadro";
export * from "./traco";
export * from "./paraquedas";
export * from "./fase3";
export * from "./charadas";
export * from "./jornal";
export * from "./roteiro";
export * from "./gatilhos";
export * from "./mundo";
export * from "./modelos";
export * from "./vila";
export * from "./cinema";
export * from "./palco";
export * from "./jogo";
export * from "./onboarding";
