// Leitor HLS: entende a playlist .m3u8 e diz ao baixador.js quais pedaços baixar.
// Não usa nenhuma API do Chrome, então dá para testar no Node.

import { baixarTrilhas, buscar, buscarTexto, rotuloDaQualidade } from "./baixador.js";

const resolver = (uri, base) => new URL(uri, base).href;

function linhasDe(texto) {
  return texto.split(/\r?\n/).map((linha) => linha.trim());
}

// Lê atributos no formato CHAVE=valor,CHAVE="valor com, vírgula".
export function lerAtributos(texto) {
  const atributos = {};
  const padrao = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
  for (const [, chave, valor] of texto.matchAll(padrao)) {
    atributos[chave] = valor.replace(/^"|"$/g, "");
  }
  return atributos;
}

// "tamanho@inicio". Sem "@", o pedaço começa onde o anterior do mesmo arquivo terminou.
function lerFaixa(texto, inicioPadrao) {
  const [tamanho, inicio] = texto.split("@");
  return { tamanho: Number(tamanho), inicio: inicio !== undefined ? Number(inicio) : inicioPadrao };
}

// Playlist "master": lista as qualidades disponíveis (e trilhas de áudio separadas).
export function analisarMaster(texto, base) {
  const linhas = linhasDe(texto);
  const variantes = [];
  const audios = {};

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];
    if (linha.startsWith("#EXT-X-STREAM-INF:")) {
      const atributos = lerAtributos(linha.slice("#EXT-X-STREAM-INF:".length));
      let j = i + 1;
      while (j < linhas.length && (!linhas[j] || linhas[j].startsWith("#"))) j++;
      if (j < linhas.length) {
        variantes.push({
          url: resolver(linhas[j], base),
          banda: Number(atributos.BANDWIDTH) || 0,
          bandaMedia: Number(atributos["AVERAGE-BANDWIDTH"]) || 0,
          resolucao: atributos.RESOLUTION ?? "",
          grupoAudio: atributos.AUDIO ?? null,
        });
      }
      i = j;
    } else if (linha.startsWith("#EXT-X-MEDIA:")) {
      const atributos = lerAtributos(linha.slice("#EXT-X-MEDIA:".length));
      if (atributos.TYPE === "AUDIO" && atributos.URI) {
        const grupo = atributos["GROUP-ID"];
        audios[grupo] ??= [];
        audios[grupo].push({ url: resolver(atributos.URI, base), padrao: atributos.DEFAULT === "YES" });
      }
    }
  }
  return { variantes, audios };
}

// Playlist de mídia: a lista de pedaços de uma qualidade.
export function analisarMidia(texto, base) {
  const segmentos = [];
  const fimDoUltimoPedaco = new Map();
  let sequenciaInicial = 0;
  let chave = null;
  let mapa = null;
  let faixaPendente = null;
  let aoVivo = true;
  let duracao = 0; // soma dos #EXTINF, em segundos

  for (const linha of linhasDe(texto)) {
    if (!linha) continue;

    if (linha.startsWith("#EXTINF:")) duracao += parseFloat(linha.slice("#EXTINF:".length)) || 0;

    if (linha.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
      sequenciaInicial = Number(linha.split(":")[1]) || 0;
    } else if (linha.startsWith("#EXT-X-KEY:")) {
      const atributos = lerAtributos(linha.slice("#EXT-X-KEY:".length));
      chave =
        atributos.METHOD === "NONE"
          ? null
          : { metodo: atributos.METHOD, url: atributos.URI ? resolver(atributos.URI, base) : null, iv: atributos.IV ?? null };
    } else if (linha.startsWith("#EXT-X-MAP:")) {
      const atributos = lerAtributos(linha.slice("#EXT-X-MAP:".length));
      mapa = {
        url: resolver(atributos.URI, base),
        faixa: atributos.BYTERANGE ? lerFaixa(atributos.BYTERANGE, 0) : null,
      };
    } else if (linha.startsWith("#EXT-X-BYTERANGE:")) {
      faixaPendente = linha.slice("#EXT-X-BYTERANGE:".length);
    } else if (linha.startsWith("#EXT-X-ENDLIST")) {
      aoVivo = false;
    } else if (!linha.startsWith("#")) {
      const url = resolver(linha, base);
      let faixa = null;
      if (faixaPendente) {
        faixa = lerFaixa(faixaPendente, fimDoUltimoPedaco.get(url) ?? 0);
        fimDoUltimoPedaco.set(url, faixa.inicio + faixa.tamanho);
        faixaPendente = null;
      }
      segmentos.push({ url, faixa, chave, mapa, sequencia: sequenciaInicial + segmentos.length });
    }
  }
  return { segmentos, aoVivo, duracao };
}

// `qualidade` é a URL da variante escolhida no popup; sem escolha, usa a de maior banda.
function escolherTrilhas(master, qualidade) {
  if (!master.variantes.length) throw new Error("A playlist não tem nenhuma qualidade de vídeo.");
  const melhor =
    master.variantes.find((v) => v.url === qualidade) ??
    master.variantes.reduce((a, b) => (b.banda > a.banda ? b : a));
  const trilhas = [{ tipo: "video", url: melhor.url }];
  const audios = melhor.grupoAudio ? master.audios[melhor.grupoAudio] : null;
  if (audios?.length) {
    const audio = audios.find((a) => a.padrao) ?? audios[0];
    trilhas.push({ tipo: "audio", url: audio.url });
  }
  const altura = melhor.resolucao.split("x")[1];
  return { trilhas, qualidade: melhor.resolucao, rotulo: altura ? rotuloDaQualidade(altura) : "" };
}

