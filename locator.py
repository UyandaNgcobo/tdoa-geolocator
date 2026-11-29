import numpy as np
from scipy.optimize import least_squares


def locate_source(mic_positions, distance_diffs):
    mics = np.array(mic_positions, dtype=np.float64)
    measured_diffs = np.array(distance_diffs, dtype=np.float64)
    ref_mic = mics[0]

    def residuals(guess):
        d0 = np.linalg.norm(guess - ref_mic)
        errors = []

        for i in range(1, len(mics)):
            di = np.linalg.norm(guess - mics[i])
            predicted_diff = di - d0
            errors.append(predicted_diff - measured_diffs[i - 1])

        return errors

    initial_guess = np.mean(mics, axis=0)
    result = least_squares(residuals, initial_guess)

    return tuple(result.x)