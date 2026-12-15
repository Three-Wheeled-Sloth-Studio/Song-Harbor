import tempfile
import unittest
import wave
from pathlib import Path
import numpy as np
import cleanup_integrity as ci

def write(path, x):
    with wave.open(str(path),"wb") as w:
        w.setnchannels(2);w.setsampwidth(2);w.setframerate(8000)
        w.writeframes((x*32767).astype("<i2").tobytes())

class IntegrityTests(unittest.TestCase):
    def test_aligned_and_delayed(self):
        with tempfile.TemporaryDirectory() as tmp:
            a=Path(tmp)/"a.wav";b=Path(tmp)/"b.wav"
            x=np.random.default_rng(1).uniform(-.2,.2,(80000,2))
            write(a,x);write(b,x*.9)
            result=ci.compare(a,b)
            self.assertEqual(result["status"],"pass")
            self.assertEqual(result["timing_variation_samples"],0)
            y=np.zeros_like(x);y[24:]=x[:-24]
            write(b,y)
            result=ci.compare(a,b)
            self.assertEqual(result["status"],"review")
            self.assertTrue(any("offset" in v for v in result["warnings"]))
