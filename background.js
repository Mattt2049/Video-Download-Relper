// Cérebro da extensão: observa as respostas de rede de cada aba e guarda as que são vídeo/áudio.
// A lista fica em chrome.storage.session porque o Chrome desliga o service worker quando ocioso.

const EXTENSOES_MIDIA = /\.(mp4|webm|mov|m4v|mkv|ogv|mp3|m4a|ogg|wav)$/i;
const EXTENSOES_HLS = /\.m3u8$/i;
const EXTENSOES_DASH = /\.mpd$/i;
// Pedaços de HLS/DASH: são milhares por vídeo e sozinhos não servem para nada.
const EXTENSOES_SEGMENTO = /\.(ts|m4s|aac)$/i;
const TAMANHO_MINIMO = 100 * 1024; // ignora arquivos menores que 100 KB (anúncios, sons de interface)
const MAX_POR_ABA = 50;

const cache = new Map(); // tabId -> lista de vídeos
let fila = Promise.resolve();

// Garante que duas respostas chegando juntas não sobrescrevam a lista uma da outra.
function emFila(tarefa) {
  fila = fila.then(tarefa).catch((erro) => console.error(erro));
  return fila;
}

const chaveDaAba = (tabId) => `aba_${tabId}`;

async function lerAba(tabId) {
  if (!cache.has(tabId)) {
    const chave = chaveDaAba(tabId);
    const dados = await chrome.storage.session.get(chave);
    cache.set(tabId, dados[chave] ?? []);
  }
  return cache.get(tabId);
}

async function salvarAba(tabId, lista) {
  cache.set(tabId, lista);
  await chrome.storage.session.set({ [chaveDaAba(tabId)]: lista });
  // textoDoBadge() mostra a fila ("↓2") quando há downloads; senão, quantos vídeos a aba tem
  chrome.action.setBadgeText({ tabId, text: textoDoBadge(lista.length) }).catch(() => {}); // a aba pode já ter fechado
}

function lerCabecalho(cabecalhos, nome) {
  const achado = cabecalhos?.find((c) => c.name.toLowerCase() === nome);
  return achado?.value ?? "";
}

// Em respostas parciais (206) o Content-Length é só do pedaço; o total vem no Content-Range.
function lerTamanho(cabecalhos) {
  const faixa = lerCabecalho(cabecalhos, "content-range");
  const total = faixa.match(/\/(\d+)$/);
  if (total) return Number(total[1]);
  const tamanho = Number(lerCabecalho(cabecalhos, "content-length"));
  return Number.isFinite(tamanho) && tamanho > 0 ? tamanho : 0;
}

// Trechos de um arquivo maior, pedidos pelo endereço (ex.: Vimeo "arquivo.mp4?range=0-2000000").
// Sozinhos não tocam; o vídeo inteiro vem da lista (playlist.json/.m3u8/.mpd).
const PARAMETROS_DE_TRECHO = ["range", "bytestart", "byterange"];
// Lista de pedaços do Vimeo em JSON (playlist.json, antigo master.json); ver vimeo.js.
const LISTA_VIMEO = /\/(playlist|master)\.json$/i;

// Vimeo: a mesma aula aparece em formatos diferentes (playlist.m3u8 e playlist.json) e, ao trocar de
// qualidade ou de posição, com endereços renovados. O código da aula (um UUID no caminho) a identifica.
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
function clipeVimeo(url) {
  if (!url.hostname.endsWith("vimeocdn.com") || !/\/playlist\.(m3u8|json)$/i.test(url.pathname)) return null;
  return url.pathname.match(UUID)?.[0] ?? null;
}

function classificar(caminho, tipoConteudo, url) {
  const tipo = tipoConteudo.toLowerCase();
  if (EXTENSOES_SEGMENTO.test(caminho) || tipo.includes("mp2t")) return null;
  if (PARAMETROS_DE_TRECHO.some((p) => url.searchParams.has(p))) return null;
  if (LISTA_VIMEO.test(caminho) && url.hostname.endsWith("vimeocdn.com")) return "vimeo";
  // Testar streams antes: playlists HLS às vezes chegam como "audio/mpegurl".
  if (EXTENSOES_HLS.test(caminho) || tipo.includes("mpegurl")) return "hls";
  if (EXTENSOES_DASH.test(caminho) || tipo.includes("dash+xml")) return "dash";
  if (tipo.startsWith("video/") || tipo.startsWith("audio/")) return "direto";
  if (EXTENSOES_MIDIA.test(caminho) && !tipo.startsWith("text/")) return "direto";
  return null;
}

