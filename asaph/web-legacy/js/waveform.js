/**
 * Asaph — Waveform renderer (Canvas).
 */

class WaveformRenderer {
  /**
   * Dessine la waveform d'un AudioBuffer sur un canvas.
   * @param {HTMLCanvasElement} canvas
   * @param {AudioBuffer} buffer
   * @param {string} color
   */
  static draw(canvas, buffer, color) {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    const data = buffer.getChannelData(0);
    const step = Math.ceil(data.length / w);

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.6;

    const mid = h / 2;
    for (let i = 0; i < w; i++) {
      let min = 1.0, max = -1.0;
      const start = i * step;
      const end = Math.min(start + step, data.length);
      for (let j = start; j < end; j++) {
        if (data[j] < min) min = data[j];
        if (data[j] > max) max = data[j];
      }
      const top = (1 - max) * mid;
      const bottom = (1 - min) * mid;
      ctx.fillRect(i, top, 1, Math.max(1, bottom - top));
    }
  }

  /**
   * Dessine la waveform master combinee (superposition de tous les stems).
   * @param {HTMLCanvasElement} canvas
   * @param {AudioBuffer[]} buffers
   * @param {number} duration
   */
  static drawMaster(canvas, buffers, duration) {
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, w, h);
    if (!buffers.length) return;

    const mid = h / 2;
    const stemColors = ['#4a9eff', '#ff6b6b', '#4aff7a', '#ffa94a', '#c084fc', '#94a3b8'];

    // Draw each stem's waveform layered
    for (let b = 0; b < buffers.length; b++) {
      const buffer = buffers[b];
      const data = buffer.getChannelData(0);
      const step = Math.ceil(data.length / w);
      const color = stemColors[b % stemColors.length];

      ctx.fillStyle = color;
      ctx.globalAlpha = 0.35;

      for (let i = 0; i < w; i++) {
        let min = 1.0, max = -1.0;
        const start = i * step;
        const end = Math.min(start + step, data.length);
        for (let j = start; j < end; j++) {
          if (data[j] < min) min = data[j];
          if (data[j] > max) max = data[j];
        }
        const top = (1 - max) * mid;
        const bottom = (1 - min) * mid;
        ctx.fillRect(i, top, 1, Math.max(1, bottom - top));
      }
    }

    // Draw a combined brighter outline on top
    const mainBuffer = buffers[0];
    const mainData = mainBuffer.getChannelData(0);
    const mainStep = Math.ceil(mainData.length / w);

    ctx.strokeStyle = '#00d4aa';
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();

    for (let i = 0; i < w; i++) {
      // Sum all buffers for this pixel
      let sumMax = 0;
      for (const buffer of buffers) {
        const data = buffer.getChannelData(0);
        const step = Math.ceil(data.length / w);
        const start = i * step;
        const end = Math.min(start + step, data.length);
        let localMax = 0;
        for (let j = start; j < end; j++) {
          const abs = Math.abs(data[j]);
          if (abs > localMax) localMax = abs;
        }
        sumMax += localMax;
      }
      sumMax = Math.min(sumMax / buffers.length, 1.0);
      const y = mid - sumMax * mid;
      if (i === 0) ctx.moveTo(i, y);
      else ctx.lineTo(i, y);
    }
    ctx.stroke();

    ctx.globalAlpha = 1;
  }
}
