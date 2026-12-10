// Painel da extensão. O mesmo código roda em três lugares:
//   "popup"   → clique no ícone (padrão)
//   "lateral" → barra lateral do Chrome, dividindo a tela com o site
//   "pagina"  → aba normal (página de opções, ou depuração com ?aba=<id da aba>)
import { listarQualidadesHls } from "./hls.js";
import { listarQualidadesDash } from "./dash.js";
import { listarQualidadesVimeo } from "./vimeo.js";
import { lerQuadrosDaAba, escolherInfo, formatarDuracao } from "./info-da-pagina.js";
import { lerConfiguracoes, salvarConfiguracao, redefinirConfiguracoes } from "./configuracoes.js";

const $ = (seletor) => document.querySelector(seletor);
const parametros = new URLSearchParams(location.search);
const modo = chrome.extension.getViews({ type: "popup" }).includes(window)
  ? "popup"
  : parametros.has("tela") || parametros.has("aba")
    ? "pagina"
    : "lateral";
document.documentElement.dataset.modo = modo;

const lista = $("#lista");
const vazio = $("#vazio");
const LISTAR = { hls: listarQualidadesHls, dash: listarQualidadesDash, vimeo: listarQualidadesVimeo };
const SELOS = { hls: "HLS", dash: "DASH", vimeo: "VIMEO" };
const EM_ANDAMENTO = ["na-fila", "baixando", "convertendo", "salvando"];

let config = await lerConfiguracoes();
let abaAtual = null;
// O painel é redesenhado quando a lista muda; isto guarda o que a pessoa já mexeu em cada vídeo.
const nomesEditados = new Map(); // url → nome escolhido no lápis
const qualidadesEscolhidas = new Map(); // url → id da qualidade
const exames = new Map(); // url → Promise do exame da playlist (qualidades, duração, conteúdo)

// ---------- utilidades ----------

function formatarTamanho(bytes) {
  if (!bytes) return "tamanho desconhecido";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

// Mesmas regras do background: sem caracteres proibidos no Windows nem ponto/espaço nas pontas.
function limparNome(texto) {
  return texto
    .replace(/[\\/:*?"<>|~\u0000-\u001f]/g, "_")
    .slice(0, 120)
    .replace(/^[.\s]+|[.\s]+$/g, "");
}

const extensaoDe = (item) => item.nome.match(/\.([a-z0-9]{2,4})$/i)?.[1]?.toLowerCase() ?? "mp4";

// ---------- aparência ----------

const temaDoSistema = matchMedia("(prefers-color-scheme: dark)");

function aplicarAparencia() {
  const raiz = document.documentElement;
  const escuro = config.tema === "escuro" || (config.tema === "sistema" && temaDoSistema.matches);
  raiz.dataset.tema = escuro ? "escuro" : "claro";
  raiz.dataset.texto = config.texto;
  raiz.dataset.cor = config.cor;
  $("#rotulo-favorita").textContent = rotuloFavorita(config.qualidadeFavorita);
  raiz.dataset.previa = config.previa;
  raiz.dataset.tamanho = modo === "popup" ? config.tamanho : "livre";
  $("#alternar-posicao").title = modo === "lateral" ? "Abrir como pop-up" : "Abrir na barra lateral";
}
temaDoSistema.addEventListener("change", aplicarAparencia);

// ---------- telas (vídeos, histórico, configurações, ajuda) ----------

const TELAS = ["tela-videos", "tela-historico", "tela-config", "tela-sem-video", "tela-ajuda"];
let telaAtual = "tela-videos";

function mostrarTela(id) {
  telaAtual = id;
  for (const tela of TELAS) document.getElementById(tela).hidden = tela !== id;
  for (const botao of document.querySelectorAll("[data-tela]")) {
    botao.setAttribute("aria-pressed", String(botao.dataset.tela === id));
  }
  if (id === "tela-historico") desenharHistorico();
  if (id === "tela-config") preencherFormulario();
}

for (const botao of document.querySelectorAll("[data-tela]")) {
  botao.addEventListener("click", () => mostrarTela(telaAtual === botao.dataset.tela ? "tela-videos" : botao.dataset.tela));
}

// ---------- leitura das playlists ----------

// Alguns servidores só entregam a playlist com o Referer do site. Regra temporária,
// válida só para pedidos da extensão ao servidor da playlist (ids 100+ para não colidir).
async function comReferer(item, indice, tarefa) {
  const id = 100 + indice;
  if (!item.origem) return tarefa();
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [id],
    addRules: [
      {
        id,
        priority: 2,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "referer", operation: "set", value: `${item.origem}/` },
            { header: "origin", operation: "set", value: item.origem },
          ],
        },
        condition: {
          initiatorDomains: [chrome.runtime.id],
          requestDomains: [new URL(item.url).hostname],
          resourceTypes: ["xmlhttprequest"],
        },
      },
    ],
  });
  try {
    return await tarefa();
  } finally {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [id] });
  }
}

