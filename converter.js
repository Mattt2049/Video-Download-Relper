// Conversor: usa FFmpeg (ffmpeg.wasm) para transformar .ts em .mp4 e juntar vídeo + áudio separados.
// Só reempacota ("-c copy"): não recodifica, então é rápido e não perde qualidade.

import { FFmpeg } from "./lib/ffmpeg/index.js";

const PASTA_ENTRADA = "/entrada";
const SAIDA = "/saida.mp4";
const SAIDA_AUDIO = "/saida.m4a";

let ffmpeg = null;

async function carregar() {
  if (ffmpeg?.loaded) return ffmpeg;
  ffmpeg = new FFmpeg();
  await ffmpeg.load({
    coreURL: new URL("./lib/ffmpeg-core/ffmpeg-core.js", import.meta.url).href,
    wasmURL: new URL("./lib/ffmpeg-core/ffmpeg-core.wasm", import.meta.url).href,
  });
  return ffmpeg;
}

/** Fecha o FFmpeg e devolve a memória dele (até 2 GB). Ele é recarregado no próximo uso. */
export function descarregarFfmpeg() {
  ffmpeg?.terminate();
  ffmpeg = null;
}

/** Precisa converter? Arquivos .ts/.aac soltos, vídeo e áudio em arquivos separados, ou "só áudio". */
export function precisaConverter(arquivos, soAudio = false) {
  return soAudio || arquivos.length > 1 || arquivos.some((arquivo) => arquivo.ext === "ts" || arquivo.ext === "aac");
}

/**
 * @param {{tipo: "video"|"audio", ext: string, blob: Blob}[]} arquivos
 * @param {(fracao: number) => void} aoProgredir
 * @returns {Promise<{dados: Uint8Array, ext: string}>}
 */
export async function converterParaMp4(arquivos, aoProgredir = () => {}, { soAudio = false } = {}) {
  const motor = await carregar();
  const registros = [];
  const guardarLog = ({ message }) => registros.push(message);
  const repassarProgresso = ({ progress }) => {
    if (progress >= 0 && progress <= 1) aoProgredir(progress);
  };
  motor.on("log", guardarLog);
  motor.on("progress", repassarProgresso);

  // WORKERFS lê os Blobs direto, sem copiar o vídeo inteiro para a memória do FFmpeg.
  const nomes = arquivos.map((arquivo, i) => `${arquivo.tipo}${i}.${arquivo.ext}`);
  await motor.createDir(PASTA_ENTRADA);
  await motor.mount(
    "WORKERFS",
    { blobs: arquivos.map((arquivo, i) => ({ name: nomes[i], data: arquivo.blob })) },
    PASTA_ENTRADA
  );

  try {
    const argumentos = nomes.flatMap((nome) => ["-i", `${PASTA_ENTRADA}/${nome}`]);
    const saida = soAudio ? SAIDA_AUDIO : SAIDA;
    if (soAudio) {
      argumentos.push("-map", `${arquivos.length - 1}:a`, "-vn"); // só a trilha de áudio, sem imagem
    } else if (arquivos.length > 1) {
      // vídeo do 1º arquivo + áudio do 2º ("?" = não falha se a trilha não existir)
      argumentos.push("-map", "0:v?", "-map", "1:a?");
    } else {
      // descarta trilhas de dados (metadados ID3 do .ts), que o MP4 não aceita
      argumentos.push("-map", "0:v?", "-map", "0:a?");
    }
    argumentos.push("-c", "copy", saida);

    const codigo = await motor.exec(argumentos);
    if (codigo !== 0) {
      throw new Error(`FFmpeg terminou com código ${codigo}: ${registros.slice(-3).join(" | ")}`);
    }

    const dados = await motor.readFile(saida);
    await motor.deleteFile(saida);
    aoProgredir(1);
    const apenasAudio = soAudio || (arquivos.length === 1 && arquivos[0].ext === "aac");
    return { dados, ext: apenasAudio ? "m4a" : "mp4" };
  } finally {
    motor.off("log", guardarLog);
    motor.off("progress", repassarProgresso);
    await motor.unmount(PASTA_ENTRADA).catch(() => {});
    await motor.deleteDir(PASTA_ENTRADA).catch(() => {});
  }
}
