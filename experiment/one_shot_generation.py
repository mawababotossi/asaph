"""
One-shot music generation functions for MagentaRT.

This module contains the core generation functions extracted from the main app
that can be used independently for single-shot music generation tasks.

IMPORTANT: MagentaRT's system.py handles crossfades internally. Each chunk returned
by generate_chunk() is already crossfaded with the previous chunk. We should NOT
do any additional stitching/crossfading ourselves - just concatenate the chunks.
"""
import math
import numpy as np
from magenta_rt import audio as au
from utils import (
    match_loudness_to_reference, 
    hard_trim_seconds,
    apply_micro_fades, 
    make_bar_aligned_context, 
    take_bar_aligned_tail
)


def _extract_crossfade_from_loop(mrt, loop: au.Waveform) -> au.Waveform:
    """
    Extract crossfade samples from the loop tail for initializing state.
    This enables seamless handoff behavior (like jam_worker).
    
    When state.crossfade_samples is set from loop tail:
    - First generated chunk crossfades FROM the loop
    - Creates seamless transition
    - May cause ~40ms overlap/delay
    """
    n = int(mrt.config.crossfade_length_samples)  # ~1920 samples (40ms at 48kHz)
    sr = int(mrt.sample_rate)
    
    wav = loop.as_stereo().resample(sr)
    tail = wav.samples.astype(np.float32, copy=False)
    
    if tail.ndim == 1:
        tail = tail[:, None]
    if tail.shape[1] == 1:
        tail = np.repeat(tail, 2, axis=1)
    elif tail.shape[1] > 2:
        tail = tail[:, :2]
    
    # If loop is too short for crossfade, TILE it
    if tail.shape[0] < n and tail.shape[0] > 0:
        reps = int(math.ceil(n / tail.shape[0])) + 1
        tail = np.tile(tail, (reps, 1))
    
    xfade = tail[-n:, :]
    return au.Waveform(xfade, sr)


def _prepare_bar_aligned_context(
    mrt,
    loop: au.Waveform,
    bpm: float,
    beats_per_bar: int,
) -> tuple[au.Waveform, np.ndarray]:
    """
    Prepare a bar-aligned context from the input loop.
    
    Strategy:
    1. If loop is shorter than context length (10s), TILE it to fill
    2. Ensure context ENDS on a bar boundary so generation starts on downbeat
    3. No silence padding - always real audio
    
    Since BPM comes from DAW and recording starts on a downbeat,
    the input is inherently bar-aligned at the START. We just need to
    ensure the END also lands on a bar boundary.
    
    Returns:
        (context_waveform, context_tokens)
    """
    codec_fps = float(mrt.codec.frame_rate)
    ctx_seconds = float(mrt.config.context_length_frames) / codec_fps  # 10 seconds
    ctx_frames = int(mrt.config.context_length_frames)  # 250 frames
    sr = int(mrt.sample_rate)
    
    # Resample to model SR
    wav = loop.as_stereo().resample(sr)
    samples = wav.samples.astype(np.float32, copy=True)
    
    if samples.ndim == 1:
        samples = samples[:, None]
    if samples.shape[1] == 1:
        samples = np.repeat(samples, 2, axis=1)
    
    # Calculate bar length in samples
    seconds_per_bar = beats_per_bar * (60.0 / bpm)
    samples_per_bar = int(round(seconds_per_bar * sr))
    
    input_samples = samples.shape[0]
    ctx_samples_needed = int(round(ctx_seconds * sr))
    
    # ================================================================
    # TILING STRATEGY:
    # The input starts on a downbeat (DAW recording).
    # We tile it to fill the context, ensuring the END lands on a bar.
    # ================================================================
    
    if input_samples < ctx_samples_needed:
        # Input is shorter than 10 seconds - TILE it
        # First, figure out how many whole bars the input represents
        input_bars = input_samples / samples_per_bar
        whole_bars_in_input = max(1, int(input_bars))  # At least 1 bar
        
        # Snap input to whole bars (trim any partial bar at end)
        snapped_len = whole_bars_in_input * samples_per_bar
        if snapped_len > input_samples:
            # Input is less than 1 bar - use what we have
            snapped_len = input_samples
        
        snapped_samples = samples[:snapped_len]
        
        # Now tile to fill context
        reps = int(math.ceil(ctx_samples_needed / snapped_len)) + 1
        tiled = np.tile(snapped_samples, (reps, 1))
        
        # Take the LAST ctx_samples_needed samples
        # This ensures we end on a bar boundary (since snapped_samples is whole bars)
        samples = tiled[-ctx_samples_needed:]
    else:
        # Input is >= 10 seconds
        # Use take_bar_aligned_tail which ensures END lands on bar boundary
        wav_temp = au.Waveform(samples, sr)
        ctx_tail = take_bar_aligned_tail(
            wav_temp,
            bpm=bpm,
            beats_per_bar=beats_per_bar,
            ctx_seconds=ctx_seconds,
        )
        samples = ctx_tail.samples.astype(np.float32, copy=True)
    
    # Create waveform for context
    ctx_wav = au.Waveform(samples, sr)
    
    # Encode to tokens
    tokens_full = mrt.codec.encode(ctx_wav).astype(np.int32, copy=True)
    tokens = tokens_full[:, :mrt.config.decoder_codec_rvq_depth]
    
    # Ensure tokens are bar-aligned in frame space
    context_tokens = make_bar_aligned_context(
        tokens,
        bpm=bpm,
        fps=codec_fps,
        ctx_frames=ctx_frames,
        beats_per_bar=beats_per_bar,
    )
    
    # Force contiguous memory layout
    context_tokens = np.ascontiguousarray(context_tokens, dtype=np.int32)
    
    return ctx_wav, context_tokens


