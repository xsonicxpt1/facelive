# Guia de teste — FB Live Streamer no Windows

Teste em cerca de 20 minutos. Não precisa de público: use a privacidade
"Apenas eu" no Live Producer.

Também pode testar tudo **sem Facebook**: na secção 4 o programa grava
para um ficheiro local. Não precisa de Stream Key nem de ligação à Meta.

## Antes de começar

- Windows 10 ou 11, com Python 3.10 ou mais recente.
- `facebook_live_streamer.py` e `requirements.txt` na **mesma pasta**.
- FFmpeg instalado no PATH (`ffmpeg -version` responde) **ou** `ffmpeg.exe`
  na pasta do script.
- Stream Key do Facebook: Live Producer > "Configuração de transmissão" >
  "Chave de transmissão". Só é precisa para o modo Facebook Live; no modo
  ficheiro pode saltar este ponto.
- Uma webcam e um microfone ligados.
- Para alertas da API: Access Token e Live Video ID (aba "Alertas & API").
  O F11 funciona sem token.

## 1. Instalar

Abra o PowerShell na pasta do script e execute:

```powershell
py -m pip install --upgrade pip
py -m pip install -r requirements.txt
ffmpeg -version
```

**Esperado:** as 7 bibliotecas instalam sem erro; `ffmpeg -version` mostra
uma linha "ffmpeg version ...".

## 2. Abrir o programa

```powershell
py facebook_live_streamer.py
```

**Esperado:** janela escura com as abas "Transmissão", "Alertas & API" e
"Consola/Logs". Em 1 a 2 segundos, a consola mostra:

```
FB Live Streamer v1.0.0 pronto. FFmpeg: ...\ffmpeg.exe
[AMBIENTE] Tudo pronto: bibliotecas, FFmpeg e filtro azmq.
[DISPOSITIVOS] N entradas de áudio, M câmaras encontradas.
```

A ordem das duas últimas linhas pode variar.

Se a mensagem for "Nenhum dispositivo encontrado", o FFmpeg não está a ser
encontrado. Veja a secção seguinte.

### Se aparecer um aviso [AMBIENTE]

A janela abre na mesma, mas falta algo no sistema. A consola mostra o que
falta e o comando para resolver, e a janela mostra uma linha âmbar por cima
da barra de estado, por exemplo:

```
⚠ Ambiente: bibliotecas: pygame, pyzmq. Veja a consola para os comandos.
```

A linha âmbar fica visível até fechar a app. Corrija assim:

| Mensagem na consola | O que fazer |
|---|---|
| `Falta a biblioteca 'X'` | Feche a app e execute `py -m pip install -r requirements.txt` |
| `FFmpeg nao encontrado` | Instale o build "release full" de gyan.dev, ponha a pasta `bin` no PATH (ou `ffmpeg.exe` na pasta do script) e reabra o terminal |
| `Este FFmpeg nao tem o filtro 'azmq'` | Use o build "release full" de gyan.dev; sem ele o F10 não garante o mute |
| `O codificador 'X' nao funcionou` | A placa ou o driver não suporta esse codificador. Escolha "CPU (libx264)" em "Codificador de hardware" |
| `N problema(s). Corrija...` | É só o resumo: trate das linhas acima e abra a app outra vez |

Depois de corrigir, abra a app outra vez. **Esperado:** a linha âmbar
desaparece e a consola mostra `[AMBIENTE] Tudo pronto: ...`.

### Teste rápido antes da primeira live

Na aba Transmissão, no fundo da coluna esquerda, clique em
"🧪 Testar tudo (10 s)". O programa verifica o ambiente, testa o
codificador escolhido e grava 10 segundos para um ficheiro temporário.

**Esperado:** o botão fica "A testar..." durante uns segundos e o rodapé
mostra algo como:

```
Tudo pronto: ambiente, 'CPU (libx264)' e 10 s de gravação (1,2 MB).
```

A consola repete a linha com `[TESTE]`. O ficheiro temporário é apagado.

