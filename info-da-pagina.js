// Título, capa (thumbnail) e duração do vídeo, lidos da própria página.
// O endereço do vídeo (ex.: media.m3u8 em vimeocdn.com) não diz nada disso; a página que toca o vídeo, sim.

/**
 * Roda DENTRO da página e de cada iframe dela (chrome.scripting.executeScript).
 * Precisa ser autossuficiente: o Chrome copia só o texto desta função, sem nada do arquivo em volta.
 */
function lerInfoDaPagina() {
  const meta = (...nomes) => {
    for (const nome of nomes) {
      const valor = document
        .querySelector(`meta[property="${nome}"], meta[name="${nome}"], meta[itemprop="${nome}"]`)
        ?.content?.trim();
      if (valor) return valor;
    }
    return "";
  };
  const absoluta = (url) => {
    try {
      return url ? new URL(url, location.href).href : "";
    } catch {
      return "";
    }
  };

  // O maior <video> do quadro é, quase sempre, o vídeo principal.
  const area = (v) => v.clientWidth * v.clientHeight;
  const video = [...document.querySelectorAll("video")].sort((a, b) => area(b) - area(a))[0];

  // Miniatura que o player do Vimeo guarda na própria página (config do player ou fundo da capa):
  // https://i.vimeocdn.com/video/123-abc-d_640 — às vezes com as barras escapadas (https:\/\/...).
  const miniaturaVimeo = () => {
    if (!video) return "";
    const endereco = /https?:(?:\\?\/){2}i\.vimeocdn\.com(?:\\?\/)video(?:\\?\/)[^"'\s)\\]+/;
    const achado = document.documentElement.innerHTML.match(endereco);
    return achado ? achado[0].replaceAll("\\/", "/").replaceAll("&amp;", "&") : "";
  };

  // Capa: imagem de compartilhamento do site (og:image) → poster do <video> → miniatura do Vimeo →
  // quadro atual do vídeo.
  let imagem = absoluta(
    meta("og:image", "og:image:url", "twitter:image", "thumbnailUrl") ||
      document.querySelector('link[rel="image_src"]')?.href ||
      video?.poster ||
      miniaturaVimeo()
  );
  if (!imagem && video?.readyState >= 2 && video.videoWidth) {
    try {
      const tela = document.createElement("canvas");
      tela.width = 160;
      tela.height = Math.round((160 * video.videoHeight) / video.videoWidth);
      tela.getContext("2d").drawImage(video, 0, 0, tela.width, tela.height);
      imagem = tela.toDataURL("image/jpeg", 0.7);
    } catch {
      // vídeo de outro site sem permissão (CORS): o Chrome não deixa ler o quadro
    }
  }

  return {
    titulo: meta("og:title", "twitter:title") || document.title.trim(),
    imagem,
    duracao: Number.isFinite(video?.duration) ? video.duration : 0, // ao vivo = Infinity → 0
    temVideo: Boolean(video),
    area: video ? area(video) : 0,
  };
}

/** Lê todos os quadros da aba. Quadros que não deixam (ex.: páginas do Chrome) ficam de fora. */
export async function lerQuadrosDaAba(tabId) {
  try {
    const resultados = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: lerInfoDaPagina });
    return resultados.filter((r) => r.result).map((r) => ({ frameId: r.frameId, ...r.result }));
  } catch {
    return [];
  }
}

// Players embutidos costumam pôr o nome do site no título: "Aula 1 from Escola on Vimeo", "Aula 1 | Site".
function limparTitulo(titulo = "") {
  return titulo
    .replace(/\s+from\s+.+\s+on\s+Vimeo$/i, "")
    .replace(/\s+on\s+Vimeo$/i, "")
    .trim();
}

/**
 * Escolhe de qual quadro vêm as informações de um vídeo detectado:
 * 1º o quadro que pediu o vídeo (se tem <video>), 2º o quadro com o maior <video>, 3º a página principal.
 * Ex.: curso com player do Vimeo num iframe → título e capa vêm do iframe do player, não da página do curso.
 */
export function escolherInfo(item, quadros, tituloDaAba = "") {
  const doItem = quadros.find((q) => q.frameId === item.frameId);
  const maiorVideo = quadros.filter((q) => q.temVideo).sort((a, b) => b.area - a.area)[0];
  const principal = quadros.find((q) => q.frameId === 0) ?? {};
  const fonte = (doItem?.temVideo ? doItem : maiorVideo) ?? doItem ?? principal;
  return {
    titulo: limparTitulo(fonte.titulo) || limparTitulo(principal.titulo) || tituloDaAba,
    imagem: fonte.imagem || principal.imagem || "",
    duracao: fonte.duracao || 0,
  };
}

/** 75 → "1:15"; 3725 → "1:02:05" */
export function formatarDuracao(segundos) {
  if (!segundos) return "";
  const total = Math.round(segundos);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const dois = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${dois(m)}:${dois(s)}` : `${m}:${dois(s)}`;
}
