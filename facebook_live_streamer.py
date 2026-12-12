# -*- coding: utf-8 -*-
"""
===============================================================================
 FB LIVE STREAMER - Transmissao pessoal de videojogos para o Facebook Live
===============================================================================

 Programado para Windows 10/11 em Python 3.10+.
 Ficheiro unico, pronto a executar:
     python facebook_live_streamer.py

 -----------------------------------------------------------------------------
 INSTALACAO
 -----------------------------------------------------------------------------
 1) Instalar o Python 3.10+ (https://www.python.org/downloads/windows/)
    -> marcar a opcao "Add python.exe to PATH" durante a instalacao.

 2) Instalar as bibliotecas. Abrir o CMD/PowerShell na pasta deste ficheiro
    (onde esta o requirements.txt) e executar:

        pip install --upgrade pip
        pip install -r requirements.txt

    As versoes estao fixadas nesse ficheiro. Se ele faltar, use:
        pip install customtkinter requests keyboard pycaw pygame comtypes pyzmq

    Notas:
      * "pycaw" e "comtypes" servem para silenciar o microfone real do Windows.
      * "pygame" toca os sons dos alertas (.mp3/.wav).
      * "pyzmq" permite silenciar o microfone DENTRO do FFmpeg (ver abaixo).

    MUTE DO MICROFONE (F10) - IMPORTANTE
    O silencio do Windows (pycaw) pode nao chegar a captura DirectShow: alguns
    drivers continuam a enviar audio para a live. Por isso o programa tambem
    aplica o mute no proprio FFmpeg, com o filtro "azmq" e um filtro "volume".
    Assim o audio enviado fica mesmo em silencio.
    Requisitos para essa garantia: "pyzmq" instalado e um FFmpeg com "azmq"
    (os builds gyan.dev incluem libzmq). Se faltar algum, a app avisa na aba
    Transmissao e o F10 passa a silenciar apenas o dispositivo do Windows.

 3) Instalar o FFmpeg (obrigatorio). Duas opcoes:
      a) Descarregar o build "release full" de https://www.gyan.dev/ffmpeg/builds/
         e adicionar a pasta "bin" ao PATH do Windows.
      b) Colocar o ficheiro "ffmpeg.exe" na mesma pasta deste script.
    Confirmar com:
        ffmpeg -version

 -----------------------------------------------------------------------------
 TOKEN DA META (Graph API) - uso pessoal, SEM revisao da app
 -----------------------------------------------------------------------------
 1) Abrir https://developers.facebook.com/tools/explorer/
 2) Em "Meta App", escolher/criar uma app do tipo "Business" ou "None".
 3) Clicar em "Generate Access Token" e autorizar com a conta que transmite.
 4) Adicionar permissoes (botao "Permissions" / "Add a Permission"):
        pages_read_engagement, pages_show_list, pages_read_user_content,
        read_insights, publish_video, public_profile
 5) Copiar o token gerado (comeca por "EAA...") para a aba "Alertas & API".
    Este e um "User Access Token" de curta duracao (aprox. 1 a 2 horas).
    Para um token de Pagina de longa duracao:
        https://developers.facebook.com/tools/debug/accesstoken/
        -> "Extend Access Token" -> depois obter o Page Token.

 IMPORTANTE: a Graph API apenas expoe eventos de Stars/Subscricoes em apps com
 webhooks (Facebook Gaming). Este programa tenta os endpoints e, quando a Meta
 os recusa, deteta as mesmas acoes nos comentarios da live (ex.: "100 estrelas"
 ou "⭐"). Assim nunca fica sem alertas.

 -----------------------------------------------------------------------------
 ONDE OBTER A STREAM KEY
 -----------------------------------------------------------------------------
 Facebook -> Pagina/Perfil -> Ferramentas de criador -> "Live Producer"
 (https://www.facebook.com/live/producer) -> "Configuracao de transmissao"
 -> "Chave de transmissao". O servidor e o que este programa usa:
     rtmps://live-api-s.facebook.com:443/rtmp/{STREAM_KEY}

 MODO DE TESTE (GRAVAR PARA FICHEIRO, SEM FACEBOOK)
 -----------------------------------------------------------------------------
 Na aba Transmissao, clique em "Gravar".
 O programa grava para o ficheiro indicado, com webcam, microfone e alertas,
 sem Stream Key e sem ligar ao Facebook. Use "Parar" para fechar o ficheiro.

 -----------------------------------------------------------------------------
 ATALHOS GLOBAIS
 -----------------------------------------------------------------------------
     F9  -> Iniciar / Parar a Live
     F10 -> Silenciar / Ativar o microfone (Windows + audio enviado)
     F11 -> Disparar um alerta de teste no ecra

  Obs.: alguns jogos/anticheats bloqueiam a captura de teclas. Se nada
  acontecer, executar o programa como Administrador.
===============================================================================
"""

from __future__ import annotations

import base64
from collections import deque
import ctypes
import io
import importlib.util
import json
import logging
from logging.handlers import RotatingFileHandler
import math
import os
import queue
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

import requests

import customtkinter as ctk
from PIL import Image
from tkinter import PhotoImage, filedialog, messagebox

# Bibliotecas opcionais / dependentes do sistema operativo.
# Sao protegidas para que o programa arranque mesmo se faltar alguma e para
# que o utilizador receba uma mensagem clara em vez de um "traceback".
try:
    import keyboard as kb  # atalhos globais (funcionam dentro dos jogos)
except Exception:  # pragma: no cover - depende do sistema
    kb = None

try:
    import pygame  # reproducao dos sons dos alertas
except Exception:  # pragma: no cover
    pygame = None

try:  # apenas Windows
    import winsound  # som de recurso quando nao ha ficheiro de alerta
except Exception:  # pragma: no cover
    winsound = None


# =============================================================================
# CONSTANTES GLOBAIS
# =============================================================================

APP_NAME = "FB Live Streamer"
APP_VERSION = "1.0.0"


def _program_dir() -> str:
    """Pasta do programa: a do .exe quando esta empacotado, a do script senao."""
    if getattr(sys, "frozen", False):
        return os.path.dirname(os.path.abspath(sys.executable))
    return os.path.dirname(os.path.abspath(__file__))


APP_DIR = _program_dir()
CONFIG_FILE = os.path.join(APP_DIR, "config.json")
ALERT_FILE = os.path.join(APP_DIR, "alerta_atual.txt")
# Log persistente ao lado do programa. Roda aos 1 MB e guarda 3 copias.
LOG_FILE = os.path.join(APP_DIR, "fblive.log")
LOG_MAX_BYTES = 1_000_000
LOG_BACKUPS = 3
# Duracao da gravacao de teste do botao "Testar tudo".
SELFTEST_SECONDS = 10
# Espera (em segundos) antes de cada tentativa de reconexao da live.
# Depois destas tentativas, a transmissao para e a interface avisa.
RECONNECT_DELAYS = (2.0, 5.0, 10.0)

# Niveis de audio: barras na janela e aviso de silencio durante a live.
# O pico vem do Windows (0.0 a 1.0). Abaixo de SILENCE_PEAK conta como
# silencio; acima de SOUND_PEAK conta como som. No meio, nao muda nada.
LEVEL_POLL_MS = 300
LEVEL_SOUND_PEAK = 0.03
LEVEL_SILENCE_PEAK = 0.01
LEVEL_SILENCE_SECONDS = 10.0
LEVEL_SILENCE_GAME_SECONDS = 15.0
LEVEL_DB_FLOOR = -60.0
# Volume maximo do mixer (150% = 1.5). Acima disto o audio distorce.
MAX_GAIN = 1.5

# Teste de upload: 3 MB para a Cloudflare e limites em Mbps.
UPLOAD_TEST_URL = "https://speed.cloudflare.com/__up"
UPLOAD_TEST_BYTES = 3_000_000
UPLOAD_TEST_TIMEOUT = 15.0
MIN_UPLOAD_3500 = 4.5
MIN_UPLOAD_2500 = 3.2
UPLOAD_LOW_RES = "720p 30fps (2500 kbps)"

# Foto de teste da webcam, atualizada antes de cada live/gravacao.
WEBCAM_PHOTO_FILE = os.path.join(tempfile.gettempdir(), "fblive_webcam.png")

# Bandeiras de SetThreadExecutionState (Windows).
ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002

RTMP_BASE = "rtmps://live-api-s.facebook.com:443/rtmp/"

# Evita abrir uma janela de consola ao lancar o FFmpeg no Windows.
CREATE_NO_WINDOW = 0x08000000 if os.name == "nt" else 0

# Perfis de video. "gop" = 2 segundos de keyframes (60 fps * 2 = 120).
RESOLUTIONS: Dict[str, Dict[str, int]] = {
    "720p 30fps (2500 kbps)": {"width": 1280, "height": 720, "fps": 30, "bitrate": 2500, "gop": 60, "font": 34},
    "720p 60fps (3500 kbps)": {"width": 1280, "height": 720, "fps": 60, "bitrate": 3500, "gop": 120, "font": 34},
    "1080p 60fps (4500 kbps)": {"width": 1920, "height": 1080, "fps": 60, "bitrate": 4500, "gop": 120, "font": 46},
}
DEFAULT_RESOLUTION = "720p 60fps (3500 kbps)"

# Codificadores disponiveis na interface -> chave interna.
ENCODERS: Dict[str, str] = {
    "NVIDIA NVENC (h264_nvenc)": "nvenc",
    "AMD AMF (h264_amf)": "amf",
    "CPU (libx264)": "x264",
}
DEFAULT_ENCODER = "NVIDIA NVENC (h264_nvenc)"
# Codificador de seguranca quando o escolhido falha no arranque.
CPU_ENCODER = "CPU (libx264)"

# Posicoes possiveis da webcam sobre o video do jogo.
# As expressoes usam W/H (video principal) e w/h (webcam).
FILE_FORMATS: Dict[str, str] = {
    ".mp4": "mp4",
    ".m4v": "mp4",
    ".mov": "mov",
    ".mkv": "matroska",
    ".flv": "flv",
    ".ts": "mpegts",
}

WEBCAM_POSITIONS: Dict[str, Tuple[str, str]] = {
    "Canto Inferior Direito": ("W-w-40", "H-h-40"),
    "Canto Inferior Esquerdo": ("40", "H-h-40"),
    "Canto Superior Direito": ("W-w-40", "40"),
    "Canto Superior Esquerdo": ("40", "40"),
}
DEFAULT_POSITION = "Canto Inferior Direito"

# Configuracao inicial. Todos estes campos sao gravados em config.json.
DEFAULT_CONFIG: Dict[str, Any] = {
    # --- Transmissao ---
    "stream_key": "",
    "mic_device": "",
    "desktop_device": "",
    "mic_volume": 1.0,
    "game_volume": 1.0,
    "webcam_device": "",
    "webcam_enabled": False,
    "webcam_position": DEFAULT_POSITION,
    "resolution": DEFAULT_RESOLUTION,
    "encoder": DEFAULT_ENCODER,
    "monitor_index": 0,
    "ffmpeg_path": "ffmpeg",
    "output_mode": "live",
    "output_file": os.path.join(APP_DIR, "teste_stream.mkv"),
    # --- Alertas & API ---
    "access_token": "",
    "live_video_id": "",
    "page_id": "",
    "graph_version": "v21.0",
    "poll_interval": 3,
    "alert_followers": True,
    "alert_supporters": True,
    "alert_stars": True,
    "alert_engagement": True,
    "alert_sound": "",
    "alert_sound_enabled": True,
    # --- Diversos ---
    "font_path": r"C:\Windows\Fonts\arialbd.ttf",
}

# Bibliotecas que o programa usa, com o nome do pacote no pip.
REQUIRED_MODULES: Dict[str, str] = {
    "customtkinter": "customtkinter",
    "requests": "requests",
    "keyboard": "keyboard",
    "pycaw": "pycaw",
    "pygame": "pygame",
    "comtypes": "comtypes",
    "zmq": "pyzmq",
}

# Nota sobre o banner: a expressao do drawtext usa "not(text_h)" para empurrar
# a caixa para fora do ecra (y negativo) quando o ficheiro de alerta esta
# vazio. Nao tem virgulas, logo nao precisa de escaping dentro do filtro.


# =============================================================================
# UTILITARIOS
# =============================================================================

# ---------------------------------------------------------------------------
# Segredos no config.json (DPAPI do Windows, sem dependencias)
# ---------------------------------------------------------------------------
# A Stream Key e o token ficam como "dpapi:<base64>". Uma config antiga com
# texto simples continua a ser lida e passa a cifrada no proximo "Guardar".
DPAPI_PREFIX = "dpapi:"
SECRET_KEYS = ("stream_key", "access_token")


class _DataBlob(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.c_uint32),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


def _dpapi_protect(data: bytes) -> Optional[bytes]:
    """Cifra bytes para esta conta Windows. None = indisponivel/falhou."""
    if os.name != "nt":
        return None
    try:
        buffer = ctypes.create_string_buffer(data, len(data))
        blob_in = _DataBlob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))
        blob_out = _DataBlob()
        crypt32 = ctypes.windll.crypt32
        crypt32.CryptProtectData.argtypes = [
            ctypes.POINTER(_DataBlob),
            ctypes.c_wchar_p,
            ctypes.POINTER(_DataBlob),
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_uint32,
            ctypes.POINTER(_DataBlob),
        ]
        crypt32.CryptProtectData.restype = ctypes.c_int
        ok = crypt32.CryptProtectData(
            ctypes.byref(blob_in), None, None, None, None, 0x1, ctypes.byref(blob_out)
        )
        if not ok or not blob_out.pbData:
            return None
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(
                ctypes.cast(blob_out.pbData, ctypes.c_void_p)
            )
    except Exception:
        return None


def _dpapi_unprotect(data: bytes) -> Optional[bytes]:
    """Decifra bytes desta conta Windows. None = indisponivel/falhou."""
    if os.name != "nt":
        return None
    try:
        buffer = ctypes.create_string_buffer(data, len(data))
        blob_in = _DataBlob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))
        blob_out = _DataBlob()
        crypt32 = ctypes.windll.crypt32
        crypt32.CryptUnprotectData.argtypes = [
            ctypes.POINTER(_DataBlob),
            ctypes.POINTER(ctypes.c_wchar_p),
            ctypes.POINTER(_DataBlob),
            ctypes.c_void_p,
            ctypes.c_void_p,
            ctypes.c_uint32,
            ctypes.POINTER(_DataBlob),
        ]
        crypt32.CryptUnprotectData.restype = ctypes.c_int
        ok = crypt32.CryptUnprotectData(
            ctypes.byref(blob_in), None, None, None, None, 0x1, ctypes.byref(blob_out)
        )
        if not ok or not blob_out.pbData:
            return None
        try:
            return ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(
                ctypes.cast(blob_out.pbData, ctypes.c_void_p)
            )
    except Exception:
        return None


def protect_secret(value: str) -> str:
    """Cifra um segredo para gravar. Sem DPAPI, devolve o texto como esta."""
    text = str(value or "")
    if not text or text.startswith(DPAPI_PREFIX):
        return text
    encrypted = _dpapi_protect(text.encode("utf-8"))
    if encrypted is None:
        if os.name == "nt":
            logging.getLogger("fblive").warning(
                "[CONFIG] Nao foi possivel cifrar um segredo. Foi guardado em texto simples."
            )
        return text
    return DPAPI_PREFIX + base64.b64encode(encrypted).decode("ascii")


def unprotect_secret(value: str) -> str:
    """Decifra um segredo. Config antiga em texto simples e devolvida como esta."""
    text = str(value or "")
    if not text.startswith(DPAPI_PREFIX):
        return text
    try:
        raw = base64.b64decode(text[len(DPAPI_PREFIX):], validate=True)
    except Exception:
        logging.getLogger("fblive").warning(
            "[CONFIG] Segredo cifrado ilegivel. O campo ficou vazio."
        )
        return ""
    clear = _dpapi_unprotect(raw)
    if clear is None:
        logging.getLogger("fblive").warning(
            "[CONFIG] Nao foi possivel decifrar um segredo (outro utilizador ou PC?). "
            "Volte a colar a Stream Key e o token."
        )
        return ""
    return clear.decode("utf-8", "replace")


def load_config() -> Dict[str, Any]:
    """Le o config.json e junta os valores em falta com a configuracao padrao."""
    cfg = dict(DEFAULT_CONFIG)
    try:
        if os.path.isfile(CONFIG_FILE):
            with open(CONFIG_FILE, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, dict):
                for key in DEFAULT_CONFIG:
                    if key in data:
                        cfg[key] = data[key]
    except Exception:
        # Um config corrompido nunca deve impedir o arranque.
        pass
    # Config antiga (texto simples) passa tal e qual; a cifrada e decifrada.
    for key in SECRET_KEYS:
        if cfg.get(key):
            cfg[key] = unprotect_secret(str(cfg[key]))
    return cfg


def save_config(cfg: Dict[str, Any]) -> bool:
    """Grava a configuracao de forma atomica (ficheiro temporario + replace)."""
    try:
        data = dict(cfg)
        # Cifra so na copia: a app continua com os valores em claro em memoria.
        for key in SECRET_KEYS:
            if data.get(key):
                data[key] = protect_secret(str(data[key]))
        tmp = CONFIG_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, CONFIG_FILE)
        return True
    except Exception:
        return False


def resolve_ffmpeg(cfg: Dict[str, Any]) -> str:
    """Descobre o executavel do FFmpeg: config -> PATH -> pasta do script."""
    configured = str(cfg.get("ffmpeg_path") or "").strip()
    if configured and os.path.isfile(configured):
        return configured

    local = os.path.join(APP_DIR, "ffmpeg.exe")
    if os.path.isfile(local):
        return local

    found = shutil.which("ffmpeg")
    if found:
        return found

    # Ultimo recurso: esperar que o PATH o encontre em tempo de execucao.
    return "ffmpeg"


def file_format(path: str) -> str:
    """Formato do FFmpeg para o ficheiro de teste (pela extensao)."""
    return FILE_FORMATS.get(os.path.splitext(path)[1].lower(), "mp4")


def escape_filter_path(path: str) -> str:
    """Prepara um caminho Windows para uso dentro de um filtro do FFmpeg.

    O FFmpeg usa ":" como separador de opcoes dentro do filtro, por isso o
    ":" do disco (C:) tem de ser escapado.
    """
    normalized = os.path.abspath(path).replace("\\", "/")
    normalized = normalized.replace(":", r"\:")
    normalized = normalized.replace("'", r"\'")
    return normalized


def pick_font(cfg: Dict[str, Any]) -> str:
    """Devolve um ficheiro de fonte existente para o drawtext (suporta UTF-8)."""
    candidates = [
        str(cfg.get("font_path") or "").strip(),
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\segoeuib.ttf",
        r"C:\Windows\Fonts\tahoma.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]
    for candidate in candidates:
        if candidate and os.path.isfile(candidate):
            return candidate
    return candidates[1]


ENCODER_CODECS = {"nvenc": "h264_nvenc", "amf": "h264_amf", "x264": "libx264"}


def check_encoder(encoder_name: str, ffmpeg_exe: str) -> Optional[str]:
    """Codifica 20 frames com o codificador escolhido.

    Devolve None quando funciona, ou uma frase curta com o erro. Testar o
    codificador de verdade e melhor do que ler a lista: o NVENC/AMF podem
    estar compilados e nao existir placa ou driver compativel.
    """
    codec = ENCODER_CODECS.get(ENCODERS.get(encoder_name, "nvenc"), "libx264")
    cmd = [
        ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-y",
        "-f", "lavfi", "-i", "color=c=black:s=1280x720:r=60",
        "-frames:v", "20",
        "-c:v", codec,
        "-b:v", "3500k",
        "-pix_fmt", "yuv420p",
        "-f", "null", "-",
    ]
    try:
        result = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
            timeout=25,
        )
    except Exception as exc:
        return f"o FFmpeg nao arrancou ({exc})"

    if result.returncode == 0:
        return None

    lines = [l.strip() for l in result.stderr.decode("utf-8", "replace").splitlines() if l.strip()]
    detail = ""
    for line in reversed(lines):
        low = line.lower()
        if "error" in low or "cannot" in low or "failed" in low or "not found" in low:
            detail = line
            break
    if not detail and lines:
        detail = lines[-1]
    return detail[-160:] if detail else f"codigo de saida {result.returncode}"


