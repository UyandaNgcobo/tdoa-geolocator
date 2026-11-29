import correlation
import audio
import config
import locator
import visualize

if len(config.MIC_POSITIONS) < 3:
    raise ValueError("At least 3 microphones are required for 2D localization.")

signals = []
for i in range(len(config.MIC_POSITIONS)):
    filename = f"mic{i}.wav" # assigning audio signals to the mics
    sig = audio.load_audio(filename) # loading up audio data
    signals.append(sig) # adding it to signals

def get_distance_differences(signals):
    ref_signal = signals[0]
    distance_diffs = []

    for i in range(1, len(signals)):
        time_delay = correlation.get_time_delay(signals[i], ref_signal)
        distance_diff = config.SPEED_OF_SOUND * time_delay
        distance_diffs.append(distance_diff)
        print(f"Mic {i} vs Mic 0 -> Time delay: {time_delay:.6f}s, Distance diff: {distance_diff:.3f}m")

    return distance_diffs

distance_diffs = get_distance_differences(signals)
estimated_pos = locator.locate_source(config.MIC_POSITIONS, distance_diffs)
print(f"Estimated source position: ({estimated_pos[0]:.3f}, {estimated_pos[1]:.3f})")

visualize.plot_localization(config.MIC_POSITIONS, distance_diffs, estimated_pos)