// Qualidades, duração e o que a playlist contém. Lido uma vez por vídeo enquanto o painel está aberto.
function examinar(item, indice) {
  if (!exames.has(item.url)) {
    const listar = LISTAR[item.categoria];
    exames.set(
      item.url,
      comReferer(item, indice, () => listar(item.url)).catch((erro) => {
        console.warn("Não deu para ler a playlist:", erro); // segue com a maior qualidade
        return null;
      })
    );
  }
  return exames.get(item.url);
}

// Vimeo e outros players mandam vídeo e áudio em playlists SEPARADAS. Com a playlist master na lista,
// ela já junta os dois; sem ela, quem junta é a extensão:
//   - playlists citadas por uma master da lista somem (baixar pela master já traz tudo);
//   - cada playlist só de vídeo ganha um áudio (o de mesmo caminho, senão o detectado mais recente);
//   - as playlists só de áudio somem quando já foram juntadas a um vídeo.
function juntarAudioSeparado(cartoes) {
  const citadas = new Set(cartoes.flatMap((c) => c.exame?.referencias ?? []));
  const audios = cartoes.filter((c) => c.exame?.conteudo === "audio");
  const videos = cartoes.filter((c) => c.exame?.conteudo === "video");
  const caminho = (url) => new URL(url).pathname;

  for (const c of cartoes) if (citadas.has(c.item.url)) c.elemento.hidden = true;
  for (const v of videos) {
    const audio = audios.find((a) => caminho(a.item.url) === caminho(v.item.url)) ?? audios[0];
    if (audio) v.item.audioUrl = audio.item.url;
    v.marcar(audio ? "vídeo + áudio" : "só vídeo, sem som");
  }
  if (videos.length) for (const a of audios) a.elemento.hidden = true;
  for (const a of audios) a.marcar("só áudio");
}

// ---------- qualidade favorita (botão ★ do rodapé) ----------

const OPCOES_FAVORITA = ["", "2160", "1440", "1080", "720", "540", "480", "360", "240", "menor"];
const rotuloFavorita = (valor) => (valor === "" ? "Melhor" : valor === "menor" ? "Menor" : `${valor}p`);

// Qual opção do vídeo corresponde à favorita. As qualidades vêm da maior para a menor; a altura sai
// do rótulo ("720p"). Sem a altura exata, vale a maior abaixo dela; se não houver, a menor de todas.
function escolherFavorita(qualidades) {
  const favorita = config.qualidadeFavorita;
  if (!favorita) return "";
  const comAltura = qualidades
    .map((q) => ({ id: q.id, altura: Number(q.rotulo.match(/^(\d+)p$/)?.[1] ?? 0) }))
    .filter((q) => q.altura);
  if (!comAltura.length) return "";
  if (favorita === "menor") return comAltura.at(-1).id;
  return (comAltura.find((q) => q.altura <= Number(favorita)) ?? comAltura.at(-1)).id;
}

