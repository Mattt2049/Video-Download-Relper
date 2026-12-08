// Leitor DASH: entende o manifesto .mpd (um XML) e diz ao baixador.js quais pedaços baixar.
//
// Um .mpd tem esta hierarquia:
//   MPD → Period → AdaptationSet (vídeo, áudio, legenda…) → Representation (cada qualidade)
// E 3 jeitos de descrever os pedaços de uma Representation:
//   1. SegmentTemplate: um "molde" de URL ($Number$ ou $Time$), com ou sem SegmentTimeline
//   2. SegmentList: a lista explícita de URLs (ou faixas de bytes)
//   3. SegmentBase / só BaseURL: o vídeo é um arquivo único
//
// O parser de XML é recebido como parâmetro para os testes rodarem no Node (que não tem DOMParser).

import { baixarTrilhas, buscarTexto, rotuloDaQualidade } from "./baixador.js";

// ---------- ajudantes de XML ----------

// Usa localName para funcionar com e sem prefixo de namespace.
const filhos = (elemento, nome) =>
  Array.from(elemento?.childNodes ?? []).filter((no) => no.nodeType === 1 && no.localName === nome);
const filho = (elemento, nome) => filhos(elemento, nome)[0] ?? null;
const atributo = (elemento, nome) => (elemento?.hasAttribute(nome) ? elemento.getAttribute(nome) : null);

// ---------- valores do DASH ----------

/** "PT1H2M3.5S" → 3723.5 segundos */
export function lerDuracaoIso(texto) {
  const partes = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(
    texto?.trim() ?? ""
  );
  if (!partes) return 0;
  const [, dias = 0, horas = 0, minutos = 0, segundos = 0] = partes;
  return Number(dias) * 86400 + Number(horas) * 3600 + Number(minutos) * 60 + Number(segundos);
}

/** Preenche o molde: "seg-$RepresentationID$-$Number%05d$.m4s" → "seg-v1-00007.m4s" */
export function preencherModelo(modelo, valores) {
  return modelo.replace(/\$(RepresentationID|Number|Time|Bandwidth)(?:%0(\d+)d)?\$|\$\$/g, (tudo, nome, largura) => {
    if (tudo === "$$") return "$";
    const valor = String(valores[nome]);
    return largura ? valor.padStart(Number(largura), "0") : valor;
  });
}

/** "100-199" → { inicio: 100, tamanho: 100 } */
function lerFaixa(texto) {
  if (!texto) return null;
  const [inicio, fim] = texto.split("-").map(Number);
  return { inicio, tamanho: fim - inicio + 1 };
}

// BaseURL pode aparecer em cada nível; cada uma é relativa à do nível de cima.
function resolverBase(niveis, urlMpd) {
  let base = urlMpd;
  for (const nivel of niveis) {
    const texto = filho(nivel, "BaseURL")?.textContent?.trim();
    if (texto) base = new URL(texto, base).href;
  }
  return base;
}

function tipoDoConjunto(conjunto) {
  const representacao = filho(conjunto, "Representation");
  const tipo =
    atributo(conjunto, "contentType") ??
    (atributo(conjunto, "mimeType") ?? atributo(representacao, "mimeType") ?? "").split("/")[0];
  return tipo === "video" || tipo === "audio" ? tipo : null;
}

function extensaoPorMime(mime, tipo) {
  const mapa = { "video/mp4": "mp4", "audio/mp4": "m4a", "video/webm": "webm", "audio/webm": "weba" };
  return mapa[mime] ?? (tipo === "audio" ? "m4a" : "mp4");
}

// ---------- lista de pedaços ----------

// SegmentTemplate pode estar no Period, no AdaptationSet e no Representation; o mais interno vence.
function juntarModelos(niveis) {
  const modelos = niveis.map((nivel) => filho(nivel, "SegmentTemplate")).filter(Boolean).reverse();
  if (!modelos.length) return null;
  return {
    attr: (nome) => modelos.map((modelo) => atributo(modelo, nome)).find((valor) => valor !== null) ?? null,
    linhaDoTempo: modelos.map((modelo) => filho(modelo, "SegmentTimeline")).find(Boolean) ?? null,
  };
}

