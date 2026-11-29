import config
import soundfile
import scipy
import math
from scipy import signal

def load_audio(audio_name, target_sr=config.TARGET_SR):
    full_path = config.SAMPLE_AUDIO_FILEPATH / audio_name
    data, sr = soundfile.read(full_path, dtype="float64")

    if sr != target_sr:
        common = math.gcd(sr, target_sr) 
        up = target_sr // common
        down = sr // common
        data = scipy.signal.resample_poly(data, up, down)

    return data