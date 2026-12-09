# Video-Download-Relper

**Extensão gratuita e open source para Chrome que baixa vídeos de sites em MP4**, incluindo streams HLS
(`.m3u8`), DASH (`.mpd`) e vídeos do Vimeo incorporados em páginas. Você dá play, clica no ícone,
escolhe a qualidade e pronto. Tudo acontece no seu navegador: nenhum vídeo passa por servidor de terceiros.

*Free and open-source Chrome extension to download videos as MP4: HLS (m3u8), DASH (mpd) and embedded
Vimeo videos, converted locally with FFmpeg WebAssembly. Code and docs in Portuguese.*

## Por que este projeto existe

Eu queria um baixador de vídeos para o Chrome que fosse **gratuito, de código aberto e que funcionasse
com streams HLS**. O mais próximo do que eu procurava era o
[Video DownloadHelper](https://www.downloadhelper.net/), que serviu de inspiração para a ideia e para
o jeito de usar. Procurei uma alternativa open source no mesmo estilo e não achei nada que juntasse
tudo: ou era abandonada, ou só pegava MP4 direto, ou dependia de um programa instalado no computador.

Então resolvi fazer a minha. Começou como projeto de estudo, para entender como uma extensão de
download de vídeo funciona por dentro, e virou uma ferramenta que eu uso no dia a dia. O código é
todo meu, escrito do zero e comentado em português, para quem também quiser aprender.

> Este projeto não tem vínculo com o Video DownloadHelper nem com seus autores.

## O que ela faz

- **Encontra os vídeos sozinha** enquanto a página toca: MP4 e WebM diretos, HLS, DASH e o
  `playlist.json` do Vimeo
- **Mostra título, capa e duração** de cada vídeo, em vez de nomes como `media.m3u8`
- **Deixa escolher a qualidade** (1080p, 720p, 360p…) com o tamanho estimado, e guarda sua
  **qualidade favorita** no botão ★
- **Junta vídeo e áudio** que o site entrega separados e converte para **MP4**, ou baixa **só o
  áudio em M4A**
- **Aguenta vídeos grandes**: grava no disco aos poucos, então arquivos acima de 1 GB não travam o
  navegador
- **Fila de downloads** com velocidade, tempo restante e cancelamento
- **Retoma o download** de onde parou se o Chrome fechar no meio
- **Painel em pop-up ou na barra lateral**, tema claro ou escuro, cor roxa, verde ou azul, histórico
  e opção no menu do botão direito

## Como instalar

A extensão ainda não está na Chrome Web Store. A instalação manual leva menos de 1 minuto:

1. Clique em **Code → Download ZIP** aqui no GitHub e descompacte
2. Abra `chrome://extensions` e ligue o **Modo do desenvolvedor** (canto superior direito)
3. Clique em **Carregar sem compactação** e escolha a pasta descompactada
4. Abra uma página com vídeo, dê play e clique no ícone roxo da extensão

Feita e testada no Chrome. Deve funcionar também em navegadores baseados nele, como Edge e Brave.

## Perguntas frequentes

### Como baixar um vídeo `.m3u8` (HLS) e salvar em MP4?

Abra a página, dê play no vídeo e clique no ícone da extensão. Ela detecta a playlist `.m3u8`, baixa
todos os pedaços, junta tudo e entrega um único arquivo MP4. Não precisa copiar link nem usar linha
de comando.

### Dá para baixar vídeos do Vimeo incorporados em outros sites?

Sim. Quando o player do Vimeo está dentro de uma página (um curso ou um blog, por exemplo), a
extensão identifica o vídeo, mostra o título e a capa e junta o áudio, que o Vimeo entrega separado
da imagem.

### Por que meu vídeo baixado ficou sem som?

Muitos sites mandam o vídeo e o áudio em arquivos diferentes. A extensão junta os dois
automaticamente. Se ainda assim vier mudo, abra uma
[issue](https://github.com/Mattt2049/Video-Download-Relper/issues) com o endereço da página. Ela
será usada só para reproduzir o problema.

### O download é lento. Dá para acelerar?

A extensão baixa 6 pedaços ao mesmo tempo e costuma usar toda a velocidade da sua internet. O painel
mostra a velocidade real (MB/s) e o tempo restante. Se o número estiver perto do seu plano de
internet, o limite é a conexão, não a extensão.

### Precisa instalar FFmpeg ou algum programa no computador?

Não. O FFmpeg vem dentro da extensão, compilado para WebAssembly, e roda no próprio navegador.

### Baixa Netflix, Prime Video, Disney+ ou outros vídeos com DRM?

Não. Conteúdo protegido por DRM é recusado, e a extensão não tenta contornar essa proteção.

### Baixa transmissões ao vivo?

Ainda não. Só vídeos completos, que já estão gravados.

### É seguro? A extensão coleta meus dados?

O código é aberto e você pode ler cada linha. A extensão não tem servidor, não manda estatísticas e
não envia nada para fora: ela só conversa com o site do vídeo que você está assistindo.

### Tem limite de tamanho?

Para baixar, não. Acima de ~1,5 GB o FFmpeg no navegador não consegue fazer a conversão final, e
então vídeo e áudio são salvos como arquivos separados.

## Como funciona por dentro

O [LEIA-ME.md](LEIA-ME.md) explica cada arquivo, a conversa entre o background, o painel e a página
invisível, a fila, a retomada e os detalhes de HLS, DASH e Vimeo. Se você quer aprender a criar uma
extensão de Chrome com Manifest V3, ele é um bom ponto de partida.

## Uso responsável

Baixe só o que você tem direito de guardar: seus próprios vídeos, material liberado pelo autor ou
aulas cuja plataforma permite assistir offline. Respeite os direitos autorais e os termos de uso de
cada site.

## Contribuir

Encontrou um site que não funciona ou tem uma ideia? Abra uma
[issue](https://github.com/Mattt2049/Video-Download-Relper/issues). Pull requests também são bem-vindos.

## Licença

[GPL-3.0](LICENSE). A extensão inclui o FFmpeg (`@ffmpeg/core`, GPL-2.0-or-later) e o ffmpeg.wasm
(MIT). As versões e os links para o código-fonte estão em [lib/LICENCAS.md](lib/LICENCAS.md).