function extensaoPorTipo(tipoConteudo) {
  const subtipo = tipoConteudo.toLowerCase().split(";")[0].split("/")[1] ?? "";
  const mapa = { mp4: "mp4", webm: "webm", mpeg: "mp3", ogg: "ogg", quicktime: "mov", "x-matroska": "mkv" };
  return mapa[subtipo] ?? "mp4";
}

// O Chrome recusa nomes com caracteres proibidos no Windows/macOS ou com ponto/espaço nas pontas.
function limparNome(texto) {
  return texto
    .replace(/[\\/:*?"<>|~\u0000-\u001f]/g, "_")
    .slice(0, 120)
    .replace(/^[.\s]+|[.\s]+$/g, "");
}

function nomeDoArquivo(url, tipoConteudo) {
  let nome = "";
  try {
    nome = decodeURIComponent(url.pathname.split("/").pop() ?? "");
  } catch {
    nome = url.pathname.split("/").pop() ?? "";
  }
  nome = limparNome(nome);
  if (!nome) nome = "video";
  if (!/\.[a-z0-9]{2,4}$/i.test(nome)) nome += `.${extensaoPorTipo(tipoConteudo)}`;
  return nome;
}

chrome.webRequest.onResponseStarted.addListener(
  (detalhes) => {
    if (detalhes.tabId < 0 || detalhes.statusCode >= 400) return;

    const url = new URL(detalhes.url);
    if (!url.protocol.startsWith("http")) return;

    const tipoConteudo = lerCabecalho(detalhes.responseHeaders, "content-type");
    const categoria = classificar(url.pathname, tipoConteudo, url);
    if (!categoria) return;

    const tamanho = lerTamanho(detalhes.responseHeaders);
    if (categoria === "direto" && tamanho > 0 && tamanho < TAMANHO_MINIMO) return;

    // Players pedem o mesmo arquivo em vários pedaços com parâmetros diferentes; agrupa pelo caminho.
    // Playlists não: no Vimeo, vídeo e áudio têm o MESMO caminho (.../media.m3u8) e só mudam no
    // final (?st=video × ?st=audio). Agrupar pelo caminho escondia o áudio.
    const id = categoria === "direto" ? url.origin + url.pathname : url.href;

    const clipe = clipeVimeo(url);

    emFila(async () => {
      let lista = await lerAba(detalhes.tabId);
      if (lista.some((item) => item.id === id)) return;
      // Mesma aula do Vimeo já na lista: fica uma só. O HLS é o preferido (formato mais testado);
      // no mesmo formato, vale o endereço mais novo (o antigo pode expirar).
      const mesmaAula = clipe && lista.find((item) => item.clipe === clipe);
      if (mesmaAula?.categoria === "hls" && categoria === "vimeo") return;
      if (mesmaAula) lista = lista.filter((item) => item.clipe !== clipe);
      const novo = {
        clipe,
        id,
        url: detalhes.url,
        nome: nomeDoArquivo(url, tipoConteudo),
        categoria,
        tamanho,
        site: url.hostname,
        // Origem da página que tocou o vídeo; alguns servidores só entregam com o Referer dela.
        origem: detalhes.initiator?.startsWith("http") ? detalhes.initiator : "",
        // Quadro (página ou iframe) que pediu o vídeo: é dele que o popup lê título, capa e duração.
        frameId: detalhes.frameId,
      };
      await salvarAba(detalhes.tabId, [novo, ...lista].slice(0, MAX_POR_ABA));
    });
  },
  { urls: ["<all_urls>"], types: ["media", "xmlhttprequest", "object", "other"] },
  ["responseHeaders"]
);

// Página nova na aba: a lista antiga não vale mais.
chrome.tabs.onUpdated.addListener((tabId, mudanca) => {
  if (mudanca.status !== "loading") return;
  emFila(() => salvarAba(tabId, []));
});

chrome.tabs.onRemoved.addListener((tabId) => {
  emFila(async () => {
    cache.delete(tabId);
    await chrome.storage.session.remove(chaveDaAba(tabId));
  });
});

// ---------------------------------------------------------------------------
// Download de streams (HLS e DASH), com fila e retomada.
// Fluxo: popup pede → entra na fila → background prepara cabeçalhos e abre a página invisível →
// offscreen.js baixa e grava no disco → background salva com chrome.downloads → próximo da fila.
//
// Onde fica cada coisa:
//   storage.session "downloads"  o que o popup mostra (estado, progresso)
//   storage.session "fila"       pedidos esperando a vez, em ordem
//   storage.session "ativo"      o download que está rodando agora
//   storage.local   "pedidos"    TODOS os pedidos não terminados. É o único que sobrevive ao Chrome
//                                fechar; com ele, a fila é refeita e o download continua de onde parou.
// ---------------------------------------------------------------------------

const REGRA_CABECALHOS = 1;
const EM_ANDAMENTO = ["na-fila", "baixando", "convertendo", "salvando"];

// Tudo que mexe no download ativo (começar o próximo, terminar, cancelar, retomar) roda nesta
// corrente, um de cada vez. Sem isso, duas mensagens chegando juntas poderiam começar dois downloads.
let corrente = Promise.resolve();
function naOrdem(tarefa) {
  corrente = corrente.then(tarefa).catch((erro) => console.error(erro));
  return corrente;
}
let criandoOffscreen = null;
let totalEmAndamento = 0;

// ---------- badge: "↓2" (azul) com downloads na fila; senão, quantos vídeos a aba tem (verde) ----------

function textoDoBadge(quantosVideos) {
  if (totalEmAndamento) return `↓${totalEmAndamento}`;
  return quantosVideos ? String(quantosVideos) : "";
}

// Cor do badge = cor de destaque escolhida nas configurações (mais escura quando há downloads na fila).
const CORES_BADGE = { roxo: ["#8250df", "#6639ba"], verde: ["#1a7f37", "#116329"], azul: ["#0969da", "#0550ae"] };
let corDoBadge = CORES_BADGE.roxo;

async function atualizarBadges() {
  await chrome.action.setBadgeBackgroundColor({ color: corDoBadge[totalEmAndamento ? 1 : 0] });
  await chrome.action.setBadgeText({ text: textoDoBadge(0) }); // abas sem vídeo detectado
  const sessao = await chrome.storage.session.get(null);
  for (const [chave, lista] of Object.entries(sessao)) {
    if (!chave.startsWith("aba_")) continue;
    chrome.action.setBadgeText({ tabId: Number(chave.slice(4)), text: textoDoBadge(lista.length) }).catch(() => {});
  }
}

// ---------- estado ----------

// Guarda o estado de cada download para o popup. Os da fila e o ativo ficam sempre;
// dos terminados, só os 5 mais recentes.
function atualizarDownload(id, mudancas) {
  return emFila(async () => {
    const { downloads = {} } = await chrome.storage.session.get("downloads");
    downloads[id] = { ...downloads[id], ...mudancas };
    const todos = Object.values(downloads);
    const andamento = todos.filter((d) => EM_ANDAMENTO.includes(d.estado));
    const terminados = todos
      .filter((d) => !EM_ANDAMENTO.includes(d.estado))
      .sort((a, b) => b.criadoEm - a.criadoEm)
      .slice(0, 5);
    await chrome.storage.session.set({
      downloads: Object.fromEntries([...andamento, ...terminados].map((d) => [d.id, d])),
    });
    if (andamento.length !== totalEmAndamento) {
      totalEmAndamento = andamento.length;
      atualizarBadges();
    }
  });
}

// Fila de pedidos esperando a vez: [{ id, item, nome, qualidade }]
function mexerNaFila(mudar) {
  return emFila(async () => {
    const { fila = [] } = await chrome.storage.session.get("fila");
    const { novaFila, resultado } = mudar(fila);
    await chrome.storage.session.set({ fila: novaFila });
    return resultado;
  });
}

// Pedidos guardados no disco: { [id]: { id, item, nome, qualidade, criadoEm, situacao } }
// situacao: "fila" | "ativo" | "interrompido" (deu erro; pode ser retomado pelo botão)
function mexerNosPedidos(mudar) {
  return emFila(async () => {
    const { pedidos = {} } = await chrome.storage.local.get("pedidos");
    mudar(pedidos);
    await chrome.storage.local.set({ pedidos });
  });
}

// O background enxerga a mesma pasta OPFS que a página invisível (mesma origem).
async function apagarArquivos(manter) {
  const pasta = await navigator.storage.getDirectory();
  for await (const nome of pasta.keys()) {
    if (!manter(nome)) await pasta.removeEntry(nome).catch(() => {});
  }
}
const apagarArquivosDe = (id) => apagarArquivos((nome) => !nome.startsWith(`${id}-`));

// ---------- página invisível e cabeçalhos ----------

// Alguns servidores recusam o vídeo se o pedido não parecer vir do próprio site.
// A regra vale só para pedidos feitos pela extensão (initiatorDomains = id da extensão).
async function definirCabecalhos(origem) {
  const regras = origem
    ? [
        {
          id: REGRA_CABECALHOS,
          priority: 1,
          action: {
            type: "modifyHeaders",
            requestHeaders: [
              { header: "referer", operation: "set", value: `${origem}/` },
              { header: "origin", operation: "set", value: origem },
            ],
          },
          condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ["xmlhttprequest"] },
        },
      ]
    : [];
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [REGRA_CABECALHOS], addRules: regras });
}

