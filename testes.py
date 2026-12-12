"""Testes sem interface do FB Live Streamer.

Corre com:
    py testes.py            (Windows)
    python3 testes.py       (Linux/macOS)

Nao abre janela. Os testes que precisam de FFmpeg sao saltados se ele nao
estiver no PATH; para indicar outro executavel:
    set FFMPEG=C:\\ffmpeg\\bin\\ffmpeg.exe     (Windows)
    FFMPEG=/usr/bin/ffmpeg python3 testes.py
"""

from __future__ import annotations

import importlib
import importlib.util
import io
import json
import logging
import logging.handlers
import os
import queue
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
import wave
from typing import Any, Dict, List

RAIZ = os.path.dirname(os.path.abspath(__file__))


class _ModuloFalso(types.ModuleType):
    """Modulo vazio: devolve classes vazias para qualquer atributo."""

    def __getattr__(self, nome: str) -> Any:
        if nome.startswith("__"):
            raise AttributeError(nome)
        return type(nome, (), {})


def _sem_interface() -> None:
    """Carrega o programa sem exigir customtkinter/Tk/rede.

    Os testes chamam funcoes puras e o motor; nao criam widgets. Se as
    bibliotecas de interface existirem, sao usadas normalmente.
    """
    for nome in ("customtkinter", "requests"):
        try:
            importlib.import_module(nome)
        except Exception:
            sys.modules[nome] = _ModuloFalso(nome)

    try:
        importlib.import_module("tkinter")
    except Exception:
        tk = _ModuloFalso("tkinter")
        tk.filedialog = _ModuloFalso("tkinter.filedialog")
        tk.messagebox = _ModuloFalso("tkinter.messagebox")
        sys.modules["tkinter"] = tk
        sys.modules["tkinter.filedialog"] = tk.filedialog
        sys.modules["tkinter.messagebox"] = tk.messagebox


_sem_interface()
sys.path.insert(0, RAIZ)
import facebook_live_streamer as app  # noqa: E402


