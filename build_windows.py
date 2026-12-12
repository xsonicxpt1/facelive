"""Cria o executavel e, se o Inno Setup estiver instalado, o instalador.

Correr na pasta do projeto, num Windows 10/11 com Python 3.10+:

    py build_windows.py

Resultado:
    dist\\FB Live Streamer.exe
    installer\\Instalador_FB_Live_Streamer_1.0.0.exe   (se houver Inno Setup 6)
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys

RAIZ = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(RAIZ, "dist")
EXE = os.path.join(DIST, "FB Live Streamer.exe")
ISCC_PADRAO = r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe"


def correr(comando: list[str]) -> None:
    print("\n>", " ".join(comando))
    resultado = subprocess.run(comando, cwd=RAIZ)
    if resultado.returncode != 0:
        raise SystemExit(f"Falhou (codigo {resultado.returncode}).")


def main() -> int:
    if os.name != "nt":
        print("Este script tem de correr no Windows.")
        return 1

    correr([sys.executable, "-m", "pip", "install", "--upgrade", "pip"])
    correr(
        [
            sys.executable,
            "-m",
            "pip",
            "install",
            "-r",
            os.path.join(RAIZ, "requirements.txt"),
        ]
    )
    # Ferramenta de empacotamento; nao faz parte das dependencias da app.
    correr([sys.executable, "-m", "pip", "install", "pyinstaller>=6.10,<7"])
    correr(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            os.path.join(RAIZ, "fblive.spec"),
        ]
    )

    if not os.path.isfile(EXE):
        print("O .exe nao foi criado. Veja os erros acima.")
        return 1

    for extra in ("GUIA_TESTE_WINDOWS.md", "EMPACOTAR_WINDOWS.md"):
        origem = os.path.join(RAIZ, extra)
        if os.path.isfile(origem):
            shutil.copy2(origem, os.path.join(DIST, extra))

    # Se houver ffmpeg.exe ao lado do script, vai para dentro do instalador.
    # Assim quem instala nao precisa de mexer no PATH.
    ffmpeg = os.path.join(RAIZ, "ffmpeg.exe")
    if os.path.isfile(ffmpeg):
        shutil.copy2(ffmpeg, os.path.join(DIST, "ffmpeg.exe"))
        print("ffmpeg.exe incluido no pacote.")
    else:
        print("Sem ffmpeg.exe na pasta: quem instalar tem de ter o FFmpeg no PATH.")

    iscc = shutil.which("ISCC") or ISCC_PADRAO
    if iscc and os.path.isfile(iscc):
        correr([iscc, os.path.join(RAIZ, "instalador.iss")])
    else:
        print(
            "Inno Setup 6 nao encontrado. O .exe esta pronto em "
            "dist\\FB Live Streamer.exe."
        )

    print("\nPronto.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
