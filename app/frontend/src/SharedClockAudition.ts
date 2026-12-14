import {solveAutoPan, type AutoPanResult, type AutoStem} from "./AutoPan";
import {solveGroupGain,type GroupGainResult,type GroupMember} from "./GroupAutomation";
import {stemTimelineStart,stemPlaybackWindow} from "./StemTiming.ts";
import {createEchoStage,scheduleSectionEcho,disconnectEcho,echoTailSeconds,type EchoSettings,type EchoStage,type EchoSectionTarget} from "./EchoDelay";
import {replacementCurve, type ReplacementMask} from "./ReplacementMasks";
import {scheduleAutomation, valueAt, type AutomationPoint} from "./SectionAutomation";
import {createStereoWidthStage,scheduleStereoWidth,type StereoWidthStage} from "./StereoWidth";
import {createSpatialReflection,scheduleSpatialReflection,type SpatialReflectionStage} from "./SpatialReflection";
import {createEqStage,scheduleEq,type EqCurves} from "./SectionEq";
import {createDynamicsStage,scheduleCompressor,scheduleDucking,makeDuckingEnvelope,makeDeEssEnvelope,scheduleDeEss,type DynamicsCurves,type DynamicsStage} from "./SectionDynamics";
import {inspectRenderedAudio,type AudioFinding} from "./AudioCleanupAnalyzer";
import {scanStemSource,type StemIntegrityResult} from "./StemIntegrityScan.ts";
import {compareAudioStages,type StageComparison} from "./AudioStageComparison";
import {regionSpectrogram} from "./RegionSpectrogram.ts";
import {bandEvidence} from "./StemArtifactAttribution.ts";
import {makeDeclickCandidate} from "./LocalizedDeclick.ts";
import {analyzeSections,type SectionRange,type SectionInsight} from "./SectionInsights.ts";
/**
 * Song Harbor shared-clock audition engine.
 *
 * All decoded stem buffers are scheduled on ONE AudioContext timeline. No
 * HTMLAudioElement clocks, per-stem playbackRate changes, or seeking followers.
 * This intentionally limits the in-memory MVP rather than silently returning
 * to the phase-unsafe multi-stream player.
 */
export type AuditionSource = {key:string;filename:string;url:string;pan:-1|0|1;startSeconds:number;timelinePositioned:boolean};
export type AuditionLevel = {gain:number};
export type DeclickRecipe={id:string;filename:string;source_key:string;time_seconds:number;half_window_ms:number};
export type {StemIntegrityResult} from "./StemIntegrityScan.ts";
type CandidatePreview={buffer:AudioBuffer;startSeconds:number;gain:GainNode;source:AudioBufferSourceNode|null;enabled:boolean;blend:number;trimDb:number;solo:boolean};
type Track = {source:AuditionSource;buffer:AudioBuffer;rawBuffer:AudioBuffer;gain:GainNode;sectionGain:GainNode;scriptVolume:GainNode;replacementGain:GainNode;childGain:GainNode;childEq?:[BiquadFilterNode,BiquadFilterNode,BiquadFilterNode];panner:StereoPannerNode};
type ActiveNode = AudioBufferSourceNode;

export const MAX_DECODED_AUDIO_BYTES=768*1024*1024;
export function decodedAudioBudgetMiB(value:number):number{
  return [768,1024,2048,4096].includes(value)?value:768;
}
export const SAFE_EXPORT_CEILING_DBFS=-1;
export class MixHeadroomError extends Error{
  constructor(readonly measuredPeakDbfs:number,readonly recommendedAdditionalTrimDb:number){
    super("Mix exceeds 0 dBFS ("+measuredPeakDbfs.toFixed(1)+" dBFS). Apply "+Math.abs(recommendedAdditionalTrimDb).toFixed(1)+" dB of master output trim to target "+SAFE_EXPORT_CEILING_DBFS+" dBFS.");
    this.name="MixHeadroomError";
  }
}


export class SharedClockAudition {
  readonly context:AudioContext;
  private master:GainNode;
  private dryMaster:GainNode;
  private originalPreviewBus:GainNode;
  private sourceDurationSeconds=0;
  private stemTimeOffsets:Record<string,number>={};
  private ending={fade_seconds:0,tail_seconds:0,curve:"smooth" as "smooth"|"linear"};
  private tracks:Track[]=[];
  private acceptedDeclick:DeclickRecipe[]=[];
  private previewDeclick:DeclickRecipe|null=null;
  private previewDeclickEnabled=false;
  private repairBuffers=new Map<string,AudioBuffer>();
  private groupPanners=new Map<string,StereoPannerNode>();
  private echoStages=new Map<string,EchoStage>();
  private echoSettings:Record<string,EchoSettings>={};
  private echoTargets:Record<string,EchoSectionTarget[]>={};
  private widthStages=new Map<string,StereoWidthStage>();
  private eqStages=new Map<string,[BiquadFilterNode,BiquadFilterNode,BiquadFilterNode]>();
  private dynamicsStages=new Map<string,DynamicsStage>();
  private spaceStages=new Map<string,SpatialReflectionStage>();
  private reverb:ConvolverNode;
  private reverbDrive:GainNode;
  private referenceOriginal=false;
  private bypassEffects={pan:false,width:false,space:false,reverb:false,ending:false,eq:false,compression:false,ducking:false,deess:false};
  private reverbSends=new Map<string,GainNode>();
  private renderedLevels:Record<string,number>={};
  private monitorLevel=0.75;
  private previewMatchTrimDb=0;
  private outputTrimDb=0;
  private nodes:ActiveNode[]=[];
  private candidatePreview:CandidatePreview|null=null;
  private candidateExtras:CandidatePreview[]=[];
  private previewClips(){return this.candidatePreview?[this.candidatePreview,...this.candidateExtras]:[];}
  private replacementMasks:ReplacementMask[]=[];
  private candidateOriginalMix:{filename:string;gain:number}|null=null;
  private automation:Record<string,{gain?:AutomationPoint[];volume?:AutomationPoint[];pan?:AutomationPoint[];reverb?:AutomationPoint[];width?:AutomationPoint[];space?:AutomationPoint[];eq?:EqCurves;dynamics?:DynamicsCurves}>={};
  private duckEnvelopes=new Map<string,AutomationPoint[]>();
  private deessEnvelopes=new Map<string,AutomationPoint[]>();
  get dynamicsMeters(){
    return [...this.dynamicsStages.entries()].map(([filename,stage])=>({filename,
      compressionDb:Math.max(0,-stage.compressor.reduction),
      duckDb:Math.max(0,-20*Math.log10(Math.max(.0001,stage.duckGain.gain.value))),
      deessDb:Math.max(0,-stage.deesser.gain.value)
    }));
  }
  private lastAnalysis:AudioFinding[]=[];
  private lastStageComparison:StageComparison|null=null;
  get stageComparison():StageComparison|null{return this.lastStageComparison;}
  private lastSectionInsights:SectionInsight[]=[];
  get sectionInsights():readonly SectionInsight[]{return this.lastSectionInsights;}
  get cleanupFindings():readonly AudioFinding[]{return this.lastAnalysis;}
  /** Read-only source-lane audit, without rendering a new mix or retaining PCM copies.
   * Yield between stems so UI progress and cancellation remain responsive.
   */
  async analyzeAllStems(onProgress:(done:number,total:number,name:string)=>void,
    cancelled:()=>boolean=()=>false):Promise<readonly StemIntegrityResult[]>{
    if(!this.ready)throw Error("Wait for synchronized audio before scanning stems");
    const tracks=[...this.tracks];
    const results:StemIntegrityResult[]=[];
    for(let i=0;i<tracks.length;i++){
      if(cancelled())break;
      const track=tracks[i];
      onProgress(i,tracks.length,track.source.key);
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      if(cancelled())break;
      results.push(scanStemSource(track.source.key,track.source.filename,
        track.source.startSeconds,track.rawBuffer));
      onProgress(i+1,tracks.length,track.source.key);
    }
    return results;
  }
  /** Dry source stereo identity; separate from processed mix measurements.
   * Hard-panned split children are explicitly marked, not mistaken for mono.
   */
  get sourceStereoProfiles():readonly {key:string;filename:string;hardPan:number;
    channels:number;balanceDb:number;widthDb:number;correlation:number;rmsDbfs:number}[]{
    return this.tracks.map(track=>{
      const buffer=this.effectiveBuffer(track);
      const left=buffer.getChannelData(0);
      const right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
      const step=Math.max(1,Math.floor(buffer.length/120000));
      let l=0,r=0,cross=0,mid=0,side=0,n=0;
      for(let i=0;i<buffer.length;i+=step){
        const a=left[i],b=right[i];
        l+=a*a;r+=b*b;cross+=a*b;
        mid+=(a+b)*(a+b)*.25;side+=(a-b)*(a-b)*.25;n++;
      }
      return {key:track.source.key,filename:track.source.filename,
        hardPan:track.source.pan,channels:buffer.numberOfChannels,
        rmsDbfs:20*Math.log10(Math.max(1e-10,Math.sqrt((l+r)/Math.max(1,2*n)))),
        balanceDb:10*Math.log10(Math.max(1e-14,l)/Math.max(1e-14,r)),
        widthDb:20*Math.log10(Math.max(1e-10,Math.sqrt(side/Math.max(1e-14,mid)))),
        correlation:cross/Math.sqrt(Math.max(1e-14,l*r))};
    });
  }