Se faltar algo, o rodapé mostra o problema concreto (por exemplo
`⚠ Ambiente: FFmpeg em falta...` ou `Codificador '...' falhou: ...`) e a
consola explica como resolver. Os erros do FFmpeg aparecem já traduzidos,
por exemplo `Dispositivo ocupado...` ou `Disco cheio...`.

### Teste de upload

Clique em "📶 Testar upload". O programa envia 3 MB anónimos para
`speed.cloudflare.com` e mede a velocidade. Demora alguns segundos.

- `✓ Upload: 8.2 Mbps. A ligação aguenta os 3500 kbps.`
- `⚠ Upload: 3.6 Mbps. Não aguenta os 3500 kbps. Use '720p 30fps (2500 kbps)'.`
- Sem resposta em 15 s: a ligação é demasiado lenta para a live.

Se aparecer o aviso, escolha "720p 30fps (2500 kbps)" em "Qualidade".

### Webcam antes da live

Ao clicar em "Iniciar", o programa abre a webcam escolhida e tira uma foto.
Se outro programa (OBS, Teams, a app da câmara) estiver a usar a câmara, a
live não arranca e o rodapé mostra
`⚠ Webcam ou placa de captura ocupada...`. Feche esse programa e tente outra
vez.

Se a webcam abrir, a foto aparece no fundo da coluna esquerda e a live
continua normalmente.

## 3. Escolher dispositivos

Na aba "Transmissão":

1. Em "Microfone", escolha o microfone que usa. Fale e confirme que o
   Windows mostra nível no dispositivo (Definições > Som).
2. Em "Áudio do sistema / Desktop", escolha "Stereo Mix" ou
   "CABLE Output (VB-Audio Virtual Cable)". Se a lista não tiver nenhum,
   ative o Stereo Mix em Painel de Controlo > Som > Gravação.
3. Em "Webcam", escolha a câmara e marque "Ativar Webcam".
4. Em "Posição da webcam no ecrã", escolha "Canto Inferior Direito".
5. Em "Qualidade", fique com "720p 60fps (3500 kbps)".
6. Em "Codificador de hardware", escolha "NVIDIA NVENC" (ou "CPU" se não
   tiver placa NVIDIA).
7. Clique em "Guardar config".

**Esperado:** aparece `[CONFIG] Guardado em ...\config.json` e o ficheiro
`config.json` fica ao lado do script. Ao reabrir o programa, as escolhas
continuam iguais.

## 4. Gravar para ficheiro (teste sem Facebook)

Testa webcam, microfone, F10 e F11 sem publicar nada. Não precisa de
Stream Key nem de ligação ao Facebook.

1. Na aba "Transmissão", no campo "Ficheiro de gravação", indique onde
   gravar. Escreva o caminho ou use o botão 📁. O nome por omissão é
   `teste_stream.mkv`, na pasta do script. As extensões `.mp4`, `.mkv` e
   `.flv` funcionam.

   **Porquê `.mkv`:** o índice do MKV fica espalhado pelo ficheiro. Se o
   programa for fechado à força (Gestor de tarefas, falha de energia), o que
   já foi gravado continua a abrir. Um MP4 normal guarda o índice só no fim
   e perde tudo. Se escolher `.mp4`, o programa grava-o em fragmentos para
   sobreviver ao mesmo caso.
2. Clique em "● Gravar". Se o ficheiro já existir, aparece uma caixa de
   aviso antes de o substituir. Clique em "Não" e escolha outro nome se
   quiser guardar a gravação antiga.

**Esperado na consola:**

```
[REC] A gravar para: C:\...\teste_stream.mkv
[REC] Use 'Parar' para fechar o ficheiro.
```

O topo muda para "● A GRAVAR" e o relógio começa a contar.

3. Confirme a webcam: aparece uma caixa pequena no canto escolhido, com a
   sua imagem.
4. Fale ao microfone e carregue em **F10**. **Esperado:** o indicador fica
   "● MUTADO" e a consola escreve `[MIC] Audio enviado MUDO (FFmpeg).`
   Carregue outra vez em F10 para voltar a voz.
5. Carregue em **F11**. **Esperado:** a caixa de teste aparece no vídeo e o
   som toca (se escolheu um ficheiro de som).
