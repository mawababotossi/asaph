"""
FastRTC integration for MagentaRT real-time streaming.

This module provides a Gradio-native interface for MagentaRT using FastRTC,
enabling real-time audio streaming with live parameter updates.

Key notes:
- MagentaRT system handles crossfading internally.
- Many FastRTC builds assume mono in the outgoing PyAV path; we downmix to mono
  int16 for now (easy to switch once FastRTC stereo output is patched).
"""

from __future__ import annotations

import os

import numpy as np
import gradio as gr
from typing import Callable, Optional
from dataclasses import dataclass

# FastRTC imports
try:
    from fastrtc import Stream, StreamHandler, get_cloudflare_turn_credentials, get_cloudflare_turn_credentials_async
    FASTRTC_AVAILABLE = True
except ImportError:
    FASTRTC_AVAILABLE = False
    print("FastRTC not installed. Run: pip install fastrtc")

@dataclass
class MagentaRTParams:
    temperature: float = 1.1
    guidance_weight: float = 1.1
    topk: int = 40
    styles: str = "warmup"
    style_weights: str = "1.0"
    mean_weight: float = 0.0
    centroid_weights: str = ""
    style_ramp_seconds: float = 2.0


class MagentaRTStreamHandler(StreamHandler):
    """
    StreamHandler for continuous MagentaRT audio generation (server -> client).

    FastRTC versions differ in how they consume handlers; some require emit()
    (abstract), so we implement emit() as the canonical “produce next frame” API.

    We also keep __call__ as a generator adapter because some versions call that.
    """

    def __init__(
        self,
        get_mrt_fn: Callable,
        build_style_fn: Callable,
        asset_manager=None,
    ):
        super().__init__(
            expected_layout="stereo",
            output_sample_rate=48000,
            input_sample_rate=48000,
        )

        self.get_mrt_fn = get_mrt_fn
        self.build_style_fn = build_style_fn
        self.asset_manager = asset_manager

        self.mrt = None
        self.state = None

        self.params = MagentaRTParams()
        self.style_cur = None
        self.style_tgt = None

        self.chunk_duration = 2.0
        self.latest_args = None

        # Internal generator used by emit()
        self._gen = None

    def copy(self) -> "MagentaRTStreamHandler":
        return MagentaRTStreamHandler(
            get_mrt_fn=self.get_mrt_fn,
            build_style_fn=self.build_style_fn,
            asset_manager=self.asset_manager,
        )

    # -------------------------------------------------------------------------
    # Lifecycle
    # -------------------------------------------------------------------------

    def start_up(self) -> None:
        """Initialize MagentaRT + state."""
        self.mrt = self.get_mrt_fn()
        self.state = self.mrt.init_state()

        # Compute chunk duration from MRT config
        codec_fps = float(self.mrt.codec.frame_rate)
        self.chunk_duration = (
            self.mrt.config.chunk_length_frames * self.mrt.config.frame_length_samples
        ) / float(self.mrt.sample_rate)

        # Build silent context tokens
        from magenta_rt import audio as au

        ctx_seconds = float(self.mrt.config.context_length_frames) / codec_fps
        sr = int(self.mrt.sample_rate)
        n = int(max(1, round(ctx_seconds * sr)))

        silent = au.Waveform(np.zeros((n, 2), np.float32), sr)
        tokens = self.mrt.codec.encode(silent).astype(np.int32)
        tokens = tokens[:, :self.mrt.config.decoder_codec_rvq_depth]
        self.state.context_tokens = tokens

        # Load assets if needed
        if self.asset_manager:
            self.asset_manager.ensure_assets_loaded(self.mrt)

        # Initial style
        self._rebuild_style()
        self.style_cur = self.style_tgt.copy()

        # Create internal generator for emit()
        self._gen = self._generate_forever()

    def shutdown(self) -> None:
        self.mrt = None
        self.state = None
        self.style_cur = None
        self.style_tgt = None
        self.latest_args = None
        self._gen = None

    # -------------------------------------------------------------------------
    # FastRTC entrypoints
    # -------------------------------------------------------------------------

    def __call__(self, *args):
        """
        Some FastRTC versions call handler(*ui_args) and expect a generator.
        We provide that by yielding emit() forever.
        """
        self.latest_args = [None, *args]
        self.start_up()
        try:
            while True:
                out = self.emit()
                if out is None:
                    continue
                yield out
        finally:
            self.shutdown()

    def emit(self):
        """
        REQUIRED by some FastRTC versions (abstract method).
        Produce the next (sample_rate, audio) chunk.
        """
        if self._gen is None:
            # If FastRTC calls emit() without calling __call__ first,
            # we still need to be able to start up.
            self.latest_args = self.latest_args or [None]
            self.start_up()

        try:
            return next(self._gen)
        except StopIteration:
            return None

    def receive(self, frame: tuple[int, np.ndarray]) -> None:
        # output-only mode
        return

    # -------------------------------------------------------------------------
    # Core generation loop
    # -------------------------------------------------------------------------

    def _generate_forever(self):
        """Internal generator that yields audio chunks forever."""
        while True:
            self._apply_param_updates()
            self._ramp_style()

            wav, self.state = self.mrt.generate_chunk(state=self.state, style=self.style_cur)

            samples = np.asarray(wav.samples)
            if samples.dtype != np.float32:
                samples = samples.astype(np.float32, copy=False)

            # Ensure stereo planar float32: (2, N)
            audio_stereo = self._ensure_stereo_planar(samples)

            # Return (sr, ndarray, layout) so FastRTC sets layout properly
            yield (48000, audio_stereo, "stereo")

    # -------------------------------------------------------------------------
    # Params + style
    # -------------------------------------------------------------------------

    def _rebuild_style(self) -> None:
        text_list = [s.strip() for s in self.params.styles.split(",") if s.strip()]

        try:
            text_w = [float(x) for x in self.params.style_weights.split(",") if x.strip()]
        except ValueError:
            text_w = []

        try:
            cw = [float(x) for x in self.params.centroid_weights.split(",") if x.strip()]
        except ValueError:
            cw = []

        self.style_tgt = self.build_style_fn(
            self.mrt,
            text_styles=text_list,
            text_weights=text_w,
            loop_embed=None,
            loop_weight=None,
            mean_weight=self.params.mean_weight,
            centroid_weights=cw,
        )

    def _apply_param_updates(self) -> None:
        args = self.latest_args
        if not args or len(args) < 2:
            # no UI args yet
            return

        prev_styles = self.params.styles
        prev_style_weights = self.params.style_weights
        prev_mean = self.params.mean_weight
        prev_centroids = self.params.centroid_weights

        try:
            if len(args) > 1 and args[1] is not None:
                self.params.temperature = float(args[1])
            if len(args) > 2 and args[2] is not None:
                self.params.guidance_weight = float(args[2])
            if len(args) > 3 and args[3] is not None:
                self.params.topk = int(args[3])
            if len(args) > 4 and args[4] is not None:
                self.params.styles = str(args[4])
            if len(args) > 5 and args[5] is not None:
                self.params.style_weights = str(args[5])
            if len(args) > 6 and args[6] is not None:
                self.params.mean_weight = float(args[6])
            if len(args) > 7 and args[7] is not None:
                self.params.centroid_weights = str(args[7])
            if len(args) > 8 and args[8] is not None:
                self.params.style_ramp_seconds = float(args[8])
        except (ValueError, TypeError):
            return

        # Apply sampler params
        self.mrt.temperature = self.params.temperature
        self.mrt.guidance_weight = self.params.guidance_weight
        self.mrt.topk = self.params.topk

        style_changed = (
            self.params.styles != prev_styles or
            self.params.style_weights != prev_style_weights or
            self.params.mean_weight != prev_mean or
            self.params.centroid_weights != prev_centroids
        )
        if style_changed:
            self._rebuild_style()

    def _ramp_style(self) -> None:
        if self.style_cur is None or self.style_tgt is None:
            return

        ramp = float(self.params.style_ramp_seconds or 0.0)
        if ramp <= 0.0:
            self.style_cur = self.style_tgt.copy()
            return

        alpha = min(1.0, max(0.0, self.chunk_duration / ramp))
        self.style_cur = (1.0 - alpha) * self.style_cur + alpha * self.style_tgt

    # -------------------------------------------------------------------------
    # Audio helpers
    # -------------------------------------------------------------------------

    @staticmethod
    def _downmix_to_mono(samples: np.ndarray) -> np.ndarray:
        if samples.ndim == 1:
            return samples
        if samples.ndim == 2:
            # assume (num_samples, channels)
            if samples.shape[1] == 1:
                return samples[:, 0]
            return samples.mean(axis=1)
        return samples.reshape(-1)

    @staticmethod
    def _ensure_stereo_planar(samples: np.ndarray) -> np.ndarray:
        """
        Convert waveform samples into PyAV-friendly planar audio (C-contiguous).

        PyAV expects planar audio for format="fltp":
          - mono:   (1, N)
          - stereo: (2, N)

        We also MUST return a C-contiguous ndarray, or PyAV will raise:
          ValueError: ndarray is not C-contiguous
        """
        x = np.asarray(samples, dtype=np.float32)

        # Mono 1D -> (1, N)
        if x.ndim == 1:
            return np.ascontiguousarray(x.reshape(1, -1))

        # (N, 1) -> (1, N)
        if x.ndim == 2 and x.shape[1] == 1:
            return np.ascontiguousarray(x[:, 0].reshape(1, -1))

        # Interleaved stereo (N, 2) -> planar (2, N)
        if x.ndim == 2 and x.shape[1] == 2:
            # x.T is typically non-contiguous, so force contiguous
            return np.ascontiguousarray(x.T)

        # Already planar stereo (2, N) -> ensure contiguous anyway
        if x.ndim == 2 and x.shape[0] == 2:
            return np.ascontiguousarray(x)

        # Fallback: flatten to mono
        return np.ascontiguousarray(x.reshape(-1).reshape(1, -1))


    @staticmethod
    def _float_to_int16(x: np.ndarray) -> np.ndarray:
        x = np.asarray(x, dtype=np.float32)
        x = np.clip(x, -1.0, 1.0)
        return (x * 32767.0).astype(np.int16)