function segmentosDoModelo(modelo, representacao, base, duracaoPeriodo) {
  const escala = Number(modelo.attr("timescale") ?? 1);
  const primeiroNumero = Number(modelo.attr("startNumber") ?? 1);
  const molde = modelo.attr("media");
  if (!molde) throw new Error("O manifesto DASH não diz onde estão os pedaços (SegmentTemplate sem media).");

  const fixos = { RepresentationID: representacao.id, Bandwidth: representacao.banda };
  const inicializacao = modelo.attr("initialization");
  const mapa = inicializacao ? { url: new URL(preencherModelo(inicializacao, fixos), base).href, faixa: null } : null;

  const valores = []; // { Number, Time } de cada pedaço
  if (modelo.linhaDoTempo) {
    // <S t="início" d="duração" r="repetições extras"/>; r="-1" repete até o fim do período
    const entradas = filhos(modelo.linhaDoTempo, "S");
    let tempo = 0;
    let numero = primeiroNumero;
    entradas.forEach((entrada, i) => {
      if (atributo(entrada, "t") !== null) tempo = Number(atributo(entrada, "t"));
      const duracao = Number(atributo(entrada, "d"));
      let repeticoes = Number(atributo(entrada, "r") ?? 0);
      if (repeticoes < 0) {
        const proximoInicio = atributo(entradas[i + 1], "t");
        const fim = proximoInicio !== null ? Number(proximoInicio) : duracaoPeriodo * escala;
        repeticoes = Math.max(0, Math.ceil((fim - tempo) / duracao) - 1);
      }
      for (let k = 0; k <= repeticoes; k++) {
        valores.push({ Number: numero++, Time: tempo });
        tempo += duracao;
      }
    });
  } else {
    // Sem linha do tempo: pedaços de duração fixa; a quantidade sai da duração do vídeo.
    const duracao = Number(modelo.attr("duration"));
    if (!duracao || !duracaoPeriodo) throw new Error("Não deu para calcular quantos pedaços o vídeo DASH tem.");
    const quantidade = Math.ceil(duracaoPeriodo / (duracao / escala) - 1e-6);
    for (let k = 0; k < quantidade; k++) valores.push({ Number: primeiroNumero + k, Time: k * duracao });
  }

  return valores.map((valor, i) => ({
    url: new URL(preencherModelo(molde, { ...fixos, ...valor }), base).href,
    faixa: null,
    chave: null,
    mapa,
    sequencia: i,
  }));
}

function segmentosDaLista(lista, base) {
  const inicializacao = filho(lista, "Initialization");
  const mapa = inicializacao
    ? {
        url: new URL(atributo(inicializacao, "sourceURL") ?? "", base).href,
        faixa: lerFaixa(atributo(inicializacao, "range")),
      }
    : null;
  return filhos(lista, "SegmentURL").map((segmento, i) => ({
    url: new URL(atributo(segmento, "media") ?? "", base).href,
    faixa: lerFaixa(atributo(segmento, "mediaRange")),
    chave: null,
    mapa,
    sequencia: i,
  }));
}

function segmentosDaRepresentacao(r, niveisDeCima, urlMpd, duracaoPeriodo) {
  const niveis = [...niveisDeCima, r.conjunto, r.elemento];
  const base = resolverBase(niveis, urlMpd);
  const modelo = juntarModelos(niveis.slice(1)); // Period, AdaptationSet, Representation
  if (modelo) return segmentosDoModelo(modelo, r, base, duracaoPeriodo);
  const lista = filho(r.elemento, "SegmentList") ?? filho(r.conjunto, "SegmentList");
  if (lista) return segmentosDaLista(lista, base);
  return [{ url: base, faixa: null, chave: null, mapa: null, sequencia: 0 }]; // arquivo único
}

// ---------- escolha das trilhas ----------

function escolherMelhor(candidatos) {
  // Prefere o áudio/vídeo marcado como principal (<Role value="main">), depois a maior qualidade.
  const principais = candidatos.filter((c) => filhos(c.conjunto, "Role").some((p) => atributo(p, "value") === "main"));
  const grupo = principais.length ? principais : candidatos;
  return grupo.reduce((a, b) => (b.banda > a.banda ? b : a), grupo[0]);
}

