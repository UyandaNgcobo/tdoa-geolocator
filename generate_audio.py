import math
import numpy as np
from scipy.io.wavfile import write
import config


def create_noise_burst(duration=1.0, burst_duration=0.05, burst_start=0.1, sample_rate=config.TARGET_SR, seed=42):
    total_samples = int(duration * sample_rate)
    burst_samples = int(burst_duration * sample_rate)
    start_index = int(burst_start * sample_rate)

    signal = np.zeros(total_samples, dtype=np.float64)
    rng = np.random.default_rng(seed)
    burst = rng.uniform(-1.0, 1.0, size=burst_samples)
    signal[start_index : start_index + burst_samples] = burst

    return signal


def shift_signal(signal, delay_samples):
    if delay_samples == 0:
        return signal.copy()

    silence = np.zeros(delay_samples, dtype=signal.dtype)
    return np.concatenate([silence, signal[:-delay_samples]])


def generate_mic_recordings(source_pos, mic_positions=config.MIC_POSITIONS, duration=1.0):
    base_signal = create_noise_burst(duration=duration)
    config.SAMPLE_AUDIO_FILEPATH.mkdir(parents=True, exist_ok=True)

    sx, sy = source_pos
    distances = [math.hypot(sx - mx, sy - my) for mx, my in mic_positions]

    print(f"Generating recordings for true source at {source_pos}:")
    for i, dist in enumerate(distances):
        delay_seconds = dist / config.SPEED_OF_SOUND
        delay_samples = int(round(delay_seconds * config.TARGET_SR))

        shifted = shift_signal(base_signal, delay_samples)
        audio_int16 = np.int16(shifted * 32767)

        output_path = config.SAMPLE_AUDIO_FILEPATH / f"mic{i}.wav"
        write(output_path, config.TARGET_SR, audio_int16)

        true_diff = dist - distances[0]
        print(f"  Mic {i} {mic_positions[i]} -> dist: {dist:.3f}m, true (d{i} - d0): {true_diff:.3f}m -> saved {output_path.name}")


if __name__ == "__main__":
    generate_mic_recordings(source_pos=(3, 4))