async function garantirOffscreen() {
  const paginas = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (paginas.length) return;
  criandoOffscreen ??= chrome.offscreen
    .createDocument({
      url: "offscreen.html",
      reasons: ["BLOBS", "WORKERS"],
      justification: "Juntar os pedaços do vídeo e converter para MP4 com FFmpeg.",
    })
    .finally(() => {
      criandoOffscreen = null;
    });
  await criandoOffscreen;
}

// A página recém-criada pode levar alguns milissegundos para começar a ouvir mensagens.
async function enviarAoOffscreen(mensagem) {
  for (let tentativa = 0; tentativa < 20; tentativa++) {
    try {
      await chrome.runtime.sendMessage({ alvo: "offscreen", ...mensagem });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("A página de download não respondeu.");
}

async function encerrar() {
  await chrome.storage.session.remove("ativo");
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [REGRA_CABECALHOS] }).catch(() => {});
  await chrome.offscreen.closeDocument().catch(() => {}); // interrompe download/FFmpeg e libera a memória
}

// ---------- ciclo de vida (sempre dentro de naOrdem) ----------

// Começa o próximo da fila, se não houver nenhum download rodando.
async function iniciarProximo() {
  const { ativo } = await chrome.storage.session.get("ativo");
  if (ativo) {
    const paginas = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (paginas.length) return; // tem um rodando: o próximo começa quando ele terminar
    // a página invisível sumiu no meio do download
    await finalizar(ativo.id, { estado: "erro", mensagem: "O download foi interrompido." });
    return;
  }

  const pedido = await mexerNaFila(([primeiro, ...resto]) => ({ novaFila: resto, resultado: primeiro }));
  if (!pedido) return;

  const { id, item, nome, qualidade } = pedido;
  await mexerNosPedidos((pedidos) => {
    if (pedidos[id]) pedidos[id].situacao = "ativo";
  });
  await chrome.storage.session.set({ ativo: { id, downloadIds: [] } });
  await atualizarDownload(id, { estado: "baixando" });
  try {
    await definirCabecalhos(item.origem);
    await garantirOffscreen();
    await enviarAoOffscreen({
      tipo: "iniciar",
      id,
      url: item.url,
      audioUrl: item.audioUrl, // áudio em playlist separada (ver juntarAudioSeparado no painel)
      soAudio: Boolean(item.soAudio), // "Baixar só o áudio" (M4A)
      categoria: item.categoria,
      qualidade,
      nomeBase: nome,
    });
  } catch (erro) {
    await finalizar(id, { estado: "erro", mensagem: erro.message });
  }
}