def create_magenta_stream(
    get_mrt_fn: Callable,
    build_style_fn: Callable,
    asset_manager=None,
    concurrency_limit: int = 1,
    time_limit: Optional[float] = None,
) -> "Stream":
    if not FASTRTC_AVAILABLE:
        raise ImportError("FastRTC not installed. Run: pip install fastrtc")

    # Get credentials synchronously
    hf_token = os.getenv("HF_TOKEN")
    print(f"[FastRTC] HF_TOKEN present: {bool(hf_token)}, length: {len(hf_token) if hf_token else 0}")

    rtc_creds = None
    try:
        rtc_creds = get_cloudflare_turn_credentials(hf_token=hf_token, ttl=360_000)
        print(f"[FastRTC] rtc_creds: {rtc_creds}")
    except Exception as e:
        print(f"[FastRTC] ERROR getting credentials: {e}")
        import traceback
        traceback.print_exc()
        # Fallback
        rtc_creds = {"iceServers": [{"urls": "stun:stun.l.google.com:19302"}]}

    handler = MagentaRTStreamHandler(
        get_mrt_fn=get_mrt_fn,
        build_style_fn=build_style_fn,
        asset_manager=asset_manager,
    )

    stream = Stream(
        handler=handler,
        modality="audio",
        mode="receive",
        concurrency_limit=concurrency_limit,
        time_limit=time_limit,
        rtc_configuration=rtc_creds,  # Static dict, not async callable
        server_rtc_configuration=rtc_creds,  # Same creds for both
        additional_inputs=[
            gr.Slider(0.1, 2.0, step=0.01, value=1.1, label="Temperature"),
            gr.Slider(0.0, 8.0, step=0.1, value=1.1, label="Guidance Weight"),
            gr.Slider(1, 256, step=1, value=40, label="Top-K"),
            gr.Textbox(value="warmup", label="Styles"),
            gr.Textbox(value="1.0", label="Style Weights"),
            gr.Slider(0.0, 2.0, step=0.01, value=0.0, label="Mean Weight"),
            gr.Textbox(value="", label="Centroid Weights"),
            gr.Slider(0.0, 10.0, step=0.1, value=2.0, label="Style Ramp (seconds)"),
        ],
    )

    return stream