def _achar_ffmpeg() -> str:
    exe = os.environ.get("FFMPEG", "").strip()
    if exe and os.path.isfile(exe):
        return exe
    exe = shutil.which("ffmpeg") or ""
    if exe:
        return exe
    local = os.path.join(RAIZ, "ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    return local if os.path.isfile(local) else ""


FFMPEG = _achar_ffmpeg()
SEM_FFMPEG = "FFmpeg nao encontrado (defina a variavel FFMPEG)"
TEM_ZMQ = importlib.util.find_spec("zmq") is not None


def _log(mensagens: List[str]):
    def registrar(msg: str, nivel: int = 20) -> None:
        mensagens.append(msg)

    return registrar


def _rgb(path: str) -> bool:
    """True se o FFmpeg consegue abrir e ler o inicio do ficheiro."""
    r = subprocess.run(
        [FFMPEG, "-v", "error", "-t", "1", "-i", path, "-f", "null", "-"],
        capture_output=True, text=True,
    )
    return r.returncode == 0 and "moov atom not found" not in r.stderr


class Base(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.mkdtemp(prefix="fbtest_")
        self.addCleanup(shutil.rmtree, self.tmp, ignore_errors=True)

    def cfg(self, modo: str = "live", ficheiro: str = "", **extra: Any) -> Dict[str, Any]:
        c = dict(app.DEFAULT_CONFIG)
        c.update({
            "output_mode": modo,
            "output_file": ficheiro,
            "webcam_enabled": False,
            "mic_device": "",
            "desktop_device": "",
            "stream_key": "CHAVE-TESTE",
        })
        c.update(extra)
        return c

    def caminho(self, nome: str) -> str:
        return os.path.join(self.tmp, nome)


class TestComando(Base):
    """Comando FFmpeg e validacao antes de arrancar."""

    def test_modo_live(self) -> None:
        cmd = app.build_ffmpeg_command(self.cfg(), "alerta.txt", "fonte.ttf", "ffmpeg", False)
        self.assertEqual(cmd[-2:], ["flv", app.RTMP_BASE + "CHAVE-TESTE"])
        self.assertIn("-flvflags", cmd)
        self.assertNotIn("-movflags", cmd)

    def test_ficheiro_mp4_fragmentado(self) -> None:
        destino = self.caminho("teste.mp4")
        cmd = app.build_ffmpeg_command(
            self.cfg("file", destino), "alerta.txt", "fonte.ttf", "ffmpeg", False
        )
        self.assertEqual(cmd[-2:], ["mp4", destino])
        self.assertIn("+frag_keyframe+empty_moov+default_base_moof", cmd)
        self.assertFalse(any("rtmps" in str(p) for p in cmd))

    def test_ficheiro_mkv(self) -> None:
        destino = self.caminho("teste.mkv")
        cmd = app.build_ffmpeg_command(
            self.cfg("file", destino), "alerta.txt", "fonte.ttf", "ffmpeg", False
        )
        self.assertEqual(cmd[-2:], ["matroska", destino])
        self.assertNotIn("-movflags", cmd)

    def test_ficheiro_sem_caminho(self) -> None:
        logs: List[str] = []
        eng = app.StreamEngine(lambda: self.cfg("file", ""), _log(logs))
        self.assertFalse(eng.start())
        self.assertTrue(any("Escolha o ficheiro" in m for m in logs), logs)
        self.assertFalse(any("Stream Key" in m for m in logs), logs)

    def test_live_sem_chave(self) -> None:
        logs: List[str] = []
        eng = app.StreamEngine(lambda: self.cfg("live", "", stream_key=""), _log(logs))
        self.assertFalse(eng.start())
        self.assertTrue(any("Stream Key em falta" in m for m in logs), logs)

    def test_modo_preview(self) -> None:
        """O preview usa a mesma imagem, mas sem audio e sem RTMPS."""
        cmd = app.build_ffmpeg_command(
            self.cfg(webcam_enabled=True, webcam_device="Cam"),
            "alerta.txt",
            "fonte.ttf",
            "ffmpeg",
            False,
            preview=True,
        )
        texto = " ".join(cmd)
        self.assertIn("-f", cmd)
        self.assertIn("image2pipe", cmd)
        self.assertIn("mjpeg", cmd)
        self.assertIn("-an", cmd)
        self.assertIn("[prev]", texto)
        self.assertIn("video=Cam", texto)
        self.assertIn("overlay", texto)
        self.assertNotIn("anullsrc", texto)
        self.assertNotIn("rtmps", texto)
        self.assertNotIn("audio=", texto)
        self.assertNotIn("-c:a", cmd)

    def test_mixer_com_dois_canais(self) -> None:
        cfg = self.cfg(
            mic_device="MIC", desktop_device="JOGO",
            mic_volume=0.5, game_volume=1.25,
        )
        cmd = app.build_ffmpeg_command(
            cfg, "alerta.txt", "fonte.ttf", "ffmpeg", False, 5611,
            desktop_zmq_port=5612,
        )
        filtro = cmd[cmd.index("-filter_complex") + 1]
        self.assertIn("volume@mic=volume=0.500", filtro)
        self.assertIn("volume@jogo=volume=1.250", filtro)
        self.assertIn(":5611", filtro)
        self.assertIn(":5612", filtro)

        sem = app.build_ffmpeg_command(cfg, "alerta.txt", "fonte.ttf", "ffmpeg", False)
        filtro2 = sem[sem.index("-filter_complex") + 1]
        self.assertIn("volume@mic=volume=0.500", filtro2)
        self.assertIn("volume@jogo=volume=1.250", filtro2)
        self.assertNotIn("azmq", filtro2)

    def test_modo_live_tem_estatisticas(self) -> None:
        cmd = app.build_ffmpeg_command(
            self.cfg(), "alerta.txt", "fonte.ttf", "ffmpeg", False
        )
        self.assertIn("-progress", cmd)
        self.assertEqual(cmd[cmd.index("-progress") + 1], "pipe:1")
        prev = app.build_ffmpeg_command(
            self.cfg(), "alerta.txt", "fonte.ttf", "ffmpeg", False, preview=True
        )
        self.assertNotIn("-progress", prev)

    def test_separa_frames_jpeg(self) -> None:
        um = b"\xff\xd8AAA\xff\xd9"
        dois = b"\xff\xd8BBB\xff\xd9"
        frames, resto = app.extract_jpeg_frames(um + dois + b"\xff\xd8CCC")
        self.assertEqual(frames, [um, dois])
        self.assertEqual(resto, b"\xff\xd8CCC")


class _SockFalso:
    """Socket ZMQ falso, so para ver os comandos enviados."""

    def __init__(self) -> None:
        self.enviado: List[str] = []
        self.resposta = "0 Success"

    def send_string(self, texto: str) -> None:
        self.enviado.append(texto)

    def recv_string(self) -> str:
        return self.resposta

    def close(self, linger: int = 0) -> None:
        pass


class TestMixer(unittest.TestCase):
    """Volumes separados e mute sem perder o volume escolhido."""

    def test_volume_separado_por_canal(self) -> None:
        motor = app.StreamEngine(lambda: {}, lambda *a, **k: None)
        motor.is_running = True
        mic, jogo = _SockFalso(), _SockFalso()
        motor._zmq_sock, motor._desk_sock = mic, jogo

        self.assertTrue(motor.set_gain("mic", 0.5))
        self.assertEqual(mic.enviado[-1], "volume@mic volume 0.500")
        self.assertEqual(jogo.enviado, [])

        self.assertTrue(motor.set_gain("jogo", 1.25))
        self.assertEqual(jogo.enviado[-1], "volume@jogo volume 1.250")

        self.assertTrue(motor.set_gain("mic", 5.0))
        self.assertEqual(motor.mic_gain, app.MAX_GAIN)
        self.assertEqual(mic.enviado[-1], f"volume@mic volume {app.MAX_GAIN:.3f}")
        self.assertFalse(motor.set_gain("outro", 1.0))

    def test_mute_mantem_o_volume(self) -> None:
        motor = app.StreamEngine(lambda: {}, lambda *a, **k: None)
        motor.is_running = True
        mic = _SockFalso()
        motor._zmq_sock = mic

        self.assertTrue(motor.set_gain("mic", 0.4))
        self.assertTrue(motor.set_stream_mute(True))
        self.assertEqual(mic.enviado[-1], "volume@mic volume 0.000")
        self.assertTrue(motor.set_stream_mute(False))
        self.assertEqual(mic.enviado[-1], "volume@mic volume 0.400")

    def test_erro_do_ffmpeg_devolve_false(self) -> None:
        motor = app.StreamEngine(lambda: {}, lambda *a, **k: None)
        motor.is_running = True
        mic = _SockFalso()
        mic.resposta = "38 Function not implemented"
        motor._zmq_sock = mic
        self.assertFalse(motor.set_gain("mic", 0.5))

    def test_audio_gain_limita_os_valores(self) -> None:
        self.assertEqual(app.audio_gain({}, "mic_volume"), 1.0)
        self.assertEqual(app.audio_gain({"mic_volume": "x"}, "mic_volume"), 1.0)
        self.assertEqual(app.audio_gain({"mic_volume": -2}, "mic_volume"), 0.0)
        self.assertEqual(app.audio_gain({"mic_volume": 9}, "mic_volume"), app.MAX_GAIN)


class TestEstatisticas(unittest.TestCase):
    """Leitura do relatorio -progress do FFmpeg (painel do OBS)."""

    def test_le_fps_bitrate_velocidade_e_quedas(self) -> None:
        motor = app.StreamEngine(lambda: {}, lambda *a, **k: None)
        for linha in (
            "fps=30.00",
            "bitrate=3500.0kbits/s",
            "speed=1.01x",
            "drop_frames=0",
        ):
            self.assertTrue(motor._parse_progress(linha), linha)
        self.assertTrue(motor._parse_progress("progress=continue"))
        stats = motor.stream_stats()
        self.assertEqual(stats["fps"], "30.00")
        self.assertEqual(stats["bitrate"], "3500.0kbits/s")
        self.assertEqual(stats["drop_frames"], "0")
        self.assertGreater(motor.stats_updated, 0.0)
        self.assertFalse(motor._parse_progress("[FFMPEG] erro normal"))
        self.assertFalse(motor._parse_progress("frame= 12 com espaco"))

    def test_estatisticas_sem_quedas_falsas(self) -> None:
        base = {"fps": "30.00", "bitrate": "3500.0kbits/s", "speed": "1.00x"}
        texto, alerta = app.format_stream_stats({**base, "drop_frames": "0"})
        self.assertIn("30 fps", texto)
        self.assertIn("3500 kbps", texto)
        self.assertNotIn("descartados", texto)
        self.assertNotIn("quedas", texto)
        self.assertFalse(alerta)

        texto, alerta = app.format_stream_stats({**base, "drop_frames": "N/A"})
        self.assertNotIn("descartados", texto)
        self.assertFalse(alerta)

        texto, alerta = app.format_stream_stats({**base, "drop_frames": "7"})
        self.assertIn("7 frames descartados", texto)
        self.assertTrue(alerta)

        texto, alerta = app.format_stream_stats(
            {"fps": "0.00", "speed": "0.90x", "drop_frames": "N/A"}
        )
        self.assertIn("0.90x", texto)
        self.assertNotIn("fps", texto)
        self.assertTrue(alerta)


class TestNiveisAudio(unittest.TestCase):
    """Escala das barras e deteção de silêncio durante a live."""

    def test_escala_em_db(self) -> None:
        self.assertEqual(app.audio_level_percent(None), 0.0)
        self.assertAlmostEqual(app.audio_level_percent(1.0), 1.0)
        self.assertLess(app.audio_level_percent(0.001), 0.01)
        self.assertGreater(
            app.audio_level_percent(0.1), app.audio_level_percent(0.01)
        )
        self.assertEqual(app.audio_level_db(0.0), app.LEVEL_DB_FLOOR)
        self.assertIsNone(app.audio_level_db(None))

    def test_silencio_so_depois_de_haver_som(self) -> None:
        vigia = app.SilenceWatcher(10.0)
        self.assertFalse(vigia.update(0.0, 0.0))
        self.assertFalse(vigia.update(0.0, 100.0))
        self.assertFalse(vigia.silencioso)
        self.assertFalse(vigia.update(0.5, 101.0))
        self.assertFalse(vigia.update(0.0, 102.0))
        self.assertFalse(vigia.update(0.0, 111.0))
        self.assertTrue(vigia.update(0.0, 112.0))
        self.assertTrue(vigia.silencioso)
        self.assertFalse(vigia.update(0.0, 120.0))
        self.assertFalse(vigia.update(0.5, 121.0))
        self.assertFalse(vigia.silencioso)
        self.assertFalse(vigia.update(0.0, 122.0))
        self.assertTrue(vigia.update(0.0, 133.0))

    def test_sem_leitura_nao_avisa(self) -> None:
        vigia = app.SilenceWatcher(1.0)
        self.assertFalse(vigia.update(None, 0.0))
        vigia.update(0.5, 1.0)
        self.assertFalse(vigia.update(None, 2.0))
        self.assertFalse(vigia.silencioso)


class TestReconexao(Base):
    """Reconexao automatica quando a ligacao da live cai."""

    def _motor(self, estados: List[Any], crashes: List[int]) -> Any:
        return app.StreamEngine(
            lambda: self.cfg(),
            lambda *a, **k: None,
            lambda: crashes.append(1),
            None,
            lambda *a: estados.append(a),
        )

    def test_volta_a_ligar_na_segunda_tentativa(self) -> None:
        estados: List[Any] = []
        crashes: List[int] = []
        motor = self._motor(estados, crashes)
        original = app.RECONNECT_DELAYS
        app.RECONNECT_DELAYS = (0.01, 0.01, 0.01)
        tentativas: List[bool] = []

        def falso_start(reconnect: bool = False) -> bool:
            tentativas.append(reconnect)
            if len(tentativas) < 2:
                return False
            motor.is_running = True
            motor.started_at = time.time()
            return True

        motor.start = falso_start  # type: ignore[method-assign]
        try:
            motor._reconnect_loop(1, 123.0)
        finally:
            app.RECONNECT_DELAYS = original
        self.assertEqual(tentativas, [True, True])
        self.assertEqual(estados[-1][0], "ok")
        self.assertFalse(crashes)
        self.assertEqual(motor.started_at, 123.0)
        self.assertFalse(motor.reconnecting)

    def test_desiste_apos_as_tentativas(self) -> None:
        estados: List[Any] = []
        crashes: List[int] = []
        motor = self._motor(estados, crashes)
        original = app.RECONNECT_DELAYS
        app.RECONNECT_DELAYS = (0.01, 0.01, 0.01)
        tentativas: List[int] = []

        def falso_start(reconnect: bool = False) -> bool:
            tentativas.append(1)
            return False

        motor.start = falso_start  # type: ignore[method-assign]
        try:
            motor._reconnect_loop(1, 0.0)
        finally:
            app.RECONNECT_DELAYS = original
        self.assertEqual(len(tentativas), 3)
        self.assertEqual(estados[-1][0], "failed")
        self.assertEqual(len(crashes), 1)
        self.assertTrue(motor.reconnect_failed)
        self.assertFalse(motor.reconnecting)

    def test_queda_inesperada_arranca_reconexao(self) -> None:
        estados: List[Any] = []
        crashes: List[int] = []
        motor = self._motor(estados, crashes)
        original = app.RECONNECT_DELAYS
        app.RECONNECT_DELAYS = (0.01, 0.01, 0.01)
        tentativas: List[bool] = []

        def falso_start(reconnect: bool = False) -> bool:
            tentativas.append(reconnect)
            motor.is_running = True
            return True

        motor.start = falso_start  # type: ignore[method-assign]
        try:
            motor.is_running = True
            motor.started_at = time.time()
            motor._handle_unexpected_exit(1)
            limite = time.time() + 3
            while motor.reconnecting and time.time() < limite:
                time.sleep(0.01)
        finally:
            app.RECONNECT_DELAYS = original
        self.assertEqual(tentativas, [True])
        self.assertEqual(estados[-1][0], "ok")
        self.assertEqual(crashes, [])

    def test_parar_cancela_a_reconexao(self) -> None:
        estados: List[Any] = []
        crashes: List[int] = []
        motor = self._motor(estados, crashes)
        original = app.RECONNECT_DELAYS
        app.RECONNECT_DELAYS = (5.0, 5.0, 5.0)
        tentativas: List[int] = []

        def falso_start(reconnect: bool = False) -> bool:
            tentativas.append(1)
            return False

        motor.start = falso_start  # type: ignore[method-assign]
        try:
            thread = threading.Thread(target=motor._reconnect_loop, args=(1, 0.0))
            thread.start()
            limite = time.time() + 2
            while not estados and time.time() < limite:
                time.sleep(0.01)
            motor.stop()
            thread.join(timeout=2)
        finally:
            app.RECONNECT_DELAYS = original
        self.assertFalse(thread.is_alive())
        self.assertEqual(tentativas, [])
        self.assertEqual(crashes, [])


@unittest.skipUnless(FFMPEG, SEM_FFMPEG)
class TestFicheiro(Base):
    """Gravacao real para ficheiro, paragem e fecho forcado."""

    def gravar_cauda(self, caminho: str, segundos: int = 2) -> None:
        """Usa os argumentos de saida gerados pelo programa."""
        cmd = app.build_ffmpeg_command(
            self.cfg("file", caminho), self.caminho("alerta.txt"), "fonte.ttf", FFMPEG, False
        )
        cauda = cmd[cmd.index("-c:a"):]
        completo = [
            FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
            "-f", "lavfi", "-i", f"color=c=black:s=320x240:r=30:d={segundos}",
            "-f", "lavfi", "-i", f"sine=frequency=440:duration={segundos}",
            "-map", "0:v", "-map", "1:a",
        ] + cauda
        r = subprocess.run(completo, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr[-500:])

    def test_grava_mp4_e_mkv(self) -> None:
        for nome in ("teste.mp4", "teste.mkv"):
            with self.subTest(nome=nome):
                destino = self.caminho(nome)
                self.gravar_cauda(destino)
                self.assertGreater(os.path.getsize(destino), 10000)
                self.assertTrue(_rgb(destino), "o ficheiro gravado nao abre")

    def _arranca(self, caminho: str) -> subprocess.Popen:
        return subprocess.Popen(
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
             "-f", "lavfi", "-i", "testsrc=s=320x240:r=30", "-c:v", "libx264",
             "-f", "mp4", caminho],
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )

    def test_parar_com_q_fecha_o_ficheiro(self) -> None:
        destino = self.caminho("parar.mp4")
        logs: List[str] = []
        eng = app.StreamEngine(lambda: self.cfg("file", destino), _log(logs))
        proc = self._arranca(destino)
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        time.sleep(1.2)
        eng._proc = proc
        eng.is_running = True
        eng.started_at = time.time()
        eng.stop()
        self.assertEqual(proc.poll(), 0)
        self.assertIn("[REC] A fechar o ficheiro...", logs)
        self.assertIn("[REC] Gravacao terminada.", logs)
        self.assertTrue(_rgb(destino), "o ficheiro nao abre depois de parar")
        if proc.stderr is not None:
            proc.stderr.close()

    def test_fecho_forcado(self) -> None:
        base = [FFMPEG, "-hide_banner", "-loglevel", "error", "-y",
                "-f", "lavfi", "-i", "testsrc=s=320x240:r=30", "-c:v", "libx264"]

        def mata(nome: str, extra: List[str]) -> str:
            destino = self.caminho(nome)
            proc = subprocess.Popen(
                base + extra + [destino], stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            )
            # Espera por dados visiveis antes de matar. No Windows o arranque
            # pode demorar e sem isto matavamos o FFmpeg antes de ele criar o
            # ficheiro, o que nao testa o fecho forcado.
            limite = time.time() + 15
            while time.time() < limite:
                if os.path.exists(destino) and os.path.getsize(destino) > 100_000:
                    break
                if proc.poll() is not None:
                    break
                time.sleep(0.2)
            time.sleep(1.5)  # deixa fechar pelo menos um fragmento de 1 s
            proc.kill()
            proc.wait()
            return destino

        frag = ["-movflags", "+frag_keyframe+empty_moov+default_base_moof",
                "-frag_duration", "1000000", "-f", "mp4"]
        simples = mata("morto.mp4", ["-f", "mp4"])
        fragmentado = mata("morto_frag.mp4", frag)
        matroska = mata("morto.mkv", ["-f", "matroska"])

        self.assertFalse(_rgb(simples), "MP4 normal devia perder o indice")
        self.assertTrue(_rgb(fragmentado), "MP4 fragmentado devia abrir (%d bytes)" % os.path.getsize(fragmentado))
        self.assertTrue(_rgb(matroska), "MKV devia abrir (%d bytes)" % os.path.getsize(matroska))

    def test_fechar_durante_o_arranque(self) -> None:
        destino = self.caminho("nao_deve_existir.mp4")
        logs: List[str] = []
        eng = app.StreamEngine(lambda: self.cfg("file", destino), _log(logs))
        eng._shutting_down = True
        self.assertFalse(eng._spawn(False, "fonte.ttf", False))
        self.assertFalse(os.path.exists(destino), "o FFmpeg nao devia ter arrancado")
        self.assertTrue(any("Arranque cancelado" in m for m in logs), logs)


@unittest.skipUnless(FFMPEG, SEM_FFMPEG)
@unittest.skipUnless(TEM_ZMQ, "pyzmq nao instalado: mute azmq nao testavel")
class TestMute(Base):
    """Filtro azmq e mute real do audio enviado."""

    def test_filtro_com_e_sem_zmq(self) -> None:
        cfg = self.cfg(mic_device="MIC")
        com = app.build_ffmpeg_command(cfg, "alerta.txt", "fonte.ttf", FFMPEG, True, 5611)
        filtro = com[com.index("-filter_complex") + 1]
        self.assertIn("azmq=bind_address=tcp", filtro)
        self.assertIn(":5611", filtro)
        sem = app.build_ffmpeg_command(cfg, "alerta.txt", "fonte.ttf", FFMPEG, True)
        filtro2 = sem[sem.index("-filter_complex") + 1]
        self.assertNotIn("azmq", filtro2)
        self.assertIn("volume=1.0", filtro2)

    def test_mute_e2e(self) -> None:
        cfg = self.cfg(mic_device="MIC")
        porta = app.find_free_port()
        cmd = app.build_ffmpeg_command(
            cfg, self.caminho("alerta.txt"), "fonte.ttf", FFMPEG, True, porta
        )
        filtro = cmd[cmd.index("-filter_complex") + 1].split(";")[-1]
        self.assertIn("azmq", filtro)

        logs: List[str] = []
        eng = app.StreamEngine(lambda: self.cfg(), _log(logs))
        eng._zmq_port = porta
        eng.is_running = True
        destino = self.caminho("mute.wav")

        proc = subprocess.Popen(
            [FFMPEG, "-hide_banner", "-loglevel", "error", "-y", "-re",
             "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=7",
             "-filter_complex", filtro, "-map", "[aout]",
             "-c:a", "pcm_s16le", destino],
            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        self.addCleanup(lambda: proc.poll() is None and proc.kill())
        try:
            time.sleep(1.0)
            self.assertTrue(eng._open_zmq(), "nao ligou ao azmq")
            self.assertIs(eng.stream_mute_supported, True)
            time.sleep(0.5)
            self.assertTrue(eng.set_stream_mute(True), "mute recusado")
            time.sleep(1.8)
            self.assertTrue(eng.set_stream_mute(True), "mute repetido recusado")
            time.sleep(0.5)
            self.assertTrue(eng.set_stream_mute(False), "unmute recusado")
            time.sleep(2.6)
        finally:
            eng._close_zmq()

        self.assertEqual(proc.wait(timeout=20), 0, "o FFmpeg de teste falhou")
        if proc.stderr is not None:
            proc.stderr.close()
        with wave.open(destino) as w:
            canais = w.getnchannels()
            bruto = w.readframes(w.getnframes())
        util = len(bruto) - (len(bruto) % (2 * canais))
        amostras = struct.unpack("<%dh" % (util // 2), bruto[:util])[::canais]

        def rms(c: List[int]) -> float:
            return (sum(x * x for x in c) / len(c)) ** 0.5 if c else 0.0

        seg = len(amostras) // 7
        niveis = [round(rms(amostras[i * seg:(i + 1) * seg])) for i in range(7)]
        self.assertGreater(niveis[0], 500, niveis)
        self.assertLess(niveis[3], 50, niveis)
        self.assertGreater(niveis[5], 500, niveis)

    def test_mute_sem_live_devolve_false(self) -> None:
        eng = app.StreamEngine(lambda: self.cfg(), _log([]))
        self.assertFalse(eng.set_stream_mute(True))


class TestCodificador(Base):
    """Troca automatica para CPU quando o codificador falha no arranque."""

    def _engine(self, encoder: str, logs: List[str]):
        cfg = self.cfg(encoder=encoder)
        eng = app.StreamEngine(lambda: cfg, _log(logs))
        eng.probe_ddagrab = lambda: False
        eng.probe_stream_mute = lambda: True
        return eng, cfg

    def test_nvenc_falha_usa_cpu(self) -> None:
        logs: List[str] = []
        eng, cfg = self._engine("NVIDIA NVENC (h264_nvenc)", logs)
        vistos: List[str] = []

        def falso_spawn(_ddagrab: bool, _fonte: str, _zmq: bool = False) -> bool:
            atual = eng._encoder_override or cfg["encoder"]
            vistos.append(atual)
            return atual == app.CPU_ENCODER

        eng._spawn = falso_spawn  # type: ignore[method-assign]
        self.assertTrue(eng.start())
        self.assertEqual(vistos, ["NVIDIA NVENC (h264_nvenc)", app.CPU_ENCODER])
        self.assertTrue(
            any("arranque com" in m and app.CPU_ENCODER in m for m in logs), logs
        )
        self.assertTrue(any(m.startswith("[FFMPEG] A usar '") for m in logs), logs)
        self.assertEqual(cfg["encoder"], "NVIDIA NVENC (h264_nvenc)")
        self.assertEqual(eng._encoder_override, "", "a troca devia ser so nesta sessao")
        self.assertEqual(eng.encoder_failed, "NVIDIA NVENC (h264_nvenc)")

    def test_cpu_nao_tenta_duas_vezes(self) -> None:
        logs: List[str] = []
        eng, cfg = self._engine(app.CPU_ENCODER, logs)
        vistos: List[str] = []

        def falso_spawn(_ddagrab: bool, _fonte: str, _zmq: bool = False) -> bool:
            vistos.append(eng._encoder_override or cfg["encoder"])
            return False

        eng._spawn = falso_spawn  # type: ignore[method-assign]
        self.assertFalse(eng.start())
        self.assertEqual(vistos, [app.CPU_ENCODER])
        self.assertEqual(eng.encoder_failed, "")

    def test_segredos_com_dpapi(self) -> None:
        original_protect, original_unprotect = app._dpapi_protect, app._dpapi_unprotect
        app._dpapi_protect = lambda data: b"enc:" + data
        app._dpapi_unprotect = lambda data: data[4:]
        try:
            protegido = app.protect_secret("FB-1234")
            self.assertTrue(protegido.startswith("dpapi:"))
            self.assertNotIn("FB-1234", protegido)
            self.assertEqual(app.unprotect_secret(protegido), "FB-1234")
            # Nao cifra duas vezes.
            self.assertEqual(app.protect_secret(protegido), protegido)
            # Config antiga em texto simples continua a ser lida.
            self.assertEqual(app.unprotect_secret("FB-ANTIGA"), "FB-ANTIGA")
        finally:
            app._dpapi_protect, app._dpapi_unprotect = original_protect, original_unprotect

        self.assertEqual(app.unprotect_secret("dpapi:***"), "")
        original = app._dpapi_unprotect
        app._dpapi_unprotect = lambda data: None
        try:
            self.assertEqual(app.unprotect_secret("dpapi:QUJD"), "")
        finally:
            app._dpapi_unprotect = original

    def test_webcam_abre_e_grava_foto(self) -> None:
        original = app.subprocess.run
        with tempfile.TemporaryDirectory() as pasta:
            caminho = os.path.join(pasta, "cam.png")
            with open(caminho, "wb") as fh:
                fh.write(b"\x89PNG\r\n")
            app.subprocess.run = lambda *a, **k: types.SimpleNamespace(
                returncode=0, stderr=b""
            )
            try:
                ok, erro = app.capture_webcam_frame("ffmpeg", "Cam", caminho)
            finally:
                app.subprocess.run = original
            self.assertTrue(ok)
            self.assertEqual(erro, "")

    def test_webcam_ocupada(self) -> None:
        original = app.subprocess.run
        with tempfile.TemporaryDirectory() as pasta:
            caminho = os.path.join(pasta, "cam.png")
            detalhe = b"[dshow @ 1] Could not open video device 'Cam': I/O error"
            app.subprocess.run = lambda *a, **k: types.SimpleNamespace(
                returncode=1, stderr=detalhe
            )
            try:
                ok, erro = app.capture_webcam_frame("ffmpeg", "Cam", caminho)
            finally:
                app.subprocess.run = original
        self.assertFalse(ok)
        self.assertIn("I/O error", erro)
        self.assertIn("ocupada", app.webcam_problem_message(erro))
        self.assertIn("ocupada", app.explain_ffmpeg_error(erro))
        # I/O de disco nao deve virar "webcam ocupada".
        self.assertEqual(app.explain_ffmpeg_error("Error writing trailer: I/O error"), "")

    def test_webcam_erro_desconhecido(self) -> None:
        self.assertIn("Não foi possível abrir", app.webcam_problem_message("erro raro"))

    def test_mede_upload(self) -> None:
        resposta = types.SimpleNamespace(status_code=200)
        original_post = app.requests.post
        original_time = app.time.time
        tempos = iter([100.0, 104.0])
        app.requests.post = lambda *a, **k: resposta
        app.time.time = lambda: next(tempos)
        try:
            mbps, expirou = app.measure_upload_mbps()
        finally:
            app.requests.post = original_post
            app.time.time = original_time
        self.assertFalse(expirou)
        self.assertIsNotNone(mbps)
        self.assertAlmostEqual(mbps or 0, 6.0, places=1)

        # Sem resposta no tempo limite: ligacao demasiado lenta.
        class _TempoEsgotado(Exception):
            pass

        original_timeout = app.requests.Timeout

        def sem_tempo(*a: Any, **k: Any) -> Any:
            raise _TempoEsgotado()

        app.requests.Timeout = _TempoEsgotado
        app.requests.post = sem_tempo
        try:
            mbps, expirou = app.measure_upload_mbps()
        finally:
            app.requests.post = original_post
            app.requests.Timeout = original_timeout
        self.assertIsNone(mbps)
        self.assertTrue(expirou)

        # Servidor com erro: nao e possivel medir.
        app.requests.post = lambda *a, **k: types.SimpleNamespace(status_code=500)
        try:
            mbps, expirou = app.measure_upload_mbps()
        finally:
            app.requests.post = original_post
        self.assertIsNone(mbps)
        self.assertFalse(expirou)

    def test_conselho_de_upload(self) -> None:
        self.assertIn("720p 30fps (2500 kbps)", app.RESOLUTIONS)
        self.assertEqual(app.RESOLUTIONS["720p 30fps (2500 kbps)"]["bitrate"], 2500)
        ok, texto = app.describe_upload(8.0, False)
        self.assertTrue(ok)
        self.assertIn("aguenta", texto)
        ok, texto = app.describe_upload(3.6, False)
        self.assertFalse(ok)
        self.assertIn("720p 30fps (2500 kbps)", texto)
        ok, texto = app.describe_upload(2.0, False)
        self.assertFalse(ok)
        self.assertIn("Ligação fraca", texto)
        ok, texto = app.describe_upload(None, True)
        self.assertFalse(ok)
        self.assertIn("muito lenta", texto)
        ok, texto = app.describe_upload(None, False)
        self.assertFalse(ok)
        self.assertIn("Não foi possível medir", texto)

    def test_resultado_do_upload_no_rodape(self) -> None:
        rodapes: List[str] = []
        falso = types.SimpleNamespace(
            _selftest_running=True,
            btn_upload=types.SimpleNamespace(configure=lambda **k: None),
            btn_selftest=types.SimpleNamespace(configure=lambda **k: None),
            _update_live_buttons=lambda: None,
            footer=lambda t: rodapes.append(t),
        )
        falso._finish_test = types.MethodType(app.FacebookLiveApp._finish_test, falso)
        app.FacebookLiveApp._on_upload_done(falso, (False, "Upload: 2.0 Mbps. Ligação fraca."))
        self.assertFalse(falso._selftest_running)
        self.assertEqual(rodapes, ["⚠ Upload: 2.0 Mbps. Ligação fraca."])

    def test_pasta_do_programa(self) -> None:
        self.assertEqual(app.APP_DIR, os.path.dirname(os.path.abspath(app.__file__)))
        tinha = hasattr(sys, "frozen")
        antigo_exe = sys.executable
        try:
            pasta = os.path.join(self.tmp, "fblive")
            sys.frozen = True
            sys.executable = os.path.join(pasta, "FB Live Streamer")
            self.assertEqual(app._program_dir(), pasta)
        finally:
            if not tinha:
                del sys.frozen
            sys.executable = antigo_exe

    def test_config_guarda_e_le_segredos(self) -> None:
        original_file = app.CONFIG_FILE
        original_protect, original_unprotect = app._dpapi_protect, app._dpapi_unprotect
        with tempfile.TemporaryDirectory() as pasta:
            app.CONFIG_FILE = os.path.join(pasta, "config.json")
            app._dpapi_protect = lambda data: b"enc:" + data
            app._dpapi_unprotect = lambda data: data[4:]
            try:
                cfg = dict(app.DEFAULT_CONFIG)
                cfg["stream_key"] = "FB-123"
                cfg["access_token"] = "EAA-456"
                self.assertTrue(app.save_config(cfg))
                self.assertEqual(cfg["stream_key"], "FB-123", "memoria nao muda")
                with open(app.CONFIG_FILE, encoding="utf-8") as fh:
                    guardado = json.load(fh)
                self.assertTrue(guardado["stream_key"].startswith("dpapi:"))
                self.assertTrue(guardado["access_token"].startswith("dpapi:"))

                lido = app.load_config()
                self.assertEqual(lido["stream_key"], "FB-123")
                self.assertEqual(lido["access_token"], "EAA-456")

                # Ficheiro antigo, em texto simples: abre sem alteracoes.
                with open(app.CONFIG_FILE, "w", encoding="utf-8") as fh:
                    json.dump(
                        {"stream_key": "FB-ANTIGA", "access_token": "EAA-ANTIGO"}, fh
                    )
                antigo = app.load_config()
                self.assertEqual(antigo["stream_key"], "FB-ANTIGA")
                self.assertEqual(antigo["access_token"], "EAA-ANTIGO")
            finally:
                app.CONFIG_FILE = original_file
                app._dpapi_protect, app._dpapi_unprotect = original_protect, original_unprotect

    def test_traduz_erros_do_ffmpeg(self) -> None:
        self.assertIn("ocupada", app.explain_ffmpeg_error("Device or resource busy"))
        self.assertIn(
            "ocupada", app.explain_ffmpeg_error("Failed to open video device")
        )
        self.assertIn(
            "Não foi possível abrir",
            app.explain_ffmpeg_error("Could not find video device with name"),
        )
        self.assertIn("Disco cheio", app.explain_ffmpeg_error("No space left on device"))
        self.assertIn("CPU (libx264)", app.explain_ffmpeg_error("Cannot load nvcuda.dll"))
        self.assertIn("Sem ligação", app.explain_ffmpeg_error("Connection reset by peer"))
        # Erros normais do FFmpeg nao devem gerar aviso.
        self.assertEqual(app.explain_ffmpeg_error("frame= 120 fps=60"), "")
        self.assertEqual(
            app.explain_ffmpeg_error("[h264 @ 0x1] error while decoding MB 12 34"), ""
        )
        self.assertEqual(app.explain_ffmpeg_error("[dshow] Using video device 'Cam'"), "")

    def test_dica_do_ffmpeg_uma_vez(self) -> None:
        dicas: List[str] = []
        motor = app.StreamEngine(lambda: {}, lambda *a, **k: None, None, dicas.append)
        proc = types.SimpleNamespace(
            stdout=io.BytesIO(b"Device or resource busy\nDevice or resource busy\n"),
            wait=lambda timeout=None: 0,
        )
        motor._read_output(proc)
        self.assertEqual(len(dicas), 1, dicas)
        self.assertIn("ocupada", dicas[0])

        # Sem callback, a frase fica guardada para o resumo de falhas.
        motor2 = app.StreamEngine(lambda: {}, lambda *a, **k: None)
        proc2 = types.SimpleNamespace(
            stdout=io.BytesIO(b"No space left on device\n"),
            wait=lambda timeout=None: 0,
        )
        motor2._read_output(proc2)
        self.assertIn("Disco cheio", motor2.last_hint)

    def test_format_age(self) -> None:
        self.assertEqual(app.format_age(0), "0 s")
        self.assertEqual(app.format_age(5), "5 s")
        self.assertEqual(app.format_age(65), "1 min 05 s")
        self.assertEqual(app.format_age(3700), "1 h 01 min")

    def test_api_token_expirado(self) -> None:
        logs: List[str] = []
        monitor = app.GraphMonitor(
            lambda: {"access_token": "EAA", "graph_version": "v21.0"},
            lambda *a: None,
            lambda m, l=logging.INFO: logs.append(m),
        )
        resposta = types.SimpleNamespace(
            status_code=400,
            text="",
            json=lambda: {"error": {"code": 190, "message": "Session has expired"}},
        )
        original = app.requests.get
        app.requests.get = lambda *a, **k: resposta
        try:
            monitor._get("me", {}, "comments")
            self.assertTrue(monitor.token_error)
            self.assertNotIn("comments", monitor._broken)
            self.assertTrue(any("Token" in m for m in logs), logs)

            resposta_ok = types.SimpleNamespace(
                status_code=200, text="", json=lambda: {"id": "1"}
            )
            app.requests.get = lambda *a, **k: resposta_ok
            monitor._get("me", {}, "comments")
            self.assertFalse(monitor.token_error)
            self.assertGreater(monitor.last_ok, 0)
        finally:
            app.requests.get = original

    def test_estado_da_api_na_janela(self) -> None:
        textos: List[dict] = []
        rodapes: List[str] = []
        falso = types.SimpleNamespace(
            monitor=types.SimpleNamespace(
                token_error=True, running=True, last_ok=0.0, last_error=""
            ),
            api_label=types.SimpleNamespace(configure=lambda **k: textos.append(k)),
            footer=lambda t: rodapes.append(t),
            _api_token_warned=False,
        )
        app.FacebookLiveApp._update_api_status(falso)
        app.FacebookLiveApp._update_api_status(falso)
        self.assertEqual(len(rodapes), 1, "o aviso nao deve repetir-se")
        self.assertIn("token", textos[0]["text"].lower())
        self.assertEqual(textos[0]["text_color"], "#ff5a5a")

        falso.monitor.token_error = False
        falso.monitor.last_ok = time.time() - 5
        app.FacebookLiveApp._update_api_status(falso)
        self.assertIn("última leitura há", textos[-1]["text"])
        self.assertEqual(textos[-1]["text_color"], "#38d17a")

    def test_bloqueio_de_suspensao(self) -> None:
        mensagens: List[str] = []
        bloqueio = app.SleepBlocker(lambda m, l=logging.INFO: mensagens.append(m))
        chamadas: List[int] = []

        def falso(flags: int) -> int:
            chamadas.append(flags)
            return 1

        bloqueio._set = falso  # type: ignore[assignment]
        bloqueio.acquire()
        bloqueio.acquire()
        bloqueio.release()
        bloqueio.release()
        self.assertEqual(
            chamadas,
            [
                app.ES_CONTINUOUS | app.ES_SYSTEM_REQUIRED | app.ES_DISPLAY_REQUIRED,
                app.ES_CONTINUOUS,
            ],
        )
        self.assertTrue(any("bloqueada" in m for m in mensagens), mensagens)
        self.assertTrue(any("normal outra vez" in m for m in mensagens), mensagens)
        if os.name != "nt":
            self.assertFalse(app.SleepBlocker(lambda *a: None).supported)

    def _app_autoteste(self) -> types.SimpleNamespace:
        return types.SimpleNamespace(
            config={"encoder": "CPU (libx264)"},
            log=lambda m, l=logging.INFO: None,
            _ui_queue=queue.Queue(),
            engine=types.SimpleNamespace(probe_stream_mute=lambda: True),
            _selftest_engine=None,
        )

    def test_autoteste_para_com_ambiente_em_falta(self) -> None:
        falso = self._app_autoteste()
        original = app.check_environment
        app.check_environment = lambda *a, **k: ["ffmpeg"]
        try:
            app.FacebookLiveApp._selftest_worker(falso)
        finally:
            app.check_environment = original
        tipo, (ok, msg) = falso._ui_queue.get_nowait()
        self.assertEqual(tipo, "selftest_done")
        self.assertFalse(ok)
        self.assertIn("FFmpeg em falta", msg)

    def test_autoteste_mostra_erro_do_codificador(self) -> None:
        falso = self._app_autoteste()
        original_env, original_enc = app.check_environment, app.check_encoder
        app.check_environment = lambda *a, **k: []
        app.check_encoder = lambda *a, **k: "Cannot load nvcuda.dll"
        try:
            app.FacebookLiveApp._selftest_worker(falso)
        finally:
            app.check_environment, app.check_encoder = original_env, original_enc
        _, (ok, msg) = falso._ui_queue.get_nowait()
        self.assertFalse(ok)
        self.assertIn("Cannot load nvcuda.dll", msg)

    def test_autoteste_traduz_erro_do_arranque(self) -> None:
        falso = self._app_autoteste()

        class _MotorFalso:
            def __init__(self, get_cfg: Any, log: Any) -> None:
                self.last_error = "Device or resource busy"
                self.last_hint = ""
                self.is_running = False

            def start(self) -> bool:
                return False

            def stop(self) -> None:
                pass

        originais = (app.check_environment, app.check_encoder, app.StreamEngine)
        app.check_environment = lambda *a, **k: []
        app.check_encoder = lambda *a, **k: None
        app.StreamEngine = _MotorFalso  # type: ignore[assignment]
        try:
            app.FacebookLiveApp._selftest_worker(falso)
        finally:
            app.check_environment, app.check_encoder, app.StreamEngine = originais
        _, (ok, msg) = falso._ui_queue.get_nowait()
        self.assertFalse(ok)
        self.assertIn("ocupada", msg)
        self.assertNotIn("Device or resource busy", msg)

    def test_autoteste_traduz_queda_por_disco_cheio(self) -> None:
        falso = self._app_autoteste()

        class _MotorFalso:
            def __init__(self, get_cfg: Any, log: Any) -> None:
                self.last_error = "No space left on device"
                self.last_hint = ""
                self.is_running = False

            def start(self) -> bool:
                return True

            def stop(self) -> None:
                pass

        originais = (
            app.check_environment,
            app.check_encoder,
            app.StreamEngine,
            app.SELFTEST_SECONDS,
        )
        app.check_environment = lambda *a, **k: []
        app.check_encoder = lambda *a, **k: None
        app.StreamEngine = _MotorFalso  # type: ignore[assignment]
        app.SELFTEST_SECONDS = 0
        try:
            app.FacebookLiveApp._selftest_worker(falso)
        finally:
            (
                app.check_environment,
                app.check_encoder,
                app.StreamEngine,
                app.SELFTEST_SECONDS,
            ) = originais
        _, (ok, msg) = falso._ui_queue.get_nowait()
        self.assertFalse(ok)
        self.assertIn("Disco cheio", msg)
        self.assertNotIn("No space left", msg)

    def test_autoteste_grava_e_limpa(self) -> None:
        falso = self._app_autoteste()

        class _MotorFalso:
            def __init__(self, get_cfg: Any, log: Any) -> None:
                self._cfg = get_cfg
                self.is_running = False
                self.last_error = ""
                self.last_hint = ""

            def start(self) -> bool:
                caminho = self._cfg()["output_file"]
                with open(caminho, "wb") as fh:
                    fh.write(b"\0" * 4096)
                self.is_running = True
                return True

            def stop(self) -> None:
                self.is_running = False

        originais = (
            app.check_environment,
            app.check_encoder,
            app.StreamEngine,
            app.SELFTEST_SECONDS,
        )
        app.check_environment = lambda *a, **k: []
        app.check_encoder = lambda *a, **k: None
        app.StreamEngine = _MotorFalso  # type: ignore[assignment]
        app.SELFTEST_SECONDS = 0
        try:
            app.FacebookLiveApp._selftest_worker(falso)
        finally:
            (
                app.check_environment,
                app.check_encoder,
                app.StreamEngine,
                app.SELFTEST_SECONDS,
            ) = originais
        _, (ok, msg) = falso._ui_queue.get_nowait()
        self.assertTrue(ok, msg)
        self.assertIn("Tudo pronto", msg)
        self.assertIn("10 s", msg)

    def test_resultado_do_autoteste_no_rodape(self) -> None:
        rodapes: List[str] = []
        falso = types.SimpleNamespace(
            _selftest_running=True,
            btn_selftest=types.SimpleNamespace(configure=lambda **k: None),
            btn_upload=types.SimpleNamespace(configure=lambda **k: None),
            _update_live_buttons=lambda: None,
            footer=lambda t: rodapes.append(t),
            log=lambda *a, **k: None,
        )
        falso._finish_test = types.MethodType(app.FacebookLiveApp._finish_test, falso)
        app.FacebookLiveApp._on_selftest_done(falso, (True, "Tudo pronto: teste"))
        self.assertFalse(falso._selftest_running)
        self.assertEqual(rodapes, ["Tudo pronto: teste"])

    def test_log_ficheiro_com_rotacao(self) -> None:
        falso = types.SimpleNamespace(_ui_queue=queue.Queue())
        app.FacebookLiveApp._setup_logging(falso)
        ficheiros = [
            h
            for h in falso._logger.handlers
            if isinstance(h, logging.handlers.RotatingFileHandler)
        ]
        self.assertEqual(len(ficheiros), 1, "devia existir um ficheiro de log")
        ficheiro = ficheiros[0]
        self.assertEqual(os.path.dirname(ficheiro.baseFilename), app.APP_DIR)
        self.assertTrue(ficheiro.baseFilename.endswith("fblive.log"))
        self.assertEqual(ficheiro.maxBytes, app.LOG_MAX_BYTES)
        self.assertEqual(ficheiro.backupCount, app.LOG_BACKUPS)
        self.assertGreaterEqual(ficheiro.maxBytes, 100_000)
        ficheiro.close()
        falso._logger.handlers.clear()

    def test_etiqueta_do_codificador(self) -> None:
        falso = types.SimpleNamespace(
            config={"encoder": "NVIDIA NVENC (h264_nvenc)"},
            engine=types.SimpleNamespace(encoder_failed=""),
        )
        self.assertEqual(
            app.FacebookLiveApp._encoder_in_use(falso), "NVIDIA NVENC (h264_nvenc)"
        )
        falso.engine.encoder_failed = "NVIDIA NVENC (h264_nvenc)"
        self.assertEqual(app.FacebookLiveApp._encoder_in_use(falso), app.CPU_ENCODER)
        falso.engine.encoder_failed = ""
        falso.config = {}
        self.assertEqual(app.FacebookLiveApp._encoder_in_use(falso), app.DEFAULT_ENCODER)

    def test_rodape_avisa_cpu(self) -> None:
        rodapes: List[str] = []
        falso = types.SimpleNamespace(
            _ui_queue=queue.Queue(),
            _closing=True,
            footer=lambda texto: rodapes.append(texto),
            after=lambda *a: None,
        )
        falso._ui_queue.put(("encoder_fallback", "NVIDIA NVENC (h264_nvenc)"))
        app.FacebookLiveApp._process_ui_queue(falso)
        self.assertTrue(rodapes, "o rodape devia ser atualizado")
        self.assertIn("CPU (libx264)", rodapes[0])
        self.assertIn("NVIDIA NVENC (h264_nvenc)", rodapes[0])

    def test_override_nao_altera_a_config(self) -> None:
        eng, cfg = self._engine("NVIDIA NVENC (h264_nvenc)", [])
        eng._encoder_override = app.CPU_ENCODER
        copia = eng._config_for_spawn()
        self.assertEqual(copia["encoder"], app.CPU_ENCODER)
        self.assertEqual(cfg["encoder"], "NVIDIA NVENC (h264_nvenc)")


class TestAmbiente(Base):
    """Verificacao de ambiente, codificador e execucao em segundo plano."""

    def test_sem_ffmpeg_nao_testa_azmq(self) -> None:
        chamadas: List[bool] = []
        problemas = app.check_environment(
            self.caminho("nao_existe"), _log([]), lambda: chamadas.append(True) or True
        )
        self.assertIn("ffmpeg", problemas)
        self.assertEqual(chamadas, [], "a sonda do azmq nao devia correr")

    @unittest.skipUnless(FFMPEG, SEM_FFMPEG)
    @unittest.skipUnless(TEM_ZMQ, "pyzmq nao instalado: sonda azmq nao testavel")
    def test_ffmpeg_com_e_sem_azmq(self) -> None:
        sem_falta = app.check_environment(FFMPEG, _log([]), lambda: True)
        self.assertNotIn("ffmpeg", sem_falta)
        self.assertNotIn("azmq", sem_falta)
        com_falta = app.check_environment(FFMPEG, _log([]), lambda: False)
        self.assertIn("azmq", com_falta)

    @unittest.skipUnless(FFMPEG, SEM_FFMPEG)
    def test_sem_pyzmq_nao_testa_azmq(self) -> None:
        original = app.REQUIRED_MODULES
        chamadas: List[bool] = []
        app.REQUIRED_MODULES = {"modulo_inexistente_xyz": "pyzmq"}
        try:
            problemas = app.check_environment(
                FFMPEG, _log([]), lambda: chamadas.append(True) or False
            )
        finally:
            app.REQUIRED_MODULES = original
        self.assertIn("pyzmq", problemas)
        self.assertNotIn("azmq", problemas)
        self.assertEqual(chamadas, [])

    @unittest.skipUnless(FFMPEG, SEM_FFMPEG)
    def test_codificador_cpu(self) -> None:
        self.assertIsNone(app.check_encoder("CPU (libx264)", FFMPEG))

    @unittest.skipUnless(FFMPEG, SEM_FFMPEG)
    def test_codificador_inexistente_devolve_erro(self) -> None:
        erro = app.check_encoder("CPU (libx264)", self.caminho("nao_existe"))
        self.assertIsInstance(erro, str)
        self.assertTrue(erro)

    def test_frase_da_linha_ambar(self) -> None:
        texto = app.format_environment_warning(["pygame", "ffmpeg", "azmq", "encoder"])
        self.assertIn("bibliotecas: pygame", texto)
        self.assertNotIn("encoder", texto.split(";")[0])
        self.assertIn("codificador escolhido sem suporte", texto)

    def test_metadados_da_compilacao(self) -> None:
        """O instalador usa a versao do programa e um sufixo de compilacao."""
        import build_windows

        self.assertEqual(build_windows._versao(), app.APP_VERSION)
        identificador = build_windows._build_id()
        self.assertTrue(
            identificador == "" or identificador.startswith("-"), identificador
        )

    def test_verificacao_nao_bloqueia(self) -> None:
        original = app.check_environment

        def lenta(*_a: Any, **_k: Any) -> List[str]:
            time.sleep(1.5)
            return ["pygame"]

        app.check_environment = lenta
        try:
            falso = types.SimpleNamespace(
                config={},
                log=lambda *a, **k: None,
                _ui_queue=queue.Queue(),
                engine=types.SimpleNamespace(probe_stream_mute=lambda: True),
            )
            inicio = time.time()
            app.FacebookLiveApp._run_environment_check(falso)
            demora = time.time() - inicio
            self.assertLess(demora, 0.3, "a chamada devia voltar de imediato")
            tipo, carga = falso._ui_queue.get(timeout=6)
            self.assertEqual((tipo, carga), ("env", ["pygame"]))
        finally:
            app.check_environment = original


class TestFecho(Base):
    """Aviso de substituicao antes de gravar."""

    def test_confirmar_substituicao(self) -> None:
        perguntas: List[str] = []
        original = app.messagebox.askyesno
        app.messagebox.askyesno = lambda titulo, texto, **k: perguntas.append(texto) or False
        try:
            falso = types.SimpleNamespace(footer=lambda _t: None)
            novo = self.caminho("novo.mp4")
            self.assertTrue(app.FacebookLiveApp._confirm_overwrite(falso, novo))
            self.assertEqual(perguntas, [], "nao devia perguntar")

            velho = self.caminho("velho.mp4")
            with open(velho, "wb") as fh:
                fh.write(b"x")
            self.assertFalse(app.FacebookLiveApp._confirm_overwrite(falso, velho))
            self.assertIn(velho, perguntas[0])
            self.assertIn("substitu", perguntas[0].lower())
        finally:
            app.messagebox.askyesno = original


if __name__ == "__main__":
    if not FFMPEG:
        print("AVISO: FFmpeg nao encontrado. Os testes de gravacao e mute serao saltados.")
        print("       Defina FFMPEG=C:\\caminho\\ffmpeg.exe e corra outra vez.\n")
    unittest.main(verbosity=2)