6. Clique em "■ Parar Gravação".

**Esperado na consola, ao parar:**

```
[REC] A fechar o ficheiro...
[REC] Gravacao terminada.
[REC] Gravacao guardada em: C:\...\teste_stream.mkv
```

O rodapé mostra `Gravação guardada: C:\...\teste_stream.mkv`.

Também pode fechar a janela a meio da gravação: o programa fecha o
ficheiro antes de sair, e o vídeo fica reproduzível.

O ficheiro fica no caminho que indicou no passo 2. Abra-o no VLC ou no
Windows Media Player. **Esperado:** o ecrã, a webcam, a voz e o banner do
F11 no topo do vídeo.

O que não dá para testar aqui: a Graph API (seguidores, estrelas) só corre
no modo Facebook Live. Para isso, use a secção 7.

Para guardar este destino para a próxima vez, clique em "Guardar config".

## 5. Primeira live

Antes de entrar em direto, abra a aba "Pré-visualização" e clique em
"▶ Abrir pré-visualização". É o mesmo vídeo que vai para a live, com o jogo
e a webcam. O áudio não toca. A captura é do monitor, por isso a janela da
app também aparece na imagem; num PC com um só monitor, confirme a posição
da webcam e do alerta. Se iniciar a live com a pré-visualização aberta, a
app fecha-a sozinha. Se outro programa estiver a usar a webcam, a
pré-visualização não abre.

1. Cole a Stream Key no campo oculto. Use o botão 👁 para confirmar.
2. Clique em "▶ Iniciar Live".

**Esperado na consola:**

```
[FFMPEG] ddagrab disponivel: captura rapida ativa.
[MIC] Mute do stream disponivel (azmq): o audio enviado sera cortado.
[FFMPEG] Captura: ddagrab
[LIVE] Transmissao iniciada. Aguarde alguns segundos no Facebook.
```

O topo muda para "● EM DIRETO", o relógio começa a contar e o botão
"Iniciar" fica desativado.

Ao lado do relógio aparecem as estatísticas da live, como no painel do OBS:
`30 fps · 3500 kbps · 1.00x`. Se a velocidade ficar abaixo de 0.95x, o valor
fica laranja e o rodapé avisa que o codificador está sobrecarregado.

Se o FFmpeg descartar frames para manter o ritmo, aparece também
`N frames descartados`. Esse número conta frames que o FFmpeg deitou fora;
não conta pacotes perdidos na internet. Um 0 ou N/A não garante uma rede
perfeita, por isso não aparece no topo.

Enquanto a live corre, o Windows não entra em suspensão e o ecrã não
desliga. A consola mostra `[SISTEMA] Suspensao do Windows bloqueada...`.
Ao parar, mostra `[SISTEMA] Suspensao do Windows normal outra vez.`

Se o NVENC ou o AMF falhar e a live arrancar em CPU, o rodapé mostra
`A usar CPU (libx264): '...' falhou no arranque. Veja a consola.`

Junto ao título "Codificador de hardware" aparece `A usar: ...` com o
codificador real. Fica laranja quando houve troca e cinzento quando não houve.

**Esperado no Facebook:** em 10 a 30 segundos, o Live Producer mostra a
pré-visualização com o jogo, a webcam pequena no canto, a voz no microfone
e o som do jogo.

Se aparecer "Arranque falhou" ou "Falha ao iniciar": o programa já tenta
"CPU (libx264)" sozinho. A consola mostra
`O arranque com '...' falhou. A tentar 'CPU (libx264)'.`
Se voltar a falhar, o problema é a captura; o erro exato fica na consola.

### Se a ligação cair

Se a internet falhar a meio da live, a app não termina logo. O topo muda para
`● A RECONECTAR 1/3` e o rodapé mostra um aviso com a tentativa e a espera.
O FFmpeg volta a ligar-se ao Facebook com a mesma Stream Key. Ao todo são 3
tentativas: depois de 2, 5 e 10 segundos. O relógio continua a contar.