function montarMenuFavorita() {
  const menu = $("#menu-favorita");
  menu.replaceChildren(
    ...OPCOES_FAVORITA.map((valor) => {
      const opcao = Object.assign(document.createElement("button"), { type: "button", textContent: rotuloFavorita(valor) });
      opcao.setAttribute("role", "menuitemradio");
      opcao.setAttribute("aria-checked", String(config.qualidadeFavorita === valor));
      opcao.addEventListener("click", () => salvarConfiguracao("qualidadeFavorita", valor));
      return opcao;
    })
  );
  $("#config-favorita").replaceChildren(...OPCOES_FAVORITA.map((valor) => new Option(rotuloFavorita(valor), valor)));
}

$("#favorita").addEventListener("click", (evento) => {
  evento.stopPropagation();
  const menu = $("#menu-favorita");
  fecharMenus(menu);
  montarMenuFavorita();
  menu.hidden = !menu.hidden;
  $("#favorita").setAttribute("aria-expanded", String(!menu.hidden));
});

// ---------- cartão de vídeo ----------

function fecharMenus(exceto) {
  for (const menu of document.querySelectorAll(".menu")) {
    if (menu === exceto) continue;
    menu.hidden = true;
    menu.parentElement.querySelector("[aria-expanded]")?.setAttribute("aria-expanded", "false");
  }
}
document.addEventListener("click", () => fecharMenus());

async function baixar(cartao, { soAudio }) {
  const { item } = cartao;
  const botao = cartao.elemento.querySelector(".acao");
  const rotulo = cartao.elemento.querySelector(".rotulo-acao");
  const titulo = cartao.titulo();
  botao.disabled = true;
  rotulo.textContent = "Iniciando…";
  try {
    if (item.categoria === "direto") {
      const nome = limparNome(titulo || "") ? `${limparNome(titulo)}.${extensaoDe(item)}` : item.nome;
      const downloadId = await chrome.downloads.download({ url: item.url, filename: nome });
      chrome.runtime.sendMessage({
        alvo: "background",
        tipo: "registrar-historico",
        entrada: { id: crypto.randomUUID(), nome, downloadIds: [downloadId] },
      });
      rotulo.textContent = "Enviado ✓";
    } else {
      // HLS/DASH/Vimeo: centenas de pedaços. Quem baixa é o background + página invisível, numa fila.
      const resposta = await chrome.runtime.sendMessage({
        alvo: "background",
        tipo: "baixar-stream",
        item: { ...item, soAudio },
        qualidade: soAudio ? null : cartao.elemento.querySelector(".qualidade").value || null, // vazio = maior
        nomeBase: titulo,
      });
      if (resposta?.erro) throw new Error(resposta.erro);
      rotulo.textContent = soAudio ? "Áudio na fila ✓" : "Na fila ✓";
    }
  } catch (erro) {
    botao.disabled = false;
    rotulo.textContent = "Tentar de novo";
    botao.title = `Erro: ${erro.message ?? erro}`;
  }
}

