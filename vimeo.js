// Vimeo "playlist.json" (antes chamado master.json): a lista de pedaços em JSON que o player do Vimeo
// usa no lugar do .m3u8/.mpd. Na rede, os pedaços aparecem como vários .mp4 pequenos (com ?range=...),
// que sozinhos não tocam: é esta lista que diz como juntá-los.
//
// Formato (resumido):
// { base_url: "../../",
//   video: [{ id, base_url, mime_type, bitrate, avg_bitrate, width, height, duration,
//             init_segment: "<base64>" | init_segment_url | init_segment_range: "0-999",
//             segments: [{ start, end, url, size, range? }] }],
//   audio: [ ...mesmo formato... ] }
// Os campos variam um pouco entre versões; por isso cada um é lido com alternativas.

import { baixarTrilhas, buscarTexto, rotuloDaQualidade } from "./baixador.js";

// "1000-1999" → { inicio: 1000, tamanho: 1000 }
function lerFaixa(texto) {
  const [inicio, fim] = String(texto ?? "").split("-").map(Number);
  return Number.isFinite(inicio) && Number.isFinite(fim) && fim >= inicio ? { inicio, tamanho: fim - inicio + 1 } : null;
}

function montarTrilha(trilha, tipo, baseGeral) {
  const base = new URL(trilha.base_url ?? "", baseGeral);
  const endereco = (url) => new URL(url ?? "", base).href;
  const segmentos = trilha.segments ?? [];
  if (!segmentos.length) throw new Error("A lista do Vimeo não tem nenhum pedaço.");

  // Cabeçalho de inicialização (fMP4): vem embutido em base64, num arquivo próprio ou como faixa do arquivo.
  let mapa = null;
  if (trilha.init_segment) mapa = { url: `data:application/octet-stream;base64,${trilha.init_segment}`, faixa: null };
  else if (trilha.init_segment_url) mapa = { url: endereco(trilha.init_segment_url), faixa: null };
  else if (trilha.init_segment_range) mapa = { url: endereco(segmentos[0].url), faixa: lerFaixa(trilha.init_segment_range) };

  return {
    tipo,
    ext: tipo === "audio" ? "m4a" : "mp4",
    mime: trilha.mime_type ?? (tipo === "audio" ? "audio/mp4" : "video/mp4"),
    segmentos: segmentos.map((s, i) => ({
      url: endereco(s.url),
      faixa: lerFaixa(s.range),
      chave: null,
      mapa,
      sequencia: i,
    })),
  };
}

/** Lê o JSON e devolve as trilhas de vídeo e de áudio, cada uma já com a lista de pedaços. */
export function analisarPlaylistVimeo(texto, url) {
  let json;
  try {
    json = JSON.parse(texto);
  } catch {
    throw new Error("A lista do Vimeo não é um JSON válido.");
  }
  const baseGeral = new URL(json.base_url ?? "", url);
  const ler = (lista, tipo) =>
    (lista ?? []).map((t) => ({
      id: String(t.id ?? t.base_url),
      largura: t.width ?? 0,
      altura: t.height ?? 0,
      banda: t.avg_bitrate || t.bitrate || 0,
      duracao: t.duration || Math.max(0, ...(t.segments ?? []).map((s) => s.end ?? 0)),
      montar: () => montarTrilha(t, tipo, baseGeral),
    }));
  const videos = ler(json.video, "video").sort((a, b) => b.banda - a.banda);
  const audios = ler(json.audio, "audio").sort((a, b) => b.banda - a.banda);
  if (!videos.length && !audios.length) throw new Error("A lista do Vimeo não tem vídeo nem áudio.");
  const duracao = videos[0]?.duracao || audios[0]?.duracao || 0;
  return { videos, audios, duracao };
}

/** Qualidades para o painel (maior → menor), com tamanho estimado e duração. */
export async function listarQualidadesVimeo(url) {
  const { videos, audios, duracao } = analisarPlaylistVimeo(await buscarTexto(url), url);
  const bandaAudio = audios[0]?.banda ?? 0;
  return {
    duracao,
    referencias: [],
    qualidades: videos.map((v) => ({
      id: v.id,
      rotulo: rotuloDaQualidade(v.altura, v.banda),
      bytes: Math.round(((v.banda + bandaAudio) / 8) * duracao),
    })),
  };
}

/** Baixa vídeo (na qualidade escolhida) + áudio. Com opcoes.soAudio, só o áudio. */
export async function baixarVimeo(url, aoProgredir = () => {}, opcoes = {}) {
  const controle = new AbortController();
  const { videos, audios } = analisarPlaylistVimeo(await buscarTexto(url, controle.signal), url);
  const video = videos.find((v) => v.id === opcoes.qualidade) ?? videos[0];
  const audio = audios[0];

  const escolhidos = opcoes.soAudio && audio ? [audio] : [video, audio].filter(Boolean);
  const trilhas = escolhidos.map((t) => t.montar());
  const avisos = video && !opcoes.soAudio ? [`Qualidade escolhida: ${video.largura}x${video.altura}`] : [];
  const rotulo = video?.altura && !opcoes.soAudio ? rotuloDaQualidade(video.altura) : "";

  const arquivos = await baixarTrilhas(trilhas, controle, aoProgredir, opcoes);
  return { arquivos, avisos, rotulo };
}
