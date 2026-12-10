# Video-Download-Relper (v0.9)

Vídeos diretos (MP4), streams HLS (`.m3u8`) e DASH (`.mpd`), com conversão para MP4 pelo FFmpeg dentro
do navegador. Etapa 7: escolha de qualidade, arquivos grandes gravados no disco e fila de downloads.
Depois: retomada de downloads interrompidos, ícone próprio, nome com a qualidade e badge da fila.
v0.7: cada vídeo aparece com título, capa (thumbnail) e duração.
v0.8: painel novo (tema escuro/claro, cartões, rodapé com ícones), barra lateral ou pop-up, configurações,
histórico, renomear, baixar só o áudio, menu do botão direito e Vimeo em modo `playlist.json`.
v0.9: o Luck vira o mascote e o ícone da extensão (`imagens/`), com cabeçalho no pop-up, lista vazia e
histórico ilustrados e a homenagem em Ajuda → Sobre. O nome passa a ser Video-Download-Relper.

## Painel (v0.8)

| Onde | O que faz |
|---|---|
| Cartão do vídeo | Capa com duração, selo (HLS/DASH/VIMEO/MP4), título, **×** tira da lista |
| ✏️ Lápis | Muda o nome do arquivo antes de baixar (Enter salva, Esc cancela) |
| Seletor | Formato e qualidade, com tamanho estimado |
| **Baixar ▾** | Baixar; na setinha: baixar só o áudio (M4A) ou copiar o endereço |
| Rodapé | Configurações · ★ Qualidade favorita · Sem vídeo? · Histórico · Pasta de downloads · Limpar lista · Ajuda · Pop-up ↔ barra lateral |

**Qualidade favorita (★):** o botão ao lado das configurações define a qualidade que já vem escolhida
em cada vídeo (Melhor, 2160p … 240p, Menor). Se o vídeo não tiver essa altura, vale a maior abaixo dela
(favorita 480p num vídeo com 720p e 360p → 360p). A opção correspondente aparece com ★ no seletor; uma
escolha feita à mão no cartão vence a favorita.

**Cor de destaque:** roxo (padrão), verde ou azul, em Configurações → Aparência. Vale para botões, selos e
badge do ícone. O roxo `#8250df` dá contraste 5:1 com o texto branco.

**Barra lateral:** o último botão do rodapé (ou Configurações → Posição do painel) troca entre pop-up e
barra lateral (`chrome.sidePanel`). Na barra lateral o painel fica aberto ao lado do site e acompanha a aba
que estiver ativa. Por trás: sem pop-up definido (`action.setPopup("")`), o clique no ícone abre a barra
lateral (`sidePanel.setPanelBehavior`).

**Configurações** (guardadas em `chrome.storage.local`, ver `configuracoes.js`): mostrar concluídos no
painel, lembrar histórico e por quantos dias, prévia (desligada/vídeo ao passar o mouse/imagem), tema
(sistema/escuro/claro), tamanho da janela do pop-up, tamanho do texto, posição do painel, menu do botão
direito e ordem dos vídeos (inteligente/mais recentes/mais antigos).

**Vimeo em modo JSON:** às vezes o Vimeo não usa `.m3u8`: o player lê um `playlist.json` com a lista de
pedaços e baixa trechos de `.mp4` pedidos com `?range=` no endereço. Esses trechos sozinhos não tocam;
a extensão agora os ignora e mostra um único cartão "VIMEO", que baixa vídeo + áudio inteiros (`vimeo.js`).
Quando a mesma aula aparece nos dois formatos (`playlist.m3u8` e `playlist.json`), fica um cartão só,
identificado pelo código da aula (o UUID no endereço). O HLS tem preferência. A capa vem da miniatura
que o player do Vimeo guarda na própria página (`i.vimeocdn.com/video/...`).

**Velocidade:** durante o download aparecem a velocidade e o tempo restante (média dos últimos ~8 s).
Medido no link real do Vimeo: ~10 MB/s, o mesmo que a internet entrega fora da extensão. Ou seja, o limite
é a conexão. Para acelerar, escolha uma qualidade menor: 720p tem cerca de metade do tamanho de 1080p.

## Instalar no Chrome (2 minutos)

1. Abra `chrome://extensions`
2. Ligue **Modo do desenvolvedor** (canto superior direito)
3. Clique em **Carregar sem compactação** e escolha esta pasta (`minha-extensao-video`)
4. Fixe o ícone da extensão na barra (ícone de quebra-cabeça → alfinete)

Mudou o código ou atualizou a versão? Em `chrome://extensions`, clique no botão de recarregar (↻) da extensão.