function criarCartao(item, indice, info) {
  const elemento = $("#modelo-cartao").content.firstElementChild.cloneNode(true);
  const q = (seletor) => elemento.querySelector(seletor);
  const ehStream = item.categoria !== "direto";
  const cartao = { item, elemento, exame: null, duracao: info.duracao, marca: "" };
  cartao.titulo = () => nomesEditados.get(item.url) ?? info.titulo ?? "";

  // Capa + duração
  const imagem = q(".capa img");
  if (info.imagem) {
    imagem.addEventListener("load", () => (imagem.hidden = false));
    imagem.src = info.imagem;
  }
  if (config.previa === "video" && !ehStream) {
    // prévia curta: toca o próprio arquivo, sem som, enquanto o mouse estiver em cima
    const capa = q(".capa");
    let video = null;
    capa.addEventListener("mouseenter", () => {
      video = Object.assign(document.createElement("video"), { src: item.url, muted: true, autoplay: true, loop: true });
      capa.append(video);
    });
    capa.addEventListener("mouseleave", () => video?.remove());
  }
  q(".selo").textContent = SELOS[item.categoria] ?? extensaoDe(item).toUpperCase();

  // Nome (lápis = renomear)
  const nome = q(".nome");
  const campo = q(".editar-nome");
  const mostrarNome = () => {
    nome.textContent = cartao.titulo() || item.nome;
    nome.title = `${cartao.titulo()}\n${item.url}`;
  };
  mostrarNome();
  q(".renomear").addEventListener("click", () => {
    campo.value = cartao.titulo() || item.nome.replace(/\.[a-z0-9]{2,4}$/i, "");
    nome.hidden = true;
    campo.hidden = false;
    campo.focus();
    campo.select();
  });
  const concluirEdicao = (salvar) => {
    if (campo.hidden) return;
    if (salvar && campo.value.trim()) nomesEditados.set(item.url, campo.value.trim());
    campo.hidden = true;
    nome.hidden = false;
    mostrarNome();
  };
  campo.addEventListener("keydown", (evento) => {
    if (evento.key === "Enter") concluirEdicao(true);
    if (evento.key === "Escape") concluirEdicao(false);
  });
  campo.addEventListener("blur", () => concluirEdicao(true));

  // Detalhes e duração
  cartao.mostrarDetalhes = () => {
    q(".detalhes").textContent = [item.site, cartao.marca].filter(Boolean).join(" · ");
    const duracao = q(".duracao");
    duracao.textContent = formatarDuracao(cartao.duracao);
    duracao.hidden = !cartao.duracao;
  };
  cartao.marcar = (texto) => {
    cartao.marca = texto;
    cartao.mostrarDetalhes();
  };
  cartao.mostrarDetalhes();

  // Formato e qualidade
  const seletor = q(".qualidade");
  if (ehStream) {
    seletor.replaceChildren(new Option("MP4 · melhor qualidade", ""));
  } else {
    seletor.replaceChildren(new Option(`${extensaoDe(item).toUpperCase()} · ${formatarTamanho(item.tamanho)}`, ""));
    seletor.disabled = true;
  }
  seletor.addEventListener("change", () => qualidadesEscolhidas.set(item.url, seletor.value));
  cartao.aplicarExame = (exame) => {
    cartao.exame = exame;
    if (exame?.duracao) cartao.duracao = exame.duracao;
    const qualidades = exame?.qualidades ?? [];
    if (qualidades.length > 1) {
      const favorita = escolherFavorita(qualidades); // ★ marca a que bate com a qualidade favorita
      seletor.replaceChildren(
        new Option("MP4 · melhor qualidade", ""),
        ...qualidades.map(
          (x) => new Option(`${x.id === favorita ? "★ " : ""}MP4 · ${x.rotulo} · ~${formatarTamanho(x.bytes)}`, x.id)
        )
      );
      seletor.value = qualidadesEscolhidas.get(item.url) ?? favorita; // escolha feita à mão vence
    } else if (qualidades.length === 1) {
      seletor.replaceChildren(new Option(`MP4 · ${qualidades[0].rotulo}`, ""));
    }
    cartao.mostrarDetalhes();
  };

  // Baixar ▾
  const botao = q(".acao");
  const mais = q(".mais");
  const menu = q(".menu");
  botao.disabled = mais.disabled = ehStream; // streams: liberado depois do exame (para não baixar sem som)
  cartao.liberar = () => (botao.disabled = mais.disabled = false);
  botao.addEventListener("click", () => baixar(cartao, { soAudio: false }));
  mais.addEventListener("click", (evento) => {
    evento.stopPropagation();
    fecharMenus(menu);
    menu.hidden = !menu.hidden;
    mais.setAttribute("aria-expanded", String(!menu.hidden));
  });
  const opcaoAudio = q('[data-opcao="audio"]');
  opcaoAudio.hidden = !ehStream;
  opcaoAudio.addEventListener("click", () => baixar(cartao, { soAudio: true }));
  q('[data-opcao="copiar"]').addEventListener("click", async () => {
    await navigator.clipboard.writeText(item.url).catch(() => {});
    const rotulo = q(".rotulo-acao");
    const antes = rotulo.textContent;
    rotulo.textContent = "Copiado ✓";
    setTimeout(() => (rotulo.textContent = antes), 1500);
  });

  // × = tirar da lista
  q(".ocultar").addEventListener("click", () => {
    elemento.remove();
    chrome.runtime.sendMessage({ alvo: "background", tipo: "ocultar", tabId: abaAtual.id, id: item.id });
  });
  return cartao;
}