// Termina o download ativo e já começa o próximo da fila. Ignora avisos atrasados de um download que já acabou.
// Erro: guarda os blocos no disco e o pedido, para o botão "Retomar". Concluído/cancelado: apaga tudo.
async function finalizar(id, mudancas) {
  const { ativo } = await chrome.storage.session.get("ativo");
  if (ativo?.id !== id) return;
  const retomavel = mudancas.estado === "erro";
  await atualizarDownload(id, { ...mudancas, retomavel });
  if (mudancas.estado === "concluido") {
    const { downloads = {} } = await chrome.storage.session.get("downloads");
    await registrarNoHistorico({ id, nome: downloads[id]?.nome ?? "", downloadIds: ativo.downloadIds });
  }
  await mexerNosPedidos((pedidos) => {
    if (retomavel && pedidos[id]) pedidos[id].situacao = "interrompido";
    else delete pedidos[id];
  });
  await encerrar(); // fecha a página antes de apagar: arquivos abertos não podem ser apagados
  if (!retomavel) await apagarArquivosDe(id);
  await iniciarProximo();
}

// ---------- ações vindas do popup ----------

// Pedido novo: entra no fim da fila. Se nada estiver rodando, começa na hora.
async function iniciarStream(item, nomeBase, qualidade = null) {
  const id = crypto.randomUUID();
  const nome = limparNome(nomeBase || "") || "video";
  const criadoEm = Date.now();
  await atualizarDownload(id, { id, nome, estado: "na-fila", feito: 0, total: 0, mensagem: "", criadoEm });
  await mexerNosPedidos((pedidos) => {
    pedidos[id] = { id, item, nome, qualidade, criadoEm, situacao: "fila" };
  });
  await mexerNaFila((fila) => ({ novaFila: [...fila, { id, item, nome, qualidade }] }));
  naOrdem(iniciarProximo);
}

