import audio
import numpy as np
from scipy.signal import correlate, correlation_lags
import config

def get_time_delay(sig1, sig2):
    correlation = correlate(sig1, sig2, mode="full")
    lags = correlation_lags(len(sig1), len(sig2), mode="full") 

    sample_rate = config.TARGET_SR
    peak_index = np.argmax(correlation)
    lag_samples = lags[peak_index]
    time_delay = lag_samples / sample_rate

    return time_delay