def generate_loop_continuation_with_mrt(
    mrt,
    input_wav_path: str,
    bpm: float,
    extra_styles=None,
    style_weights=None,
    bars: int = 8,
    beats_per_bar: int = 4,
    loop_weight: float = 1.0,
    loudness_mode: str = "auto",
    loudness_headroom_db: float = 1.0,
    intro_bars_to_drop: int = 0,
    progress_cb=None,
    # ============================================================
    # NEW: Tunable parameters for grid alignment experiments
    # ============================================================
    use_crossfade_from_loop: bool = False,  # True = seamless handoff, False = natural fill/pickup
    base_offset_samples: int = 0,           # Trim this many samples from start for grid alignment
):
    """
    Generate a continuation of an input loop using MagentaRT.
    
    IMPORTANT: MagentaRT's system.py handles crossfades internally.
    Each chunk is already crossfaded - we just concatenate them.
    
    Args:
        mrt: MagentaRT instance
        input_wav_path: Path to input audio file
        bpm: Beats per minute (from DAW - input is bar-aligned at start)
        extra_styles: Optional list of style prompts
        style_weights: Optional weights for style prompts
        bars: Number of bars to generate
        beats_per_bar: Time signature numerator (default 4)
        loop_weight: Weight for loop embedding in style mix
        loudness_mode: "auto", "lufs", "rms", or "none"
        loudness_headroom_db: Headroom for loudness matching
        intro_bars_to_drop: Number of intro bars to discard
        progress_cb: Optional progress callback(current, total)
        use_crossfade_from_loop: If True, set crossfade_samples from loop tail
                                 for seamless handoff (like jam_worker).
                                 If False, leave as zeros for natural fill/pickup.
        base_offset_samples: Trim this many samples from the START of output
                            for grid alignment. Try ~500-2000 to tune.
    
    Returns:
        (au.Waveform output, dict loudness_stats)
    """
    
    # ===== State isolation for fresh generation =====
    codec_attrs_to_clear = [
        '_encode_state', '_decode_state', 
        '_last_encoded', '_last_decoded',
        '_encoder_cache', '_decoder_cache',
        '_buffer', '_frame_buffer'
    ]
    
    for attr in codec_attrs_to_clear:
        if hasattr(mrt.codec, attr):
            setattr(mrt.codec, attr, None)
    
    mrt_attrs_to_clear = ['_last_state', '_generation_cache']
    for attr in mrt_attrs_to_clear:
        if hasattr(mrt, attr):
            setattr(mrt, attr, None)
    
    try:
        # ============================================================
        # Load input audio
        # ============================================================
        loop = au.Waveform.from_file(input_wav_path).resample(mrt.sample_rate).as_stereo()
        
        # Force detached copy
        loop = au.Waveform(loop.samples.copy(), loop.sample_rate)

        # ============================================================
        # Prepare bar-aligned context (with tiling for short loops)
        # Since BPM comes from DAW, input starts on a downbeat.
        # We ensure context ENDS on a bar boundary so generation
        # starts cleanly on the next downbeat.
        # ============================================================
        loop_for_context, context_tokens = _prepare_bar_aligned_context(
            mrt, loop, bpm, beats_per_bar
        )
        
        # ============================================================
        # Initialize state with context tokens
        # ============================================================
        state = mrt.init_state()
        state.context_tokens = context_tokens
        
        # ============================================================
        # OPTIONAL: Set crossfade_samples from loop tail
        # 
        # use_crossfade_from_loop=True:
        #   - Seamless handoff behavior (like jam_worker)
        #   - First chunk crossfades FROM the loop tail
        #   - May cause ~40ms overlap/delay
        #
        # use_crossfade_from_loop=False (default):
        #   - Natural fill/pickup behavior  
        #   - First chunk fades in from silence
        #   - Gives musical ramp-up before downbeat
        # ============================================================
        if use_crossfade_from_loop:
            crossfade_wav = _extract_crossfade_from_loop(mrt, loop)
            state.crossfade_samples = crossfade_wav
        # else: state.crossfade_samples stays as default zeros
        
        # ============================================================
        # Build style vector
        # ============================================================
        loop_embed = mrt.embed_style(loop_for_context)
        embeds = [np.array(loop_embed, copy=True)]
        weights = [float(loop_weight)]
        
        if extra_styles:
            for i, s in enumerate(extra_styles):
                if s.strip():
                    e = mrt.embed_style(s.strip())
                    embeds.append(np.array(e, copy=True))
                    w = style_weights[i] if (style_weights and i < len(style_weights)) else 1.0
                    weights.append(float(w))
        
        wsum = float(sum(weights)) or 1.0
        weights = [w / wsum for w in weights]
        combined_style = np.sum([w * e for w, e in zip(weights, embeds)], axis=0)
        combined_style = np.ascontiguousarray(combined_style, dtype=np.float32)

        # ============================================================
        # Calculate generation length
        # Account for base_offset_samples - we need to generate a bit extra
        # so we still have full requested bars after trimming
        # ============================================================
        seconds_per_bar = beats_per_bar * (60.0 / bpm)
        total_secs = bars * seconds_per_bar
        drop_bars = max(0, int(intro_bars_to_drop))
        drop_secs = min(drop_bars, bars) * seconds_per_bar
        
        # Add offset to generation to compensate for trim
        offset_secs = base_offset_samples / float(mrt.sample_rate)
        gen_total_secs = total_secs + drop_secs + offset_secs

        # Each chunk is exactly chunk_length_samples after internal crossfade
        chunk_samples = int(mrt.config.chunk_length_samples)
        chunk_secs = chunk_samples / float(mrt.sample_rate)
        steps = int(math.ceil(gen_total_secs / chunk_secs))

        if progress_cb:
            progress_cb(0, steps)

        # ============================================================
        # Generate chunks
        # IMPORTANT: system.py handles crossfades internally!
        # Each chunk is already crossfaded - just concatenate them.
        # ============================================================
        output_samples = []
        
        for i in range(steps):
            wav, state = mrt.generate_chunk(state=state, style=combined_style)
            
            # Each chunk is exactly chunk_length_samples (no overlap to handle)
            chunk_audio = wav.samples.copy()
            output_samples.append(chunk_audio)
            
            if progress_cb:
                progress_cb(i + 1, steps)

        # ============================================================
        # Simple concatenation - NO stitching/crossfading needed!
        # ============================================================
        all_samples = np.concatenate(output_samples, axis=0)
        
        # ============================================================
        # Apply base_offset_samples trim for grid alignment
        # ============================================================
        if base_offset_samples > 0 and all_samples.shape[0] > base_offset_samples:
            all_samples = all_samples[base_offset_samples:]
        
        stitched = au.Waveform(all_samples, mrt.sample_rate).as_stereo()
        
        # Trim to exact requested length (after offset trim)
        gen_samples = int(round((total_secs + drop_secs) * mrt.sample_rate))
        if stitched.samples.shape[0] > gen_samples:
            stitched = au.Waveform(stitched.samples[:gen_samples], mrt.sample_rate)

        # Drop intro bars if requested
        if drop_secs > 0:
            n_drop = int(round(drop_secs * stitched.sample_rate))
            stitched = au.Waveform(stitched.samples[n_drop:], stitched.sample_rate)

        # Final trim to exact output length
        out = hard_trim_seconds(stitched, total_secs)

        # ============================================================
        # Loudness matching
        # ============================================================
        out, loud_stats = apply_barwise_loudness_match(
            out=out,
            ref_loop=loop,
            bpm=bpm,
            beats_per_bar=beats_per_bar,
            method=loudness_mode,
            headroom_db=loudness_headroom_db,
            smooth_ms=50,
        )

        apply_micro_fades(out, 5)

        return out, loud_stats
        
    finally:
        # Cleanup state after generation
        for attr in codec_attrs_to_clear:
            if hasattr(mrt.codec, attr):
                setattr(mrt.codec, attr, None)
        
        for attr in mrt_attrs_to_clear:
            if hasattr(mrt, attr):
                setattr(mrt, attr, None)


