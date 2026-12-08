# Video-Download-Relper

Extensão para Chrome (Manifest V3) que detecta os vídeos tocados numa aba e baixa em MP4: arquivos
diretos, streams HLS (`.m3u8`), DASH (`.mpd`) e o formato JSON do Vimeo. A conversão para MP4 é feita
pelo FFmpeg compilado para WebAssembly, dentro do próprio navegador, sem enviar nada para servidor nenhum.

Nasceu como projeto de estudo. O código é comentado em português, para quem quer entender como
uma extensão de download de vídeo funciona por dentro.

## O que faz

- Detecta vídeos pela rede da aba: MP4/WebM diretos, HLS, DASH e `playlist.json` do Vimeo
- Mostra título, capa e duração de cada vídeo, lidos da página ou do iframe do player
- Deixa escolher a qualidade (360p, 720p, 1080p…) com o tamanho estimado
- Junta vídeo e áudio que vêm separados e converte para MP4. Também baixa só o áudio (M4A)
- Descriptografa HLS com AES-128. Vídeos com DRM são recusados
- Grava no disco aos poucos (OPFS), então vídeos acima de 1 GB não estouram a memória
- Fila de downloads com cancelar, velocidade e tempo restante
- Retoma sozinho de onde parou se o Chrome fechar no meio do download
- Painel em pop-up ou na barra lateral, tema claro/escuro, histórico e menu do botão direito

## Instalar

1. Baixe o projeto: botão **Code → Download ZIP**, e descompacte
2. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor**
3. Clique em **Carregar sem compactação** e escolha a pasta do projeto
4. Abra uma página com vídeo, dê play e clique no ícone da extensão

## Limites

- Não baixa conteúdo com DRM (Netflix, Disney+, Prime Video e similares)
- Transmissões ao vivo não são suportadas
- Acima de ~1,5 GB, o FFmpeg no navegador não dá conta da conversão: os arquivos de vídeo e áudio
  são salvos separados

## Como funciona

O [LEIA-ME.md](LEIA-ME.md) explica cada arquivo, o fluxo entre background, painel e página invisível,
a fila, a retomada e os detalhes de HLS, DASH e Vimeo.

## Uso responsável

Use para baixar conteúdo que você tem direito de guardar: seus próprios vídeos, material liberado pelo
autor ou aulas cuja plataforma permite uso offline. Respeite os direitos autorais e os termos de uso de
cada site. A extensão não contorna DRM.

## Licença

[GPL-3.0](LICENSE). A extensão inclui o FFmpeg (`@ffmpeg/core`, GPL-2.0-or-later) e o ffmpeg.wasm (MIT).
Versões e links para o código-fonte estão em [lib/LICENCAS.md](lib/LICENCAS.md).
