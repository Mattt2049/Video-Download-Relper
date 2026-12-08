import { baixarHls } from "./hls.js";
import { baixarDash } from "./dash.js";
import { baixarVimeo } from "./vimeo.js";
import { converterParaMp4, descarregarFfmpeg, precisaConverter } from "./converter.js";
import { abrirTrabalho, gravarNoDisco } from "./disco.js";

// O FFmpeg roda em WebAssembly com no máximo 2 GB de memória, e o MP4 final precisa caber lá dentro.
// Acima deste tamanho, a extensão nem tenta converter: salva os arquivos originais.
const LIMITE_CONVERSAO = 1.5 * 1024 ** 3;

function avisarBackground(mensagem) {
  chrome.runtime.sendMessage({ alvo: "background", ...mensagem }).catch(() => {});
}

// Velocidade e tempo restante, pela média dos últimos ~8 segundos (suaviza os picos).
function medidorDeVelocidade() {
  const amostras = [];
  return (feito, total, bytes) => {
    const agora = Date.now();
    amostras.push({ agora, feito, bytes });
    while (amostras.length > 2 && agora - amostras[0].agora > 8000) amostras.shift();
    const primeira = amostras[0];
    const segundos = (agora - primeira.agora) / 1000;
    if (segundos < 1.5) return {}; // pouco tempo para medir
    const velocidade = (bytes - primeira.bytes) / segundos; // bytes por segundo
    const ritmo = (feito - primeira.feito) / segundos; // pedaços por segundo
    return { velocidade, restante: ritmo > 0 ? (total - feito) / ritmo : 0 };
  };
}

// Manda no máximo 2 atualizações por segundo para não inundar o background.
function limitador() {
  let ultimoEnvio = 0;
  return (final) => {
    const agora = Date.now();
    if (!final && agora - ultimoEnvio < 500) return false;
    ultimoEnvio = agora;
    return true;
  };
}

async function converterOuManter(id, arquivos, avisos, soAudio) {
  if (!precisaConverter(arquivos, soAudio)) return arquivos;

  const tamanho = arquivos.reduce((soma, arquivo) => soma + arquivo.blob.size, 0);
  if (tamanho > LIMITE_CONVERSAO) {
    avisos.push("Vídeo grande demais para converter no navegador (mais de 1,5 GB). Salvei os arquivos originais.");
    return arquivos;
  }

  const podeEnviar = limitador();
  avisarBackground({ tipo: "convertendo", id, fracao: 0 });
  try {
    const { dados, ext } = await converterParaMp4(
      arquivos,
      (fracao) => {
        if (podeEnviar(fracao === 1)) avisarBackground({ tipo: "convertendo", id, fracao });
      },
      { soAudio }
    );
    const blob = await gravarNoDisco(`${id}-final.${ext}`, dados);
    return [{ tipo: "video", ext, blob }];
  } catch (erro) {
    console.error(erro);
    avisos.push(`Não deu para converter para MP4 (${erro.message}). Salvei os arquivos originais.`);
    return arquivos;
  } finally {
    descarregarFfmpeg(); // devolve a memória do FFmpeg antes de salvar
  }
}

async function iniciar({ id, url, audioUrl, soAudio, categoria, qualidade, nomeBase }) {
  try {
    // Se uma tentativa anterior deixou blocos no disco, o download continua de onde parou.
    const trabalho = await abrirTrabalho(id);
    const podeEnviar = limitador();
    const medir = medidorDeVelocidade();
    const baixar = { dash: baixarDash, vimeo: baixarVimeo }[categoria] ?? baixarHls;
    const resultado = await baixar(
      url,
      (feito, total, bytes) => {
        const { velocidade, restante } = medir(feito, total, bytes);
        if (podeEnviar(feito === total)) avisarBackground({ tipo: "progresso", id, feito, total, velocidade, restante });
      },
      {
        qualidade,
        audioUrl,
        soAudio,
        // cada trilha (vídeo, áudio) é gravada no disco em blocos, pedaço a pedaço
        criarDestino: (trilha, indice) => trabalho.criarDestino(trilha, indice),
      }
    );

    const arquivos = await converterOuManter(id, resultado.arquivos, resultado.avisos, soAudio);

    // "Título - 720p.mp4" (a qualidade só entra quando é conhecida)
    const base = resultado.rotulo ? `${nomeBase} - ${resultado.rotulo}` : nomeBase;
    const paraSalvar = arquivos.map((arquivo) => ({
      blobUrl: URL.createObjectURL(arquivo.blob),
      nome: `${base}${arquivo.tipo === "audio" ? " (áudio)" : ""}.${arquivo.ext}`,
    }));
    avisarBackground({ tipo: "concluido", id, arquivos: paraSalvar, avisos: resultado.avisos });
  } catch (erro) {
    avisarBackground({ tipo: "erro", id, mensagem: erro.message });
  }
}

chrome.runtime.onMessage.addListener((mensagem, _remetente, responder) => {
  if (mensagem?.alvo !== "offscreen") return;
  if (mensagem.tipo === "iniciar") iniciar(mensagem);
  responder({ ok: true }); // confirma que a página está pronta
});
