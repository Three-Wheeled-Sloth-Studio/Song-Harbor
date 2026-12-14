import json
import struct
import tempfile
import unittest
from pathlib import Path
import pcm_wav
import deshimmer_stem_jobs as worker

def fixture(path, extensible=True, guid=pcm_wav.PCM_GUID):
    fmt=struct.pack("<HHIIHH",65534 if extensible else 1,2,48000,288000,6,24)
    if extensible:
        fmt+=struct.pack("<HHI",22,24,3)+guid
    data=bytes(60)
    body=b"WAVE"+b"fmt "+struct.pack("<I",len(fmt))+fmt+b"data"+struct.pack("<I",len(data))+data
    path.write_bytes(b"RIFF"+struct.pack("<I",len(body))+body)

class PCMTests(unittest.TestCase):
    def test_classic_and_extensible(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"a.wav"
            for extended in (True,False):
                fixture(p,extended)
                self.assertEqual(pcm_wav.inspect(p),(48000,2,10,24,24))
    def test_reject_wrong_subtype_and_truncation(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"a.wav"
            fixture(p,guid=bytes(16))
            with self.assertRaises(ValueError): pcm_wav.inspect(p)
            fixture(p)
            p.write_bytes(p.read_bytes()[:-1])
            with self.assertRaises(ValueError): pcm_wav.inspect(p)
    def test_recover_legacy_validation_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); song="abcdef123456"; ident="a"*32
            source=root/"jobs"/song/"stems"/"stem.wav"
            folder=root/"jobs"/song/"cleanup_candidates"/ident
            source.parent.mkdir(parents=True);folder.mkdir(parents=True)
            fixture(source);fixture(folder/"candidate.wav",False)
            (folder/"recipe.json").write_text(json.dumps(dict(sample_rate=48000,channels=2,frames=10,peak=0.1)))
            state=dict(id=ident,filename=source.name,status="failed",message="unknown format: 65534",source_hash=worker._sha(source))
            try:
                worker.recover(root,song,state)
                self.assertEqual(worker.status(song,ident)["status"],"ready")
            finally:
                worker._jobs.pop(ident,None)