  /** Section-scoped dry source observations, aligned by the existing stem
   * timeline offsets. These are source facts, NOT post-effect stem meters.
   * Sampling is bounded; silence or missing coverage is never invented.
   */
  sourceSectionProfiles(sections:readonly SectionRange[]):readonly {
    sectionId:string;filename:string;key:string;channels:number;
    rmsDbfs:number;balanceDb:number;widthDb:number;correlation:number;
    coverage:number;startSeconds:number;
  }[]{
    if(sections.length>256)throw Error("Too many sections for source inspection");
    const measurements:{
      sectionId:string;filename:string;key:string;channels:number;
      rmsDbfs:number;balanceDb:number;widthDb:number;correlation:number;
      coverage:number;startSeconds:number;
    }[]=[];
    for(const track of this.tracks){
      const buffer=this.effectiveBuffer(track);
      const left=buffer.getChannelData(0);
      const right=buffer.numberOfChannels>1?buffer.getChannelData(1):left;
      const rate=buffer.sampleRate;
      const start=this.timelineStart(track);
      for(const section of sections){
        const duration=section.end_seconds-section.start_seconds;
        if(duration<=0)continue;
        const from=Math.max(0,Math.floor((section.start_seconds-start)*rate));
        const to=Math.min(buffer.length,Math.ceil((section.end_seconds-start)*rate));
        const coverage=Math.max(0,to-from)/(duration*rate);
        if(to<=from)continue;
        const step=Math.max(1,Math.floor((to-from)/40000));
        let l=0,r=0,cross=0,mid=0,side=0,n=0;
        for(let i=from;i<to;i+=step){
          const a=left[i],b=right[i];
          l+=a*a;r+=b*b;cross+=a*b;
          mid+=(a+b)*(a+b)*.25;side+=(a-b)*(a-b)*.25;
          n++;
        }
        if(n===0)continue;
        const rmsDbfs=20*Math.log10(Math.max(1e-10,Math.sqrt((l+r)/(2*n))));
        measurements.push({
          sectionId:section.id,filename:track.source.filename,key:track.source.key,
          channels:buffer.numberOfChannels,rmsDbfs,
          balanceDb:10*Math.log10(Math.max(1e-14,l)/Math.max(1e-14,r)),
          widthDb:20*Math.log10(Math.max(1e-10,Math.sqrt(side/Math.max(1e-14,mid)))),
          correlation:cross/Math.sqrt(Math.max(1e-14,l*r)),
          coverage:Math.max(0,Math.min(1,coverage)),
          startSeconds:start
        });
      }
    }
    return measurements;
  }

  /** Compare actual split L/R source tracks section by section.
   * This is dry source evidence, not processed output or a mastering test.
   */
  splitSectionProfiles(sections:readonly SectionRange[]):readonly {
    sectionId:string;filename:string;leftRmsDbfs:number;rightRmsDbfs:number;
    correlation:number;coverage:number;
  }[]{
    if(sections.length>256)throw Error("Too many sections for split inspection");
    const pairs=new Map<string,{left?:Track;right?:Track}>();
    for(const track of this.tracks){
      const key=track.source.key;
      const suffix=key.endsWith(":left")?"left":key.endsWith(":right")?"right":null;
      if(!suffix||key!==track.source.filename+":"+suffix)continue;
      const pair=pairs.get(track.source.filename)||{};
      pair[suffix]=track;
      pairs.set(track.source.filename,pair);
    }
    const observations:{
      sectionId:string;filename:string;leftRmsDbfs:number;rightRmsDbfs:number;
      correlation:number;coverage:number;
    }[]=[];
    for(const [filename,pair] of pairs){
      if(!pair.left||!pair.right)continue;
      const leftBuffer=this.effectiveBuffer(pair.left);
      const rightBuffer=this.effectiveBuffer(pair.right);
      const l=leftBuffer.getChannelData(0),r=rightBuffer.getChannelData(0);
      const lRate=leftBuffer.sampleRate,rRate=rightBuffer.sampleRate;
      const leftStart=this.timelineStart(pair.left),rightStart=this.timelineStart(pair.right);
      for(const section of sections){
        const duration=section.end_seconds-section.start_seconds;
        if(duration<=0)continue;
        const first=Math.max(section.start_seconds,leftStart,rightStart);
        const last=Math.min(section.end_seconds,leftStart+l.length/lRate,rightStart+r.length/rRate);
        if(last<=first)continue;
        const coverage=Math.min(1,(last-first)/duration);
        const count=Math.min(40000,Math.max(1,Math.floor((last-first)*Math.min(lRate,rRate))));
        let ll=0,rr=0,cross=0;
        for(let i=0;i<count;i++){
          const time=first+(i+.5)*(last-first)/count;
          const li=Math.min(l.length-1,Math.max(0,Math.floor((time-leftStart)*lRate)));
          const ri=Math.min(r.length-1,Math.max(0,Math.floor((time-rightStart)*rRate)));
          const a=l[li],b=r[ri];
          ll+=a*a;rr+=b*b;cross+=a*b;
        }
        observations.push({sectionId:section.id,filename,
          leftRmsDbfs:20*Math.log10(Math.max(1e-10,Math.sqrt(ll/count))),
          rightRmsDbfs:20*Math.log10(Math.max(1e-10,Math.sqrt(rr/count))),
          correlation:cross/Math.sqrt(Math.max(1e-14,ll*rr)),
          coverage});
      }
    }
    return observations;
  }

