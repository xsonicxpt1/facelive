# FB Live Streamer

Aplicação Windows (Electron + React) para fazer lives no Facebook por RTMPS, com captura de ecrã/jogo, webcam, overlay PNG, alertas e gravação em MP4.

![FB Live Streamer](docs/print.png)

## O que faz

- Envio direto para o Facebook por Stream Key (RTMPS), sem Access Token.
- Captura de ecrã, janela de jogo e áudio do sistema.
- Webcam, overlay PNG/moldura, alertas e galeria de overlays.
- Gravação em MP4 em paralelo com a live.
- Aviso de qualidade (bitrate e fps) e reconexão automática.
- Atualização automática a partir da release `portable` deste repositório.

## Instalar (Windows)

Descarregue o `FB-Live-Streamer-Setup.exe` na release [portable](../../releases/tag/portable).

O guia passo a passo está em [GUIA_TESTE_WINDOWS.md](GUIA_TESTE_WINDOWS.md).

## Desenvolver

```bash
npm install
npm run dev
```

Abre em `http://localhost:3000`. No browser só a parte visual e a API funcionam; captura de ecrã, FFmpeg e atualização precisam da app Electron.

## Empacotar

```bash
npm run build:desktop
```

Detalhes em [EMPACOTAR_WINDOWS.md](EMPACOTAR_WINDOWS.md). O GitHub Actions gera o instalador e publica na tag `portable`.