def check_environment(
    ffmpeg_exe: str,
    log: Callable[[str, int], None],
    probe_azmq: Optional[Callable[[], bool]] = None,
    encoder: str = "",
) -> List[str]:
    """Verifica bibliotecas, FFmpeg e o filtro azmq, e escreve tudo na consola.

    O teste do azmq vem de fora (probe_azmq), normalmente do motor, que ja faz
    essa verificacao para o botao do microfone. Assim o mesmo comando do
    FFmpeg nao corre duas vezes.

    Devolve a lista de problemas. Nunca levanta excecoes: a janela tem de
    abrir mesmo quando falta alguma coisa.
    """
    problems: List[str] = []

    # ---- bibliotecas Python ---------------------------------------------
    for module, package in REQUIRED_MODULES.items():
        try:
            found = importlib.util.find_spec(module) is not None
        except Exception:
            found = False
        if not found:
            problems.append(package)
            log(
                f"[AMBIENTE] Falta a biblioteca '{package}' (modulo {module}). "
                "Resolver: py -m pip install -r requirements.txt",
                logging.WARNING,
            )

    # ---- FFmpeg ----------------------------------------------------------
    ffmpeg_ok = False
    try:
        result = subprocess.run(
            [ffmpeg_exe, "-version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=CREATE_NO_WINDOW,
            timeout=15,
        )
        ffmpeg_ok = result.returncode == 0
    except Exception:
        ffmpeg_ok = False
    if not ffmpeg_ok:
        problems.append("ffmpeg")
        log(
            "[AMBIENTE] FFmpeg nao encontrado. Descarregar de "
            "https://www.gyan.dev/ffmpeg/builds/ e adicionar a pasta bin ao PATH "
            "(ou colocar ffmpeg.exe na pasta do script).",
            logging.WARNING,
        )

    # ---- filtro azmq (mute garantido no audio enviado) -------------------
    # Sem pyzmq o teste nem chega a correr; a mensagem da biblioteca basta.
    elif probe_azmq is not None and "pyzmq" not in problems:
        if not probe_azmq():
            problems.append("azmq")
            log(
                "[AMBIENTE] Este FFmpeg nao tem o filtro 'azmq': o F10 nao "
                "garante o mute no audio enviado. Usar o build 'release full' de "
                "https://www.gyan.dev/ffmpeg/builds/",
                logging.WARNING,
            )

    # ---- codificador escolhido (NVENC/AMF/CPU) --------------------------
    if ffmpeg_ok and encoder:
        error = check_encoder(encoder, ffmpeg_exe)
        if error is not None:
            problems.append("encoder")
            log(
                f"[AMBIENTE] O codificador '{encoder}' nao funcionou: {error}. "
                "Escolha 'CPU (libx264)' na aba Transmissao.",
                logging.WARNING,
            )

    # ---- resumo ----------------------------------------------------------
    if problems:
        log(
            f"[AMBIENTE] {len(problems)} problema(s). Corrija o que falta acima; "
            "a janela abre e funciona com limitacoes.",
            logging.WARNING,
        )
    else:
        log("[AMBIENTE] Tudo pronto: bibliotecas, FFmpeg e filtro azmq.")
    return problems


# Problemas que nao sao bibliotecas (nao entram na lista do pip).
NON_LIBRARY_PROBLEMS = ("ffmpeg", "azmq", "encoder")


def format_environment_warning(problems: List[str]) -> str:
    """Frase curta para o rodape com o que falta no sistema."""
    if not problems:
        return ""
    missing_libs = [p for p in problems if p not in NON_LIBRARY_PROBLEMS]
    parts: List[str] = []
    if missing_libs:
        parts.append("bibliotecas: " + ", ".join(missing_libs))
    if "ffmpeg" in problems:
        parts.append("FFmpeg em falta")
    if "azmq" in problems:
        parts.append("FFmpeg sem azmq (mute)")
    if "encoder" in problems:
        parts.append("codificador escolhido sem suporte (use CPU)")
    return "⚠ Ambiente: " + "; ".join(parts) + ". Veja a consola para os comandos."


def format_duration(seconds: float) -> str:
    """Formata segundos em HH:MM:SS para a barra de estado."""
    total = int(max(0, seconds))
    return f"{total // 3600:02d}:{(total % 3600) // 60:02d}:{total % 60:02d}"


# Erros frequentes do FFmpeg: trechos do texto e a frase para o rodape.
# Erros frequentes do FFmpeg: trechos reais do stderr e a frase para o rodape.
FFMPEG_ERROR_HINTS: List[Tuple[Tuple[str, ...], str]] = [
    (
        (
            "device or resource busy",
            "device is being used",
            "being used by another",
            "failed to open video device",
        ),
        "Webcam ou placa de captura ocupada. Feche o programa que a usa e tente outra vez.",
    ),
    (
        (
            "could not find video device",
            "could not enumerate video devices",
            "could not open video device",
            "error opening input",
        ),
        "Não foi possível abrir a webcam, a placa ou o ficheiro. Confirme o dispositivo e o caminho.",
    ),
    (
        ("no space left on device", "not enough space on the disk"),
        "Disco cheio. Liberte espaço e tente outra vez.",
    ),
    (
        ("permission denied", "access is denied"),
        "Sem permissão no dispositivo ou no ficheiro. Feche o programa que o usa ou mude o caminho.",
    ),
    (
        ("unknown encoder", "encoder not found"),
        "Este FFmpeg não tem o codificador pedido. Use o build 'release full'.",
    ),
    (
        (
            "connection refused",
            "network is unreachable",
            "connection reset",
            "broken pipe",
            "could not connect",
            "connection timed out",
        ),
        "Sem ligação ao Facebook. Verifique a internet e a Stream Key.",
    ),
]


def capture_webcam_frame(
    ffmpeg_exe: str, device: str, path: str, timeout: float = 10.0
) -> Tuple[bool, str]:
    """Abre a webcam e grava um frame PNG. Devolve (ok, detalhe do erro)."""
    cmd = [
        ffmpeg_exe, "-hide_banner", "-loglevel", "error", "-y",
        "-f", "dshow", "-rtbufsize", "64M", "-i", f"video={device}",
        "-frames:v", "1", "-pix_fmt", "rgb24", "-update", "1", path,
    ]
    try:
        resultado = subprocess.run(
            cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            creationflags=CREATE_NO_WINDOW,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        return False, f"a webcam não respondeu em {int(timeout)} s"
    except Exception as exc:
        return False, f"o FFmpeg não arrancou ({exc})"
    if (
        resultado.returncode == 0
        and os.path.isfile(path)
        and os.path.getsize(path) > 0
    ):
        return True, ""
    linhas = [
        linha.strip()
        for linha in resultado.stderr.decode("utf-8", "replace").splitlines()
        if linha.strip()
    ]
    return False, (linhas[-1] if linhas else f"codigo {resultado.returncode}")


def webcam_problem_message(detail: str) -> str:
    """Frase curta para o rodape quando a webcam nao abre."""
    dica = explain_ffmpeg_error(detail)
    if dica:
        return dica
    texto = (detail or "").strip()
    if texto:
        return f"Não foi possível abrir a webcam: {texto[:100]}"
    return "Não foi possível abrir a webcam. Veja a consola."


def measure_upload_mbps(
    url: str = UPLOAD_TEST_URL,
    tamanho: int = UPLOAD_TEST_BYTES,
    timeout: float = UPLOAD_TEST_TIMEOUT,
) -> Tuple[Optional[float], bool]:
    """Mede o upload em Mbps.

    Devolve (Mbps, expirou). Mbps None = nao deu para medir (rede/servidor).
    """
    dados = b"\0" * tamanho
    inicio = time.time()
    try:
        resposta = requests.post(url, data=dados, timeout=(5, timeout))
    except requests.Timeout:
        return None, True
    except requests.RequestException:
        return None, False
    if resposta.status_code >= 400:
        return None, False
    segundos = max(0.05, time.time() - inicio)
    return (tamanho * 8 / 1_000_000) / segundos, False


def describe_upload(mbps: Optional[float], expirou: bool) -> Tuple[bool, str]:
    """Frase para o rodape: (aguenta 3500, texto)."""
    mb = UPLOAD_TEST_BYTES // 1_000_000
    if expirou:
        return False, (
            f"Ligação muito lenta: {mb} MB não saíram em "
            f"{int(UPLOAD_TEST_TIMEOUT)} s. Não aguenta os 3500 kbps. "
            f"Use '{UPLOAD_LOW_RES}'."
        )
    if mbps is None:
        return False, (
            "Não foi possível medir o upload. Verifique a internet e tente outra vez."
        )
    if mbps >= MIN_UPLOAD_3500:
        return True, f"Upload: {mbps:.1f} Mbps. A ligação aguenta os 3500 kbps."
    if mbps >= MIN_UPLOAD_2500:
        return False, (
            f"Upload: {mbps:.1f} Mbps. Não aguenta os 3500 kbps. "
            f"Use '{UPLOAD_LOW_RES}'."
        )
    return False, (
        f"Upload: {mbps:.1f} Mbps. Ligação fraca: use '{UPLOAD_LOW_RES}' "
        "e aproxime-se do router."
    )


def explain_ffmpeg_error(line: str) -> str:
    """Traduz um erro do FFmpeg numa frase curta (vazio = sem traducao)."""
    low = (line or "").strip().lower()
    if not low:
        return ""
    # "I/O error" so conta como dispositivo ocupado se falar de video/dshow.
    if "i/o error" in low and any(p in low for p in ("video", "dshow", "device")):
        return "Webcam ou placa de captura ocupada. Feche o programa que a usa e tente outra vez."
    # Falhas do codificador de hardware: a solucao e sempre a CPU.
    if any(p in low for p in ("h264_nvenc", "nvcuda", "h264_amf", "amfrt")) and any(
        p in low for p in ("error", "failed", "cannot", "unable", "unavailable")
    ):
        return "Codificador de hardware indisponível neste PC. Use 'CPU (libx264)'."
    for trechos, frase in FFMPEG_ERROR_HINTS:
        if any(trecho in low for trecho in trechos):
            return frase
    return ""


def format_age(seconds: int) -> str:
    """Idade legivel: 12 s, 1 min 05 s, 1 h 02 min."""
    total = max(0, int(seconds))
    if total < 60:
        return f"{total} s"
    minutos, segundos = divmod(total, 60)
    if minutos < 60:
        return f"{minutos} min {segundos:02d} s"
    horas, minutos = divmod(minutos, 60)
    return f"{horas} h {minutos:02d} min"


def find_free_port() -> int:
    """Pede ao sistema uma porta TCP livre em 127.0.0.1 (para o azmq)."""
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind(("127.0.0.1", 0))
            return int(sock.getsockname()[1])
    except Exception:
        return 5555


# =============================================================================
# BLOQUEIO DA SUSPENSAO DO WINDOWS
# =============================================================================

class SleepBlocker:
    """Impede a suspensao e o desligar do ecra enquanto a live corre.

    Usa SetThreadExecutionState, que e parte do Windows: nao precisa de
    dependencias novas. O pedido fica ligado a thread que o faz, por isso
    acquire() e release() tem de correr na thread principal (Tk).
    """

    def __init__(self, log: Callable[[str, int], None]) -> None:
        self._log = log
        self._active = False
        self._set: Optional[Callable[[int], int]] = None
        if os.name == "nt":
            try:
                function = ctypes.windll.kernel32.SetThreadExecutionState
                function.argtypes = [ctypes.c_uint]
                function.restype = ctypes.c_uint
                self._set = function
            except Exception:
                self._set = None

    @property
    def supported(self) -> bool:
        return self._set is not None

    def acquire(self) -> None:
        """Pede ao Windows para nao suspender nem apagar o ecra."""
        if self._active or self._set is None:
            return
        try:
            flags = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
            if self._set(flags):
                self._active = True
                self._log(
                    "[SISTEMA] Suspensao do Windows bloqueada enquanto isto correr."
                )
            else:
                self._log(
                    "[SISTEMA] Nao foi possivel bloquear a suspensao do Windows.",
                    logging.WARNING,
                )
        except Exception as exc:
            self._log(f"[SISTEMA] Falha ao bloquear a suspensao: {exc}", logging.WARNING)

    def release(self) -> None:
        """Devolve o pedido ao Windows (suspensao volta ao normal)."""
        if not self._active or self._set is None:
            return
        try:
            self._set(ES_CONTINUOUS)
            self._log("[SISTEMA] Suspensao do Windows normal outra vez.")
        except Exception:
            pass
        self._active = False


# =============================================================================
# DETEÇÃO DE DISPOSITIVOS (FFmpeg DirectShow)
# =============================================================================

class DeviceScanner:
    """Lista microfones, saidas de audio e webcams atraves do DirectShow."""

    # Palavras-chave usadas para sugerir automaticamente o audio do sistema.
    SYSTEM_AUDIO_HINTS = (
        "stereo mix", "mixagem", "what u hear", "what you hear", "wave out",
        "virtual audio", "vb-audio", "cable output", "voicemeeter", "loopback",
    )

    @staticmethod
    def list_devices(ffmpeg_exe: str) -> Tuple[List[str], List[str]]:
        """Devolve (audios, videos). Listas vazias em caso de erro."""
        cmd = [ffmpeg_exe, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"]
        try:
            result = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                creationflags=CREATE_NO_WINDOW,
                timeout=25,
            )
            output = result.stdout.decode("utf-8", "replace")
        except FileNotFoundError:
            return [], []
        except Exception:
            return [], []

        audio: List[str] = []
        video: List[str] = []
        pattern = re.compile(r'\[dshow[^\]]*\]\s+"([^"]+)"\s+\((audio|video)\)')
        for line in output.splitlines():
            match = pattern.search(line)
            if not match:
                continue
            name, kind = match.group(1), match.group(2)
            if kind == "audio" and name not in audio:
                audio.append(name)
            elif kind == "video" and name not in video:
                video.append(name)
        return audio, video

    @classmethod
    def guess_system_audio(cls, audio_devices: List[str]) -> str:
        """Tenta adivinhar qual e o "audio do sistema" (Stereo Mix / Virtual Cable)."""
        for device in audio_devices:
            lowered = device.lower()
            if any(hint in lowered for hint in cls.SYSTEM_AUDIO_HINTS):
                return device
        return ""

    @classmethod
    def guess_microphone(cls, audio_devices: List[str]) -> str:
        """Tenta adivinhar o microfone principal."""
        for device in audio_devices:
            lowered = device.lower()
            if "micro" in lowered or "mic " in lowered:
                return device
        return audio_devices[0] if audio_devices else ""


# =============================================================================
# CONTROLO REAL DO MICROFONE (pycaw)
# =============================================================================

class MicController:
    """Silencia/ativa o microfone no Windows via pycaw (IAudioEndpointVolume)."""

    def __init__(self, log: Callable[[str, int], None]) -> None:
        self._log = log
        self._volume = None
        self._initialized = False
        self.muted = False

    # -- inicializacao tardia (evita custo no arranque da interface) ----------
    def _init(self) -> bool:
        if self._initialized:
            return self._volume is not None
        self._initialized = True
        try:
            from ctypes import POINTER, cast

            from comtypes import CLSCTX_ALL
            from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume

            device = None
            try:
                device = AudioUtilities.GetMicrophone()
            except Exception:
                device = None

            if device is None:
                # Recurso: procurar um dispositivo de captura pelo nome.
                for candidate in AudioUtilities.GetAllDevices():
                    name = (candidate.FriendlyName or "").lower()
                    if "micro" in name or "capture" in name:
                        device = candidate
                        break

            if device is None:
                self._log("[MIC] Nenhum microfone encontrado pelo Windows.", logging.WARNING)
                return False

            interface = device.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
            self._volume = cast(interface, POINTER(IAudioEndpointVolume))
            self.muted = bool(self._volume.GetMute())
            self._log(f"[MIC] Controlo de volume ligado ({device.FriendlyName}).")
            return True
        except Exception as exc:
            self._log(f"[MIC] pycaw indisponivel: {exc}", logging.WARNING)
            self._volume = None
            return False

    def get_mute(self) -> bool:
        if not self._init() or self._volume is None:
            return self.muted
        try:
            self.muted = bool(self._volume.GetMute())
        except Exception:
            pass
        return self.muted

    def set_mute(self, mute: bool) -> bool:
        """Aplica o mute no dispositivo real. Devolve o estado resultante."""
        if not self._init() or self._volume is None:
            self.muted = mute
            return self.muted
        try:
            self._volume.SetMute(1 if mute else 0, None)
            self.muted = bool(self._volume.GetMute())
            self._log(f"[MIC] Microfone {'MUTADO' if self.muted else 'ATIVO'}.")
        except Exception as exc:
            self._log(f"[MIC] Falha ao alterar o mute: {exc}", logging.WARNING)
        return self.muted

    def toggle(self) -> bool:
        return self.set_mute(not self.get_mute())


def audio_level_db(peak: Optional[float]) -> Optional[float]:
    """Converte o pico do Windows (0..1) para dB, com um limite de -60 dB."""
    if peak is None:
        return None
    if peak <= 0.0:
        return LEVEL_DB_FLOOR
    return max(LEVEL_DB_FLOOR, 20.0 * math.log10(peak))


def audio_level_percent(peak: Optional[float]) -> float:
    """Escala de -60 dB (0%) a 0 dB (100%), para a barra na interface."""
    db = audio_level_db(peak)
    if db is None:
        return 0.0
    return max(0.0, min(1.0, (db - LEVEL_DB_FLOOR) / -LEVEL_DB_FLOOR))


def audio_gain(cfg: Dict[str, Any], chave: str) -> float:
    """Volume do mixer guardado na config, limitado a 0.0..MAX_GAIN."""
    try:
        valor = float(cfg.get(chave, 1.0))
    except (TypeError, ValueError):
        return 1.0
    return max(0.0, min(MAX_GAIN, valor))


def format_stream_stats(stats: Dict[str, str]) -> Tuple[str, bool]:
    """Formata o relatorio do FFmpeg para o topo da janela.

    Devolve (texto, sobrecarga). O numero de frames descartados so aparece
    quando e maior que zero. O drop_frames conta frames que o FFmpeg deixou
    sair para manter o ritmo; nao conta pacotes perdidos na internet. Um 0 ou
    N/A nao prova que a rede esta boa, por isso nao vira um "0 quedas".
    """
    partes: List[str] = []

    fps = stats.get("fps", "")
    if fps and fps not in ("N/A", "0.00"):
        try:
            partes.append(f"{float(fps):.0f} fps")
        except ValueError:
            pass

    bitrate = stats.get("bitrate", "")
    achado = re.match(r"([\d.]+)kbits/s", bitrate)
    if achado:
        try:
            partes.append(f"{float(achado.group(1)):.0f} kbps")
        except ValueError:
            pass

    velocidade: Optional[float] = None
    achado = re.match(r"([\d.]+)x", stats.get("speed", ""))
    if achado:
        try:
            velocidade = float(achado.group(1))
            partes.append(f"{velocidade:.2f}x")
        except ValueError:
            pass

    try:
        descartados = int(stats.get("drop_frames", ""))
    except (TypeError, ValueError):
        descartados = 0
    if descartados > 0:
        partes.append(f"{descartados} frames descartados")

    sobrecarga = (velocidade is not None and velocidade < 0.95) or descartados > 0
    return "  ·  ".join(partes), sobrecarga


class SilenceWatcher:
    """Deteta quando uma fonte que ja teve som fica em silencio demais.

    So avisa uma vez por episodio. O valor fica em silencio quando esta abaixo
    de LEVEL_SILENCE_PEAK; acima de LEVEL_SOUND_PEAK conta como som. Entre os
    dois, o estado anterior mantem-se, para nao piscar com ruido de fundo.
    """

    def __init__(self, segundos: float) -> None:
        self.segundos = segundos
        self._inicio: Optional[float] = None
        self._ouviu = False
        self._avisou = False
        self.silencioso = False

    def reset(self) -> None:
        self._inicio = None
        self._ouviu = False
        self._avisou = False
        self.silencioso = False

    def update(self, valor: Optional[float], agora: float) -> bool:
        """Devolve True na primeira vez que o silencio passa do limite."""
        if valor is None:
            self._inicio = None
            self.silencioso = False
            return False
        if valor >= LEVEL_SOUND_PEAK:
            self._inicio = None
            self._ouviu = True
            self._avisou = False
            self.silencioso = False
            return False
        if valor > LEVEL_SILENCE_PEAK:
            # Zona morta: nao reinicia o tempo nem confirma silencio.
            return False
        if not self._ouviu:
            # Nunca houve som: pode ser uma fonte desligada de proposito.
            return False
        if self._inicio is None:
            self._inicio = agora
            self.silencioso = False
            return False
        if agora - self._inicio >= self.segundos:
            self.silencioso = True
            if not self._avisou:
                self._avisou = True
                return True
        return False


class AudioLevels:
    """Le os medidores de pico do Windows para o micro e o audio do jogo.

    Usa pycaw (IAudioMeterInformation), o mesmo pacote do mute. Um dispositivo
    que nao for encontrado devolve None: a interface mostra "sem leitura" em
    vez de um zero falso. Fora do Windows nao faz nada.
    """

    def __init__(self, log: Callable[[str, int], None]) -> None:
        self._log = log
        self._names: Tuple[str, str] = ("", "")
        self._meters: List[Any] = [None, None]
        self._avisou_erro = False

    def prepare(self, mic: str, jogo: str) -> None:
        """Abre os medidores quando os dispositivos mudam (resultado em cache)."""
        nomes = (mic.strip(), jogo.strip())
        if nomes == self._names:
            return
        self._names = nomes
        self._meters = [
            self._open(nomes[0], "microfone"),
            self._open(nomes[1], "audio do jogo"),
        ]

    def refresh(self, mic: str, jogo: str) -> None:
        """Le os dispositivos outra vez (usado ao iniciar a live)."""
        self._names = ("", "")
        self.prepare(mic, jogo)

    def _open(self, nome: str, rotulo: str) -> Any:
        if not nome or sys.platform != "win32":
            return None
        try:
            from ctypes import POINTER, cast

            from comtypes import CLSCTX_ALL
            from pycaw.pycaw import AudioUtilities, IAudioMeterInformation
        except Exception as exc:
            if not self._avisou_erro:
                self._log(f"[AUDIO] Medidores indisponiveis: {exc}", logging.WARNING)
                self._avisou_erro = True
            return None

        try:
            alvo = nome.strip().casefold()
            dispositivos = AudioUtilities.GetAllDevices()
            ativos = [d for d in dispositivos if getattr(d, "state", 1) == 1]

            def nome_de(device: Any) -> str:
                try:
                    return (device.FriendlyName or "").strip()
                except Exception:
                    return ""

            escolhido = None
            for lista in (ativos, dispositivos):
                for device in lista:
                    if nome_de(device).casefold() == alvo:
                        escolhido = device
                        break
                if escolhido is not None:
                    break
            if escolhido is None:
                # O nome do DirectShow pode ter um sufixo ou perder o prefixo.
                for device in ativos:
                    amigo = nome_de(device).casefold()
                    if amigo and (alvo in amigo or amigo in alvo):
                        escolhido = device
                        break
            if escolhido is None:
                self._log(
                    f"[AUDIO] Sem medidor para {rotulo}: '{nome}' nao encontrado.",
                    logging.WARNING,
                )
                return None
            dev = getattr(escolhido, "_dev", escolhido)
            interface = dev.Activate(IAudioMeterInformation._iid_, CLSCTX_ALL, None)
            self._log(f"[AUDIO] Medidor de {rotulo} ligado ({nome_de(escolhido)}).")
            return cast(interface, POINTER(IAudioMeterInformation))
        except Exception as exc:
            self._log(f"[AUDIO] Falha ao abrir o medidor de {rotulo}: {exc}", logging.WARNING)
            return None

    def read(self) -> Tuple[Optional[float], Optional[float]]:
        valores: List[Optional[float]] = []
        for meter in self._meters:
            if meter is None:
                valores.append(None)
                continue
            try:
                valores.append(max(0.0, min(1.0, float(meter.GetPeakValue()))))
            except Exception:
                valores.append(None)
        return valores[0], valores[1]


# =============================================================================
# SONS DOS ALERTAS
# =============================================================================

class SoundPlayer:
    """Toca o ficheiro de alerta. pygame -> playsound -> beep do Windows."""

    def __init__(self, log: Callable[[str, int], None]) -> None:
        self._log = log
        self._lock = threading.Lock()
        self._pygame_ready = False

    def _ensure_pygame(self) -> bool:
        if self._pygame_ready:
            return True
        if pygame is None:
            return False
        try:
            pygame.mixer.init(frequency=44100, size=-16, channels=2, buffer=512)
            self._pygame_ready = True
            return True
        except Exception as exc:
            self._log(f"[SOM] pygame.mixer indisponivel: {exc}", logging.WARNING)
            return False

    def play(self, path: str) -> None:
        path = (path or "").strip()
        with self._lock:
            if path and os.path.isfile(path) and self._ensure_pygame():
                try:
                    pygame.mixer.music.load(path)
                    pygame.mixer.music.play()
                    return
                except Exception as exc:
                    self._log(f"[SOM] Falha ao tocar '{os.path.basename(path)}': {exc}", logging.WARNING)

            # Recurso: beep curto quando nao existe ficheiro configurado.
            if winsound is not None:
                try:
                    winsound.MessageBeep(winsound.MB_ICONASTERISK)
                except Exception:
                    pass

    def shutdown(self) -> None:
        if self._pygame_ready and pygame is not None:
            try:
                pygame.mixer.music.stop()
                pygame.mixer.quit()
            except Exception:
                pass
        self._pygame_ready = False


# =============================================================================
# GESTOR DE ALERTAS (ficheiro drawtext + som + aviso na interface)
# =============================================================================

class AlertManager:
    """Escreve a mensagem em alerta_atual.txt, toca o som e limpa ao fim de 5s.

    O FFmpeg le este ficheiro em contínuo (drawtext, reload=1). O ficheiro e
    substituido de forma atomica para que a data de modificacao mude sempre,
    o que obriga o FFmpeg a recarregar o conteudo.
    """

    DISPLAY_SECONDS = 5.0

    def __init__(
        self,
        get_config: Callable[[], Dict[str, Any]],
        log: Callable[[str, int], None],
        on_visual: Callable[[str], None],
    ) -> None:
        self._get_config = get_config
        self._log = log
        self._on_visual = on_visual
        self.sound = SoundPlayer(log)
        self._timer: Optional[threading.Timer] = None
        self._lock = threading.RLock()
        self._generation = 0
        self.current_text = ""

    # -- ficheiro lido pelo FFmpeg -------------------------------------------
    def _write_text(self, text: str) -> None:
        try:
            tmp = ALERT_FILE + ".tmp"
            with open(tmp, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(text)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(tmp, ALERT_FILE)
            # Garante que a data de modificacao avanca (reload=1 depende disto).
            now = time.time()
            os.utime(ALERT_FILE, (now, now))
        except Exception as exc:
            self._log(f"[ALERTA] Nao foi possivel escrever o ficheiro: {exc}", logging.ERROR)

    @staticmethod
    def _sanitize(text: str) -> str:
        """Deixa o texto numa linha (o drawtext usa expansion=none)."""
        return " ".join(str(text or "").split())

    def trigger(self, text: str, play_sound: bool = True) -> None:
        """Mostra um alerta. Chamadas repetidas reiniciam a contagem dos 5s."""
        clean = self._sanitize(text)
        if not clean:
            return

        with self._lock:
            # Cada alerta leva um numero. Um temporizador antigo ja nao pode
            # apagar um alerta novo (corrida entre a thread e o timer).
            self._generation += 1
            token = self._generation
            self.current_text = clean
            self._write_text(clean)
            if self._timer is not None:
                self._timer.cancel()
            self._timer = threading.Timer(self.DISPLAY_SECONDS, self._expire, args=(token,))
            self._timer.daemon = True
            self._timer.start()

        cfg = self._get_config()
        if play_sound and cfg.get("alert_sound_enabled", True):
            self.sound.play(str(cfg.get("alert_sound") or ""))

        self._on_visual(clean)
        self._log(f"[ALERTA] {clean}")

    def _expire(self, token: int) -> None:
        """Fecha o banner apenas se ainda for o alerta que criou este timer."""
        with self._lock:
            if token == self._generation:
                self.clear()

    def clear(self) -> None:
        """Apaga o banner (ficheiro vazio => drawtext fica invisivel)."""
        with self._lock:
            self._generation += 1
            if self._timer is not None:
                self._timer.cancel()
                self._timer = None
            if not self.current_text:
                return
            self.current_text = ""
            self._write_text("")

    def shutdown(self) -> None:
        self.clear()
        self.sound.shutdown()
        try:
            if os.path.isfile(ALERT_FILE):
                os.remove(ALERT_FILE)
        except Exception:
            pass


# =============================================================================
# MOTOR DE TRANSMISSAO (FFmpeg)
# =============================================================================

JPEG_SOI = b"\xff\xd8"
JPEG_EOI = b"\xff\xd9"


def extract_jpeg_frames(data: bytes) -> Tuple[List[bytes], bytes]:
    """Separa os JPEG completos de um fluxo MJPEG. Devolve (frames, resto)."""
    frames: List[bytes] = []
    buffer = data
    while True:
        inicio = buffer.find(JPEG_SOI)
        if inicio < 0:
            return frames, b""
        fim = buffer.find(JPEG_EOI, inicio + 2)
        if fim < 0:
            return frames, buffer[inicio:]
        frames.append(buffer[inicio : fim + 2])
        buffer = buffer[fim + 2 :]


def build_ffmpeg_command(
    cfg: Dict[str, Any],
    alert_file: str,
    font_path: str,
    ffmpeg_exe: str,
    use_ddagrab: bool,
    zmq_port: Optional[int] = None,
    preview: bool = False,
    desktop_zmq_port: Optional[int] = None,
) -> List[str]:
    """Constroi a linha de comandos completa do FFmpeg.

    Entradas:
        video do jogo (ddagrab ou gdigrab) + microfone + audio do sistema
        + webcam (opcional)
    Filtros:
        overlay da webcam (320x180) + drawtext do alerta + amix do audio
    Saida:
        FLV para o servidor RTMPS do Facebook

    Com preview=True, a saida e uma sequencia de JPEG (MJPEG) em stdout, a
    5 fps e 720x405, sem audio. E o mesmo video da live, para ver antes.

    Se zmq_port for indicado, a cadeia do microfone leva "azmq": o Python
    pode entao mudar o volume do microfone dentro do FFmpeg (mute garantido).
    desktop_zmq_port faz o mesmo para o audio do jogo. Os volumes iniciais
    vem de mic_volume/game_volume (0.0 a 1.5).
    """
    res = RESOLUTIONS.get(str(cfg.get("resolution")), RESOLUTIONS[DEFAULT_RESOLUTION])
    width = res["width"]
    height = res["height"]
    fps = res["fps"]
    bitrate = res["bitrate"]
    gop = res["gop"]
    font_size = res["font"]

    mic = str(cfg.get("mic_device") or "").strip()
    desktop = str(cfg.get("desktop_device") or "").strip()
    # Um mesmo dispositivo nao pode ser aberto duas vezes pelo DirectShow:
    # nesse caso o audio do sistema e ignorado.
    if mic and desktop and mic == desktop:
        desktop = ""
    webcam = str(cfg.get("webcam_device") or "").strip()
    webcam_enabled = bool(cfg.get("webcam_enabled")) and bool(webcam)
    monitor_index = int(cfg.get("monitor_index") or 0)

    cmd: List[str] = [
        ffmpeg_exe,
        "-hide_banner",
        "-loglevel", "warning" if preview else "info",
        "-nostats",
        "-y",
    ]
    # Estatisticas ao vivo (como o painel do OBS). O preview usa o stdout para
    # os JPEG, por isso nao pode levar o relatorio de progresso.
    if not preview:
        cmd += ["-progress", "pipe:1"]

    # ------------------------------------------------------------------ video
    filter_parts: List[str] = []
    next_index = 0

    if use_ddagrab:
        # ddagrab: captura rapida pela GPU (Windows 8+). O frame vem do D3D11,
        # por isso e necessario "hwdownload", que e a parte mais lenta do
        # caminho, mas continua a ser mais rapido que o gdigrab.
        filter_parts.append(
            f"ddagrab=output_idx={monitor_index}:framerate={fps}:draw_mouse=1,"
            f"hwdownload,format=bgra,"
            f"scale={width}:{height}:force_original_aspect_ratio=decrease:flags=fast_bilinear,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,"
            f"format=yuv420p[vbase]"
        )
    else:
        # gdigrab: captura classica do ambiente de trabalho (mais lenta).
        cmd += [
            "-f", "gdigrab",
            "-framerate", str(fps),
            "-draw_mouse", "1",
            "-thread_queue_size", "512",
            "-i", "desktop",
        ]
        next_index = 1
        filter_parts.append(
            f"[0:v]scale={width}:{height}:force_original_aspect_ratio=decrease:flags=fast_bilinear,"
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,"
            f"format=yuv420p[vbase]"
        )

    # ------------------------------------------------------------------ audio
    mic_index: Optional[int] = None
    desktop_index: Optional[int] = None
    webcam_index: Optional[int] = None
    silence_index: Optional[int] = None

    # A pre-visualizacao e muda: nao abre microfone nem audio do sistema.
    if not preview:
        if mic:
            cmd += [
                "-f", "dshow",
                "-thread_queue_size", "1024",
                "-audio_buffer_size", "50",
                "-i", f"audio={mic}",
            ]
            mic_index = next_index
            next_index += 1

        if desktop:
            cmd += [
                "-f", "dshow",
                "-thread_queue_size", "1024",
                "-audio_buffer_size", "100",
                "-i", f"audio={desktop}",
            ]
            desktop_index = next_index
            next_index += 1

    # ------------------------------------------------------------------ webcam
    if webcam_enabled:
        cmd += [
            "-f", "dshow",
            "-thread_queue_size", "512",
            "-rtbufsize", "64M",
            "-i", f"video={webcam}",
        ]
        webcam_index = next_index
        next_index += 1

    # Se nao houver nenhuma fonte de audio, cria uma faixa silenciosa para que
    # o Facebook receba sempre um stream com audio.
    if not preview and mic_index is None and desktop_index is None:
        cmd += [
            "-f", "lavfi",
            "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
        ]
        silence_index = next_index
        next_index += 1

    # ------------------------------------------------------- overlay da webcam
    video_label = "[vbase]"
    if webcam_index is not None:
        pos_x, pos_y = WEBCAM_POSITIONS.get(
            str(cfg.get("webcam_position")), WEBCAM_POSITIONS[DEFAULT_POSITION]
        )
        filter_parts.append(
            f"[{webcam_index}:v]fps={fps},scale=320:180:flags=fast_bilinear,setsar=1[webcam]"
        )
        filter_parts.append(
            f"[vbase][webcam]overlay=x={pos_x}:y={pos_y}:shortest=1:eof_action=repeat[vover]"
        )
        video_label = "[vover]"

    # ------------------------------------------------- drawtext (alertas live)
    escaped_alert = escape_filter_path(alert_file)
    escaped_font = escape_filter_path(font_path)
    # y = 56 quando existe texto; y = -644 quando o texto esta vazio.
    # "not(text_h)" evita virgulas dentro da expressao do filtro.
    filter_parts.append(
        f"{video_label}drawtext=textfile='{escaped_alert}':reload=1:expansion=none:"
        f"fontfile='{escaped_font}':fontsize={font_size}:fontcolor=white:"
        f"borderw=2:bordercolor=black@0.9:"
        f"box=1:boxcolor=0x111111@0.62:boxborderw=16:"
        f"x=(w-text_w)/2:y=56-700*not(text_h)[vout]"
    )

    # --------------------------------------------------- mistura do audio
    mic_gain = audio_gain(cfg, "mic_volume")
    game_gain = audio_gain(cfg, "game_volume")

    def audio_chain(
        source: str,
        label: str,
        instancia: str,
        ganho: float,
        porta: Optional[int],
    ) -> str:
        """Cadeia com volume inicial e controlo ao vivo se houver ZMQ.

        O filtro tem um nome (volume@mic / volume@jogo): o Python envia
        comandos para esse nome exato, por isso cada canal muda sozinho.
        """
        chain = (
            f"{source}aresample=44100:async=1,"
            f"volume@{instancia}=volume={ganho:.3f}"
        )
        if porta:
            bs = "\\"  # o ":" do endereco tem de ser escapado 2 vezes
            address = f"tcp{bs * 3}://127.0.0.1{bs * 3}:{porta}"
            chain += f",azmq=bind_address={address}"
        return chain + label

    if not preview:
        afilters: List[str] = []
        if mic_index is not None and desktop_index is not None:
            afilters.append(
                audio_chain(f"[{mic_index}:a]", "[amic]", "mic", mic_gain, zmq_port)
            )
            afilters.append(
                audio_chain(
                    f"[{desktop_index}:a]", "[adesk]", "jogo", game_gain,
                    desktop_zmq_port,
                )
            )
            afilters.append(
                "[amic][adesk]amix=inputs=2:duration=longest:dropout_transition=0:normalize=0[aout]"
            )
        elif mic_index is not None:
            afilters.append(
                audio_chain(f"[{mic_index}:a]", "[aout]", "mic", mic_gain, zmq_port)
            )
        elif desktop_index is not None:
            afilters.append(
                audio_chain(
                    f"[{desktop_index}:a]", "[aout]", "jogo", game_gain,
                    desktop_zmq_port,
                )
            )
        else:
            afilters.append(f"[{silence_index}:a]aresample=44100[aout]")

        filter_parts.extend(afilters)

    if preview:
        # Um JPEG por frame, sem audio, para a janela da app.
        filter_parts.append("[vout]fps=5,scale=720:405[prev]")

    cmd += ["-filter_complex", ";".join(filter_parts)]
    if preview:
        cmd += [
            "-map", "[prev]",
            "-an",
            "-c:v", "mjpeg",
            "-q:v", "6",
            "-f", "image2pipe",
            "-",
        ]
        return cmd
    cmd += ["-map", "[vout]", "-map", "[aout]"]

    # -------------------------------------------------------- codificador
    encoder_key = ENCODERS.get(str(cfg.get("encoder")), "nvenc")
    if encoder_key == "nvenc":
        cmd += [
            "-c:v", "h264_nvenc",
            "-preset", "p5",
            "-tune", "ll",
            "-rc", "cbr",
            "-b:v", f"{bitrate}k",
            "-maxrate", f"{bitrate}k",
            "-bufsize", f"{bitrate * 2}k",
            "-g", str(gop),
            "-keyint_min", str(gop),
            "-sc_threshold", "0",
            "-profile:v", "high",
            "-pix_fmt", "yuv420p",
        ]
    elif encoder_key == "amf":
        cmd += [
            "-c:v", "h264_amf",
            "-quality", "speed",
            "-usage", "lowlatency",
            "-rc", "cbr",
            "-b:v", f"{bitrate}k",
            "-maxrate", f"{bitrate}k",
            "-bufsize", f"{bitrate * 2}k",
            "-g", str(gop),
            "-pix_fmt", "yuv420p",
        ]
    else:
        cmd += [
            "-c:v", "libx264",
            "-preset", "veryfast",
            "-tune", "zerolatency",
            "-profile:v", "high",
            "-b:v", f"{bitrate}k",
            "-maxrate", f"{bitrate}k",
            "-bufsize", f"{bitrate * 2}k",
            "-g", str(gop),
            "-sc_threshold", "0",
            "-pix_fmt", "yuv420p",
        ]

    # ------------------------------------------------------------ audio out
    cmd += ["-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2"]

    # --------------------------------------------------------------- saida
    cmd += ["-max_muxing_queue_size", "1024"]

    if str(cfg.get("output_mode") or "live") == "file":
        # Modo de teste: grava para um ficheiro em vez de enviar ao Facebook.
        path = str(cfg.get("output_file") or "").strip()
        fmt = file_format(path)
        if fmt in ("mp4", "mov"):
            # MP4 normal guarda o indice so no fim: se o processo for morto a
            # forca, o ficheiro nao abre. Fragmentado, o indice vai no inicio e
            # cada fragmento e legivel por si: o que ja foi gravado abre.
            cmd += [
                "-movflags", "+frag_keyframe+empty_moov+default_base_moof",
                "-frag_duration", "1000000",
            ]
        cmd += ["-f", fmt, path]
        return cmd

    # Transmissao RTMPS para o Facebook Live.
    stream_key = str(cfg.get("stream_key") or "").strip()
    cmd += ["-flvflags", "no_duration_filesize", "-f", "flv", RTMP_BASE + stream_key]
    return cmd


class StreamEngine:
    """Lanca e controla o processo FFmpeg que faz a transmissao."""

    def __init__(
        self,
        get_config: Callable[[], Dict[str, Any]],
        log: Callable[[str, int], None],
        on_crash: Optional[Callable[[], None]] = None,
        on_hint: Optional[Callable[[str], None]] = None,
        on_reconnect: Optional[Callable[[str, int, int, float], None]] = None,
    ) -> None:
        self._get_config = get_config
        self._log = log
        self._on_crash = on_crash
        self._on_hint = on_hint
        # Avisa a interface das tentativas: (estado, tentativa, total, espera).
        self._on_reconnect = on_reconnect
        # Ultima frase traduzida: evita repetir e serve de fallback no crash.
        self.last_hint = ""
        self._proc: Optional[subprocess.Popen] = None
        self._lock = threading.RLock()
        # Fica True quando stop() corre: impede um arranque a meio de criar
        # um FFmpeg orfao depois de a janela fechar.
        self._shutting_down = False
        self._ddagrab_ok: Optional[bool] = None
        # Codificador alternativo usado so durante uma tentativa de arranque.
        self._encoder_override = ""
        # Codificador escolhido que falhou no ultimo arranque (vazio = nenhum).
        self.encoder_failed = ""
        # Ultima linha de erro do FFmpeg (usada nos resumos da interface).
        self.last_error = ""
        self.is_running = False
        self.started_at = 0.0
        # Distingue uma paragem pedida pelo utilizador de uma falha do FFmpeg.
        self._stopping = False
        # Mute aplicado dentro do FFmpeg (filtro azmq + volume).
        self._zmq_ok: Optional[bool] = None
        # Um canal por fonte: microfone e jogo. Assim cada volume muda sozinho.
        self._zmq_sock = None
        self._zmq_port = 0
        self._desk_sock = None
        self._desk_port = 0
        # Os comandos de volume passam um de cada vez pelo mesmo socket REQ.
        self._zmq_lock = threading.Lock()
        self.mic_muted = False
        self.mic_gain = 1.0
        self.game_gain = 1.0
        self.stream_mute_supported = False
        self.gain_supported = False
        # Reconexao automatica depois de uma queda da ligacao ao Facebook.
        self.reconnecting = False
        self.reconnect_failed = False
        self.reconnect_attempt = 0
        self.reconnect_total = len(RECONNECT_DELAYS)
        self._reconnect_thread: Optional[threading.Thread] = None
        self._reconnect_cancel = threading.Event()
        # Uma queda durante a tentativa em curso obriga a mais uma tentativa.
        self._reconnect_pending = False
        # Estatisticas do FFmpeg (-progress): fps, bitrate, quedas, speed.
        self._stats: Dict[str, str] = {}
        self.stats_updated = 0.0
        self._stats_lock = threading.Lock()

    # --------------------------------------------------------------- helpers
    def ffmpeg_exe(self) -> str:
        return resolve_ffmpeg(self._get_config())

    def probe_ddagrab(self) -> bool:
        """Testa o filtro ddagrab uma unica vez (resultado fica em cache)."""
        if self._ddagrab_ok is not None:
            return self._ddagrab_ok
        exe = self.ffmpeg_exe()
        cmd = [
            exe, "-hide_banner", "-loglevel", "error",
            "-f", "lavfi",
            "-i", "ddagrab=output_idx=0:framerate=60,hwdownload,format=bgra",
            "-frames:v", "1", "-f", "null", "-",
        ]
        try:
            result = subprocess.run(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
                timeout=20,
            )
            ok = result.returncode == 0
            if not ok:
                detail = result.stderr.decode("utf-8", "replace").strip().splitlines()
                reason = detail[-1] if detail else "erro desconhecido"
                self._log(f"[FFMPEG] ddagrab indisponivel ({reason}). Uso gdigrab.", logging.WARNING)
            else:
                self._log("[FFMPEG] ddagrab disponivel: captura rapida ativa.")
        except FileNotFoundError:
            self._log("[FFMPEG] ffmpeg nao encontrado. Instale o FFmpeg e reinicie.", logging.ERROR)
            ok = False
        except Exception as exc:
            self._log(f"[FFMPEG] Falha ao testar ddagrab: {exc}", logging.WARNING)
            ok = False
        self._ddagrab_ok = ok
        return ok

    def probe_stream_mute(self) -> bool:
        """Verifica se o mute pode ser aplicado dentro do FFmpeg.

        Precisa de duas coisas: a biblioteca "pyzmq" e um FFmpeg compilado com
        o filtro "azmq" (os builds gyan.dev incluem libzmq).
        """
        if self._zmq_ok is not None:
            return self._zmq_ok

        ok = False
        try:
            import zmq

            if not hasattr(zmq, "Context"):
                raise RuntimeError("pyzmq incompleto")
        except Exception:
            self._log(
                "[MIC] pyzmq nao instalado: o mute so pode ser aplicado no Windows.",
                logging.WARNING,
            )
            self._zmq_ok = False
            return False

        try:
            result = subprocess.run(
                [self.ffmpeg_exe(), "-hide_banner", "-h", "filter=azmq"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                creationflags=CREATE_NO_WINDOW,
                timeout=15,
            )
            text = result.stdout.decode("utf-8", "replace")
            ok = result.returncode == 0 and "azmq" in text and "bind_address" in text
            if not ok:
                self._log(
                    "[MIC] Este FFmpeg nao tem o filtro azmq (libzmq). "
                    "O mute so sera aplicado no dispositivo do Windows.",
                    logging.WARNING,
                )
            else:
                self._log("[MIC] Mute do stream disponivel (azmq): o audio enviado sera cortado.")
        except FileNotFoundError:
            self._log("[MIC] ffmpeg nao encontrado para testar o azmq.", logging.WARNING)
            ok = False
        except Exception as exc:
            self._log(f"[MIC] Falha ao testar o azmq: {exc}", logging.WARNING)
            ok = False

        self._zmq_ok = ok
        return ok

    def _open_zmq_socket(self, porta: int) -> Any:
        """Abre um canal REQ para uma porta do azmq (None se falhar)."""
        if not porta:
            return None
        try:
            import zmq

            sock = zmq.Context.instance().socket(zmq.REQ)
            sock.setsockopt(zmq.LINGER, 0)
            sock.setsockopt(zmq.SNDTIMEO, 1200)
            sock.setsockopt(zmq.RCVTIMEO, 1200)
            sock.connect(f"tcp://127.0.0.1:{porta}")
            return sock
        except Exception as exc:
            self._log(f"[AUDIO] Nao foi possivel ligar ao volume: {exc}", logging.WARNING)
            return None

    def _open_zmq(self) -> bool:
        """Liga-se aos filtros azmq do microfone e do audio do jogo."""
        self._zmq_sock = self._open_zmq_socket(self._zmq_port)
        self._desk_sock = self._open_zmq_socket(self._desk_port)
        self.stream_mute_supported = self._zmq_sock is not None
        self.gain_supported = (
            self.stream_mute_supported or self._desk_sock is not None
        )
        return self.gain_supported

    def _close_zmq(self) -> None:
        for atributo in ("_zmq_sock", "_desk_sock"):
            sock = getattr(self, atributo)
            setattr(self, atributo, None)
            if sock is not None:
                try:
                    sock.close(linger=0)
                except Exception:
                    pass
        self.stream_mute_supported = False
        self.gain_supported = False
        self._zmq_port = 0
        self._desk_port = 0

    def _send_volume(self, canal: str, valor: float) -> bool:
        """Envia o volume para o filtro volume@mic ou volume@jogo."""
        sock = self._zmq_sock if canal == "mic" else self._desk_sock
        if not self.is_running or sock is None:
            return False
        try:
            with self._zmq_lock:
                sock.send_string(f"volume@{canal} volume {valor:.3f}")
                reply = sock.recv_string()
        except Exception as exc:
            self._log(
                f"[AUDIO] Sem resposta do FFmpeg ao volume ({canal}): {exc}",
                logging.WARNING,
            )
            return False
        # O FFmpeg responde "0 Success" quando aceita o comando.
        if not str(reply).startswith("0"):
            self._log(
                f"[AUDIO] O FFmpeg recusou o volume ({canal}): {reply}",
                logging.WARNING,
            )
            return False
        return True

    def set_gain(self, canal: str, valor: float) -> bool:
        """Muda o volume de um canal durante a live (0.0 a MAX_GAIN).

        Devolve True quando o FFmpeg confirma. O valor fica guardado mesmo sem
        confirmacao, para ser aplicado no proximo arranque.
        """
        try:
            valor = float(valor)
        except (TypeError, ValueError):
            return False
        valor = max(0.0, min(MAX_GAIN, valor))
        if canal == "mic":
            self.mic_gain = valor
            return self._send_volume("mic", 0.0 if self.mic_muted else valor)
        if canal == "jogo":
            self.game_gain = valor
            return self._send_volume("jogo", valor)
        return False

    def set_stream_mute(self, mute: bool) -> bool:
        """Aplica o mute no audio que vai para a live (dentro do FFmpeg).

        O volume do mixer e mantido: ao ativar a voz outra vez, o microfone
        volta ao valor escolhido, nao a 100%.
        """
        self.mic_muted = bool(mute)
        if not self.is_running or self._zmq_sock is None:
            return False
        if not self._send_volume("mic", 0.0 if mute else self.mic_gain):
            return False
        self._log(f"[MIC] Audio enviado {'MUDO' if mute else 'ATIVO'} (FFmpeg).")
        return True

    # Chaves do relatorio -progress do FFmpeg (uma por linha, sem espacos).
    _STATS_KEYS = {
        "frame", "fps", "bitrate", "total_size", "out_time_us", "out_time_ms",
        "out_time", "dup_frames", "drop_frames", "speed",
    }

    def _parse_progress(self, line: str) -> bool:
        """Guarda uma linha do -progress e impede que va para a consola.

        Devolve True sempre que a linha e do relatorio de progresso, mesmo que
        seja a marcacao final (progress=continue/end).
        """
        if not line or "=" not in line or " " in line:
            return False
        chave, _, valor = line.partition("=")
        if chave != "progress" and chave not in self._STATS_KEYS and not chave.startswith("stream_"):
            return False
        if chave == "progress":
            if valor in ("continue", "end"):
                with self._stats_lock:
                    self.stats_updated = time.time()
            return True
        with self._stats_lock:
            self._stats[chave] = valor
        return True

    def stream_stats(self) -> Dict[str, str]:
        """Copia das ultimas estatisticas (segura entre threads)."""
        with self._stats_lock:
            return dict(self._stats)

    def _should_log(self, line: str) -> bool:
        """Filtra o ruido do FFmpeg antes de chegar a consola."""
        lowered = line.lower()
        if lowered.startswith(("frame=", "size=", "video:", "audio:", "q=")):
            return False
        if "press [q]" in lowered or "built with" in lowered or "configuration:" in lowered:
            return False
        return bool(line.strip())

    def _read_output(self, proc: subprocess.Popen) -> None:
        """Thread que le o stderr do FFmpeg e envia tudo para a consola."""
        try:
            if proc.stdout is None:
                return
            for raw in iter(proc.stdout.readline, b""):
                line = raw.decode("utf-8", "replace").rstrip()
                if self._parse_progress(line):
                    continue
                low = line.lower()
                if any(p in low for p in ("error", "cannot", "failed", "not found")):
                    self.last_error = line[-160:]
                # Traduz o erro para uma frase curta na interface (uma vez).
                dica = explain_ffmpeg_error(line)
                if dica and dica != self.last_hint:
                    self.last_hint = dica
                    if self._on_hint is not None:
                        try:
                            self._on_hint(dica)
                        except Exception:
                            pass
                if not self._should_log(line):
                    continue
                level = logging.ERROR if ("error" in line.lower() or "[fatal]" in line.lower()) else logging.INFO
                self._log(f"[FFMPEG] {line}", level)
        except Exception:
            pass
        finally:
            # O processo pode ainda nao ter sido recolhido pelo sistema quando o
            # pipe fecha: wait() com limite garante um codigo de saida fiavel.
            try:
                code = proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                code = None
            if code is not None and self.is_running and not self._stopping:
                # O FFmpeg morreu sozinho (rede, encoder, dispositivo): nao e
                # uma paragem normal, por isso e preciso limpar tudo.
                self._handle_unexpected_exit(code, proc)

    def _handle_unexpected_exit(self, code: int, proc: Optional[subprocess.Popen] = None) -> None:
        """Trata a morte inesperada do FFmpeg a meio da transmissao.

        Numa live, tenta reconectar algumas vezes antes de avisar a aplicacao
        de que a transmissao acabou. Numa gravacao para ficheiro nao ha o que
        reconectar: o ficheiro fica como esta.
        """
        with self._lock:
            self._proc = None
            self.is_running = False
            inicio = self.started_at
            self.started_at = 0.0
        # Sem FFmpeg nao ha mute no stream possivel.
        self._close_zmq()
        # O processo ja morreu: fechar os pipes liberta os handles do Windows.
        if proc is not None:
            for stream in (proc.stdin, proc.stdout):
                try:
                    if stream is not None:
                        stream.close()
                except Exception:
                    pass

        if str(self._get_config().get("output_mode") or "live") == "file":
            self._log(
                f"[REC] O FFmpeg terminou sozinho (código {code}). "
                "A gravação parou e o ficheiro pode estar incompleto.",
                logging.ERROR,
            )
            self._crash_notify()
            return

        with self._lock:
            parado = self._stopping or self._shutting_down
            if not parado and self._reconnect_thread is None:
                self.reconnect_failed = False
                self.reconnect_attempt = 0
                self.reconnecting = True
                self._reconnect_pending = False
                self._reconnect_cancel.clear()
                motor = threading.Thread(
                    target=self._reconnect_loop,
                    args=(code, inicio),
                    daemon=True,
                )
                self._reconnect_thread = motor
            else:
                motor = None
                em_curso = self._reconnect_thread is not None

        if parado:
            # A paragem foi pedida: nao e uma falha nem precisa de aviso.
            return
        if motor is not None:
            self._log(
                f"[LIVE] A ligacao caiu (codigo {code}). "
                f"A tentar reconectar ate {self.reconnect_total} vezes...",
                logging.WARNING,
            )
            motor.start()
            return
        if em_curso:
            with self._lock:
                self._reconnect_pending = True
            self._log(
                f"[LIVE] O FFmpeg caiu outra vez (codigo {code}) durante a reconexao.",
                logging.WARNING,
            )
            return

        self._log(
            f"[LIVE] O FFmpeg terminou sozinho (código {code}). "
            "Transmissão parada e monitorização encerrada.",
            logging.ERROR,
        )
        self._crash_notify()

    def _notify_reconnect(self, estado: str, tentativa: int, total: int, espera: float) -> None:
        """Envia o estado da reconexao para a interface (nunca rebenta)."""
        if self._on_reconnect is None:
            return
        try:
            self._on_reconnect(estado, tentativa, total, espera)
        except Exception:
            pass

    def _crash_notify(self) -> None:
        """Avisa a aplicacao de que a transmissao acabou mesmo."""
        self.reconnecting = False
        if self._on_crash is not None:
            try:
                self._on_crash()
            except Exception as exc:
                self._log(f"[LIVE] Erro ao tratar a falha do FFmpeg: {exc}", logging.ERROR)

    def _reconnect_loop(self, code: int, inicio: float) -> None:
        """Tenta voltar a ligar a live depois de uma queda.

        Espera entre tentativas para nao martelar o servidor. Se o utilizador
        carregar em Parar, o evento de cancelamento acaba o ciclo depressa.
        """
        total = self.reconnect_total
        try:
            for tentativa, espera in enumerate(RECONNECT_DELAYS, start=1):
                with self._lock:
                    if self._shutting_down or self._stopping:
                        return
                self.reconnect_attempt = tentativa
                self._notify_reconnect("waiting", tentativa, total, espera)
                self._log(
                    f"[LIVE] Reconexao {tentativa} de {total} em {espera:.0f} s.",
                    logging.WARNING,
                )
                if self._reconnect_cancel.wait(espera):
                    return
                with self._lock:
                    if self._shutting_down or self._stopping:
                        return
                self._notify_reconnect("connecting", tentativa, total, 0.0)
                # Limpa a queda da tentativa anterior antes de arrancar outra.
                self._reconnect_pending = False
                try:
                    ok = self.start(reconnect=True)
                except Exception as exc:
                    self._log(f"[LIVE] Erro ao reconectar: {exc}", logging.ERROR)
                    ok = False
                if ok and self.is_running and not self._reconnect_pending:
                    # A sessao e a mesma: o cronometro nao volta a zero.
                    if inicio:
                        self.started_at = inicio
                    self.reconnect_failed = False
                    self._log(
                        f"[LIVE] Ligacao restabelecida na tentativa {tentativa} de {total}.",
                        logging.WARNING,
                    )
                    self._notify_reconnect("ok", tentativa, total, 0.0)
                    return
                self._log(
                    f"[LIVE] Tentativa {tentativa} de {total} sem sucesso.",
                    logging.WARNING,
                )

            self.reconnect_failed = True
            self._log(
                f"[LIVE] Nao foi possivel reconectar apos {total} tentativas. "
                "A transmissao parou.",
                logging.ERROR,
            )
            self._notify_reconnect("failed", total, total, 0.0)
            self._crash_notify()
        finally:
            with self._lock:
                self._reconnect_thread = None
                self.reconnecting = False

    # ---------------------------------------------------------------- start
    def start(self, reconnect: bool = False) -> bool:
        """Arranca a live. Tenta ddagrab e, se falhar, cai para gdigrab.

        reconnect=True vem da reconexao automatica: nao reativa um arranque
        que o utilizador ja mandou parar.
        """
        if self.is_running:
            self._log("[LIVE] Ja existe uma transmissao ativa.", logging.WARNING)
            return True
        with self._lock:
            if reconnect:
                if self._shutting_down or self._stopping:
                    return False
            else:
                self._shutting_down = False
                # Uma live nova nao herda o aviso da reconexao anterior.
                self.reconnect_failed = False
        self.encoder_failed = ""
        self.last_error = ""
        self.last_hint = ""
        with self._stats_lock:
            self._stats.clear()
            self.stats_updated = 0.0

        cfg = self._get_config()
        # Volumes do mixer: o valor atual da interface manda no arranque.
        self.mic_gain = audio_gain(cfg, "mic_volume")
        self.game_gain = audio_gain(cfg, "game_volume")
        file_mode = str(cfg.get("output_mode") or "live") == "file"
        if file_mode:
            path = str(cfg.get("output_file") or "").strip()
            if not path:
                self._log("[REC] Escolha o ficheiro de gravacao na aba Transmissao.", logging.ERROR)
                return False
            if os.path.exists(path):
                self._log(
                    f"[REC] O ficheiro ja existe e sera substituido: {path}",
                    logging.WARNING,
                )
        elif not str(cfg.get("stream_key") or "").strip():
            self._log("[LIVE] Stream Key em falta. Preencha na aba Transmissao.", logging.ERROR)
            return False
        if not str(cfg.get("mic_device") or "").strip() and not str(cfg.get("desktop_device") or "").strip():
            self._log("[LIVE] Sem audio: sera enviada uma faixa silenciosa.", logging.WARNING)
        if bool(cfg.get("webcam_enabled")) and not str(cfg.get("webcam_device") or "").strip():
            self._log("[LIVE] Webcam ativada mas nenhuma camara selecionada.", logging.WARNING)

        # O filtro drawtext abre o ficheiro no arranque: tem de existir e estar
        # vazio para nao mostrar um alerta antigo.
        try:
            with open(ALERT_FILE, "w", encoding="utf-8", newline="\n") as fh:
                fh.write("")
        except Exception as exc:
            self._log(
                f"[LIVE] Nao foi possivel preparar {os.path.basename(ALERT_FILE)}: {exc}",
                logging.ERROR,
            )

        font_path = pick_font(cfg)
        if not os.path.isfile(font_path):
            self._log(
                "[LIVE] Nenhuma fonte TTF encontrada: o banner pode falhar.",
                logging.WARNING,
            )

        # Mute garantido: escolhe a porta do azmq antes de montar o comando.
        use_zmq = self.probe_stream_mute()
        tem_mic = bool(str(cfg.get("mic_device") or "").strip())
        tem_jogo = bool(str(cfg.get("desktop_device") or "").strip())
        if tem_mic and tem_jogo and cfg.get("mic_device") == cfg.get("desktop_device"):
            tem_jogo = False
        self._zmq_port = find_free_port() if (use_zmq and tem_mic) else 0
        self._desk_port = find_free_port() if (use_zmq and tem_jogo) else 0

        attempts: List[bool] = []
        if self.probe_ddagrab():
            attempts = [True, False]  # fallback automatico
        else:
            attempts = [False]

        # Se o codificador escolhido for de hardware e falhar, tenta a CPU
        # uma vez. O NVENC/AMF podem estar compilados e nao funcionar neste PC.
        escolhido = str(cfg.get("encoder") or DEFAULT_ENCODER)
        if escolhido not in ENCODERS:
            escolhido = DEFAULT_ENCODER
        tentativas = [escolhido]
        if ENCODERS.get(escolhido) in ("nvenc", "amf"):
            tentativas.append(CPU_ENCODER)

        try:
            for codificador in tentativas:
                self._encoder_override = "" if codificador == escolhido else codificador
                if codificador != escolhido:
                    self._log(
                        f"[FFMPEG] O arranque com '{escolhido}' falhou. "
                        f"A tentar '{CPU_ENCODER}'.",
                        logging.WARNING,
                    )
                for indice, use_ddagrab in enumerate(attempts):
                    if self._spawn(use_ddagrab, font_path, use_zmq):
                        if codificador != escolhido:
                            self.encoder_failed = escolhido
                            self._log(
                                f"[FFMPEG] A usar '{codificador}' porque "
                                f"'{escolhido}' nao funcionou neste PC.",
                                logging.WARNING,
                            )
                        return True
                    if indice < len(attempts) - 1:
                        self._log(
                            "[FFMPEG] A tentar outro metodo de captura...",
                            logging.WARNING,
                        )

            self.is_running = False
            return False
        finally:
            self._encoder_override = ""

    def _config_for_spawn(self) -> Dict[str, Any]:
        """Copia da config para o arranque, com o codificador da tentativa."""
        cfg = self._get_config()
        if self._encoder_override:
            cfg = dict(cfg)
            cfg["encoder"] = self._encoder_override
        return cfg

    def _spawn(self, use_ddagrab: bool, font_path: str, use_zmq: bool = False) -> bool:
        cfg = self._config_for_spawn()
        # Se a janela fechou durante o teste de captura, nao lancar o FFmpeg:
        # ficaria um processo orfao a segurar o ficheiro de gravacao.
        with self._lock:
            if self._shutting_down:
                self._log(
                    "[LIVE] Arranque cancelado: a aplicação está a fechar.",
                    logging.WARNING,
                )
                return False
        exe = self.ffmpeg_exe()
        cmd = build_ffmpeg_command(
            cfg, ALERT_FILE, font_path, exe, use_ddagrab,
            self._zmq_port if use_zmq else None,
            desktop_zmq_port=self._desk_port if use_zmq else None,
        )

        self._log(f"[FFMPEG] Captura: {'ddagrab' if use_ddagrab else 'gdigrab'}")
        # A Stream Key nao deve aparecer na consola.
        safe_cmd = [part if not part.startswith(RTMP_BASE) else RTMP_BASE + "***" for part in cmd]
        self._log("[FFMPEG] " + " ".join(safe_cmd))

        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                creationflags=CREATE_NO_WINDOW,
            )
        except FileNotFoundError:
            self._log("[FFMPEG] Executavel nao encontrado. Verifique o FFmpeg/PATH.", logging.ERROR)
            return False
        except Exception as exc:
            self._log(f"[FFMPEG] Erro ao iniciar: {exc}", logging.ERROR)
            return False

        with self._lock:
            cancelled = self._shutting_down
            if not cancelled:
                self._proc = proc
        if cancelled:
            self._log("[LIVE] Arranque cancelado: a aplicação está a fechar.", logging.WARNING)
            self._stop_proc(proc)
            return False

        threading.Thread(target=self._read_output, args=(proc,), daemon=True).start()

        # Espera de arranque: se o processo morrer em 6s, o comando esta errado.
        deadline = time.time() + 6.0
        while time.time() < deadline:
            if proc.poll() is not None:
                code = proc.returncode
                self._stop_proc(proc)
                self._log(f"[FFMPEG] Arranque falhou (codigo {code}).", logging.ERROR)
                return False
            time.sleep(0.25)

        with self._lock:
            if self._shutting_down:
                self._proc = None
                cancelled = True
            else:
                self.is_running = True
                self.started_at = time.time()
                cancelled = False
        if cancelled:
            self._log("[LIVE] Arranque cancelado: a aplicação está a fechar.", logging.WARNING)
            self._stop_proc(proc)
            return False

        # Liga o controlo de audio do FFmpeg e reaplica o estado do microfone
        # (a live pode comecar ja com o mic silenciado).
        if use_zmq and (self._zmq_port or self._desk_port):
            if self._open_zmq():
                if self._zmq_sock is not None:
                    if not self.set_stream_mute(self.mic_muted):
                        self._log(
                            "[MIC] Mute do stream nao confirmado no arranque.",
                            logging.WARNING,
                        )
                else:
                    self._log(
                        "[MIC] Sem controlo de mute no FFmpeg: o F10 so silencia o Windows.",
                        logging.WARNING,
                    )
                if self._desk_sock is not None:
                    # Repoe o volume do jogo escolhido antes da queda/arranque.
                    self.set_gain("jogo", self.game_gain)
            else:
                self._log(
                    "[MIC] Sem controlo de mute/volume no FFmpeg: os volumes so "
                    "ficam guardados para o proximo inicio.",
                    logging.WARNING,
                )

        if str(cfg.get("output_mode") or "live") == "file":
            self._log(f"[REC] A gravar para: {cfg.get('output_file')}")
            self._log("[REC] Use 'Parar' para fechar o ficheiro.")
        else:
            self._log("[LIVE] Transmissao iniciada. Aguarde alguns segundos no Facebook.")
        return True

    # ---------------------------------------------------------------- stop
    @staticmethod
    def _stop_proc(proc: Optional[subprocess.Popen]) -> None:
        if proc is None or proc.poll() is not None:
            return
        try:
            if proc.stdin is not None:
                proc.stdin.write(b"q")
                proc.stdin.flush()
        except Exception:
            pass
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            try:
                proc.terminate()
                proc.wait(timeout=4)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        finally:
            try:
                if proc.stdin is not None:
                    proc.stdin.close()
            except Exception:
                pass

    def stop(self) -> None:
        """Encerra o FFmpeg de forma limpa (q no stdin) e fecha o canal de audio.

        Tambem cancela uma reconexao em curso, para o utilizador poder desistir.
        """
        file_mode = str(self._get_config().get("output_mode") or "live") == "file"
        self._reconnect_cancel.set()
        with self._lock:
            proc = self._proc
            self._proc = None
            # Marca a paragem como pedida pelo utilizador: a thread de leitura
            # nao deve tratar isto como uma falha.
            self._stopping = True
            self._shutting_down = True
        try:
            if proc is not None:
                self._log(
                    "[REC] A fechar o ficheiro..." if file_mode
                    else "[LIVE] A encerrar o FFmpeg..."
                )
                self._stop_proc(proc)
            self.is_running = False
            self.started_at = 0.0
            self._close_zmq()
            self._log(
                "[REC] Gravacao terminada." if file_mode else "[LIVE] Transmissao parada."
            )
        finally:
            self._stopping = False

    def elapsed(self) -> float:
        return (time.time() - self.started_at) if self.is_running and self.started_at else 0.0

    @property
    def stream_mute_possible(self) -> Optional[bool]:
        """Resultado do teste ao azmq (None = ainda nao testado)."""
        return self._zmq_ok


# =============================================================================
# MONITORIZACAO DA GRAPH API (alertas em tempo real)
# =============================================================================

class GraphMonitor:
    """Thread que consulta a Graph API a cada N segundos e gera alertas.

    Endpoints usados:
        /{live_video_id}/comments    -> comentarios (e deteção de estrelas)
        /{live_video_id}/reactions   -> gostos/reacoes
        /{live_video_id}?fields=shares            -> partilhas
        /{page_id}?fields=followers_count         -> novos seguidores
        /{live_video_id}/stars       -> estrelas (se o token permitir)
        /{page_id}/subscribers       -> apoiantes (se o token permitir)

    Todos os IDs ja processados ficam num "set" para nunca duplicar alertas.
    """

    def __init__(
        self,
        get_config: Callable[[], Dict[str, Any]],
        emit_alert: Callable[[str, str], None],
        log: Callable[[str, int], None],
    ) -> None:
        self._get_config = get_config
        self._emit_alert = emit_alert
        self._log = log
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()

        self._seen_comments: set = set()
        self._seen_reactions: set = set()
        self._seen_stars: set = set()
        self._seen_supporters: set = set()
        self._last_followers: Optional[int] = None
        self._last_shares: Optional[int] = None
        self._page_id: str = ""
        self._broken: set = set()
        self.running = False
        # Estado para a interface: ultima leitura OK, falha de token e erro.
        self.last_ok = 0.0
        self.token_error = False
        self.last_error = ""

    # ------------------------------------------------------------- controlo
    def start(self) -> bool:
        cfg = self._get_config()
        self.last_ok = 0.0
        self.token_error = False
        self.last_error = ""
        if not str(cfg.get("access_token") or "").strip():
            self._log("[API] Access Token vazio: alertas da API desativados.", logging.WARNING)
            return False
        if not str(cfg.get("live_video_id") or "").strip():
            self._log("[API] Live Video ID vazio: alertas da API desativados.", logging.WARNING)
            return False
        if self.running:
            return True

        self._stop_event.clear()
        self._broken.clear()  # permite tentar outra vez com um token novo
        self.running = True
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()
        self._log("[API] Monitorizacao de eventos iniciada (3s).")
        return True

    def stop(self) -> None:
        self._stop_event.set()
        self.running = False
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3)
        self._thread = None

    def _loop(self) -> None:
        # A primeira leitura corre aqui (e nao em start()) para o botao voltar
        # depressa ao normal mesmo com a rede lenta: so marca o que ja existe.
        try:
            self._poll(prime=True)
        except Exception as exc:
            self._log(f"[API] Erro na leitura inicial: {exc}", logging.WARNING)

        while not self._stop_event.is_set():
            interval = max(2, int(self._get_config().get("poll_interval") or 3))
            if self._stop_event.wait(interval):
                break
            try:
                self._poll(prime=False)
            except Exception as exc:
                self._log(f"[API] Erro ao consultar eventos: {exc}", logging.WARNING)

    # ------------------------------------------------------------------ HTTP
    def _get(self, path: str, params: Dict[str, str], endpoint_key: str) -> Optional[dict]:
        cfg = self._get_config()
        token = str(cfg.get("access_token") or "").strip()
        if not token or self._stop_event.is_set():
            return None
        if endpoint_key in self._broken:
            return None

        version = str(cfg.get("graph_version") or "v21.0").strip()
        url = f"https://graph.facebook.com/{version}/{path.lstrip('/')}"
        query = dict(params)
        query["access_token"] = token
        try:
            response = requests.get(url, params=query, timeout=8)
        except requests.RequestException as exc:
            self.last_error = f"Falha de rede ({endpoint_key}): {exc}"
            self._log(f"[API] Falha de rede ({endpoint_key}): {exc}", logging.WARNING)
            return None

        if response.status_code == 200:
            try:
                data = response.json()
            except ValueError:
                self.last_error = "Resposta da API ilegivel."
                return None
            self.last_ok = time.time()
            self.token_error = False
            self.last_error = ""
            return data

        try:
            erro = response.json().get("error", {}) or {}
        except Exception:
            erro = {}
        message = str(erro.get("message") or response.text[:200])
        code = erro.get("code")

        # Tokens expirados da Meta chegam como 400/403 com codigo 190 (ou
        # semelhante), nao como 401. Todos contam como token invalido.
        if response.status_code == 401 or code in (102, 190, 463, 467):
            self.token_error = True
            self.last_error = "Token invalido ou expirado."
            self._log("[API] Token invalido ou expirado. Gere um novo token.", logging.ERROR)
        elif response.status_code in (400, 403, 404):
            # Endpoint inexistente para este token/app: nao repetir o log.
            self._broken.add(endpoint_key)
            self._log(f"[API] {endpoint_key} indisponivel ({response.status_code}): {message}", logging.WARNING)
        else:
            self.last_error = f"{endpoint_key} HTTP {response.status_code}: {message}"
            self._log(f"[API] {endpoint_key} HTTP {response.status_code}: {message}", logging.WARNING)
        return None

    # ----------------------------------------------------------------- poll
    def _poll(self, prime: bool) -> None:
        if self._stop_event.is_set():
            return
        cfg = self._get_config()
        video_id = str(cfg.get("live_video_id") or "").strip()
        if not video_id:
            return

        self._poll_page_id(video_id)
        self._poll_followers(prime)
        self._poll_shares(video_id, prime)
        self._poll_reactions(video_id, prime)
        self._poll_comments(video_id, prime)
        self._poll_stars(video_id, prime)
        self._poll_supporters(prime)

    # -- pagina associada ---------------------------------------------------
    def _poll_page_id(self, video_id: str) -> None:
        cfg = self._get_config()
        configured = str(cfg.get("page_id") or "").strip()
        if configured:
            self._page_id = configured
            return
        if self._page_id:
            return
        data = self._get(video_id, {"fields": "from{id,name}"}, "video_from")
        if data:
            page = data.get("from") or {}
            self._page_id = str(page.get("id") or "")
            if self._page_id:
                self._log(f"[API] Pagina detetada: {page.get('name', self._page_id)}")

    # -- seguidores ---------------------------------------------------------
    def _poll_followers(self, prime: bool) -> None:
        if not bool(self._get_config().get("alert_followers", True)):
            return
        if not self._page_id:
            return
        data = self._get(self._page_id, {"fields": "followers_count"}, "followers")
        if not data or "followers_count" not in data:
            return
        count = int(data.get("followers_count") or 0)
        previous = self._last_followers
        self._last_followers = count
        if prime or previous is None:
            return
        if count > previous:
            diff = count - previous
            text = "Novo seguidor!" if diff == 1 else f"{diff} novos seguidores!"
            self._emit_alert("followers", text)

    # -- partilhas ----------------------------------------------------------
    def _poll_shares(self, video_id: str, prime: bool) -> None:
        if not bool(self._get_config().get("alert_engagement", True)):
            return
        data = self._get(video_id, {"fields": "shares"}, "shares")
        if not data or "shares" not in data:
            return
        count = int((data.get("shares") or {}).get("count") or 0)
        previous = self._last_shares
        self._last_shares = count
        if prime or previous is None:
            return
        if count > previous:
            self._emit_alert("shares", f"Partilhas: {count} (novas: {count - previous})")

    # -- reacoes ------------------------------------------------------------
    def _poll_reactions(self, video_id: str, prime: bool) -> None:
        if not bool(self._get_config().get("alert_engagement", True)):
            return
        data = self._get(
            f"{video_id}/reactions",
            {"fields": "id,type,name", "limit": "50"},
            "reactions",
        )
        if not data:
            return
        for item in data.get("data", []):
            reaction_id = str(item.get("id") or "")
            if not reaction_id or reaction_id in self._seen_reactions:
                continue
            self._seen_reactions.add(reaction_id)
            if prime:
                continue
            name = str(item.get("name") or "Alguem")
            kind = str(item.get("type") or "LIKE")
            self._emit_alert("reactions", f"{name} reagiu ({kind})")

    # -- comentarios (+ estrelas escritas em comentario) --------------------
    def _poll_comments(self, video_id: str, prime: bool) -> None:
        data = self._get(
            f"{video_id}/comments",
            {"fields": "id,from{name},message,created_time", "limit": "50"},
            "comments",
        )
        if not data:
            return
        stars_enabled = bool(self._get_config().get("alert_stars", True))
        for item in data.get("data", []):
            comment_id = str(item.get("id") or "")
            if not comment_id or comment_id in self._seen_comments:
                continue
            self._seen_comments.add(comment_id)
            if prime:
                continue
            author = str((item.get("from") or {}).get("name") or "Alguem")
            message = str(item.get("message") or "").strip()
            if not message:
                continue
            if stars_enabled:
                stars = self._extract_stars(message)
                if stars:
                    self._emit_alert("stars", f"{author} enviou {stars} Estrelas!")
                    continue
            # Comentarios normais apenas vao para o log (nao interrompem a live).
            self._log(f"[API] Comentario de {author}: {message}")

    @staticmethod
    def _extract_stars(message: str) -> int:
        """Extrai a quantidade de estrelas de um comentario (ou 1 por emoji)."""
        lowered = message.lower()
        match = re.search(r"(\d+)\s*(estrela|estrelas|star|stars)", lowered)
        if match:
            return int(match.group(1))
        emoji_count = message.count("\u2b50") + message.count("\U0001f31f")
        return emoji_count

    # -- estrelas via endpoint dedicado --------------------------------------
    def _poll_stars(self, video_id: str, prime: bool) -> None:
        if not bool(self._get_config().get("alert_stars", True)):
            return
        data = self._get(
            f"{video_id}/stars",
            {"fields": "id,from{name},value", "limit": "25"},
            "stars",
        )
        if not data:
            return
        for item in data.get("data", []):
            star_id = str(item.get("id") or "")
            if not star_id or star_id in self._seen_stars:
                continue
            self._seen_stars.add(star_id)
            if prime:
                continue
            author = str((item.get("from") or {}).get("name") or "Alguem")
            amount = int(item.get("value") or 1)
            self._emit_alert("stars", f"{author} enviou {amount} Estrelas!")

    # -- apoiantes / subscricoes --------------------------------------------
    def _poll_supporters(self, prime: bool) -> None:
        if not bool(self._get_config().get("alert_supporters", True)):
            return
        if not self._page_id:
            return
        data = self._get(
            f"{self._page_id}/subscribers",
            {"fields": "id,name", "limit": "25"},
            "supporters",
        )
        if not data:
            return
        for item in data.get("data", []):
            user_id = str(item.get("id") or "")
            if not user_id or user_id in self._seen_supporters:
                continue
            self._seen_supporters.add(user_id)
            if prime:
                continue
            name = str(item.get("name") or "Alguem")
            self._emit_alert("supporters", f"{name} tornou-se apoiante!")


# =============================================================================
# ATALHOS GLOBAIS
# =============================================================================

class HotkeyManager:
    """Regista F9/F10/F11 com a biblioteca keyboard (global, dentro do jogo)."""

    def __init__(
        self,
        log: Callable[[str, int], None],
        on_toggle_live: Callable[[], None],
        on_toggle_mic: Callable[[], None],
        on_test_alert: Callable[[], None],
    ) -> None:
        self._log = log
        self._on_toggle_live = on_toggle_live
        self._on_toggle_mic = on_toggle_mic
        self._on_test_alert = on_test_alert
        self.registered = False

    def register(self) -> bool:
        if kb is None:
            self._log("[ATALHOS] Biblioteca 'keyboard' ausente. pip install keyboard", logging.WARNING)
            return False
        try:
            kb.add_hotkey("f9", self._safe(self._on_toggle_live), suppress=False)
            kb.add_hotkey("f10", self._safe(self._on_toggle_mic), suppress=False)
            kb.add_hotkey("f11", self._safe(self._on_test_alert), suppress=False)
            self.registered = True
            self._log("[ATALHOS] F9 = Live, F10 = Microfone, F11 = Alerta de teste.")
            return True
        except Exception as exc:
            self._log(
                f"[ATALHOS] Sem permissao para atalhos globais: {exc}. Execute como Administrador.",
                logging.WARNING,
            )
            return False

    def _safe(self, callback: Callable[[], None]) -> Callable[[], None]:
        def wrapper() -> None:
            try:
                callback()
            except Exception as exc:
                self._log(f"[ATALHOS] Erro no atalho: {exc}", logging.ERROR)

        return wrapper

    def unregister(self) -> None:
        if kb is not None and self.registered:
            try:
                kb.unhook_all()
            except Exception:
                pass
        self.registered = False


# =============================================================================
# INTERFACE GRAFICA (customtkinter)
# =============================================================================

class FacebookLiveApp(ctk.CTk):
    """Janela principal com as abas Transmissao, Alertas & API e Consola."""

    def __init__(self) -> None:
        super().__init__()

        self._ui_queue: "queue.Queue[Tuple[str, Any]]" = queue.Queue()
        self.config: Dict[str, Any] = load_config()

        # ---- modulos internos ------------------------------------------------
        self.mic = MicController(self.log)
        self.audio_meter = AudioLevels(self.log)
        self.watch_mic = SilenceWatcher(LEVEL_SILENCE_SECONDS)
        self.watch_game = SilenceWatcher(LEVEL_SILENCE_GAME_SECONDS)
        self.alerts = AlertManager(self.get_config, self.log, self._queue_toast)
        self.engine = StreamEngine(
            self.get_config,
            self.log,
            self._engine_crashed,
            self._queue_hint,
            self._queue_reconnect,
        )
        self.monitor = GraphMonitor(self.get_config, self._on_api_alert, self.log)
        self.hotkeys = HotkeyManager(self.log, self._hk_toggle_live, self._hk_toggle_mic, self._hk_test_alert)
        self.sleep_blocker = SleepBlocker(self.log)

        self._console_lines = 0
        self._live_button_busy = False
        # Botao "Testar tudo": corre em segundo plano e bloqueia o Iniciar.
        self._selftest_running = False
        self._selftest_engine: Optional[StreamEngine] = None
        # Fica True entre o inicio e a paragem de uma gravacao para ficheiro.
        self._recording_to_file = False
        # True enquanto a live tenta voltar a ligar sozinha depois de uma queda.
        self._reconnecting = False
        self._closing = False
        # Estado do microfone na interface (fonte unica para o botao/F10).
        self._mic_muted = False
        self._toast_job: Optional[str] = None
        # Imagem da ultima foto de teste (o Tk apaga-a se nao for guardada).
        self.webcam_photo: Optional[Any] = None
        # Pre-visualizacao antes da live: processo FFmpeg proprio (MJPEG).
        self._preview_proc: Optional[subprocess.Popen] = None
        self._preview_lock = threading.Lock()
        self._preview_starting = False
        self._preview_cancelled = False
        self._preview_errors: "deque[str]" = deque(maxlen=20)
        self.preview_photo: Optional[Any] = None
        # Evita repetir o aviso de token invalido a cada segundo.
        self._api_token_warned = False
        # Aviso de codificador sobrecarregado (uma vez por episodio).
        self._stats_warned = False
        self._stats_warn_after = 0.0
        # Aviso de volume sem efeito na live (uma vez por episodio).
        self._gain_warned = False

        self._setup_window()
        self._setup_logging()
        self._build_ui()
        self._apply_config_to_widgets()
        self.log(f"{APP_NAME} v{APP_VERSION} pronto. FFmpeg: {resolve_ffmpeg(self.config)}")

        self.protocol("WM_DELETE_WINDOW", self._on_close)
        self.hotkeys.register()
        self.after(100, self._run_environment_check)
        self.after(200, self._refresh_devices_async)
        self.after(150, self._process_ui_queue)
        self.after(1000, self._tick_status)
        self.after(LEVEL_POLL_MS, self._tick_levels)

    # ------------------------------------------------------------------ setup
    def _setup_window(self) -> None:
        ctk.set_appearance_mode("dark")
        ctk.set_default_color_theme("blue")
        self.title(f"{APP_NAME} v{APP_VERSION}")
        # O mesmo icone do .exe e do instalador, na barra de titulo.
        base = getattr(sys, "_MEIPASS", os.path.dirname(os.path.abspath(__file__)))
        icone = os.path.join(base, "fblive.ico")
        if os.path.isfile(icone):
            try:
                self.iconbitmap(icone)
            except Exception:
                pass
        self.geometry("1080x780")
        self.minsize(980, 700)
        self.configure(fg_color="#101014")

    def _setup_logging(self) -> None:
        self._logger = logging.getLogger("fblive")
        self._logger.setLevel(logging.DEBUG)
        self._logger.handlers.clear()

        class _QueueHandler(logging.Handler):
            def __init__(self, target: "queue.Queue[Tuple[str, Any]]") -> None:
                super().__init__()
                self._target = target

            def emit(self, record: logging.LogRecord) -> None:  # pragma: no cover
                try:
                    self._target.put(("log", (self.format(record), record.levelno)))
                except Exception:
                    pass

        handler = _QueueHandler(self._ui_queue)
        handler.setFormatter(logging.Formatter("%(asctime)s  %(message)s", "%H:%M:%S"))
        self._logger.addHandler(handler)

        # Ficheiro: guarda as mesmas linhas depois de a janela fechar.
        # "delay=True" so cria o ficheiro quando há a primeira mensagem.
        try:
            ficheiro = RotatingFileHandler(
                LOG_FILE,
                maxBytes=LOG_MAX_BYTES,
                backupCount=LOG_BACKUPS,
                encoding="utf-8",
                delay=True,
            )
            ficheiro.setFormatter(
                logging.Formatter(
                    "%(asctime)s  %(levelname)-7s  %(message)s", "%Y-%m-%d %H:%M:%S"
                )
            )
            self._logger.addHandler(ficheiro)
        except Exception:
            # Pasta sem permissao de escrita: a app continua so com a consola.
            pass

    # ---------------------------------------------------------------- helpers
    def get_config(self) -> Dict[str, Any]:
        return self.config

    def log(self, message: str, level: int = logging.INFO) -> None:
        try:
            self._logger.log(level, message)
        except Exception:
            pass

    def _queue_toast(self, text: str) -> None:
        self._ui_queue.put(("toast", text))

    def _queue_hint(self, text: str) -> None:
        """Frase curta sobre um erro do FFmpeg, para o rodape."""
        self._ui_queue.put(("hint", text))

    def _queue_reconnect(self, estado: str, tentativa: int, total: int, espera: float) -> None:
        """Estado da reconexao automatica, para a thread da interface."""
        self._ui_queue.put(("reconnect", (estado, tentativa, total, espera)))

    # -------------------------------------------------------------- construcao
    def _build_ui(self) -> None:
        header = ctk.CTkFrame(self, fg_color="transparent")
        header.pack(fill="x", padx=18, pady=(14, 4))

        ctk.CTkLabel(
            header,
            text="🎮  FB LIVE STREAMER",
            font=ctk.CTkFont(size=22, weight="bold"),
            anchor="w",
        ).pack(side="left")

        self.state_badge = ctk.CTkLabel(
            header,
            text="● PARADO",
            font=ctk.CTkFont(size=14, weight="bold"),
            text_color="#ff5a5a",
        )
        self.state_badge.pack(side="right", padx=(0, 10))

        self.timer_label = ctk.CTkLabel(
            header,
            text="00:00:00",
            font=ctk.CTkFont(size=14),
            text_color="#8a8a95",
        )
        self.timer_label.pack(side="right", padx=(0, 16))

        # Estatisticas da live, como o painel "Estatisticas" do OBS.
        self.stats_label = ctk.CTkLabel(
            header, text="", font=ctk.CTkFont(size=12), text_color="#8a8a95"
        )
        self.stats_label.pack(side="right", padx=(0, 14))

        self.tabs = ctk.CTkTabview(
            self,
            fg_color="#17171d",
            segmented_button_selected_color="#2f6fed",
            segmented_button_selected_hover_color="#3a7bf0",
        )
        self.tabs.pack(fill="both", expand=True, padx=18, pady=(4, 10))

        self.tabs.add("Transmissão")
        self.tabs.add("Pré-visualização")
        self.tabs.add("Alertas & API")
        self.tabs.add("Consola/Logs")

        self._build_tab_stream(self.tabs.tab("Transmissão"))
        self._build_tab_preview(self.tabs.tab("Pré-visualização"))
        self._build_tab_alerts(self.tabs.tab("Alertas & API"))
        self._build_tab_console(self.tabs.tab("Consola/Logs"))

        # ---- banner de alerta (aviso visual dentro da propria app) ----------
        self.toast = ctk.CTkFrame(self, fg_color="#2f6fed", corner_radius=12)
        self.toast_label = ctk.CTkLabel(
            self.toast,
            text="",
            font=ctk.CTkFont(size=18, weight="bold"),
            text_color="#ffffff",
        )
        self.toast_label.pack(padx=24, pady=12)

        # ---- barra de estado inferior ---------------------------------------
        footer = ctk.CTkFrame(self, fg_color="transparent")
        footer.pack(fill="x", padx=18, pady=(0, 10))

        # Aviso de ambiente: so aparece quando falta algo, e fica visivel sem
        # ser preciso abrir a consola.
        self.env_label = ctk.CTkLabel(
            footer,
            text="",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#ffb02e",
            anchor="w",
            justify="left",
            wraplength=920,
        )

        self._footer_row = ctk.CTkFrame(footer, fg_color="transparent")
        self._footer_row.pack(fill="x")
        self.footer_label = ctk.CTkLabel(
            self._footer_row,
            text="Pronto.",
            font=ctk.CTkFont(size=12),
            text_color="#8a8a95",
            anchor="w",
        )
        self.footer_label.pack(side="left")
        self.mic_footer = ctk.CTkLabel(
            self._footer_row,
            text="MIC: --",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#8a8a95",
        )
        self.mic_footer.pack(side="right")

    # ----------------------------------------------------- aba Transmissao
    def _build_tab_stream(self, parent: ctk.CTkFrame) -> None:
        parent.grid_columnconfigure(0, weight=1)
        parent.grid_columnconfigure(1, weight=1)

        # ---------------- coluna esquerda: stream key e dispositivos ---------
        left = ctk.CTkScrollableFrame(parent, fg_color="transparent")
        left.grid(row=0, column=0, sticky="nsew", padx=(4, 8), pady=4)
        left.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(left, text="Stream Key do Facebook", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=0, column=0, sticky="w", pady=(2, 2)
        )
        key_row = ctk.CTkFrame(left, fg_color="transparent")
        key_row.grid(row=1, column=0, sticky="ew")
        key_row.grid_columnconfigure(0, weight=1)

        self.entry_stream_key = ctk.CTkEntry(key_row, placeholder_text="FB-xxxx-xxxx-xxxx", show="●")
        self.entry_stream_key.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        self.btn_show_key = ctk.CTkButton(key_row, text="👁", width=40, command=self._toggle_key_visibility)
        self.btn_show_key.grid(row=0, column=1)

        save_row = ctk.CTkFrame(left, fg_color="transparent")
        save_row.grid(row=2, column=0, sticky="ew", pady=(6, 14))
        ctk.CTkButton(save_row, text="Guardar config", width=130, command=self._save_config_clicked).pack(
            side="left"
        )
        ctk.CTkButton(save_row, text="Recarregar", width=110, fg_color="#33333d", hover_color="#3d3d49",
                      command=self._reload_config_clicked).pack(side="left", padx=(8, 0))

        # ---------------- dispositivos ---------------------------------------
        ctk.CTkLabel(left, text="Microfone", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=3, column=0, sticky="w", pady=(4, 2)
        )
        self.combo_mic = ctk.CTkOptionMenu(left, values=["(nenhum)"], dynamic_resizing=False)
        self.combo_mic.grid(row=4, column=0, sticky="ew")

        ctk.CTkLabel(left, text="Áudio do sistema / Desktop", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=5, column=0, sticky="w", pady=(12, 2)
        )
        self.combo_desktop = ctk.CTkOptionMenu(left, values=["(nenhum)"], dynamic_resizing=False)
        self.combo_desktop.grid(row=6, column=0, sticky="ew")
        ctk.CTkLabel(
            left,
            text=(
                "Nota: o Windows costuma expor o som do PC como \"Stereo Mix\" (Mixagem estéreo)\n"
                "ou \"CABLE Output (VB-Audio Virtual Cable)\". Ative o Stereo Mix em:\n"
                "Painel de Controlo > Som > Gravação > clique direito > Mostrar dispositivos\n"
                "desativados. Se não existir, instale o VB-Audio Virtual Cable."
            ),
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
            justify="left",
            anchor="w",
            wraplength=440,
        ).grid(row=7, column=0, sticky="ew", pady=(4, 12))

        ctk.CTkLabel(left, text="Webcam", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=8, column=0, sticky="w", pady=(0, 2)
        )
        self.combo_webcam = ctk.CTkOptionMenu(left, values=["(nenhuma)"], dynamic_resizing=False)
        self.combo_webcam.grid(row=9, column=0, sticky="ew")

        self.switch_webcam = ctk.CTkCheckBox(
            left,
            text="Ativar Webcam",
            command=self._on_webcam_toggle,
        )
        self.switch_webcam.grid(row=10, column=0, sticky="w", pady=(10, 6))

        ctk.CTkLabel(left, text="Posição da webcam no ecrã", font=ctk.CTkFont(size=13)).grid(
            row=11, column=0, sticky="w", pady=(2, 2)
        )
        self.combo_position = ctk.CTkOptionMenu(
            left, values=list(WEBCAM_POSITIONS.keys()), dynamic_resizing=False
        )
        self.combo_position.grid(row=12, column=0, sticky="ew")

        ctk.CTkButton(
            left,
            text="🔄  Procurar dispositivos",
            fg_color="#33333d",
            hover_color="#3d3d49",
            command=self._refresh_devices_async,
        ).grid(row=13, column=0, sticky="ew", pady=(14, 4))

        # ---------------- ficheiro para o botao Gravar (teste) ---------------
        ctk.CTkLabel(left, text="Ficheiro de gravação", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=14, column=0, sticky="w", pady=(18, 2)
        )

        out_row = ctk.CTkFrame(left, fg_color="transparent")
        out_row.grid(row=16, column=0, sticky="ew", pady=(8, 4))
        out_row.grid_columnconfigure(0, weight=1)
        self.entry_output_file = ctk.CTkEntry(
            out_row,             placeholder_text=r"C:\Users\...\teste_stream.mkv"
        )
        self.entry_output_file.grid(row=0, column=0, sticky="ew", padx=(0, 6))
        self.btn_output_pick = ctk.CTkButton(
            out_row, text="📁", width=42, command=self._pick_output_file
        )
        self.btn_output_pick.grid(row=0, column=1)

        ctk.CTkLabel(
            left,
            text=(
                "O botão '● Gravar' não precisa de Stream Key nem ligação ao "
                "Facebook. Serve para testar webcam, microfone e alertas (F11)."
            ),
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
            anchor="w",
            wraplength=440,
            justify="left",
        ).grid(row=17, column=0, sticky="ew", pady=(0, 8))

        # ---------------- teste completo (ambiente + 10 s de gravacao) -------
        self.btn_selftest = ctk.CTkButton(
            left,
            text="🧪  Testar tudo (10 s)",
            fg_color="#33333d",
            hover_color="#3d3d49",
            command=self._selftest_clicked,
        )
        self.btn_selftest.grid(row=18, column=0, sticky="ew", pady=(6, 4))

        self.btn_upload = ctk.CTkButton(
            left,
            text="📶  Testar upload",
            fg_color="#33333d",
            hover_color="#3d3d49",
            command=self._upload_test_clicked,
        )
        self.btn_upload.grid(row=19, column=0, sticky="ew", pady=(0, 4))

        ctk.CTkLabel(
            left,
            text="Foto de teste da webcam",
            font=ctk.CTkFont(size=14, weight="bold"),
        ).grid(row=20, column=0, sticky="w", pady=(12, 2))
        self.webcam_photo_label = ctk.CTkLabel(
            left,
            text="A foto aparece aqui ao iniciar a live.",
            height=170,
            fg_color="#15151b",
            corner_radius=10,
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
        )
        self.webcam_photo_label.grid(row=21, column=0, sticky="ew", pady=(0, 10))

        # ---------------- coluna direita: qualidade, encoder, controlos ------
        right = ctk.CTkFrame(parent, fg_color="#1c1c23", corner_radius=14)
        right.grid(row=0, column=1, sticky="nsew", padx=(8, 4), pady=4)
        right.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(right, text="Qualidade", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=0, column=0, sticky="w", padx=18, pady=(18, 4)
        )
        self.combo_resolution = ctk.CTkOptionMenu(
            right, values=list(RESOLUTIONS.keys()), dynamic_resizing=False
        )
        self.combo_resolution.grid(row=1, column=0, sticky="ew", padx=18)

        ctk.CTkLabel(right, text="Codificador de hardware", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=2, column=0, sticky="w", padx=18, pady=(16, 4)
        )
        # Mostra o codificador que esta mesmo a ser usado nesta sessao.
        self.encoder_used_label = ctk.CTkLabel(
            right,
            text="",
            font=ctk.CTkFont(size=11),
            text_color="#8a8a95",
            anchor="e",
        )
        self.encoder_used_label.grid(row=2, column=0, sticky="e", padx=18, pady=(16, 4))
        self.combo_encoder = ctk.CTkOptionMenu(right, values=list(ENCODERS.keys()), dynamic_resizing=False)
        self.combo_encoder.grid(row=3, column=0, sticky="ew", padx=18)

        # ---------------- botao iniciar / parar ------------------------------
        buttons = ctk.CTkFrame(right, fg_color="transparent")
        buttons.grid(row=4, column=0, sticky="ew", padx=18, pady=(24, 8))
        buttons.grid_columnconfigure(0, weight=1)
        buttons.grid_columnconfigure(1, weight=1)

        self.btn_start = ctk.CTkButton(
            buttons,
            text="▶  Iniciar Live",
            height=56,
            font=ctk.CTkFont(size=17, weight="bold"),
            fg_color="#1f9d55",
            hover_color="#25b463",
            command=self._start_live_clicked,
        )
        self.btn_start.grid(row=0, column=0, sticky="ew", padx=(0, 6))

        # Gravar para ficheiro e uma acao separada da live.
        self.btn_record = ctk.CTkButton(
            buttons,
            text="●  Gravar",
            height=56,
            font=ctk.CTkFont(size=17, weight="bold"),
            fg_color="#2f6fed",
            hover_color="#3a7bf0",
            command=self._start_record_clicked,
        )
        self.btn_record.grid(row=0, column=1, sticky="ew", padx=(6, 0))

        self.btn_stop = ctk.CTkButton(
            buttons,
            text="■  Parar",
            height=44,
            font=ctk.CTkFont(size=15, weight="bold"),
            fg_color="#b02a2a",
            hover_color="#c73333",
            state="disabled",
            command=self._stop_live_clicked,
        )
        self.btn_stop.grid(
            row=1, column=0, columnspan=2, sticky="ew", pady=(8, 0)
        )

        # ---------------- microfone ------------------------------------------
        mic_box = ctk.CTkFrame(right, fg_color="#15151b", corner_radius=12)
        mic_box.grid(row=5, column=0, sticky="ew", padx=18, pady=(8, 18))
        mic_box.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(mic_box, text="Microfone", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=0, column=0, sticky="w", padx=16, pady=(14, 2)
        )
        self.mic_indicator = ctk.CTkLabel(
            mic_box,
            text="● ATIVO",
            font=ctk.CTkFont(size=13, weight="bold"),
            text_color="#38d17a",
        )
        self.mic_indicator.grid(row=0, column=1, sticky="e", padx=16, pady=(14, 2))

        self.btn_mute = ctk.CTkButton(
            mic_box,
            text="🎙  Mutar Microfone  (F10)",
            height=46,
            fg_color="#2f6fed",
            hover_color="#3a7bf0",
            command=self._toggle_mic_clicked,
        )
        self.btn_mute.grid(row=1, column=0, columnspan=2, sticky="ew", padx=16, pady=(4, 8))

        # Aviso claro sobre o alcance do mute (Windows vs. audio enviado).
        self.mute_mode_label = ctk.CTkLabel(
            mic_box,
            text="Mute no áudio enviado: verifica-se ao iniciar a live.",
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
            justify="left",
            anchor="w",
            wraplength=400,
        )
        self.mute_mode_label.grid(row=2, column=0, columnspan=2, sticky="ew", padx=16, pady=(0, 14))

        # ---------------- niveis de audio e aviso de silencio ----------------
        levels = ctk.CTkFrame(right, fg_color="#15151b", corner_radius=12)
        levels.grid(row=6, column=0, sticky="ew", padx=18, pady=(0, 8))
        levels.grid_columnconfigure(1, weight=1)

        ctk.CTkLabel(
            levels, text="Níveis e volumes", font=ctk.CTkFont(size=14, weight="bold")
        ).grid(row=0, column=0, columnspan=2, sticky="w", padx=16, pady=(12, 2))
        self.level_state = ctk.CTkLabel(
            levels, text="parado", font=ctk.CTkFont(size=11), text_color="#8a8a95"
        )
        self.level_state.grid(row=0, column=2, sticky="e", padx=16, pady=(12, 2))

        def barra_nivel(linha: int, texto: str, chave: str) -> Tuple[Any, Any, Any]:
            """Barra de nivel + slider de volume do mixer (0 a 150%)."""
            ctk.CTkLabel(
                levels, text=texto, font=ctk.CTkFont(size=12), width=104, anchor="w"
            ).grid(row=linha, column=0, sticky="w", padx=(16, 8), pady=2)
            meio = ctk.CTkFrame(levels, fg_color="transparent")
            meio.grid(row=linha, column=1, sticky="ew", pady=1)
            meio.grid_columnconfigure(0, weight=1)
            bar = ctk.CTkProgressBar(meio, height=7, progress_color="#38d17a")
            bar.set(0)
            bar.grid(row=0, column=0, sticky="ew")
            slider = ctk.CTkSlider(
                meio,
                from_=0,
                to=MAX_GAIN,
                number_of_steps=30,
                height=14,
                command=lambda valor, c=chave: self._volume_changed(c, valor),
            )
            slider.set(1.0)
            slider.grid(row=1, column=0, sticky="ew", pady=(1, 0))
            valor = ctk.CTkLabel(
                levels,
                text="100%\n--",
                font=ctk.CTkFont(size=10),
                width=76,
                anchor="e",
                justify="right",
            )
            valor.grid(row=linha, column=2, sticky="e", padx=(8, 16), pady=2)
            return bar, valor, slider

        self.bar_mic, self.val_mic, self.slider_mic = barra_nivel(1, "Microfone", "mic")
        self.bar_game, self.val_game, self.slider_game = barra_nivel(
            2, "Jogo / sistema", "jogo"
        )

        self.level_hint = ctk.CTkLabel(
            levels,
            text="",
            font=ctk.CTkFont(size=11),
            text_color="#ffb02e",
            anchor="w",
            justify="left",
            wraplength=400,
        )
        self.level_hint.grid(
            row=3, column=0, columnspan=3, sticky="ew", padx=16, pady=(2, 10)
        )
        # Sem aviso, a linha fica escondida para a caixa ser mais baixa.
        self.level_hint.grid_remove()

        ctk.CTkLabel(
            right,
            text="Atalhos globais:  F9  Iniciar/Parar  •  F10  Microfone  •  F11  Alerta de teste",
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
        ).grid(row=7, column=0, sticky="w", padx=18, pady=(0, 16))

    # --------------------------------------------- aba Pre-visualizacao
    def _build_tab_preview(self, parent: ctk.CTkFrame) -> None:
        """O mesmo video da live (jogo + webcam), mas sem publicar e sem audio."""
        parent.grid_columnconfigure(0, weight=1)
        parent.grid_rowconfigure(1, weight=1)

        ctk.CTkLabel(
            parent,
            text=(
                "É o mesmo vídeo que vai para a live: jogo, webcam e alerta. "
                "O áudio não toca. A captura é do monitor, por isso a janela da "
                "app também aparece na imagem. Num PC com um só monitor, use a "
                "pré-visualização para confirmar a webcam e o alerta; o jogo "
                "fica por trás da janela. Ao mudar a webcam ou a posição, feche "
                "e abra outra vez."
            ),
            font=ctk.CTkFont(size=12),
            text_color="#9a9aa5",
            anchor="w",
            justify="left",
            wraplength=900,
        ).grid(row=0, column=0, sticky="ew", padx=12, pady=(10, 6))

        self.preview_label = ctk.CTkLabel(
            parent,
            text="Pré-visualização fechada.",
            fg_color="#0d0d12",
            corner_radius=12,
            height=405,
            font=ctk.CTkFont(size=12),
            text_color="#8a8a95",
        )
        self.preview_label.grid(row=1, column=0, sticky="nsew", padx=12, pady=(0, 8))

        controlos = ctk.CTkFrame(parent, fg_color="transparent")
        controlos.grid(row=2, column=0, sticky="ew", padx=12, pady=(0, 10))
        controlos.grid_columnconfigure(1, weight=1)

        self.btn_preview = ctk.CTkButton(
            controlos,
            text="▶  Abrir pré-visualização",
            height=40,
            fg_color="#2f6fed",
            hover_color="#3a7bf0",
            command=self._start_preview_clicked,
        )
        self.btn_preview.grid(row=0, column=0, sticky="w")

        self.preview_status = ctk.CTkLabel(
            controlos,
            text="Parada.",
            font=ctk.CTkFont(size=12),
            text_color="#9a9aa5",
            anchor="e",
        )
        self.preview_status.grid(row=0, column=1, sticky="e")

    # ------------------------------------------------------ aba Alertas & API
    def _build_tab_alerts(self, parent: ctk.CTkFrame) -> None:
        parent.grid_columnconfigure(0, weight=1)
        parent.grid_columnconfigure(1, weight=1)

        left = ctk.CTkFrame(parent, fg_color="transparent")
        left.grid(row=0, column=0, sticky="nsew", padx=(4, 8), pady=4)
        left.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(left, text="Facebook Access Token", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=0, column=0, sticky="w", pady=(2, 2)
        )
        self.entry_token = ctk.CTkEntry(left, placeholder_text="EAA...", show="●")
        self.entry_token.grid(row=1, column=0, sticky="ew")

        ctk.CTkLabel(left, text="Live Video ID", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=2, column=0, sticky="w", pady=(12, 2)
        )
        self.entry_video_id = ctk.CTkEntry(left, placeholder_text="Ex.: 123456789012345")
        self.entry_video_id.grid(row=3, column=0, sticky="ew")

        ctk.CTkLabel(left, text="Page ID (opcional)", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=4, column=0, sticky="w", pady=(12, 2)
        )
        self.entry_page_id = ctk.CTkEntry(left, placeholder_text="Detetado automaticamente se vazio")
        self.entry_page_id.grid(row=5, column=0, sticky="ew")

        ctk.CTkLabel(
            left,
            text=(
                "Obtenha o token em developers.facebook.com/tools/explorer\n"
                "Permissões: pages_read_engagement, pages_read_user_content,\n"
                "read_insights, publish_video."
            ),
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
            justify="left",
            anchor="w",
            wraplength=440,
        ).grid(row=6, column=0, sticky="ew", pady=(6, 14))

        ctk.CTkLabel(left, text="Tipos de alerta", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=7, column=0, sticky="w", pady=(0, 4)
        )
        self.chk_followers = ctk.CTkCheckBox(left, text="Novos Seguidores (Followers)")
        self.chk_followers.grid(row=8, column=0, sticky="w", pady=4)
        self.chk_supporters = ctk.CTkCheckBox(left, text="Subscrições / Apoiantes (Supporters)")
        self.chk_supporters.grid(row=9, column=0, sticky="w", pady=4)
        self.chk_stars = ctk.CTkCheckBox(left, text="Estrelas (Facebook Stars)")
        self.chk_stars.grid(row=10, column=0, sticky="w", pady=4)
        self.chk_engagement = ctk.CTkCheckBox(left, text="Partilhas (Shares) e Gostos/Reações (Likes)")
        self.chk_engagement.grid(row=11, column=0, sticky="w", pady=4)

        # ---------------- coluna direita: som e teste ------------------------
        right = ctk.CTkFrame(parent, fg_color="#1c1c23", corner_radius=14)
        right.grid(row=0, column=1, sticky="nsew", padx=(8, 4), pady=4)
        right.grid_columnconfigure(0, weight=1)

        ctk.CTkLabel(right, text="Som do alerta", font=ctk.CTkFont(size=14, weight="bold")).grid(
            row=0, column=0, sticky="w", padx=18, pady=(18, 4)
        )
        self.entry_sound = ctk.CTkEntry(right, placeholder_text="Nenhum ficheiro selecionado")
        self.entry_sound.grid(row=1, column=0, sticky="ew", padx=18)

        sound_row = ctk.CTkFrame(right, fg_color="transparent")
        sound_row.grid(row=2, column=0, sticky="ew", padx=18, pady=(8, 4))
        ctk.CTkButton(sound_row, text="🎵  Escolher .mp3/.wav", width=170, command=self._pick_sound).pack(
            side="left"
        )
        ctk.CTkButton(sound_row, text="Limpar", width=80, fg_color="#33333d", hover_color="#3d3d49",
                      command=self._clear_sound).pack(side="left", padx=(8, 0))

        self.chk_sound = ctk.CTkCheckBox(right, text="Reproduzir som nos alertas")
        self.chk_sound.grid(row=3, column=0, sticky="w", padx=18, pady=(10, 4))

        ctk.CTkLabel(
            right,
            text="O banner aparece no topo do vídeo durante 5 segundos.",
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
        ).grid(row=4, column=0, sticky="w", padx=18, pady=(2, 14))

        ctk.CTkButton(
            right,
            text="🔔  Testar Alerta  (F11)",
            height=48,
            font=ctk.CTkFont(size=15, weight="bold"),
            fg_color="#8a4bf0",
            hover_color="#9a5cf5",
            command=self._test_alert,
        ).grid(row=5, column=0, sticky="ew", padx=18)

        ctk.CTkLabel(
            right,
            text=(
                "A monitorização usa a Graph API a cada 3 segundos e evita\n"
                "duplicados com IDs guardados em memória. Stars e Apoiantes\n"
                "dependem das permissões do token; se a Meta recusar, o\n"
                "programa deteta as estrelas nos comentários da live."
            ),
            font=ctk.CTkFont(size=11),
            text_color="#9a9aa5",
            justify="left",
            anchor="w",
            wraplength=400,
        ).grid(row=6, column=0, sticky="ew", padx=18, pady=(16, 6))

        # Estado da Graph API: idade da ultima leitura e aviso de token.
        self.api_label = ctk.CTkLabel(
            right,
            text="API: à espera da live.",
            font=ctk.CTkFont(size=12, weight="bold"),
            text_color="#9a9aa5",
            justify="left",
            anchor="w",
            wraplength=400,
        )
        self.api_label.grid(row=7, column=0, sticky="ew", padx=18, pady=(0, 18))

    # ------------------------------------------------------- aba Consola
    def _build_tab_console(self, parent: ctk.CTkFrame) -> None:
        parent.grid_columnconfigure(0, weight=1)
        parent.grid_rowconfigure(0, weight=1)

        self.console = ctk.CTkTextbox(
            parent,
            fg_color="#0c0c10",
            text_color="#d5d5dd",
            font=ctk.CTkFont(family="Consolas", size=12),
            wrap="word",
        )
        self.console.grid(row=0, column=0, sticky="nsew", padx=4, pady=(4, 8))
        self.console.configure(state="disabled")

        # Cores por nivel de log.
        try:
            inner = self.console._textbox  # widget tk interno
            inner.tag_config("erro", foreground="#ff6b6b")
            inner.tag_config("aviso", foreground="#ffc857")
            inner.tag_config("info", foreground="#d5d5dd")
        except Exception:
            pass

        bar = ctk.CTkFrame(parent, fg_color="transparent")
        bar.grid(row=1, column=0, sticky="ew", padx=4, pady=(0, 4))
        ctk.CTkButton(bar, text="Limpar consola", width=130, fg_color="#33333d", hover_color="#3d3d49",
                      command=self._clear_console).pack(side="left")
        ctk.CTkLabel(
            bar,
            text="Copie estas mensagens ao pedir ajuda (a Stream Key fica oculta).",
            font=ctk.CTkFont(size=11),
            text_color="#8a8a95",
        ).pack(side="left", padx=12)

    # =====================================================================
    # CONFIG: leitura/escrita dos widgets
    # =====================================================================
    def _apply_config_to_widgets(self) -> None:
        cfg = self.config
        self.entry_stream_key.delete(0, "end")
        self.entry_stream_key.insert(0, str(cfg.get("stream_key") or ""))
        self.entry_token.delete(0, "end")
        self.entry_token.insert(0, str(cfg.get("access_token") or ""))
        self.entry_video_id.delete(0, "end")
        self.entry_video_id.insert(0, str(cfg.get("live_video_id") or ""))
        self.entry_page_id.delete(0, "end")
        self.entry_page_id.insert(0, str(cfg.get("page_id") or ""))
        self.entry_sound.delete(0, "end")
        self.entry_sound.insert(0, str(cfg.get("alert_sound") or ""))

        self.combo_resolution.set(
            str(cfg.get("resolution")) if cfg.get("resolution") in RESOLUTIONS else DEFAULT_RESOLUTION
        )
        self.combo_encoder.set(
            str(cfg.get("encoder")) if cfg.get("encoder") in ENCODERS else DEFAULT_ENCODER
        )
        self.combo_position.set(
            str(cfg.get("webcam_position"))
            if cfg.get("webcam_position") in WEBCAM_POSITIONS
            else DEFAULT_POSITION
        )
        self.entry_output_file.delete(0, "end")
        self.entry_output_file.insert(0, str(cfg.get("output_file") or ""))
        self.slider_mic.set(audio_gain(cfg, "mic_volume"))
        self.slider_game.set(audio_gain(cfg, "game_volume"))

        if bool(cfg.get("webcam_enabled")):
            self.switch_webcam.select()
        else:
            self.switch_webcam.deselect()

        for widget, key in (
            (self.chk_followers, "alert_followers"),
            (self.chk_supporters, "alert_supporters"),
            (self.chk_stars, "alert_stars"),
            (self.chk_engagement, "alert_engagement"),
            (self.chk_sound, "alert_sound_enabled"),
        ):
            if bool(cfg.get(key, True)):
                widget.select()
            else:
                widget.deselect()

        self._update_live_buttons()

    def _sync_config_from_widgets(self) -> None:
        """Copia o estado dos widgets para self.config (fonte unica de verdade)."""
        self.config["stream_key"] = self.entry_stream_key.get().strip()
        self.config["access_token"] = self.entry_token.get().strip()
        self.config["live_video_id"] = self.entry_video_id.get().strip()
        self.config["page_id"] = self.entry_page_id.get().strip()
        self.config["alert_sound"] = self.entry_sound.get().strip()

        self.config["resolution"] = self.combo_resolution.get()
        self.config["encoder"] = self.combo_encoder.get()
        self.config["webcam_position"] = self.combo_position.get()
        self.config["output_file"] = self.entry_output_file.get().strip()

        self.config["webcam_enabled"] = bool(self.switch_webcam.get())
        self.config["webcam_device"] = "" if self.combo_webcam.get() == "(nenhuma)" else self.combo_webcam.get()
        self.config["mic_device"] = "" if self.combo_mic.get() == "(nenhum)" else self.combo_mic.get()
        self.config["desktop_device"] = (
            "" if self.combo_desktop.get() == "(nenhum)" else self.combo_desktop.get()
        )
        self.config["mic_volume"] = round(float(self.slider_mic.get()), 2)
        self.config["game_volume"] = round(float(self.slider_game.get()), 2)

        self.config["alert_followers"] = bool(self.chk_followers.get())
        self.config["alert_supporters"] = bool(self.chk_supporters.get())
        self.config["alert_stars"] = bool(self.chk_stars.get())
        self.config["alert_engagement"] = bool(self.chk_engagement.get())
        self.config["alert_sound_enabled"] = bool(self.chk_sound.get())

    def _save_config_clicked(self) -> None:
        self._sync_config_from_widgets()
        if save_config(self.config):
            self.log(f"[CONFIG] Guardado em {CONFIG_FILE}")
            self.footer("Configuração guardada.")
        else:
            self.log("[CONFIG] Falha ao guardar o ficheiro.", logging.ERROR)

    def _reload_config_clicked(self) -> None:
        self.config = load_config()
        self._apply_config_to_widgets()
        self._select_saved_devices()
        self.log("[CONFIG] Configuração recarregada do disco.")
        self.footer("Configuração recarregada.")

    def _toggle_key_visibility(self) -> None:
        self.entry_stream_key.configure(show="" if self.entry_stream_key.cget("show") else "●")

    def _on_webcam_toggle(self) -> None:
        self.config["webcam_enabled"] = bool(self.switch_webcam.get())
        self.log(f"[CONFIG] Webcam {'ativada' if self.config['webcam_enabled'] else 'desativada'}.")

    # =====================================================================
    # DISPOSITIVOS
    # =====================================================================
    def _run_environment_check(self) -> None:
        """Verifica o sistema em segundo plano; a janela nao fica a espera."""

        def worker() -> None:
            try:
                problems = check_environment(
                    resolve_ffmpeg(self.config),
                    self.log,
                    self.engine.probe_stream_mute,
                    str(self.config.get("encoder") or ""),
                )
            except Exception as exc:  # nunca deixar a thread morrer em silencio
                self.log(f"[AMBIENTE] Falha na verificacao: {exc}", logging.WARNING)
                problems = []
            self._ui_queue.put(("env", problems))

        threading.Thread(target=worker, daemon=True).start()

    def _show_environment_problems(self, problems: List[str]) -> None:
        """Mostra o aviso de ambiente acima da barra de estado."""
        text = format_environment_warning(problems)
        if not text:
            self.env_label.pack_forget()
            return
        self.env_label.configure(text=text)
        if not self.env_label.winfo_manager():
            self.env_label.pack(fill="x", pady=(0, 4), before=self._footer_row)

    def _refresh_devices_async(self) -> None:
        self.footer("A procurar dispositivos...")
        threading.Thread(target=self._refresh_devices_worker, daemon=True).start()

    def _refresh_devices_worker(self) -> None:
        exe = resolve_ffmpeg(self.config)
        audio, video = DeviceScanner.list_devices(exe)
        self._ui_queue.put(("devices", (audio, video)))
        self._ui_queue.put(("mute_mode", None))

    def _apply_devices(self, audio: List[str], video: List[str]) -> None:
        if not audio and not video:
            self.log(
                "[DISPOSITIVOS] Nenhum dispositivo encontrado. Verifique o FFmpeg (dshow).",
                logging.WARNING,
            )
            self.footer("Sem dispositivos: verifique o FFmpeg.")
            return

        mic_values = ["(nenhum)"] + audio
        desktop_values = ["(nenhum)"] + audio
        cam_values = ["(nenhuma)"] + video

        self.combo_mic.configure(values=mic_values)
        self.combo_desktop.configure(values=desktop_values)
        self.combo_webcam.configure(values=cam_values)

        self._select_saved_devices()

        self.log(
            f"[DISPOSITIVOS] {len(audio)} entradas de áudio, {len(video)} câmaras encontradas."
        )
        self.footer("Dispositivos atualizados.")
        self._update_mic_footer()

    def _select_saved_devices(self) -> None:
        """Reaplica os dispositivos guardados, ou sugere os mais prováveis."""
        cfg = self.config
        mic_values = list(self.combo_mic.cget("values"))
        desktop_values = list(self.combo_desktop.cget("values"))
        cam_values = list(self.combo_webcam.cget("values"))

        audio_names = [name for name in mic_values if name != "(nenhum)"]

        saved_mic = str(cfg.get("mic_device") or "")
        if saved_mic in mic_values and saved_mic:
            self.combo_mic.set(saved_mic)
        else:
            guess = DeviceScanner.guess_microphone(audio_names)
            self.combo_mic.set(guess if guess else "(nenhum)")

        saved_desktop = str(cfg.get("desktop_device") or "")
        if saved_desktop in desktop_values and saved_desktop:
            self.combo_desktop.set(saved_desktop)
        else:
            guess = DeviceScanner.guess_system_audio(audio_names)
            self.combo_desktop.set(guess if guess else "(nenhum)")

        saved_cam = str(cfg.get("webcam_device") or "")
        if saved_cam in cam_values and saved_cam:
            self.combo_webcam.set(saved_cam)
        elif cam_values:
            self.combo_webcam.set(cam_values[1] if len(cam_values) > 1 else "(nenhuma)")

    def _encoder_in_use(self) -> str:
        """Codificador que esta mesmo a ser usado (CPU se houve troca)."""
        if self.engine.encoder_failed:
            return CPU_ENCODER
        return str(self.config.get("encoder") or DEFAULT_ENCODER)

    def _update_live_buttons(self) -> None:
        """Textos dos botoes e destino mudam com o modo (live ou gravacao)."""
        # A reconectar conta como ativo: Parar tem de continuar disponivel.
        running = self.engine.is_running or self._reconnecting
        self.btn_start.configure(
            text="▶  Iniciar Live",
            state="disabled" if running or self._selftest_running else "normal",
        )
        self.btn_record.configure(
            text="●  Gravar",
            state="disabled" if running or self._selftest_running else "normal",
        )
        self.btn_selftest.configure(
            state="disabled" if running or self._selftest_running else "normal"
        )
        self.btn_upload.configure(
            state="disabled" if running or self._selftest_running else "normal"
        )
        self.btn_stop.configure(
            text=(
                "■  Parar Gravação" if self._recording_to_file else "■  Parar Live"
            )
            if running
            else "■  Parar",
            state="normal" if running else "disabled",
        )
        self.btn_preview.configure(
            text=(
                "■  Fechar pré-visualização"
                if self._preview_proc is not None
                else "▶  Abrir pré-visualização"
            ),
            state="disabled" if running or self._selftest_running else "normal",
        )
        # O ficheiro nao pode mudar a meio: o FFmpeg ja tem a saida definida.
        dest_state = "disabled" if running else "normal"
        self.entry_output_file.configure(state=dest_state)
        self.btn_output_pick.configure(state=dest_state)

    def _pick_output_file(self) -> None:
        current = str(self.entry_output_file.get() or "teste_stream.mkv")
        path = filedialog.asksaveasfilename(
            title="Gravar teste em ficheiro",
            defaultextension=".mkv",
            confirmoverwrite=False,  # o aviso aparece ao iniciar a gravacao
            initialdir=os.path.dirname(current) or APP_DIR,
            initialfile=os.path.basename(current) or "teste_stream.mkv",
            filetypes=[
                ("Matroska (resistente a fecho forcado)", "*.mkv"),
                ("Video MP4", "*.mp4"),
                ("FLV", "*.flv"),
                ("Todos", "*.*"),
            ],
        )
        if not path:
            return
        self.entry_output_file.delete(0, "end")
        self.entry_output_file.insert(0, path)
        self.config["output_file"] = path
        self.log(f"[REC] Ficheiro de teste: {path}")

    def _confirm_overwrite(self, path: str) -> bool:
        """Avisa antes de substituir uma gravacao que ja existe."""
        if not path or not os.path.exists(path):
            return True
        return bool(
            messagebox.askyesno(
                APP_NAME,
                f"O ficheiro já existe e vai ser substituído:\n\n{path}\n\nContinuar?",
            )
        )

    # =====================================================================
    # TESTE COMPLETO (ambiente + codificador + 10 s de gravacao)
    # =====================================================================
    def _begin_test(self, aviso: str) -> bool:
        """Bloqueia os controlos para um teste. False = nao pode correr agora."""
        if self._selftest_running or self.engine.is_running or self._live_button_busy:
            return False
        self._selftest_running = True
        self.btn_selftest.configure(state="disabled")
        self.btn_upload.configure(state="disabled")
        self.btn_start.configure(state="disabled")
        self.btn_preview.configure(state="disabled")
        self.footer(aviso)
        return True

    def _finish_test(self) -> None:
        """Volta a ativar os botoes depois de um teste."""
        self._selftest_running = False
        self.btn_selftest.configure(state="normal", text="🧪  Testar tudo (10 s)")
        self.btn_upload.configure(state="normal", text="📶  Testar upload")
        self._update_live_buttons()

    def _upload_test_clicked(self) -> None:
        if not self._begin_test("A medir o upload (3 MB)..."):
            return
        self.btn_upload.configure(text="A medir...")
        self.log("[UPLOAD] A medir a velocidade de envio (3 MB).")
        threading.Thread(target=self._upload_worker, daemon=True).start()

    def _upload_worker(self) -> None:
        mbps, expirou = measure_upload_mbps()
        aguenta, texto = describe_upload(mbps, expirou)
        if mbps is not None:
            self.log(f"[UPLOAD] {mbps:.1f} Mbps.")
        self.log(f"[UPLOAD] {texto}", logging.INFO if aguenta else logging.WARNING)
        self._ui_queue.put(("upload_done", (aguenta, texto)))

    def _on_upload_done(self, payload: Tuple[bool, str]) -> None:
        aguenta, texto = payload
        self._finish_test()
        resumo = texto if len(texto) <= 110 else texto[:107] + "..."
        self.footer(("✓ " if aguenta else "⚠ ") + resumo)

    def _selftest_clicked(self) -> None:
        if not self._begin_test(
            "Teste em curso: ambiente, codificador e 10 s de gravação..."
        ):
            return
        # O teste abre a webcam: fechar primeiro a pre-visualizacao.
        self._stop_preview(esperar=True)
        self.btn_selftest.configure(text="A testar...")
        self.log("[TESTE] A verificar ambiente e codificador. Depois grava 10 s.")
        threading.Thread(target=self._selftest_worker, daemon=True).start()

    def _selftest_worker(self) -> None:
        """Corre em segundo plano: nao toca em widgets."""
        exe = resolve_ffmpeg(self.config)
        encoder = str(self.config.get("encoder") or DEFAULT_ENCODER)
        caminho = ""
        motor: Optional[StreamEngine] = None
        ok = False
        mensagem = ""

        try:
            problemas = check_environment(exe, self.log, self.engine.probe_stream_mute, "")
            if problemas:
                mensagem = format_environment_warning(problemas)
            else:
                erro = check_encoder(encoder, exe)
                if erro is not None:
                    mensagem = f"Codificador '{encoder}' falhou: {erro}"
                else:
                    caminho = os.path.join(
                        tempfile.gettempdir(),
                        f"fbtest_{time.strftime('%Y%m%d_%H%M%S')}.mkv",
                    )
                    cfg = dict(self.config)
                    cfg["output_mode"] = "file"
                    cfg["output_file"] = caminho
                    motor = StreamEngine(lambda: cfg, self.log)
                    self._selftest_engine = motor
                    if not motor.start():
                        # Erros conhecidos viram uma frase curta; o resto fica em bruto.
                        dica = explain_ffmpeg_error(motor.last_error) or motor.last_hint
                        mensagem = dica or (
                            f"O FFmpeg nao arrancou: {motor.last_error or 'veja a consola'}"
                        )
                    else:
                        time.sleep(SELFTEST_SECONDS)
                        ficou_a_correr = motor.is_running
                        erro_paragem = motor.last_error
                        dica_paragem = motor.last_hint
                        motor.stop()
                        motor = None
                        tamanho = os.path.getsize(caminho) if os.path.isfile(caminho) else 0
                        if not ficou_a_correr:
                            dica = explain_ffmpeg_error(erro_paragem) or dica_paragem
                            mensagem = dica or (
                                "O FFmpeg parou durante o teste: "
                                + (erro_paragem or "veja a consola")
                            )
                        elif tamanho <= 0:
                            mensagem = "A gravação de 10 s não criou ficheiro."
                        else:
                            ok = True
                            mensagem = (
                                f"Tudo pronto: ambiente, '{encoder}' e 10 s de "
                                f"gravação ({tamanho / 1048576:.1f} MB)."
                            )
        except Exception as exc:
            mensagem = f"Erro inesperado no teste: {exc}"
        finally:
            if motor is not None:
                try:
                    motor.stop()
                except Exception:
                    pass
            self._selftest_engine = None
            if caminho and os.path.isfile(caminho):
                try:
                    os.remove(caminho)
                except Exception:
                    pass
        if ok:
            self.log(f"[TESTE] {mensagem}")
        else:
            self.log(f"[TESTE] Falhou: {mensagem}", logging.ERROR)
        self._ui_queue.put(("selftest_done", (ok, mensagem)))

    def _on_selftest_done(self, payload: Tuple[bool, str]) -> None:
        _ok, mensagem = payload
        self._finish_test()
        resumo = mensagem if len(mensagem) <= 110 else mensagem[:107] + "..."
        self.footer(resumo)

    # =====================================================================
    # PRE-VISUALIZACAO: ver o video antes da live
    # =====================================================================
    def _start_preview_clicked(self) -> None:
        if self._preview_proc is not None:
            self._stop_preview(True)
            return
        if self._preview_starting:
            return
        if self.engine.is_running or self._selftest_running or self._live_button_busy:
            self.footer("Pare a live ou o teste antes de abrir a pré-visualização.")
            return
        self._sync_config_from_widgets()
        self._preview_cancelled = False
        self._preview_starting = True
        self._preview_errors.clear()
        self.btn_preview.configure(text="A abrir...", state="disabled")
        self.preview_status.configure(
            text="A preparar a captura...", text_color="#9a9aa5"
        )
        self.footer("A abrir a pré-visualização...")
        threading.Thread(target=self._start_preview_worker, daemon=True).start()

    def _start_preview_worker(self) -> None:
        """Corre em segundo plano: testa ddagrab e lanca o FFmpeg do preview."""
        proc: Optional[subprocess.Popen] = None
        try:
            exe = resolve_ffmpeg(self.config)
            use_ddagrab = self.engine.probe_ddagrab()
            cmd = build_ffmpeg_command(
                self.config,
                ALERT_FILE,
                pick_font(self.config),
                exe,
                use_ddagrab,
                preview=True,
            )
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception as exc:
            self._ui_queue.put(("preview_failed", f"Não foi possível abrir: {exc}"))
            return

        # A janela pode ter fechado (ou o utilizador cancelado) durante o teste.
        with self._preview_lock:
            cancelado = self._closing or self._preview_cancelled
            if not cancelado:
                self._preview_proc = proc
        if cancelado:
            try:
                proc.terminate()
            except Exception:
                pass
            return

        threading.Thread(
            target=self._preview_stdout_worker, args=(proc,), daemon=True
        ).start()
        threading.Thread(
            target=self._preview_stderr_worker, args=(proc,), daemon=True
        ).start()
        self.log("[PREVIEW] Pre-visualizacao aberta (5 fps, sem audio).")
        self._ui_queue.put(("preview_started", None))

    def _preview_stdout_worker(self, proc: subprocess.Popen) -> None:
        buffer = b""
        try:
            while True:
                chunk = proc.stdout.read(65536)
                if not chunk:
                    break
                frames, buffer = extract_jpeg_frames(buffer + chunk)
                if frames:
                    # So interessa o frame mais recente; os antigos atrasam.
                    self._ui_queue.put(("preview_frame", frames[-1]))
        except Exception as exc:
            self._preview_errors.append(f"leitura: {exc}")
        finally:
            self._ui_queue.put(("preview_end", proc))

    def _preview_stderr_worker(self, proc: subprocess.Popen) -> None:
        try:
            for linha in proc.stderr:
                texto = linha.decode("utf-8", "replace").strip()
                if texto:
                    self._preview_errors.append(texto[:300])
        except Exception:
            pass

    def _on_preview_started(self) -> None:
        if self._preview_proc is None:
            return  # ja foi fechado antes de este aviso chegar
        self._preview_starting = False
        self.btn_preview.configure(text="■  Fechar pré-visualização", state="normal")
        self.preview_status.configure(text="A receber imagens...", text_color="#38d17a")

    def _on_preview_frame(self, frame: bytes) -> None:
        if self._preview_proc is None:
            return  # frames atrasados de um preview ja fechado
        try:
            imagem = Image.open(io.BytesIO(frame))
            imagem.load()
            foto = ctk.CTkImage(light_image=imagem, dark_image=imagem, size=(720, 405))
            self.preview_label.configure(image=foto, text="")
            self.preview_photo = foto
        except Exception as exc:
            self._preview_errors.append(f"frames: {exc}")

    def _on_preview_failed(self, mensagem: str) -> None:
        self._preview_starting = False
        self._preview_proc = None
        self.btn_preview.configure(
            text="▶  Abrir pré-visualização",
            state="disabled" if self._selftest_running else "normal",
        )
        self.preview_status.configure(text="Parada.", text_color="#ffb02e")
        self.footer(f"⚠ {mensagem}")
        self.log(f"[PREVIEW] {mensagem}", logging.WARNING)

    def _on_preview_end(self, proc: subprocess.Popen) -> None:
        if proc is not self._preview_proc:
            return
        self._preview_proc = None
        self._preview_starting = False
        self.preview_photo = None
        self.preview_label.configure(image=None, text="A pré-visualização parou.")
        self.btn_preview.configure(
            text="▶  Abrir pré-visualização",
            state="disabled" if self._selftest_running else "normal",
        )
        self.preview_status.configure(text="Parada.", text_color="#ffb02e")
        erro = ""
        while self._preview_errors:
            linha = self._preview_errors.pop()
            if linha:
                erro = linha
                break
        self.log(
            f"[PREVIEW] Parou. {erro}" if erro else "[PREVIEW] Parou.",
            logging.WARNING,
        )
        self.footer("A pré-visualização parou. Veja a consola.")

    def _stop_preview(self, aviso: bool = False, esperar: bool = False) -> None:
        """Fecha o FFmpeg do preview. esperar=True solta a webcam antes de voltar."""
        with self._preview_lock:
            self._preview_cancelled = True
            proc = self._preview_proc
            self._preview_proc = None
        self._preview_starting = False
        if proc is not None:
            if esperar:
                self._kill_preview(proc)
            else:
                threading.Thread(
                    target=self._kill_preview, args=(proc,), daemon=True
                ).start()
        try:
            self.preview_photo = None
            self.preview_label.configure(image=None, text="Pré-visualização fechada.")
            self.btn_preview.configure(
                text="▶  Abrir pré-visualização",
                state=(
                    "disabled"
                    if self.engine.is_running or self._selftest_running
                    else "normal"
                ),
            )
            self.preview_status.configure(text="Parada.", text_color="#9a9aa5")
        except Exception:
            pass
        if aviso:
            self.footer("Pré-visualização fechada.")

    @staticmethod
    def _kill_preview(proc: subprocess.Popen) -> None:
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

    # =====================================================================
    # LIVE: iniciar / parar
    # =====================================================================
    def _start_live_clicked(self) -> None:
        self._start_mode(False)

    def _start_record_clicked(self) -> None:
        self._start_mode(True)

    def _start_mode(self, file_mode: bool) -> None:
        """Inicia a live (file_mode=False) ou grava (file_mode=True)."""
        if (
            self._live_button_busy
            or self.engine.is_running
            or self._reconnecting
            or self._selftest_running
        ):
            return
        self._sync_config_from_widgets()
        if file_mode:
            if not self.config["output_file"]:
                messagebox.showerror(APP_NAME, "Escolha o ficheiro onde gravar.")
                return
            if not self._confirm_overwrite(self.config["output_file"]):
                self.footer("Gravação cancelada: o ficheiro já existia.")
                return
        elif not self.config["stream_key"]:
            messagebox.showerror(APP_NAME, "Preencha a Stream Key do Facebook.")
            return

        # A webcam so pode estar aberta num processo de cada vez: fechar e
        # esperar que o FFmpeg do preview saia antes de abrir a live.
        self._stop_preview(esperar=True)

        # O motor decide live/ficheiro por este campo.
        self.config["output_mode"] = "file" if file_mode else "live"
        self._live_button_busy = True
        self._recording_to_file = file_mode
        self.btn_start.configure(
            state="disabled", text="A iniciar..." if not file_mode else "▶  Iniciar Live"
        )
        self.btn_record.configure(
            state="disabled", text="A iniciar..." if file_mode else "●  Gravar"
        )
        self.btn_preview.configure(state="disabled")
        if self._webcam_check_needed():
            self.footer("A verificar a webcam antes de iniciar...")
        else:
            self.footer(
                "A preparar a gravação..."
                if file_mode
                else "A iniciar a transmissão (teste do ddagrab)..."
            )
        threading.Thread(target=self._start_live_worker, daemon=True).start()

    def _show_webcam_photo(self, path: str) -> None:
        """Mostra a ultima foto da webcam no fundo da aba Transmissao."""
        try:
            imagem = PhotoImage(file=path)
            fator = max(1, imagem.width() // 320)
            if fator > 1:
                imagem = imagem.subsample(fator, fator)
            self.webcam_photo = imagem
            self.webcam_photo_label.configure(image=imagem, text="")
        except Exception as exc:
            self.webcam_photo_label.configure(text="Foto da webcam indisponível.")
            self.log(
                f"[WEBCAM] Nao foi possivel mostrar a foto: {exc}", logging.WARNING
            )
        finally:
            try:
                os.remove(path)
            except Exception:
                pass

    def _webcam_check_needed(self) -> bool:
        """So testa a webcam quando ela esta ligada e tem dispositivo."""
        return bool(self.config.get("webcam_enabled")) and bool(
            str(self.config.get("webcam_device") or "").strip()
        )

    def _start_live_worker(self) -> None:
        try:
            if self._webcam_check_needed():
                ok, detalhe = capture_webcam_frame(
                    resolve_ffmpeg(self.config),
                    str(self.config.get("webcam_device") or ""),
                    WEBCAM_PHOTO_FILE,
                )
                if ok:
                    self._ui_queue.put(("webcam_photo", WEBCAM_PHOTO_FILE))
                else:
                    self.log(f"[WEBCAM] {detalhe}", logging.WARNING)
                    self._ui_queue.put(("start_done", False))
                    self._ui_queue.put(("webcam_failed", webcam_problem_message(detalhe)))
                    return
            # O estado mostrado no botao manda: a live pode comecar ja muda.
            self.engine.mic_muted = self._mic_muted
            started = self.engine.start()
        except Exception as exc:
            self.log(f"[LIVE] Erro inesperado: {exc}", logging.ERROR)
            started = False
        if started and not self._recording_to_file:
            # A Graph API so faz sentido numa live no Facebook.
            self.monitor.start()
        self._ui_queue.put(("start_done", started))
        if started and self.engine.encoder_failed:
            # O rodape avisa que a live esta a usar CPU, nao o codificador escolhido.
            self._ui_queue.put(("encoder_fallback", self.engine.encoder_failed))
        elif not started:
            # Da tempo ao leitor do FFmpeg para guardar a ultima linha de erro.
            time.sleep(0.2)
            dica = explain_ffmpeg_error(self.engine.last_error) or self.engine.last_hint
            if dica:
                self._ui_queue.put(("hint", dica))

    def _stop_live_clicked(self) -> None:
        if self._live_button_busy:
            return
        self._live_button_busy = True
        self.btn_stop.configure(state="disabled", text="A parar...")
        self.footer(
            "A fechar a gravação..." if self._recording_to_file
            else "A encerrar a transmissão..."
        )
        threading.Thread(target=self._stop_live_worker, daemon=True).start()

    def _stop_side_systems(self) -> None:
        """Para a Graph API e limpa o banner. Pode correr fora da thread do Tk."""
        try:
            self.monitor.stop()
        except Exception:
            pass
        try:
            self.alerts.clear()
        except Exception:
            pass

    def _stop_live_worker(self) -> None:
        try:
            self._stop_side_systems()
            self.engine.stop()
        except Exception as exc:
            self.log(f"[LIVE] Erro ao parar: {exc}", logging.ERROR)
        finally:
            if self._recording_to_file:
                path = str(self.config.get("output_file") or "")
                self.log(f"[REC] Gravacao guardada em: {path}")
                self._ui_queue.put(("stop_done", None))
                self._ui_queue.put(("saved", path))
            else:
                self._ui_queue.put(("stop_done", None))

    def _engine_crashed(self) -> None:
        """Chamado da thread do motor quando o FFmpeg morre sozinho."""
        self._stop_side_systems()
        self._ui_queue.put(("crash", None))

    def _on_reconnect_event(
        self, estado: str, tentativa: int, total: int, espera: float
    ) -> None:
        """Mostra no ecra a reconexao e repoe o estado quando a live volta."""
        if estado in ("waiting", "connecting"):
            self._reconnecting = True
            self._live_button_busy = False
            self.state_badge.configure(
                text=f"● A RECONECTAR {tentativa}/{total}", text_color="#ffb02e"
            )
            if estado == "waiting":
                segundos = max(1, int(round(espera)))
                self.footer(
                    f"⚠ Ligação caiu. Tentativa {tentativa} de {total} "
                    f"daqui a {segundos} s. Use 'Parar' para desistir."
                )
            else:
                self.footer(f"⚠ A tentar reconectar... ({tentativa} de {total}).")
            self._update_live_buttons()
            return
        if estado == "ok":
            self._reconnecting = False
            self._reset_level_watch()
            self._stats_warned = False
            self._stats_warn_after = time.time() + 12
            self.sleep_blocker.acquire()
            self.state_badge.configure(text="● EM DIRETO", text_color="#38d17a")
            self.footer("Ligação restabelecida. A transmissão continua.")
            self._update_live_buttons()
            self._update_mute_mode_label()
            return
        # "failed": o evento "crash" que vem a seguir mostra o estado parado.
        self._reconnecting = False

    def _on_state(self, running: bool) -> None:
        """Atualiza botoes/indicadores quando o estado do motor muda."""
        self._live_button_busy = False
        self._reconnecting = False
        self._gain_warned = False
        self._reset_level_watch()
        # A gravar: vale o modo fixado no arranque, nao o que esta no combo.
        file_mode = self._recording_to_file
        if running:
            # A live/gravacao nao pode ser interrompida pela suspensao do PC.
            self.sleep_blocker.acquire()
            self._stats_warned = False
            self._stats_warn_after = time.time() + 12
            self.state_badge.configure(
                text="● A GRAVAR" if file_mode else "● EM DIRETO", text_color="#38d17a"
            )
            self.footer("A gravar para ficheiro." if file_mode else "Em direto.")
            self.encoder_used_label.configure(
                text=f"A usar: {self._encoder_in_use()}",
                text_color="#ffb02e" if self.engine.encoder_failed else "#8a8a95",
            )
        else:
            self.sleep_blocker.release()
            self.state_badge.configure(text="● PARADO", text_color="#ff5a5a")
            self.timer_label.configure(text="00:00:00")
            self.stats_label.configure(text="")
            self.footer("Parado.")
            self.encoder_used_label.configure(text="")
            self._recording_to_file = False
        self._update_live_buttons()
        self._update_mute_mode_label()

    # =====================================================================
    # MICROFONE
    # =====================================================================
    def _toggle_mic_clicked(self) -> None:
        """F10/botao: silencia o Windows E o audio enviado para a live."""
        target = not self._mic_muted
        self._mic_muted = target

        # 1) Dispositivo real do Windows (pycaw).
        self.mic.set_mute(target)

        # 2) Audio que segue para o FFmpeg (garantido quando azmq disponivel).
        stream_ok = True
        if self.engine.is_running:
            stream_ok = self.engine.set_stream_mute(target)
            if not stream_ok:
                self.log(
                    "[MIC] AVISO: o FFmpeg nao confirmou o mute. "
                    "O som pode continuar a ser enviado para a live.",
                    logging.WARNING,
                )
                self._ui_queue.put(("mute_warning", None))

        self._ui_queue.put(("mic", target))
        self._ui_queue.put(("mute_mode", None))

    def _apply_mic_state(self, muted: bool) -> None:
        # O mute muda o que o medidor mostra: recomeca a contagem de silencio.
        self.watch_mic.reset()
        if muted:
            self.mic_indicator.configure(text="● MUTADO", text_color="#ff5a5a")
            self.btn_mute.configure(text="🎙  Ativar Microfone  (F10)", fg_color="#b02a2a", hover_color="#c73333")
            self.mic_footer.configure(text="MIC: MUTADO", text_color="#ff5a5a")
        else:
            self.mic_indicator.configure(text="● ATIVO", text_color="#38d17a")
            self.btn_mute.configure(text="🎙  Mutar Microfone  (F10)", fg_color="#2f6fed", hover_color="#3a7bf0")
            self.mic_footer.configure(text="MIC: ATIVO", text_color="#38d17a")

    def _update_mic_footer(self) -> None:
        self._mic_muted = self.mic.get_mute()
        self._apply_mic_state(self._mic_muted)
        self._update_mute_mode_label()

    def _update_mute_mode_label(self) -> None:
        """Diz na interface se o mute chega mesmo ao audio enviado."""
        if self.engine.is_running and self.engine.stream_mute_supported:
            text = "Mute no áudio enviado: GARANTIDO (aplicado dentro do FFmpeg)."
            color = "#38d17a"
        elif self.engine.is_running:
            text = (
                "AVISO: mute sem garantia. So o Windows foi silenciado e a captura "
                "pode continuar a enviar som. Veja a consola."
            )
            color = "#ffb02e"
        else:
            checked = self.engine.stream_mute_possible
            if checked is None:
                # Ainda a testar (a verificacao corre em segundo plano).
                text = "Mute no áudio enviado: a verificar..."
                color = "#9a9aa5"
            elif checked:
                text = "Mute no áudio enviado: garantido quando a live começar (azmq)."
                color = "#9a9aa5"
            else:
                text = (
                    "AVISO: sem mute garantido no stream. Instale 'pyzmq' e use um FFmpeg "
                    "com o filtro azmq. O F10 silencia só o Windows."
                )
                color = "#ffb02e"
        self.mute_mode_label.configure(text=text, text_color=color)

    # =====================================================================
    # ALERTAS
    # =====================================================================
    def _on_api_alert(self, kind: str, message: str) -> None:
        """Recebido da thread da Graph API: decide se mostra o alerta."""
        cfg = self.config
        allowed = {
            "followers": bool(cfg.get("alert_followers", True)),
            "supporters": bool(cfg.get("alert_supporters", True)),
            "stars": bool(cfg.get("alert_stars", True)),
            "shares": bool(cfg.get("alert_engagement", True)),
            "reactions": bool(cfg.get("alert_engagement", True)),
        }
        if not allowed.get(kind, True):
            return
        self.alerts.trigger(message)

    def _test_alert(self) -> None:
        self._sync_config_from_widgets()
        self.alerts.trigger("Teste de alerta: João enviou 100 Estrelas!", play_sound=True)
        self.footer("Alerta de teste enviado para o vídeo.")

    def _pick_sound(self) -> None:
        path = filedialog.askopenfilename(
            title="Escolher som de alerta",
            filetypes=[("Áudio", "*.mp3 *.wav *.ogg"), ("Todos os ficheiros", "*.*")],
        )
        if not path:
            return
        self.entry_sound.delete(0, "end")
        self.entry_sound.insert(0, path)
        self.config["alert_sound"] = path
        self.log(f"[ALERTA] Som definido: {path}")

    def _clear_sound(self) -> None:
        self.entry_sound.delete(0, "end")
        self.config["alert_sound"] = ""
        self.log("[ALERTA] Som removido (será usado um beep do Windows).")

    # =====================================================================
    # ATALHOS (chamados fora da thread do Tk -> enfileirar)
    # =====================================================================
    def _hk_toggle_live(self) -> None:
        self._ui_queue.put(("hk_live", None))

    def _hk_toggle_mic(self) -> None:
        self._ui_queue.put(("hk_mic", None))

    def _hk_test_alert(self) -> None:
        self._ui_queue.put(("hk_test", None))

    # =====================================================================
    # LOOP DA INTERFACE
    # =====================================================================
    def _process_ui_queue(self) -> None:
        """Consome eventos de outras threads (Tk so pode ser usado aqui)."""
        try:
            while True:
                kind, payload = self._ui_queue.get_nowait()
                if kind == "log":
                    self._append_console(payload[0], payload[1])
                elif kind == "start_done":
                    self._on_state(bool(payload))
                    if not payload:
                        self.footer("Falha ao iniciar. Veja a consola.")
                elif kind == "stop_done":
                    self._on_state(False)
                elif kind == "saved":
                    self.footer(f"Gravação guardada: {payload}")
                elif kind == "encoder_fallback":
                    self.footer(
                        f"A usar {CPU_ENCODER}: '{payload}' falhou no arranque. "
                        "Veja a consola."
                    )
                elif kind == "selftest_done":
                    self._on_selftest_done(payload)
                elif kind == "preview_started":
                    self._on_preview_started()
                elif kind == "preview_frame":
                    self._on_preview_frame(payload)
                elif kind == "preview_failed":
                    self._on_preview_failed(str(payload))
                elif kind == "preview_end":
                    self._on_preview_end(payload)
                elif kind == "hint":
                    self.footer(f"⚠ {payload}")
                elif kind == "upload_done":
                    self._on_upload_done(payload)
                elif kind == "webcam_photo":
                    self._show_webcam_photo(payload)
                elif kind == "webcam_failed":
                    self.webcam_photo = None
                    self.webcam_photo_label.configure(
                        image=None, text="Sem foto: a webcam não abriu."
                    )
                    self.footer(f"⚠ {payload}")
                elif kind == "reconnect":
                    self._on_reconnect_event(*payload)
                elif kind == "crash":
                    # O FFmpeg morreu sozinho: estado parado e aviso visivel.
                    crashed_file = self._recording_to_file
                    dica = (
                        explain_ffmpeg_error(self.engine.last_error)
                        or self.engine.last_hint
                    )
                    self._on_state(False)
                    if self.engine.reconnect_failed:
                        self.footer(
                            "⚠ A ligação caiu e não foi possível reconectar após "
                            f"{self.engine.reconnect_total} tentativas. Veja a consola."
                        )
                    elif dica:
                        self.footer(f"⚠ {dica}")
                    else:
                        self.footer(
                            "A gravação falhou (FFmpeg terminou). Veja a consola."
                            if crashed_file
                            else "A transmissão caiu (FFmpeg terminou). Veja a consola."
                        )
                elif kind == "devices":
                    self._apply_devices(payload[0], payload[1])
                elif kind == "mic":
                    self._apply_mic_state(bool(payload))
                elif kind == "mute_mode":
                    self._update_mute_mode_label()
                elif kind == "mute_warning":
                    self.footer(
                        "AVISO: o mute pode não chegar ao áudio enviado. Veja a consola."
                    )
                elif kind == "env":
                    self._show_environment_problems(payload)
                    self._update_mute_mode_label()
                elif kind == "toast":
                    self._show_toast(str(payload))
                elif kind == "hk_live":
                    self._hotkey_live()
                elif kind == "hk_mic":
                    self._toggle_mic_clicked()
                elif kind == "hk_test":
                    self._test_alert()
        except queue.Empty:
            pass
        finally:
            if not self._closing:
                self.after(120, self._process_ui_queue)

    def _append_console(self, text: str, level: int) -> None:
        tag = "erro" if level >= logging.ERROR else ("aviso" if level >= logging.WARNING else "info")
        self.console.configure(state="normal")
        try:
            self.console._textbox.insert("end", text + "\n", tag)
        except Exception:
            self.console.insert("end", text + "\n")
        self._console_lines += 1
        if self._console_lines > 1500:
            try:
                self.console._textbox.delete("1.0", "400.0")
            except Exception:
                pass
            self._console_lines -= 400
        self.console.configure(state="disabled")
        self.console.see("end")

    def _clear_console(self) -> None:
        self.console.configure(state="normal")
        self.console.delete("1.0", "end")
        self.console.configure(state="disabled")
        self._console_lines = 0

    def _show_toast(self, text: str) -> None:
        self.toast_label.configure(text=text)
        self.toast.place(relx=0.5, y=74, anchor="n")
        self.toast.lift()
        if self._toast_job is not None:
            try:
                self.after_cancel(self._toast_job)
            except Exception:
                pass
        self._toast_job = self.after(5000, self._hide_toast)

    def _hide_toast(self) -> None:
        self.toast.place_forget()
        self._toast_job = None

    def _hotkey_live(self) -> None:
        if self.engine.is_running or self._reconnecting:
            self._stop_live_clicked()
        else:
            self._start_live_clicked()

    def footer(self, text: str) -> None:
        self.footer_label.configure(text=text)

    def _reset_level_watch(self) -> None:
        """Limpa os avisos de silencio (novo arranque, mute ou reconexao)."""
        self.watch_mic.reset()
        self.watch_game.reset()
        try:
            self.level_hint.configure(text="")
            self.level_hint.grid_remove()
        except Exception:
            pass

    @staticmethod
    def _level_text(peak: Optional[float]) -> str:
        db = audio_level_db(peak)
        return "sem leitura" if db is None else f"{db:.0f} dB"

    def _warn_silence(self, fonte: str) -> None:
        """Aviso unico quando o micro ou o jogo ficam sem som na live."""
        if fonte == "mic":
            # Silencio pedido (F10 ou mute do Windows) nao e falha.
            if self.mic.get_mute():
                self.watch_mic.reset()
                return
            self.log(
                "[AUDIO] Microfone em silencio durante a live. "
                "Verifique o mute e o cabo.",
                logging.WARNING,
            )
            self.footer(
                "⚠ Microfone em silêncio durante a live. Verifique o mute e o cabo."
            )
            return
        self.log(
            "[AUDIO] Audio do jogo em silencio durante a live. "
            "Verifique o dispositivo e o volume.",
            logging.WARNING,
        )
        self.footer(
            "⚠ Áudio do jogo em silêncio durante a live. "
            "Verifique o dispositivo e o volume."
        )

    def _volume_changed(self, canal: str, valor: float) -> None:
        """Guarda o volume do mixer e aplica-o ja, se a live estiver a correr."""
        valor = max(0.0, min(MAX_GAIN, round(float(valor), 2)))
        chave = "mic_volume" if canal == "mic" else "game_volume"
        self.config[chave] = valor
        dispositivo = "mic_device" if canal == "mic" else "desktop_device"
        tem_fonte = bool(str(self.config.get(dispositivo) or "").strip())
        if self.engine.is_running and tem_fonte:
            if not self.engine.set_gain(canal, valor) and not self._gain_warned:
                self._gain_warned = True
                self.log(
                    "[AUDIO] Volume sem efeito na live: o FFmpeg nao tem azmq.",
                    logging.WARNING,
                )
                self.footer(
                    "⚠ Volume sem efeito na live. Este canal não tem controlo "
                    "azmq; o valor só conta no próximo início."
                )

    def _update_levels(self) -> None:
        """Le os dois medidores e atualiza barras, valores e avisos."""
        mic_nome = str(self.config.get("mic_device") or "").strip()
        jogo_nome = str(self.config.get("desktop_device") or "").strip()
        if jogo_nome and jogo_nome == mic_nome:
            # O FFmpeg ignora o audio do sistema repetido: nao ha segundo medidor.
            jogo_nome = ""
        self.audio_meter.prepare(mic_nome, jogo_nome)
        pico_mic, pico_jogo = self.audio_meter.read()
        ao_vivo = self.engine.is_running and not self._recording_to_file
        agora = time.time()

        pct_mic = int(round(self.slider_mic.get() * 100))
        pct_jogo = int(round(self.slider_game.get() * 100))
        ganho_mic = float(self.slider_mic.get())
        ganho_jogo = float(self.slider_game.get())
        # A barra mostra o nivel que sai para a live (depois do volume), como
        # no OBS. O pico do Windows e escalado pelo valor do mixer.
        if pico_mic is not None:
            pico_mic = min(1.0, pico_mic * ganho_mic)
        if pico_jogo is not None:
            pico_jogo = min(1.0, pico_jogo * ganho_jogo)

        if self._mic_muted:
            self.watch_mic.reset()
            self.bar_mic.set(0.0)
            self.val_mic.configure(text=f"{pct_mic}%\nMUDO")
            self.bar_mic.configure(progress_color="#8a8a95")
        else:
            if ao_vivo and ganho_mic > 0.001:
                if self.watch_mic.update(pico_mic, agora):
                    self._warn_silence("mic")
            else:
                # Volume a zero e uma escolha, nao uma falha.
                self.watch_mic.reset()
            self.bar_mic.set(audio_level_percent(pico_mic))
            self.val_mic.configure(text=f"{pct_mic}%\n{self._level_text(pico_mic)}")
            cor = "#8a8a95" if pico_mic is None else "#38d17a"
            if self.watch_mic.silencioso:
                cor = "#ffb02e"
            self.bar_mic.configure(progress_color=cor)

        if ao_vivo and ganho_jogo > 0.001:
            if self.watch_game.update(pico_jogo, agora):
                self._warn_silence("jogo")
        else:
            self.watch_game.reset()
        self.bar_game.set(audio_level_percent(pico_jogo))
        self.val_game.configure(text=f"{pct_jogo}%\n{self._level_text(pico_jogo)}")
        cor_jogo = "#8a8a95" if pico_jogo is None else "#38d17a"
        if self.watch_game.silencioso:
            cor_jogo = "#ffb02e"
        self.bar_game.configure(progress_color=cor_jogo)

        self.level_state.configure(
            text="ao vivo" if ao_vivo else "parado",
            text_color="#38d17a" if ao_vivo else "#8a8a95",
        )
        avisos: List[str] = []
        if self.watch_mic.silencioso:
            avisos.append("⚠ Microfone em silêncio")
        if self.watch_game.silencioso:
            avisos.append("⚠ Áudio do jogo em silêncio")
        if avisos:
            self.level_hint.configure(text="    ".join(avisos))
            self.level_hint.grid()
        else:
            self.level_hint.grid_remove()

    def _tick_levels(self) -> None:
        """Atualiza as barras varias vezes por segundo, na thread do Tk."""
        try:
            self._update_levels()
        except Exception:
            # Um medidor que desapareca nao pode fechar a aplicacao.
            pass
        if not self._closing:
            self.after(LEVEL_POLL_MS, self._tick_levels)

    def _update_stats(self) -> None:
        """Mostra fps, bitrate, velocidade e quedas (painel do OBS)."""
        if not self.engine.is_running:
            self.stats_label.configure(text="")
            return
        texto, sobrecarga = format_stream_stats(self.engine.stream_stats())
        if not texto:
            self.stats_label.configure(text="a medir...", text_color="#8a8a95")
            return
        self.stats_label.configure(
            text=texto,
            text_color="#ffb02e" if sobrecarga else "#8a8a95",
        )
        if (
            sobrecarga
            and not self._stats_warned
            and time.time() >= self._stats_warn_after
        ):
            self._stats_warned = True
            self.log(
                "[LIVE] Codificador sobrecarregado (veja as estatisticas no topo). "
                "Baixe a qualidade ou feche programas.",
                logging.WARNING,
            )
            self.footer(
                "⚠ Codificador sobrecarregado: a live pode falhar. "
                "Baixe a qualidade ou feche programas."
            )
        elif not sobrecarga:
            self._stats_warned = False

    def _tick_status(self) -> None:
        if self.engine.is_running:
            self.timer_label.configure(text=format_duration(self.engine.elapsed()))
        self._update_api_status()
        self._update_stats()
        if not self._closing:
            self.after(1000, self._tick_status)

    def _update_api_status(self) -> None:
        """Idade da ultima leitura OK e aviso claro de token invalido."""
        monitor = self.monitor
        agora = time.time()
        if monitor.token_error:
            self.api_label.configure(
                text=(
                    "API: token inválido ou expirado. "
                    "Gere um token novo no Graph API Explorer."
                ),
                text_color="#ff5a5a",
            )
            if not self._api_token_warned:
                self._api_token_warned = True
                self.footer(
                    "Token da API inválido ou expirado: os alertas pararam. "
                    "Gere um token novo."
                )
            return

        self._api_token_warned = False
        idade = format_age(int(max(0, agora - monitor.last_ok))) if monitor.last_ok else ""
        if not monitor.running:
            self.api_label.configure(
                text=(
                    f"API: parada. Última leitura OK há {idade}."
                    if idade else "API: parada."
                ),
                text_color="#9a9aa5",
            )
        elif not monitor.last_ok:
            self.api_label.configure(
                text=(
                    "API: sem leitura OK. Veja a consola."
                    if monitor.last_error
                    else "API: à espera da primeira leitura..."
                ),
                text_color="#ffb02e",
            )
        elif agora - monitor.last_ok <= 15:
            self.api_label.configure(
                text=f"API: OK — última leitura há {idade}.", text_color="#38d17a"
            )
        else:
            self.api_label.configure(
                text=f"API: sem leitura recente (última há {idade}).",
                text_color="#ffb02e",
            )

    # =====================================================================
    # ENCERRAMENTO
    # =====================================================================
    def _on_close(self) -> None:
        """Fecha a janela sem a deixar pendurada à espera do FFmpeg.

        A janela sai logo do ecrã; o encerramento (que pode demorar alguns
        segundos) corre numa thread. O Tk só é usado na thread principal.
        """
        if self._closing:
            return
        self._closing = True
        try:
            self._sync_config_from_widgets()
            save_config(self.config)
        except Exception:
            pass

        self.log("[APP] A encerrar...")
        self._stop_preview()
        self.sleep_blocker.release()
        self.hotkeys.unregister()
        self.withdraw()
        done = threading.Event()

        def shutdown() -> None:
            try:
                # Um teste em curso tambem tem de fechar o seu FFmpeg.
                if self._selftest_engine is not None:
                    self._selftest_engine.stop()
            except Exception:
                pass
            try:
                self.monitor.stop()
                self.engine.stop()
            except Exception:
                pass
            try:
                self.alerts.shutdown()
                # Deixar o microfone ativo ao sair evita "silencio" inesperado.
                self.mic.set_mute(False)
            except Exception:
                pass
            done.set()

        threading.Thread(target=shutdown, daemon=True).start()

        def wait_and_destroy(elapsed: int = 0) -> None:
            # Limite de 15 s: nunca deixar o processo pendurado.
            if done.is_set() or elapsed >= 150:
                self.destroy()
                return
            self.after(100, wait_and_destroy, elapsed + 1)

        self.after(100, wait_and_destroy)


# =============================================================================
# PONTO DE ENTRADA
# =============================================================================

def run_selftest() -> int:
    """Diagnostico sem interface: imprime o comando FFmpeg gerado.

    Util para confirmar que os filtros estao bem formados antes de abrir a app.
    """
    cfg = load_config()
    cfg["stream_key"] = cfg.get("stream_key") or "TESTE-STREAM-KEY"

    def safe(parts: List[str]) -> str:
        """Mostra o comando sem expor a Stream Key."""
        return " ".join(p if not p.startswith(RTMP_BASE) else RTMP_BASE + "***" for p in parts)

    cmd = build_ffmpeg_command(cfg, ALERT_FILE, pick_font(cfg), resolve_ffmpeg(cfg), True)
    print("FFmpeg:", resolve_ffmpeg(cfg))
    print("Comando (ddagrab):")
    print(safe(cmd))
    print()
    cmd2 = build_ffmpeg_command(cfg, ALERT_FILE, pick_font(cfg), resolve_ffmpeg(cfg), False)
    print("Comando (gdigrab):")
    print(safe(cmd2))
    return 0


def run_doctor() -> int:
    """Verificacoes principais, sem abrir a janela. Escreve doctor.txt.

    Devolve 0 quando nao ha erros. Os avisos nao impedem a app de arrancar.
    Corre bem num .exe de janela: o resultado fica no ficheiro, porque nao ha
    consola para mostrar o texto.
    """
    linhas: List[Tuple[str, str]] = []

    def registar(nivel: str, texto: str) -> None:
        linhas.append((nivel, texto))

    registar("INFO", f"{APP_NAME} v{APP_VERSION} - diagnostico")
    registar("INFO", f"Python {sys.version.split()[0]} em {sys.platform}")
    registar("INFO", f"Pasta: {APP_DIR}")

    cfg = load_config()
    if os.path.isfile(CONFIG_FILE):
        registar("OK", "config.json lido")
    else:
        registar("OK", "Sem config.json: primeira execucao")

    exe = resolve_ffmpeg(cfg)
    ffmpeg_ok = False
    if not exe:
        registar("ERRO", "FFmpeg nao encontrado.")
    elif os.path.sep in exe and not os.path.isfile(exe):
        registar("ERRO", f"FFmpeg em falta: {exe}")
    else:
        try:
            resultado = subprocess.run(
                [exe, "-hide_banner", "-version"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=30,
                creationflags=CREATE_NO_WINDOW,
            )
            texto = resultado.stdout.decode("utf-8", "replace").strip()
            if resultado.returncode == 0 and "ffmpeg version" in texto.lower():
                ffmpeg_ok = True
                registar("OK", f"FFmpeg: {texto.splitlines()[0][:150]}")
            else:
                registar("ERRO", "FFmpeg nao respondeu ao -version.")
        except Exception as exc:
            registar("ERRO", f"FFmpeg nao arrancou: {exc}")

    if ffmpeg_ok:
        erro_cpu = check_encoder(CPU_ENCODER, exe)
        if erro_cpu:
            registar("ERRO", f"Codificador CPU (libx264) falhou: {erro_cpu}")
        else:
            registar("OK", "Codificador CPU (libx264) funciona")

        escolhido = str(cfg.get("encoder") or DEFAULT_ENCODER)
        erro_hw = check_encoder(escolhido, exe)
        if erro_hw:
            registar(
                "AVISO", f"'{escolhido}' falhou ({erro_hw}). A app usa CPU."
            )
        else:
            registar("OK", f"Codificador escolhido: {escolhido}")

        try:
            resultado = subprocess.run(
                [exe, "-hide_banner", "-h", "filter=drawtext"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                timeout=20,
                creationflags=CREATE_NO_WINDOW,
            )
            if resultado.returncode == 0 and b"drawtext" in resultado.stdout.lower():
                registar("OK", "Filtro drawtext disponivel")
            else:
                registar("ERRO", "O FFmpeg nao tem o filtro drawtext.")
        except Exception as exc:
            registar("ERRO", f"Nao foi possivel testar o drawtext: {exc}")

    fonte = pick_font(cfg)
    if not os.path.isfile(fonte):
        registar("AVISO", f"Fonte do alerta em falta: {fonte}")
    try:
        cmd = build_ffmpeg_command(cfg, ALERT_FILE, fonte, exe, True)
        if "-filter_complex" in cmd and "-map" in cmd:
            registar("OK", "Comando da live gerado")
        else:
            registar("ERRO", "Comando da live incompleto")
        cmd_preview = build_ffmpeg_command(
            cfg, ALERT_FILE, fonte, exe, True, preview=True
        )
        if "image2pipe" in cmd_preview:
            registar("OK", "Comando da pre-visualizacao gerado")
        else:
            registar("ERRO", "Comando da pre-visualizacao incompleto")
    except Exception as exc:
        registar("ERRO", f"Comando FFmpeg: {exc}")

    try:
        fd, temporario = tempfile.mkstemp(prefix="fbdoctor_", suffix=".tmp", dir=APP_DIR)
        os.close(fd)
        os.remove(temporario)
        registar("OK", "Pasta do programa permite escrita")
    except Exception as exc:
        registar("ERRO", f"Pasta do programa sem escrita: {exc}")

    try:
        importlib.import_module("zmq")
        registar("OK", "pyzmq instalado (mute no audio enviado)")
    except Exception:
        registar("AVISO", "pyzmq em falta: o mute fica so no Windows")

    icone = os.path.join(getattr(sys, "_MEIPASS", APP_DIR), "fblive.ico")
    if os.path.isfile(icone):
        registar("OK", "Icone incluido")
    else:
        registar("AVISO", "Icone nao encontrado no pacote")

    if not str(cfg.get("stream_key") or "").strip():
        registar("AVISO", "Stream Key vazia (normal no primeiro arranque)")

    erros = sum(1 for nivel, _ in linhas if nivel == "ERRO")
    avisos = sum(1 for nivel, _ in linhas if nivel == "AVISO")
    titulo = f"{APP_NAME} v{APP_VERSION} - diagnostico"
    corpo = [titulo, "=" * len(titulo), ""]
    corpo += [f"[{nivel}] {texto}" for nivel, texto in linhas]
    corpo += ["", f"Resultado: {erros} erro(s), {avisos} aviso(s)."]

    destino = os.path.join(APP_DIR, "doctor.txt")
    try:
        with open(destino, "w", encoding="utf-8") as fh:
            fh.write("\n".join(corpo) + "\n")
    except Exception:
        destino = os.path.join(tempfile.gettempdir(), "doctor.txt")
        try:
            with open(destino, "w", encoding="utf-8") as fh:
                fh.write("\n".join(corpo) + "\n")
        except Exception:
            destino = ""

    if sys.stdout is not None:
        print("\n".join(corpo))
        if destino:
            print(f"\nRelatorio: {destino}")

    return 1 if erros else 0


def main() -> int:
    if "--doctor" in sys.argv:
        return run_doctor()
    if "--check" in sys.argv or "--selftest" in sys.argv:
        return run_selftest()

    try:
        app = FacebookLiveApp()
        app.mainloop()
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    sys.exit(main())
