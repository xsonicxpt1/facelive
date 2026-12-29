# Guia de teste — FB Live Streamer no Windows

Versão 1.2.62 (app desktop). Teste em cerca de 15 minutos.

O programa abre num painel local. Não precisa de Python nem de instalar bibliotecas.

## Antes de começar

- Windows 10 ou 11, x64.
- A release **portable** inclui o instalador NSIS e o zip portátil. Use um deles.
- O FFmpeg vai dentro do zip portátil. Numa compilação local, instale o FFmpeg e deixe-o no `PATH`.
- Uma webcam e um microfone, se quiser testar a cena completa.
- Uma **Stream Key** do Facebook Live Producer. O Access Token é opcional: só é preciso para criar a live e receber alertas pela API.

## 1. Abrir a app

### Descarregar

1. Abra https://github.com/xsonicxpt1/facelive/releases/tag/portable
2. Descarregue **FB-Live-Streamer-Setup.exe** (instalador NSIS) ou **FB-Live-Streamer-Windows.zip** (portátil).

A release é pública. Não precisa de sessão no GitHub para descarregar.

O Windows pode mostrar o aviso do SmartScreen. Clique em **Mais informações > Executar mesmo assim**. Os ficheiros não têm assinatura digital.

### Com o instalador

1. Descarregue **FB-Live-Streamer-Setup.exe** em https://github.com/xsonicxpt1/facelive/releases/download/portable/FB-Live-Streamer-Setup.exe.
2. Execute o instalador e escolha a pasta, se quiser.
3. Abra o atalho **FB Live Streamer** no ambiente de trabalho ou no menu Iniciar.

### Com o zip portátil

1. Descarregue **FB-Live-Streamer-Windows.zip** na mesma release.
2. Extraia o zip.
3. Execute `FB Live Streamer.exe`.

**Esperado:** a janela abre com o título **FB LIVE STREAMER**, a versão **v1.2.62** e o botão **Ver release** no cabeçalho, o estado **● PARADO** e os separadores **Transmissão**, **Pré-visualização**, **Alertas & API** e **Consola/Logs**.

## 2. Dar permissões

1. No separador **Transmissão**, clique em **Escolher Ecrã / Jogo**.
2. Na janela **Escolher fonte de captura**, abra **Programas / Jogos** e escolha a janela do jogo. Para o ecrã todo, abra **Ecrãs**.
3. Marque **Incluir áudio do sistema (jogo)** para o som do jogo entrar na live.
4. Clique em **Partilhar**.

Se o jogo não aparecer, clique em **Atualizar**. Se o jogo estiver em ecrã inteiro exclusivo, use **Ecrãs**.

Na primeira utilização, o Windows pode pedir permissão para a câmara e o microfone. Autorize.

**Esperado:** o estado **Captura de Ecrã / Jogo** passa a **● ATIVA**, mostra o nome da fonte, e a consola mostra `[CAPTURA] Fonte ligada na cena: <nome>`. Se a fonte não tiver nome, a mensagem é `[CAPTURA] Fonte de ecrã / jogo ligada na cena.`

## 3. Separador Transmissão

### Stream Key (modo predefinido, sem Access Token)

A app arranca neste modo. Não precisa de Access Token, nem de Live Video ID, nem de permissões da Meta.

- O campo **Stream Key do Facebook** aceita a chave do Live Producer.
- Use o botão do olho para mostrar ou ocultar a chave.
- **Guardar config** guarda a configuração. No Windows, a Stream Key fica no armazenamento seguro do sistema, não no ficheiro de configuração.
- **Recarregar** volta a ler a configuração guardada.

A Stream Key só é pedida para **Iniciar Live**. O botão **Gravar** funciona sem ela.

1. Abra o **Facebook Live Producer** e crie uma live. Use a privacidade **Apenas eu** no primeiro teste.
2. Copie a **Stream Key**.
3. Cole no campo **Stream Key do Facebook** e clique em **Iniciar Live**.

No modo Stream Key, o cartão **Live no Facebook** não mostra **Criar live**, **Estado** nem **Encerrar**, e não há alertas automáticos. O **Testar Alerta (F11)** continua a funcionar e o banner entra no vídeo (com **Mostrar alertas no vídeo** ligado, que é a predefinição). No fim, termine também a live no Live Producer.

### Ligar a API do Facebook (opcional)

Só precisa disto para criar a live pela app, para ver o estado no Facebook ou para os alertas automáticos.

1. Abra o separador **Alertas & API**. Aparece o cartão **Modo Stream Key (sem Access Token)**.
2. Clique em **Ligar API do Facebook (com Access Token)**.
3. Cole o **Access Token** com `publish_video` (perfil) ou com `pages_manage_posts` e `pages_read_engagement` (Página).
4. Para voltar atrás, clique em **Desligar API do Facebook (voltar ao modo Stream Key)**.

### Criar a live no Facebook

Com a API ligada, o programa pode criar a live e preencher a chave e o ID.

1. Confirme que a API está ligada e que o **Access Token** está preenchido, como acima.
2. Para uma Página, preencha o **Page ID** e use um token de Página. Para o perfil, deixe o Page ID vazio.
3. No cartão **Live no Facebook**, escreva o **Título da live**.
4. Clique em **Criar live**. A app preenche a **Stream Key** e o **Live Video ID** e mostra o estado.
5. Marque **Criar automaticamente ao iniciar** para criar a live ao clicar em **Iniciar Live**.
6. Marque **Encerrar a live no Facebook ao parar** para terminar a live quando clicar em **Parar**.

O Facebook exige uma conta com pelo menos 60 dias e uma Página ou perfil profissional com pelo menos 100 seguidores. Se a API recusar, a mensagem aparece no cartão e na consola.

### Erro #10

O erro `#10` significa que a conta não pode usar `live-video-api`. A app mostra duas saídas:

- **Papel na app:** adicione a conta que gerou o token como **Admin**, **Developer** ou **Tester** da app Meta em developers.facebook.com/apps. Aceite o convite e gere um token novo.
- **Manual:** crie a live no **Live Producer** e cole a **Stream Key** no campo **Stream Key do Facebook**.

A mensagem completa aparece no cartão **Live no Facebook**.

### Reconexão automática

Se o envio para o Facebook cair, a app mantém a cena e o áudio. O estado passa a **● A RECONECTAR**.

- A app faz 3 tentativas, com esperas de 2, 5 e 10 segundos antes de cada uma.
- A ligação tem de aguentar 3 segundos para contar como reconectada.
- Se as 3 tentativas falharem, a transmissão para. Com a API ligada e **Encerrar a live no Facebook ao parar** marcado, a live também termina.
- Quando a sessão termina, a monitorização da Graph API também para.
- **Parar Live** durante a reconexão cancela as tentativas e encerra a live.

### Ecrã, microfone e áudio do jogo

- **Captura de Ecrã / Jogo**: mostra **● ATIVA** ou **● SEM ECRÃ** e o nome da fonte escolhida. O botão muda entre **Escolher Ecrã / Jogo** e **Trocar Ecrã / Janela do Jogo**.
- **Microfone**: escolha o dispositivo na lista. A opção `(nenhum)` desliga o microfone.
- **Áudio do jogo**: entra pela captura. Marque **Incluir áudio do sistema** na janela de escolha da fonte. O microfone é misturado à parte.
- **Procurar dispositivos**: atualiza as listas. Os nomes só aparecem depois de dar permissão ao microfone.

### Webcam na Cena

- Marque **Ativar** para incluir a webcam.
- Escolha a câmara na lista, a **Posição** e o **Tamanho**.
- **Espelhar** e **Cantos arredondados** mudam o aspeto.
- A foto de teste aparece em **Foto de teste da webcam** quando a câmara abre.

### Overlay na Cena

- Marque **Ativar**.
- Clique em **Escolher imagem PNG/Logo** e abra um ficheiro PNG, WebP, JPEG ou SVG.
- O botão com o ícone do caixote remove o overlay.
- Escolha a posição. **Tamanho** e **Opacidade** mudam a imagem.
- A posição **Ecrã Inteiro (Moldura)** usa a imagem como moldura.

### Galeria de Overlays

Os overlays da galeria são desenhados pelo programa. Não precisa de ficheiros. Aparecem na pré-visualização, na gravação e na live.