  private loadController:AbortController|null=null;
  private offset=0;
  private startAt=0;
  private running=false;
  private disposed=false;
  private prepared=false;
  private durationSeconds=0;
  constructor(private readonly decodedBudgetMiB=768){
    this.context=new AudioContext();
    this.master=this.context.createGain();
    this.master.connect(this.context.destination);
    this.originalPreviewBus=this.context.createGain();
    this.originalPreviewBus.connect(this.master);
    this.dryMaster=this.context.createGain();
    this.dryMaster.connect(this.originalPreviewBus);
    this.reverb=this.context.createConvolver();
    this.reverb.normalize=false;
    this.reverb.buffer=createRoomImpulse(this.context,0);
    this.reverb.connect(this.originalPreviewBus);
    this.reverbDrive=this.context.createGain();
    this.reverbDrive.connect(this.reverb);
  }
  /** Per-parent-stem echo sends, separate from dry stem offsets. */
  setEchoSettings(settings:Record<string,EchoSettings>){
    for(const value of Object.values(settings))echoTailSeconds(value);
    if(JSON.stringify(this.echoSettings)===JSON.stringify(settings))return;
    this.echoSettings=Object.fromEntries(Object.entries(settings).map(([name,value])=>[name,{...value}]));
    this.recalculateEchoDuration();
    if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.02,this.position);
  }
  setEchoTargets(targets:Record<string,EchoSectionTarget[]>){
    if(JSON.stringify(this.echoTargets)===JSON.stringify(targets))return;
    this.echoTargets=Object.fromEntries(Object.entries(targets).map(([name,rows])=>[name,rows.map(row=>({...row}))]));
    this.recalculateEchoDuration();
    if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.02,this.position);
  }
  private recalculateEchoDuration(){
    if(!this.prepared)return;
    const settings=[...Object.values(this.echoSettings),
      ...Object.values(this.echoTargets).flat().map(t=>({
        delayMs:t.delayMs,wet:t.wet,feedback:t.feedback,lowpassHz:t.lowpassHz
      }))];
    this.durationSeconds=this.sourceDurationSeconds+
      Math.max(0,...Object.values(this.stemTimeOffsets))+
      Math.max(this.ending.tail_seconds,...settings.map(echoTailSeconds),0);
  }
  get duration(){return this.durationSeconds;}
  get ready(){return this.prepared&&this.tracks.length>0&&!this.disposed;}
  get playing(){return this.running;}
  get position(){
    if(!this.running)return this.offset;
    return Math.min(this.durationSeconds,Math.max(0,this.offset+Math.max(0,this.context.currentTime-this.startAt)));
  }
  async prepare(sources:AuditionSource[],onProgress?:(ready:number,total:number)=>void,timelineDuration?:number){
    if(this.disposed)throw Error("Audio engine closed");
    if(this.loadController)throw Error("Audio is already loading");
    if(this.tracks.length)throw Error("Audio already prepared");
    if(!sources.length)throw Error("No audio sources");
    this.loadController=new AbortController();
    const signal=this.loadController.signal;
    let bytes=0;
    let maxDuration=0,alignedDuration=0;
    try{
      // Sequential decode bounds temporary compressed/decoded peak allocations.
      for(let i=0;i<sources.length;i++){
        if(signal.aborted||this.disposed)throw Error("Audio load cancelled");
        const src=sources[i];
        const response=await fetch(src.url,{signal});
        if(!response.ok)throw Error(`Cannot load ${src.filename} (${response.status})`);
        const payload=await response.arrayBuffer();
        if(signal.aborted||this.disposed)throw Error("Audio load cancelled");
        const buffer=await this.context.decodeAudioData(payload);
        if(signal.aborted||this.disposed)throw Error("Audio load cancelled");
        bytes+=buffer.length*buffer.numberOfChannels*Float32Array.BYTES_PER_ELEMENT;
        if(bytes>decodedAudioBudgetMiB(this.decodedBudgetMiB)*1024*1024){
          throw Error(`Decoded audio needs at least ${Math.ceil(bytes/1048576)} MiB (budget: ${decodedAudioBudgetMiB(this.decodedBudgetMiB)} MiB; decode rate: ${buffer.sampleRate} Hz). Increase the audio budget or use a smaller project.`);
        }
        if(!src.timelinePositioned&&alignedDuration>0&&Math.abs(buffer.duration-alignedDuration)>0.15){
          throw Error(`Stem lengths differ by more than 150ms (${src.filename}). Re-run separation or repair the source before aligned audition.`);
        }
        if(!src.timelinePositioned)alignedDuration=Math.max(alignedDuration,buffer.duration);
        maxDuration=Math.max(maxDuration,src.startSeconds+buffer.duration);
        const gain=this.context.createGain();
        let bus=this.groupPanners.get(src.filename);
        if(!bus){
          bus=this.context.createStereoPanner();
          bus.pan.value=0;
          const eq=createEqStage(this.context);
          this.eqStages.set(src.filename,eq);
          const stage=createStereoWidthStage(this.context);
          const dynamics=createDynamicsStage(this.context);
          this.dynamicsStages.set(src.filename,dynamics);
          eq[2].connect(dynamics.compressor);
          dynamics.duckGain.connect(stage.input);
          stage.output.connect(bus);
          const space=createSpatialReflection(this.context);
          stage.output.connect(space.input);
          space.output.connect(bus);
          this.spaceStages.set(src.filename,space);
          this.widthStages.set(src.filename,stage);
          bus.connect(this.dryMaster);
          const echo=createEchoStage(this.context,this.originalPreviewBus);
          bus.connect(echo.input);
          this.echoStages.set(src.filename,echo);
          const send=this.context.createGain();
          send.gain.value=0;
          bus.connect(send).connect(this.reverbDrive);
          this.reverbSends.set(src.filename,send);
          this.groupPanners.set(src.filename,bus);
        }
        let panner:StereoPannerNode|undefined;
        panner=this.context.createStereoPanner();
        panner.pan.value=src.pan;
        const sectionGain=this.context.createGain();
        sectionGain.gain.value=1;
        const scriptVolume=this.context.createGain();
        scriptVolume.gain.value=1;
        const replacementGain=this.context.createGain();
        replacementGain.gain.value=1;
        const childGain=this.context.createGain();
        childGain.gain.value=1;
        const childEq=src.key!==src.filename?createEqStage(this.context):undefined;
        gain.connect(sectionGain).connect(scriptVolume).connect(replacementGain).connect(childGain).connect(panner);
        if(childEq){
          panner.connect(childEq[0]);
          childEq[2].connect(this.eqStages.get(src.filename)![0]);
          // A child's send *replaces* the parent's reverb level for that
          // channel, rather than stacking the two sends.
          const childSend=this.context.createGain();
          childSend.gain.value=0;
          childEq[2].connect(childSend).connect(this.reverbDrive);
          this.reverbSends.set(src.key,childSend);
        }else panner.connect(this.eqStages.get(src.filename)![0]);
        gain.gain.value=0;
        this.tracks.push({source:src,buffer,rawBuffer:buffer,gain,sectionGain,scriptVolume,replacementGain,childGain,childEq,panner});
        onProgress?.(i+1,sources.length);
      }
      const duration=timelineDuration&&timelineDuration>0?timelineDuration:maxDuration;
      if(maxDuration>duration+.25)throw Error("A positioned clip extends beyond the song duration.");
      this.sourceDurationSeconds=duration;
      this.durationSeconds=duration+this.ending.tail_seconds;
      this.prepared=true;
    }catch(err){
      this.clearTracks();
      throw err;
    }finally{
      this.loadController=null;
    }
  }
  /** Repair recipes address the source key (including :left/:right split lanes).
   * The immutable decoded source is never edited. Export uses accepted recipes
   * only, while Fix playback can also include an unsaved preview candidate.
   */
  private repairBuffer(track:Track,includeDraft:boolean):AudioBuffer{
    const recipes=[...this.acceptedDeclick,...(includeDraft&&this.previewDeclickEnabled&&this.previewDeclick?[this.previewDeclick]:[])]
      .filter(recipe=>recipe.source_key===track.source.key);
    if(!recipes.length)return track.rawBuffer;
    const source=track.rawBuffer;
    const out=this.context.createBuffer(source.numberOfChannels,source.length,source.sampleRate);
    for(let channel=0;channel<source.numberOfChannels;channel++)
      out.copyToChannel(source.getChannelData(channel),channel);
    for(const recipe of recipes){
      const sourceTime=recipe.time_seconds-track.source.startSeconds;
      if(sourceTime<0||sourceTime>=source.duration)continue;
      const repair=makeDeclickCandidate(out,sourceTime,recipe.half_window_ms,false);
      for(let channel=0;channel<out.numberOfChannels;channel++){
        const row=repair.replacements[channel];
        out.getChannelData(channel).set(row.values,row.startFrame);
      }
    }
    return out;
  }
  setAcceptedDeclick(recipes:readonly DeclickRecipe[]){
    this.acceptedDeclick=[...recipes];
    this.repairBuffers.clear();
    for(const track of this.tracks)track.buffer=this.repairBuffer(track,false);
    this.refreshDuckingEnvelopes();
    this.refreshDeEssEnvelopes();
    if(this.running)this.seek(this.position);
  }
  setPreviewDeclick(recipe:DeclickRecipe|null,enabled:boolean){
    if(JSON.stringify(this.previewDeclick)===JSON.stringify(recipe)&&this.previewDeclickEnabled===enabled)return;
    this.previewDeclick=recipe;
    this.previewDeclickEnabled=enabled;
    this.repairBuffers.clear();
    if(this.running)this.seek(this.position);
  }
  private effectiveBuffer(track:Track):AudioBuffer{
    if(this.referenceOriginal)return track.rawBuffer;
    if(!this.previewDeclick||!this.previewDeclickEnabled||this.previewDeclick.source_key!==track.source.key)
      return track.buffer;
    let buffer=this.repairBuffers.get(track.source.key);
    if(!buffer){buffer=this.repairBuffer(track,true);this.repairBuffers.set(track.source.key,buffer);}
    return buffer;
  }
  /** Return the available physical source lanes for an auditable repair target. */
  get declickSourceKeys():readonly {key:string;filename:string;startSeconds:number}[]{
    return this.tracks.map(t=>({key:t.source.key,filename:t.source.filename,startSeconds:t.source.startSeconds}));
  }
  /** Temporary accompaniment lives only on the shared playback clock, not in project tracks. */
  async loadCandidatePreview(url:string,startSeconds:number){
    if(!this.ready||!Number.isFinite(startSeconds)||startSeconds<0)throw Error("Invalid candidate placement");
    const response=await fetch(url,{cache:"no-store"});
    if(!response.ok)throw Error("Cannot fetch candidate audio");
    const payload=await response.arrayBuffer();
    const buffer=await this.context.decodeAudioData(payload);
    if(this.disposed)throw Error("Audio engine closed");
    if(startSeconds+buffer.duration>this.sourceDurationSeconds+.15)
      throw Error("Candidate extends beyond the song");
    this.clearCandidatePreview();
    const gain=this.context.createGain();
    gain.gain.value=0;
    gain.connect(this.master);
    this.candidatePreview={buffer,startSeconds,gain,source:null,enabled:false,blend:0,trimDb:0,solo:false};
    if(this.running)this.scheduleCandidate(this.context.currentTime+.01,this.position);
  }
  /** Load independent section clips without allocating a song-long silent buffer.
   * All voices are scheduled on the same clock at their absolute song timestamps.
   */
  async loadCandidatePreviews(clips:readonly {url:string;startSeconds:number}[]){
    if(!this.ready||!clips.length||clips.length>24)throw Error("Choose 1 to 24 rendered preview sections");
    const ordered=[...clips].sort((a,b)=>a.startSeconds-b.startSeconds);
    const loaded:{buffer:AudioBuffer;startSeconds:number}[]=[];
    for(const clip of ordered){
      if(!Number.isFinite(clip.startSeconds)||clip.startSeconds<0)throw Error("Invalid section preview start");
      const response=await fetch(clip.url,{cache:"no-store"});
      if(!response.ok)throw Error("Cannot fetch rendered section preview");
      const buffer=await this.context.decodeAudioData(await response.arrayBuffer());
      if(this.disposed)throw Error("Audio engine closed");
      if(clip.startSeconds+buffer.duration>this.sourceDurationSeconds+.15)throw Error("Section preview exceeds the song");
      if(loaded.length&&clip.startSeconds<loaded[loaded.length-1].startSeconds+loaded[loaded.length-1].buffer.duration-.005)
        throw Error("Preview sections overlap");
      loaded.push({buffer,startSeconds:clip.startSeconds});
    }
    // Publish only after every clip was decoded and validated.
    this.clearCandidatePreview();
    const entries=loaded.map(({buffer,startSeconds})=>{
      const gain=this.context.createGain();
      gain.gain.value=0;
      gain.connect(this.master);
      return {buffer,startSeconds,gain,source:null as AudioBufferSourceNode|null,
              enabled:false,blend:0,trimDb:0,solo:false};
    });
    this.candidatePreview=entries[0];
    this.candidateExtras=entries.slice(1);
    if(this.running){
      const offset=this.position;
      this.configurePreviewNodes(this.context.currentTime+.02,offset);
      this.scheduleCandidate(this.context.currentTime+.025,offset);
    }
  }
  /** A/B the accepted result without attenuating unrelated backing stems.
   * Applies a temporary original-stem region gain during candidate preview only. */
  setCandidateOriginalMix(filename:string,originalPercent:number){
    if(!this.candidatePreview)return;
    const gain=Math.max(0,Math.min(100,originalPercent))/100;
    if(this.candidateOriginalMix?.filename===filename&&this.candidateOriginalMix.gain===gain)return;
    this.candidateOriginalMix={filename,gain};
    if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.03,this.position);
    this.setCandidatePreviewBlend(this.candidatePreview.blend*100);
  }
  setCandidatePreviewEnabled(value:boolean){
    this.setCandidatePreviewBlend(value?100:0);
  }
  /** True Solo is a separate routing state, not a blend approximation. */
  setCandidatePreviewSolo(value:boolean){
    const candidate=this.candidatePreview;
    if(!candidate)return;
    for(const clip of this.previewClips())clip.solo=value;
    this.setCandidatePreviewBlend(candidate.blend*100);
  }
  setCandidatePreviewTrimDb(db:number){
    const candidate=this.candidatePreview;
    if(!candidate)return;
    for(const clip of this.previewClips())clip.trimDb=Math.max(-12,Math.min(9,db));
    this.setCandidatePreviewBlend(candidate.blend*100);
  }
  /** Route every original stem AND wet FX through one mix bus. Solo hard-mutes
   * that bus throughout audition (including preroll); blend attenuates it only
   * inside the candidate interval. No original stems bypass this bus.
   */
  setCandidatePreviewBlend(percent:number,at=this.context.currentTime,offset=this.position){
    const candidate=this.candidatePreview;
    if(!candidate)return;
    const p=Math.max(0,Math.min(100,percent))/100;
    const clips=this.previewClips();
    const solo=candidate.solo;
    const now=this.context.currentTime;
    for(const clip of clips){
      clip.blend=p;
      clip.enabled=solo||p>0;
      const generated=(solo?1:Math.sin(p*Math.PI/2))*Math.pow(10,clip.trimDb/20);
      clip.gain.gain.cancelScheduledValues(now);
      clip.gain.gain.setTargetAtTime(generated,now,.008);
    }
    const original=this.originalPreviewBus.gain;
    original.cancelScheduledValues(now);
    if(solo){
      original.setTargetAtTime(0,now,.005);
      return;
    }
    // When auditioning a replacement, the original mix and unrelated stems
    // remain audible. Only the source stem is attenuated, in the selected clips.
    // Preserve the pre-existing full-mix crossfade behavior for callers which
    // do not specify a source stem; MIDI replacements instead attenuate only
    // their selected source stem inside the rendered section regions.
    original.setTargetAtTime(this.candidateOriginalMix?1:Math.cos(p*Math.PI/2),now,.008);
    if(this.prepared)this.configurePreviewNodes(at,offset);
  }
  candidateWaveform(size=160):number[]{
    const buffer=this.candidatePreview?.buffer;
    if(!buffer)return [];
    const data=buffer.getChannelData(0);
    const peaks:number[]=[];
    for(let i=0;i<size;i++){
      const begin=Math.floor(i*data.length/size),end=Math.max(begin+1,Math.floor((i+1)*data.length/size));
      let peak=0;
      for(let j=begin;j<end;j+=Math.max(1,Math.floor((end-begin)/80)))peak=Math.max(peak,Math.abs(data[j]));
      peaks.push(peak);
    }
    const max=Math.max(.001,...peaks);
    return peaks.map(value=>value/max);
  }
  clearCandidatePreview(){
    const clips=this.previewClips();
    if(!clips.length)return;
    for(const candidate of clips){
      try{candidate.source?.stop();}catch{/* already ended */}
      candidate.source?.disconnect();
      candidate.gain.disconnect();
    }
    this.candidatePreview=null;
    this.candidateExtras=[];
    this.candidateOriginalMix=null;
    if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.02,this.position);
    this.originalPreviewBus.gain.cancelScheduledValues(this.context.currentTime);
    this.originalPreviewBus.gain.setTargetAtTime(1,this.context.currentTime,.012);
  }
  private scheduleCandidate(at:number,offset:number){
    const clips=this.previewClips();
    if(!clips.length)return;
    for(const candidate of clips){
      try{candidate.source?.stop();}catch{/* already ended */}
      candidate.source?.disconnect();
      candidate.source=null;
      const clipEnd=candidate.startSeconds+candidate.buffer.duration;
      if(offset>=clipEnd)continue;
      const source=this.context.createBufferSource();
      source.buffer=candidate.buffer;
      source.connect(candidate.gain);
      candidate.source=source;
      if(offset<=candidate.startSeconds)source.start(at+candidate.startSeconds-offset,0);
      else source.start(at,offset-candidate.startSeconds);
    }
    this.setCandidatePreviewBlend(clips[0].blend*100,at,offset);
  }

  setLevels(levels:Record<string,AuditionLevel>,monitor:number){
    this.monitorLevel=Math.max(0,Math.min(1,monitor));
    this.updateMasterOutput();
    const nextLevels=Object.fromEntries(Object.entries(levels).map(([key,item])=>[key,Math.max(0,Math.min(2,item.gain))]));
    const changedKeys=new Set(Object.keys(nextLevels).filter(key=>nextLevels[key]!==this.renderedLevels[key]));
    this.renderedLevels=nextLevels;
    for(const track of this.tracks){
      track.gain.gain.setTargetAtTime(nextLevels[track.source.filename]??0,this.context.currentTime,.008);
    }
    // Only a change in the actual key stem requires sidechain recalculation.
    // Never call setAutomation/seek here: fader drags must not restart stems.
    if(changedKeys.size){this.refreshDuckingEnvelopes(changedKeys);this.refreshDeEssEnvelopes();
      if(this.running)this.configurePreviewNodes(this.context.currentTime+.03,this.position);
    }
  }
  /** Non-destructive master trim, downstream of all stem and effect sends. */
  setOutputTrimDb(value:number){
    if(!Number.isFinite(value)||value>0||value< -60)throw Error("Master trim must be between -60 and 0 dB");
    this.outputTrimDb=value;
    this.updateMasterOutput();
  }
  /** Audition-only comparison attenuation/amplification; excluded from offline render. */
  setPreviewMatchTrimDb(value:number){
    if(!Number.isFinite(value)||value< -12||value>12)throw Error("Invalid preview match adjustment");
    this.previewMatchTrimDb=value;
    this.updateMasterOutput();
  }
  private updateMasterOutput(){
    this.master.gain.setTargetAtTime(
      this.monitorLevel*Math.pow(10,(this.outputTrimDb+this.previewMatchTrimDb)/20),
      this.context.currentTime,0.015);
  }
  /** End-anchored fade attenuates the dry mix and reverb excitation; existing wet decay survives. */
  setEnding(settings:{fade_seconds:number;tail_seconds:number;curve:"smooth"|"linear"}){
    const {fade_seconds,tail_seconds,curve}=settings;
    if(!Number.isFinite(fade_seconds)||fade_seconds<0||fade_seconds>30||
       !Number.isFinite(tail_seconds)||tail_seconds<0||tail_seconds>10||
       !["linear","smooth"].includes(curve))throw Error("Invalid ending treatment");
    if(this.ending.fade_seconds===fade_seconds&&this.ending.tail_seconds===tail_seconds&&this.ending.curve===curve)return;
    this.ending={fade_seconds,tail_seconds,curve};
    this.reverb.buffer=createRoomImpulse(this.context,tail_seconds);
    this.recalculateEchoDuration();
    if(this.running)this.seek(this.position);
  }
  private fadePoints():AutomationPoint[]{
    const {fade_seconds,curve}=this.ending;
    if(fade_seconds<=0)return [{time:0,value:1}];
    const start=Math.max(0,this.sourceDurationSeconds-fade_seconds);
    const points:AutomationPoint[]=[{time:0,value:1},{time:start,value:1}];
    const steps=curve==="smooth"?16:1;
    for(let i=1;i<=steps;i++){
      const x=i/steps;
      points.push({time:start+fade_seconds*x,value:curve==="smooth"?1-x*x*(3-2*x):1-x});
    }
    return points;
  }
  /** Wet excitation stays active through the musical fade, then shuts off
   * gently at source end. Convolver return continues into the tail. Unlike
   * the dry fade this envelope does not attenuate the reverberation already
   * generated by earlier notes.
   */
  private wetDrivePoints():AutomationPoint[]{
    if(this.ending.tail_seconds<=0)return this.fadePoints();
    const fadeStart=Math.max(0,this.sourceDurationSeconds-Math.min(0.8,Math.max(.2,this.ending.fade_seconds)));
    return [{time:0,value:1},{time:fadeStart,value:1},
            {time:this.sourceDurationSeconds,value:0}];
  }
  /** Audition-only effect bypass: the saved mix and offline export remain processed. */
  setEffectBypass(effects:{pan:boolean;width:boolean;space:boolean;reverb:boolean;ending:boolean;eq:boolean;compression:boolean;ducking:boolean;deess:boolean}){
    if(Object.keys(effects).every(key=>this.bypassEffects[key as keyof typeof effects]===effects[key as keyof typeof effects]))return;
    this.bypassEffects={...effects};
    if(this.running)this.seek(this.position);
    else this.configurePreviewNodes(this.context.currentTime+0.02,this.offset);
  }
  get comparingOriginal(){return Object.values(this.bypassEffects).every(Boolean);}
  /** Playback-only dry reference for Original/Current/Fix correction comparisons.
   * Retains source timing, static mixer levels, and original L/R routing;
   * omits section gain, EQ, dynamics, width, pan, reflections, reverb and fade.
   * Does not affect offline mix export or saved automation.
   */
  setReferenceOriginal(enabled:boolean){
    if(this.referenceOriginal===enabled)return;
    this.referenceOriginal=enabled;
    if(this.running&&(this.acceptedDeclick.length>0||this.previewDeclick!==null))this.seek(this.position);
    else if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.02,this.position);
  }
  private configurePreviewNodes(at:number,offset:number){
    for(const track of this.tracks){
      const src=track.source;
      scheduleAutomation(track.sectionGain.gain,
        !this.referenceOriginal&&this.automation[src.filename]?.gain||[{time:0,value:1}],offset,at);
      const audition=this.candidatePreview&&this.candidatePreview.enabled&&
        !this.candidatePreview.solo&&this.candidateOriginalMix?.filename===src.filename
        ?this.previewClips().map((clip,index)=>({
            replacement_track_id:"__audition__"+index,source_track_id:"__audition__",
            source_filename:src.filename,start_seconds:clip.startSeconds,
            end_seconds:clip.startSeconds+clip.buffer.duration,
            fade_seconds:.05,original_gain:this.candidateOriginalMix!.gain}))
        :[];
      scheduleAutomation(track.scriptVolume.gain,this.automation[src.filename]?.volume||[{time:0,value:1}],offset,at);
      scheduleAutomation(track.replacementGain.gain,replacementCurve([
        ...this.replacementMasks.filter(mask=>mask.source_filename===src.filename),...audition]),offset,at);
      scheduleAutomation(track.childGain.gain,
        !this.referenceOriginal&&this.automation[src.key]?.gain&&src.key!==src.filename
          ?this.automation[src.key].gain!:[{time:0,value:1}],offset,at);
      scheduleAutomation(track.panner.pan,
        !this.referenceOriginal&&!this.bypassEffects.pan&&src.key!==src.filename&&this.automation[src.key]?.pan
          ?this.automation[src.key].pan!:[{time:0,value:src.pan}],offset,at);
      if(track.childEq)scheduleEq(track.childEq,this.automation[src.key]?.eq||{},
        offset,at,this.referenceOriginal||this.bypassEffects.eq);
      if(src.key!==src.filename){
        const send=this.reverbSends.get(src.key);
        if(send)scheduleAutomation(send.gain,
          !this.referenceOriginal&&!this.bypassEffects.reverb&&
          (this.automation[src.key]?.reverb||this.automation[src.filename]?.reverb)
            ||[{time:0,value:0}],offset,at);
      }
    }
    const bypass=this.referenceOriginal?{pan:true,width:true,space:true,reverb:true,ending:true,eq:true,compression:true,ducking:true,deess:true}:this.bypassEffects;
    for(const [filename,bus] of this.groupPanners){
      const echo=this.echoStages.get(filename);
      if(echo){
        const targets=this.referenceOriginal?[]:this.echoTargets[filename]||[];
        scheduleSectionEcho(echo,targets,offset,at,this.durationSeconds,
          this.referenceOriginal?undefined:this.echoSettings[filename]);
      }
      const eq=this.eqStages.get(filename);
      if(eq)scheduleEq(eq,this.automation[filename]?.eq||{},offset,at,bypass.eq);
      const dynamics=this.dynamicsStages.get(filename);
      if(dynamics){
        scheduleCompressor(dynamics,bypass.compression?undefined:this.automation[filename]?.dynamics?.compressor,offset,at);
        scheduleDucking(dynamics,bypass.ducking?undefined:this.duckEnvelopes.get(filename),offset,at);
        scheduleDeEss(dynamics,bypass.deess?undefined:this.automation[filename]?.dynamics?.deess,bypass.deess?undefined:this.deessEnvelopes.get(filename),offset,at);
      }
      scheduleAutomation(bus.pan,
        !bypass.pan&&this.automation[filename]?.pan||[{time:0,value:0}],offset,at);
      const width=this.widthStages.get(filename);
      if(width)scheduleStereoWidth(width,
        !bypass.width&&this.automation[filename]?.width||[{time:0,value:1}],offset,at);
      const reflection=this.spaceStages.get(filename);
      if(reflection)scheduleSpatialReflection(reflection,
        !bypass.space&&this.automation[filename]?.space||[{time:0,value:0}],offset,at);
      const send=this.reverbSends.get(filename);
      if(send)scheduleAutomation(send.gain,
        !bypass.reverb&&!this.tracks.some(t=>t.source.filename===filename&&t.source.key!==filename)
          &&this.automation[filename]?.reverb||[{time:0,value:0}],offset,at);
    }
    scheduleAutomation(this.dryMaster.gain,
      bypass.ending?[{time:0,value:1}]:this.fadePoints(),offset,at);
    scheduleAutomation(this.reverbDrive.gain,
      bypass.reverb?[{time:0,value:0}]:bypass.ending?[{time:0,value:1}]:this.wetDrivePoints(),offset,at);
  }
  /** Estimate section dry-bus pan contributions from aligned decoded stems.
   * This is a bounded first-pass solver; final rendered analysis is authoritative.
   */
  solveSectionAutoPan(start:number,end:number,protectedSources:readonly string[],protectedGains:readonly string[],
    curves:Record<string,{gain?:AutomationPoint[];pan?:AutomationPoint[]}>,onlySources?:readonly string[]):AutoPanResult{
    const stats=new Map<string,{l:number;r:number;cross:number;n:number}>();
    const fixed=new Set(protectedSources);
    const lockedGains=new Set(protectedGains);
    for(const track of this.tracks){
      const filename=track.source.filename;
      if(onlySources&&!onlySources.includes(filename))continue;
      const level=this.renderedLevels[filename]??0;
      if(level<=0)continue;
      const buf=track.buffer,clipStart=this.timelineStart(track);
      const from=Math.max(0,Math.floor((start-clipStart)*buf.sampleRate));
      const to=Math.min(buf.length,Math.ceil((end-clipStart)*buf.sampleRate));
      if(to<=from)continue;
      const step=Math.max(1,Math.floor((to-from)/32000));
      let row=stats.get(filename);
      if(!row){row={l:0,r:0,cross:0,n:0};stats.set(filename,row);}
      const a=buf.getChannelData(0);
      const b=buf.numberOfChannels>1?buf.getChannelData(1):a;
      for(let i=from;i<to;i+=step){
        let l=a[i],r=b[i];
        // Split child tracks arrive as mono; preserve their locked native L/R routing.
        if(track.source.pan===-1){l=a[i];r=0;}
        else if(track.source.pan===1){l=0;r=a[i];}
        row.l+=l*l;row.r+=r*r;row.cross+=l*r;row.n++;
      }
    }
    const time=start+(end-start)*.5;
    const stems:AutoStem[]=[];
    for(const [filename,row] of stats){
      const level=this.renderedLevels[filename]??0;
      const curve=curves[filename];
      const sectionGain=curve?.gain?valueAt(curve.gain,time):1;
      stems.push({filename,leftPower:row.l/Math.max(1,row.n),
        rightPower:row.r/Math.max(1,row.n),
        crossPower:row.cross/Math.max(1,row.n),
        pan:curve?.pan?valueAt(curve.pan,time):0,
        gain:level*sectionGain,locked:fixed.has(filename),gainLocked:lockedGains.has(filename)});
    }
    return solveAutoPan(stems);
  }

  /** Dry power estimate for a flat group, offset-aware, bounded and deterministic.
   * Existing explicit gain automation remains locked; no source media is modified.
   */
  solveSectionGroupGain(start:number,end:number,sources:readonly string[],lockedSources:readonly string[],
    curves:Record<string,{gain?:AutomationPoint[]}>):GroupGainResult{
    const locked=new Set(lockedSources);
    const members:GroupMember[]=[];
    for(const filename of sources){
      const tracks=this.tracks.filter(track=>track.source.filename===filename);
      let power=0,count=0;
      for(const track of tracks){
        const buf=track.buffer,offset=this.timelineStart(track);
        const from=Math.max(0,Math.floor((start-offset)*buf.sampleRate));
        const to=Math.min(buf.length,Math.ceil((end-offset)*buf.sampleRate));
        if(to<=from)continue;
        const left=buf.getChannelData(0);
        const right=buf.numberOfChannels>1?buf.getChannelData(1):left;
        const step=Math.max(1,Math.floor((to-from)/20000));
        for(let i=from;i<to;i+=step){
          const l=track.source.pan===1?0:left[i];
          const r=track.source.pan===-1?0:track.source.pan===1?left[i]:right[i];
          power+=l*l+r*r;count++;
        }
      }
      const level=this.renderedLevels[filename]??0;
      const baselinePower=power/Math.max(1,count)*level*level;
      const curve=curves[filename]?.gain;
      const relative=curve?valueAt(curve,start+(end-start)*.5):1;
      members.push({filename,baselinePower,currentPower:baselinePower*relative*relative,
        gainDb:20*Math.log10(Math.max(1e-8,relative)),gainLocked:locked.has(filename),active:level>0});
    }
    return solveGroupGain(members);
  }

  /** Independent non-destructive region mutes, linked to accepted replacement tracks.
   * This is a multiplicative layer, never an edit of the section script's gain curve. */
  setReplacementMasks(masks:ReplacementMask[]){
    // A section automation refresh must not restart playback when masks
    // themselves have not changed.
    if(JSON.stringify(this.replacementMasks)===JSON.stringify(masks))return;
    this.replacementMasks=masks.map(mask=>({...mask}));
    if(this.running)this.seek(this.position);
    else if(this.prepared)this.configurePreviewNodes(this.context.currentTime+.02,this.offset);
  }
  /** Audio placement shift, distinct from echo: one playback of the same samples.
   * Applies identically to split children, dry analysis, live seeks and offline export.
   */
  setStemTimeOffsets(offsets:Record<string,number>){
    for(const [filename,seconds] of Object.entries(offsets)){
      if(!Number.isFinite(seconds)||seconds<0||seconds>.5)
        throw Error("Stem timing offset must be 0-500 ms: "+filename);
    }
    if(JSON.stringify(this.stemTimeOffsets)===JSON.stringify(offsets))return;
    this.stemTimeOffsets={...offsets};
    if(this.prepared){
      this.recalculateEchoDuration();
      if(this.running)this.seek(this.position);
    }
  }
  private timelineStart(track:Track):number{
    return stemTimelineStart(track.source.startSeconds,this.stemTimeOffsets[track.source.filename]||0);
  }
  /** Pan the reconstructed per-stem stereo bus. Split L/R children retain native routing. */
  setAutomation(curves:Record<string,{gain?:AutomationPoint[];volume?:AutomationPoint[];pan?:AutomationPoint[];reverb?:AutomationPoint[];width?:AutomationPoint[];space?:AutomationPoint[];eq?:EqCurves;dynamics?:DynamicsCurves}>,liveTrial=false){
    this.automation=curves;
    this.duckEnvelopes.clear();
    this.refreshDuckingEnvelopes();
    this.refreshDeEssEnvelopes();
    if(liveTrial&&this.running){
      // Update existing per-stem AudioParams in place. Do not restart transport
      // on each correction slider movement; offline render still uses saved mix.
      this.configurePreviewNodes(this.context.currentTime+0.03,this.position);
    }else if(this.running)this.seek(this.position);
    else if(this.prepared)this.configurePreviewNodes(this.context.currentTime+0.02,this.offset);
  }
  private refreshDeEssEnvelopes(){
    this.deessEnvelopes.clear();
    for(const [filename,settings] of Object.entries(this.automation)){
      const curve=settings.dynamics?.deess;
      if(!curve)continue;
      const tracks=this.tracks.filter(track=>track.source.filename===filename);
      if(!tracks.length)continue;
      const start=tracks[0].source.startSeconds;
      this.deessEnvelopes.set(filename,makeDeEssEnvelope(
        tracks.map(track=>track.buffer),curve,this.renderedLevels[filename]??0)
        .map(point=>({...point,time:point.time+start})));
    }
  }
  private refreshDuckingEnvelopes(changedKeys?:Set<string>){
    const at=this.context.currentTime+0.03;
    const offset=this.position;
    for(const [filename,settings] of Object.entries(this.automation)){
      const duck=settings.dynamics?.duck;
      if(!duck||changedKeys&&!changedKeys.has(duck.keyFilename))continue;
      const keys=this.tracks.filter(track=>track.source.filename===duck.keyFilename);
      if(!keys.length)continue;
      const gain=this.renderedLevels[duck.keyFilename]??0;
      const start=keys[0].source.startSeconds;
      const envelope=makeDuckingEnvelope(keys.map(track=>track.buffer),duck.depthDb,gain)
        .map(point=>({...point,time:point.time+start}));
      this.duckEnvelopes.set(filename,envelope);
      // Re-schedule only a gain node, never the source/transport graph.
      if(changedKeys&&!this.bypassEffects.ducking){
        const stage=this.dynamicsStages.get(filename);
        if(stage)scheduleDucking(stage,envelope,offset,at);
      }
    }
  }
  /**
   * Deterministic offline bounce from the SAME decoded buffers, stem routing,
   * levels and section curves as playback. Monitoring volume is excluded.
   * Throws rather than silently limiting a clipping mix differently from preview.
   */
  private inspectWithSources(rendered:AudioBuffer):AudioFinding[]{
    const findings=inspectRenderedAudio(rendered,this.outputTrimDb);
    const inputs=this.tracks.map(track=>({
      name:track.source.filename.match(/\\(([^)]+)\\)/)?.[1]||track.source.filename.replace(/\\.[^.]+$/,""),
      startSeconds:track.source.startSeconds,
      level:this.renderedLevels[track.source.filename]??0,
      buffer:track.buffer
    }));
    return findings.map(finding=>{
      const result=bandEvidence(inputs,finding.kind,finding.timeSeconds,finding.durationSeconds);
      return {...finding,sources:result.ranked.map(item=>item.name),
        attribution:result.ranked,attributionUncertain:result.uncertain};
    });
  }

  async analyzeMix(sections:readonly SectionRange[]=[]):Promise<readonly AudioFinding[]>{
    this.lastStageComparison=null;
    const rendered=await this.renderMixBuffer();
    this.lastSectionInsights=analyzeSections(rendered,sections,this.outputTrimDb);
    const processedFindings=this.inspectWithSources(rendered);
    // Independent dry stem reference: no per-section gain/EQ, no pan automation,
    // compression, spatial effects or reverb. Differences are review candidates,
    // not identified regressions until a human evaluates the intent.
    const dry=await this.renderDryReferenceBuffer();
    this.lastStageComparison=compareAudioStages(dry,rendered,this.sourceDurationSeconds);
    this.lastAnalysis=[...processedFindings,...this.lastStageComparison.findings]
      .sort((a,b)=>a.timeSeconds-b.timeSeconds).slice(0,64);
    // Bounded on-demand evidence. Cap tiles and use one already-rendered buffer;
    // never retain a second whole-song PCM copy for the UI.
    for(const finding of this.lastAnalysis.slice(0,20)){
      finding.spectrum=regionSpectrogram(rendered,finding.timeSeconds);
    }
    return this.lastAnalysis;
  }

  private async renderDryReferenceBuffer():Promise<AudioBuffer>{
    if(!this.ready)throw Error("Load audio before creating dry reference");
    const rate=this.context.sampleRate;
    const frames=Math.ceil(this.durationSeconds*rate);
    if(frames<1||frames>rate*60*15)throw Error("Dry reference exceeds supported duration");
    const context=new OfflineAudioContext(2,frames,rate);
    for(const track of this.tracks){
      const level=this.renderedLevels[track.source.filename]??0;
      if(level<=0||this.timelineStart(track)>=this.durationSeconds)continue;
      const source=context.createBufferSource();
      source.buffer=track.rawBuffer;
      const gain=context.createGain();
      gain.gain.value=level;
      const pan=context.createStereoPanner();
      pan.pan.value=track.source.pan;
      source.connect(gain).connect(pan).connect(context.destination);
      source.start(this.timelineStart(track));
    }
    return context.startRendering();
  }

  async renderWav24():Promise<Blob>{
    const rendered=await this.renderMixBuffer();
    this.lastStageComparison=null;
    this.lastAnalysis=this.inspectWithSources(rendered);
    return encodeWav24(rendered,this.outputTrimDb);
  }

  private async renderMixBuffer():Promise<AudioBuffer>{
    if(!this.ready)throw Error("Synchronized audio must finish loading before export");
    const sampleRate=this.context.sampleRate;
    const frames=Math.ceil(this.durationSeconds*sampleRate);
    if(frames<1||frames>sampleRate*60*15)throw Error("Offline export supports up to 15 minutes");
    const offline=new OfflineAudioContext(2,frames,sampleRate);
    const group=new Map<string,StereoPannerNode>();
    const dry=offline.createGain();
    dry.connect(offline.destination);
    scheduleAutomation(dry.gain,this.fadePoints(),0,0);
    const reverbDrive=offline.createGain();
    scheduleAutomation(reverbDrive.gain,this.wetDrivePoints(),0,0);
    const convolver=offline.createConvolver();
    convolver.normalize=false;
    convolver.buffer=createRoomImpulse(offline,this.ending.tail_seconds);
    reverbDrive.connect(convolver);
    convolver.connect(offline.destination);
    const sends=new Map<string,GainNode>();
    const widths=new Map<string,StereoWidthStage>();
    const eqs=new Map<string,[BiquadFilterNode,BiquadFilterNode,BiquadFilterNode]>();
    const dynamicsStages=new Map<string,DynamicsStage>();
    const spaces=new Map<string,SpatialReflectionStage>();
    for(const track of this.tracks){
      let bus=group.get(track.source.filename);
      if(!bus){
        bus=offline.createStereoPanner();
        bus.pan.value=0;
        const eq=createEqStage(offline);
        eqs.set(track.source.filename,eq);
        const stage=createStereoWidthStage(offline);
        const dynamics=createDynamicsStage(offline);
        dynamicsStages.set(track.source.filename,dynamics);
        eq[2].connect(dynamics.compressor);
        dynamics.duckGain.connect(stage.input);
        stage.output.connect(bus);
        const space=createSpatialReflection(offline);
        stage.output.connect(space.input);
        space.output.connect(bus);
        spaces.set(track.source.filename,space);
        widths.set(track.source.filename,stage);
        bus.connect(dry);
        const echo=createEchoStage(offline,offline.destination);
        bus.connect(echo.input);
        scheduleSectionEcho(echo,this.echoTargets[track.source.filename]||[],0,0,this.durationSeconds,
          this.echoSettings[track.source.filename]);
        const send=offline.createGain();
        send.gain.value=0;
        bus.connect(send).connect(reverbDrive);
        sends.set(track.source.filename,send);
        group.set(track.source.filename,bus);
      }
      const source=offline.createBufferSource();
      source.buffer=track.buffer;
      const gain=offline.createGain();
      gain.gain.value=this.renderedLevels[track.source.filename]??0;
      const childPan=offline.createStereoPanner();
      childPan.pan.value=track.source.pan;
      const sectionGain=offline.createGain();
      scheduleAutomation(sectionGain.gain,
        this.automation[track.source.filename]?.gain||[{time:0,value:1}],0,0);
      const scriptVolume=offline.createGain();
      scheduleAutomation(scriptVolume.gain,this.automation[track.source.filename]?.volume||[{time:0,value:1}],0,0);
      const replacementGain=offline.createGain();
      scheduleAutomation(replacementGain.gain,replacementCurve(this.replacementMasks.filter(mask=>mask.source_filename===track.source.filename)),0,0);
      const childGain=offline.createGain();
      scheduleAutomation(childGain.gain,
        track.source.key!==track.source.filename&&this.automation[track.source.key]?.gain
          ||[{time:0,value:1}],0,0);
      const childPanCurve=track.source.key!==track.source.filename
        ?this.automation[track.source.key]?.pan:undefined;
      if(childPanCurve)scheduleAutomation(childPan.pan,childPanCurve,0,0);
      source.connect(gain).connect(sectionGain).connect(scriptVolume).connect(replacementGain).connect(childGain).connect(childPan);
      if(track.source.key!==track.source.filename){
        const childEq=createEqStage(offline);
        childPan.connect(childEq[0]);
        scheduleEq(childEq,this.automation[track.source.key]?.eq||{},0,0);
        childEq[2].connect(eqs.get(track.source.filename)![0]);
        const childSend=offline.createGain();
        const wet=this.automation[track.source.key]?.reverb
          ||this.automation[track.source.filename]?.reverb;
        if(wet)scheduleAutomation(childSend.gain,wet,0,0);
        else childSend.gain.value=0;
        childEq[2].connect(childSend).connect(reverbDrive);
      }else childPan.connect(eqs.get(track.source.filename)![0]);
      source.start(this.timelineStart(track));
    }
    for(const [filename,bus] of group){
      const curve=this.automation[filename]?.pan;
      if(curve)scheduleAutomation(bus.pan,curve,0,0);
      const wet=this.automation[filename]?.reverb;
      if(wet&&!this.tracks.some(t=>t.source.filename===filename&&t.source.key!==filename))
        scheduleAutomation(sends.get(filename)!.gain,wet,0,0);
      const width=this.automation[filename]?.width;
      if(width)scheduleStereoWidth(widths.get(filename)!,width,0,0);
      const space=this.automation[filename]?.space;
      if(space)scheduleSpatialReflection(spaces.get(filename)!,space,0,0);
      scheduleEq(eqs.get(filename)!,this.automation[filename]?.eq||{},0,0);
      const dynamics=dynamicsStages.get(filename)!;
      scheduleCompressor(dynamics,this.automation[filename]?.dynamics?.compressor,0,0);
      scheduleDucking(dynamics,this.duckEnvelopes.get(filename),0,0);
      scheduleDeEss(dynamics,this.automation[filename]?.dynamics?.deess,this.deessEnvelopes.get(filename),0,0);
    }
    return offline.startRendering();
  }

  async play(){
    if(!this.ready)throw Error("Audio still loading");
    if(this.running)return;
    await this.context.resume();
    if(this.disposed)throw Error("Audio engine closed");
    if(this.offset>=this.durationSeconds-0.01)this.offset=0;
    this.launch(this.offset);
  }
  pause(){
    if(!this.running)return;
    const time=this.position;
    this.stopSources();
    this.offset=time;
  }
  seek(seconds:number){
    const target=Math.max(0,Math.min(this.durationSeconds,Number.isFinite(seconds)?seconds:0));
    const wasRunning=this.running;
    this.stopSources();
    this.offset=target;
    if(wasRunning&&target<this.durationSeconds)this.launch(target);
  }
  stop(){this.stopSources();this.offset=0;}
  private launch(offset:number){
    this.stopSources();
    // Every node is scheduled with the exact same context timestamp and offset.
    const startAt=this.context.currentTime+0.025;
    const made:{node:ActiveNode;track:Track}[]=[];
    try{
      for(const track of this.tracks){
        const node=this.context.createBufferSource();
        node.buffer=this.effectiveBuffer(track);
        node.connect(track.gain);
        made.push({node,track});
      }
      this.configurePreviewNodes(startAt,offset);
      for(const {node,track} of made){
        const window=stemPlaybackWindow(offset,this.timelineStart(track),track.buffer.duration);
        if(!window){node.disconnect();continue;}
        node.start(startAt+window.delay,window.bufferOffset);
      }
      this.scheduleCandidate(startAt,offset);
      this.nodes=made.map(item=>item.node).filter(node=>node.numberOfOutputs>0);
      this.offset=offset;
      this.startAt=startAt;
      this.running=true;
    }catch(err){
      for(const {node} of made){try{node.stop();}catch{/* not started */}node.disconnect();}
      this.nodes=[];this.running=false;
      throw err;
    }
  }
  private stopSources(){
    for(const candidate of this.previewClips()){
      if(!candidate.source)continue;
      try{candidate.source.stop();}catch{/* already stopped */}
      candidate.source.disconnect();
      candidate.source=null;
    }
    this.running=false;
    this.dryMaster.gain.cancelScheduledValues(this.context.currentTime);
    this.reverbDrive.gain.cancelScheduledValues(this.context.currentTime);
    for(const bus of this.groupPanners.values())bus.pan.cancelScheduledValues(this.context.currentTime);
    for(const send of this.reverbSends.values())send.gain.cancelScheduledValues(this.context.currentTime);
    for(const stage of this.widthStages.values()){
      for(const node of [...stage.direct,...stage.cross])node.gain.cancelScheduledValues(this.context.currentTime);
    }
    for(const stage of this.dynamicsStages.values()){
      for(const param of [stage.compressor.threshold,stage.compressor.ratio,stage.compressor.attack,stage.compressor.release,stage.duckGain.gain,stage.deesser.gain,stage.deesser.frequency,stage.deesser.Q])param.cancelScheduledValues(this.context.currentTime);
    }
    for(const filters of this.eqStages.values())for(const filter of filters){
      filter.frequency.cancelScheduledValues(this.context.currentTime);
      filter.Q.cancelScheduledValues(this.context.currentTime);
      filter.gain.cancelScheduledValues(this.context.currentTime);
    }
    for(const stage of this.spaceStages.values())
      for(const send of stage.sends)send.gain.cancelScheduledValues(this.context.currentTime);
    for(const node of this.nodes){
      try{node.stop();}catch{/* node may have ended */}
      node.disconnect();
    }
    this.nodes=[];
  }
  private clearTracks(){
    this.clearCandidatePreview();
    this.repairBuffers.clear();
    this.prepared=false;
    this.stopSources();
    for(const track of this.tracks){
      track.gain.disconnect();track.sectionGain.disconnect();track.scriptVolume.disconnect();track.replacementGain.disconnect();track.childGain.disconnect();
      track.panner.disconnect();track.childEq?.forEach(eq=>eq.disconnect());
    }
    for(const bus of this.groupPanners.values())bus.disconnect();
    for(const stage of this.echoStages.values())disconnectEcho(stage);
    this.echoStages.clear();
    for(const send of this.reverbSends.values())send.disconnect();
    for(const stage of this.widthStages.values()){
      stage.input.disconnect();stage.output.disconnect();
      for(const node of [...stage.direct,...stage.cross])node.disconnect();
    }
    this.widthStages.clear();
    for(const eq of this.eqStages.values())for(const filter of eq)filter.disconnect();
    this.eqStages.clear();
    for(const stage of this.dynamicsStages.values()){
      stage.compressor.disconnect();stage.duckGain.disconnect();stage.deesser.disconnect();
    }
    this.dynamicsStages.clear();this.duckEnvelopes.clear();this.deessEnvelopes.clear();
    for(const stage of this.spaceStages.values()){
      stage.input.disconnect();stage.output.disconnect();
      for(const node of [...stage.sends,...stage.delays])node.disconnect();
    }
    this.spaceStages.clear();
    this.groupPanners.clear();
    this.reverbSends.clear();
    this.tracks=[];
    this.durationSeconds=0;this.sourceDurationSeconds=0;this.offset=0;
  }
  async dispose(){
    this.disposed=true;
    this.loadController?.abort();
    this.clearTracks();
    this.reverb.disconnect();
    this.reverbDrive.disconnect();
    this.dryMaster.disconnect();
    this.master.disconnect();
    await this.context.close().catch(()=>{});
  }
}

