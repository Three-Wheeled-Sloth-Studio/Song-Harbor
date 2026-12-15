"""Bounded RIFF PCM format reader compatible with Python 3.11.

Accepts classic PCM and extensible PCM only; no audio or metadata is rewritten.
"""
import struct

PCM_GUID = bytes.fromhex("0100000000001000800000aa00389b71")

def inspect(path, *, include_offset=False):
    size=path.stat().st_size
    with path.open("rb") as f:
        header=f.read(12)
        if len(header)!=12 or header[:4]!=b"RIFF" or header[8:]!=b"WAVE":
            raise ValueError("Expected RIFF WAVE")
        end=struct.unpack_from("<I",header,4)[0]+8
        if end>size or end<12:
            raise ValueError("Truncated RIFF")
        fmt=None
        data=None
        data_offset=None
        for _ in range(4096):
            if f.tell()==end:
                break
            if f.tell()+8>end:
                raise ValueError("Truncated WAV chunk header")
            tag,length=struct.unpack("<4sI",f.read(8))
            start=f.tell()
            next_pos=start+length+(length&1)
            if next_pos>end:
                raise ValueError("Truncated WAV chunk")
            if tag==b"fmt ":
                if fmt is not None or length<16:
                    raise ValueError("Invalid WAV format chunk")
                raw=f.read(min(length,40))
                code,channels,rate,byte_rate,align,bits=struct.unpack_from("<HHIIHH",raw)
                if code==65534:
                    if len(raw)<40 or struct.unpack_from("<H",raw,16)[0]<22 or raw[24:40]!=PCM_GUID:
                        raise ValueError("Unsupported extensible WAV subtype")
                    valid=struct.unpack_from("<H",raw,18)[0]
                    if not 1<=valid<=bits:
                        raise ValueError("Invalid PCM valid bits")
                elif code==1:
                    valid=bits
                else:
                    raise ValueError("Expected integer PCM WAV")
                if channels not in (1,2) or not 8000<=rate<=192000 or bits not in (8,16,24,32) or align!=channels*(bits//8) or byte_rate!=rate*align:
                    raise ValueError("Invalid PCM format")
                fmt=(rate,channels,align,bits,valid)
            elif tag==b"data":
                if data is not None:
                    raise ValueError("Multiple WAV data chunks")
                data=length
                data_offset=start
            f.seek(next_pos)
        else:
            raise ValueError("Too many WAV chunks")
        if fmt is None or data is None or data==0 or data%fmt[2]:
            raise ValueError("Invalid PCM data length")
        rate,channels,align,bits,valid=fmt
        result=(rate,channels,data//align,bits,valid)
        return (*result,data_offset) if include_offset else result