// Cancelar (na fila ou rodando) e Descartar (interrompido): apaga o pedido e os blocos do disco.
function cancelar(id) {
  return naOrdem(async () => {
    const { ativo } = await chrome.storage.session.get("ativo");
    if (ativo?.id === id) {
      for (const downloadId of ativo.downloadIds) await chrome.downloads.cancel(downloadId).catch(() => {});
      return finalizar(id, { estado: "cancelado", mensagem: "" });
    }
    await mexerNaFila((fila) => ({ novaFila: fila.filter((pedido) => pedido.id !== id) }));
    await mexerNosPedidos((pedidos) => delete pedidos[id]);
    await apagarArquivosDe(id);
    await atualizarDownload(id, { estado: "cancelado", mensagem: "", retomavel: false });
  });
}

// Retomar um download interrompido: volta para a fila; os blocos já salvos no disco são aproveitados.
function retomar(id) {
  return naOrdem(async () => {
    const { pedidos = {} } = await chrome.storage.local.get("pedidos");
    const pedido = pedidos[id];
    if (!pedido) return;
    await mexerNosPedidos((atuais) => {
      if (atuais[id]) atuais[id].situacao = "fila";
    });
    await mexerNaFila((fila) => ({ novaFila: [...fila, { id, item: pedido.item, nome: pedido.nome, qualidade: pedido.qualidade }] }));
    await atualizarDownload(id, { estado: "na-fila", mensagem: "Retomando de onde parou", retomavel: false });
    await iniciarProximo();
  });
}

// ---------- salvar o arquivo final ----------

function salvarArquivos({ id, arquivos, avisos }) {
  return naOrdem(async () => {
    const { ativo } = await chrome.storage.session.get("ativo");
    if (ativo?.id !== id) return; // foi cancelado enquanto convertia
    try {
      await atualizarDownload(id, { estado: "salvando", mensagem: avisos.join(" ") });
      const downloadIds = [];
      for (const arquivo of arquivos) {
        downloadIds.push(await chrome.downloads.download({ url: arquivo.blobUrl, filename: arquivo.nome }));
      }
      await chrome.storage.session.set({ ativo: { id, downloadIds } });
      verificarFim(); // sem await: ela entra na corrente depois desta tarefa
    } catch (erro) {
      await finalizar(id, { estado: "erro", mensagem: erro.message });
    }
  });
}

// Chamado depois de pedir os arquivos ao Chrome e a cada mudança de estado de um download.
async function verificarFim() {
  const { ativo } = await chrome.storage.session.get("ativo");
  if (!ativo?.downloadIds.length) return;
  const estados = await Promise.all(
    ativo.downloadIds.map(async (downloadId) => (await chrome.downloads.search({ id: downloadId }))[0]?.state)
  );
  if (estados.includes("in_progress")) return;

  const falhou = estados.some((estado) => estado !== "complete");
  await naOrdem(() =>
    finalizar(
      ativo.id,
      falhou ? { estado: "erro", mensagem: "O Chrome não conseguiu salvar o arquivo." } : { estado: "concluido" }
    )
  );
}