1. No cartão **Galeria de Overlays**, clique no nome de um overlay para o ligar. O contador **ligados** sobe.
2. Clique outra vez para o desligar. Pode ligar vários ao mesmo tempo.
3. Escreva o **Texto dos overlays**. Exemplo: o nome do canal.
4. Escolha a **Cor**. A cor aplica-se às molduras e às barras.
5. **Limpar todos** desliga a galeria inteira.

A lista tem 13 overlays:

- **Moldura Neon**, **Moldura Clássica**, **Cantos de Mira**: molduras à volta do ecrã.
- **Barra de Título**: barra no canto inferior esquerdo com o texto.
- **Rodapé de Legendas**: faixa escura no fundo com o texto centrado.
- **Ticker no Topo** e **Cabeçalho no Topo**: faixas no topo com o texto.
- **Marca de Água**: texto discreto no canto inferior direito.
- **Relógio**: hora atual no canto superior direito.
- **Contagem Inicial**: aviso no topo, com um ponto da cor escolhida.
- **Cartão Fora de Ecrã**: ecrã escurecido com o aviso **Volto já** ao centro.
- **Vinheta**: escurece as bordas da imagem.
- **Scanlines**: linhas finas, estilo retro.

O overlay PNG do cartão **Overlay na Cena** é independente e pode ficar ligado ao mesmo tempo.

**Esperado:** os overlays escolhidos aparecem por cima do jogo na pré-visualização. O banner de alerta fica sempre por cima de tudo.

### Cena de espera

No cartão **Cena de espera**, marque **Ligada** e escolha os **Minutos**. O **texto** é o título que aparece na cena.

Enquanto não há imagem do ecrã, a cena mostra esse título e uma contagem decrescente, por exemplo `A live começa em 4 min 55 s`. A contagem começa quando a cena arranca (pré-visualização, live, gravação ou **Testar tudo**) e desaparece assim que a captura do ecrã entra.

Com a espera desligada, a cena mostra o texto de aviso **Cena sem captura de ecrã — clique em "Escolher Ecrã / Jogo"**.

**Esperado:** com **Ligada** marcada e sem captura, a cena mostra o título e o tempo a descer. Ao escolher o ecrã, a imagem do jogo substitui a contagem.

### Ficheiro de gravação

- Esta caixa só vale para o botão **Gravar** (gravação sem Facebook).
- O nome predefinido é `teste_stream.webm`.
- O botão da pasta muda o nome para `gravacao_live.webm` ou repõe `teste_stream.webm`.
- Na gravação, o ficheiro é descarregado quando clica em **Parar Gravação**.

Durante a live, nenhum ficheiro é escrito no disco. A live envia a imagem e o áudio ao Facebook.

O botão **Iniciar Live** envia para o Facebook e não grava nenhum ficheiro. O botão **Gravar** guarda um ficheiro **WebM** no disco (não MP4), sem Stream Key nem ligação ao Facebook.

O ficheiro WebM fica completo quando a gravação termina bem. Se a app for fechada à força, o ficheiro do momento pode não abrir.

### Qualidade e codificador

- **Qualidade**: `720p 30fps (2500 kbps)`, `720p 60fps (3500 kbps)`, `1080p 30fps (4000 kbps)` ou `1080p 60fps (4500 kbps)`.
- **Captura limitada ao perfil**: o ecrã é pedido com a largura, a altura e os fps do perfil em `max` e `ideal`, e o limite é reaplicado na faixa de vídeo. Um monitor 4K ou a 144 Hz não entrega mais imagem do que a live precisa. A consola mostra `[CAPTURA] Ecra real: ... (pedido ...)` para confirmar. Se o Windows recusar o limite, aparece `[CAPTURA] Nao foi possivel limitar a captura ao perfil: ...` e a composição continua a encolher o quadro.
- **Codificador de hardware**: `Automatico (NVENC, AMF, QSV, CPU)` (predefinido), `NVIDIA NVENC (h264_nvenc)`, `AMD AMF (h264_amf)`, `Intel QuickSync (h264_qsv)` ou `CPU (libx264)`.
- No modo automático, o programa testa **NVENC**, depois **AMF**, depois **QSV** e, se nenhum funcionar, usa **CPU (libx264)**. Se escolher um codificador à mão, esse é testado primeiro; se falhar, tenta os outros de hardware e só depois o CPU.
- A etiqueta **A usar** mostra a escolha durante a transmissão.
- Na live, o painel usa primeiro **H.264** (encoder de hardware no Windows) e so cai para **VP8** se o sistema nao suportar H.264. A consola mostra `[LIVE] Codec do painel: <mime> (<codec>, <hardware|software|hardware indeterminado>)`. Com H.264 na resolução e bitrate pedidos, o FFmpeg copia o vídeo sem recodificar (remux).
- **Diagnóstico de GPU e do painel**: ao abrir e ao iniciar a live, a consola mostra o estado da aceleração gráfica, a placa usada, o suporte de H.264 por hardware e o codec real do painel. Exemplos:
  - `[GPU] aceleracao grafica ativa (composicao enabled, canvas 2D enabled, rasterizacao enabled, video_decode enabled, video_encode enabled); placa: NVIDIA GeForce RTX 3060, driver 31.0.15.5222.`
  - `[GPU] H.264 por hardware: sim (avc1.640020, 1280x720 a 60 fps, WebCodecs).`
  - `[LIVE] Codec do painel: video/webm;codecs=h264,opus (H.264, hardware).`
  - Em software: `[LIVE] Codec do painel: video/webm;codecs=vp8,opus (VP8, software). AVISO: Codificador do painel em software (VP8): o CPU sobe e o FFmpeg tem de recodificar o video.` e `[GPU] H.264 por hardware: nao (avc1.640020, 1280x720 a 60 fps, WebCodecs). AVISO: Sem H.264 por hardware: o codificador do painel pode usar software e gastar mais CPU.`
- O estado da aceleração gráfica vem do Electron (`gpu_compositing`, `2d_canvas`, `rasterization`, `video_decode`, `video_encode`). `ativa` quer dizer composição e canvas 2D ligados; `software` quer dizer os dois desligados; `parcial` é um ligado e outro desligado. O H.264 por hardware é testado com WebCodecs (`prefer-hardware`) para o perfil escolhido. O diagnóstico também fica no ficheiro de log.
- **Alertas no vídeo**: com **Mostrar alertas no vídeo** ligado (predefinição, no separador **Alertas & API**), a cena passa pelo canvas para o banner do alerta entrar na live, na gravação e na pré-visualização. A consola mostra `[CENA] Caminho do painel: canvas (1280x720; alertas no video)`.
- **Caminho direto (sem canvas)**: só é usado com **Mostrar alertas no vídeo** desligado e quando a cena é só o ecrã (sem webcam, sem overlay PNG, sem overlays da galeria e sem cena de espera) e a captura já tem imagem. O painel entrega a faixa do ecrã diretamente ao MediaRecorder, com o áudio do mixer. Não há canvas nem relógio de quadros. A consola mostra `[CENA] Caminho direto: faixa do ecra no MediaRecorder, sem canvas (1920x1080, audio do mixer).` e o resumo mostra `caminho do painel direto (sem canvas)`. Com webcam, overlays ou cena de espera, o painel usa o canvas e escreve `[CENA] Caminho do painel: canvas (1280x720; webcam)` (o motivo aparece depois do `;`). Vale para a live e para o botão **Gravar**.
- No caminho direto, se a captura vier com tamanho diferente do perfil (por exemplo uma janela 1600x900 com perfil 1080p), o FFmpeg recodifica e escala para o tamanho do perfil, com barras pretas se a proporção for diferente (`[LIVE] Video: recodificar (resolucao do painel 1600x900 diferente de 1920x1080)`). Com o mesmo tamanho e H.264, continua a copiar sem recodificar. Se a captura vier maior do que o perfil, o painel usa o canvas para não baixar a qualidade.
- Com **Mostrar alertas no vídeo** desligado, o banner não entra no vídeo (o aviso fica só na janela do programa, com som e linha `[ALERTA]`). Se ligar a opção durante uma live em caminho direto, a consola avisa `[CENA] Banner de alerta durante o caminho direto: nao aparece na live (sem canvas). Pare a live e ligue "Mostrar alertas no video" antes de iniciar.` Pare a live e inicie outra vez para usar o canvas.