/** Stereo 24-bit PCM WAV. No normalizer/limiter: audible mix and export match. */
function encodeWav24(buffer:AudioBuffer,outputTrimDb:number):Blob{
  const left=buffer.getChannelData(0),right=buffer.getChannelData(1);
  const frames=buffer.length;
  let peak=0;
  for(let i=0;i<frames;i++){
    peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));
  }
  if(!Number.isFinite(peak))throw Error("Rendered audio contains invalid samples; export cancelled.");
  const gain=Math.pow(10,outputTrimDb/20);
  if(peak*gain>1){
    const dbfs=20*Math.log10(peak);
    const needed=SAFE_EXPORT_CEILING_DBFS-dbfs-outputTrimDb;
    // Round safely toward more attenuation, not toward clipping.
    const additional=Math.floor((needed-0.05)*10)/10;
    throw new MixHeadroomError(dbfs,additional);
  }
  const bytes=44+frames*6;
  const array=new ArrayBuffer(bytes);
  const view=new DataView(array);
  const ascii=(offset:number,value:string)=>{
    for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));
  };
  ascii(0,"RIFF");view.setUint32(4,bytes-8,true);ascii(8,"WAVE");
  ascii(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);
  view.setUint16(22,2,true);view.setUint32(24,buffer.sampleRate,true);
  view.setUint32(28,buffer.sampleRate*6,true);view.setUint16(32,6,true);
  view.setUint16(34,24,true);ascii(36,"data");view.setUint32(40,frames*6,true);
  for(let i=0;i<frames;i++){
    const samples=[left[i],right[i]];
    for(let ch=0;ch<2;ch++){
      const sample=Math.max(-1,Math.min(1,samples[ch]*gain));
      const signed=Math.round(sample<0?sample*8388608:sample*8388607);
      const off=44+i*6+ch*3;
      view.setUint8(off,signed&255);
      view.setUint8(off+1,(signed>>8)&255);
      view.setUint8(off+2,(signed>>16)&255);
    }
  }
  return new Blob([array],{type:"audio/wav"});
}

