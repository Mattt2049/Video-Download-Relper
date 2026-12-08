// Gravação em disco com o OPFS (Origin Private File System): uma pasta privada da extensão,
// dentro do perfil do Chrome. Assim o vídeo não precisa caber na memória.
//
// Retomada: o Chrome só confirma um arquivo do OPFS quando ele é fechado; se o navegador cair antes,
// o que foi escrito se perde. Por isso cada trilha é gravada em BLOCOS de ~64 MB: ao fechar um bloco,
// ele fica salvo para sempre, e o arquivo `<id>-estado.json` anota quantos pedaços já estão seguros.
// Numa nova tentativa, o download continua do primeiro pedaço que não estava num bloco fechado.
//
// Nomes no disco:  <id>-estado.json · <id>-t<trilha>-b<bloco> · <id>-final.mp4

const TAMANHO_BLOCO = 64 * 1024 * 1024;

const raiz = () => navigator.storage.getDirectory();

async function lerJson(nome) {
  try {
    const arquivo = await (await raiz()).getFileHandle(nome);
    return JSON.parse(await (await arquivo.getFile()).text());
  } catch {
    return null; // não existe (primeira tentativa) ou ficou corrompido
  }
}

async function gravarJson(nome, valor) {
  const arquivo = await (await raiz()).getFileHandle(nome, { create: true });
  const gravador = await arquivo.createWritable();
  await gravador.write(JSON.stringify(valor));
  await gravador.close(); // fechar = confirmar no disco, de uma vez só
}

/**
 * Abre (ou cria) o "trabalho" de um download. Devolve criarDestino() para o baixador.js.
 * @param {string} id
 */
export async function abrirTrabalho(id) {
  const pasta = await raiz();
  const nomeEstado = `${id}-estado.json`;
  // { trilhas: { [indice]: { total, primeiroPedaco, blocos, gravados } } }
  const estado = (await lerJson(nomeEstado)) ?? { trilhas: {} };
  const salvarEstado = () => gravarJson(nomeEstado, estado);

  return {
    /** Quantos pedaços já estavam salvos, somando as trilhas (para mostrar "retomando"). */
    jaSalvos: () => Object.values(estado.trilhas).reduce((soma, t) => soma + t.gravados, 0),

    async criarDestino(trilha, indice) {
      const nomeBloco = (n) => `${id}-t${indice}-b${String(n).padStart(5, "0")}`;
      let t = estado.trilhas[indice];
      // Se o manifesto mudou desde a última tentativa (outra qualidade, outro vídeo), começa do zero.
      if (!t || t.total !== trilha.segmentos.length || t.primeiroPedaco !== trilha.segmentos[0]?.url) {
        t = { total: trilha.segmentos.length, primeiroPedaco: trilha.segmentos[0]?.url, blocos: 0, gravados: 0 };
        estado.trilhas[indice] = t;
      }

      let gravador = null;
      let tamanhoDoBloco = 0;
      const fecharBloco = async (gravados) => {
        await gravador.close();
        gravador = null;
        t.blocos++;
        t.gravados = gravados;
        await salvarEstado();
      };

      return {
        jaGravados: t.gravados,
        async escrever(dados) {
          if (!gravador) {
            // keepExistingData: false → um bloco que ficou pela metade numa queda é sobrescrito
            gravador = await (await pasta.getFileHandle(nomeBloco(t.blocos), { create: true })).createWritable();
            tamanhoDoBloco = 0;
          }
          await gravador.write(dados);
          tamanhoDoBloco += dados.byteLength;
        },
        // Chamado depois de cada pedaço inteiro: só fecha bloco entre pedaços, nunca no meio de um.
        async pedacoConcluido(gravados) {
          if (tamanhoDoBloco >= TAMANHO_BLOCO) await fecharBloco(gravados);
        },
        async fechar(total) {
          if (gravador) await fecharBloco(total);
          // Um Blob feito de Files continua lendo do disco: nada é copiado para a memória.
          const partes = [];
          for (let n = 0; n < t.blocos; n++) partes.push(await (await pasta.getFileHandle(nomeBloco(n))).getFile());
          return { blob: new Blob(partes) };
        },
      };
    },
  };
}

/** Grava bytes já prontos (a saída do FFmpeg) e devolve o File do disco. */
export async function gravarNoDisco(nome, dados) {
  const arquivo = await (await raiz()).getFileHandle(nome, { create: true });
  const gravador = await arquivo.createWritable();
  await gravador.write(dados);
  await gravador.close();
  return arquivo.getFile();
}
