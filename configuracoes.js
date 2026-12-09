// Configurações da extensão, guardadas em chrome.storage.local (sobrevivem ao Chrome fechar).
// Usado pelo painel (tela de configurações) e pelo background (posição do painel, menu, histórico).

export const PADRAO = {
  // Histórico
  mostrarConcluidos: false, // downloads terminados continuam na tela principal?
  lembrarHistorico: true,
  diasHistorico: 30,
  // Aparência
  previa: "imagem", // "nenhuma" | "video" | "imagem"
  tema: "sistema", // "sistema" | "escuro" | "claro"
  cor: "roxo", // cor de destaque: "roxo" | "verde" | "azul"
  tamanho: "medio", // largura do pop-up: "pequeno" | "medio" | "grande"
  texto: "padrao", // "padrao" | "grande" | "muito-grande"
  posicao: "popup", // "popup" | "lateral" (painel lateral do Chrome, dividindo a tela com o site)
  // Comportamento
  menuDireito: true, // comandos no menu do botão direito
  ordem: "inteligente", // "inteligente" | "recentes" | "antigos"
  // Qualidade escolhida automaticamente em cada vídeo: "" = melhor, "menor", ou a altura ("720").
  // Se o vídeo não tiver essa altura, vale a mais próxima abaixo dela.
  qualidadeFavorita: "",
};

export async function lerConfiguracoes() {
  const { config = {} } = await chrome.storage.local.get("config");
  return { ...PADRAO, ...config };
}

export async function salvarConfiguracao(chave, valor) {
  const { config = {} } = await chrome.storage.local.get("config");
  await chrome.storage.local.set({ config: { ...config, [chave]: valor } });
}

export async function redefinirConfiguracoes() {
  await chrome.storage.local.set({ config: { ...PADRAO } });
}