// ---------- lista de vídeos da aba ----------

// "Inteligente": streams (vídeos completos, com escolha de qualidade) primeiro; depois arquivos
// diretos, do maior para o menor. A lista guardada já vem do mais novo para o mais antigo.
function ordenar(videos) {
  if (config.ordem === "recentes") return videos;
  if (config.ordem === "antigos") return [...videos].reverse();
  const grupo = (item) => (item.categoria === "direto" ? 1 : 0);
  return [...videos].sort(
    (a, b) => grupo(a) - grupo(b) || (grupo(a) === 1 ? (b.tamanho ?? 0) - (a.tamanho ?? 0) : 0)
  );
}

async function abaAlvo() {
  const idNaUrl = Number(parametros.get("aba"));
  if (idNaUrl) return chrome.tabs.get(idNaUrl).catch(() => null);
  const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
  return aba ?? null;
}

let assinaturaAtual = "";
let geracao = 0;

async function desenharVideos(forcar = false) {
  const aba = await abaAlvo();
  if (!aba) return;
  abaAtual = aba;
  const chave = `aba_${aba.id}`;
  const videos = ordenar((await chrome.storage.session.get(chave))[chave] ?? []);

  // Só redesenha se algo mudou: assim não some o que a pessoa estava digitando/escolhendo.
  const assinatura = `${aba.id}|${config.ordem}|${config.previa}|${videos.map((v) => v.id).join(",")}`;
  if (!forcar && assinatura === assinaturaAtual) return;
  assinaturaAtual = assinatura;
  const minha = ++geracao; // se outra atualização começar no meio, esta desiste

  vazio.hidden = videos.length > 0;
  const quadros = videos.length ? await lerQuadrosDaAba(aba.id) : [];
  if (minha !== geracao) return;
  const cartoes = videos.map((item, i) => criarCartao(item, i, escolherInfo(item, quadros, aba.title)));
  lista.replaceChildren(...cartoes.map((c) => c.elemento));

  await Promise.all(
    cartoes.map(async (c, i) => {
      if (c.item.categoria !== "direto") c.aplicarExame(await examinar(c.item, i));
    })
  );
  if (minha !== geracao) return;
  juntarAudioSeparado(cartoes);
  for (const c of cartoes) c.liberar();
}

let agendado = null;
function agendarVideos(forcar = false) {
  clearTimeout(agendado);
  agendado = setTimeout(() => desenharVideos(forcar), 300);
}

// ---------- downloads em andamento ----------

// 45 → "menos de 1 min"; 150 → "~3 min"; 4000 → "~1 h 07 min"
function formatarRestante(segundos) {
  if (!segundos) return "";
  if (segundos < 60) return "falta menos de 1 min";
  const minutos = Math.round(segundos / 60);
  if (minutos < 60) return `faltam ~${minutos} min`;
  return `faltam ~${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, "0")} min`;
}

function textoDoDownload(download, posicao) {
  const pedacos = download.total
    ? [
        `${download.feito} de ${download.total} pedaços`,
        download.velocidade ? `${formatarTamanho(download.velocidade)}/s` : "",
        formatarRestante(download.restante),
      ]
        .filter(Boolean)
        .join(" · ")
    : "lendo a playlist…";
  const textos = {
    "na-fila": `Na fila · posição ${posicao}`,
    baixando: `Baixando · ${pedacos}`,
    convertendo: `Convertendo · ${Math.round((download.fracao ?? 0) * 100)}%`,
    salvando: "Salvando o arquivo…",
    concluido: "Concluído ✓ · o Luck trouxe 🐾",
    cancelado: "Cancelado",
    erro: `Erro: ${download.mensagem}`,
  };
  const extra = !["erro", "cancelado", "na-fila"].includes(download.estado) && download.mensagem ? ` · ${download.mensagem}` : "";
  return textos[download.estado] + extra;
}