## Testar

**Vídeo direto (MP4):**
1. Abra `https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4` e dê play
2. Ícone → **Baixar**

**Stream HLS:**
1. Abra `https://hlsjs.video-dev.org/demo/` (player de teste com HLS) e dê play
2. Ícone → no item `.m3u8`, **Baixar**
3. Abra o ícone de novo para acompanhar: Baixando → Convertendo para MP4 → Concluído ✓

**Stream DASH:**
1. Abra `https://reference.dashif.org/dash.js/latest/samples/dash-if-reference-player/index.html` e clique em **Load**
2. Ícone → no item `.mpd`, **Baixar**

## Usar

1. Abra uma página com vídeo e dê play
2. Clique no ícone da extensão
3. Em streams HLS/DASH, escolha a qualidade na lista (cada uma mostra o tamanho estimado).
   Sem escolher, baixa a maior.
4. Clique em **Baixar**. Pode clicar em vários: eles entram numa fila e rodam um de cada vez.
5. Em "Downloads", cada item mostra o estado (ex.: "Na fila · posição 2") e tem o botão **Cancelar**
6. O arquivo sai com o título do vídeo e a qualidade no nome: `Aula 7 - Introdução - 720p.mp4`

**Título, capa e duração:** o endereço do vídeo (ex.: `media.m3u8` em `vimeocdn.com`) não traz nada
disso, então o painel lê a própria página (`info-da-pagina.js`, injetado com `chrome.scripting` na aba
e em cada iframe). Ele prefere o quadro que tocou o vídeo; num curso com player do Vimeo embutido, isso é o
iframe do player, que tem o nome da aula. A capa vem de `og:image`, do poster do `<video>` ou de um
quadro capturado do vídeo tocando. A duração vem da playlist HLS/DASH, ou do `<video>` para arquivos
diretos. Se a capa não aparecer (site sem imagem e vídeo ainda parado), dê play e abra o menu de novo.

**Áudio separado (Vimeo e outros):** alguns players mandam o vídeo e o áudio em playlists separadas,
às vezes com o mesmo endereço e só o final diferente (`media.m3u8?st=video` × `?st=audio`). O painel lê o
começo de cada playlist (caixa `hdlr` do MP4: `vide` ou `soun`), junta o áudio ao vídeo e mostra
"vídeo + áudio". O botão Baixar só libera depois dessa checagem. Se aparecer "só vídeo, sem som", o
áudio ainda não foi detectado: deixe o vídeo tocar alguns segundos e abra o menu de novo.
7. Enquanto houver downloads, o ícone mostra **↓N** em azul (N = baixando + na fila). Sem downloads,
   mostra em verde quantos vídeos a aba atual tem

**Se o Chrome fechar (ou travar) no meio de um download:** ao abrir de novo, ele continua sozinho de
onde parou. Se um download der erro (ex.: internet caiu), ele fica com os botões **Retomar** (continua
de onde parou) e **Descartar** (apaga o que já foi baixado).

Depurar o painel numa aba normal: `chrome-extension://<id da extensão>/painel.html?aba=<id da aba>`

## Arquivos

| Arquivo | Papel |
|---|---|
| `manifest.json` | Configuração, permissões e CSP (`wasm-unsafe-eval` libera o WebAssembly) |
| `background.js` | Detecta vídeos; coordena o download de streams (HLS e DASH); salva o arquivo |
| `hls.js` | Leitor HLS: entende a playlist `.m3u8` e diz quais pedaços baixar |
| `dash.js` | Leitor DASH: entende o manifesto `.mpd` (XML) e diz quais pedaços baixar |
| `baixador.js` | Parte comum: baixa os pedaços (6 por vez), descriptografa e junta |
| `disco.js` | Grava no disco (OPFS, pasta privada da extensão) em blocos de 64 MB, com ponto de retomada |
| `icones/` | Ícone da extensão (16, 32, 48 e 128 px) |
| `info-da-pagina.js` | Lê título, capa e duração da página/iframe que toca o vídeo |
| `converter.js` | Chama o FFmpeg para gerar o MP4 final |
| `offscreen.html` / `offscreen.js` | Página invisível onde o motor e o FFmpeg rodam |
| `painel.html` / `painel.js` / `painel.css` | Painel (pop-up e barra lateral): vídeos, downloads, histórico, configurações |
| `configuracoes.js` | Opções padrão e como ler/salvar |
| `vimeo.js` | Lê o `playlist.json` do Vimeo e baixa vídeo + áudio |
| `lib/ffmpeg/`, `lib/ffmpeg-core/` | ffmpeg.wasm (FFmpeg compilado para WebAssembly, 31 MB) |
| `lib/LICENCAS.md` | Licenças das bibliotecas |