/** Repeatable diffuse room response shared by playback and offline exports.
 * With tail enabled, length is extended to retain environmental decay after
 * the dry song ends. Seed, gain, and envelope are deterministic.
 */
function createRoomImpulse(context:BaseAudioContext,tailSeconds=0):AudioBuffer{
  const rate=context.sampleRate;
  const extended=tailSeconds>0;
  const seconds=extended?Math.max(1.7,Math.min(7,tailSeconds+1.25)):1.7;
  const length=Math.round(rate*seconds);
  const buffer=context.createBuffer(2,length,rate);
  let seed=0x136597af;
  const random=()=>{
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    return (seed/4294967296)*2-1;
  };
  for(let channel=0;channel<2;channel++){
    const data=buffer.getChannelData(channel);
    let energy=0;
    for(let i=0;i<length;i++){
      const time=i/rate;
      // Existing small room stays unchanged for projects without a tail.
      // Extended atmosphere decays smoothly rather than ending at 1.7 sec.
      const envelope=(1-Math.exp(-time*45))*Math.exp(-time*(extended?1.3:4.2));
      data[i]=random()*envelope;
      energy+=data[i]*data[i];
    }
    const scale=0.65/Math.sqrt(Math.max(energy,0.000001));
    for(let i=0;i<length;i++)data[i]*=scale;
  }
  return buffer;
}
