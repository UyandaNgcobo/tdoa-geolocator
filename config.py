from pathlib import Path

TARGET_SR = 44100
SPEED_OF_SOUND = 343

BASE_DIR = Path(__file__).resolve().parent.parent
SAMPLE_AUDIO_FILEPATH = BASE_DIR / "sample audio"

MIC_POSITIONS = [ (0, 0), (10, 0), (0, 10), (10, 10) ]