def generate_style_only_with_mrt(
    mrt,
    bpm: float,
    bars: int = 8,
    beats_per_bar: int = 4,
    styles: str = "warmup",
    style_weights: str = "",
    intro_bars_to_drop: int = 0,
):
    """
    Style-only, bar-aligned generation using a PINK NOISE context (not silence).
    This avoids issues with silence tainting the generation.
    
    NOTE: We do NOT set crossfade_samples - let the first chunk fade in
    from silence naturally for a clean downbeat start.
    
    Returns: (au.Waveform out, dict loud_stats_or_None)
    """
    # ============================================================
    # Build a pink noise context instead of silence
    # ============================================================
    codec_fps = float(mrt.codec.frame_rate)
    ctx_seconds = float(mrt.config.context_length_frames) / codec_fps
    sr = int(mrt.sample_rate)
    samples = int(round(ctx_seconds * sr))
    
    # Generate pink noise (same as warmup)
    def generate_pink_noise(n_samples, channels=2):
        white = np.random.randn(n_samples, channels).astype(np.float32)
        pink = np.cumsum(white, axis=0)
        pink = pink - np.mean(pink, axis=0, keepdims=True)
        peak = np.max(np.abs(pink))
        if peak > 0:
            pink = pink * (0.1 / peak)
        return pink.astype(np.float32)
    
    noise_samples = generate_pink_noise(samples, channels=2)
    noise_wav = au.Waveform(noise_samples, sr)
    
    # Encode noise to tokens
    tokens_full = mrt.codec.encode(noise_wav).astype(np.int32)
    tokens = tokens_full[:, :mrt.config.decoder_codec_rvq_depth]

    # Initialize state - do NOT set crossfade_samples for clean downbeat start
    state = mrt.init_state()
    state.context_tokens = tokens
    # NOTE: state.crossfade_samples stays as default zeros - intentional!

    # ============================================================
    # Style vector (text prompts only)
    # ============================================================
    prompts = [s.strip() for s in (styles.split(",") if styles else []) if s.strip()]
    if not prompts:
        prompts = ["warmup"]
    sw = [float(x) for x in style_weights.split(",")] if style_weights else []
    embeds, weights = [], []
    for i, p in enumerate(prompts):
        embeds.append(mrt.embed_style(p))
        weights.append(sw[i] if i < len(sw) else 1.0)
    wsum = float(sum(weights)) or 1.0
    weights = [w / wsum for w in weights]
    style_vec = np.sum([w * e for w, e in zip(weights, embeds)], axis=0).astype(np.float32)

    # ============================================================
    # Calculate generation length
    # ============================================================
    seconds_per_bar = beats_per_bar * (60.0 / bpm)
    total_secs = bars * seconds_per_bar
    drop_bars = max(0, int(intro_bars_to_drop))
    drop_secs = min(drop_bars, bars) * seconds_per_bar
    gen_total_secs = total_secs + drop_secs

    chunk_samples = int(mrt.config.chunk_length_samples)
    chunk_secs = chunk_samples / float(mrt.sample_rate)
    steps = int(math.ceil(gen_total_secs / chunk_secs))

    # ============================================================
    # Generate - simple concatenation (no stitching needed)
    # ============================================================
    output_samples = []
    for _ in range(steps):
        wav, state = mrt.generate_chunk(state=state, style=style_vec)
        output_samples.append(wav.samples.copy())

    all_samples = np.concatenate(output_samples, axis=0)
    stitched = au.Waveform(all_samples, mrt.sample_rate).as_stereo()
    
    # Trim to exact length
    gen_samples = int(round(gen_total_secs * mrt.sample_rate))
    if stitched.samples.shape[0] > gen_samples:
        stitched = au.Waveform(stitched.samples[:gen_samples], mrt.sample_rate)

    if drop_secs > 0:
        n_drop = int(round(drop_secs * stitched.sample_rate))
        stitched = au.Waveform(stitched.samples[n_drop:], stitched.sample_rate)

    out = hard_trim_seconds(stitched, total_secs)
    out = out.peak_normalize(0.95)
    apply_micro_fades(out, 5)

    return out, None


