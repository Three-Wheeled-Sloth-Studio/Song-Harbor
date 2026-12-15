import {useState,useEffect} from "react";
import {Button} from "@tws-ui/core/react";
import type {SectionInsight} from "./SectionInsights";

type Section={id:string;kind:string;number:number|null};
type Stem={sectionId:string;filename:string;rmsDbfs:number;coverage:number};
type Split={sectionId:string;filename:string;leftRmsDbfs:number;rightRmsDbfs:number;coverage:number};
type Evidence={lyrics:Record<string,string>;context:Record<string,{tone:string;note:string;origin:string}>;
  tempo:{asset_id:string;revision:number;anchors:{sample:number;bpm:number;meter:number[]}[];sample_rate:number;observations:unknown[]}|null;
  midi:{asset_id:string;revision:number;source:{track_id:string;method:string};note_count:number}[];
  moss:{available:boolean;section_id?:string;review?:string;run_id?:string};errors:string[];
  metrics:readonly SectionInsight[];stems:readonly Stem[];splits:readonly Split[]};
async function read(url:string){
  const response=await fetch(url,{cache:"no-store"});
  if(!response.ok)throw Error("HTTP "+response.status);
  return response.json();
}
export function UnifiedMusicalReview({projectId,sections,analyze,sectionStems,splitSections,revision}:{
  projectId:string;sections:readonly Section[];analyze:()=>Promise<readonly SectionInsight[]>;
  sectionStems:()=>readonly Stem[];splitSections:()=>readonly Split[];revision:()=>number;
}){
  const [data,setData]=useState<Evidence|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [stamp,setStamp]=useState<number|null>(null);
  const [stale,setStale]=useState(false);
  useEffect(()=>{const timer=window.setInterval(()=>setStale(stamp!==null&&stamp!==revision()),500);
    return()=>window.clearInterval(timer);},[stamp,revision]);
  async function run(){
    setBusy(true);setError("");setData(null);setStamp(null);setStale(false);
    const start=revision();
    try{
      const metrics=await analyze();
      const stems=sectionStems(),splits=splitSections();
      const base="/api/projects/"+encodeURIComponent(projectId);
      const names=["sections/export","production-context","tempo-map","midi-arrangements","production-listening"];
      const results=await Promise.allSettled(names.map(name=>read(base+"/"+name)));
      if(start!==revision())throw Error("Mix changed during analysis. Run again.");
      const values=results.map(row=>row.status==="fulfilled"?row.value:null);
      const errors=results.flatMap((row,i)=>row.status==="rejected"?[names[i]+": "+String(row.reason)]:[]);
      setData({metrics,stems,splits,lyrics:values[0]?.section_lyrics||{},context:values[1]?.sections||{},
        tempo:values[2]?.asset||null,midi:values[3]?.arrangements||[],moss:values[4]||{available:false},errors});
      setStamp(start);
    }catch(e){setError("ERROR: "+(e instanceof Error?e.message:String(e)));}
    finally{setBusy(false);}
  }
  return <details className="setting-tool-section">
    <summary>Unified musical review</summary>
    {error&&<p role="alert" className="error-message">{error}</p>}
    {data?.errors.map(message=><p key={message} role="alert" className="error-message">{message}</p>)}
    {stale&&<p role="alert">Mix changed. Refresh before relying on these measurements.</p>}
    <Button size="compact" variant="primary" disabled={busy} onClick={()=>void run()}>{busy?"Analyzing current mix...":"Analyze project"}</Button>
    {data&&<>
      <p>Read-only review. Saved evidence is not automatically verified against current audio.</p>
      <p>Tempo: {data.tempo?.anchors.length||0} accepted anchors; {data.tempo?.observations.length||0} saved observations.</p>
      {data.tempo?.anchors.map(a=><p key={a.sample}>{(a.sample/data.tempo!.sample_rate).toFixed(2)}s: {a.bpm} BPM, {a.meter.join("/")}</p>)}
      <p>MIDI: {data.midi.length} saved arrangements (source freshness unverified).</p>
      {data.midi.map(a=><p key={a.asset_id}>{a.source.track_id}: {a.note_count} notes, revision {a.revision}, {a.source.method}</p>)}
      <p>Harmony: not yet integrated. Missing analysis is not a negative finding.</p>
      <p>MOSS: {data.moss.available?"Saved section observation; unverified":"No available section observation"}.</p>
      {sections.map(s=>{
        const m=data.metrics.find(row=>row.sectionId===s.id);
        const context=data.context[s.id];
        return <details key={s.id}><summary>{s.kind} {s.number??""}{m?" | "+m.rmsDbfs.toFixed(1)+" dBFS":""}</summary>
          {m&&<p>Sampled peak {m.peakDbfs.toFixed(1)} dBFS; width {m.widthDb.toFixed(1)} dB; L/R {m.balanceDb.toFixed(1)} dB.</p>}
          {context&&<p>Reviewed direction ({context.origin}): {context.tone}. {context.note}</p>}
          {data.lyrics[s.id]&&<p style={{whiteSpace:"pre-wrap"}}>{data.lyrics[s.id]}</p>}
          {data.stems.filter(x=>x.sectionId===s.id).map((x,i)=><p key={x.filename+i}>{x.filename}: {x.rmsDbfs.toFixed(1)} dBFS dry RMS; coverage {(x.coverage*100).toFixed(0)}%</p>)}
          {data.splits.filter(x=>x.sectionId===s.id).map((x,i)=><p key={x.filename+i}>{x.filename} split: L {x.leftRmsDbfs.toFixed(1)}, R {x.rightRmsDbfs.toFixed(1)} dBFS</p>)}
          {data.moss.section_id===s.id&&<details><summary>Unverified MOSS observation</summary><p>{data.moss.review}</p></details>}
        </details>;
      })}
    </>}
  </details>;
}
