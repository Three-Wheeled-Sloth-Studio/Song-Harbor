"""Read-only comparison of accepted cleanup versions, with bounded PCM windows."""
import math
from pathlib import Path
import numpy as np
import pcm_wav
from deshimmer_versions import digest

def samples(handle, offset, first, count, channels, bits):
    width=bits//8
    handle.seek(offset+first*channels*width)
    raw=handle.read(count*channels*width)
    if len(raw)!=count*channels*width:
        raise ValueError("PCM samples truncated")
    if bits==24:
        b=np.frombuffer(raw,dtype=np.uint8).reshape(-1,3).astype(np.int32)
        v=b[:,0]|(b[:,1]<<8)|(b[:,2]<<16)
        v=(v^0x800000)-0x800000
    elif bits==8:
        v=np.frombuffer(raw,dtype=np.uint8).astype(np.int16)-128
    else:
        v=np.frombuffer(raw,dtype="<i2" if bits==16 else "<i4")
    return v.reshape(-1,channels).astype(np.float64)/(2**(bits-1))

def correlation(a,b):
    a=a-a.mean();b=b-b.mean()
    denom=np.linalg.norm(a)*np.linalg.norm(b)
    return float(np.dot(a,b)/denom) if denom>1e-12 else None

def alignment(a,b,rate):
    # FFT cross correlation, limited to +/- 50 ms; independent channels
    # avoid cancellation on anti-phase stereo sources.
    length=len(a); n=1<<(2*length-1).bit_length()
    limit=min(int(rate*.05),length//4)
    if limit<1:return None
    x=a-a.mean(axis=0); y=b-b.mean(axis=0)
    if min(np.linalg.norm(x),np.linalg.norm(y))<1e-5:return None
    corr=np.fft.irfft(np.sum(np.conj(np.fft.rfft(x,n=n,axis=0))*np.fft.rfft(y,n=n,axis=0),axis=1),n=n)
    vals=np.concatenate((corr[-limit:],corr[:limit+1]))
    index=int(np.argmax(vals));lag=index-limit
    aa=x[max(0,-lag):min(length,length-lag)]
    bb=y[max(0,lag):min(length,length+lag)]
    score=correlation(aa.ravel(),bb.ravel())
    if score is None or score<.65 or abs(lag)==limit:return None
    return {"offset_samples":lag,"correlation":round(score,4)}

def compare(before,after):
    a=pcm_wav.inspect(before,include_offset=True);b=pcm_wav.inspect(after,include_offset=True)
    if a[:3]!=b[:3]:raise ValueError("Sample rate, channel count or frame count changed")
    rate,channels,frames,_,_,_=a
    power=[0.,0.];peaks=[0.,0.];cross=[0.,0.];left=[0.,0.];right=[0.,0.]
    windows=[]
    with before.open("rb") as f,after.open("rb") as g:
        for first in range(0,frames,65536):
            count=min(65536,frames-first)
            for i,(h,meta) in enumerate(((f,a),(g,b))):
                x=samples(h,meta[5],first,count,channels,meta[3])
                power[i]+=float(np.sum(x*x));peaks[i]=max(peaks[i],float(np.max(np.abs(x))))
                if channels==2:
                    cross[i]+=float(np.dot(x[:,0],x[:,1]));left[i]+=float(np.dot(x[:,0],x[:,0]));right[i]+=float(np.dot(x[:,1],x[:,1]))
        count=min(rate*2,frames)
        for fraction in (0,.125,.25,.375,.5,.625,.75,.875,1):
            first=round((frames-count)*fraction)
            x=samples(f,a[5],first,count,channels,a[3]);y=samples(g,b[5],first,count,channels,b[3])
            result=alignment(x,y,rate)
            if result is not None:windows.append({"time_s":round((first+count/2)/rate,3),**result})
    def db(v):return round(20*math.log10(v),3) if v>0 else None
    rms=[db(math.sqrt(p/(frames*channels))) for p in power]
    peak=[db(p) for p in peaks]
    stereo=[round(c/math.sqrt(l*r),4) if l*r>0 else None for c,l,r in zip(cross,left,right)]
    delta=round(rms[1]-rms[0],3) if None not in rms else None
    lag=[w["offset_samples"] for w in windows]
    drift=max(lag)-min(lag) if len(lag)>=2 else None
    warnings=[]
    if len(windows)<3:warnings.append("Insufficient reliable timing windows")
    if lag and max(abs(v) for v in lag)>round(rate*.001):warnings.append("Timing offset exceeds 1 ms")
    if drift is not None and drift>round(rate*.001):warnings.append("Timing variation exceeds 1 ms")
    if delta is None or abs(delta)>3:warnings.append("RMS level change exceeds 3 dB or is undefined")
    if None not in stereo and abs(stereo[1]-stereo[0])>.2:warnings.append("Stereo correlation changed by more than 0.2")
    if peaks[1]>=1-2**-23:warnings.append("Candidate reaches full scale")
    return {"sample_rate":rate,"frames":frames,"channels":channels,"rms_dbfs":rms,"peak_dbfs":peak,"rms_delta_db":delta,"stereo_correlation":stereo,"timing_windows":windows,"timing_variation_samples":drift,"warnings":warnings,"status":"review" if warnings else "pass"}

def scan(root,project):
    folder=root/"jobs"/project["id"]
    records={r["filename"]:r for r in project.get("stem_cleanup_versions",[])}
    rows=[]
    for name in project.get("files",[]):
        record=records.get(name)
        if not record:
            rows.append({"filename":name,"status":"unavailable","warnings":["No accepted cleanup version"]});continue
        try:
            before=(folder/record["backup"]).resolve();after=(folder/"stems"/name).resolve()
            if not before.is_relative_to(folder.resolve()) or not after.is_relative_to((folder/"stems").resolve()):
                raise ValueError("Invalid version path")
            if digest(before)!=record["source_hash"] or digest(after)!=record["candidate_hash"]:
                raise ValueError("Stored version hash mismatch")
            result=compare(before,after)
            if digest(before)!=record["source_hash"] or digest(after)!=record["candidate_hash"]:
                raise ValueError("Audio changed during comparison")
            rows.append({"filename":name,**result})
        except (ValueError,OSError,KeyError) as exc:
            rows.append({"filename":name,"status":"failed","warnings":[str(exc)]})
    return rows
