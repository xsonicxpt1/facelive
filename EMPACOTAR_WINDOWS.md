# Criar o executável Windows

O programa usa Electron para abrir a aplicação numa janela desktop. Para
compilar, use Windows 10/11 x64 com Node.js instalado:

```powershell
npm ci
npm run build:desktop
```

O instalador e o executável portátil são criados em `release/`. O instalador
usa NSIS; o portátil pode ser executado sem instalação. O artefacto pode
apresentar um aviso do SmartScreen porque não tem assinatura digital.

O FFmpeg precisa estar disponível no `PATH` do Windows para transmitir e
testar o ambiente. O executável contém a aplicação e o runtime Electron, mas
não inclui FFmpeg.
