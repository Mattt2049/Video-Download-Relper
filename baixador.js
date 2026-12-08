// Parte comum do HLS e do DASH: baixa os pedaços de cada trilha, descriptografa quando precisa
// e devolve os bytes em ordem. Os leitores (hls.js, dash.js) só dizem QUAIS pedaços baixar.
//
// Formato de uma trilha:
//   { tipo: "video"|"audio", ext?: string, mime?: string, segmentos: Segmento[] }
// Formato de um segmento:
//   { url, faixa: {inicio, tamanho}|null, chave: {metodo, url, iv}|null, mapa: {url, faixa}|null, sequencia }
//   "mapa" é o cabeçalho de inicialização (fMP4), que vai uma vez antes dos pedaços.

const PARALELO = 6; // pedaços baixados ao mesmo tempo
const TENTATIVAS = 3;
const JANELA = 24; // máximo de pedaços baixados esperando a vez de serem gravados

const MIMES = {
  mp4: "video/mp4",
  m4a: "audio/mp4",
  aac: "audio/aac",
  ts: "video/mp2t",
  webm: "video/webm",
  weba: "audio/webm",
};

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function buscar(url, faixa, sinal) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      const headers = faixa ? { Range: `bytes=${faixa.inicio}-${faixa.inicio + faixa.tamanho - 1}` } : {};
      const resposta = await fetch(url, { headers, credentials: "include", signal: sinal });
      if (!resposta.ok) throw new Error(`O servidor respondeu ${resposta.status} para ${new URL(url).pathname}`);
      const dados = await resposta.arrayBuffer();
      // Pedimos uma faixa (resposta 206 esperada), mas alguns servidores ignoram e mandam o arquivo
      // inteiro (200). Nesse caso recortamos aqui, senão o vídeo sairia com o arquivo repetido.
      if (faixa && resposta.status === 200 && dados.byteLength > faixa.tamanho) {
        return dados.slice(faixa.inicio, faixa.inicio + faixa.tamanho);
      }
      return dados;
    } catch (erro) {
      if (tentativa >= TENTATIVAS || sinal?.aborted) throw erro;
      await esperar(500 * tentativa);
    }
  }
}

/** 1080 → "1080p"; sem altura, usa a taxa de bits: "800 kbps" */
export function rotuloDaQualidade(altura, banda) {
  if (Number(altura) > 0) return `${altura}p`;
  return banda ? `${Math.round(banda / 1000)} kbps` : "qualidade única";
}

export async function buscarTexto(url, sinal) {
  return new TextDecoder().decode(await buscar(url, null, sinal));
}

// Sem IV na playlist, o padrão HLS usa o número de sequência do pedaço.
function ivDoSegmento(segmento) {
  if (segmento.chave.iv) {
    const hex = segmento.chave.iv.replace(/^0x/i, "").padStart(32, "0");
    return Uint8Array.from(hex.match(/../g), (byte) => parseInt(byte, 16));
  }
  const iv = new Uint8Array(16);
  new DataView(iv.buffer).setUint32(12, segmento.sequencia);
  return iv;
}

// Roda as tarefas com no máximo `limite` ao mesmo tempo, mantendo a ordem dos resultados.
async function emParalelo(tarefas, limite, controle) {
  const resultados = new Array(tarefas.length);
  let proxima = 0;
  async function trabalhador() {
    while (proxima < tarefas.length) {
      const indice = proxima++;
      resultados[indice] = await tarefas[indice]();
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(limite, tarefas.length) }, trabalhador));
  } catch (erro) {
    controle.abort(); // um pedaço falhou de vez: para os outros
    throw erro;
  }
  return resultados;
}

// Usado quando o leitor não informa a extensão (caso do HLS).
function extensaoDaTrilha(tipo, segmentos) {
  if (segmentos[0]?.mapa) return tipo === "audio" ? "m4a" : "mp4"; // fMP4: os pedaços já são MP4
  if (/\.aac$/i.test(new URL(segmentos[0]?.url ?? "http://x/").pathname)) return "aac";
  return "ts"; // MPEG-TS: o converter.js transforma em MP4
}

// Destino padrão: guarda os pedaços na memória. Serve para os testes no Node; a extensão usa o
// destino em disco (disco.js), que grava cada pedaço assim que chega.
function destinoNaMemoria() {
  const partes = [];
  return {
    escrever: async (dados) => {
      partes.push(dados);
    },
    fechar: async () => ({ partes }),
  };
}