// Ordem: o que está rodando, depois a fila (na ordem dela), depois os terminados.
function desenharDownloads(downloads = {}, fila = []) {
  const posicoes = new Map(fila.map((pedido, i) => [pedido.id, i + 1]));
  const ordem = (d) =>
    d.estado === "na-fila" ? 1 + (posicoes.get(d.id) ?? 0) / 1000 : EM_ANDAMENTO.includes(d.estado) ? 0 : 2;
  const visivel = (d) => config.mostrarConcluidos || !["concluido", "cancelado"].includes(d.estado);
  const itens = Object.values(downloads)
    .filter(visivel)
    .sort((a, b) => ordem(a) - ordem(b) || b.criadoEm - a.criadoEm);

  $("#secao-downloads").hidden = itens.length === 0;
  $("#lista-downloads").replaceChildren(
    ...itens.map((download) => {
      const linha = $("#modelo-download").content.firstElementChild.cloneNode(true);
      const barra = linha.querySelector("progress");
      const botaoCancelar = linha.querySelector(".cancelar");
      linha.querySelector(".nome").textContent = download.nome;
      linha.querySelector(".detalhes").textContent = textoDoDownload(download, posicoes.get(download.id));
      linha.classList.toggle("com-erro", download.estado === "erro");

      if (download.estado === "baixando" && !download.total) barra.removeAttribute("value"); // barra "andando"
      else if (download.estado === "baixando") barra.value = download.feito / download.total;
      else if (download.estado === "convertendo") barra.value = download.fracao ?? 0;
      else if (download.estado === "na-fila" || download.estado === "cancelado") barra.value = 0;
      else barra.value = 1;

      const pedir = (botao, tipo) => {
        botao.hidden = false;
        botao.addEventListener("click", () => {
          botao.disabled = true;
          chrome.runtime.sendMessage({ alvo: "background", tipo, id: download.id });
        });
      };
      if (EM_ANDAMENTO.includes(download.estado)) {
        pedir(botaoCancelar, "cancelar");
      } else if (download.retomavel) {
        // interrompido: os blocos já baixados continuam no disco
        pedir(linha.querySelector(".retomar"), "retomar");
        botaoCancelar.textContent = "Descartar";
        pedir(botaoCancelar, "cancelar");
      }
      return linha;
    })
  );
}

async function atualizarDownloads() {
  const { downloads, fila } = await chrome.storage.session.get(["downloads", "fila"]);
  desenharDownloads(downloads, fila);
}

// ---------- histórico ----------

async function desenharHistorico() {
  const { historico = [] } = await chrome.storage.local.get("historico");
  $("#historico-vazio").hidden = historico.length > 0;
  $("#historico-vazio-texto").textContent = config.lembrarHistorico
    ? "Nada por aqui ainda. O Luck guarda aqui tudo o que você baixar."
    : "O histórico está desligado nas configurações.";
  const itens = await Promise.all(
    historico.map(async (entrada) => {
      const linha = $("#modelo-historico").content.firstElementChild.cloneNode(true);
      const [arquivo] = entrada.downloadIds?.length ? await chrome.downloads.search({ id: entrada.downloadIds[0] }) : [];
      const existe = arquivo && arquivo.exists !== false && arquivo.state === "complete";
      linha.querySelector(".nome").textContent = arquivo?.filename?.split(/[\\/]/).pop() || entrada.nome;
      linha.querySelector(".detalhes").textContent = [
        new Date(entrada.quando).toLocaleString("pt-BR"),
        existe ? formatarTamanho(arquivo.fileSize) : "arquivo não encontrado",
      ].join(" · ");
      const mostrar = linha.querySelector(".mostrar");
      mostrar.disabled = !existe;
      mostrar.addEventListener("click", () => chrome.downloads.show(arquivo.id));
      linha.querySelector(".remover").addEventListener("click", async () => {
        const { historico: atual = [] } = await chrome.storage.local.get("historico");
        await chrome.storage.local.set({ historico: atual.filter((h) => h.id !== entrada.id) });
      });
      return linha;
    })
  );
  $("#lista-historico").replaceChildren(...itens);
}