- Se voltar, o topo fica `● EM DIRETO` e o rodapé mostra
  `Ligação restabelecida. A transmissão continua.`.
- Se as 3 tentativas falharem, a live para e o rodapé avisa que não foi
  possível reconectar. A consola tem o erro do FFmpeg.
- Para desistir antes, clique em "■ Parar Live" (ou F9). A app cancela as
  tentativas que faltam.

A gravação para ficheiro não tenta reconectar: um ficheiro local não perde a
ligação.

### Níveis e volumes

A caixa "Níveis e volumes" mostra o microfone e o áudio do jogo/sistema em dB
e numa barra. A leitura vem do Windows (pycaw). Se o dispositivo não for
encontrado, aparece "sem leitura" e a app não inventa um zero.

Durante a live, se uma fonte já tiver tido som e ficar muito baixa:

- microfone: aviso ao fim de 10 segundos;
- jogo/sistema: aviso ao fim de 15 segundos.

O rodapé mostra o aviso e a barra fica laranja. O aviso só se repete se o som
voltar e cair outra vez. Com o microfone mutado (F10), não há aviso de
silêncio.

### Mixer

Cada canal tem um slider de volume, de 0% a 150%. Arraste durante a live e o
som muda logo; o valor fica guardado no `config.json`. As barras mostram o
som que sai para a live, já com o volume aplicado. O volume é aplicado
dentro do FFmpeg, por isso não muda o volume do Windows nem o som que ouve
nos auscultadores.

O F10 silencia o microfone sem perder o volume escolhido: ao voltar, o
microfone regressa ao mesmo valor. Se o FFmpeg não tiver `azmq`, o slider só
conta no próximo início e a app avisa no rodapé.

## 6. Silenciar o microfone (F10)

1. Com a live a correr, carregue em **F10**.
2. Fale perto do microfone.

**Esperado:** o indicador fica "● MUTADO" a vermelho, o rodapé mostra
"MIC: MUTADO" e a consola escreve:

```
[MIC] Audio enviado MUDO (FFmpeg).
```

O medidor de áudio do Live Producer tem de cair para zero. O som do jogo
continua.

3. Carregue outra vez em F10. **Esperado:** "● ATIVO", a voz volta, a
   consola escreve `[MIC] Audio enviado ATIVO (FFmpeg).`

Se o medidor **não** cair, a etiqueta por baixo do botão fica amarela com
"AVISO: mute sem garantia". Nesse caso o F10 só silenciou o Windows.
Confirme que `pyzmq` está instalado e que o FFmpeg tem o filtro `azmq`.

## 7. Alertas

Os alertas da Graph API só correm no modo Facebook Live. O F11 funciona
sempre.

No canto inferior direito desta aba, o programa mostra a idade da última
leitura bem-sucedida, por exemplo `API: OK — última leitura há 5 s.`.
O texto fica âmbar se as leituras pararem.

Se o token expirar, a linha fica vermelha com
`API: token inválido ou expirado...` e o rodapé avisa uma vez. Cole um token
novo na aba, pare a live e arranque outra vez.

1. Aba "Alertas & API": cole o Access Token e o Live Video ID da live.
2. Deixe as quatro caixas marcadas.
3. Em "Som do alerta", escolha um `.mp3` ou `.wav` e deixe
   "Reproduzir som nos alertas" marcado.
4. Clique em "🔔 Testar Alerta (F11)".

**Esperado:** durante 5 segundos aparece no topo central do vídeo a caixa
"Teste de alerta: João enviou 100 Estrelas!", toca o som e surge o mesmo
aviso azul dentro da janela. Depois o banner desaparece sozinho.

Na consola: `[ALERTA] Teste de alerta: João enviou 100 Estrelas!`

5. Peça a alguém um comentário com "10 estrelas" na live.
   **Esperado:** em até cerca de 6 segundos, banner e som com o nome da
   pessoa. Se a Meta recusar o endpoint de Stars, o programa deteta a
   mensagem nos comentários.

## 8. Parar e fechar

1. Clique em "■ Parar Live".

