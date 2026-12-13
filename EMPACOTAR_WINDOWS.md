# Criar o executável Windows

A aplicação usa Electron para abrir o painel numa janela desktop. Para compilar,
use Windows 10/11 x64 com Node.js 22:

```powershell
npm ci
npm run build:desktop
```

Os ficheiros ficam em `release/`: o instalador NSIS e o executável portátil.
O portátil não precisa de instalação. O Windows pode mostrar um aviso do
SmartScreen porque o ficheiro não tem assinatura digital.

## Compilar no GitHub

O workflow **Build Windows desktop** corre quando a `main` muda e também a
pedido em **Actions > Build Windows desktop > Run workflow**.

1. Abra **Actions > Build Windows desktop**.
2. Abra a execução mais recente.
3. Descarregue o artefacto **FB-Live-Streamer-Windows-x64**.
4. Extraia o zip e execute `FB Live Streamer.exe`.

O zip contém a aplicação, o runtime Electron e o FFmpeg. Não precisa de instalação.

O workflow copia `ffmpeg.exe` para `resources\ffmpeg.exe` antes de comprimir.
O servidor usa esse ficheiro para publicar a live em RTMPS no Facebook.
Numa compilação local sem esse ficheiro, o servidor usa o FFmpeg do `PATH`.