$("#limpar-historico").addEventListener("click", () => chrome.storage.local.set({ historico: [] }));

// ---------- configurações ----------

const formulario = $("#form-config");

function preencherFormulario() {
  for (const campo of formulario.elements) {
    if (!campo.name) continue;
    if (campo.type === "checkbox") campo.checked = Boolean(config[campo.name]);
    else if (campo.type === "radio") campo.checked = config[campo.name] === campo.value;
    else campo.value = config[campo.name];
  }
}

// Pop-up ↔ barra lateral. Abrir a barra lateral precisa acontecer direto no clique (gesto do usuário),
// antes de qualquer espera; por isso a ordem abaixo.
function trocarPosicao(destino) {
  if (destino === "lateral" && modo !== "lateral" && abaAtual) {
    chrome.sidePanel
      .open({ windowId: abaAtual.windowId })
      .then(() => modo === "popup" && window.close())
      .catch((erro) => console.warn("Não deu para abrir a barra lateral:", erro));
  }
  salvarConfiguracao("posicao", destino).then(async () => {
    if (destino === "popup" && modo === "lateral") {
      await chrome.action.setPopup({ popup: "painel.html" });
      await chrome.action.openPopup().catch(() => {}); // se o Chrome não deixar, basta clicar no ícone
      window.close();
    }
  });
}

formulario.addEventListener("change", (evento) => {
  const campo = evento.target;
  if (!campo.name) return;
  if (campo.name === "posicao") return trocarPosicao(campo.value);
  const valor =
    campo.type === "checkbox" ? campo.checked : campo.type === "number" ? Math.max(1, Number(campo.value) || 30) : campo.value;
  salvarConfiguracao(campo.name, valor);
});

$("#recarregar").addEventListener("click", () => chrome.runtime.reload());
$("#redefinir").addEventListener("click", () => redefinirConfiguracoes());

// ---------- rodapé ----------

$("#abrir-pasta").addEventListener("click", () => chrome.downloads.showDefaultFolder());
$("#limpar-lista").addEventListener("click", async () => {
  if (!abaAtual) return;
  exames.clear();
  await chrome.runtime.sendMessage({ alvo: "background", tipo: "limpar-aba", tabId: abaAtual.id });
  mostrarTela("tela-videos");
});
$("#alternar-posicao").addEventListener("click", () => trocarPosicao(modo === "lateral" ? "popup" : "lateral"));
$("#abrir-leia-me").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("LEIA-ME.md") }));
$("#versao").textContent = `v${chrome.runtime.getManifest().version}`;

// ---------- atualizações ao vivo ----------

chrome.storage.session.onChanged.addListener((mudancas) => {
  if (mudancas.downloads || mudancas.fila) atualizarDownloads();
  if (abaAtual && mudancas[`aba_${abaAtual.id}`]) agendarVideos();
});

chrome.storage.local.onChanged.addListener(async (mudancas) => {
  if (mudancas.config) {
    config = await lerConfiguracoes();
    aplicarAparencia();
    if (telaAtual === "tela-config") preencherFormulario();
    agendarVideos(true);
    atualizarDownloads();
  }
  if ((mudancas.historico || mudancas.config) && telaAtual === "tela-historico") desenharHistorico();
});

// Na barra lateral, o painel acompanha a aba que estiver aberta.
chrome.tabs.onActivated.addListener(({ windowId }) => {
  if (modo === "lateral" && windowId === abaAtual?.windowId) agendarVideos();
});
chrome.tabs.onUpdated.addListener((tabId, mudanca) => {
  if (modo === "lateral" && tabId === abaAtual?.id && mudanca.status === "complete") agendarVideos(true);
});

// ---------- início ----------

montarMenuFavorita();
aplicarAparencia();
mostrarTela(parametros.get("tela") === "config" ? "tela-config" : "tela-videos");
await desenharVideos(true);
await atualizarDownloads();
