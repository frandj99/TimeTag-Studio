import os
import io
import base64
import subprocess
import numpy as np

try:
    import miniaudio
    from scipy.signal import spectrogram
    from matplotlib.figure import Figure
    from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas
    import matplotlib.ticker as ticker
    import mutagen
    HAS_SPEK = True
except Exception as e:
    print("Spectrogram module warning:", e)
    HAS_SPEK = False


def _get_stream_info(filepath, sample_rate, n_channels):
    """Formats stream metadata string for the Spek UI header."""
    ext = os.path.splitext(filepath)[1].lower().lstrip('.')
    fmt_name = ext.upper() if ext else 'AUDIO'
    bitrate_str = ""
    bit_depth_str = ""
    try:
        m = mutagen.File(filepath)
        if m and m.info:
            if hasattr(m.info, 'bitrate') and m.info.bitrate:
                bitrate_str = f"{int(m.info.bitrate / 1000)} kbps, "
            if hasattr(m.info, 'bits_per_sample') and m.info.bits_per_sample:
                bit_depth_str = f"{m.info.bits_per_sample}-bit, "
            if ext == 'mp3':
                fmt_name = 'MP3'
            elif ext in ('wav', 'wave'):
                fmt_name = 'WAV / PCM'
            elif ext == 'flac':
                fmt_name = 'FLAC'
            elif ext in ('m4a', 'aac', 'mp4'):
                fmt_name = 'AAC / M4A'
            elif ext == 'ogg':
                fmt_name = 'Vorbis / OGG'
    except Exception:
        pass

    return f"Stream 1 / 1: {fmt_name} ({bitrate_str}{bit_depth_str}{sample_rate} Hz, channel 1 / {n_channels}, W:2048, F:Fourier)"


def _decode_audio(filepath):
    """
    Decodes audio file into (samples_float_1d, sample_rate, n_channels).
    Uses miniaudio byte stream first (which safely handles Windows Unicode paths),
    with an FFmpeg subprocess fallback for any unsupported audio codecs/formats.
    """
    # 1. Try decoding in-memory bytes with miniaudio
    try:
        with open(filepath, 'rb') as fp:
            raw_bytes = fp.read()
        audio_data = miniaudio.decode(raw_bytes)
        sample_rate = audio_data.sample_rate
        n_channels = audio_data.nchannels
        samples = np.frombuffer(audio_data.samples, dtype=np.int16)
        if n_channels > 1:
            samples = samples[::n_channels]
        samples_float = samples.astype(np.float32) / 32768.0
        return samples_float, sample_rate, n_channels
    except Exception as err:
        print(f"miniaudio decode failed ({err}), trying FFmpeg fallback...")

    # 2. FFmpeg fallback
    try:
        sample_rate = 44100
        cmd = [
            'ffmpeg', '-v', 'error',
            '-i', filepath,
            '-f', 's16le',
            '-ac', '1',
            '-ar', str(sample_rate),
            '-'
        ]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        samples = np.frombuffer(proc.stdout, dtype=np.int16)
        if len(samples) > 0:
            samples_float = samples.astype(np.float32) / 32768.0
            return samples_float, sample_rate, 2
    except Exception as err:
        print(f"FFmpeg decode failed ({err})")

    return None, None, None


def generate_spek_spectrogram_b64(filepath, palette='inferno'):
    """Generates Spek acoustic spectrogram image as a base64 encoded PNG data URI and returns (b64_str, stream_info)."""
    if not HAS_SPEK or not os.path.exists(filepath):
        return None, None

    try:
        samples_float, sample_rate, n_channels = _decode_audio(filepath)
        if samples_float is None or len(samples_float) == 0:
            return None, None

        duration_sec = len(samples_float) / float(sample_rate)
        stream_info = _get_stream_info(filepath, sample_rate, n_channels)

        # Compute FFT Spectrogram in magnitude mode
        freqs, times, Sxx = spectrogram(
            samples_float, fs=sample_rate, nperseg=2048, noverlap=1024,
            scaling='spectrum', mode='magnitude'
        )

        # Convert magnitude to dBFS: 20 * log10(magnitude)
        Sxx_db = 20 * np.log10(np.maximum(Sxx, 1e-6))

        # Render Spek plot
        fig = Figure(figsize=(9, 4.5), facecolor='#000000')
        canvas = FigureCanvas(fig)
        ax = fig.add_subplot(111)
        ax.set_facecolor('#000000')

        nyquist_khz = (sample_rate / 2.0) / 1000.0
        extent = [0, duration_sec, 0, nyquist_khz]

        im = ax.imshow(
            Sxx_db, aspect='auto', origin='lower', extent=extent,
            cmap=palette, vmin=-120, vmax=0
        )

        # Y-axis (Frequency in kHz)
        ax.yaxis.set_major_formatter(ticker.FormatStrFormatter('%d kHz'))
        ax.set_ylim(0, nyquist_khz)
        ax.tick_params(colors='white', labelsize=9)

        # X-axis (Time in mm:ss)
        def time_fmt(x, pos):
            m, s = divmod(int(x), 60)
            return f"{m}:{s:02d}"
        ax.xaxis.set_major_formatter(ticker.FuncFormatter(time_fmt))
        ax.tick_params(colors='white', labelsize=9)

        # Spek dB Scale Bar (Right side)
        cbar = fig.colorbar(im, ax=ax, pad=0.015)
        cbar.ax.yaxis.set_major_formatter(ticker.FormatStrFormatter('%d dB'))
        cbar.ax.tick_params(colors='white', labelsize=9)

        fig.tight_layout()

        # Render to BytesIO buffer
        buffer = io.BytesIO()
        fig.savefig(buffer, format='png', dpi=130, facecolor='#000000')
        b64_str = base64.b64encode(buffer.getvalue()).decode('utf-8')
        return f"data:image/png;base64,{b64_str}", stream_info

    except Exception as e:
        print("Error generating spectrogram:", e)
        return None, None
