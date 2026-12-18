"""Timed section import, atomic rejection and retained spatial intentions."""
import copy
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import section_import


class SectionImportTests(unittest.TestCase):
    def setUp(self):
        self.project={"sections":[],"section_spatial_proposals":{}}

    def test_readable_tags_and_spatial_metadata(self):
        text=(
            "[Verse 0:15-0:45]\n"
            "[Chorus 0:45-1:15 Vocal1:Expansive-Left Drums:Narrow-Right Bass:Moderate]"
        )
        data=section_import.apply(self.project,text,"replace",duration=130)
        self.assertEqual(2,data["imported_count"])
        self.assertEqual("Chorus",data["sections"][1]["kind"])
        chorus=data["sections"][1]["id"]
        self.assertEqual("expansive",data["section_spatial_proposals"][chorus][0]["width"])
        self.project.update({k:v for k,v in data.items() if k!="imported_count"})
        exported=section_import.render_tags(self.project)
        self.assertIn("Vocal1:Expansive-Left",exported)
        self.assertIn("Bass:Moderate",exported)

    def test_import_json_and_reimport_as_text(self):
        text='[Verse 1 0:05-0:20 Vocal1:Moderate]'
        data=section_import.apply(self.project,text,"replace",duration=60)
        self.project.update({k:v for k,v in data.items() if k!="imported_count"})
        serialized=json.dumps({"sections":data["sections"]})
        loaded=section_import.apply(self.project,serialized,"replace",duration=60)
        self.assertEqual(data["sections"],loaded["sections"])
        self.assertEqual(data["section_spatial_proposals"],loaded["section_spatial_proposals"])

    def test_append_only_adjacent_and_reject_overlap(self):
        first=section_import.apply(self.project,"[Verse 0:00-0:15]","replace",60)
        self.project.update({k:v for k,v in first.items() if k!="imported_count"})
        good=section_import.apply(self.project,"[Chorus 0:15-0:45]","append",60)
        self.assertEqual(2,len(good["sections"]))
        original=copy.deepcopy(self.project)
        for invalid in (
            "[Chorus 0:10-0:25]",
            "[Verse 0:50-1:30]",
            "[Chorus 0:20-0:10]",
            "[Chorus 0:20-0:40 Guitars:Expansive-Nowhere]",
            "[Chorus 0:15-0:45] extra text",
        ):
            with self.subTest(invalid=invalid):
                with self.assertRaises(ValueError):
                    section_import.apply(self.project,invalid,"append",60)
                self.assertEqual(original,self.project)

    def test_untimed_sections_fill_track_evenly(self):
        content="[Intro]\n[Verse 1]\n[Chorus]\n[Verse 2]\n[Chorus]\n[Outro]\n[End]"
        result=section_import.apply(self.project,content,"replace",180.0)
        self.assertTrue(result["auto_distributed"])
        self.assertTrue(result["end_terminator_ignored"])
        self.assertEqual(6,result["imported_count"])
        self.assertEqual(["Intro","Verse","Chorus","Verse","Chorus","Outro"],
                         [x["kind"] for x in result["sections"]])
        self.assertEqual([0,30,60,90,120,150],
                         [x["start_seconds"] for x in result["sections"]])
        self.assertEqual(180.0,result["sections"][-1]["end_seconds"])
        self.assertEqual(1,result["sections"][1]["number"])
        self.assertEqual(2,result["sections"][3]["number"])
        self.assertTrue(all(a["end_seconds"]==b["start_seconds"]
                            for a,b in zip(result["sections"],result["sections"][1:])))

    def test_untimed_sections_accept_lyrics_and_spatial_proposals(self):
        text="""[Intro]
        instrumental lead in
        [Verse 1]
        words on a line
        [Chorus Vocal1:Expansive-Left Drums:Narrow-Right]
        more lyrics
        [Outro]
        [End]"""
        result=section_import.apply(self.project,text,"replace",100)
        self.assertEqual(4,len(result["sections"]))
        chorus=result["sections"][2]
        self.assertEqual(50,chorus["start_seconds"])
        self.assertEqual("expansive",result["section_spatial_proposals"][chorus["id"]][0]["width"])

    def test_untimed_append_uses_remaining_song_duration(self):
        first=section_import.apply(self.project,"[Intro 0:00-0:20]","replace",80)
        self.project.update({k:v for k,v in first.items() if k!="imported_count"})
        result=section_import.apply(self.project,"[Verse]\n[Chorus]","append",80)
        self.assertEqual([0,20,50],[x["start_seconds"] for x in result["sections"]])
        self.assertEqual(80,result["sections"][-1]["end_seconds"])

    def test_reject_mixed_timed_and_untimed_with_atomic_state(self):
        original=copy.deepcopy(self.project)
        for content in (
            "[Intro]\n[Verse 0:20-0:40]",
            "[Verse 0:00-0:20]\n[Chorus]",
            "[End]",
            "[Verse]\n[End]\n[Chorus]",
        ):
            with self.subTest(content=content):
                with self.assertRaises(ValueError):
                    section_import.apply(self.project,content,"replace",90)
                self.assertEqual(original,self.project)

    def test_json_without_times_is_evenly_distributed(self):
        raw=json.dumps({"sections":[{"kind":"Intro"},{"kind":"Verse","number":1},
                                    {"kind":"Chorus"}]})
        result=section_import.apply(self.project,raw,"replace",91.5)
        self.assertEqual([0,30.5,61.0],[x["start_seconds"] for x in result["sections"]])
        self.assertEqual(91.5,result["sections"][-1]["end_seconds"])

    def test_lyrics_survive_script_roundtrip_and_boundary_retiming(self):
        source = "[Verse 1]\nThe city keeps its secrets\nA quiet line\n\n[Chorus]\nRaise the signal"
        initial = section_import.apply(self.project, source, "replace", 120)
        self.project.update({key:value for key,value in initial.items()
                             if key != "imported_count"})
        first_id = initial["sections"][0]["id"]
        rendered = section_import.render_tags(self.project)
        self.assertIn("The city keeps its secrets", rendered)
        self.assertIn("Raise the signal", rendered)
        retimed = rendered.replace("0:00-1:00", "0:00-0:55").replace("1:00-2:00", "0:55-2:00")
        adjusted = section_import.apply(self.project, retimed, "replace", 120)
        self.assertEqual(first_id, adjusted["sections"][0]["id"])
        self.assertEqual("The city keeps its secrets\nA quiet line",
                         adjusted["section_lyrics"][first_id])
        self.assertEqual(55.0, adjusted["sections"][0]["end_seconds"])

    def test_custom_titles_and_categories_roundtrip(self):
        # Executable production cues require a real project alias to resolve.
        self.project["files"] = ["song_(Vocals).wav"]
        source = "[The Reactor Awakens | category=Bridge 0:00-0:10]\n{Vocals.reverb:15@2s:smooth}\nA quiet line\n[Final Reckoning 0:10-0:20]"
        initial = section_import.apply(self.project, source, "replace", 20)
        self.project.update(initial)
        rendered = section_import.render_tags(self.project)
        self.assertIn("The Reactor Awakens | category=Bridge", rendered)
        renamed = rendered.replace("The Reactor Awakens", "Reactor Prayer")
        result = section_import.apply(self.project, renamed, "replace", 20)
        ident = initial["sections"][0]["id"]
        self.assertEqual(result["sections"][0]["id"], ident)
        self.assertEqual(result["sections"][0]["kind"], "Reactor Prayer")
        self.assertEqual(result["sections"][0]["category"], "Bridge")
        self.assertEqual(result["section_lyrics"][ident], "A quiet line")
        self.assertEqual(result["section_production"][ident], initial["section_production"][ident])

    def test_unclassified_custom_untimed_title(self):
        result = section_import.apply(self.project, "[Reactor Hum]\n[The Signal]", "replace", 20)
        self.assertEqual([s["kind"] for s in result["sections"]], ["Reactor Hum", "The Signal"])
        self.assertEqual(result["sections"][1]["start_seconds"], 10)

    def test_validate_json_spatial(self):
        raw=json.dumps([{
            "kind":"Intro","start_seconds":0,"end_seconds":5,
            "spatial":[{"track_alias":"Vocals","width":"expansive","bias":"left"}]
        }])
        result=section_import.apply(self.project,raw,"replace",10)
        self.assertEqual(1,len(result["section_spatial_proposals"]))
        bad=raw.replace("expansive","expand")
        with self.assertRaises(ValueError):
            section_import.apply(self.project,bad,"replace",10)


if __name__=="__main__":
    unittest.main()