/**
 * Baixa as trilhas uma de cada vez. Dentro de cada trilha, baixa 6 pedaços em paralelo, mas grava
 * sempre na ordem certa: um pedaço que chega adiantado espera na memória até chegar a vez dele.
 * A "janela" limita quantos podem esperar, para a memória não crescer se um pedaço demorar.
 *
 * @param {object[]} trilhas
 * @param {AbortController} controle
 * @param {(feito: number, total: number, bytes: number) => void} aoProgredir  bytes = baixados nesta sessão
 * @param {{criarDestino?: (trilha, indice) => Promise<Destino>}} opcoes
 *
 * Destino: { jaGravados?, escrever(dados), pedacoConcluido?(gravados), fechar(total) }
 * `jaGravados` > 0 quer dizer que uma tentativa anterior já deixou esses pedaços no disco:
 * o download continua do pedaço seguinte (é assim que a retomada funciona).
 * @returns {Promise<{tipo, ext, mime, partes?: ArrayBuffer[], blob?: Blob}[]>}
 */
export async function baixarTrilhas(trilhas, controle, aoProgredir = () => {}, opcoes = {}) {
  const criarDestino = opcoes.criarDestino ?? destinoNaMemoria;
  const chaves = new Map(); // url da chave -> Promise<CryptoKey>
  const mapas = new Map(); // cabeçalho fMP4, baixado uma vez só
  const obterChave = (urlChave) => {
    if (!chaves.has(urlChave)) {
      chaves.set(
        urlChave,
        buscar(urlChave, null, controle.signal).then((bruto) =>
          crypto.subtle.importKey("raw", bruto, "AES-CBC", false, ["decrypt"])
        )
      );
    }
    return chaves.get(urlChave);
  };
  const idDoMapa = (mapa) => `${mapa.url}|${mapa.faixa?.inicio}|${mapa.faixa?.tamanho}`;
  const obterMapa = (mapa) => {
    if (!mapas.has(idDoMapa(mapa))) mapas.set(idDoMapa(mapa), buscar(mapa.url, mapa.faixa, controle.signal));
    return mapas.get(idDoMapa(mapa));
  };

  const total = trilhas.reduce((soma, t) => soma + t.segmentos.length, 0);
  let feito = 0;
  let bytes = 0;
  aoProgredir(0, total, 0);

  const arquivos = [];
  for (const [indiceTrilha, trilha] of trilhas.entries()) {
    const ext = trilha.ext ?? extensaoDaTrilha(trilha.tipo, trilha.segmentos);
    const destino = await criarDestino({ ...trilha, ext }, indiceTrilha);
    const inicio = Math.min(destino.jaGravados ?? 0, trilha.segmentos.length);
    const prontos = new Map(); // índice -> bytes, esperando a vez de gravar
    let proximoAGravar = inicio;
    // retomando: o cabeçalho fMP4 já foi gravado antes do pedaço anterior
    let ultimoMapa = inicio > 0 && trilha.segmentos[inicio - 1].mapa ? idDoMapa(trilha.segmentos[inicio - 1].mapa) : null;
    feito += inicio;
    aoProgredir(feito, total, bytes);
    let gravacao = Promise.resolve(); // fila de gravações (uma de cada vez)
    let avisoDeAvanco = null;
    let avisarAvanco = () => {};
    const esperarAvanco = () =>
      (avisoDeAvanco ??= new Promise((resolve) => {
        avisarAvanco = () => {
          avisoDeAvanco = null;
          resolve();
        };
      }));

    const gravarEmOrdem = async () => {
      while (prontos.has(proximoAGravar)) {
        const segmento = trilha.segmentos[proximoAGravar];
        // O cabeçalho fMP4 vai antes do primeiro pedaço (e de novo se a playlist trocar de cabeçalho).
        if (segmento.mapa && idDoMapa(segmento.mapa) !== ultimoMapa) {
          ultimoMapa = idDoMapa(segmento.mapa);
          await destino.escrever(await obterMapa(segmento.mapa));
        }
        await destino.escrever(prontos.get(proximoAGravar));
        prontos.delete(proximoAGravar);
        proximoAGravar++;
        await destino.pedacoConcluido?.(proximoAGravar); // ponto seguro para uma futura retomada
        avisarAvanco();
      }
    };

    const tarefas = trilha.segmentos.slice(inicio).map((segmento, i) => async () => {
      const indice = inicio + i;
      while (indice >= proximoAGravar + JANELA) await esperarAvanco();
      let dados = await buscar(segmento.url, segmento.faixa, controle.signal);
      if (segmento.chave) {
        const chave = await obterChave(segmento.chave.url);
        dados = await crypto.subtle.decrypt({ name: "AES-CBC", iv: ivDoSegmento(segmento) }, chave, dados);
      }
      bytes += dados.byteLength;
      prontos.set(indice, dados);
      gravacao = gravacao.then(gravarEmOrdem);
      await gravacao; // se gravar no disco falhar, o erro para o download
      aoProgredir(++feito, total, bytes);
    });
    await emParalelo(tarefas, PARALELO, controle);
    await gravacao;

    const resultado = await destino.fechar(trilha.segmentos.length);
    arquivos.push({ tipo: trilha.tipo, ext, mime: trilha.mime || MIMES[ext], ...resultado });
  }
  return arquivos;
}