def apply_barwise_loudness_match(
    out: au.Waveform,
    ref_loop: au.Waveform,
    *,
    bpm: float,
    beats_per_bar: int,
    method: str = "auto",
    headroom_db: float = 1.0,
    smooth_ms: int = 50,
) -> tuple[au.Waveform, dict]:
    """
    Bar-locked loudness matching that establishes the correct starting level
    then maintains consistency. Only the first bar is matched to the reference;
    subsequent bars use the same gain to maintain relative dynamics.
    """
    sr = int(out.sample_rate)
    spb = (60.0 / float(bpm)) * int(beats_per_bar)
    bar_len = int(round(spb * sr))

    y = out.samples.astype(np.float32, copy=False)
    if y.ndim == 1:
        y = y[:, None]
    
    if ref_loop.sample_rate != sr:
        ref = ref_loop.resample(sr).as_stereo().samples.astype(np.float32, copy=False)
    else:
        ref = ref_loop.as_stereo().samples.astype(np.float32, copy=False)

    if ref.ndim == 1:
        ref = ref[:, None]
    if ref.shape[1] == 1:
        ref = np.repeat(ref, 2, axis=1)

    # Measure reference loudness once
    ref_bar_len = min(ref.shape[0], bar_len)
    ref_bar = au.Waveform(ref[:ref_bar_len], sr)
    
    gains_db = []
    out_adj = y.copy()
    need = y.shape[0]
    n_bars = max(1, int(np.ceil(need / float(bar_len))))
    ramp = int(max(0, round(smooth_ms * sr / 1000.0)))
    min_lufs_samples = int(0.4 * sr)
    
    # Calculate gain from bar 0 matching
    first_bar_gain_linear = 1.0
    
    for i in range(n_bars):
        s = i * bar_len
        e = min(need, s + bar_len)
        if e <= s:
            break
        
        bar_samples = e - s
        tgt_bar = au.Waveform(y[s:e], sr)  # Always read from ORIGINAL

        # First bar: match to reference to establish gain
        if i == 0:
            effective_method = "rms" if bar_samples < min_lufs_samples else method
            matched_bar, stats = match_loudness_to_reference(
                ref_bar, tgt_bar, method=effective_method, headroom_db=headroom_db
            )
            
            # Calculate the linear gain that was applied
            eps = 1e-12
            first_bar_gain_linear = float(np.sqrt(
                (np.mean(matched_bar.samples**2) + eps) / 
                (np.mean(tgt_bar.samples**2) + eps)
            ))
            g = matched_bar.samples.astype(np.float32, copy=False)
        else:
            # Subsequent bars: apply the same gain from bar 0
            g = (tgt_bar.samples * first_bar_gain_linear).astype(np.float32, copy=False)

        # Calculate gain in dB for stats
        if tgt_bar.samples.size > 0:
            eps = 1e-12
            g_lin = float(np.sqrt((np.mean(g**2) + eps) / (np.mean(tgt_bar.samples**2) + eps)))
        else:
            g_lin = 1.0
        gains_db.append(20.0 * np.log10(max(g_lin, 1e-6)))

        # Apply with ramp for smoothness
        if i > 0 and ramp > 0:
            ramp_len = min(ramp, e - s)
            t = np.linspace(0.0, 1.0, ramp_len, dtype=np.float32)[:, None]
            out_adj[s:s+ramp_len] = (1.0 - t) * out_adj[s:s+ramp_len] + t * g[:ramp_len]
            out_adj[s+ramp_len:e] = g[ramp_len:e-s]
        else:
            out_adj[s:e] = g

    out.samples = out_adj.astype(np.float32, copy=False)
    return out, {"per_bar_gain_db": gains_db}