## Como o download de streams (HLS e DASH) funciona

```
painel ──"baixar-stream"──► background  ──cria──►  offscreen.html
                            │                         │
                            │ regra de cabeçalhos     │ hls.js ou dash.js:
                            │ (Referer/Origin)        │ 1. escolhe a maior qualidade
                            │                         │ baixador.js:
                            │                         │ 2. baixa 6 pedaços por vez (3 tentativas)
                            │◄──"progresso"───────────│ 3. descriptografa AES-128 e junta
                            │                         │ converter.js (FFmpeg, "-c copy"):
                            │◄──"convertendo"─────────│ 4. .ts → .mp4 / junta vídeo + áudio
                            │◄──"concluido"(blob)─────┘
                            ▼
                  chrome.downloads salva → fecha a página invisível
```

A conversão só reempacota ("-c copy"): não recodifica, então leva segundos e não perde qualidade.
Se a conversão falhar, a extensão salva os arquivos originais e avisa.

**Memória:** cada pedaço vai para o disco (OPFS) assim que chega, na ordem certa. Na memória ficam no
máximo ~24 pedaços esperando a vez. O FFmpeg lê os arquivos direto do disco, mas o MP4 que ele gera
precisa caber na memória dele (teto de 2 GB do WebAssembly). Por isso:

| Tamanho do vídeo | Resultado |
|---|---|
| Até 1,5 GB | Um MP4 só (convertido) |
| Acima de 1,5 GB, precisando converter | Salva vídeo e áudio separados, com aviso |
| Qualquer tamanho, sem precisar converter | Um arquivo só, limitado pelo espaço em disco |

**Retomada:** o Chrome só confirma um arquivo do OPFS quando ele é fechado; se o navegador cair antes,
o que foi escrito se perde. Por isso cada trilha é gravada em blocos de ~64 MB: cada bloco fechado fica
salvo, e `<id>-estado.json` anota quantos pedaços já estão seguros. Os pedidos ficam em
`chrome.storage.local` (que sobrevive ao Chrome fechar); quando o service worker acorda numa sessão nova,
`restaurar()` refaz a fila e o download continua do primeiro pedaço que não estava num bloco fechado.
Se o manifesto mudou (link expirado, outra qualidade), ele recomeça do zero.

**Fila:** o background guarda a fila em `chrome.storage.session`. Tudo que muda o download ativo
(começar o próximo, terminar, cancelar) passa por uma "corrente" (`naOrdem`) que roda uma coisa de cada vez.
Cancelar um download ativo fecha a página invisível, o que interrompe o download e o FFmpeg na hora.

## O que funciona e o que não funciona

| Situação | Resultado |
|---|---|
| MP4/WebM/MP3 direto | Baixa |
| HLS com pedaços `.ts` ou fMP4 | Baixa em **MP4** |
| HLS criptografado com AES-128 | Baixa em MP4 |
| HLS com vídeo e áudio separados | Junta num **MP4 só** |
| Servidor que exige Referer do site | Baixa (a extensão envia o Referer da página) |
| DASH com molde (`$Number$`/`$Time$`), lista de pedaços ou arquivo único | Baixa em MP4 |
| Servidor que ignora pedidos de faixa de bytes | Baixa (a extensão recorta sozinha) |
| DASH com vários períodos (anúncios no meio) | Recusa, com mensagem |
| Transmissão ao vivo | Recusa, com mensagem |
| DRM (SAMPLE-AES, ContentProtection/Widevine: Netflix, Prime…) | Recusa, com mensagem |
| Vários downloads | Entram na fila e rodam um de cada vez |
| Chrome fechou/travou no meio | Continua de onde parou ao abrir de novo |
| Download deu erro | Botões Retomar e Descartar |
| Escolher qualidade | Lista com tamanho estimado (HLS master e DASH) |

## Licença

O `lib/ffmpeg-core` é **GPL-2.0-or-later**. Para uso pessoal, nada muda. Se for publicar a extensão,
ela precisa ser distribuída sob licença compatível com a GPL, com o código-fonte disponível.

## Ver erros

- **Background:** em `chrome://extensions`, clique em **service worker** no cartão da extensão
- **Download e conversão:** no mesmo cartão, clique em **offscreen.html** (só aparece durante um download)
- **Painel:** botão direito no painel aberto (pop-up ou barra lateral) → Inspecionar