/**
 * Baixa um vídeo HLS inteiro.
 * @param {string} url endereço da playlist .m3u8
 * @param {(feito: number, total: number) => void} aoProgredir
 * @returns {Promise<{arquivos: {tipo, ext, mime, partes: ArrayBuffer[]}[], avisos: string[]}>}
 */
export async function baixarHls(url, aoProgredir = () => {}, opcoes = {}) {
  const controle = new AbortController();
  const avisos = [];

  const textoInicial = await buscarTexto(url, controle.signal);
  if (!textoInicial.startsWith("#EXTM3U")) throw new Error("Isso não é uma playlist HLS válida.");

  let trilhas = [{ tipo: "video", url }];
  let rotulo = ""; // "720p", para o nome do arquivo
  if (textoInicial.includes("#EXT-X-STREAM-INF")) {
    const escolha = escolherTrilhas(analisarMaster(textoInicial, url), opcoes.qualidade);
    trilhas = escolha.trilhas;
    rotulo = escolha.rotulo;
    if (escolha.qualidade) avisos.push(`Qualidade escolhida: ${escolha.qualidade}`);
  } else if (opcoes.audioUrl) {
    // playlist só de vídeo + playlist só de áudio (ex.: Vimeo): baixa as duas e o FFmpeg junta
    trilhas.push({ tipo: "audio", url: opcoes.audioUrl });
  }
  // "Baixar só o áudio": se o áudio vem separado, nem baixa o vídeo; se vem junto, o FFmpeg separa depois.
  if (opcoes.soAudio && trilhas.some((t) => t.tipo === "audio")) {
    trilhas = trilhas.filter((t) => t.tipo === "audio");
    rotulo = "";
  }
  for (const trilha of trilhas) {
    const texto = trilha.url === url ? textoInicial : await buscarTexto(trilha.url, controle.signal);
    const { segmentos, aoVivo } = analisarMidia(texto, trilha.url);
    if (aoVivo) throw new Error("É uma transmissão ao vivo: esta versão só baixa vídeos completos.");
    if (!segmentos.length) throw new Error("A playlist não tem nenhum pedaço de vídeo.");
    const metodo = segmentos.find((s) => s.chave && s.chave.metodo !== "AES-128")?.chave.metodo;
    if (metodo) throw new Error(`Criptografia ${metodo} não suportada (geralmente é DRM).`);
    trilha.segmentos = segmentos;
  }

  const arquivos = await baixarTrilhas(trilhas, controle, aoProgredir, opcoes);
  return { arquivos, avisos, rotulo };
}

/**
 * Examina uma playlist para o popup.
 * Master: qualidades (maior → menor, com tamanho estimado), duração e as playlists que ela cita.
 * Mídia (uma qualidade só): duração e o que ela contém ("video", "audio", "ambos" ou "desconhecido").
 * @returns {Promise<{duracao: number, qualidades: {id, rotulo, bytes}[], referencias: string[], conteudo?: string}>}
 */
export async function listarQualidadesHls(url) {
  const texto = await buscarTexto(url);
  const master = texto.includes("#EXT-X-STREAM-INF") ? analisarMaster(texto, url) : { variantes: [], audios: {} };
  const { variantes } = master;
  if (!variantes.length) {
    const { duracao, segmentos } = analisarMidia(texto, url);
    return { duracao, qualidades: [], referencias: [], conteudo: await lerConteudo(segmentos) };
  }
  const referencias = [...variantes.map((v) => v.url), ...Object.values(master.audios).flat().map((a) => a.url)];

  // Todas as qualidades têm a mesma duração: basta ler a playlist de uma delas.
  const { duracao } = analisarMidia(await buscarTexto(variantes[0].url), variantes[0].url);
  const vistas = new Set();
  const qualidades = variantes
    .toSorted((a, b) => b.banda - a.banda)
    .filter((v) => !vistas.has(v.url) && vistas.add(v.url))
    .map((v) => ({
      id: v.url,
      rotulo: rotuloDaQualidade(v.resolucao.split("x")[1], v.banda),
      bytes: Math.round(((v.bandaMedia || v.banda) / 8) * duracao),
    }));
  return { duracao, qualidades, referencias };
}

// Descobre se uma playlist de mídia tem vídeo, áudio ou os dois, lendo o segmento de inicialização
// (#EXT-X-MAP, poucos KB). Em MP4, cada trilha tem uma caixa "hdlr" com o tipo: "vide" ou "soun".
async function lerConteudo(segmentos) {
  const mapa = segmentos[0]?.mapa;
  if (!mapa) return "desconhecido"; // pedaços .ts: precisaria baixar um pedaço inteiro para saber
  const bytes = new Uint8Array(await buscar(mapa.url, mapa.faixa));
  const tipos = new Set();
  for (let i = 0; i + 16 <= bytes.length; i++) {
    // "hdlr" = 68 64 6c 72; o tipo fica 8 bytes depois (versão/flags + campo reservado)
    if (bytes[i] === 0x68 && bytes[i + 1] === 0x64 && bytes[i + 2] === 0x6c && bytes[i + 3] === 0x72) {
      tipos.add(String.fromCharCode(...bytes.subarray(i + 12, i + 16)));
    }
  }
  const [video, audio] = [tipos.has("vide"), tipos.has("soun")];
  return video && audio ? "ambos" : video ? "video" : audio ? "audio" : "desconhecido";
}
