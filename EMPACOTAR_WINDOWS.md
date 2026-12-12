# Criar o `.exe` e o instalador (Windows)

Este processo corre **no Windows**. Não é preciso Python no PC de quem instala:
só o ficheiro do instalador.

## 1. Preparar o PC de compilação

- Windows 10 ou 11, 64 bits.
- Python 3.10 ou mais recente, com `py` no PATH.
- FFmpeg: descarregue o build "release full" de
  <https://www.gyan.dev/ffmpeg/builds/> e copie `ffmpeg.exe` para a pasta do
  projeto. Se não copiar, quem instalar tem de ter o FFmpeg no PATH.
- Inno Setup 6 (opcional, só para o instalador):
  <https://jrsoftware.org/isinfo.php>

## 2. Compilar

Abra o PowerShell na pasta do projeto:

```powershell
py build_windows.py
```

O script instala as dependências, o PyInstaller e cria:

```
dist\FB Live Streamer.exe
installer\Instalador_FB_Live_Streamer_1.0.0-<sha>.exe
```

O sufixo é o SHA curto do commit (ou a data e hora, fora do Git). Se houver
alterações por commitar, aparece `-dirty`. O mesmo sufixo vai no nome do
artefacto do GitHub.

O instalador só é criado se o Inno Setup 6 estiver instalado. Sem ele, o
`.exe` funciona na mesma.

O instalador tem de incluir o `ffmpeg.exe` que estiver na pasta do projeto.
Sem esse ficheiro, a compilação do instalador falha. Isto evita um
instalador que só funciona em PCs que já tenham o FFmpeg.

## 3. Instalar

1. Abra `Instalador_FB_Live_Streamer_1.0.0-<sha>.exe`.
2. Windows pode mostrar "O Windows protegeu o seu PC" porque o ficheiro não
   tem assinatura digital. Clique em **Mais informações** > **Executar mesmo
   assim**.
3. A instalação é feita na sua conta, em
   `%LOCALAPPDATA%\Programs\FB Live Streamer`, sem pedir Administrador.
4. No fim, abre a app. Também fica no Menu Iniciar.

`config.json`, `fblive.log` e `alerta_atual.txt` ficam nessa mesma pasta. Por
isso a pasta tem de permitir escrita (é o caso da pasta do utilizador).

## 4. O que verificar depois de instalar

- A janela abre sem consola preta atrás.
- A consola da app mostra a versão e o caminho do FFmpeg.
- Clique em "🧪 Testar tudo (10 s)". Deve terminar com "Tudo pronto".
- A Stream Key e o token ficam cifrados no `config.json` (`dpapi:`).
- Ao fechar e abrir outra vez, os dispositivos e a config continuam iguais.

## Notas

- **Antivírus / SmartScreen:** executáveis feitos com PyInstaller podem
  levantar suspeita por não terem assinatura. Para distribuir, assine o `.exe`
  com um certificado de assinatura de código.
- **Atualizar:** corra o instalador novo por cima. Os dados ficam na mesma
  pasta (o desinstalador não apaga `config.json` nem `fblive.log`).
- **Desinstalar:** Configurações > Aplicações > FB Live Streamer. A pasta
  com a config e os logs fica no disco; apague-a à mão se quiser.
- **FFmpeg incluído:** se `ffmpeg.exe` estiver na pasta do projeto na altura
  da compilação, o instalador coloca-o ao lado do `.exe` e não é preciso PATH.
