import {createRoot} from "react-dom/client";
import {ToolWindow} from "../src/WorkbenchTools";
import {AccompanimentGenerator} from "../src/AccompanimentGenerator";
import type {SongSection} from "../src/SectionEditor";
import "../src/song-harbor.css";

const sections=[{id:"intro",kind:"Intro",start_seconds:0,end_seconds:20}] as SongSection[];
createRoot(document.getElementById("root")!).render(
  <ToolWindow name="Generate accompaniment" onClose={()=>{}}>
    <AccompanimentGenerator jobId="qa" sections={sections} engine={null} playing={false} position={0}
      onSeek={()=>{}} onPlay={async()=>{}} onPause={()=>{}} onInserted={()=>{}}
      saveProject={async()=>true} onError={()=>{}}/>
  </ToolWindow>
);