Antes da live, o servidor testa o caminho real do FFmpeg: tamanho, fps, bitrate, som AAC e FLV, com 1,2 s de imagem de teste. Se o codificador escolhido falhar, avisa na consola e usa o seguinte da lista (NVENC, AMF, QSV, por fim CPU libx264). Se o hardware falhar a meio da live, a ligação seguinte escolhe outro codificador. Se o FFmpeg falhar logo no arranque inicial, a app trata a falha como queda: tenta reconectar e a ligação seguinte escolhe outro codificador. A ligação falhada conta no resumo.

O resultado de cada teste de codificador fica guardado em `encoder-probes.json`, na pasta de dados da app (`%APPDATA%\react-example` no Windows), por codificador e perfil. Um sucesso vale 7 dias e uma falha vale 1 dia; nas lives seguintes dentro desse prazo o FFmpeg de teste não volta a correr para esse codificador e perfil. Uma falha durante uma transmissão não vai para o disco. Se escolher um codificador a mão, uma falha guardada é ignorada e o teste é feito outra vez (por exemplo depois de atualizar o driver). Apagar o ficheiro força novos testes.

Cada ligação ao Facebook não grava nenhum ficheiro. Se houver reconexão, o resumo soma as ligações.

O FFmpeg lê o WebM do painel em pipe com `-analyzeduration 500000` e `-probesize 500000` (0,5 s e 500 KB), em vez dos 5 s e 5 MB por omissão. O cabeçalho e os primeiros quadros chegam nos primeiros blocos; assim o envio para o Facebook começa mais cedo no arranque e em cada reconexão. As duas opções valem para a entrada `pipe:0`, tanto na cópia direta como na recodificação.

Na recodificação, o FFmpeg segue os timestamps da entrada (`-fps_mode passthrough`). Se a fonte entregar menos fps que o perfil (por exemplo um jogo a 45 fps num perfil de 60), envia só as imagens reais, sem duplicar imagens. Os keyframes ficam a cada 2 s de tempo real (`-force_key_frames`). Se a fonte entregar mais fps que o perfil (por exemplo 60 fps num perfil de 30), o FFmpeg não corta o excesso: o envio sai com o fps real da fonte. A captura do painel pede no máximo os fps do perfil (`frameRate.max`); o `getSettings().frameRate` é a taxa configurada na faixa, não uma contagem de quadros.

A composição da cena continua a correr com a janela da app tapada pelo jogo ou minimizada. Pode jogar em ecrã inteiro sem a imagem da live congelar.

Enquanto houver live ou gravação, a app usa o `powerSaveBlocker` do Electron (`prevent-display-sleep`): o Windows não apaga o ecrã nem suspende o PC. O bloqueio começa quando a sessão entra em direto ou a gravação arranca, mantém-se durante a reconexão e para quando a sessão termina. No ficheiro de log aparecem `[MAIN] [ENERGIA] Bloqueio ativo: o ecra nao apaga e o PC nao suspende durante a live/gravacao.` e, no fim, `[MAIN] [ENERGIA] Bloqueio parado.` Num terminal de administrador, `powercfg /requests` mostra o pedido `DISPLAY` enquanto a sessão está ativa e deixa de mostrar depois de parar.

Durante a live no Windows, o FFmpeg arranca com prioridade **Below Normal** (`os.setPriority`, `PRIORITY_BELOW_NORMAL`), para o jogo ter preferência na CPU. Não reduz o CPU total da live; reduz o impacto no jogo quando o FFmpeg recodifica. A consola mostra `[LIVE] FFmpeg com prioridade Below Normal no Windows (nao rouba CPU ao jogo).` Num terminal PowerShell, `Get-Process ffmpeg | Select-Object PriorityClass` mostra `BelowNormal` durante a live. Se o Windows recusar a mudança, aparece `[LIVE] Nao foi possivel baixar a prioridade do FFmpeg: <motivo>` e o FFmpeg continua com prioridade normal.

O ritmo dos quadros vem de um relógio num Web Worker: o worker agenda cada tick com um relógio absoluto e só agenda o seguinte depois de o painel confirmar o anterior. Uma pausa do painel não junta ticks em rajada e o ritmo não depende do temporizador da janela. No arranque da cena a consola mostra `[CENA] Relogio de quadros: Web Worker (60 fps).` (ou `(15 fps)` na pré-visualização). Sem Web Worker, mostra `[CENA] Relogio de quadros: temporizador da janela (60 fps).` e o ritmo continua com o temporizador da janela.

Com a cena parada (menu aberto, jogo em pausa ou ecrã sem mudanças), o painel não volta a desenhar o mesmo quadro e, no caminho canvas, também não pede a mesma imagem ao MediaRecorder em todos os ticks. Pede só uma imagem a cada 500 ms para o envio continuar vivo e volta ao ritmo do perfil (30 ou 60 fps) logo que a cena fica suja. A consola mostra uma vez `[CENA] Cena parada no canvas: 1 imagem a cada 500 ms ao MediaRecorder ate a cena mudar.` A composição usa uma marca de cena suja: quando chega imagem nova do ecrã ou da webcam, quando o banner de alerta muda, quando a configuração ou o overlay mudam, a marca fica suja e a cena é composta outra vez. Sem contagem da cena de espera nem relógio do overlay não há redesenho periódico: a cena parada fica com o mesmo quadro no canvas e só é composta quando a marca fica suja. Com contagem ou relógio, há um redesenho de segurança a cada 250 ms. Nos períodos de cena parada o painel não avalia o aviso de qualidade nem conta quedas de imagem: o fps e o bitrate baixos são propositados. Na barra do topo mostra o fps do perfil e 1.00x nesses períodos. No resumo no fim da live, `quadros desenhados` fica muito abaixo de `quadros enviados` com a cena parada (veja a secção 8).

### Níveis e volumes

- **Microfone** e **Jogo / sistema** têm barras de nível e sliders de 0% a 150%.
- O valor percentual e o nível em dB aparecem à direita.
- **Mutar Microfone (F10)** corta o áudio enviado. O rodapé mostra **MIC: MUTADO**.
- Depois de haver som, o programa avisa se o microfone ficar em silêncio 10 s ou o jogo 15 s.

## 4. Separador Pré-visualização

1. Clique em **Abrir pré-visualização**.
2. Escolha o ecrã ou a janela, se o programa pedir.
3. Veja a cena no painel.

A pré-visualização mostra a mesma composição da gravação: jogo, webcam, overlay PNG, overlays da galeria e banner de alerta. Também capta o áudio do sistema. Esse áudio não é reproduzido na saída de som; o envio para o Facebook só começa com **Iniciar Live**.

- **Trocar Ecrã** escolhe outra fonte.
- **Testar Alerta (F11)** mostra o banner de teste.
- As caixas **Webcam** e **Overlay PNG** ligam e desligam esses elementos.
- **Fechar pré-visualização** para a captura.

**Esperado:** o estado passa a **A receber imagens...** e aparece a imagem do ecrã.

O espelho para o painel é leve: desenha num canvas de 480x270 e copia no máximo a cada 80 ms (cerca de 12 fps). Não copia nada quando a janela está minimizada ou quando o separador Pré-visualização não está à vista. Durante a live a pré-visualização fica fechada e não há espelho.

## 5. Testar tudo e testar upload

- **Testar tudo (10 s)** fecha a pré-visualização, testa o FFmpeg com o codificador e a qualidade escolhidos e grava 10 s da composição.
- **Testar upload** envia 3 MB para o servidor local do programa.

**Esperado no teste completo:** a consola mostra `[TESTE] FFmpeg OK: h264_nvenc em 800 ms (720p 60fps (3500 kbps)).` e o rodapé mostra `Tudo pronto: ambiente, '...' e 10 s de gravação (X MB).`

Se o codificador escolhido falhar no teste, a consola mostra `[TESTE] O codificador escolhido falhou no teste real. A usar h264_amf.` (ou outro da lista, ou `CPU (libx264)`) e o teste continua com esse codificador. Se o FFmpeg falhar mesmo com CPU, o teste para e mostra o erro.

**Esperado no upload:** o rodapé mostra a velocidade medida e uma mensagem sobre a qualidade a usar.

O teste completo não abre o microfone nem pede um novo ecrã. Teste esses dois com a pré-visualização e a gravação.

No portátil, o teste de upload mede a ligação interna com o servidor do programa. Não é um teste à velocidade da internet.

## 6. Gravar sem Facebook

