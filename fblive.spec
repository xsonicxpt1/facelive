# -*- mode: python ; coding: utf-8 -*-
"""Receita do PyInstaller para 'FB Live Streamer.exe'.

Normalmente e o build_windows.py que corre isto. A mao, no Windows:
    py -m PyInstaller --noconfirm --clean fblive.spec
"""

import os

from PyInstaller.utils.hooks import collect_all, collect_submodules

# Icone do .exe, do instalador e da janela.
ICONE = os.path.join(SPECPATH, "fblive.ico")

# customtkinter precisa dos temas e fontes dentro do executavel.
ctk_datas, ctk_binarios, ctk_ocultos = collect_all("customtkinter")

datas = ctk_datas + [(ICONE, ".")]
binaries = ctk_binarios
hiddenimports = (
    ctk_ocultos
    + collect_submodules("comtypes")
    + collect_submodules("pycaw")
    + ["keyboard", "pygame", "requests", "zmq"]
)

a = Analysis(
    ["facebook_live_streamer.py"],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    # Nada disto e usado; evita um .exe gigante.
    excludes=["matplotlib", "numpy", "pandas", "scipy", "IPython", "pytest"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="FB Live Streamer",
    icon=ICONE,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    # UPX costuma dar falsos positivos nos antivirus.
    upx=False,
    runtime_tmpdir=None,
    # Aplicacao de janela: sem consola preta atras.
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