// ---------- retomada automática ----------

// O storage.session é apagado quando o Chrome fecha ou a extensão é recarregada. Se ele está vazio
// e há pedidos guardados no storage.local, alguma coisa interrompeu os downloads: refaz a fila
// (o que estava rodando vem primeiro) e continua. Pedidos que já tinham dado erro esperam o botão "Retomar".
async function restaurar() {
  const { restaurado } = await chrome.storage.session.get("restaurado");
  if (restaurado) return; // só uma vez por sessão do navegador
  await chrome.storage.session.set({ restaurado: true });

  const { pedidos = {} } = await chrome.storage.local.get("pedidos");
  const todos = Object.values(pedidos);
  const voltar = [
    ...todos.filter((p) => p.situacao === "ativo"),
    ...todos.filter((p) => p.situacao === "fila").sort((a, b) => a.criadoEm - b.criadoEm),
  ];
  for (const p of todos) {
    const volta = voltar.includes(p);
    await atualizarDownload(p.id, {
      id: p.id,
      nome: p.nome,
      criadoEm: p.criadoEm,
      feito: 0,
      total: 0,
      estado: volta ? "na-fila" : "erro",
      mensagem: volta ? "Retomando de onde parou" : "Interrompido antes de terminar.",
      retomavel: !volta,
    });
  }
  await mexerNosPedidos((atuais) => {
    for (const p of voltar) if (atuais[p.id]) atuais[p.id].situacao = "fila";
  });
  const idsVoltando = new Set(voltar.map((p) => p.id));
  await mexerNaFila((fila) => ({
    novaFila: [
      ...voltar.map(({ id, item, nome, qualidade }) => ({ id, item, nome, qualidade })),
      ...fila.filter((p) => !idsVoltando.has(p.id)),
    ],
  }));
  // apaga do disco o que não pertence a nenhum pedido guardado
  await apagarArquivos((nome) => todos.some((p) => nome.startsWith(`${p.id}-`)));
  await iniciarProximo();
}

naOrdem(restaurar); // roda sempre que o service worker acorda; o próprio restaurar() decide se precisa

// ---------- mensagens ----------

// Mensagens de progresso de um download que já foi cancelado são ignoradas.
async function eDoAtivo(id) {
  const { ativo } = await chrome.storage.session.get("ativo");
  return ativo?.id === id;
}

async function tratarMensagem(mensagem) {
  switch (mensagem.tipo) {
    case "baixar-stream":
      return iniciarStream(mensagem.item, mensagem.nomeBase, mensagem.qualidade);
    case "cancelar":
      return cancelar(mensagem.id);
    case "ocultar": // botão × do cartão
      return emFila(async () => {
        const lista = await lerAba(mensagem.tabId);
        await salvarAba(mensagem.tabId, lista.filter((item) => item.id !== mensagem.id));
      });
    case "limpar-aba": // botão da lixeira
      await emFila(() => salvarAba(mensagem.tabId, []));
      return limparTerminados();
    case "registrar-historico": // downloads diretos, feitos pelo próprio painel
      return registrarNoHistorico(mensagem.entrada);
    case "retomar":
      return retomar(mensagem.id);
    case "progresso":
      if (await eDoAtivo(mensagem.id)) {
        const { feito, total, velocidade, restante } = mensagem;
        await atualizarDownload(mensagem.id, { feito, total, velocidade, restante });
      }
      return;
    case "convertendo":
      if (await eDoAtivo(mensagem.id)) await atualizarDownload(mensagem.id, { estado: "convertendo", fracao: mensagem.fracao });
      return;
    case "concluido":
      return salvarArquivos(mensagem);
    case "erro":
      return naOrdem(() => finalizar(mensagem.id, { estado: "erro", mensagem: mensagem.mensagem }));
  }
}

chrome.runtime.onMessage.addListener((mensagem, _remetente, responder) => {
  if (mensagem?.alvo !== "background") return;
  tratarMensagem(mensagem).then(
    () => responder({ ok: true }),
    (erro) => responder({ erro: erro.message })
  );
  return true; // a resposta vem depois (assíncrona)
});