1. Confirme o nome em **Ficheiro de gravação**.
2. Clique em **Gravar**.

**Esperado:** o estado passa a **● A GRAVAR**, o cronómetro conta e o cabeçalho mostra fps, kbps e velocidade.

3. Fale para o microfone e reproduza som no jogo. Confirme que as barras de **Níveis e volumes** se mexem.
4. Clique em **Parar Gravação**.
5. Escolha onde guardar o ficheiro `.webm`.

O ficheiro abre no VLC ou no navegador. Este teste não precisa de Stream Key nem de ligação ao Facebook.

## 7. Separador Alertas & API

O separador abre no cartão **Modo Stream Key (sem Access Token)**. Neste modo não há campos de token nem monitorização da Graph API.

1. Para usar a API, clique em **Ligar API do Facebook (com Access Token)**.
2. Cole o **Facebook Access Token**. Use o olho para o mostrar ou ocultar.
3. O **Live Video ID** é preenchido ao criar a live. Também pode colá-lo à mão.
4. O **Page ID (opcional)** pode ficar vazio. O programa tenta detetá-lo.
5. Escolha os **Tipos de alerta**: seguidores, apoiantes, estrelas, partilhas e reações.
6. Em **Som do alerta**, use **Escolher .mp3/.wav**, **Ouvir** e **Repor padrão**.
7. Marque **Reproduzir som nos alertas**.
8. Escolha a **Posição no vídeo** e a **Cor da borda do banner**.
9. Deixe **Mostrar alertas no vídeo** marcado para o banner entrar na live, na gravação e na pré-visualização. Desmarcado, o alerta fica só na janela do programa (som e linha `[ALERTA]`) e uma cena só de ecrã pode seguir sem canvas.
10. Clique em **Testar Alerta (F11)**.

**Esperado:** o banner aparece no vídeo durante 5 segundos e a consola mostra `[ALERTA] ...`. O som toca se **Reproduzir som nos alertas** estiver marcado. Vários alertas seguidos aparecem um a um, cada um durante 5 segundos.

A linha de estado da API muda entre:

- `API: à espera da live.`
- `API: à espera da primeira leitura...`
- `API: OK — última leitura há X s.`
- `API: token inválido ou expirado. ...`

O som e o botão **Testar Alerta (F11)** funcionam nos dois modos.

Com **Mostrar alertas no vídeo** ligado (predefinição), o painel usa o canvas mesmo numa cena só de ecrã. É o que permite o banner entrar na transmissão. Com a opção desligada, uma cena só de ecrã usa o caminho direto sem canvas, mais leve, mas o banner não entra no vídeo.

A monitorização começa com **Iniciar Live** e para com **Parar Live**, e só corre com a API ligada. Com o token e o Live Video ID preenchidos, consulta a Graph API a cada 3 segundos.

Permissões do token: `publish_video` para o perfil; `pages_manage_posts` e `pages_read_engagement` para uma Página; `pages_read_user_content` e `read_insights` para os alertas.

## 8. Iniciar Live no Facebook

O painel compõe a cena e envia o vídeo para o servidor local. Quando o painel já envia H.264 na resolução e bitrate pedidos, o FFmpeg copia o vídeo sem recodificar (remux, `-c:v copy`) e só converte o áudio para AAC. Se a cópia não for possível ou falhar, o FFmpeg recodifica o vídeo e publica no Facebook por RTMPS.

### Criar a live pelo programa

Esta opção precisa da API ligada.

1. No separador **Alertas & API**, clique em **Ligar API do Facebook (com Access Token)**. Configure o token e o Page ID.
2. No cartão **Live no Facebook**, escreva o título e clique em **Criar live**.
3. Confirme que a app preenche a **Stream Key** e o **Live Video ID** e mostra o estado.
4. Clique em **Iniciar Live**. No fim, **Parar Live** encerra a live no Facebook se a opção estiver marcada.

### Criar a live manualmente (modo Stream Key, predefinido)

1. Abra o Facebook Live Producer e crie uma live.
2. Use a privacidade **Apenas eu** no primeiro teste.
3. Copie a **Stream Key**.

### Iniciar

1. No separador **Transmissão**, confirme a **Stream Key do Facebook**. Se criou a live pelo programa, já está preenchida.
2. Confirme o ecrã, o microfone e a qualidade. Para o primeiro teste, use `720p 30fps (2500 kbps)`.
3. Clique em **Iniciar Live**.

**Esperado:** o estado passa a **● EM DIRETO**, o cronómetro conta e a consola mostra:

- `[LIVE] Teste do FFmpeg antes da live: h264_nvenc OK em 800 ms.`
- `[GPU] aceleracao grafica ativa (...); placa: ...` e `[GPU] H.264 por hardware: sim (...; WebCodecs).`
- `[LIVE] Codec do painel: video/webm;codecs=h264,opus (H.264, hardware).`
- `[CENA] Caminho do painel: canvas (1280x720; alertas no video).` — a cena passa pelo canvas para o banner de alerta poder entrar na live. Com **Mostrar alertas no vídeo** desligado e a cena só de ecrã, aparece `[CENA] Caminho direto: faixa do ecra no MediaRecorder, sem canvas (1920x1080, audio do mixer).` Com webcam, overlay ou espera, o motivo no canvas é outro (`webcam`, `overlay`, `overlays da galeria`, `cena de espera`).
- `[LIVE] Servidor pronto. A enviar para o Facebook sem recodificar o video (copia H.264).` — o painel envia H.264 na resolução e bitrate pedidos e o FFmpeg faz remux (`-c:v copy`).
- `[LIVE] Video: remux direto (copia H.264, sem recodificar).` — não há descodificação nem codificação de vídeo; só o áudio passa a AAC.
- Ou, quando não há cópia direta:
- `[LIVE] Servidor pronto. A enviar para o Facebook com libx264.`
- `[LIVE] Video: recodificar (<motivo>).` — o FFmpeg volta a codificar. Motivos comuns: `o painel nao usa H.264`, `resolucao do painel ... diferente de ...`, `bitrate do painel ... diferente de ...`, `a copia falhou numa ligacao anterior`, `o teste do remux falhou: ...`.
- `[LIVE] Descodificacao do video: d3d11va (hardware).` — o FFmpeg esta a descodificar o H.264 que vem do painel na placa grafica (so no Windows e so quando o painel usa H.264).
- `[LIVE] Descodificacao do video: software (<motivo>).` — a descodificacao e feita no CPU. Motivos comuns: `o painel nao usa H.264`, `d3d11va indisponivel: ...`, `d3d11va so existe no Windows`, `d3d11va falhou numa ligacao anterior`.
- `[LIVE] Transmissao ativa: o FFmpeg esta a enviar o video para o Facebook em RTMPS.`
- Para confirmar o alerta na live, clique em **Testar Alerta (F11)** com **Mostrar alertas no vídeo** ligado: o banner aparece na imagem durante 5 segundos e a linha `[ALERTA] ...` entra na consola.
- `[LIVE] FFmpeg com prioridade Below Normal no Windows (nao rouba CPU ao jogo).` — o processo do FFmpeg corre com prioridade abaixo do normal; noutros sistemas ou se o Windows recusar, a linha não aparece ou aparece `[LIVE] Nao foi possivel baixar a prioridade do FFmpeg: <motivo>`.

Se o primeiro codificador falhar, aparece `[LIVE] Teste do FFmpeg antes da live: h264_nvenc falhou; usar h264_amf.` (ou o seguinte que funcionar, até `CPU (libx264)`) e a live arranca com esse codificador. A consola mostra também `[LIVE] O codificador escolhido falhou. Usei ...`.

O preview do Live Producer deve mostrar a cena alguns segundos depois. A chave aparece como `***` na consola.

4. Fale para o microfone e confirme o som no preview do Facebook.
5. Clique em **Parar Live**. Se **Encerrar a live no Facebook ao parar** estiver marcado, a app encerra a live.
6. Se criou a live manualmente, termine também a live no Live Producer.

Ao parar, a app mostra o resumo da live na consola e no rodapé: duração, fps da captura, fps real do envio, bitrate médio, quedas de imagem, quadros desenhados, quadros enviados, codec do painel com o diagnóstico de GPU e do codificador, caminho do painel (direto ou canvas), ligações sem recodificar, ligações recodificadas e código de saída do FFmpeg. As imagens repetidas só aparecem quando alguma ligação foi recodificada: no remux (`-c:v copy`) a cópia não repete imagens e essa parte não aparece no resumo. O resumo soma **todas as ligações** ao FFmpeg, incluindo reconexões: o fps de envio é a média pesada pelo tempo de cada ligação. As imagens repetidas e o total de frames contam apenas as ligações recodificadas.