**Esperado:** botão "Iniciar" volta a estar ativo, "Parar" fica
desativado, o selo passa a "● PARADO", o relógio volta a `00:00:00` e a
consola mostra:

```
[LIVE] A encerrar o FFmpeg...
[LIVE] Transmissao parada.
```

O Live Producer termina a transmissão em alguns segundos.

2. Feche a janela no X.

**Esperado:** a janela desaparece logo, o `config.json` é gravado, o
processo termina e o microfone do Windows fica ativo outra vez.

## 9. Atalhos

- **F9** com a live parada inicia a live; outra vez, pára. A gravação usa o
  botão "● Gravar", não o F9.
- **F11** dispara o alerta de teste em qualquer momento.
- **F10** funciona com ou sem live (sem live, só silencia o Windows).

Se os atalhos não fizerem nada dentro do jogo, execute o programa como
Administrador.

## 10. Logs

O programa escreve `fblive.log` na pasta do script, com data, hora e nível.
Quando passa de 1 MB, roda: `fblive.log.1`, `.2` e `.3` (o mais antigo é
apagado). No máximo ocupa cerca de 4 MB.

Se algo falhar depois de fechar a janela, abra esse ficheiro ou envie-o. Tem
as mesmas linhas da consola.

**Diagnóstico sem abrir a app.** No CMD, na pasta da app:

```
"FB Live Streamer.exe" --doctor
```

Não abre a janela. Testa o FFmpeg, o codificador, o filtro `drawtext`, os
comandos da live e da pré-visualização, e a escrita na pasta. O resultado
fica em `doctor.txt`, ao lado do `.exe`. Cada linha tem `[OK]`, `[AVISO]` ou
`[ERRO]`. O workflow do GitHub corre este teste e os testes automáticos; um
`[ERRO]` impede a publicação dos artefactos.

## 11. Segredos no config.json

A Stream Key e o Access Token são gravados cifrados com a proteção do Windows
(DPAPI). Só a sua conta neste PC os consegue ler. O ficheiro deixa de mostrar
os valores em texto simples.

Uma config antiga, em texto simples, continua a abrir normalmente. Ao clicar
em "Guardar config" (ou ao fechar a app), os dois campos passam a cifrados.

Se copiar o `config.json` para outro PC ou para outra conta do Windows, esses
dois campos ficam vazios: cole a Stream Key e o token outra vez.

## Testes sem interface

O ficheiro `testes.py` verifica o comando FFmpeg, o modo ficheiro, o mute,
o ambiente e o fecho, sem abrir a janela:

```powershell
py testes.py
```

Precisa do FFmpeg no PATH. Para indicar outro executável:

```powershell
$env:FFMPEG = "C:\ffmpeg\bin\ffmpeg.exe"
py testes.py
```

**Esperado:** no fim, `OK`. Os testes que precisam de FFmpeg ou `pyzmq`
são saltados quando faltam, e o resumo mostra quantos foram saltados.

## Se algo falhar

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| "Sem dispositivos" | FFmpeg não encontrado | Instale o FFmpeg e confirme `ffmpeg -version` |
| "Arranque falhou" com NVENC | Placa/driver NVIDIA | O programa tenta "CPU (libx264)" sozinho. Se voltar a falhar, escolha "CPU" nas definições |
| Sem som do jogo | Sem Stereo Mix / VB-Cable | Ative o Stereo Mix ou instale o VB-Cable |
| Etiqueta amarela de mute | Falta `pyzmq` ou `azmq` | `py -m pip install pyzmq` e use um FFmpeg de gyan.dev |
| "[API] Token invalido" | Token expirado (1 a 2 h) | Gere um token novo no Graph API Explorer |
| Atalhos não reagem | Jogo bloqueia teclas | Execute como Administrador |
| "Dispositivo ocupado..." | Webcam ou placa a ser usada por outro programa | Feche OBS, Teams, a app da câmara, etc. e tente outra vez |
| "Disco cheio..." | Pouco espaço na pasta de destino | Liberte espaço ou escolha outra pasta |
| "Sem ligação ao Facebook..." | Internet ou Stream Key | Confirme a rede e cole a chave outra vez |
