import math
import os
import sys
from pathlib import Path

import numpy as np
from flask import Flask, jsonify, request, send_from_directory

UI_DIR = Path(__file__).resolve().parent
CORE_DIR = UI_DIR.parent
ENV_FILE = CORE_DIR / ".env"
PARENT_ENV_FILE = CORE_DIR.parent / ".env"

if str(CORE_DIR) not in sys.path:
    sys.path.insert(0, str(CORE_DIR))

import audio  # noqa: E402
import config  # noqa: E402
import correlation  # noqa: E402
import generate_audio  # noqa: E402
import locator  # noqa: E402

app = Flask(__name__, static_folder=str(UI_DIR))

# Pre-generate one fast base burst in memory for real-time sandbox dragging
# (0.6s at 44.1 kHz handles >180m of acoustic travel while running FFT correlation in a few ms)
_FAST_BASE_SIGNAL = generate_audio.create_noise_burst(
    duration=0.6,
    burst_duration=0.04,
    burst_start=0.04,
    sample_rate=config.TARGET_SR,
    seed=42,
)


def _read_maps_api_key():
    env_val = os.environ.get("GOOGLE_MAPS_API_KEY", "").strip()
    if env_val:
        return env_val
    for candidate in (ENV_FILE, PARENT_ENV_FILE):
        if candidate.exists():
            for line in candidate.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if line.startswith("GOOGLE_MAPS_API_KEY="):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    return ""


def _save_maps_api_key(api_key):
    lines = []
    found = False
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").splitlines():
            if line.strip().startswith("GOOGLE_MAPS_API_KEY="):
                lines.append(f"GOOGLE_MAPS_API_KEY={api_key}")
                found = True
            else:
                lines.append(line)
    if not found:
        lines.append(f"GOOGLE_MAPS_API_KEY={api_key}")
    ENV_FILE.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _list_wav_files():
    if not config.SAMPLE_AUDIO_FILEPATH.exists():
        return []
    return sorted(p.name for p in config.SAMPLE_AUDIO_FILEPATH.glob("*.wav"))


@app.route("/")
def serve_index():
    return send_from_directory(UI_DIR, "index.html")


@app.route("/<path:filename>")
def serve_static(filename):
    return send_from_directory(UI_DIR, filename)


@app.route("/api/config", methods=["GET"])
def get_config():
    return jsonify({
        "mic_positions": [list(p) for p in config.MIC_POSITIONS],
        "target_sr": config.TARGET_SR,
        "speed_of_sound": config.SPEED_OF_SOUND,
        "wav_files": _list_wav_files(),
        "google_maps_api_key": _read_maps_api_key(),
    })


@app.route("/api/set-maps-key", methods=["POST"])
def set_maps_key():
    payload = request.get_json(force=True)
    api_key = str(payload.get("api_key", "")).strip()
    if not api_key:
        return jsonify({"error": "API key cannot be empty."}), 400
    _save_maps_api_key(api_key)
    return jsonify({"status": "saved"})


@app.route("/api/simulate", methods=["POST"])
def simulate():
    payload = request.get_json(force=True)
    mic_positions = payload.get("mic_positions", config.MIC_POSITIONS)
    source_pos = payload.get("source_pos", [3.0, 4.0])

    if len(mic_positions) < 3:
        return jsonify({"error": "At least 3 microphones are required for 2D localization."}), 400

    sx, sy = float(source_pos[0]), float(source_pos[1])
    distances = [math.hypot(sx - float(mx), sy - float(my)) for mx, my in mic_positions]

    # Shift relative to the closest mic so distant sources fit cleanly inside the buffer
    min_dist = min(distances)
    signals = []
    for dist in distances:
        rel_delay_s = (dist - min_dist) / config.SPEED_OF_SOUND
        delay_samples = int(round(rel_delay_s * config.TARGET_SR))
        if delay_samples >= len(_FAST_BASE_SIGNAL) - 100:
            return jsonify({"error": "Source is too far (>180m diff) for the sandbox buffer."}), 400
        shifted = generate_audio.shift_signal(_FAST_BASE_SIGNAL, delay_samples)
        quantized = np.int16(shifted * 32767).astype(np.float64) / 32767.0
        signals.append(quantized)

    ref_signal = signals[0]
    distance_diffs = []
    pairs = []

    for i in range(1, len(signals)):
        time_delay = float(correlation.get_time_delay(signals[i], ref_signal))
        dist_diff = float(config.SPEED_OF_SOUND * time_delay)
        lag_samples = int(round(time_delay * config.TARGET_SR))
        true_diff = float(distances[i] - distances[0])

        distance_diffs.append(dist_diff)
        pairs.append({
            "mic_index": i,
            "time_delay_s": time_delay,
            "time_delay_ms": time_delay * 1000.0,
            "distance_diff_m": dist_diff,
            "true_diff_m": true_diff,
            "lag_samples": lag_samples,
        })

    est_x, est_y = locator.locate_source(mic_positions, distance_diffs)
    est_x, est_y = float(est_x), float(est_y)
    error_m = math.hypot(est_x - sx, est_y - sy)

    return jsonify({
        "source_pos": [sx, sy],
        "estimated_pos": [est_x, est_y],
        "error_m": error_m,
        "error_mm": error_m * 1000.0,
        "distances": distances,
        "distance_diffs": distance_diffs,
        "pairs": pairs,
    })


@app.route("/api/save-wavs", methods=["POST"])
def save_wavs():
    payload = request.get_json(force=True)
    mic_positions = [tuple(p) for p in payload.get("mic_positions", config.MIC_POSITIONS)]
    source_pos = tuple(payload.get("source_pos", [3.0, 4.0]))

    if len(mic_positions) < 3:
        return jsonify({"error": "At least 3 microphones are required."}), 400

    generate_audio.generate_mic_recordings(source_pos=source_pos, mic_positions=mic_positions)
    return jsonify({
        "status": "saved",
        "count": len(mic_positions),
        "wav_files": _list_wav_files(),
    })


@app.route("/api/run-saved", methods=["POST"])
def run_saved():
    payload = request.get_json(silent=True) or {}
    mic_positions = [tuple(p) for p in payload.get("mic_positions", config.MIC_POSITIONS)]

    if len(mic_positions) < 3:
        return jsonify({"error": "At least 3 microphones are required."}), 400

    signals = []
    for i in range(len(mic_positions)):
        filename = f"mic{i}.wav"
        try:
            signals.append(audio.load_audio(filename))
        except Exception as exc:
            return jsonify({"error": f"Could not load {filename}: {exc}"}), 400

    ref_signal = signals[0]
    distance_diffs = []
    pairs = []

    for i in range(1, len(signals)):
        time_delay = float(correlation.get_time_delay(signals[i], ref_signal))
        dist_diff = float(config.SPEED_OF_SOUND * time_delay)
        lag_samples = int(round(time_delay * config.TARGET_SR))

        distance_diffs.append(dist_diff)
        pairs.append({
            "mic_index": i,
            "time_delay_s": time_delay,
            "time_delay_ms": time_delay * 1000.0,
            "distance_diff_m": dist_diff,
            "lag_samples": lag_samples,
        })

    est_x, est_y = locator.locate_source(mic_positions, distance_diffs)

    return jsonify({
        "estimated_pos": [float(est_x), float(est_y)],
        "distance_diffs": distance_diffs,
        "pairs": pairs,
        "wav_files": _list_wav_files(),
    })


if __name__ == "__main__":
    print("TDOA Acoustic Localization Workbench running at http://127.0.0.1:5050")
    app.run(host="127.0.0.1", port=5050, debug=False)