- `[LIVE] Resumo: 12 min 34 s, captura 59.8 fps, fonte 1920x1080 a 60 fps, envio 60.0 fps, 3420 kbps, 12 quedas de imagem, quadros desenhados 45100, quadros enviados 45100, codec do painel video/webm;codecs=h264,opus (H.264, hardware), caminho do painel canvas, aceleracao grafica ativa, H.264 por hardware sim, ligacoes sem recodificar 1, ligacoes recodificadas 0. FFmpeg: codigo 0`
- Com webcam e reconexões: `[LIVE] Resumo: 18 min 10 s, captura 59.7 fps, fonte 1920x1080 a 60 fps, webcam 640x360 a 30 fps, envio 59.9 fps, 3410 kbps, 15 quedas de imagem, quadros desenhados 65073, quadros enviados 65073, codec do painel video/webm;codecs=h264,opus (H.264, hardware), caminho do painel canvas, aceleracao grafica ativa, H.264 por hardware sim, ligacoes sem recodificar 1, ligacoes recodificadas 1 (h264_nvenc), FFmpeg repetiu 70 imagens (0.1%), ligacoes 2 (1 reconexao, 1 falha). FFmpeg: codigo 0`
- Em software: `... codec do painel video/webm;codecs=vp8,opus (VP8, software), caminho do painel canvas, aceleracao grafica ativa, H.264 por hardware nao, AVISO: codificador do painel em software (VP8); H.264 sem hardware - veja a consola, ...` (o `AVISO` lista o que está em software e só aparece quando há algo a avisar).
- Com **Mostrar alertas no vídeo** desligado e a cena só de ecrã, o resumo mostra `caminho do painel direto (sem canvas)`.
- `codec do painel` é o formato real que o painel entrega ao servidor, com a classificação entre parênteses: `(H.264, hardware)` é o melhor caso; o FFmpeg pode copiar o vídeo sem recodificar. `(VP8, software)`, `(VP9, software)` ou `(H.264, software)` quer dizer codificação no CPU: o CPU sobe e o FFmpeg tem de recodificar sempre. `hardware indeterminado` aparece quando o WebCodecs não deu resposta.
- `caminho do painel canvas` quer dizer que a cena passou pelo canvas (webcam, overlay, alertas no vídeo — que é a predefinição —, espera ou captura maior do que o perfil). `caminho do painel direto (sem canvas)` só aparece com **Mostrar alertas no vídeo** desligado e uma cena só de ecrã: a faixa do ecrã foi gravada diretamente no MediaRecorder.
- `aceleracao grafica` é o estado do Chromium: `ativa` (composição e canvas 2D na placa gráfica), `software` (os dois no CPU), `parcial` ou `desconhecida` (sem dados do Electron).
- `H.264 por hardware` é o resultado do teste WebCodecs `prefer-hardware` para o perfil: `sim`, `nao` ou `indeterminado`.
- Quando o codificador do painel está em software, ou a aceleração gráfica está em software/parcial, ou não há H.264 por hardware, o resumo mostra `AVISO: ... - veja a consola`. O detalhe está nas linhas `[GPU]` e `[LIVE] Codec do painel` no início da live.
- `fonte 1920x1080 a 60 fps` mostra o tamanho do vídeo (real) e a taxa configurada na faixa (`getSettings().frameRate`, não uma contagem de quadros); um ecrã parado pode entregar menos quadros e a taxa mostrada continua a ser a configurada. `webcam 640x360 a 30 fps` aparece quando a webcam está ligada. São os mesmos valores das linhas `[CAPTURA] Ecra real:` e `[WEBCAM] Captura real:` no início. Se `fonte` não aparecer, a live não tinha imagem de ecrã captada.
- `ligacoes sem recodificar N` conta as ligações em que o FFmpeg fez `-c:v copy` (só remux, sem descodificar nem codificar vídeo). `ligacoes recodificadas M` conta as que voltaram a codificar; quando M é maior que 0, o resumo mostra entre parênteses o último codificador usado (ex.: `h264_nvenc` ou `libx264`). Se todas as ligações forem sem recodificar, está no melhor caminho. Se houver recodificadas, veja a consola: a linha `[LIVE] Video: recodificar (<motivo>).` diz porquê.
- `ligacoes` só aparece quando há mais de uma ligação. `falha` conta as ligações em que o FFmpeg terminou com código diferente de 0. O `FFmpeg: codigo` é o da última ligação.
- O resumo não menciona nenhum ficheiro; a live não grava no disco.
- No remux (`-c:v copy`) o FFmpeg não informa fps nem frames. A app conta os quadros de vídeo do WebM que o painel envia e divide-os pelo tempo de saída que o FFmpeg escreve. O resumo mostra o fps real do envio também no remux (ex.: `envio 29.7 fps`), sem mudar a cópia (`-c:v copy`).
- No remux (`-c:v copy`) a cópia não repete imagens: o resumo não mostra `FFmpeg repetiu ...`. As imagens repetidas só aparecem quando há ligações recodificadas, e contam apenas essas ligações.
- Se o FFmpeg não enviar progresso, ou se o WebM não puder ser lido, o resumo mostra `envio sem dados de fps`. Numa ligação recodificada sem dados de progresso, mostra também `FFmpeg sem contagem de imagens repetidas`.
- Se o hardware falhar a meio da live, a consola mostra `[LIVE] O codificador de hardware falhou. As proximas ligacoes escolhem outro codificador.` e a ligação seguinte escolhe outro codificador (o seguinte de NVENC, AMF, QSV ou CPU).
- Se a descodificação por hardware falhar (no arranque ou a meio), a consola mostra `[LIVE] A descodificacao por hardware (d3d11va) falhou. As proximas ligacoes usam software.` e a ligação seguinte usa software.
- Se a cópia direta do H.264 falhar (no arranque ou a meio), a consola mostra `[LIVE] A copia direta do H.264 falhou. As proximas ligacoes recodificam.` e a ligação seguinte recodifica o vídeo.

**Fps do envio** é a taxa que o FFmpeg escreveu (ou, no remux, os quadros de vídeo do WebM a dividir pelo tempo de saída). **Imagens repetidas** é o número de frames que o FFmpeg repetiu para manter a taxa nas ligações recodificadas. No remux a linha não aparece; na recodificação o valor deve ficar em 0, porque o FFmpeg segue o fps real da fonte. A percentagem é sobre o total de frames das ligações recodificadas. Acima de 1%, o resumo mostra um aviso:

- `FFmpeg repetiu 200 imagens (2.5%) - AVISO: acima de 1%, imagem pode ficar aos saltos`

Acima de 5% a imagem pode ficar aos saltos. O aviso `More than 1000 frames duplicated` na consola é o FFmpeg a dizer que já repetiu mais de 1000 imagens para manter a taxa; veja a percentagem no resumo.

Cada quadro da cena é entregue uma vez ao codificador do painel, e o resumo só aparece depois de o FFmpeg fechar. Com a cena parada, o painel não volta a desenhar o quadro e, no caminho canvas, só reenvia o último quadro a cada 500 ms; o envio volta à taxa do perfil quando a cena mexe. No caminho direto e na gravação de teste o envio mantém-se.

**Quadros desenhados** conta as vezes que o painel compôs a cena outra vez. **Quadros enviados** conta os quadros entregues ao codificador do painel: no caminho canvas, um por cada desenho e, com a cena parada, um a cada 500 ms; na gravação de teste, um por cada tick. Com a cena parada e sem contagem nem relógio, `quadros desenhados` fica em 1 (o primeiro quadro) até algo mudar; não há redesenho periódico. Com a contagem da cena de espera ou o relógio do overlay ligados, há um redesenho de segurança até 4 vezes por segundo. Com a cena sempre a mexer, como o jogo em movimento, os dois ficam perto um do outro. Numa live de 2 min a 60 fps com a cena parada sem contagem nem relógio, no caminho canvas o esperado é cerca de 240 `quadros enviados` (1 a cada 500 ms), sem quedas de imagem, e 1 `quadro desenhado`. Se `quadros desenhados` ficar perto de `quadros enviados`, a cena está a ser composta em todos os quadros. No caminho direto, `quadros desenhados` fica em 0 e `quadros enviados` conta as imagens novas que a fonte do ecrã entregou.