chrome.downloads.onChanged.addListener((mudanca) => {
  if (mudanca.state) verificarFim();
});

// ---------------------------------------------------------------------------
// Histórico, posição do painel (pop-up ou barra lateral) e menu do botão direito.
// As opções vêm da tela de configurações (configuracoes.js). Este arquivo é um script clássico
// e não pode importar módulos, por isso lê as mesmas chaves direto do storage, com os mesmos padrões.
// ---------------------------------------------------------------------------

async function lerConfig() {
  const { config = {} } = await chrome.storage.local.get("config");
  return { posicao: "popup", menuDireito: true, lembrarHistorico: true, diasHistorico: 30, ...config };
}

// Histórico: [{ id, nome, quando, downloadIds }], mais novo primeiro. O painel usa os downloadIds
// para achar o arquivo salvo (chrome.downloads.search) e mostrá-lo na pasta.
function registrarNoHistorico(entrada) {
  return emFila(async () => {
    const config = await lerConfig();
    if (!config.lembrarHistorico) return;
    const { historico = [] } = await chrome.storage.local.get("historico");
    historico.unshift({ ...entrada, quando: Date.now() });
    await chrome.storage.local.set({ historico: historico.slice(0, 500) });
  });
}

// Apaga do histórico o que passou de X dias (ou tudo, se "Lembrar histórico" estiver desligado).
function esquecerHistoricoAntigo(config) {
  return emFila(async () => {
    const { historico = [] } = await chrome.storage.local.get("historico");
    const limite = Date.now() - Number(config.diasHistorico || 30) * 24 * 60 * 60 * 1000;
    const restante = config.lembrarHistorico ? historico.filter((h) => h.quando >= limite) : [];
    if (restante.length !== historico.length) await chrome.storage.local.set({ historico: restante });
  });
}

// Tira da tela os downloads que já terminaram (concluídos, cancelados, erros que não dá para retomar).
function limparTerminados() {
  return emFila(async () => {
    const { downloads = {} } = await chrome.storage.session.get("downloads");
    const manter = Object.values(downloads).filter((d) => EM_ANDAMENTO.includes(d.estado) || d.retomavel);
    await chrome.storage.session.set({ downloads: Object.fromEntries(manter.map((d) => [d.id, d])) });
  });
}

let posicaoAtual = "popup"; // guardada aqui porque o menu do botão direito precisa dela na hora do clique

async function aplicarConfiguracoes() {
  const config = await lerConfig();
  posicaoAtual = config.posicao;
  corDoBadge = CORES_BADGE[config.cor] ?? CORES_BADGE.roxo;
  atualizarBadges();
  const lateral = config.posicao === "lateral";
  // Sem pop-up definido, o clique no ícone abre o painel lateral.
  await chrome.action.setPopup({ popup: lateral ? "" : "painel.html" });
  await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: lateral }).catch(() => {});

  await chrome.contextMenus.removeAll();
  if (config.menuDireito) {
    chrome.contextMenus.create({
      id: "abrir-painel",
      title: "Video-Download-Relper: ver vídeos desta página",
      contexts: ["page", "video", "audio", "link", "image"],
    });
    chrome.contextMenus.create({ id: "baixar-video", title: "Video-Download-Relper: baixar este vídeo", contexts: ["video", "audio"] });
  }
  await esquecerHistoricoAntigo(config);
}

function abrirPainel(tab) {
  // Precisa ser chamado direto no clique (sem esperar nada antes): o Chrome exige um gesto do usuário.
  if (posicaoAtual === "lateral") return chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  return chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "baixar-video" && info.srcUrl?.startsWith("http")) {
    // <video src="arquivo.mp4">: dá para baixar direto. Com "blob:" (HLS/DASH) o endereço não serve: abre o painel.
    chrome.downloads.download({ url: info.srcUrl }).catch(() => abrirPainel(tab));
    return;
  }
  abrirPainel(tab);
});

// Uma aplicação por vez: duas rodando juntas recriariam o menu em dobro ("id duplicado").
let aplicando = Promise.resolve();
function agendarConfiguracoes() {
  aplicando = aplicando.then(aplicarConfiguracoes).catch((erro) => console.error(erro));
}

chrome.storage.local.onChanged.addListener((mudancas) => {
  if (mudancas.config) agendarConfiguracoes();
});

agendarConfiguracoes();