// Lê o XML e separa as opções de vídeo e áudio (sem DRM) do único período.
function lerMpd(texto, Analisador) {
  const documento = new Analisador().parseFromString(texto, "application/xml");
  const mpd = documento.documentElement;
  if (!mpd || mpd.localName !== "MPD") throw new Error("Isso não é um manifesto DASH válido.");
  if (atributo(mpd, "type") === "dynamic") {
    throw new Error("É uma transmissão ao vivo: esta versão só baixa vídeos completos.");
  }

  const periodos = filhos(mpd, "Period");
  if (!periodos.length) throw new Error("O manifesto DASH não tem nenhum período.");
  if (periodos.length > 1) {
    throw new Error("Vídeos DASH com vários períodos (geralmente com anúncios no meio) ainda não são suportados.");
  }
  const periodo = periodos[0];
  const duracao =
    lerDuracaoIso(atributo(periodo, "duration")) || lerDuracaoIso(atributo(mpd, "mediaPresentationDuration"));

  const candidatos = { video: [], audio: [] };
  let temDrm = false;
  for (const conjunto of filhos(periodo, "AdaptationSet")) {
    const tipo = tipoDoConjunto(conjunto);
    if (!tipo) continue; // legendas, miniaturas…
    if (filhos(conjunto, "ContentProtection").length) {
      temDrm = true;
      continue;
    }
    for (const elemento of filhos(conjunto, "Representation")) {
      if (filhos(elemento, "ContentProtection").length) {
        temDrm = true;
        continue;
      }
      candidatos[tipo].push({
        tipo,
        conjunto,
        elemento,
        id: atributo(elemento, "id") ?? "",
        banda: Number(atributo(elemento, "bandwidth")) || 0,
        mime: atributo(elemento, "mimeType") ?? atributo(conjunto, "mimeType") ?? "",
        largura: atributo(elemento, "width") ?? atributo(conjunto, "width"),
        altura: atributo(elemento, "height") ?? atributo(conjunto, "height"),
      });
    }
  }

  return { mpd, periodo, duracao, candidatos, temDrm };
}

/**
 * @param {string} texto conteúdo do .mpd
 * @param {string} urlMpd
 * @param {typeof DOMParser} Analisador
 * @param {string|null} qualidade id da Representation de vídeo escolhida no popup
 * @returns {{trilhas: object[], avisos: string[]}}
 */
export function analisarMpd(texto, urlMpd, Analisador = globalThis.DOMParser, qualidade = null) {
  const { mpd, periodo, duracao, candidatos, temDrm } = lerMpd(texto, Analisador);
  const video = candidatos.video.find((c) => c.id === qualidade) ?? escolherMelhor(candidatos.video);
  const escolhidos = [video, escolherMelhor(candidatos.audio)].filter(Boolean);
  if (!escolhidos.length) {
    throw new Error(
      temDrm ? "Este vídeo é protegido por DRM e não pode ser baixado." : "O manifesto DASH não tem vídeo nem áudio."
    );
  }

  const avisos = [];
  if (video?.largura && video?.altura) avisos.push(`Qualidade escolhida: ${video.largura}x${video.altura}`);

  const trilhas = escolhidos.map((r) => {
    const segmentos = segmentosDaRepresentacao(r, [mpd, periodo], urlMpd, duracao);
    if (!segmentos.length) throw new Error("O manifesto DASH não tem nenhum pedaço de vídeo.");
    return { tipo: r.tipo, ext: extensaoPorMime(r.mime, r.tipo), mime: r.mime, segmentos };
  });
  const rotulo = video?.altura ? rotuloDaQualidade(video.altura) : ""; // "720p", para o nome do arquivo
  return { trilhas, avisos, rotulo };
}

/**
 * Baixa um vídeo DASH inteiro.
 * @param {string} url endereço do .mpd
 * @param {(feito: number, total: number) => void} aoProgredir
 */
export async function baixarDash(url, aoProgredir = () => {}, opcoes = {}) {
  const controle = new AbortController();
  const texto = await buscarTexto(url, controle.signal);
  let { trilhas, avisos, rotulo } = analisarMpd(texto, url, opcoes.Analisador, opcoes.qualidade);
  if (opcoes.soAudio && trilhas.some((t) => t.tipo === "audio")) {
    trilhas = trilhas.filter((t) => t.tipo === "audio"); // "Baixar só o áudio"
    rotulo = "";
  }
  const arquivos = await baixarTrilhas(trilhas, controle, aoProgredir, opcoes);
  return { arquivos, avisos, rotulo };
}

/**
 * Lista as qualidades de vídeo do .mpd, da maior para a menor, com tamanho estimado (vídeo + áudio),
 * e a duração do vídeo em segundos.
 * @returns {Promise<{duracao: number, qualidades: {id: string, rotulo: string, bytes: number}[]}>}
 */
export async function listarQualidadesDash(url, Analisador = globalThis.DOMParser) {
  const { duracao, candidatos } = lerMpd(await buscarTexto(url), Analisador);
  const bandaAudio = escolherMelhor(candidatos.audio)?.banda ?? 0;
  const vistas = new Set();
  const qualidades = candidatos.video
    .toSorted((a, b) => b.banda - a.banda)
    .filter((c) => !vistas.has(c.id) && vistas.add(c.id))
    .map((c) => ({
      id: c.id,
      rotulo: rotuloDaQualidade(c.altura, c.banda),
      bytes: Math.round(((c.banda + bandaAudio) / 8) * duracao),
    }));
  return { duracao, qualidades };
}