**Quedas de imagem** contam os frames que a cena devia ter enviado e não enviou, sem contar os períodos de cena parada no caminho canvas. Um valor alto numa live longa quer dizer que o PC não acompanhou a qualidade escolhida.

**Atualizar.** Quando ha versao nova, aparece no cabecalho o botao **Atualizar para vX**. Ao clicar, a app descarrega a atualizacao e instala sozinha: fecha, instala e volta a abrir. O download so comeca com este clique.

**Verificar atualizacoes agora.** O botao **Verificar atualizacoes** no cabecalho pergunta ja, sem esperar o ciclo de 6 horas. O resultado aparece na consola:

- `[UPDATE] Versao nova disponivel: 1.2.62. Clique em Atualizar para instalar.`
- `[UPDATE] Ja tem a versao mais recente (1.2.62).`
- `[UPDATE] Falha ao verificar: <motivo>.`
- `[UPDATE] So funciona na app instalada. No navegador nao ha atualizacao.`

**Atualizacao automatica.** A app instalada verifica a release `portable` ao abrir e a cada 6 horas. Se houver versao nova, aparece o botao **Atualizar** no cabecalho. Nao descarrega nem instala sem clique.

**Com uma live ou gravacao a decorrer, o botao Atualizar fica desativado.** Nada aparece por cima da janela e a transmissao nao para. A consola mostra a linha da versao nova e o botao volta a ficar ativo quando parar.

Ao clicar em **Atualizar**, a consola mostra:

- `[UPDATE] A descarregar a versao 1.2.62...`
- `[UPDATE] Versao 1.2.62 descarregada.`
- `[UPDATE] A instalar a versao 1.2.62. A app fecha e volta a abrir sozinha.`
- Se falhar: `[UPDATE] Falha ao descarregar: <motivo>.`

O instalador e o zip incluem `resources\app-update.yml`, o ficheiro que o electron-updater le no download. Instalacoes anteriores à 1.2.60 (por exemplo a 1.2.47) nao o tem: o botao Atualizar mostra `[UPDATE] Falha ao descarregar: ENOENT: no such file or directory, open '...\resources\app-update.yml'`. Instale a 1.2.62 (ou a 1.2.60) uma vez por cima (Setup.exe ou zip); a partir daí as atualizações automáticas funcionam.

Com o repositorio publico, a verificacao e o download funcionam sem token. Se ficar um token guardado de quando o repositorio era privado, a app ignora-o e usa o feed publico.

Se o repositorio for privado, a app precisa de um token do GitHub com acesso a `xsonicxpt1/facelive`. Sem token, a consola mostra `[UPDATE] Falha ao verificar: nao foi possivel ler a release portable. Confirme que o repositorio e publico ou guarde um token do GitHub em Consola/Logs.` Com um token sem acesso, mostra `[UPDATE] Falha ao verificar: token do GitHub recusado. Confirme o acesso ao repositorio facelive ou remova o token se o repositorio for publico.`

No separador **Consola/Logs**, cartao **Atualizacoes do GitHub**:

1. Com o repositorio publico, clique em **Verificar atualizacoes**. Nao precisa de token.
2. Se o repositorio for privado, crie um token do GitHub com permissao de leitura dos releases (fine-grained, so `Contents: Read` neste repositorio), cole no campo e clique em **Guardar token**.
3. Clique em **Verificar atualizacoes**. O resultado aparece na consola.

O token fica cifrado com o armazenamento seguro do Windows, no mesmo ficheiro da Stream Key. O cartao mostra `Guardado (abcd...xy)` e o botao **Remover** apaga-o.

Alternativa, sem campo: a variavel de ambiente do Windows `FB_UPDATE_TOKEN` tambem serve para o repositorio privado.

Durante a live, se a imagem ficar abaixo de 60% do bitrate pedido **e** abaixo de 90% dos fps durante 20 segundos seguidos, a consola e o rodapé mostram um aviso e sugerem a resolução seguinte mais leve.

- `[LIVE] Qualidade em baixo: 1800 kbps e 41.2 fps (pedido 3500 kbps e 60 fps) durante 20 s. Baixe a resolucao para 720p 30fps (2500 kbps) na aba Transmissao.`

O aviso aparece uma vez por queda. Se a qualidade recuperar e voltar a cair, avisa outra vez.

O atalho **F9** inicia ou para a live quando a janela está focada.

### Se a live não aparecer

- Veja a consola. As linhas `[FFMPEG]` mostram o erro real.
- **Stream Key inválida:** copie a chave outra vez. Não use a URL completa.
- **FFmpeg nao encontrado:** use o zip portátil mais recente. O FFmpeg vai em `resources\ffmpeg.exe`.
- **Connection refused / timeout:** confirme a internet. O Facebook usa a porta 443.
- **Codificador falhou:** o programa testa o codificador antes da live e escolhe outro sozinho (NVENC, AMF, QSV e por fim CPU). Se o hardware falhar a meio, a ligação seguinte escolhe outro codificador. Se o teste falhar mesmo com CPU, use o zip portátil para ter o FFmpeg incluído.
- **"Nao foi possivel falar com o servidor local" ou "nao abriu o envio em 25 s":** a app faz uma tentativa de envio. Se falhar, veja a consola:
  - `[LIVE] Envio recusado antes de comecar: <motivo> (<ms> ms)` mostra o erro e quanto tempo durou o pedido.
  - `[LIVE] Servidor local ... em /api/health` mostra se o servidor local responde.
  - `[LIVE] Diagnostico: ...` diz onde a falha ficou. Se disser "o servidor nao recebeu o pedido de envio", a falha está entre o painel e o servidor (antivirus, VPN, firewall). Se disser que o pedido chegou e o FFmpeg arrancou, o problema está depois disso.
  O antivirus pode bloquear o FFmpeg; exclua a pasta da app da verificação.
- A latência normal é de 3 a 10 segundos.

## 9. Separador Consola/Logs

- Mostra as mensagens com a hora.
- As mensagens de erro são vermelhas e os avisos amarelos.
- **Limpar consola** apaga a lista.
- **Copiar consola** copia todas as mensagens da lista para a area de transferencia, uma linha por mensagem, com a hora e o nivel. A primeira linha diz a versao da app e a hora em que copiou. Cole num ficheiro de texto ou numa mensagem para enviar o log de uma live. A Stream Key fica oculta. O botao mostra `Copiado: N linhas` e escreve `[LOG] Consola copiada para a area de transferencia: N linhas.` na consola.
- Tudo o que aparece na consola fica tambem num ficheiro de log. A linha `[LOG] Consola tambem no ficheiro: ...` mostra o caminho.
- **Abrir pasta do log** abre essa pasta no Explorador do Windows. Junte o ficheiro ao pedido de ajuda, em vez de copiar a consola.
- O ficheiro chama-se `fblive-AAAA-MM-DD.log`, um por dia, na pasta de logs da app (`%APPDATA%\react-example\logs`).
- As linhas `[UPDATE]` aparecem uma vez, na versão mais completa (a do painel).

## 10. Atalhos

| Tecla | Ação |
| --- | --- |
| F9 | Iniciar a live ou parar a sessão atual |
| F10 | Mutar ou ativar o microfone |
| F11 | Mostrar o alerta de teste |

Os atalhos só funcionam com a janela focada.

## 11. Problemas comuns

- **A janela não abre:** feche outras instâncias do programa. A app usa a porta local 3210.
- **Sem dispositivos na lista:** autorize o microfone e a câmara no Windows e clique em **Procurar dispositivos**.
- **A partilha de ecrã foi cancelada:** clique outra vez em **Escolher Ecrã / Jogo**.
- **O jogo não aparece na lista:** abra o jogo antes de escolher a fonte e clique em **Atualizar**. Se continuar, use **Ecrãs**.
- **Sem áudio do jogo:** repita a partilha e marque **Incluir áudio do sistema (jogo)**.
- **Microfone sem som:** confirme o dispositivo, o volume e se o botão mostra **Mutar Microfone**.
- **Não encontro o campo do Access Token:** a app está no modo Stream Key. No separador **Alertas & API**, clique em **Ligar API do Facebook (com Access Token)**.
- **API com token inválido:** gere um token novo no Graph API Explorer.
- **Aviso do SmartScreen:** use **Mais informações > Executar mesmo assim**.
- **A live não aparece no Facebook:** confirme a Stream Key e veja as linhas `[FFMPEG]` na consola.
- **Criar live falha:** confirme as permissões, o Page ID, o tipo de token e os requisitos da conta (60 dias e 100 seguidores).
- **Os overlays da galeria não aparecem:** confirme que a pré-visualização ou a gravação está a correr e que o contador **ligados** é maior do que zero.
- **O texto do overlay sai cortado:** escreva um texto mais curto. O programa encolhe a letra, mas um texto muito longo fica pequeno.
- **O processador fica a 100%:** veja as linhas `[GPU]` e `[LIVE] Codec do painel` na consola. Se o codec do painel estiver em `software` (VP8, VP9 ou H.264 sem hardware) ou a aceleração gráfica estiver em `software`, atualize o driver da placa, confirme as definições de aceleração gráfica do Windows e, no FFmpeg, deixe o codificador em **Automatico (NVENC, AMF, QSV, CPU)**: o programa testa NVENC, AMF e QSV antes de usar o CPU. Para saber onde esta o peso, veja a secao 13.
- **A imagem encrava com o jogo em ecrã inteiro ou com a janela minimizada:** confirme que usa a 1.2.22 ou mais recente. A app mantém a composição a correr com a janela tapada. Se continuar, veja no resumo se `captura` está abaixo do fps do perfil e baixe para `720p 30fps (2500 kbps)`.

## 12. Áudio do Windows

O programa capta o som do **dispositivo de reprodução predefinido** do Windows. Se o jogo tocar noutro dispositivo, a captura fica em silêncio.

1. **Dispositivo predefinido:** Definições → Sistema → Som. O dispositivo com o símbolo de verificação tem de ser o mesmo que toca o jogo.
2. **Modo exclusivo:** Painel de controlo → Som → Reprodução → dispositivo → Propriedades → Avançado. Desmarque **Permitir que as aplicações tomem controlo exclusivo deste dispositivo**.
3. **Melhorias:** Na mesma aba, marque **Desativar todas as melhorias**. Desligue também o som espacial.
4. **Bluetooth:** use o perfil **Stereo**, não **Hands-Free**. Confirme que esse dispositivo é o predefinido.
5. **Acesso remoto:** por Remote Desktop, o loopback pode ficar silencioso. Teste sentado no PC.
6. **Saída por aplicação:** Definições → Sistema → Som → Misturador de volume. O jogo deve usar **Predefinição**.

### Linhas [CAPTURA]

Com **Incluir áudio do sistema** marcado, a app pede o áudio do sistema na mesma captura do ecrã. Se essa primeira captura vier sem áudio, a app faz uma segunda captura só para o loopback. Depois de escolher a fonte, veja a Consola:

- `[CAPTURA] A fonte entregou N faixa(s) de audio.` — a captura trouxe áudio. `N` é o número de faixas.
- `[CAPTURA] Audio do sistema ligado na mesma captura (<nome>).` — no Windows, o áudio do sistema veio na primeira captura e é essa a faixa usada no mixer. `<nome>` é o nome da faixa ou `loopback`.
- `[CAPTURA] Usei o audio da propria fonte.` — no navegador, a captura trouxe áudio da própria fonte.
- `[CAPTURA] A fonte nao entregou audio. A capturar o audio do sistema a parte...` — a primeira captura não trouxe áudio; a app vai tentar uma segunda captura só para o loopback.
- `[CAPTURA] Audio do sistema ligado em separado (<nome>).` — a segunda captura trouxe o loopback e é essa a faixa usada no mixer. `<nome>` é o nome da faixa ou `loopback`.
- `[CAPTURA] O Windows nao entregou audio do sistema. Verifique a saida de som e o modo exclusivo.` — a segunda captura também não trouxe áudio. Reveja os pontos 1 a 6.
- `[CAPTURA] Nao foi possivel capturar o audio do sistema: <erro>` — mostra o erro do Windows.
- `[CAPTURA] Ecra real: 1280x720 a 60 fps (pedido 1280x720 a 60 fps).` — mostra o tamanho e os fps que a captura entrega mesmo, ao lado do que foi pedido no perfil. A app pede o perfil com `max` e `ideal` e reaplica o limite na faixa de vídeo, por isso o valor real não deve passar o pedido. Se passar (por exemplo, o Windows ignorou o limite), cada quadro é encolhido na composição: compare com o CPU no `medir_cpu.ps1` (`App: GPU` e `App: renderer`).
- `[CAPTURA] Nao foi possivel limitar a captura ao perfil: <erro>` — o Windows recusou o limite na faixa de vídeo. A captura continua e a composição encolhe o quadro.
- `[WEBCAM] Captura real: 640x480 a 30 fps (pedido 640x360 a 30 fps).` — mostra o que a webcam entrega. A app pede 640x360 a 30 fps; muitas câmaras entregam 640x480 (4:3). Se aparecer 1280x720 ou 1920x1080, a câmara ignorou o pedido.

Com som a tocar, a barra **Jogo / sistema** em **Níveis e volumes** deve mexer. Se ficar a zero, confira primeiro o dispositivo predefinido e o modo exclusivo.

## 13. Medir o CPU da app e comparar com o OBS

O script `medir_cpu.ps1` le o CPU de cada processo uma vez por segundo e, no fim, mostra a media, o pico e o total. Assim ve se o peso esta na janela (renderer), no GPU, no servidor ou no FFmpeg, e compara com o OBS.

1. Descarregue o script para uma pasta, por exemplo a Ambiente de Trabalho. Na linha de comandos (PowerShell):
   `irm https://raw.githubusercontent.com/xsonicxpt1/facelive/main/medir_cpu.ps1 -OutFile medir_cpu.ps1`
2. Abra a app, inicie a live e espere 10 a 15 segundos.
3. Noutra janela do PowerShell, na pasta do script, corra:
   `powershell -ExecutionPolicy Bypass -File .\medir_cpu.ps1 -Segundos 60`
4. No fim, copie a tabela. O valor para comparar e **TOTAL app (Electron + FFmpeg)**.
5. Pare a live da app. Abra o OBS com as mesmas definicoes (mesma resolucao, fps, kbps, encoder H.264 por hardware e a mesma cena) e faca uma live para o Facebook com a mesma duracao.
6. Corra o mesmo script durante a live do OBS e compare **TOTAL OBS** com **TOTAL app**.

Linhas da tabela:
- `App: renderer (painel)` — janela, composicao e encoder do painel.
- `App: GPU` — processo grafico do Electron (canvas, captura e encoder de hardware).
- `App: utility` e `App: main (servidor)` — processos auxiliares e servidor local.
- `App: FFmpeg` — FFmpeg que envia para o Facebook.
- `OBS: principal` e `OBS: auxiliar` — OBS e fontes de navegador.

Notas:
- `Media CPU%` e a parte do CPU total do PC (como no Gestor de Tarefas). `Nucleos` e quantos nucleos estiveram ocupados em media. `Pico %` e o segundo mais pesado.
- Feche o OBS durante o teste da app e feche a app durante o teste do OBS.
- Use o mesmo jogo ou video e a mesma cena nos dois testes.
- Se o OBS nao estiver aberto, a tabela mostra so a app.
- A medicao de CPU do proprio programa (`CPU painel`, `CPU GPU` e `CPU FFmpeg` no resumo) nao arranca processos externos por segundo. No Windows, um unico PowerShell por FFmpeg le o tempo de CPU a cada segundo enquanto a live corre e termina quando a live ou a medicao para; o `wmic` foi removido. Se o PowerShell estiver bloqueado, o resumo omite `CPU FFmpeg` e o log mostra `[CPU] ...`; `CPU painel` e `CPU GPU` continuam a aparecer.

## 14. Lista final

1. A app abre e mostra **● PARADO**.
2. **Escolher Ecrã / Jogo** deixa a captura **● ATIVA** e mostra o nome da janela ou do ecrã.
3. A pré-visualização mostra jogo, webcam e overlay.
4. A **Galeria de Overlays** liga vários overlays ao mesmo tempo e o texto e a cor são respeitados.
5. **Testar tudo (10 s)** termina com `Tudo pronto: ...`.
6. **Gravar** cria um `.webm` que abre no VLC.
7. **F10** muda o rodapé entre **MIC: ATIVO** e **MIC: MUTADO**.
8. **F11** mostra o banner no vídeo (com **Mostrar alertas no vídeo** ligado) e na janela do programa, e toca o som se estiver ligado.
9. **Guardar config** e **Recarregar** mantêm os valores, incluindo os overlays da galeria.
10. O separador **Alertas & API** abre no cartão **Modo Stream Key (sem Access Token)**. **Ligar API do Facebook** mostra o campo do token e **Desligar API do Facebook** volta ao modo Stream Key.
11. **Iniciar Live** mostra **● EM DIRETO** e o preview do Facebook recebe a cena com os overlays.
12. **Parar Live** volta a **● PARADO**.
13. O log e o resumo mostram a aceleração gráfica, o H.264 por hardware e o codec real do painel, com `AVISO` quando é software.
14. Com **Mostrar alertas no vídeo** ligado (predefinição), a consola mostra `[CENA] Caminho do painel: canvas (...; alertas no video)` e o resumo mostra `caminho do painel canvas`. Com a opção desligada e a cena só de ecrã, a consola mostra `[CENA] Caminho direto: ...` e o resumo mostra `caminho do painel direto (sem canvas)`; com webcam, overlay ou espera, mostra `[CENA] Caminho do painel: canvas (...)`
15. Durante a live ou a gravação, `powercfg /requests` (terminal de administrador) mostra um pedido `DISPLAY` do processo da app; depois de parar, o pedido desaparece. No ficheiro de log aparecem `[MAIN] [ENERGIA] Bloqueio ativo: ...` e `[MAIN] [ENERGIA] Bloqueio parado.`
16. Durante a live no Windows, a consola mostra `[LIVE] FFmpeg com prioridade Below Normal no Windows (nao rouba CPU ao jogo).` e `Get-Process ffmpeg | Select-Object PriorityClass` (PowerShell) mostra `BelowNormal`. Depois de parar a live, o processo `ffmpeg` termina.
17. O resumo no fim mostra `CPU painel`, `CPU GPU` e `CPU FFmpeg`. Durante a live, o Gestor de Tarefas nao mostra um `WMIC.exe` nem um `powershell.exe` novo a cada segundo: no maximo um `powershell.exe` enquanto a medicao corre, e nenhum depois de parar.
18. No arranque e numa reconexão, a consola nao mostra `Could not find codec parameters` nem erros de leitura do `pipe:0`. O envio para o Facebook começa mais cedo com a análise curta da entrada.
19. Depois do primeiro teste de codificador existe `%APPDATA%\react-example\encoder-probes.json`. Numa live seguinte (ou depois de fechar e abrir a app), o mesmo codificador e perfil não volta a ser testado: o tempo do teste mostrado é o mesmo do primeiro teste.
20. Numa ligação recodificada com a fonte a menos fps que o perfil (por exemplo um jogo a 45 fps no perfil 60), o resumo mostra `envio` perto dos 45 fps e `FFmpeg repetiu 0 imagens`; os keyframes continuam a cada 2 s.
21. A pasta de instalacao tem `resources\app-update.yml` (no zip, `win-unpacked\resources\app-update.yml`). Depois de instalar a 1.2.62 (ou a 1.2.60) por cima de uma versao antiga, o botao Atualizar ja nao mostra o erro `ENOENT ... app-update.yml`.
22. Numa live (ou gravação) com **Mostrar alertas no vídeo** ligado, **F11** mostra o banner na imagem durante 5 segundos. Dois cliques seguidos mostram os dois alertas, um a um.

## 15. Teste da atualizacao: 1.2.60 por cima da 1.2.47

Objetivo: confirmar que a 1.2.60 instalada por cima da 1.2.47 descarrega e instala a versao seguinte pelo botao **Atualizar**, sem o erro `ENOENT ... resources\app-update.yml`.

Antes de comecar:

- A 1.2.47 tem de estar instalada.
- A release `portable` tem de ter uma versao mais nova do que a instalada. Com a 1.2.60 instalada, o download esperado e a 1.2.61. Se instalar a 1.2.61 (em vez da 1.2.60), o botao **Atualizar** so aparece quando a release tiver uma versao mais nova do que a 1.2.61.
- A release `portable` so guarda a versao mais recente: os ficheiros da 1.2.60 foram substituidos pelos da 1.2.61. Use o `FB-Live-Streamer-Setup.exe` 1.2.60 ou o `FB-Live-Streamer-Windows.zip` 1.2.60 que ja tenha guardado. O zip 1.2.60 tambem esta no artefacto do run 51719044889 do GitHub Actions.
- Os caminhos abaixo usam a instalacao por utilizador (`%LOCALAPPDATA%\Programs\FB Live Streamer`). Se instalou noutra pasta, ajuste o caminho.

1. Com a 1.2.47 instalada, abra o Prompt de Comando e registe:
   - `dir "%LOCALAPPDATA%\Programs\FB Live Streamer\resources\app-update.yml"` — o esperado e dizer que o ficheiro nao existe.
   - `dir "%LOCALAPPDATA%\react-example-updater"` — registe se a pasta existe e o que tem.
   - A versao na app: 1.2.47.
2. Feche a app.
3. Instale a 1.2.60 por cima da 1.2.47: execute o Setup.exe 1.2.60 e instale na mesma pasta, ou extraia o zip 1.2.60 por cima da pasta de instalacao. Nao desinstale a 1.2.47 antes.
4. Abra a app e confirme a versao 1.2.60.
5. Registe o ficheiro que o electron-updater le no download:
   - `dir "%LOCALAPPDATA%\Programs\FB Live Streamer\resources\app-update.yml"` — o ficheiro tem de existir.
   - `type "%LOCALAPPDATA%\Programs\FB Live Streamer\resources\app-update.yml"` — o esperado e `provider: github`, `owner: xsonicxpt1`, `repo: facelive`, `releaseType: release` e `updaterCacheDirName: react-example-updater`.
6. Se houver uma live ou gravacao a decorrer, pare primeiro.
7. Clique em **Verificar atualizacoes** no cabecalho e copie as linhas `[UPDATE]` da consola. O esperado e `[UPDATE] Versao nova disponivel: 1.2.61. Clique em Atualizar para instalar.`
8. Clique em **Atualizar** e copie as linhas `[UPDATE]` ate a app fechar e voltar a abrir. O esperado, por esta ordem:
   - `[UPDATE] A descarregar a versao 1.2.61...`
   - `[UPDATE] Versao 1.2.61 descarregada.`
   - `[UPDATE] A instalar a versao 1.2.61. A app fecha e volta a abrir sozinha.`
   - Nao pode aparecer `[UPDATE] Falha ao descarregar: ENOENT ... app-update.yml`.
9. Depois de a app reabrir sozinha, confirme a versao 1.2.61.
10. Registe o estado final:
    - `dir "%LOCALAPPDATA%\Programs\FB Live Streamer\resources\app-update.yml"` — o ficheiro continua presente.
    - `dir /s "%LOCALAPPDATA%\react-example-updater"` — copie a listagem completa (pastas, ficheiros e tamanhos). Esta pasta e a cache do electron-updater, com o nome `react-example-updater` lido de `app-update.yml`. Registe o que ela tem antes do download (passo 1) e depois de atualizar (este passo).

Registo a enviar:

- Bloco completo das linhas `[UPDATE]`, desde **Verificar atualizacoes** ate a app reabrir.
- Resultado dos comandos `dir` e `type` ao `app-update.yml` (antes e depois).
- Listagem completa de `%LOCALAPPDATA%\react-example-updater` (antes e depois).
- Versao antes (1.2.47), depois de instalar (1.2.60) e depois de atualizar (1.2.61).
- Hora do teste, tempo aproximado do download e se apareceu pedido de administrador (UAC) ou aviso do antivirus.
- Se falhar, copie a linha de erro tal como aparece.

Passa se: o ficheiro `resources\app-update.yml` existir depois de instalar a 1.2.60, a app mostrar as linhas `[UPDATE]` esperadas sem `ENOENT`, o botao **Atualizar** fechar e reabrir a app sozinho na 1.2.61, e a pasta `%LOCALAPPDATA%\react-example-updater` ter o registo do download (o nome exato dos ficheiros depende do electron-updater; copie a listagem).
